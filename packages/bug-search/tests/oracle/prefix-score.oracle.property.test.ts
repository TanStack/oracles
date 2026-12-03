/**
 * This oracle owns how `prefix` turns its runs into a score: which failures
 * are stable flips, which bugs are caught, the noise it reports beside them,
 * and the quiet report. It owns `src/prefix/score.ts`.
 *
 * ```ts
 * score([{ id: 'L1', fixes: [{ explore: [F], snapshot: { F: 'fail' }, fix: { F: 'pass' } }] }], { 'L1 F': true })
 *   // → L1 caught: F is a stable flip and the judge confirmed it
 * score([{ id: 'L1', fixes: [{ explore: [F], snapshot: { F: 'pass' }, fix: { F: 'pass' } }] }])
 *   // → L1 missed: F does not fail on the snapshot
 * score(bugs, verdicts) // → the same score for any order of bugs, fixes, failures and replays
 * reportLines(result, { quiet: true, split: 'train' }) // → counts and bug ids, never key text
 * reportLines(result, { quiet: true, split: 'test' }) // → throws
 * ```
 *
 * Why does a failure that the oracle finds just before a fix, and that the
 * fix makes pass, still earn nothing? Because it must also fail on the
 * snapshot: a failure that first appears after the snapshot was brought in
 * by a later commit, not by the bug the key names.
 *
 * Three parts carry the score. The exploration is the oracle's run on a fix's
 * parent (`fix^`), which finds failures, each a law and a shrunk history. The
 * replay runs one found history again on the snapshot and on the fix. The
 * judge looks at up to five of a bug's flips and says whether each shows that
 * bug.
 *
 * Laws. For every known bug, a failure found by exploring its `fix^` is a
 * stable flip when its replay fails on the snapshot and passes on the fix,
 * and none of those runs couldn't run (stable flip). For every bug, it is
 * caught when the judge confirms one of at most five of its stable flips,
 * each shown with the oracle's expected and actual values and the bug as the
 * only candidate; with no judge, any stable flip counts (caught). For every
 * bug, the report gives the found failures that are not flips, those that
 * still fail on the fix and those that do not fail on the snapshot, and with
 * placebo on the same rule over (`fix^^`, `fix^`), skipping a pair whose
 * `fix^` is another bug's fix, and counting apart a pair that couldn't run,
 * which is neither noise nor skipped (noise). The quiet report holds counts and bug
 * ids only, and refuses a repo outside train (quiet report). The score does
 * not depend on the order its runs arrive in (order). Scoring returns for
 * every set of runs (no throw).
 *
 * How the oracle knows. A history is a small bench: up to three bugs, each
 * with one or two fixes, a pool of seven failures that share properties and
 * histories in each combination (a fix may carry its own values for a
 * failure, so two fixes can find one failure with different values), every
 * replay outcome (fail, pass, couldn't run), the judge's answer to each flip
 * (yes, no, or no answer), and placebo on or off. The model states each law
 * over that bench. Which five flips go to the judge is the scorer's choice,
 * so the check accepts any five of the flips, each with the values of a fix
 * where it flipped, and judges `caught` by the ones it chose. The quiet
 * report holds only its count, caught and placebo lines. The order law is a
 * relation: the driver scores the bench and a shuffled copy of it.
 *
 * Limits: at most three bugs and two fixes each; the judge's verdicts are
 * given, not asked (the judge itself is not owned here).
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  failureKey,
  judgeRequests,
  reportLines,
  score,
} from '../../src/prefix/score.ts'
import type { Observation } from '@tanstack/oracles'
import type {
  BugRuns,
  Exploration,
  Failure,
  FixRuns,
  PrefixScore,
  ReplayResult,
} from '../../src/prefix/score.ts'

/** The law's own limit: the judge sees at most five of a bug's stable flips (README, Caught). */
const JUDGED = 5

// ---------- the bench, as generated ----------

/**
 * A replay's outcome; `unplayed` (on the snapshot side only) is a failure whose Replay line lacks a variable: it is
 * kept, never replayed, and its replays couldn't run on either side.
 */
type Outcome = `fail` | `pass` | `cnr` | `unplayed`
type Answer = `yes` | `no` | `none`
const POOL = 7
type RunsH = {
  cnr: boolean
  found: Array<boolean>
  before: Array<Outcome>
  after: Array<Outcome>
}
// `variant`: this fix's failures carry their own values (two fixes can find one failure with different values).
type FixH = {
  runs: RunsH
  placebo: `confounded` | `no fix^^` | RunsH
  variant: boolean
}
type BugH = { fixes: Array<FixH>; answers: Array<Answer> }
type Bench = {
  bugs: Array<BugH>
  judge: boolean
  placebo: boolean
  split: `train` | `test`
  shuffle: Array<number>
}

