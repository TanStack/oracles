/**
 * This oracle owns the prefix plan: from the key's bugs to the runs the
 * command makes, the placebo pair of each fix, the text the judge sees, and
 * the judge's answers as verdicts. It owns `src/prefix/plan.ts`.
 *
 * ```ts
 * explorations([{ id: 'L1', pairs: [{ sha, before, after }] }]) // → one exploration of L1 on `before` (fix^)
 * replays(bugs, found, snapshot) // → each found failure on the snapshot and on its fix
 * placebo(fixes, keyShas) // → `confounded` when fix^ is a key fix, `no fix^^` when fix^ is a root commit, else the fix^^ tree
 * requestText('L1 | adds | …', failure) // → law, history, expected, actual; L1's line as the only candidate
 * verdicts(asked, { [id]: 'L1' }) // → confirmed; any other answer → not confirmed; none → no verdict
 * ```
 *
 * When is a placebo pair not a placebo? When the commit before the fix is
 * itself another bug's fix: the pair (fix^^, fix^) then contains that fix,
 * so a flip there is a catch, not noise. That holds for every fix the key
 * names, also one whose bug is unusable, because the commit still changed the
 * code.
 *
 * Laws. For every usable bug, the plan explores each fix's fix^ and replays
 * each failure found there on the snapshot and on that fix; unusable bugs are
 * listed apart and are not part of the total (what runs). For every fix, its
 * placebo pair is confounded when fix^ is any fix the key names, and is listed
 * as having no fix^^ when fix^ is a root commit (placebo). For every judge
 * request, the judge sees the law, the shrunk history, the expected and actual
 * values, and the bug's key line as the only candidate (judge text). For every
 * request, it is confirmed only when the judge answers with that bug's id; any
 * other answer is a no, and no answer is no verdict (verdicts).
 *
 * How the oracle knows. A history is a small key: up to three bugs with one
 * or two fixes over a pool of commits, some bugs unusable, some fixes whose
 * parent is another key fix or a root commit, explorations that found a
 * subset of a pool of failures or couldn't run, and the judge's answer to
 * each request (the bug's id, another id, "none", a non-string, or nothing).
 * The model states each rule over that key.
 *
 * Limits: commit and tree names are given; resolving them in git is the
 * command's. Bug ids are distinct (the key rejects a repeated id).
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  explorations,
  placebo,
  placeboFixes,
  replays,
  requestText,
  verdicts,
} from '../../src/prefix/plan.ts'
import { failureKey, requestKey } from '../../src/prefix/score.ts'
import type { Observation } from '@tanstack/oracles'
import type { Exploration, Failure } from '../../src/prefix/score.ts'

const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
const README = `packages/bug-search/README.md, prefix`
const seen = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value

// ---------- the key, as generated ----------

const POOL = 4
type Answer = `own` | `other` | `none` | `nonstring` | `absent`
type FixH = {
  commit: number
  parent: `key` | `root` | `plain`
  ran: boolean
  found: Array<boolean>
}
type BugH = { usable: boolean; fixes: Array<FixH>; answer: Answer }
type KeyH = { bugs: Array<BugH> }
const fixH: fc.Arbitrary<FixH> = fc.record({
  commit: fc.nat({ max: 5 }),
  parent: fc.constantFrom<FixH[`parent`]>(`key`, `root`, `plain`),
  ran: fc.oneof(
    { arbitrary: fc.constant(true), weight: 4 },
    { arbitrary: fc.constant(false), weight: 1 },
  ),
  found: fc.array(fc.boolean(), { minLength: POOL, maxLength: POOL }),
})
const keyH: fc.Arbitrary<KeyH> = fc.record({
  bugs: fc.array(
    fc.record({
      usable: fc.oneof(
        { arbitrary: fc.constant(true), weight: 3 },
        { arbitrary: fc.constant(false), weight: 1 },
      ),
      fixes: fc.array(fixH, { minLength: 1, maxLength: 2 }),
      answer: fc.constantFrom<Answer>(
        `own`,
        `other`,
        `none`,
        `nonstring`,
        `absent`,
      ),
    }),
    { minLength: 1, maxLength: 3 },
  ),
})

const bugId = (b: number) => `B${b}`
const line = (b: number) =>
  `B${b} | the bug's behavior | call -> wrong | f${b}00000 | 2024`
// Each fix of bug b has its own sha; its parent is another key fix, a root commit, or a plain commit.
const sha = (b: number, k: number) => `${b}${k}aaaaa`
// Failure 3's Replay line lacks its unit: it is kept, and never replayed.
const LACKS = 3
const failure = (i: number): Failure => ({
  property: `lib.law-${i % 2}`,
  history: `{"x":${i}}`,
  expected: `"e${i}"`,
  actual: `"a${i}"`,
  replay:
    i === LACKS
      ? {
          property: `lib.law-${i % 2}`,
          test: `^lib\\.law-${i % 2}(?: | > )fixed history: x$`,
          lacks: [`ORACLE_UNIT`],
        }
      : {
          property: `lib.law-${i % 2}`,
          unit: `random seed: generated`,
          test: `^lib\\.law-${i % 2}(?: | > )random seed: generated$`,
          seed: 3,
          path: `${i}`,
        },
})
type Plan = ReturnType<typeof resolve>
function resolve(h: KeyH) {
  const keyShas = h.bugs.flatMap((b, n) => b.fixes.map((_, k) => sha(n, k)))
  const bugs = h.bugs.flatMap((b, n) =>
    b.usable
      ? [
          {
            id: bugId(n),
            pairs: b.fixes.map((_, k) => ({
              sha: sha(n, k),
              before: `tree:${sha(n, k)}^`,
              after: `tree:${sha(n, k)}`,
            })),
          },
        ]
      : [],
  )
  const unusable = h.bugs.flatMap((b, n) =>
    b.usable
      ? []
      : [{ id: bugId(n), reason: `no fix sha found in the key line` }],
  )
  // A `key` parent is the first fix of the next bug (another key fix).
  const parentSha = (n: number, k: number, f: FixH) =>
    f.parent === `key` && h.bugs.length > 1
      ? sha((n + 1) % h.bugs.length, 0)
      : `p${n}${k}${f.parent}`
  const fixes = h.bugs.flatMap((b, n) =>
    b.usable
      ? b.fixes.map((f, k) => ({
          bug: bugId(n),
          sha: sha(n, k),
          parentSha: parentSha(n, k, f),
          grandparent: f.parent === `root` ? null : `tree:${sha(n, k)}^^`,
        }))
      : [],
  )
  const found = new Map<string, Exploration>(
    h.bugs.flatMap((b, n) =>
      b.usable
        ? b.fixes.map(
            (f, k) =>
              [
                `${bugId(n)}\u0000${sha(n, k)}`,
                f.ran
                  ? {
                      failures: [...Array(POOL).keys()]
                        .filter((i) => f.found[i])
                        .map(failure),
                    }
                  : { couldNotRun: `load failed` },
              ] as const,
          )
        : [],
    ),
  )
  return { h, keyShas, bugs, unusable, fixes, found }
}

// ---------- the driver ----------

/** Production's result, or the error it threw, as data: a throw is an observation the check rejects. */
const attempt = <TValue>(f: () => TValue): TValue | { threw: string } => {
  try {
    return f()
  } catch (e) {
    return { threw: e instanceof Error ? `${e.name}: ${e.message}` : String(e) }
  }
}

