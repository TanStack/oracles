/**
 * This oracle owns the judge's promise to its caller: which requests the judge
 * is asked and in what batches and attempts, what counts as an answer and
 * what `judge_missing` reports, which verdicts a rerun reuses from the repo
 * directory, and what the two judges that do not answer from a model do. It
 * owns `src/judge.ts#judgeItems`, `src/judge.ts#CacheOnlyJudge.decide`, and
 * `src/judge.ts#ClaudeJudge.decide`.
 *
 * ```ts
 * judgeItems('r', dir, items, keyLines, judge, { batchSize: 12, parallel: 6, attempts: 2 })
 *   // → each request is asked at most once per attempt, in batches of at most 12
 *   // → a retry asks only the requests the first try left unanswered
 *   // → judge_missing: the requests that no attempt answered, a throw counting as none
 * judgeItems('r', dir, sameItems, keyLines, judge, options) // → asks nothing: unchanged requests reuse their verdicts
 * new CacheOnlyJudge().decide(request) // → a promise with no answer, and no model is asked
 * new ClaudeJudge().decide(request) // → the object that `claude -p` wrote for the batch file
 * ```
 *
 * Why does a rerun ask again after an unrelated run? The verdicts of a repo
 * directory live in `judge-in-<k>.json` / `judge-out-<k>.json` pairs, and the
 * batch index `k` names the pair. A later call whose batch has the same index
 * replaces the pair, and with it the verdicts of an earlier call's requests.
 * Run one judges three requests, run two judges a fourth, and run three judges
 * the first three again: they should all be reused.
 *
 * Three parts carry the promise. The batches send each request to the judge
 * once per attempt, in batches of the batch size, and the batch file holds the
 * entries sent. The attempts are the tries: a try asks the requests still
 * unanswered and keeps the answers it has, and an answer is what the judge
 * returns as an object (a throw, an array, a string or null is none). The
 * cache is the pair files of the directory: a request whose view (what the
 * judge sees: its path within the run, its finding line, its repro, and its
 * candidates' key lines) was answered by an earlier run is answered from that
 * run's pair.
 *
 * Laws. For every set of requests, each request is sent at most once per
 * attempt, in batches no larger than the batch size; a retry asks only the
 * unanswered ones and keeps earlier answers; a throw or a non-object answer
 * counts as no answer; and the unanswered count is judge_missing
 * (bug-search.judge.batches-and-retries). For every request whose repro path
 * within the run, finding line, first 1,500 code points of repro text and
 * candidate key lines are unchanged since a run judged it, a rerun in the same
 * directory does not ask the judge again; any change to what the judge sees
 * asks again (bug-search.judge.cache). The cache-only judge never asks: for
 * every request it gives no answer, and no model process starts; its result is
 * one of the two the `Judge` type allows a judge with no answer, a promise that
 * rejects or a promise of an object that answers no entry, never a bare value
 * (bug-search.judge.cache-only). For every batch, the Claude judge runs
 * `claude -p` with a low-cost, fast model (the `haiku` alias) on the batch file, and its answer is the object the
 * process writes: decide returns that object, and throws when no object was
 * written (bug-search.judge.claude).
 *
 * How the oracle knows. The batch histories (judge-model.ts) give each request
 * one reply per attempt and each attempt one fate for its calls: every call
 * answers, throws, or returns a non-object. Faults are per attempt, not per
 * call, so the expected verdicts do not depend on how the batches are cut. The
 * fake judge reads the batch file it is handed, and the check compares the
 * file, the request's fields and each call's size with the model. The cache
 * histories are sequences of up to three runs in one directory over up to four
 * requests: each run's texts, finding rows, candidates, file names and key
 * lines are edited, requests are present or absent, an answer is given on the
 * first try or the retry or never, and the directory may be copied. The model
 * applies the cache rule and the view to the files each run leaves. The
 * drivers (judge-driver.ts) call the real `judgeItems` with the fake judge, and
 * the real judges, with a fake `claude` put first on PATH that writes what the
 * plan says; no model is called. The Claude cases cover each object the fake
 * writes (or none), and the exit code after an answer, which the law says
 * still counts.
 *
 * Limits: at most seven requests, batch sizes up to 30, three attempts, three
 * runs of four requests. The judge sees the first 1,500 code points of each
 * repro and the first 400 of each finding line (`judgeEntry`), so a change past
 * those is not asked again. A request is identified by its path within the run
 * (`repros/<family>/<file>`); one outside that layout is keyed by its full
 * path, so a copied run is not a cache hit for it. The fake judges answer
 * candidate ids and `none` only. The budget, the timeout, and the model's name
 * beyond `haiku` are not checked: no law names them.
 */
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  batchArb,
  batchConstructed,
  batchSizeCases,
  byJson,
  cacheArb,
  cacheConstructed,
  claudeCases,
  onlyArb,
  pairsArb,
  pairsConstructed,
  predictBatchSize,
  predictBatches,
  predictCache,
  predictClaude,
  predictPairs,
  range,
  reachedBatches,
  reachedCache,
  reachedClaude,
  reachedPairs,
  resolveCache,
} from './judge-model.ts'
import {
  driveBatchSize,
  driveBatches,
  driveCache,
  driveClaude,
  driveOnly,
  drivePairs,
} from './judge-driver.ts'
import type { Observation, Verdict } from '@tanstack/oracles'
import type {
  BatchExpect,
  BatchH,
  CachePlan,
  ClaudeOwed,
  PairsExpect,
  RunExpect,
} from './judge-model.ts'