const outcome = fc.constantFrom<Outcome>(`fail`, `pass`, `cnr`)
const outcomeBefore = fc.oneof(
  { arbitrary: outcome, weight: 6 },
  { arbitrary: fc.constant<Outcome>(`unplayed`), weight: 1 },
)
const runsH: fc.Arbitrary<RunsH> = fc.record({
  // A run that couldn't run is rarer than one that ran.
  cnr: fc.oneof(
    { arbitrary: fc.constant(false), weight: 4 },
    { arbitrary: fc.constant(true), weight: 1 },
  ),
  found: fc.array(fc.boolean(), { minLength: POOL, maxLength: POOL }),
  before: fc.array(outcomeBefore, { minLength: POOL, maxLength: POOL }),
  after: fc.array(outcome, { minLength: POOL, maxLength: POOL }),
})
const bench: fc.Arbitrary<Bench> = fc.record({
  bugs: fc.array(
    fc.record({
      fixes: fc.array(
        fc.record({
          runs: runsH,
          placebo: fc.oneof(
            fc.constant<`confounded`>(`confounded`),
            fc.constant<`no fix^^`>(`no fix^^`),
            runsH,
          ),
          variant: fc.boolean(),
        }),
        { minLength: 1, maxLength: 2 },
      ),
      answers: fc.array(fc.constantFrom<Answer>(`yes`, `no`, `none`), {
        minLength: POOL,
        maxLength: POOL,
      }),
    }),
    { minLength: 1, maxLength: 3 },
  ),
  judge: fc.boolean(),
  placebo: fc.boolean(),
  split: fc.constantFrom<`train` | `test`>(`train`, `test`),
  shuffle: fc.array(fc.nat({ max: 1000 }), { minLength: 8, maxLength: 8 }),
})

// The pool: failure i is property p(LAW[i]) with history h(floor(i / 2)), so
// two failures can share a property, or a history, but never both. The laws
// have four, two and one failures: one law alone can fill the five the judge
// is shown.
const LAW = [0, 1, 0, 2, 0, 1, 0]
const failure = (i: number, variant = false, lacks = false): Failure => ({
  property: `p${LAW[i]}`,
  history: `{"h":${Math.floor(i / 2)}}`,
  expected: `"e${i}"`,
  actual: variant ? `"v${i}"` : `"a${i}"`,
  // A Replay line without its unit: the failure's own test, and the variable it lacks.
  replay: lacks
    ? {
        property: `p${LAW[i]}`,
        test: `^p${LAW[i]}(?: | > )fixed history: h$`,
        lacks: [`ORACLE_UNIT`],
      }
    : {
        seed: 1,
        path: `${i}`,
        property: `p${LAW[i]}`,
        unit: `random seed: generated`,
        test: `^p${LAW[i]}(?: | > )random seed: generated$`,
      },
})
const key = (i: number) => failureKey(failure(i))
const bugId = (b: number) => `B${b}`
const keyText = (b: number) => `SECRET-KEY-TEXT-${b}`

// ---------- the plan: the bench as the scorer's input ----------

const replay = (o: Outcome): ReplayResult =>
  o === `cnr` || o === `unplayed` ? { couldNotRun: `replay failed` } : o
const exploration = (r: RunsH, variant = false): Exploration =>
  r.cnr
    ? { couldNotRun: `load failed` }
    : {
        failures: [...Array(POOL).keys()]
          .filter((i) => r.found[i])
          .map((i) => failure(i, variant, r.before[i] === `unplayed`)),
      }
const replays = (r: RunsH, side: `before` | `after`) =>
  new Map(
    [...Array(POOL).keys()]
      // An unplayed failure is never replayed: the prefix command has no result for it.
      .filter((i) => !r.cnr && r.found[i] && r.before[i] !== `unplayed`)
      .map((i) => [key(i), replay(r[side][i]!)] as const),
  )
const fixRuns = (f: FixH, placebo: boolean): FixRuns => ({
  explore: exploration(f.runs, f.variant),
  snapshot: replays(f.runs, `before`),
  fix: replays(f.runs, `after`),
  ...(placebo
    ? {
        placebo:
          f.placebo === `confounded` || f.placebo === `no fix^^`
            ? f.placebo
            : {
                explore: exploration(f.placebo),
                snapshot: replays(f.placebo, `before`),
                after: replays(f.placebo, `after`),
              },
      }
    : {}),
})
const bugRuns = (h: Bench): Array<BugRuns> =>
  h.bugs.map((b, i) => ({
    id: bugId(i),
    fixes: b.fixes.map((f) => fixRuns(f, h.placebo)),
  }))
const verdictsOf = (
  h: Bench,
  asked: ReadonlyArray<{ bug: string; failure: Failure }>,
) => {
  if (!h.judge) return undefined
  const v = new Map<string, boolean>()
  for (const r of asked) {
    const b = Number(r.bug.slice(1))
    const i = [...Array(POOL).keys()].find(
      (j) => key(j) === failureKey(r.failure),
    )!
    const a = h.bugs[b]!.answers[i]!
    if (a !== `none`)
      v.set(`${r.bug}\u0000${failureKey(r.failure)}`, a === `yes`)
  }
  return v
}

