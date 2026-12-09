/**
 * This oracle owns what the prefix command shows the judge when two runs on
 * one repo judge at once: each run's requests, as `askJudge` writes and asks
 * them. It owns `src/prefix/command.ts#askJudge`.
 *
 * ```ts
 * askJudge(a, requests with actual 'a1')   // → its judge sees 'a1', and a's verdicts
 * askJudge(b, requests with actual 'b1')   // → started while a waits: b's judge sees 'b1'; a's still sees 'a1'
 * askJudge(b, the same requests as a, after a) // → asks nothing: a's verdicts are reused
 * ```
 *
 * Why can two runs on one repo show each other's evidence? A run writes each
 * request as a file named by its bug, law and history, in the repo's judge
 * folder, and its judge reads the batches it has not yet asked only after the
 * earlier ones are answered. A second run that finds the same failure with
 * another actual value writes the same file in between, so the first run's
 * later batch shows the judge the second run's value.
 *
 * Two parts carry the promise. The request files: each run's own, so no other
 * run writes them. The verdicts: kept in the repo's judge folder for every
 * run, so a run whose evidence an earlier run had judged asks nothing.
 *
 * Law. For every two prefix runs on one repo, concurrent or not, each run's
 * judge is shown that run's own evidence for each of its requests, and a run
 * whose requests an earlier run had judged asks nothing, and the judge folder
 * keeps only its verdict pairs (concurrent inputs).
 *
 * How the oracle knows. A history is two runs, A and B, each asking about the
 * same two or three requests, with B's actual values the same as A's or its
 * own, and B run after A or started while A's judge holds its first answer.
 * The judge answers one request per batch, one batch at a time, so A's later
 * requests are read after B has started; a run may also have no request at
 * all, before its judge folder exists. The fake judge records the text and
 * the finding row of each request it is shown; the model is each request's own
 * law, history and actual value in its run, and the requests B must ask (none
 * when it follows A with the same evidence).
 *
 * Limits: one repo; a fake judge that answers each request with its bug.
 */
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { askJudge } from '../../src/prefix/command.ts'
import type { Observation } from '@tanstack/oracles'
import type { Judge, JudgeRequest } from '../../src/judge.ts'
import type { Failure } from '../../src/prefix/score.ts'

type Hist = {
  /** Requests per run. */
  requests: number
  /** B's actual values are A's. */
  same: boolean
  /** B starts while A's judge holds its first answer. */
  concurrent: boolean
  /** The judge leaves the requests of odd laws unanswered. */
  partial: boolean
}

const failure = (i: number, actual: string): Failure => ({
  property: `lib.law-${i}`,
  history: `{"x":${i}}`,
  expected: `"e${i}"`,
  actual,
  replay: {
    property: `lib.law-${i}`,
    test: `^lib\\.law-${i}(?: | > )random seed: generated$`,
    seed: 1,
    path: `${i}`,
    unit: `random seed: generated`,
  },
})
const actualOf = (run: `A` | `B`, i: number, h: Hist) =>
  run === `A` || h.same ? `"a${i}"` : `"b${i}"`
const requestsOf = (run: `A` | `B`, h: Hist) =>
  Array.from({ length: h.requests }, (_, i) => ({
    bug: `B${i % 2}`,
    failure: failure(i, actualOf(run, i, h)),
    keyLine: `B${i % 2} | a bug | x | abcdef12 | 2024`,
  }))

type Seen = {
  run: string
  texts: Array<string>
  findings: Array<string>
  candidates: Array<Record<string, string>>
}