const seen = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.find((o) => o.checkpoint === checkpoint)?.value
const all = (trace: ReadonlyArray<Observation>, checkpoint: string) =>
  trace.filter((o) => o.checkpoint === checkpoint).map((o) => o.value)

/** The driver catches a throw from `judgeItems` and reports it; the call must return. */
const returns = (
  trace: ReadonlyArray<Observation>,
  law: string,
): Verdict | undefined => differs(`threw`, law, seen(trace, `threw`), undefined)

// ---------- J1: batches and retries ----------

interface Call {
  attempt: number
  batch: number
  repo: string
  inPath: string
  outPath: string
  size: number
  ids: Array<number>
  file: Array<number>
}

function checkBatches(
  h: BatchH,
  trace: ReadonlyArray<Observation>,
  x: BatchExpect,
): Verdict {
  const bad = returns(trace, `returns`)
  if (bad) return bad
  const calls = all(trace, `call`) as Array<Call>
  for (const c of calls) {
    const v =
      differs(`call`, `batch size`, c.size <= h.batchSize, true) ??
      differs(`call`, `no empty call`, c.size >= 1, true) ??
      differs(`call`, `batch file`, c.file, c.ids) ??
      differs(
        `call`,
        `batch file`,
        [c.repo, c.inPath, c.outPath],
        [`r`, `judge-in-${c.batch}.json`, `judge-answer-${c.batch}.json`],
      )
    if (v) return v
  }
  const firstTries = calls.filter((c) => c.attempt === 0).map((c) => c.batch)
  const distinct = differs(
    `call`,
    `batch file`,
    new Set(firstTries).size,
    firstTries.length,
  )
  if (distinct) return distinct
  const byAttempt = new Map<number, Array<number>>()
  for (const c of calls)
    byAttempt.set(c.attempt, [...(byAttempt.get(c.attempt) ?? []), ...c.ids])
  for (const ids of byAttempt.values()) {
    const v = differs(`call`, `once per attempt`, new Set(ids).size, ids.length)
    if (v) return v
  }
  for (const a of new Set([...byAttempt.keys(), ...range(h.attempts)])) {
    const got = [...(byAttempt.get(a) ?? [])].sort((p, q) => p - q)
    const v = differs(`call`, `retry`, got, x.asked[a] ?? [])
    if (v) return v
  }
  return (
    differs(`verdict`, `no answer`, seen(trace, `verdict`), x.verdict) ??
    differs(`missing`, `judge_missing`, seen(trace, `missing`), x.missing) ??
    pass
  )
}