// A copy of the input in another order: bugs, fixes, found failures and replay maps.
function shuffled(bugs: Array<BugRuns>, s: Array<number>): Array<BugRuns> {
  const turn = <T>(xs: ReadonlyArray<T>, n: number): Array<T> =>
    xs.length
      ? [...xs.slice(n % xs.length), ...xs.slice(0, n % xs.length)].reverse()
      : []
  const map = <TValue>(m: ReadonlyMap<string, TValue>, n: number) =>
    new Map(turn([...m], n))
  const ex = (e: Exploration, n: number): Exploration =>
    `failures` in e ? { failures: turn(e.failures, n) } : e
  return turn(
    bugs.map((b, i) => ({
      id: b.id,
      fixes: turn(
        b.fixes.map((f) => ({
          explore: ex(f.explore, s[1]! + i),
          snapshot: map(f.snapshot, s[2]! + i),
          fix: map(f.fix, s[3]! + i),
          ...(f.placebo === undefined
            ? {}
            : {
                placebo:
                  typeof f.placebo === `string`
                    ? f.placebo
                    : {
                        explore: ex(f.placebo.explore, s[4]!),
                        snapshot: map(f.placebo.snapshot, s[5]!),
                        after: map(f.placebo.after, s[6]!),
                      },
              }),
        })),
        s[7]! + i,
      ),
    })),
    s[0]!,
  )
}

// ---------- the model: each law over the bench ----------

const ran = (r: RunsH, i: number) => !r.cnr && r.found[i]!
/** Failure i's outcome on one side: an unplayed failure is unplayed on both. */
const sideOf = (r: RunsH, side: `before` | `after`, i: number): Outcome =>
  r.before[i] === `unplayed` ? `unplayed` : r[side][i]!
/** A replay that couldn't run: it ran and failed to run, or it was never played. */
const noRun = (o: Outcome) => o === `cnr` || o === `unplayed`
const flipIn = (r: RunsH, i: number) =>
  ran(r, i) &&
  sideOf(r, `before`, i) === `fail` &&
  sideOf(r, `after`, i) === `pass`
const flipsOf = (b: BugH) =>
  [...Array(POOL).keys()]
    .filter((i) => b.fixes.some((f) => flipIn(f.runs, i)))
    .map(key)
type Owed = {
  bugs: Array<{
    id: string
    flips: Array<string>
    /** For each flip, the values it may be shown with: those of a fix where it flipped. */
    values: Map<string, Array<string>>
    couldNotRun: boolean
    stillFailOnFix: number
    notOnSnapshot: number
  }>
  judge: boolean
  placebo?: {
    pairs: number
    couldNotRun: number
    confounded: number
    noGrandparent: number
    flipped: Array<string>
  }
  answers: Map<string, Answer>
  split: `train` | `test`
}
function owed(h: Bench): Owed {
  const count = (b: BugH, side: `before` | `after`, o: Outcome) =>
    [...Array(POOL).keys()].filter((i) =>
      b.fixes.some((f) => ran(f.runs, i) && sideOf(f.runs, side, i) === o),
    ).length
  const answers = new Map<string, Answer>()
  h.bugs.forEach((b, n) => {
    for (const i of Array(POOL).keys())
      answers.set(`${bugId(n)}\u0000${key(i)}`, b.answers[i]!)
  })
  const real = h.bugs
    .flatMap((b) => b.fixes.map((f) => f.placebo))
    .filter((p): p is RunsH => typeof p === `object`)
  // A pair whose runs couldn't run: its exploration, or a replay of a failure it found (as for a bug).
  const pairCouldNotRun = (r: RunsH) =>
    r.cnr ||
    [...Array(POOL).keys()].some(
      (i) =>
        ran(r, i) &&
        (noRun(sideOf(r, `before`, i)) || noRun(sideOf(r, `after`, i))),
    )
  return {
    bugs: h.bugs.map((b, n) => ({
      id: bugId(n),
      flips: flipsOf(b),
      values: new Map(
        [...Array(POOL).keys()].map((i) => [
          key(i),
          b.fixes
            .filter((f) => flipIn(f.runs, i))
            .map((f) => {
              const x = failure(i, f.variant)
              return JSON.stringify([x.expected, x.actual])
            }),
        ]),
      ),
      couldNotRun: b.fixes.some(
        (f) =>
          f.runs.cnr ||
          [...Array(POOL).keys()].some(
            (i) =>
              ran(f.runs, i) &&
              (noRun(sideOf(f.runs, `before`, i)) ||
                noRun(sideOf(f.runs, `after`, i))),
          ),
      ),
      stillFailOnFix: count(b, `after`, `fail`),
      notOnSnapshot: count(b, `before`, `pass`),
    })),
    judge: h.judge,
    ...(h.placebo
      ? {
          placebo: {
            pairs: real.length,
            couldNotRun: real.filter(pairCouldNotRun).length,
            confounded: h.bugs
              .flatMap((b) => b.fixes)
              .filter((f) => f.placebo === `confounded`).length,
            noGrandparent: h.bugs
              .flatMap((b) => b.fixes)
              .filter((f) => f.placebo === `no fix^^`).length,
            flipped: h.bugs
              .map((b, n) => ({ b, n }))
              .filter(({ b }) =>
                // A pair that couldn't run is neither noise nor skipped: it is counted apart.
                b.fixes.some(
                  (f) =>
                    typeof f.placebo === `object` &&
                    !pairCouldNotRun(f.placebo) &&
                    [...Array(POOL).keys()].some((i) =>
                      flipIn(f.placebo as RunsH, i),
                    ),
                ),
              )
              .map(({ n }) => bugId(n)),
          },
        }
      : {}),
    answers,
    split: h.split,
  }
}