function drive(p: Plan, observe: (checkpoint: string, value: unknown) => void) {
  observe(
    `explorations`,
    attempt(() => explorations(p.bugs)),
  )
  observe(
    `replays`,
    attempt(() =>
      replays(p.bugs, p.found, `tree:snapshot`).map((r) => ({
        bug: r.bug,
        sha: r.sha,
        key: failureKey(r.failure),
        version: r.version,
        tree: r.tree,
      })),
    ),
  )
  observe(
    `placebo`,
    attempt(() => Object.fromEntries(placebo(p.fixes, new Set(p.keyShas)))),
  )
  const asked = p.bugs.flatMap((b) =>
    [...p.found.entries()]
      .filter(([k]) => k.startsWith(`${b.id}\u0000`))
      .flatMap(([, e]) => (`failures` in e ? e.failures.slice(0, 1) : []))
      .map((f) => ({ bug: b.id, failure: f })),
  )
  observe(
    `texts`,
    attempt(() =>
      asked.map((r) =>
        requestText(line(Number(r.bug.slice(1))), r.bug, r.failure),
      ),
    ),
  )
  const answerOf = (bug: string): unknown => {
    const a = p.h.bugs[Number(bug.slice(1))]!.answer
    return a === `own`
      ? bug
      : a === `other`
        ? `Z9`
        : a === `none`
          ? `none`
          : a === `nonstring`
            ? 42
            : undefined
  }
  const answers: Record<string, unknown> = {}
  for (const r of asked)
    if (p.h.bugs[Number(r.bug.slice(1))]!.answer !== `absent`)
      answers[requestKey(r.bug, r.failure)] = answerOf(r.bug)
  observe(
    `asked`,
    asked.map((r) => ({ bug: r.bug, key: requestKey(r.bug, r.failure) })),
  )
  observe(
    `verdicts`,
    attempt(() => Object.fromEntries(verdicts(asked, answers))),
  )
}