const withCall = (trace: ReadonlyArray<Observation>, f: (c: Call) => Call) =>
  trace.map((o) =>
    o.checkpoint === `call` ? { ...o, value: f(o.value as Call) } : o,
  )

oracleProperty({
  id: `bug-search.judge.batches-and-retries`,
  law: {
    statement: `For every set of requests, each request is sent at most once per attempt, in batches no larger than the batch size; a retry asks only the unanswered ones and keeps earlier answers; a throw or a non-object answer counts as no answer; and the unanswered count is judge_missing.`,
    authority: `packages/bug-search/src/judge.ts header ("Entries go out in batches; a batch whose answer is missing or incomplete is asked again once, about its unanswered entries only (the first answers are kept). An entry that is never answered is counted in \`judge_missing\`, never silently dropped"); packages/bug-search/src/judge.ts \`JudgeRequest\` ("The batch file, already written, holding \`entries\`"; "Where the judge writes its object"); packages/bug-search/README.md, prefix, The judge: "A batch it does not answer in full is asked again, about its unanswered requests only, and the answers it already gave are kept; a judge call that fails, or answers with no object, gave no answer. A request that no attempt answers is counted as unanswered."; adopted law bug-search.scorer.judge-missing.`,
    limits: `Up to seven requests, three attempts, and batch sizes up to 30. The faults are per attempt, so any cut of the requests into batches of at most the batch size is accepted. The fake judges answer candidate ids and "none" only.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  // A branch that exists only for speed is owed a cost law (maintainer decision, 2026-11-12).
  work: { ratio: 1.01 },
  histories: {
    arbitrary: batchArb,
    runs: 50,
    fixedSeeds: [20261124],
    bases: 2,
    states: [
      `several batches in one attempt`,
      `a throw or a non-object answer`,
      `a retry keeps earlier answers`,
      `judge_missing after every attempt`,
      `a request named by a relative path`,
      `a batch size that is not a whole number`,
    ],
    constructed: batchConstructed,
  },
  model: (h) => predictBatches(h),
  reached: (h, _trace, x) => reachedBatches(h, x),
  driver: (h, observe) => driveBatches(h, observe),
  check: (h, trace, x) => checkBatches(h, trace, x),
  calibrations: [
    {
      name: `a retry asks a request that already has an answer`,
      law: `retry`,
      history: { constructed: `a retry keeps earlier answers` },
      corrupt: (trace) => [
        ...trace,
        {
          checkpoint: `call`,
          value: {
            attempt: 1,
            batch: 9,
            repo: `r`,
            inPath: `judge-in-9.json`,
            outPath: `judge-answer-9.json`,
            size: 1,
            ids: [0],
            file: [0],
          },
        },
      ],
    },
    {
      name: `a throw counts as an answer`,
      law: `no answer`,
      history: { constructed: `a throw is no answer` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `verdict`
            ? {
                ...o,
                value: [
                  [0, `K2`],
                  [1, `K1`],
                  [2, `K1`],
                ],
              }
            : o,
        ),
    },
    {
      name: `judge_missing is one too high`,
      law: `judge_missing`,
      history: { constructed: `judge_missing after every attempt` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `missing`
            ? { ...o, value: (o.value as number) + 1 }
            : o,
        ),
    },
    {
      name: `a batch is larger than the batch size`,
      law: `batch size`,
      history: { constructed: `several batches in one attempt` },
      corrupt: (trace) => withCall(trace, (c) => ({ ...c, size: 3 })),
    },
    {
      name: `a call sends no requests`,
      law: `no empty call`,
      history: { constructed: `several batches in one attempt` },
      corrupt: (trace) => [
        ...trace,
        {
          checkpoint: `call`,
          value: {
            attempt: 0,
            batch: 7,
            repo: `r`,
            inPath: `judge-in-7.json`,
            outPath: `judge-answer-7.json`,
            size: 0,
            ids: [],
            file: [],
          },
        },
      ],
    },
    {
      name: `the batch file holds no requests`,
      law: `batch file`,
      history: { constructed: `several batches in one attempt` },
      corrupt: (trace) => withCall(trace, (c) => ({ ...c, file: [] })),
    },
  ],
})

// ---------- J2: the cache ----------

function checkCache(
  trace: ReadonlyArray<Observation>,
  x: Array<RunExpect>,
): Verdict {
  const bad = returns(trace, `returns`)
  if (bad) return bad
  for (let r = 0; r < x.length; r++) {
    const e = x[r]!
    const v =
      differs(`asked:${r}`, `cache`, seen(trace, `asked:${r}`), e.asked) ??
      differs(`view:${r}`, `judge sees`, seen(trace, `view:${r}`), e.views) ??
      differs(
        `verdict:${r}`,
        `cache`,
        seen(trace, `verdict:${r}`),
        e.verdict,
      ) ??
      differs(
        `missing:${r}`,
        `judge_missing`,
        seen(trace, `missing:${r}`),
        e.missing,
      ) ??
      differs(`pairs:${r}`, `work bound`, seen(trace, `pairs:${r}`), e.pairs) ??
      differs(
        `files:${r}`,
        `work bound`,
        seen(trace, `files:${r}`),
        2 * e.pairs,
      )
    if (v) return v
  }
  return pass
}

const withRun = (
  trace: ReadonlyArray<Observation>,
  checkpoint: string,
  f: (value: unknown) => unknown,
) =>
  trace.map((o) =>
    o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o,
  )

oracleProperty({
  id: `bug-search.judge.cache`,
  law: {
    statement: `For every request whose repro path within the run, finding line, first 1,500 code points of repro text, and candidate key lines are unchanged since a run judged it, a rerun in the same directory does not ask the judge again; any change to what the judge sees asks again.`,
    authority: `packages/bug-search/README.md, The judge: "A request is not asked again while what the judge sees is unchanged: the repro's path within the run, its finding line, the first 1,500 code points of its text, and its candidate key lines. A copied run folder still hits these verdicts."; packages/bug-search/src/judge.ts header ("so a rescore asks only about entries it has not seen"); packages/bug-search/src/judge.ts \`findingLine\` ("The findings line a repro belongs to: \`| <n> |\` in \`out/<family>.md\`") and \`PendingItem\` ("empty means every key class").`,
    limits: `The judge sees the first 1,500 code points of a repro and the first 400 of its finding line, so a change past those is not asked again. A request outside the \`repros/<family>/<file>\` layout is keyed by its full path, so a copied run is not a hit for it. A request is judged alone: the other requests of its batch do not enter its key. A request that no attempt answers is not cached.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  work: { ratio: 1.01 },
  histories: {
    arbitrary: cacheArb,
    runs: 30,
    fixedSeeds: [20261124],
    bases: 1,
    states: [
      `a cache hit after an intervening asking run`,
      `a rerun that asks nothing`,
      `an edit inside the judged text`,
      `an edit beyond the judged text`,
      `a one-unit code point that ends the judged text`,
      `a moved run`,
      `a candidate text edit`,
      `a request left unanswered is judged again`,
      `two requests with the same content`,
      `a request with no finding row`,
      `a request with no candidates`,
      `a file name with no extension`,
      `a file name with regex characters`,
      `a findings table is missing`,
    ],
    constructed: cacheConstructed,
  },
  resolve: resolveCache,
  model: (plan: CachePlan) => predictCache(plan),
  reached: (plan: CachePlan, _trace, x) => reachedCache(plan, x),
  driver: (plan, observe) => driveCache(plan, observe),
  check: (_plan, trace, x) => checkCache(trace, x),
  calibrations: [
    {
      name: `a verdict cached by an earlier run is asked again`,
      law: `cache`,
      history: { constructed: `a cache hit after an intervening asking run` },
      corrupt: (trace) =>
        withRun(trace, `asked:2`, (v) =>
          [...(v as Array<unknown>), [`repros/famA/1.txt`, 0]].sort(byJson),
        ),
    },
    {
      name: `an edit beyond the judged text is asked again`,
      law: `cache`,
      history: { constructed: `an edit beyond the judged text` },
      corrupt: (trace) =>
        withRun(trace, `asked:1`, () => [[`repros/famA/1.txt`, 0]]),
    },
    {
      name: `the judge is shown a finding line cut short`,
      law: `judge sees`,
      history: { constructed: `an edit inside the judged text` },
      corrupt: (trace) =>
        withRun(trace, `view:1`, (v) =>
          (v as Array<{ finding: string }>).map((view, i) =>
            i === 0 ? { ...view, finding: `` } : view,
          ),
        ),
    },
  ],
})

// ---------- J3a: the cache-only judge ----------

/**
 * The allowed set of results for a judge with no answer. `Judge.decide` returns a
 * `Promise<Record<string, unknown>>`, so it may reject or resolve to an object; with
 * no answer, the object answers no entry (`answered` is owed empty below). A bare
 * value is outside the type: an untyped caller that chains `.then` on it crashes.
 */
const noAnswerResults = [
  { form: `rejected` },
  { form: `resolved`, object: true },
]
const onlyOwed = {
  results: noAnswerResults,
  answered: [] as Array<number>,
  spawns: 0,
}
const isAllowed = (allowed: ReadonlyArray<unknown>, got: unknown) =>
  allowed.some((a) => byJson(a, got) === 0)

oracleProperty({
  id: `bug-search.judge.cache-only`,
  law: {
    statement: `The cache-only judge never asks: for every request it gives no answer, and no model process starts. Its result is one of the two the Judge type allows a judge with no answer: a promise that rejects, or a promise of an object that answers no entry.`,
    authority: `packages/bug-search/README.md, The judge: "\`--judge cache-only\` never calls a model: it answers only from them, and counts a request they lack as unanswered." The \`Judge\` interface in src/judge.ts: decide returns a Promise<Record<string, unknown>>. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: the no-answer results are an allowed set with two members, a rejection and an object that answers nothing.`,
    limits: `Either member of the allowed set passes, so the reason of a rejection is not checked. The fake \`claude\` is on PATH, so a judge that spawned the model would be seen.`,
  },
  owns: [`src/judge.ts#CacheOnlyJudge.decide`],
  histories: {
    arbitrary: onlyArb,
    runs: 20,
    fixedSeeds: [20261124],
    fixed: [
      {
        name: `two requests, none cached`,
        history: { entries: 2 },
      },
    ],
  },
  model: () => onlyOwed,
  driver: (h, observe) => driveOnly(h, observe),
  check: (_h, trace, owed) =>
    returns(trace, `never asks`) ??
    (isAllowed(owed.results, seen(trace, `result`))
      ? undefined
      : differs(`result`, `never asks`, seen(trace, `result`), owed.results)) ??
    differs(`answered`, `never asks`, seen(trace, `answered`), owed.answered) ??
    differs(`spawns`, `never asks`, seen(trace, `spawns`), owed.spawns) ??
    pass,
  calibrations: [
    {
      name: `the cache-only judge answers the first request`,
      law: `never asks`,
      history: { fixed: `two requests, none cached` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `answered` ? { ...o, value: [0] } : o,
        ),
    },
    {
      name: `the cache-only judge returns a bare value, not a promise`,
      law: `never asks`,
      history: { fixed: `two requests, none cached` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `result` ? { ...o, value: { form: `bare` } } : o,
        ),
    },
    {
      name: `the cache-only judge resolves to a value that is not an object`,
      law: `never asks`,
      history: { fixed: `two requests, none cached` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `result`
            ? { ...o, value: { form: `resolved`, object: false } }
            : o,
        ),
    },
  ],
})