// ---------- the driver: the real scorer ----------

function drive(
  h: Bench,
  observe: (checkpoint: string, value: unknown) => void,
) {
  try {
    const bugs = bugRuns(h)
    const asked = judgeRequests(bugs)
    const result = score(bugs, verdictsOf(h, asked))
    observe(
      `asked`,
      asked.map((r) => ({
        bug: r.bug,
        key: failureKey(r.failure),
        expected: r.failure.expected,
        actual: r.failure.actual,
      })),
    )
    observe(`score`, plainScore(result))
    const again = shuffled(bugs, h.shuffle)
    observe(
      `shuffled`,
      plainScore(score(again, verdictsOf(h, judgeRequests(again)))),
    )
    const lines = (quiet: boolean, split: string) => {
      try {
        return reportLines(result, {
          quiet,
          split,
          keyLines: new Map(h.bugs.map((_, n) => [bugId(n), keyText(n)])),
        })
      } catch (e) {
        return { threw: e instanceof Error ? e.message : String(e) }
      }
    }
    observe(`quiet`, lines(true, h.split))
    observe(`full`, lines(false, h.split))
  } catch (e) {
    observe(`threw`, e instanceof Error ? e.message : String(e))
  }
}
const plainScore = (s: PrefixScore) => JSON.parse(JSON.stringify(s)) as unknown

// ---------- the checks ----------

type Seen = {
  asked?: Array<{ bug: string; key: string; expected: string; actual: string }>
  score?: PrefixScore
  shuffled?: unknown
  quiet?: Array<string> | { threw: string }
  full?: Array<string> | { threw: string }
  threw?: string
}
const seen = (trace: ReadonlyArray<Observation>): Seen =>
  Object.fromEntries(trace.map((o) => [o.checkpoint, o.value]))
const bugOf = (s: Seen, id: string) => s.score?.bugs.find((b) => b.id === id)

const checkFlips = (_h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  for (const b of o.bugs) {
    const got = bugOf(s, b.id)
    const v =
      differs(
        `score`,
        `stable flip`,
        got?.flips.map(failureKey).sort(),
        [...b.flips].sort(),
      ) ?? differs(`score`, `stable flip`, got?.couldNotRun, b.couldNotRun)
    if (v) return v
  }
  return (
    differs(`score`, `stable flip`, s.score?.bugs.length, o.bugs.length) ?? pass
  )
}

const checkCaught = (_h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  let missing = 0
  const caught: Array<string> = []
  for (const b of o.bugs) {
    const mine = (s.asked ?? []).filter((r) => r.bug === b.id)
    const asked = mine.map((r) => r.key)
    const v =
      differs(
        `asked`,
        `caught`,
        asked.length,
        Math.min(JUDGED, b.flips.length),
      ) ??
      differs(`asked`, `caught`, new Set(asked).size, asked.length) ??
      differs(
        `asked`,
        `caught`,
        asked.every((k) => b.flips.includes(k)),
        true,
      ) ??
      // Each request carries the expected and actual values of a fix where its flip happened.
      differs(
        `asked`,
        `caught`,
        mine.every((r) =>
          (b.values.get(r.key) ?? []).includes(
            JSON.stringify([r.expected, r.actual]),
          ),
        ),
        true,
      )
    if (v) return v
    const answers = asked.map((k) => o.answers.get(`${b.id}\u0000${k}`)!)
    const isCaught = o.judge ? answers.includes(`yes`) : b.flips.length > 0
    if (o.judge) missing += answers.filter((a) => a === `none`).length
    if (isCaught) caught.push(b.id)
    const got = bugOf(s, b.id)
    const w =
      differs(`score`, `caught`, got?.caught, isCaught) ??
      differs(`score`, `caught`, got?.judged, o.judge ? asked.length : 0) ??
      differs(
        `score`,
        `caught`,
        got?.confirmed,
        o.judge ? answers.filter((a) => a === `yes`).length : 0,
      )
    if (w) return w
  }
  return (
    differs(`score`, `caught`, s.score?.caught, caught.sort()) ??
    differs(`score`, `caught`, s.score?.judgeMissing, missing) ??
    differs(`score`, `caught`, s.score?.judged, o.judge) ??
    pass
  )
}

