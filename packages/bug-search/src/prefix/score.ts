/**
 * The prefix score: from an oracle's runs on a bench repo to the bugs it
 * catches. Pure: the runs and the judge's verdicts come in, the score goes
 * out. `tests/oracle/prefix-score.oracle.property.test.ts` holds its laws.
 *
 * For each known bug and each of its fixes, the oracle explored the fix's
 * parent (`fix^`) and every failure it found was replayed on the snapshot and
 * on the fix. A stable flip fails on the snapshot and passes on the fix.
 */

/** How to run one failure's history again: the framework's replay selection. */
export interface Replay {
  property: string
  /** vitest's test-name pattern that selects the failing test alone: the one the framework printed for it. */
  test: string
  /** A campaign's failure: its seed, path and unit. A fixed history has none, and reruns by its pattern. */
  seed?: number
  path?: string
  unit?: string
  /** The variables a campaign's Replay line lacks: the failure is kept, and is not replayed (it couldn't run). */
  lacks?: Array<string>
}

/** One law violation: the property (one law) and its shrunk history. */
export interface Failure {
  property: string
  /** The shrunk history, as the framework prints it. */
  history: string
  expected: string
  actual: string
  replay: Replay
}

export type Exploration =
  { failures: ReadonlyArray<Failure> } | { couldNotRun: string }

export type ReplayResult = `fail` | `pass` | { couldNotRun: string }

/** Failure key -> the failure's replay on one version. */
export type Replays = ReadonlyMap<string, ReplayResult>

export interface FixRuns {
  /** The exploration on fix^. */
  explore: Exploration
  snapshot: Replays
  fix: Replays
  /**
   * Placebo on: the same runs on (fix^^, fix^); `confounded` when fix^ is
   * another bug's fix; `no fix^^` when fix^ is a root commit.
   */
  placebo?:
    | `confounded`
    | `no fix^^`
    | { explore: Exploration; snapshot: Replays; after: Replays }
}

export interface BugRuns {
  id: string
  fixes: ReadonlyArray<FixRuns>
}

export interface BugScore {
  id: string
  caught: boolean
  /** The stable flips, distinct, in key order. */
  flips: Array<Failure>
  /** Flips shown to the judge, and how many it confirmed. */
  judged: number
  confirmed: number
  /** Some exploration or replay of this bug couldn't run. */
  couldNotRun: boolean
  /** Found failures that still fail on the fix. */
  stillFailOnFix: number
  /** Found failures that do not fail on the snapshot. */
  notOnSnapshot: number
}

export interface PrefixScore {
  total: number
  caught: Array<string>
  bugs: Array<BugScore>
  /** A judge decided `caught` (else any stable flip counts). */
  judged: boolean
  /** Judge requests that got no answer. */
  judgeMissing: number
  placebo?: {
    pairs: number
    /** Pairs whose runs couldn't run: neither noise nor skipped. */
    couldNotRun: number
    confounded: number
    noGrandparent: number
    flipped: Array<string>
  }
}

/** Stable flips a bug shows the judge. */
export const JUDGE_PER_BUG = 5

export const failureKey = (f: Pick<Failure, `property` | `history`>): string =>
  JSON.stringify([f.property, f.history])

/** The id of a judge request: the bug and the failure. */
export const requestKey = (bug: string, f: Failure): string =>
  `${bug}\u0000${failureKey(f)}`

/** Distinct found failures of an exploration, by key. */
function found(e: Exploration): Map<string, Failure> {
  return `failures` in e
    ? new Map(e.failures.map((f) => [failureKey(f), f]))
    : new Map()
}

/** Whether a run couldn't run: its exploration, or a replay of a failure it found (one that is not replayed too). */
const couldNotRun = (explore: Exploration, before: Replays, after: Replays) =>
  `couldNotRun` in explore ||
  [...found(explore)].some(
    ([k, f]) =>
      f.replay.lacks !== undefined ||
      typeof before.get(k) === `object` ||
      typeof after.get(k) === `object`,
  )

/** The failures of a run that fail on `before` and pass on `after`. */
function flipsOf(
  explore: Exploration,
  before: Replays,
  after: Replays,
): Map<string, Failure> {
  return new Map(
    [...found(explore)].filter(
      ([k]) => before.get(k) === `fail` && after.get(k) === `pass`,
    ),
  )
}

/** A failure's evidence: two fixes can find one failure with different values. */
const evidence = (f: Failure) =>
  JSON.stringify([f.expected, f.actual, f.replay])

/**
 * A bug's stable flips, one per failure in key order. When several fixes flip
 * the same failure, its evidence is the first in sorted `evidence` order, so
 * the judge sees the same request whatever order the fixes arrive in.
 */
function bugFlips(bug: BugRuns): Array<Failure> {
  const all = new Map<string, Map<string, Failure>>()
  for (const f of bug.fixes)
    for (const [k, x] of flipsOf(f.explore, f.snapshot, f.fix))
      all.set(k, (all.get(k) ?? new Map()).set(evidence(x), x))
  return [...all.keys()].sort().map((k) => {
    const byEvidence = all.get(k)!
    return byEvidence.get([...byEvidence.keys()].sort()[0]!)!
  })
}

/** The bugs in id order (ids are distinct). */
const inIdOrder = (bugs: ReadonlyArray<BugRuns>): Array<BugRuns> => {
  const byId = new Map(bugs.map((b) => [b.id, b]))
  return [...byId.keys()].sort().map((id) => byId.get(id)!)
}

/**
 * The flips a bug shows the judge: up to five, one per law in turn (law and
 * history in key order), so five flips of one law cannot hide the others.
 */