// ---------- J3b: the Claude judge ----------

function checkClaude(
  trace: ReadonlyArray<Observation>,
  owed: ClaudeOwed,
): Verdict {
  const outcome = seen(trace, `outcome`) as
    { answer: Record<string, unknown> | null; threw: boolean } | undefined
  const argv = seen(trace, `argv`) as Array<string> | undefined
  const flag = (f: string) => (argv ? argv[argv.indexOf(f) + 1] : undefined)
  const prompt = argv ? argv[argv.indexOf(`-p`) + 1] : undefined
  const allowed = argv
    ? argv.slice(
        argv.indexOf(`--allowedTools`) + 1,
        argv.indexOf(`--allowedTools`) + 3,
      )
    : undefined
  return (
    differs(`threw`, `claude`, seen(trace, `threw`), undefined) ??
    differs(`stopped`, `claude`, seen(trace, `stopped`), owed.stopped) ??
    differs(
      `outcome`,
      `claude`,
      { answer: outcome?.answer ?? null, threw: outcome?.threw ?? true },
      { answer: owed.answer, threw: owed.answer === null },
    ) ??
    differs(`argv`, `claude`, argv?.[0], `-p`) ??
    differs(`argv`, `claude`, flag(`--model`), `haiku`) ??
    differs(
      `argv`,
      `claude`,
      prompt?.includes(`Read <root>/r/judge-in-0.json.`),
      true,
    ) ??
    differs(
      `argv`,
      `claude`,
      prompt?.includes(`Write <root>/r/judge-out-0.json as a JSON object`),
      true,
    ) ??
    differs(`argv`, `claude`, flag(`--add-dir`), `<root>/r`) ??
    differs(`argv`, `claude`, allowed, [`Read`, `Write`]) ??
    // The tools that exist in the session: only reading the batch file and writing the verdict file.
    differs(`argv`, `tools`, flag(`--tools`), `Read,Write`) ??
    pass
  )
}