const checkNoise = (_h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  for (const b of o.bugs) {
    const got = bugOf(s, b.id)
    const v =
      differs(`score`, `noise`, got?.stillFailOnFix, b.stillFailOnFix) ??
      differs(`score`, `noise`, got?.notOnSnapshot, b.notOnSnapshot)
    if (v) return v
  }
  const line = (r: Array<string> | { threw: string } | undefined) =>
    Array.isArray(r) ? r.find((l) => l.startsWith(`placebo:`)) : undefined
  const owedLine = o.placebo
    ? `placebo: bugs that flip without their fix: ${o.placebo.flipped.join(`,`) || `-`} (from ${o.placebo.pairs} pairs, ${o.placebo.couldNotRun} of which couldn't run; ${o.placebo.confounded} skipped: fix^ is another bug's fix; ${o.placebo.noGrandparent} without fix^^: fix^ is a root commit)`
    : undefined
  return (
    differs(`score`, `noise`, s.score?.placebo, o.placebo) ??
    // The report carries the placebo result, in both forms (outside train only the full one).
    differs(`full`, `noise`, line(s.full), owedLine) ??
    (o.split === `train`
      ? differs(`quiet`, `noise`, line(s.quiet), owedLine)
      : undefined) ??
    pass
  )
}

const checkQuiet = (_h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  if (o.split !== `train`)
    return (
      differs(
        `quiet`,
        `quiet report`,
        typeof s.quiet === `object` && `threw` in s.quiet,
        true,
      ) ?? pass
    )
  const text = Array.isArray(s.quiet) ? s.quiet.join(`\n`) : undefined
  const full = Array.isArray(s.full) ? s.full.join(`\n`) : ``
  for (const n of o.bugs.keys()) {
    const v = differs(
      `quiet`,
      `quiet report`,
      text?.includes(keyText(n)),
      false,
    )
    if (v) return v
  }
  const caught = s.score?.caught ?? []
  // Every quiet line is a count line, the caught ids, or the placebo line: nothing else.
  const permitted = [
    /^oracle catches \d+\/\d+ bugs \((judge-confirmed stable flips, \d+ unanswered|stable flips, unjudged)\)$/,
    /^caught (-|B\d+(,B\d+)*)$/,
    /^placebo: bugs that flip without their fix: (-|B\d+(,B\d+)*) \(from \d+ pairs, \d+ of which couldn't run; \d+ skipped: fix\^ is another bug's fix; \d+ without fix\^\^: fix\^ is a root commit\)$/,
  ]
  const stray = Array.isArray(s.quiet)
    ? s.quiet.filter((l) => !permitted.some((re) => re.test(l)))
    : [`no quiet report`]
  return (
    differs(`quiet`, `quiet report`, stray, []) ??
    differs(
      `quiet`,
      `quiet report`,
      text?.includes(`caught ${caught.join(`,`) || `-`}`),
      true,
    ) ??
    differs(
      `quiet`,
      `quiet report`,
      text?.includes(`${caught.length}/${o.bugs.length}`),
      true,
    ) ??
    // The full report is the one that carries the key: so the quiet one dropped it.
    differs(
      `full`,
      `quiet report`,
      o.bugs.every((_, n) => full.includes(keyText(n))),
      true,
    ) ??
    pass
  )
}

const checkOrder = (_h: Bench, trace: ReadonlyArray<Observation>) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  return differs(`shuffled`, `order`, s.shuffled, s.score) ?? pass
}

const checkReturns = (h: Bench, trace: ReadonlyArray<Observation>) => {
  const s = seen(trace)
  return (
    differs(`threw`, `no throw`, s.threw, undefined) ??
    differs(`full`, `no throw`, Array.isArray(s.full), true) ??
    (h.split === `train`
      ? differs(`quiet`, `no throw`, Array.isArray(s.quiet), true)
      : undefined) ??
    pass
  )
}

// ---------- states and histories ----------