// ---------- the model and checks ----------

const sortJson = (xs: ReadonlyArray<unknown>) =>
  xs.map((x) => JSON.stringify(x)).sort()
/** A list observation in sorted JSON, or the value itself when production did not give a list. */
const listed = (v: unknown) => (Array.isArray(v) ? sortJson(v) : v)

function checkRuns(p: Plan, trace: ReadonlyArray<Observation>) {
  const owedExplore = p.bugs.flatMap((b) =>
    b.pairs.map((x) => ({ bug: b.id, sha: x.sha, tree: x.before })),
  )
  const owedReplay = p.bugs.flatMap((b) =>
    b.pairs.flatMap((x) => {
      const e = p.found.get(`${b.id}\u0000${x.sha}`)!
      // A failure whose Replay line lacks a variable is not replayed.
      return `failures` in e
        ? e.failures
            .filter((f) => f.replay.lacks === undefined)
            .flatMap((f) => [
              {
                bug: b.id,
                sha: x.sha,
                key: failureKey(f),
                version: `snapshot`,
                tree: `tree:snapshot`,
              },
              {
                bug: b.id,
                sha: x.sha,
                key: failureKey(f),
                version: `fix`,
                tree: x.after,
              },
            ])
        : []
    }),
  )
  return (
    differs(
      `explorations`,
      `what runs`,
      listed(seen(trace, `explorations`)),
      sortJson(owedExplore),
    ) ??
    differs(
      `replays`,
      `what runs`,
      listed(seen(trace, `replays`)),
      sortJson(owedReplay),
    ) ??
    pass
  )
}

function checkPlacebo(p: Plan, trace: ReadonlyArray<Observation>) {
  const keys = new Set(p.keyShas)
  const owed = Object.fromEntries(
    p.fixes.map((f) => [
      `${f.bug}\u0000${f.sha}`,
      keys.has(f.parentSha)
        ? `confounded`
        : f.grandparent === null
          ? `no fix^^`
          : { tree: f.grandparent },
    ]),
  )
  return differs(`placebo`, `placebo`, seen(trace, `placebo`), owed) ?? pass
}

/** Whether a line of `text` that starts with `label` (any case) holds `value` and not `other`. */
const labeled = (text: string, label: string, value: string, other: string) =>
  text
    .split(`\n`)
    .some(
      (l) =>
        l.toLowerCase().startsWith(label) &&
        l.includes(value) &&
        !l.includes(other),
    )

function checkText(p: Plan, trace: ReadonlyArray<Observation>) {
  const got = seen(trace, `texts`)
  if (!Array.isArray(got))
    return differs(`texts`, `judge text`, got, `a list of texts`) ?? pass
  const texts = got as Array<{
    text: string
    finding: string
    candidates: Record<string, string>
  }>
  const asked = (seen(trace, `asked`) ?? []) as Array<{
    bug: string
    key: string
  }>
  for (const [i, t] of texts.entries()) {
    // Production's output, before the check trusts its shape.
    const raw = t as unknown as
      { text?: unknown; candidates?: unknown } | undefined
    if (
      typeof raw?.text !== `string` ||
      typeof raw.candidates !== `object` ||
      raw.candidates === null
    )
      return (
        differs(`texts`, `judge text`, t, `a text with its candidates`) ?? pass
      )
    const bug = asked[i]!.bug
    const [property, history] = JSON.parse(
      asked[i]!.key.split(`\u0000`)[1]!,
    ) as [string, string]
    const n = Number(history.match(/\d+/)![0])
    const f = failure(n)
    const v =
      differs(`texts`, `judge text`, Object.keys(t.candidates), [bug]) ??
      differs(
        `texts`,
        `judge text`,
        t.candidates[bug],
        line(Number(bug.slice(1))),
      ) ??
      differs(
        `texts`,
        `judge text`,
        [property, history].every((x) => t.text.includes(x)),
        true,
      ) ??
      // Each value under its own label: the expected value on a line named expected, the actual on one named actual.
      differs(
        `texts`,
        `judge text`,
        labeled(t.text, `expected`, f.expected, f.actual) &&
          labeled(t.text, `actual`, f.actual, f.expected),
        true,
      ) ??
      // The finding line the judge reads names the law and the start of the history.
      differs(
        `texts`,
        `judge text`,
        typeof t.finding === `string` &&
          t.finding.includes(`${property}: ${history.slice(0, 200)}`),
        true,
      )
    if (v) return v
  }
  void p
  return pass
}