function judged(flips: ReadonlyArray<Failure>): Array<Failure> {
  // Each flip's rank within its law (flips arrive in key order); lower ranks first, then key order.
  const seen = new Map<string, number>()
  const ranked = flips.map((f) => {
    const rank = seen.get(f.property) ?? 0
    seen.set(f.property, rank + 1)
    return { f, rank }
  })
  // The sort is stable, so equal ranks keep key order.
  return ranked
    .sort((a, b) => a.rank - b.rank)
    .slice(0, JUDGE_PER_BUG)
    .map((r) => r.f)
}

/** The flips each bug shows the judge (see `judged`). */
export function judgeRequests(
  bugs: ReadonlyArray<BugRuns>,
): Array<{ bug: string; failure: Failure }> {
  return inIdOrder(bugs).flatMap((b) =>
    judged(bugFlips(b)).map((failure) => ({ bug: b.id, failure })),
  )
}

/**
 * The score. `verdicts` maps each judge request (`requestKey`) to the
 * judge's answer; an absent key is no answer. Without verdicts, any stable
 * flip counts.
 */
export function score(
  bugs: ReadonlyArray<BugRuns>,
  verdicts?: ReadonlyMap<string, boolean>,
): PrefixScore {
  let judgeMissing = 0
  const scored = inIdOrder(bugs).map((bug): BugScore => {
    const flips = bugFlips(bug)
    // Without verdicts the judge is not asked at all.
    const answers = verdicts
      ? judged(flips).map((f) => verdicts.get(requestKey(bug.id, f)))
      : []
    judgeMissing += answers.filter((a) => a === undefined).length
    const confirmed = answers.filter((a) => a === true).length
    const seen = (side: `snapshot` | `fix`, r: ReplayResult) => {
      const keys = new Set<string>()
      for (const f of bug.fixes)
        for (const k of found(f.explore).keys())
          if (f[side].get(k) === r) keys.add(k)
      return keys.size
    }
    return {
      id: bug.id,
      caught: verdicts ? confirmed > 0 : flips.length > 0,
      flips,
      judged: answers.length,
      confirmed,
      couldNotRun: bug.fixes.some((f) =>
        couldNotRun(f.explore, f.snapshot, f.fix),
      ),
      stillFailOnFix: seen(`fix`, `fail`),
      notOnSnapshot: seen(`snapshot`, `pass`),
    }
  })
  const pairs = bugs.flatMap((b) =>
    b.fixes.flatMap((f) => (f.placebo ? [{ bug: b.id, p: f.placebo }] : [])),
  )
  const placeboOn = bugs.some((b) => b.fixes.some((f) => f.placebo))
  const real = pairs.flatMap(({ bug, p }) =>
    typeof p === `string` ? [] : [{ bug, p }],
  )
  // A pair that couldn't run is counted apart: neither noise nor skipped.
  const stopped = real.filter(({ p }) =>
    couldNotRun(p.explore, p.snapshot, p.after),
  )
  return {
    total: scored.length,
    caught: scored.filter((b) => b.caught).map((b) => b.id),
    bugs: scored,
    judged: verdicts !== undefined,
    judgeMissing,
    ...(placeboOn
      ? {
          placebo: {
            pairs: real.length,
            couldNotRun: stopped.length,
            confounded: pairs.filter(({ p }) => p === `confounded`).length,
            noGrandparent: pairs.filter(({ p }) => p === `no fix^^`).length,
            flipped: [
              ...new Set(
                real
                  .filter(
                    ({ p }) =>
                      !couldNotRun(p.explore, p.snapshot, p.after) &&
                      flipsOf(p.explore, p.snapshot, p.after).size,
                  )
                  .map(({ bug }) => bug),
              ),
            ].sort(),
          },
        }
      : {}),
  }
}

/** Refuses a quiet report for a repo outside train: the command line checks this before it runs anything. */
export function assertQuietAllowed(o: { quiet: boolean; split: string }): void {
  if (o.quiet && o.split !== `train`)
    throw new Error(`--quiet is for train repos only (this repo is ${o.split})`)
}

/**
 * The report. The full report has one line per bug with its key line; the
 * quiet one only counts and bug ids, and refuses a repo outside train.
 */
export function reportLines(
  s: PrefixScore,
  o: { quiet: boolean; split: string; keyLines: ReadonlyMap<string, string> },
): Array<string> {
  assertQuietAllowed(o)
  const lines = o.quiet
    ? []
    : s.bugs.map(
        (b) =>
          `${b.id}\t${b.caught ? `CAUGHT` : `missed`}\tflips=${b.flips.length} judged=${b.confirmed}/${b.judged} not_on_snapshot=${b.notOnSnapshot} still_fail_on_fix=${b.stillFailOnFix}${b.couldNotRun ? ` couldnt_run` : ``}\t${o.keyLines.get(b.id) ?? ``}`,
      )
  lines.push(
    `oracle catches ${s.caught.length}/${s.total} bugs (${s.judged ? `judge-confirmed stable flips, ${s.judgeMissing} unanswered` : `stable flips, unjudged`})`,
    `caught ${s.caught.join(`,`) || `-`}`,
  )
  if (s.placebo)
    lines.push(
      `placebo: bugs that flip without their fix: ${s.placebo.flipped.join(`,`) || `-`} (from ${s.placebo.pairs} pairs, ${s.placebo.couldNotRun} of which couldn't run; ${s.placebo.confounded} skipped: fix^ is another bug's fix; ${s.placebo.noGrandparent} without fix^^: fix^ is a root commit)`,
    )
  return lines
}
