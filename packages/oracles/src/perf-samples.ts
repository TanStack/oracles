/**
 * Offline statistics over raw per-sample series (design grammar v2: FP10 raw
 * per-sample storage, O3 matched A/B pairs, P5 paired tests and bootstrap
 * ratio CIs). The runner records samples, two arms in alternating rounds, so
 * round i of each arm forms a pair; this module is the only place samples
 * are reduced, and it compares arms as pairs, as Kyle's prototype analyzer
 * does (Wilcoxon signed-rank, a bootstrap over pair ratios, Holm-Bonferroni).
 * The statistics come from stdlib (Kyle Mathews, 2026-12-17: "use stdlib").
 */
import sample from '@stdlib/random-sample'
import wilcoxon from '@stdlib/stats-wilcoxon'
import {
  classifyWarmupRegime,
  holmBonferroni,
  theilSenSlope,
} from './perf-analyzer'
import type { WarmupRegime } from './perf-analyzer'

export interface WilcoxonResult {
  /** The positive rank sum. */
  readonly w: number
  /** Differences kept (zeros dropped). */
  readonly n: number
  /** Two-sided p. */
  readonly p: number
}

/**
 * The Wilcoxon signed-rank test of paired samples, by @stdlib/stats-wilcoxon
 * (R's `wilcox.test` semantics): zero differences dropped, exact p when at
 * most 50 remain and none was zero or tied, else the normal approximation
 * with tie and continuity correction. p is capped at 1, and is 1 when no
 * differences remain or there is one pair (where the library throws).
 */
export function wilcoxonSignedRank(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
): WilcoxonResult {
  if (a.length !== b.length) {
    throw new RangeError(`paired samples need equal lengths`)
  }
  const n = a.filter((v, i) => v !== b[i]).length
  if (n === 0) return { w: 0, n, p: 1 }
  // One pair: both signs are equally likely (the library needs two).
  if (a.length === 1) return { w: a[0]! > b[0]! ? 1 : 0, n, p: 1 }
  const r = wilcoxon([...a], [...b])
  return { w: r.statistic, n, p: Math.min(1, r.pValue) }
}