function checkVerdicts(p: Plan, trace: ReadonlyArray<Observation>) {
  const asked = (seen(trace, `asked`) ?? []) as Array<{
    bug: string
    key: string
  }>
  const owed: Record<string, boolean> = {}
  for (const r of asked) {
    const a = p.h.bugs[Number(r.bug.slice(1))]!.answer
    if (a !== `absent`) owed[r.key] = a === `own`
  }
  return differs(`verdicts`, `verdicts`, seen(trace, `verdicts`), owed) ?? pass
}

const states = [
  `an unusable bug`,
  `fix^ is another bug's fix`,
  `fix^ is a root commit`,
  `an exploration that couldn't run`,
  `an answer that is not the bug's id`,
  `a failure whose Replay line lacks a variable`,
]
const reached = (p: Plan) => [
  ...(p.unusable.length ? [states[0]!] : []),
  ...(p.fixes.some((f) => p.keyShas.includes(f.parentSha)) ? [states[1]!] : []),
  ...(p.fixes.some((f) => f.grandparent === null) ? [states[2]!] : []),
  ...([...p.found.values()].some((e) => `couldNotRun` in e)
    ? [states[3]!]
    : []),
  ...(p.h.bugs.some(
    (b, n) =>
      b.usable &&
      b.fixes.some((f) => f.ran && f.found.some(Boolean)) &&
      [`other`, `none`, `nonstring`].includes(b.answer) &&
      n >= 0,
  )
    ? [states[4]!]
    : []),
  ...(p.h.bugs.some(
    (b) => b.usable && b.fixes.some((f) => f.ran && f.found[LACKS]),
  )
    ? [states[5]!]
    : []),
]
const two = (g: KeyH): Array<BugH> => [g.bugs[0]!, g.bugs[1] ?? g.bugs[0]!]
const constructed = [
  {
    name: states[0]!,
    enters: [states[0]!],
    build: (g: KeyH): KeyH => ({
      bugs: [{ ...g.bugs[0]!, usable: false }, ...g.bugs.slice(1)],
    }),
  },
  {
    name: states[1]!,
    enters: [states[1]!],
    build: (g: KeyH): KeyH => ({
      bugs: two(g).map((b, i) => ({
        ...b,
        usable: true,
        fixes: [{ ...b.fixes[0]!, parent: i === 0 ? `key` : `plain` }],
      })),
    }),
  },
  {
    name: states[2]!,
    enters: [states[2]!],
    build: (g: KeyH): KeyH => ({
      bugs: [
        {
          ...g.bugs[0]!,
          usable: true,
          fixes: [{ ...g.bugs[0]!.fixes[0]!, parent: `root` }],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: states[3]!,
    enters: [states[3]!],
    build: (g: KeyH): KeyH => ({
      bugs: [
        {
          ...g.bugs[0]!,
          usable: true,
          fixes: [{ ...g.bugs[0]!.fixes[0]!, ran: false }],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: states[4]!,
    enters: [states[4]!],
    build: (g: KeyH): KeyH => ({
      bugs: [
        {
          ...g.bugs[0]!,
          usable: true,
          answer: `nonstring`,
          fixes: [
            {
              ...g.bugs[0]!.fixes[0]!,
              ran: true,
              found: [true, false, true, false],
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
]
constructed.push({
  name: states[5]!,
  enters: [states[5]!],
  build: (g: KeyH): KeyH => ({
    bugs: [
      {
        ...g.bugs[0]!,
        usable: true,
        fixes: [
          {
            ...g.bugs[0]!.fixes[0]!,
            ran: true,
            found: [true, false, false, true],
          },
        ],
      },
      ...g.bugs.slice(1),
    ],
  }),
})
const histories = {
  arbitrary: keyH,
  runs: 100,
  fixedSeeds: [20261124],
  states,
  constructed,
}

oracleProperty({
  id: `bug-search.prefix.what-runs`,
  law: {
    statement: `For every usable bug, the plan explores each fix's fix^ and replays each failure found there on the snapshot and on that fix, except a failure whose Replay line lacks its seed, path or unit, which is not replayed; unusable bugs are listed apart and are not part of the total.`,
    authority: `${README}, prefix: "For each usable bug, \`prefix\` explores the commit before each of its fixes (fix^) with the oracle files" and each failure "is replayed exactly, by its property, unit, seed and path, on the snapshot and on the fix"; Answer keys: "A bug is unusable, and is listed apart and left out of the total". ${DECIDED}: prefix leaves unusable bugs out of the total and lists them. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23: explore each bug's fix^, confirm by exact replay. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: a failure whose Replay line lacks one of its variables is kept and counts as unable to replay.`,
    limits: `Up to three bugs with two fixes each and four failures, the fourth with a Replay line that lacks its unit. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/plan.ts#explorations`, `src/prefix/plan.ts#replays`],
  histories,
  resolve,
  model: () => undefined,
  reached,
  driver: drive,
  check: checkRuns,
  calibrations: [
    {
      name: `a failure whose Replay line lacks its unit is replayed`,
      law: `what runs`,
      history: { constructed: states[5]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `replays`
            ? {
                ...o,
                value: [
                  ...(o.value as Array<unknown>),
                  {
                    bug: `B0`,
                    sha: `00aaaaa`,
                    key: failureKey(failure(LACKS)),
                    version: `snapshot`,
                    tree: `tree:snapshot`,
                  },
                ],
              }
            : o,
        ),
    },
    {
      name: `an unusable bug is explored`,
      law: `what runs`,
      history: { constructed: states[0]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `explorations`
            ? {
                ...o,
                value: [
                  ...(o.value as Array<unknown>),
                  { bug: `B0`, sha: `00aaaaa`, tree: `tree:00aaaaa^` },
                ],
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.placebo`,
  law: {
    statement: `For every fix, its placebo pair (fix^^, fix^) is confounded when fix^ is any fix the key names, usable or not, and is listed as having no fix^^ when fix^ is a root commit.`,
    authority: `${README}, prefix, Placebo: "A pair is skipped and counted when its fix^ is a fix the key names (that pair holds a fix), or when fix^ is a root commit (no fix^^)." ${DECIDED}: a pair with no fix^^ is listed, not skipped silently.`,
    limits: `Commit and tree names are given; resolving them in git is the command's.`,
  },
  owns: [`src/prefix/plan.ts#placebo`],
  histories,
  resolve,
  model: () => undefined,
  reached,
  driver: drive,
  check: checkPlacebo,
  calibrations: [
    {
      name: `a pair whose fix^ is a key fix counts as a placebo`,
      law: `placebo`,
      history: { constructed: states[1]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `placebo`
            ? {
                ...o,
                value: Object.fromEntries(
                  Object.entries(o.value as Record<string, unknown>).map(
                    ([k, v]) => [k, v === `confounded` ? { tree: `x` } : v],
                  ),
                ),
              }
            : o,
        ),
    },
  ],
})

// ---------- the placebo's trees ----------

/** The fix^^ trees a placebo plan asks for, and the inputs it gives `placebo`, with git and the tree cache faked. */
async function drivePlaceboTrees(
  p: Plan,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const parentOf = new Map(p.fixes.map((f) => [f.sha, f.parentSha]))
  const treeOf = new Map(p.fixes.map((f) => [f.sha, f.grandparent]))
  const asked: Array<string> = []
  try {
    const fixes = await placeboFixes(
      p.bugs,
      new Set(p.keyShas),
      (fix) => Promise.resolve(parentOf.get(fix)!),
      (fix) => {
        asked.push(fix)
        return Promise.resolve(treeOf.get(fix) ?? null)
      },
    )
    observe(`fixes`, fixes)
  } catch (e) {
    observe(`threw`, e instanceof Error ? e.message : String(e))
  }
  observe(`asked`, [...asked].sort())
}

oracleProperty({
  id: `bug-search.prefix.placebo-trees`,
  law: {
    statement: `For every placebo plan, prefix builds the fix^^ tree of exactly the pairs that are not confounded, and gives the placebo rule each fix's parent and, for those pairs, that tree.`,
    authority: `${README}, prefix, Placebo: a pair is skipped when its fix^ is a fix the key names. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: prefix --placebo builds no fix^^ tree for a confounded pair.`,
    limits: `Commits and trees are given by fakes; resolving them in git and building them are the tree cache's.`,
  },
  owns: [`src/prefix/plan.ts#placeboFixes`],
  histories,
  resolve,
  model: (p: Plan) => {
    const confounded = (f: Plan[`fixes`][number]) =>
      p.keyShas.includes(f.parentSha)
    return {
      asked: p.fixes
        .filter((f) => !confounded(f))
        .map((f) => f.sha)
        .sort(),
      fixes: p.fixes.map((f) => ({
        ...f,
        grandparent: confounded(f) ? null : f.grandparent,
      })),
    }
  },
  reached,
  driver: drivePlaceboTrees,
  check: (_p, trace, owed) =>
    differs(`threw`, `placebo trees`, seen(trace, `threw`), undefined) ??
    differs(`asked`, `placebo trees`, seen(trace, `asked`), owed.asked) ??
    differs(`fixes`, `placebo trees`, seen(trace, `fixes`), owed.fixes) ??
    pass,
  calibrations: [
    {
      name: `the fix^^ tree of a confounded pair is built`,
      law: `placebo trees`,
      history: { constructed: states[1]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `asked`
            ? { ...o, value: [...(o.value as Array<string>), `00aaaaa`].sort() }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.judge-text`,
  law: {
    statement: `For every judge request, the judge sees the law, the shrunk history, the expected and actual values, and the bug's key line as the only candidate.`,
    authority: `${README}, prefix, Caught: "shown its law, history, expected and actual values, with the bug's key line as the only candidate."`,
    limits: `The judge's own limit applies: it sees the first 1,500 code points of a request.`,
  },
  owns: [`src/prefix/plan.ts#requestText`],
  histories,
  resolve,
  model: () => undefined,
  reached,
  driver: drive,
  check: checkText,
  calibrations: [
    {
      // Both values are there, under each other's label: the judge reads the reported behavior as the required one.
      name: `the judge is shown expected and actual swapped`,
      law: `judge text`,
      history: { constructed: states[4]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `texts`
            ? {
                ...o,
                value: (o.value as Array<{ text: string }>).map((t) => ({
                  ...t,
                  text: t.text
                    .split(`\n`)
                    .map((l) =>
                      l
                        .replace(/^(Expected: )(.*)$/, `$1@@`)
                        .replace(
                          /^(Actual \(before the fix\): )(.*)$/,
                          (_m, a: string) =>
                            `${a}${
                              (t.text.match(/^Expected: (.*)$/m) ?? [])[1] ?? ``
                            }`,
                        ),
                    )
                    .join(`\n`)
                    .replace(
                      `@@`,
                      (t.text.match(/^Actual \(before the fix\): (.*)$/m) ??
                        [])[1] ?? ``,
                    ),
                })),
              }
            : o,
        ),
    },
    {
      name: `the judge is shown every bug`,
      law: `judge text`,
      history: { constructed: states[4]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `texts`
            ? {
                ...o,
                value: (
                  o.value as Array<{
                    text: string
                    candidates: Record<string, string>
                  }>
                ).map((t) => ({
                  ...t,
                  candidates: { ...t.candidates, Z9: `Z9 | another bug` },
                })),
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.verdicts`,
  law: {
    statement: `For every judge request, it is confirmed only when the judge answers with that bug's id; any other answer is a no, and no answer is no verdict.`,
    authority: `${README}, prefix, Caught: "with a judge, the judge confirms one of the bug's stable flips". ${DECIDED}: approved as law X5.`,
    limits: `Answers come from the judge's batches; asking it is the judge's contract.`,
  },
  owns: [`src/prefix/plan.ts#verdicts`],
  histories,
  resolve,
  model: () => undefined,
  reached,
  driver: drive,
  check: checkVerdicts,
  calibrations: [
    {
      name: `any answer confirms`,
      law: `verdicts`,
      history: { constructed: states[4]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `verdicts`
            ? {
                ...o,
                value: Object.fromEntries(
                  Object.keys(o.value as Record<string, boolean>).map((k) => [
                    k,
                    true,
                  ]),
                ),
              }
            : o,
        ),
    },
  ],
})