const reached = (h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => [
  ...(o.bugs.some((b) => b.flips.length > JUDGED)
    ? [`more flips than the judge sees`]
    : []),
  ...(h.bugs.some((b) =>
    b.fixes.some((f) =>
      [...Array(POOL).keys()].some(
        (i) =>
          ran(f.runs, i) &&
          f.runs.before[i] === `pass` &&
          f.runs.after[i] === `pass`,
      ),
    ),
  )
    ? [`found after the snapshot`]
    : []),
  ...(o.bugs.some((b) => b.couldNotRun) ? [`a run that couldn't run`] : []),
  ...(h.placebo &&
  h.bugs.some((b) => b.fixes.some((f) => f.placebo === `confounded`))
    ? [`a confounded placebo pair`]
    : []),
  ...(h.placebo &&
  h.bugs.some((b) =>
    b.fixes.some(
      (f) =>
        typeof f.placebo === `object` &&
        (f.placebo.cnr ||
          [...Array(POOL).keys()].some(
            (i) =>
              ran(f.placebo as RunsH, i) &&
              (f.placebo as RunsH).before[i] === `fail` &&
              (f.placebo as RunsH).after[i] === `cnr`,
          )),
    ),
  )
    ? [`a placebo pair that couldn't run`]
    : []),
  ...(h.judge &&
  (seen(trace).asked ?? []).some(
    (r) => o.answers.get(`${r.bug}\u0000${r.key}`) === `none`,
  )
    ? [`a judge that does not answer`]
    : []),
  ...(h.bugs.some((b) =>
    [...Array(POOL).keys()].some(
      (i) =>
        b.fixes.filter((f) => flipIn(f.runs, i)).length > 1 &&
        new Set(b.fixes.filter((f) => flipIn(f.runs, i)).map((f) => f.variant))
          .size > 1,
    ),
  )
    ? [`two fixes flip one failure with different values`]
    : []),
  ...(h.split === `test` ? [`quiet outside train`] : []),
  ...(h.bugs.some((b) =>
    b.fixes.some((f) =>
      [...Array(POOL).keys()].some(
        (i) => ran(f.runs, i) && f.runs.before[i] === `unplayed`,
      ),
    ),
  )
    ? [`a failure whose Replay line lacks a variable`]
    : []),
]
const all = (o: Outcome) => Array<Outcome>(POOL).fill(o)
const allFound = Array<boolean>(POOL).fill(true)
const flipsEverywhere: RunsH = {
  cnr: false,
  found: allFound,
  before: all(`fail`),
  after: all(`pass`),
}
const constructed = [
  {
    // Failure 0 would flip if it were replayed (it passes on the fix); its Replay line lacks its unit, so it is not.
    name: `a failure whose Replay line lacks a variable`,
    enters: [`a failure whose Replay line lacks a variable`],
    build: (g: Bench): Bench => ({
      ...g,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: {
                ...flipsEverywhere,
                before: [`unplayed`, ...all(`fail`).slice(1)],
              },
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: `more flips than the judge sees`,
    enters: [`more flips than the judge sees`],
    build: (g: Bench): Bench => ({
      ...g,
      judge: true,
      split: `train`,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: flipsEverywhere,
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: `found after the snapshot`,
    enters: [`found after the snapshot`],
    build: (g: Bench): Bench => ({
      ...g,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: {
                cnr: false,
                found: allFound,
                before: all(`pass`),
                after: all(`pass`),
              },
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: `a run that couldn't run`,
    enters: [`a run that couldn't run`],
    build: (g: Bench): Bench => ({
      ...g,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: { ...g.bugs[0]!.fixes[0]!.runs, cnr: true },
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: `a confounded placebo pair`,
    enters: [`a confounded placebo pair`],
    build: (g: Bench): Bench => ({
      ...g,
      placebo: true,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: g.bugs[0]!.fixes[0]!.runs,
              placebo: `confounded`,
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    // A placebo pair with a flip whose other replay couldn't run: counted apart, neither noise nor skipped.
    name: `a placebo pair that couldn't run`,
    enters: [`a placebo pair that couldn't run`],
    build: (g: Bench): Bench => ({
      ...g,
      placebo: true,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: g.bugs[0]!.fixes[0]!.runs,
              placebo: {
                cnr: false,
                found: allFound,
                before: all(`fail`),
                after: [`pass`, `cnr`, `pass`, `pass`, `pass`, `pass`, `pass`],
              },
              variant: false,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    // A bug with stable flips that the judge is asked about and does not answer.
    name: `a judge that does not answer`,
    enters: [`a judge that does not answer`],
    build: (g: Bench): Bench => ({
      ...g,
      judge: true,
      bugs: [
        {
          fixes: [
            {
              runs: flipsEverywhere,
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
          ],
          answers: Array<Answer>(POOL).fill(`none`),
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    // Two fixes of one bug flip the same failures, each with its own values: the judge's evidence must not follow
    // the order the fixes arrive in.
    name: `two fixes flip one failure with different values`,
    enters: [`two fixes flip one failure with different values`],
    build: (g: Bench): Bench => ({
      ...g,
      bugs: [
        {
          ...g.bugs[0]!,
          fixes: [
            {
              runs: flipsEverywhere,
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: false,
            },
            {
              runs: flipsEverywhere,
              placebo: g.bugs[0]!.fixes[0]!.placebo,
              variant: true,
            },
          ],
        },
        ...g.bugs.slice(1),
      ],
    }),
  },
  {
    name: `quiet outside train`,
    enters: [`quiet outside train`],
    build: (g: Bench): Bench => ({ ...g, split: `test` }),
  },
]
const states = constructed.map((c) => c.name)
const histories = {
  arbitrary: bench,
  runs: 100,
  fixedSeeds: [20261123],
  states,
  constructed,
}
const README = `packages/bug-search/README.md, prefix`
const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23`

oracleProperty({
  id: `bug-search.prefix.stable-flip`,
  law: {
    statement: `For every known bug, a failure found by exploring its fix^ is a stable flip when its replay fails on the snapshot and passes on the fix, and none of those runs couldn't run; a failure whose Replay line lacks its seed, path or unit is no flip, and its replays count as runs that couldn't run.`,
    authority: `${README}, prefix, Stable flip: "a found failure whose replay fails on the snapshot and passes on the fix, with none of those runs unable to run." ${DECIDED}: explore each bug's fix^, confirm by exact replay on the snapshot and the fix. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: a failure whose Replay line lacks one of its variables is kept, counts as unable to replay, and gives no flip; the rest of the run is scored.`,
    limits: `At most three bugs with two fixes each, and a pool of seven failures. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkFlips,
  calibrations: [
    {
      name: `a failure that never failed on the snapshot counts`,
      law: `stable flip`,
      history: { constructed: `found after the snapshot` },
      corrupt: (trace) => {
        const s = seen(trace)
        if (!s.score) return undefined
        const bugs = s.score.bugs.map((b, n) =>
          n === 0 ? { ...b, flips: [failure(0)] } : b,
        )
        return trace.map((o) =>
          o.checkpoint === `score` ? { ...o, value: { ...s.score, bugs } } : o,
        )
      },
    },
    {
      name: `a failure whose Replay line lacks its unit flips`,
      law: `stable flip`,
      history: { constructed: `a failure whose Replay line lacks a variable` },
      corrupt: (trace) => {
        const s = seen(trace)
        if (!s.score) return undefined
        const bugs = s.score.bugs.map((b, n) =>
          n === 0 ? { ...b, flips: [failure(0, false, true), ...b.flips] } : b,
        )
        return trace.map((o) =>
          o.checkpoint === `score` ? { ...o, value: { ...s.score, bugs } } : o,
        )
      },
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.caught`,
  law: {
    statement: `For every bug, it is caught when the judge confirms one of at most five of its stable flips, each shown with the oracle's expected and actual values and the bug as the only candidate; with no judge, any stable flip counts.`,
    authority: `${README}, prefix, Caught: "with a judge, the judge confirms one of the bug's stable flips (at most 5, one per law before any law gets a second), shown its law, history, expected and actual values, with the bug's key line as the only candidate. With \`--judge none\`, any stable flip counts."`,
    limits: `The judge's answers are given; asking it is the judge's own contract. Which five flips are asked is the scorer's choice. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkCaught,
  calibrations: [
    {
      name: `the judge sees every flip`,
      law: `caught`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace, plan) => {
        const every = flipsOf(plan.bugs[0]!).map((k, i) => ({
          bug: `B0`,
          key: k,
          ...valuesOf(i),
        }))
        return trace.map((o) =>
          o.checkpoint === `asked` ? { ...o, value: every } : o,
        )
      },
    },
    {
      // A scorer that showed six would still pass a check that read its own limit: the law's limit is five.
      name: `the judge sees six flips`,
      law: `caught`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace, plan) => {
        const six = flipsOf(plan.bugs[0]!)
          .slice(0, 6)
          .map((k, i) => ({ bug: `B0`, key: k, ...valuesOf(i) }))
        return trace.map((o) =>
          o.checkpoint === `asked` ? { ...o, value: six } : o,
        )
      },
    },
    {
      name: `the judge is shown no values`,
      law: `caught`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `asked`
            ? {
                ...o,
                value: (o.value as NonNullable<Seen[`asked`]>).map((r) => ({
                  ...r,
                  expected: ``,
                  actual: ``,
                })),
              }
            : o,
        ),
    },
  ],
})

// The values failure i carries in a fix with no variant (the constructed history's).
const valuesOf = (i: number) => ({
  expected: failure(i).expected,
  actual: failure(i).actual,
})
const propertyOf = (k: string) => (JSON.parse(k) as [string, string])[0]
const checkSpread = (_h: Bench, trace: ReadonlyArray<Observation>, o: Owed) => {
  const s = seen(trace)
  if (s.threw !== undefined)
    return differs(`threw`, `no throw`, s.threw, undefined) ?? pass
  for (const b of o.bugs) {
    if (b.flips.length <= JUDGED) continue
    const asked = (s.asked ?? [])
      .filter((r) => r.bug === b.id)
      .map((r) => propertyOf(r.key))
    const laws = new Set(b.flips.map(propertyOf)).size
    const v = differs(
      `asked`,
      `spread`,
      new Set(asked).size,
      Math.min(JUDGED, laws),
    )
    if (v) return v
  }
  return pass
}

oracleProperty({
  id: `bug-search.prefix.spread`,
  law: {
    statement: `For every bug with more than five stable flips, the five it shows the judge cover as many different laws as it has, up to five: one per law before any law gets a second.`,
    authority: `${DECIDED.replace(`2026-11-23`, `2026-11-24`)}: spread the judged flips across laws, since five flips of one law can hide the rest.`,
    limits: `At most three bugs with two fixes each, and a pool of seven failures over three laws. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkSpread,
  calibrations: [
    {
      name: `the judge sees one law's flips only`,
      law: `spread`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `asked`
            ? {
                ...o,
                value: [0, 3, 6, 0, 3].map((i) => ({
                  bug: `B0`,
                  key: failureKey(failure(i)),
                  ...valuesOf(i),
                })),
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.noise`,
  law: {
    statement: `For every bug, the report gives the found failures that are not stable flips, those that still fail on the fix and those that do not fail on the snapshot; with placebo on, it applies the stable-flip rule to each (fix^^, fix^) pair, skipping and counting a pair whose fix^ is another bug's fix and a pair with no fix^^, and counting apart a pair whose runs couldn't run, which is neither noise nor skipped.`,
    authority: `${README}, prefix: the report line per bug holds "failures not on the snapshot and failures that still fail on the fix"; Placebo: "With \`--placebo\` the same rules run on (fix^^, fix^), a pair without the fix. A pair is skipped and counted when its fix^ is a fix the key names (that pair holds a fix), or when fix^ is a root commit (no fix^^)." ${DECIDED}: the noise is the found failures that are not flips. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the placebo line also counts the (fix^^, fix^) pairs whose runs couldn't run, as the main report counts bugs that couldn't run; such a pair is neither noise nor skipped.`,
    limits: `Whether a pair is confounded is given; finding it from the key's fixes is the command's. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkNoise,
  calibrations: [
    {
      name: `a confounded pair counts as a placebo pair`,
      law: `noise`,
      history: { constructed: `a confounded placebo pair` },
      corrupt: (trace) => {
        const s = seen(trace)
        if (!s.score?.placebo) return undefined
        const placebo = { ...s.score.placebo, pairs: s.score.placebo.pairs + 1 }
        return trace.map((o) =>
          o.checkpoint === `score`
            ? { ...o, value: { ...s.score, placebo } }
            : o,
        )
      },
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.quiet-report`,
  law: {
    statement: `For every score, the quiet report holds counts and bug ids only, never key text, and quiet mode refuses a repo outside train.`,
    authority: `${README}, prefix options, \`--quiet\`: "Counts and bug ids only, no key text; refused for a repo outside \`train\`".`,
    limits: `Key text is matched as the whole key line. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkQuiet,
  calibrations: [
    {
      name: `the quiet report carries a raw failure value`,
      law: `quiet report`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace) => {
        const quiet = seen(trace).quiet
        if (!Array.isArray(quiet)) return undefined
        return trace.map((o) =>
          o.checkpoint === `quiet` ? { ...o, value: [...quiet, `"a3"`] } : o,
        )
      },
    },
    {
      name: `the quiet report carries a key line`,
      law: `quiet report`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace) => {
        const quiet = seen(trace).quiet
        if (!Array.isArray(quiet)) return undefined
        return trace.map((o) =>
          o.checkpoint === `quiet`
            ? { ...o, value: [...quiet, keyText(0)] }
            : o,
        )
      },
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.order`,
  law: {
    statement: `For every set of runs, the score is the same whatever order its bugs, fixes, found failures and replays arrive in.`,
    authority: `${DECIDED}: approved as a law of the scorer (runs finish in parallel, in any order).`,
    limits: `Eight rotations and reversals of the input, not every permutation. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkOrder,
  calibrations: [
    {
      name: `the evidence follows the fix order`,
      law: `order`,
      history: {
        constructed: `two fixes flip one failure with different values`,
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `shuffled` && o.value !== null
            ? { ...o, value: { ...(o.value as object), total: -1 } }
            : o,
        ),
    },
    {
      name: `the shuffled bench scores differently`,
      law: `order`,
      history: { constructed: `more flips than the judge sees` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `shuffled`
            ? { ...o, value: { different: true } }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.prefix.no-throw`,
  law: {
    statement: `For every set of runs, including one where every run couldn't run, scoring and the full report return.`,
    authority: `${DECIDED}: approved as a law of the scorer.`,
    limits: `The quiet report outside train throws by the quiet-report law. Bug ids are distinct (the key rejects a repeated id).`,
  },
  owns: [`src/prefix/score.ts`],
  histories,
  model: owed,
  reached,
  driver: drive,
  check: checkReturns,
  calibrations: [
    {
      name: `scoring threw`,
      law: `no throw`,
      history: { constructed: `a run that couldn't run` },
      corrupt: (trace) => [...trace, { checkpoint: `threw`, value: `boom` }],
    },
    {
      name: `the full report threw`,
      law: `no throw`,
      history: { constructed: `a run that couldn't run` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `full` ? { ...o, value: { threw: `boom` } } : o,
        ),
    },
  ],
})