/** The sample median: the middle value, or the mean of the two middle values. */
export function median(xs: ReadonlyArray<number>): number {
  if (xs.length === 0) throw new RangeError(`median of an empty sample`)
  const s = [...xs].sort((a, z) => a - z)
  const mid = s.length >> 1
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

export interface RatioInterval {
  /** The median of the pair ratios a_i / b_i. */
  readonly ratio: number
  readonly lo: number
  readonly hi: number
  readonly level: number
}

/**
 * A percentile bootstrap interval (Efron 1979) for the median pair ratio:
 * each resample draws pairs with replacement from one seeded stream
 * (@stdlib/random-sample). The same seed and samples give the same interval.
 */
export function pairedRatioCi(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
  options: {
    readonly seed: number
    readonly resamples?: number
    readonly level?: number
  },
): RatioInterval {
  const resamples = options.resamples ?? 2000
  const level = options.level ?? 0.95
  if (a.length !== b.length || [...a, ...b].some((v) => !(v > 0))) {
    throw new RangeError(`pairedRatioCi needs equal-length positive samples`)
  }
  // stdlib takes seeds 1..2^32 - 1 and silently ignores 0 (unseeded).
  if (
    !Number.isInteger(options.seed) ||
    options.seed < 1 ||
    options.seed > 2 ** 32 - 1
  ) {
    throw new RangeError(`pairedRatioCi needs a seed in 1..2^32 - 1`)
  }
  const ratios = a.map((v, i) => v / b[i]!)
  const draw = sample.factory(ratios, { seed: options.seed })
  const boots: Array<number> = []
  for (let r = 0; r < resamples; r++) boots.push(median(draw()))
  boots.sort((x, z) => x - z)
  const tail = (1 - level) / 2
  return {
    ratio: median(ratios),
    lo: boots[Math.floor(tail * resamples)]!,
    hi: boots[Math.ceil((1 - tail) * resamples) - 1]!,
    level,
  }
}

/** One arm of a measurement as the runner records it: raw, never reduced. */
export interface RawArm {
  /** Wall ms of each timed batch, in the order taken. */
  readonly batchMs: ReadonlyArray<number>
  /** Runs per batch. */
  readonly inner: number
  /** When each batch began, in ms from the stage's start. */
  readonly startMs: ReadonlyArray<number>
  /** Sampled heap bytes of single runs, one per allocation sample. */
  readonly allocBytes: ReadonlyArray<number>
  /** Whether any run returned a promise. */
  readonly awaited: boolean
}

export interface ArmSummary {
  readonly medianMs: number
  readonly p95Ms: number
  readonly sampleMs: number
  readonly innerRepeats: number
  readonly awaited: boolean
  readonly warmup: { readonly headMs: number; readonly tailMs: number }
  readonly allocKB: number
  readonly warmupRegime: WarmupRegime
}

const sig6 = (v: number): number => Number(v.toPrecision(6))
const meanOf = (xs: ReadonlyArray<number>): number =>
  xs.reduce((s, v) => s + v, 0) / xs.length
const perRunOf = (arm: RawArm): Array<number> =>
  arm.batchMs.map((v) => v / arm.inner)

/** The per-run summary of a raw arm. */
export function summarizeArm(arm: RawArm): ArmSummary {
  const perRun = perRunOf(arm)
  const sorted = [...perRun].sort((a, z) => a - z)
  return {
    medianMs: sig6(median(perRun)),
    p95Ms: sig6(sorted[Math.floor(0.95 * sorted.length)]!),
    sampleMs: sig6(median(arm.batchMs)),
    innerRepeats: arm.inner,
    awaited: arm.awaited,
    // A tail far below the head means the JIT optimized the work away while
    // sampling (a warmup collapse).
    warmup: {
      headMs: sig6(meanOf(perRun.slice(0, 3))),
      tailMs: sig6(meanOf(perRun.slice(-3))),
    },
    allocKB: Number((median(arm.allocBytes) / 1024).toFixed(1)),
    warmupRegime: classifyWarmupRegime(perRun).regime,
  }
}

export interface ArmComparison extends RatioInterval {
  /** The two-sided Wilcoxon signed-rank p of the per-run pairs. */
  readonly p: number
}

/** Two arms of a relation compared as round-by-round pairs (design grammar O3). */
export function compareArms(
  a: RawArm,
  b: RawArm,
  options: { readonly seed: number },
): ArmComparison {
  const x = perRunOf(a)
  const y = perRunOf(b)
  return { ...pairedRatioCi(x, y, options), p: wilcoxonSignedRank(x, y).p }
}

/** A ladder point as the runner records it. */
export interface RawLadderPoint {
  readonly n: number
  readonly arms: { readonly subject: RawArm; readonly twin?: RawArm }
}

/** A ladder as the runner records it. */
export interface RawLadder {
  readonly desc: string
  readonly cold: boolean
  readonly points: ReadonlyArray<RawLadderPoint>
}

/** A Theil-Sen log-log slope over the ladder's sizes, to 2 decimals. */
function logSlope(
  points: ReadonlyArray<RawLadderPoint>,
  ys: ReadonlyArray<number>,
): number {
  return Number(
    theilSenSlope(
      points.map((p) => Math.log(p.n)),
      ys.map((y) => Math.log(y)),
    ).toFixed(2),
  )
}

/**
 * A raw ladder's report: each point's summaries and its subject-twin
 * comparison, and the ladder's wall, allocation and twin slopes.
 */
export function summarizeLadder(raw: RawLadder) {
  const points = raw.points.map(({ n, arms }) => ({
    n,
    ...summarizeArm(arms.subject),
    twin: arms.twin ? summarizeArm(arms.twin) : null,
    relation: arms.twin
      ? compareArms(arms.subject, arms.twin, { seed: n })
      : null,
  }))
  const twins = points.flatMap((p) => (p.twin ? [p.twin] : []))
  return {
    desc: raw.desc,
    cold: raw.cold,
    bWall: logSlope(
      raw.points,
      points.map((p) => Math.max(p.medianMs, 1e-6)),
    ),
    // Heap sampling resolves 1 KB (its 1024-byte interval): smaller is unmeasured.
    bAlloc: logSlope(
      raw.points,
      points.map((p) => Math.max(p.allocKB, 1)),
    ),
    bTwin:
      twins.length === points.length
        ? logSlope(
            raw.points,
            twins.map((t) => Math.max(t.medianMs, 1e-6)),
          )
        : null,
    warmupRegime: points.at(-1)?.warmupRegime ?? (`flat` as const),
    points,
  }
}

/**
 * Every raw ladder of a report summarized, each subject-twin relation with its
 * Holm-Bonferroni p over all the report's relations (Holm 1979), in ladder
 * then point order: many relations reach p < 0.05 by chance.
 */
export function summarizeLadders(raw: Readonly<Record<string, RawLadder>>) {
  const ladders = Object.entries(raw).map(
    ([id, ladder]) => [id, summarizeLadder(ladder)] as const,
  )
  const ps = ladders.flatMap(([, l]) =>
    l.points.flatMap((p) => (p.relation ? [p.relation.p] : [])),
  )
  const adjusted = holmBonferroni(ps)
  let k = 0
  return Object.fromEntries(
    ladders.map(([id, l]) => [
      id,
      {
        ...l,
        points: l.points.map((p) => ({
          ...p,
          relation: p.relation
            ? { ...p.relation, pHolm: adjusted[k++]! }
            : null,
        })),
      },
    ]),
  )
}