async function drive(
  h: Hist,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `prefix-judge-`))
  try {
    const judgeDir = join(root, `judge`, `lib`)
    let started!: () => void
    const bStarted = new Promise<void>((done) => (started = done))
    const seen: Array<Seen> = []
    // The fake judge: records the request text of each entry it is shown, and answers it with its bug.
    const judgeFor = (run: `A` | `B`): Judge => {
      let calls = 0
      return {
        async decide(req: JudgeRequest) {
          calls++
          // A holds its first answer until B has started (and written its requests).
          if (run === `A` && h.concurrent && calls === 1) await bStarted
          seen.push({
            run,
            texts: req.entries.map((e) => e.repro),
            findings: req.entries.map((e) => e.finding),
            candidates: req.entries.map((e) => e.candidates),
          })
          return Object.fromEntries(
            req.entries.flatMap((e) => {
              const law = Number(/^Law: lib\.law-(\d+)/.exec(e.repro)?.[1])
              return h.partial && law % 2 === 1 ? [] : [[e.id, `B${law % 2}`]]
            }),
          )
        },
      }
    }
    const options = { batchSize: 1, parallel: 1, attempts: 1 }
    const ask = (run: `A` | `B`) =>
      askJudge(
        { judgeDir, repo: `lib`, judge: judgeFor(run), options },
        requestsOf(run, h),
      )
    let a: Map<string, boolean>
    let b: Map<string, boolean>
    if (h.concurrent) {
      const pending = ask(`A`)
      // B starts, and writes its requests, before A's judge answers its first batch.
      const second = ask(`B`)
      started()
      ;[a, b] = await Promise.all([pending, second])
    } else {
      a = await ask(`A`)
      b = await ask(`B`)
    }
    observe(`threw`, undefined)
    observe(`seen`, seen)
    observe(`verdicts`, {
      A: [...a.entries()].sort(),
      B: [...b.entries()].sort(),
    })
    // What the runs leave in the judge folder: its verdict pairs, and nothing of either run's requests.
    const runs = join(judgeDir, `runs`)
    observe(`left`, {
      other: (existsSync(judgeDir) ? readdirSync(judgeDir) : []).filter(
        (f) => !/^judge-(in|out)-.+\.json$/.test(f) && f !== `runs`,
      ),
      runs: existsSync(runs) ? readdirSync(runs) : [],
    })
  } catch (e) {
    observe(`threw`, e instanceof Error ? `${e.name}: ${e.message}` : String(e))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

type Owed = {
  /** The actual values each run's judge may be shown. */
  own: Record<string, Array<string>>
  /** How many requests B's judge is asked: none when A judged the same evidence first. */
  bAsks: number
  verdicts: number
}
// The requests a run's judge answers: all, or with `partial` only those of even laws.
const answered = (h: Hist) =>
  [...Array(h.requests).keys()].filter((i) => !(h.partial && i % 2 === 1))
const owed = (h: Hist): Owed => ({
  own: {
    A: Array.from({ length: h.requests }, (_, i) => actualOf(`A`, i, h)),
    B: Array.from({ length: h.requests }, (_, i) => actualOf(`B`, i, h)),
  },
  // B asks again for a request A's judge left unanswered: no verdict was kept for it.
  bAsks: h.same && !h.concurrent ? h.requests - answered(h).length : h.requests,
  verdicts: answered(h).length,
})

const at = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value

function check(h: Hist, trace: ReadonlyArray<Observation>, o: Owed) {
  const threw = differs(
    `threw`,
    `concurrent inputs`,
    at(trace, `threw`),
    undefined,
  )
  if (threw) return threw
  const seen = (at(trace, `seen`) ?? []) as Array<Seen>
  // Each request a run's judge is shown carries that request's own actual value in that run: not the other run's,
  // and not another request's.
  for (const s of seen)
    for (const text of s.texts) {
      const law = Number(/^Law: lib\.law-(\d+)/m.exec(text)?.[1])
      const actual = /^Actual[^\n]*: (.*)$/m.exec(text)?.[1]
      const v = differs(
        `seen`,
        `concurrent inputs`,
        { run: s.run, law, actual },
        { run: s.run, law, actual: o.own[s.run]![law] },
      )
      if (v) return v
    }
  // Each run's judge sees each of its requests once, each with the finding row of its own law and history.
  for (const run of [`A`, `B`]) {
    const mine = seen.filter((s) => s.run === run)
    const laws = mine
      .flatMap((s) => s.texts)
      .map((t) => Number(/^Law: lib\.law-(\d+)/m.exec(t)?.[1]))
      .sort()
    const owedLaws =
      run === `B` && h.same && !h.concurrent
        ? [...Array(h.requests).keys()].filter((i) => !answered(h).includes(i))
        : [...Array(h.requests).keys()]
    // The one candidate of each request: its bug, with that bug's key line.
    const candidates = mine.flatMap((s) =>
      s.texts.map((t, i) => {
        const law = Number(/^Law: lib\.law-(\d+)/m.exec(t)?.[1])
        const bug = `B${law % 2}`
        return (
          JSON.stringify(s.candidates[i]) ===
          JSON.stringify({ [bug]: `${bug} | a bug | x | abcdef12 | 2024` })
        )
      }),
    )
    const findings = mine.flatMap((s) =>
      s.texts.map((t, i) => {
        const law = /^Law: (lib\.law-\d+)/m.exec(t)?.[1]
        const history = /^History: (.*)$/m.exec(t)?.[1]
        return s.findings[i]!.includes(`${law}: ${history}`)
      }),
    )
    const v =
      differs(
        `seen`,
        `concurrent inputs`,
        { run, laws },
        { run, laws: owedLaws },
      ) ??
      differs(
        `seen`,
        `concurrent inputs`,
        { run, findings: findings.every(Boolean) },
        { run, findings: true },
      ) ??
      differs(
        `seen`,
        `concurrent inputs`,
        { run, candidates: candidates.every(Boolean) },
        { run, candidates: true },
      )
    if (v) return v
  }
  const asked = (run: string) =>
    seen.filter((s) => s.run === run).flatMap((s) => s.texts).length
  const verdicts = at(trace, `verdicts`) as
    { A: Array<unknown>; B: Array<unknown> } | undefined
  return (
    differs(`seen`, `concurrent inputs`, asked(`A`), h.requests) ??
    differs(`seen`, `concurrent inputs`, asked(`B`), o.bAsks) ??
    differs(
      `verdicts`,
      `concurrent inputs`,
      [verdicts?.A.length, verdicts?.B.length],
      [o.verdicts, o.verdicts],
    ) ??
    // Each verdict is a yes: the judge answered with the request's bug; an unanswered request has none.
    differs(
      `verdicts`,
      `concurrent inputs`,
      [...(verdicts?.A ?? []), ...(verdicts?.B ?? [])].every(
        (v) => (v as [string, boolean])[1],
      ),
      true,
    ) ??
    differs(`left`, `concurrent inputs`, at(trace, `left`), {
      other: [],
      runs: [],
    }) ??
    pass
  )
}

const CONCURRENT = `two runs at once with different evidence`
const AFTER = `a run after another with the same evidence`
const hist: fc.Arbitrary<Hist> = fc.record({
  // No request at all is a legal run too (a run with no stable flips): its judge folder may not exist yet.
  requests: fc.integer({ min: 0, max: 3 }),
  same: fc.boolean(),
  concurrent: fc.boolean(),
  partial: fc.boolean(),
})

oracleProperty({
  id: `bug-search.prefix.judge-inputs`,
  law: {
    statement: `For every two prefix runs on one repo, concurrent or not, each run's judge is shown that run's own evidence for each of its requests, a run whose requests an earlier run had judged asks nothing, and the judge folder keeps only its verdict pairs.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: two prefix runs on one repo at once are supported: for every two judge calls, concurrent or not, neither replaces the other's verdicts nor reads the other's request. packages/bug-search/README.md, prefix, The judge: "Its verdicts are kept per repo in \`<cache>/prefix/judge/<name>/\`" and "A request is not asked again while what the judge sees is unchanged".`,
    limits: `One repo; two runs of up to three requests (none too); a fake judge that answers one request per batch, one batch at a time, each with its bug.`,
  },
  owns: [`src/prefix/command.ts#askJudge`],
  histories: {
    arbitrary: hist,
    runs: 20,
    fixedSeeds: [20261201],
    states: [CONCURRENT, AFTER],
    constructed: [
      {
        name: CONCURRENT,
        enters: [CONCURRENT],
        build: (g: Hist): Hist => ({
          requests: Math.max(2, g.requests),
          same: false,
          concurrent: true,
          partial: g.partial,
        }),
      },
      {
        name: AFTER,
        enters: [AFTER],
        build: (g: Hist): Hist => ({
          requests: Math.max(2, g.requests),
          same: true,
          concurrent: false,
          partial: g.partial,
        }),
      },
    ],
  },
  model: owed,
  reached: (h: Hist) => [
    ...(h.concurrent && !h.same ? [CONCURRENT] : []),
    ...(!h.concurrent && h.same ? [AFTER] : []),
  ],
  driver: drive,
  check,
  calibrations: [
    {
      name: `a run's judge is shown the other run's value`,
      law: `concurrent inputs`,
      history: { constructed: CONCURRENT },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `seen`
            ? {
                ...o,
                value: (o.value as Array<Seen>).map((s) => ({
                  ...s,
                  texts: s.texts.map((t) =>
                    s.run === `A` ? t.replace(/"a(\d)"/, `"b$1"`) : t,
                  ),
                })),
              }
            : o,
        ),
    },
    {
      name: `a run after another asks the same requests again`,
      law: `concurrent inputs`,
      history: { constructed: AFTER },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `seen`
            ? {
                ...o,
                value: [
                  ...(o.value as Array<Seen>),
                  {
                    run: `B`,
                    texts: [`Actual (before the fix): "a0"`],
                    findings: [``],
                  },
                ],
              }
            : o,
        ),
    },
  ],
})