oracleProperty({
  id: `bug-search.judge.claude`,
  law: {
    statement: `For every batch, the Claude judge runs \`claude -p\` with the \`haiku\` model alias (a low-cost, fast model) on the batch file, with no tools but reading and writing files (\`--tools Read,Write\`), and its answer is the object the process writes: decide returns that object, and throws when no object was written; a call past its time limit is stopped and gives no answer, whatever it wrote.`,
    authority: `packages/bug-search/README.md, the --judge option (claude: a low-cost, fast model, \`--model haiku\`); packages/bug-search/src/judge.ts \`ClaudeJudge\` (the batch file in, the verdict file out). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-28: a judge call past its limit is stopped and its entries are unanswered. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the Claude judge restricts its tool set explicitly to what it needs (read the batch file, write the verdict file), with the flag the installed \`claude\` CLI supports for that (\`--tools\`; \`--allowedTools\` alone does not restrict).`,
    limits: `The time limit is the judge's option (the CLI gives 600 s); here 0.3 s for a call that hangs. The budget and the model's name beyond \`haiku\` are not checked: no law names them. The process's exit code does not change the answer, as the law says the object written is the answer.`,
  },
  owns: [`src/judge.ts#ClaudeJudge.decide`],
  histories: {
    enumerated: claudeCases,
    states: [
      `an answer is written`,
      `an answer exits with an error`,
      `a non-object answer`,
      `a stale answer file`,
      `a call past its limit`,
    ],
  },
  model: (h) => predictClaude(h),
  reached: (h) => reachedClaude(h),
  driver: (h, observe) => driveClaude(h, observe),
  check: (_h, trace, owed) => checkClaude(trace, owed),
  calibrations: [
    {
      name: `a stale answer file is returned`,
      law: `claude`,
      history: { enumerated: 6 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `outcome`
            ? {
                ...o,
                value: { answer: { 'repros/famA/1.txt': `K2` }, threw: false },
              }
            : o,
        ),
    },
    {
      name: `the argv names another model`,
      law: `claude`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `argv`
            ? {
                ...o,
                value: (o.value as Array<string>).map((a) =>
                  a === `haiku` ? `sonnet` : a,
                ),
              }
            : o,
        ),
    },
    {
      name: `the judge keeps the default tools`,
      law: `tools`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== `argv`) return o
          const argv = o.value as Array<string>
          const at = argv.indexOf(`--tools`)
          return at < 0
            ? o
            : { ...o, value: [...argv.slice(0, at), ...argv.slice(at + 2)] }
        }),
    },
  ],
})

// ---------- the cache pairs: a malformed pair gives no verdicts; the newer pair wins ----------

const PAIR_STATES = [
  `a malformed pair covers a request`,
  `two valid pairs answer one request differently`,
  `an array answer file covers a request named by a relative path`,
]

oracleProperty({
  id: `bug-search.judge.malformed-pair`,
  law: {
    statement: `For every judge directory, a cache pair that cannot be read or has the wrong shape gives no verdicts, and judging carries on.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: a cache pair that cannot be read or has the wrong shape gives no verdicts, and judging carries on.`,
    limits: `A pair's shape is checked entry by entry: each entry is an object with an id, a finding, a repro and candidates, and the pair's out file is an object. Up to three requests and three pairs.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  histories: {
    arbitrary: pairsArb,
    runs: 12,
    fixedSeeds: [20261124],
    states: PAIR_STATES,
    constructed: pairsConstructed,
    bases: 1,
  },
  model: (h) => predictPairs(h),
  reached: (h) => reachedPairs(h),
  driver: (h, observe) => drivePairs(h, observe),
  check: (_h, trace, x: PairsExpect) =>
    returns(trace, `returns`) ??
    differs(`asked`, `malformed pair`, seen(trace, `asked`), x.asked) ??
    pass,
  calibrations: [
    {
      name: `a request a malformed pair covers is not asked`,
      law: `malformed pair`,
      history: { constructed: `a malformed pair covers a request` },
      corrupt: (trace) =>
        withRun(trace, `asked`, (v) => (v as Array<string>).slice(1)),
    },
  ],
})

oracleProperty({
  id: `bug-search.judge.newer-pair`,
  law: {
    statement: `For every request that two pairs answer differently, the newer pair's answer wins.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: for every request that two pairs answer differently, the newer pair's answer wins.`,
    limits: `"Newer" is the pair's out-file modification time, which the driver sets; no two pairs share a time. Up to three requests and three pairs.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  histories: {
    arbitrary: pairsArb,
    runs: 12,
    fixedSeeds: [20261124],
    states: PAIR_STATES,
    constructed: pairsConstructed,
    bases: 1,
  },
  model: (h) => predictPairs(h),
  reached: (h) => reachedPairs(h),
  driver: (h, observe) => drivePairs(h, observe),
  check: (_h, trace, x: PairsExpect) =>
    returns(trace, `returns`) ??
    differs(
      `verdict`,
      `newer pair`,
      (seen(trace, `verdict`) as Array<[string, unknown]> | undefined)?.filter(
        ([p]) => x.newest.some(([q]) => q === p),
      ),
      x.newest,
    ) ??
    pass,
  calibrations: [
    {
      name: `the older pair's answer is used`,
      law: `newer pair`,
      history: {
        constructed: `two valid pairs answer one request differently`,
      },
      corrupt: (trace) =>
        withRun(trace, `verdict`, () => [[`repros/famA/1.txt`, `K1`]]),
    },
  ],
})

oracleProperty({
  id: `bug-search.judge.batch-size`,
  law: {
    statement: `For every batch size below 1, judgeItems throws an error that names the batch size.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: judgeItems with a batch size below 1 throws, naming the batch size.`,
    limits: `The batch sizes below 1 are 0, -1 and 0.5, with 1 as the control; other fractions and non-numbers are not generated.`,
  },
  owns: [`src/judge.ts#judgeItems`],
  histories: {
    enumerated: batchSizeCases,
  },
  model: (bs) => predictBatchSize(bs),
  driver: (bs, observe) => driveBatchSize(bs, observe),
  check: (bs, trace, x) => {
    const o = seen(trace, `outcome`) as
      { hung?: boolean; returned?: boolean; threw?: string } | undefined
    const named =
      typeof o?.threw === `string` &&
      o.threw.includes(`batch size`) &&
      o.threw.includes(`got ${bs}`)
    return (
      differs(
        `outcome`,
        `batch size`,
        { hung: o?.hung === true, named, returned: o?.returned === true },
        { hung: false, named: x.named, returned: x.returned },
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: `batch size 0 returns`,
      law: `batch size`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `outcome`
            ? { ...o, value: { hung: false, returned: true } }
            : o,
        ),
    },
  ],
})
