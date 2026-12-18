/**
 * Literate oracle for `src/perf-samples.ts`: the statistics that compare two
 * arms of a performance relation from their raw per-sample series.
 *
 * ```ts
 * wilcoxonSignedRank([1.1, 0.9, 1.0], [2.1, 1.9, 2.0]) // → { w: 0, n: 3, p: 0.25 }
 * pairedRatioCi(a, b, { seed: 7 })                   // → { ratio, lo, hi, level: 0.95 }
 * ```
 *
 * Why this exists. A performance law relates two runs (before and after, an
 * input and its metamorphic partner, the original and a planted mutant). Wall
 * time enters only as matched A/B samples judged by a nonparametric test and a
 * ratio with its confidence interval, never one number against a threshold
 * (design grammar v2: FP1, FP10, O3 "matched-seed A/B ... paired ... + bootstrap
 * ratio CIs", P5). The runner samples the two arms in alternating rounds, so
 * round i of arm a and round i of arm b form a pair that shares the machine's
 * state at that moment; the comparison is paired, as Kyle's prototype analyzer
 * is (`performance-oracles-skill/phase2-analyzer.py`, "Paired A/A & A/B Twins
 * (Wilcoxon + Paired Bootstrap 95% CI + Holm-Bonferroni)").
 *
 * The laws:
 * 1. Wilcoxon signed-rank, as scipy.stats.wilcoxon computes it with its
 *    defaults (decision A, Kyle Mathews, 2026-12-17). For every two
 *    equal-length samples, the zero differences a_i - b_i are dropped, the
 *    rest are ranked by absolute value (ties at their mean rank), W is the
 *    smaller of the positive and negative rank sums, and p is two-sided:
 *    twice the share of the 2^n sign patterns whose positive rank sum is at
 *    most W, when no difference was zero or tied and at most 50 remain, or
 *    when some was and the input has at most 13 pairs (SciPy's Notes); else
 *    the normal approximation with tie correction and no continuity
 *    correction. p = 1 when no differences remain. Unequal lengths are a
 *    RangeError.
 * 2. Paired ratio interval. For every two equal-length samples of positive
 *    values, the ratio is the median of the per-pair ratios a_i / b_i; the
 *    percentile bootstrap interval over those pairs is ordered, lies between
 *    the smallest and the largest pair ratio, is the same for the same seed,
 *    and scales exactly with a (a times 2^k gives the interval times 2^k). A
 *    non-positive value or unequal lengths are a RangeError.
 * 3. Calibration under drift. Across many seeded trials in which both arms
 *    share each round's machine drift, the interval covers the true ratio in
 *    at least 87% of trials (the bootstrap's measured coverage, less noise), the test rejects equal arms (p < 0.05) in at most
 *    10%, and it separates a 1.5x or larger shift in at least 90%: what pairing
 *    buys (an unpaired test loses that power to the drift).
 * 4. Raw arms (below). 5. Ladders (below). 6. Relations across the Node
 *    stage, with Holm-Bonferroni over every relation point (below).
 *
 * The models are independent of the libraries: the exact p by enumerating
 * every sign pattern, the normal CDF by Simpson integration, the median by
 * sorting, and the interval's laws as bounds rather than a
 * re-run of the resampling.
 *
 * Limits: the calibration law samples log-normal arms with log-normal drift.
 */
import { resolve } from 'node:path'
import fc from 'fast-check'
import {
  differs,
  oracleProperty,
  pass,
  violation,
} from '../src/oracle-property'
import { startAnalysis } from '../src/analysis-bridge'
import { classifyWarmupRegime } from '../src/perf-analyzer'
import type { Observation } from '../src/oracle-property'
import type { RawArm, RawLadder } from '../src/perf-raw'

const AUTHORITY = `Design grammar v2 (FP1, FP10, O3 matched A/B pairs, P5 ABTest + BootRatioCI); Kyle Mathews's prototype analyzer (gist 8a92ff4b, phase2-analyzer.py:394-418: paired bootstrap of per-pair ratios, Wilcoxon signed-rank, Holm-Bonferroni); Wilcoxon 1945; Kyle Mathews, 2026-12-17, decision A (statistics from established Python libraries: scipy.stats.wilcoxon and scipy.stats.bootstrap 1.17, statsmodels multipletests holm, numpy quantile); Efron 1979; Holm 1979`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Production: the Python analysis package, through its bridge
// ============================================================================

interface Wilcoxon {
  readonly w: number
  readonly n: number
  readonly p: number
}
interface Interval {
  readonly ratio: number
  readonly lo: number
  readonly hi: number
  readonly level: number
}

const analysis = startAnalysis(resolve(process.cwd(), `analysis`))
const py = {
  wilcoxon: (a: ReadonlyArray<number>, b: ReadonlyArray<number>) =>
    analysis.call(`wilcoxonSignedRank`, a, b) as Promise<Wilcoxon>,
  ci: (
    a: ReadonlyArray<number>,
    b: ReadonlyArray<number>,
    seed: number,
    resamples: number,
  ) =>
    analysis.call(`pairedRatioCi`, a, b, seed, resamples) as Promise<Interval>,
  summarizeArm: (arm: RawArm) =>
    analysis.call(`summarizeArm`, arm) as Promise<Record<string, unknown>>,
  compareArms: (a: RawArm, b: RawArm, seed: number) =>
    analysis.call(`compareArms`, a, b, seed) as Promise<
      Interval & { readonly p: number }
    >,
  summarizeLadder: (raw: RawLadder) =>
    analysis.call(`summarizeLadder`, raw) as Promise<LadderReport>,
  summarizeNodeStage: (
    ladders: Readonly<Record<string, RawLadder>>,
    relations: ReadonlyArray<Record<string, unknown>>,
    roundsFloor: number,
  ) =>
    analysis.call(
      `summarizeNodeStage`,
      ladders,
      relations,
      roundsFloor,
    ) as Promise<Record<string, unknown>>,
}

interface LadderReport extends Record<string, unknown> {
  readonly bWall: number
  readonly bAlloc: number
}

// ============================================================================
// Shared models
// ============================================================================

/** The standard normal CDF, by Simpson's rule on its density. */
function normalCdf(z: number): number {
  const steps = 4000
  const hi = Math.min(Math.abs(z), 40)
  const h = hi / steps
  const phi = (t: number): number =>
    Math.exp((-t * t) / 2) / Math.sqrt(2 * Math.PI)
  let sum = phi(0) + phi(hi)
  for (let i = 1; i < steps; i++) sum += (i % 2 === 1 ? 4 : 2) * phi(i * h)
  const half = (sum * h) / 3
  return z >= 0 ? 0.5 + half : 0.5 - half
}

/** The sample median, by sorting. */
function modelMedian(xs: ReadonlyArray<number>): number {
  const s = [...xs].sort((a, z) => a - z)
  return s.length % 2 === 1
    ? s[(s.length - 1) / 2]!
    : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2
}

/** Mean ranks of the values, 1-based, by counting smaller and equal values. */
function modelRanks(values: ReadonlyArray<number>): Array<number> {
  return values.map((v) => {
    const below = values.filter((x) => x < v).length
    const equal = values.filter((x) => x === v).length
    return below + (equal + 1) / 2
  })
}

// ============================================================================
// Law 1: Wilcoxon signed-rank
// ============================================================================

interface PairHistory {
  /** Pair i is (a, a - delta): deltas from a small set make zeros and ties. */
  readonly pairs: ReadonlyArray<{ readonly a: number; readonly delta: number }>
  /** Drop b's first element (an unpaired input), for 1..14 pairs. */
  readonly unequal: boolean
}

const aValueArb = fc.double({ min: 10, max: 20, noNaN: true })

const pairArb: fc.Arbitrary<PairHistory> = fc.record({
  pairs: fc.oneof(
    {
      weight: 6,
      arbitrary: fc.array(
        fc.record({
          a: aValueArb,
          delta: fc.oneof(
            fc.constantFrom(0, 1, -1, 2),
            fc.double({ min: -5, max: 5, noNaN: true }),
          ),
        }),
        { maxLength: 14 },
      ),
    },
    // Long continuous samples take the approximation past 50 differences.
    {
      weight: 1,
      arbitrary: fc.array(
        fc.record({
          a: aValueArb,
          // Never zero, so every pair is kept and n stays past 50 even while
          // shrinking (the model enumerates exact sign patterns only for
          // n <= 14).
          delta: fc.oneof(
            fc.double({ min: 0.001, max: 5, noNaN: true }),
            fc.double({ min: -5, max: -0.001, noNaN: true }),
          ),
        }),
        { minLength: 51, maxLength: 58 },
      ),
    },
  ),
  unequal: fc.boolean(),
})

const aOf = (h: PairHistory): Array<number> => h.pairs.map((p) => p.a)
const isUnequal = (h: PairHistory): boolean =>
  h.unequal && h.pairs.length > 0 && h.pairs.length <= 14
const bOf = (h: PairHistory): Array<number> => {
  const b = h.pairs.map((p) => p.a - p.delta)
  return isUnequal(h) ? b.slice(1) : b
}

type WilcoxonOutcome =
  { crashed: string } | { crashed: false; w: number; n: number; p: number }

/**
 * Whether SciPy enumerates sign patterns (its `method="auto"`, documented in
 * scipy.stats.wilcoxon's Notes): without zeros or ties, for at most 50
 * differences; with zeros or ties, when the input (zeros included) has at
 * most 13 pairs. Otherwise it takes the normal approximation.
 */
function exhaustiveFor(h: PairHistory): boolean {
  const a = aOf(h)
  const b = bOf(h)
  const d = a.map((v, i) => v - b[i]!)
  const kept = d.filter((x) => x !== 0)
  const tiesOrZeros =
    kept.length < d.length || new Set(kept.map(Math.abs)).size < kept.length
  return tiesOrZeros ? d.length <= 13 : kept.length <= 50
}

function predictWilcoxon(h: PairHistory): WilcoxonOutcome {
  const a = aOf(h)
  const b = bOf(h)
  if (b.length !== a.length) return { crashed: `RangeError` }
  const d = a.map((v, i) => v - b[i]!).filter((x) => x !== 0)
  const n = d.length
  if (n === 0) return { crashed: false, w: 0, n: 0, p: 1 }
  const ranks = modelRanks(d.map(Math.abs))
  const plus = ranks.reduce((s, r, i) => (d[i]! > 0 ? s + r : s), 0)
  const w = Math.min(plus, (n * (n + 1)) / 2 - plus)
  if (exhaustiveFor(h)) {
    if (n > 14) {
      throw new Error(`the model enumerates sign patterns for n <= 14 only`)
    }
    // Every sign pattern over the (mean) ranks: twice the share whose
    // positive rank sum is at most W.
    let atMost = 0
    for (let mask = 0; mask < 2 ** n; mask++) {
      let sum = 0
      for (let i = 0; i < n; i++) if (mask & (1 << i)) sum += ranks[i]!
      if (sum <= w) atMost++
    }
    return { crashed: false, w, n, p: Math.min(1, (2 * atMost) / 2 ** n) }
  }
  const counts = new Map<number, number>()
  for (const v of d.map(Math.abs)) counts.set(v, (counts.get(v) ?? 0) + 1)
  let ties = 0
  for (const t of counts.values()) ties += t * t * t - t
  const se = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - ties / 48)
  const z = (w - (n * (n + 1)) / 4) / se
  return { crashed: false, w, n, p: Math.min(1, 2 * normalCdf(-Math.abs(z))) }
}

const WILCOXON_STATES = [
  `zeros-dropped`,
  `tied-differences`,
  `exact`,
  `ties-enumerated`,
  `approx-past-50`,
  `ties-past-13`,
  `no-differences`,
  `unequal-lengths`,
  `significant`,
]

function wilcoxonReached(h: PairHistory): Array<string> {
  const st: Array<string> = []
  const m = predictWilcoxon(h)
  if (isUnequal(h)) st.push(`unequal-lengths`)
  const a = aOf(h)
  const b = bOf(h)
  if (m.crashed === false) {
    const d = a.map((v, i) => v - b[i]!)
    const kept = d.filter((x) => x !== 0)
    const zeros = kept.length < d.length
    const tied = new Set(kept.map(Math.abs)).size < kept.length
    if (zeros) st.push(`zeros-dropped`)
    if (tied) st.push(`tied-differences`)
    if (m.n === 0) st.push(`no-differences`)
    const exhaustive = exhaustiveFor(h)
    if (exhaustive && m.n > 0 && !zeros && !tied) st.push(`exact`)
    if (exhaustive && m.n > 0 && (zeros || tied)) st.push(`ties-enumerated`)
    if (!exhaustive && !zeros && !tied) st.push(`approx-past-50`)
    if (!exhaustive && (zeros || tied)) st.push(`ties-past-13`)
    if (m.p < 0.05) st.push(`significant`)
  }
  return st
}

/** SciPy's normal CDF is near machine precision; Simpson's rule here to about 1e-12. */
const P_TOLERANCE = 1e-6

oracleProperty({
  id: `perf-samples.wilcoxon-signed-rank`,
  owns: [`src/perf-samples.ts#wilcoxonSignedRank`],
  law: {
    statement: `For every two equal-length samples, wilcoxonSignedRank drops zero differences a_i - b_i, ranks the rest by absolute value (ties at their mean rank), reports W = the smaller of the positive and negative rank sums, the number of differences kept, and the two-sided p (scipy.stats.wilcoxon with its defaults): twice the share of the 2^n sign patterns over those ranks whose positive rank sum is at most W, when no difference was zero or tied and at most 50 remain, or when some was and the input has at most 13 pairs; else the normal approximation with tie correction (variance n(n+1)(2n+1)/24 - sum(t^3 - t)/48) and no continuity correction; within 1e-6; p = 1 with no differences left; unequal lengths are a RangeError.`,
    authority: AUTHORITY,
    limits: `Zero differences are dropped (zero_method wilcox), not split (Pratt). The exact p is judged for up to 14 differences (the model enumerates every sign pattern); 15..50 untied differences are not generated.`,
  },
  histories: {
    arbitrary: pairArb,
    runs: 200,
    fixedSeeds: [20261217],
    states: WILCOXON_STATES,
    constructed: [
      {
        name: `zeros-and-ties`,
        enters: [
          `zeros-dropped`,
          `tied-differences`,
          `significant`,
          `ties-past-13`,
        ],
        build: (): PairHistory => ({
          pairs: [
            { a: 10 + 0 / 3, delta: 0 },
            { a: 10 + 1 / 3, delta: 1 },
            { a: 10 + 2 / 3, delta: 1 },
            { a: 10 + 3 / 3, delta: 2 },
            { a: 10 + 4 / 3, delta: 2 },
            { a: 10 + 5 / 3, delta: 2 },
            { a: 10 + 6 / 3, delta: 1 },
            { a: 10 + 7 / 3, delta: 2 },
            { a: 10 + 8 / 3, delta: 1 },
            { a: 10 + 9 / 3, delta: 2 },
            { a: 10 + 10 / 3, delta: 2 },
            { a: 10 + 11 / 3, delta: 1 },
            { a: 10 + 12 / 3, delta: 1 },
            { a: 10 + 13 / 3, delta: 2 },
          ],
          unequal: false,
        }),
      },
      {
        name: `exact-shift`,
        enters: [`exact`, `significant`],
        build: (): PairHistory => ({
          pairs: [
            { a: 12 + 0 / 7, delta: 0.3 },
            { a: 12 + 1 / 7, delta: 0.5 },
            { a: 12 + 2 / 7, delta: 0.7 },
            { a: 12 + 3 / 7, delta: 1.1 },
            { a: 12 + 4 / 7, delta: 1.3 },
            { a: 12 + 5 / 7, delta: 1.7 },
            { a: 12 + 6 / 7, delta: 1.9 },
            { a: 12 + 7 / 7, delta: 2.3 },
            { a: 12 + 8 / 7, delta: 2.9 },
            { a: 12 + 9 / 7, delta: -0.1 },
          ],
          unequal: false,
        }),
      },
      {
        name: `past-50`,
        enters: [`approx-past-50`],
        build: (): PairHistory => ({
          pairs: Array.from({ length: 55 }, (_, i) => ({
            a: 10 + i / 11,
            delta: Math.sin(i + 1) * 3,
          })),
          unequal: false,
        }),
      },
      {
        name: `small-ties`,
        enters: [`ties-enumerated`, `tied-differences`],
        build: (): PairHistory => ({
          pairs: [1, 1, -2, 2, 3, 3, 4, 5].map((delta, i) => ({
            a: 10 + i / 5,
            delta,
          })),
          unequal: false,
        }),
      },
      {
        name: `all-zero`,
        enters: [`no-differences`, `zeros-dropped`],
        build: (): PairHistory => ({
          pairs: [
            { a: 10, delta: 0 },
            { a: 11, delta: 0 },
            { a: 12, delta: 0 },
          ],
          unequal: false,
        }),
      },
      {
        name: `unequal`,
        enters: [`unequal-lengths`],
        build: (): PairHistory => ({
          pairs: [
            { a: 10, delta: 1 },
            { a: 11, delta: 2 },
            { a: 12, delta: 3 },
          ],
          unequal: true,
        }),
      },
    ],
  },
  reached: wilcoxonReached,
  model: predictWilcoxon,
  driver: async (h, observe) => {
    try {
      const r = await py.wilcoxon(aOf(h), bOf(h))
      observe(`result`, {
        crashed: false,
        w: r.w,
        n: r.n,
        p: r.p,
      })
    } catch (error) {
      observe(`result`, {
        crashed: error instanceof RangeError ? `RangeError` : String(error),
      })
    }
  },
  check: (_h, trace, expected) => {
    const actual = readResult<WilcoxonOutcome>(trace)
    if (expected.crashed !== false || actual.crashed !== false) {
      return differs(`result`, `wilcoxon`, actual, expected) ?? pass
    }
    return (
      differs(
        `result`,
        `wilcoxon`,
        { w: actual.w, n: actual.n },
        { w: expected.w, n: expected.n },
        `W or n differs`,
      ) ??
      (Math.abs(actual.p - expected.p) <= P_TOLERANCE
        ? pass
        : violation(
            `result`,
            `p differs by more than ${P_TOLERANCE}`,
            `wilcoxon`,
            {
              actual: actual.p,
              expected: expected.p,
            },
          ))
    )
  },
  calibrations: [
    {
      name: `zeros-kept`,
      history: { constructed: `zeros-and-ties` },
      law: `wilcoxon`,
      difference: `W or n differs`,
      corrupt: (trace, h) => {
        const cur = readResult<{ n: number }>(trace)
        return replaceResult({ ...cur, n: h.pairs.length })
      },
    },
    {
      name: `one-sided-p`,
      history: { constructed: `exact-shift` },
      law: `wilcoxon`,
      difference: `p differs`,
      corrupt: (trace) => {
        const cur = readResult<{ p: number }>(trace)
        return replaceResult({ ...cur, p: cur.p / 2 })
      },
    },
  ],
})

// ============================================================================
// Law 2: the paired ratio interval
// ============================================================================

interface CiHistory {
  readonly pairs: ReadonlyArray<{ readonly a: number; readonly b: number }>
  /** Drop b's last element (an unpaired input) when there are 2+ pairs. */
  readonly dropLast: boolean
  readonly seed: number
  /** The equivariance probe scales `a` by 2^scaleExp. */
  readonly scaleExp: number
}

const positiveArb = fc.oneof(
  fc.constantFrom(1, 2, 4),
  fc.double({ min: 0.001, max: 1000, noNaN: true }),
)

const ciArb: fc.Arbitrary<CiHistory> = fc.record({
  pairs: fc.array(
    fc.record({
      a: fc.oneof(
        { weight: 9, arbitrary: positiveArb },
        { weight: 1, arbitrary: fc.constantFrom(0, -1) },
      ),
      b: positiveArb,
    }),
    { minLength: 1, maxLength: 12 },
  ),
  dropLast: fc.boolean(),
  seed: fc.integer({ min: 0, max: 2 ** 32 - 1 }),
  scaleExp: fc.integer({ min: -3, max: 3 }),
})

const ciA = (h: CiHistory): Array<number> => h.pairs.map((p) => p.a)
const ciB = (h: CiHistory): Array<number> => {
  const b = h.pairs.map((p) => p.b)
  return h.dropLast && b.length > 1 ? b.slice(0, -1) : b
}

const CI_STATES = [
  `ulp-apart-ratios`,
  `single-pair`,
  `even-length`,
  `non-positive`,
  `unequal-lengths`,
  `tied-ratios`,
]

const pairRatios = (h: CiHistory): Array<number> => {
  const b = ciB(h)
  return ciA(h).map((v, i) => v / b[i]!)
}

function ciReached(h: CiHistory): Array<string> {
  const st: Array<string> = []
  const a = ciA(h)
  const equalLengths = a.length === ciB(h).length
  if (!equalLengths) st.push(`unequal-lengths`)
  if (a.length === 1) st.push(`single-pair`)
  if (a.length % 2 === 0) st.push(`even-length`)
  if (a.some((v) => !(v > 0))) st.push(`non-positive`)
  if (equalLengths) {
    const r = pairRatios(h)
    if (new Set(r).size < r.length) st.push(`tied-ratios`)
  }
  if (equalLengths) {
    const r = pairRatios(h)
    const lo = Math.min(...r)
    const hi = Math.max(...r)
    // Distinct ratios one or two ulps apart: interpolating between them can
    // round outside both (SciPy's percentile interval did).
    if (lo !== hi && hi - lo <= 2 * Number.EPSILON * hi)
      st.push(`ulp-apart-ratios`)
  }
  return st
}

interface CiOutcome {
  readonly crashed: string | false
  readonly ratio?: number
  /** lo <= hi, both within [min, max] of the pair ratios. */
  readonly ordered?: boolean
  readonly bounded?: boolean
  readonly deterministic?: boolean
  readonly equivariant?: boolean
  readonly level?: number
}

function predictCi(h: CiHistory): CiOutcome {
  const a = ciA(h)
  if (a.length !== ciB(h).length || a.some((v) => !(v > 0))) {
    return { crashed: `RangeError` }
  }
  return {
    crashed: false,
    ratio: modelMedian(pairRatios(h)),
    ordered: true,
    bounded: true,
    deterministic: true,
    equivariant: true,
    level: 0.95,
  }
}

oracleProperty({
  id: `perf-samples.paired-ratio`,
  owns: [
    `src/perf-samples.ts#pairedRatioCi`,
    `src/perf-samples.ts#median`,
    `src/perf-samples.ts#mulberry32`,
  ],
  law: {
    statement: `For every two equal-length samples of positive values and seed, pairedRatioCi returns ratio = the median of the pair ratios a_i / b_i (the middle value, or the mean of the two middle values) and a 0.95 interval with lo <= hi inside [min, max] of the pair ratios, the same interval for the same seed, and exactly 2^k times the interval when a is scaled by 2^k; a non-positive value or unequal lengths are a RangeError.`,
    authority: AUTHORITY,
    limits: `These are exact laws of any percentile bootstrap over pairs; coverage is law 3.`,
  },
  histories: {
    arbitrary: ciArb,
    runs: 150,
    fixedSeeds: [20261217],
    states: CI_STATES,
    constructed: [
      {
        name: `even-tied`,
        enters: [`even-length`, `tied-ratios`],
        build: (): CiHistory => ({
          // Pair ratios 1, 1, 4, 1, 8, 16 (median 2.5); median(a) / median(b) is 3.
          pairs: [2, 2, 4, 1, 8, 16].map((a, i) => ({ a, b: i < 2 ? 2 : 1 })),
          dropLast: false,
          seed: 11,
          scaleExp: 2,
        }),
      },
      {
        name: `single-non-positive`,
        enters: [`single-pair`, `non-positive`],
        build: (): CiHistory => ({
          pairs: [{ a: 0, b: 2 }],
          dropLast: false,
          seed: 3,
          scaleExp: 0,
        }),
      },
      {
        // The shrunk counterexample a random campaign found (2026-12-17):
        // SciPy's percentile interval came out one ulp below the smaller ratio.
        name: `ulp-apart-ratios`,
        enters: [`ulp-apart-ratios`],
        build: (): CiHistory => ({
          pairs: [
            { a: 0.4668784590458857, b: 1 },
            { a: 0.46687845904588576, b: 1 },
          ],
          dropLast: false,
          seed: 0,
          scaleExp: 0,
        }),
      },
      {
        name: `unequal`,
        enters: [`unequal-lengths`],
        build: (): CiHistory => ({
          pairs: [
            { a: 1, b: 1 },
            { a: 2, b: 2 },
            { a: 3, b: 1 },
          ],
          dropLast: true,
          seed: 3,
          scaleExp: 0,
        }),
      },
    ],
  },
  reached: ciReached,
  model: predictCi,
  driver: async (h, observe) => {
    try {
      const a = ciA(h)
      const b = ciB(h)
      const r = await py.ci(a, b, h.seed, 400)
      const again = await py.ci(a, b, h.seed, 400)
      const scale = 2 ** h.scaleExp
      const scaled = await py.ci(
        a.map((v) => v * scale),
        b,
        h.seed,
        400,
      )
      const ratios = pairRatios(h)
      observe(`result`, {
        crashed: false,
        ratio: r.ratio,
        ordered: r.lo <= r.hi,
        bounded: r.lo >= Math.min(...ratios) && r.hi <= Math.max(...ratios),
        deterministic: again.lo === r.lo && again.hi === r.hi,
        equivariant:
          scaled.lo === r.lo * scale &&
          scaled.hi === r.hi * scale &&
          scaled.ratio === r.ratio * scale,
        level: r.level,
      })
    } catch (error) {
      observe(`result`, {
        crashed: error instanceof RangeError ? `RangeError` : String(error),
      })
    }
  },
  check: (_h, trace, expected) =>
    differs(`result`, `paired-ratio`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `ratio-of-medians`,
      history: { constructed: `even-tied` },
      law: `paired-ratio`,
      // The unpaired estimate: median(a) / median(b).
      corrupt: (trace, h) => {
        const cur = readResult<CiOutcome>(trace)
        return replaceResult({
          ...cur,
          ratio: modelMedian(ciA(h)) / modelMedian(ciB(h)),
        })
      },
    },
  ],
})

// ============================================================================
// Law 3: calibration under shared drift
// ============================================================================

/**
 * Each history is one experiment of T trials. Round i has a machine drift
 * factor d_i (log-normal, spread 0.5) that both arms share, plus each arm's
 * own noise (spread `sd`): b_i = d_i e_i and a_i = trueRatio d_i e'_i.
 *
 * The bounds are what these methods deliver, measured, less three binomial
 * standard deviations at T = 400 (about 0.014). A percentile bootstrap of a
 * median is approximate and runs a little under its nominal 95% at small n:
 * measured 0.91-0.95 over n = 11..21 and noise 0.05..0.2, misses split evenly
 * above and below, so coverage >= 0.87. The exact signed-rank test holds its
 * size (measured 0.02-0.07, bound <= 0.10) and has power 0.965-1 for a 1.5x
 * shift (bound >= 0.9). An exact order-statistic interval for the median
 * would guarantee 95%; that is a design choice the bootstrap here does not
 * make.
 */
interface CalibrationHistory {
  readonly seed: number
  readonly n: number
  readonly trueRatio: number
  readonly sd: number
}

const calibrationArb: fc.Arbitrary<CalibrationHistory> = fc.record({
  seed: fc.integer({ min: 1, max: 2 ** 30 }),
  n: fc.constantFrom(11, 15, 21),
  trueRatio: fc.constantFrom(1.5, 2, 3),
  sd: fc.constantFrom(0.05, 0.1, 0.2),
})

const TRIALS = 400
const DRIFT = 0.5

function lcg(seed: number): () => number {
  let s = seed % 2147483647
  return () => {
    s = (s * 48271) % 2147483647
    return s / 2147483647
  }
}

interface Trial {
  readonly a: Array<number>
  readonly b: Array<number>
  readonly equal: Array<number>
}

function trialsOf(h: CalibrationHistory): Array<Trial> {
  const next = lcg(h.seed)
  const gauss = (): number =>
    Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
  return Array.from({ length: TRIALS }, () => {
    const drift = Array.from({ length: h.n }, () => Math.exp(DRIFT * gauss()))
    const arm = (scale: number): Array<number> =>
      drift.map((d) => scale * d * Math.exp(h.sd * gauss()))
    return { b: arm(1), a: arm(h.trueRatio), equal: arm(1) }
  })
}

/** An unpaired rank-sum p (normal approximation), for the mutant only. */
function unpairedP(x: ReadonlyArray<number>, y: ReadonlyArray<number>): number {
  let u = 0
  for (const a of x) for (const b of y) u += a > b ? 1 : a === b ? 0.5 : 0
  const n1 = x.length
  const n2 = y.length
  const z =
    Math.abs(u - (n1 * n2) / 2) / Math.sqrt((n1 * n2 * (n1 + n2 + 1)) / 12)
  return 2 * (1 - normalCdf(z))
}

const rates = async (
  h: CalibrationHistory,
  p: (t: Trial, which: `a` | `equal`) => Promise<number> | number,
  ci: (
    t: Trial,
    seed: number,
  ) => Promise<{ lo: number; hi: number }> | { lo: number; hi: number },
) => {
  let covered = 0
  let falseRejects = 0
  let detected = 0
  for (const [i, t] of trialsOf(h).entries()) {
    const c = await ci(t, h.seed + i)
    if (c.lo <= h.trueRatio && h.trueRatio <= c.hi) covered++
    if ((await p(t, `equal`)) < 0.05) falseRejects++
    if ((await p(t, `a`)) < 0.05) detected++
  }
  return {
    coverageRate: covered / TRIALS,
    sizeRate: falseRejects / TRIALS,
    powerRate: detected / TRIALS,
  }
}

oracleProperty({
  id: `perf-samples.calibrated`,
  owns: [
    `src/perf-samples.ts#pairedRatioCi`,
    `src/perf-samples.ts#wilcoxonSignedRank`,
  ],
  law: {
    statement: `For every seeded experiment of ${TRIALS} trials whose two arms share each round's log-normal drift (spread ${DRIFT}) plus their own noise (spread up to 0.2), with n in 11..21, the 0.95 paired interval covers the true ratio in at least 87% of trials (a percentile bootstrap of a median is approximate; measured 91-95%), wilcoxonSignedRank gives p < 0.05 for two equal arms in at most 10% of trials, and gives p < 0.05 for a 1.5x or larger shift in at least 90% of trials.`,
    authority: AUTHORITY,
    limits: `Log-normal drift and noise only; heavier tails are not sampled.`,
  },
  histories: {
    arbitrary: calibrationArb,
    runs: 12,
    fixedSeeds: [20261217],
    states: [`smallest-n`, `widest-noise`],
    constructed: [
      {
        name: `hardest`,
        enters: [`smallest-n`, `widest-noise`],
        build: (): CalibrationHistory => ({
          seed: 7,
          n: 11,
          trueRatio: 1.5,
          sd: 0.2,
        }),
      },
    ],
  },
  reached: (h) => [
    ...(h.n === 11 ? [`smallest-n`] : []),
    ...(h.sd === 0.2 ? [`widest-noise`] : []),
  ],
  model: () => ({ coverage: true, size: true, power: true }),
  driver: async (h, observe) => {
    observe(
      `result`,
      await rates(
        h,
        async (t, which) => (await py.wilcoxon(t[which], t.b)).p,
        (t, seed) => py.ci(t.a, t.b, seed, 500),
      ),
    )
  },
  check: (_h, trace, expected) => {
    const r = readResult<{
      coverageRate: number
      sizeRate: number
      powerRate: number
    }>(trace)
    return (
      differs(
        `result`,
        `calibrated`,
        {
          coverage: r.coverageRate >= 0.87,
          size: r.sizeRate <= 0.1,
          power: r.powerRate >= 0.9,
        },
        expected,
        `coverage ${r.coverageRate}, size ${r.sizeRate}, power ${r.powerRate}`,
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: `unpaired-test-loses-power`,
      history: { constructed: `hardest` },
      law: `calibrated`,
      // The design this replaced: a rank-sum test that ignores the pairing.
      driver: async (h, observe) => {
        observe(
          `result`,
          await rates(
            h,
            (t, which) => unpairedP(t[which], t.b),
            (t, seed) => py.ci(t.a, t.b, seed, 500),
          ),
        )
      },
    },
    {
      name: `point-interval`,
      history: { constructed: `hardest` },
      law: `calibrated`,
      // An interval collapsed to its point estimate covers the truth almost never.
      driver: async (h, observe) => {
        observe(
          `result`,
          await rates(
            h,
            async (t, which) => (await py.wilcoxon(t[which], t.b)).p,
            (t) => {
              const ratio = modelMedian(t.a.map((v, i) => v / t.b[i]!))
              return { lo: ratio, hi: ratio }
            },
          ),
        )
      },
    },
  ],
})

// ============================================================================
// Law 4: summaries of raw arms
// ============================================================================

interface ArmHistory {
  readonly batchMs: ReadonlyArray<number>
  readonly inner: number
  readonly allocBytes: ReadonlyArray<number>
  readonly awaited: boolean
  /** A second arm: the subject's batches times this factor, reversed. */
  readonly twinFactor: number
}

const armArb: fc.Arbitrary<ArmHistory> = fc.record({
  batchMs: fc.array(
    fc.oneof(
      fc.constantFrom(0.5, 1, 2),
      fc.double({ min: 0.05, max: 50, noNaN: true }),
    ),
    { minLength: 4, maxLength: 16 },
  ),
  inner: fc.constantFrom(1, 4, 64),
  allocBytes: fc.array(fc.integer({ min: 0, max: 5_000_000 }), {
    minLength: 1,
    maxLength: 5,
  }),
  awaited: fc.boolean(),
  twinFactor: fc.constantFrom(0.5, 1, 3),
})

const armOf = (h: ArmHistory): RawArm => ({
  batchMs: h.batchMs,
  inner: h.inner,
  startMs: h.batchMs.map((_, i) => i * 100),
  allocBytes: h.allocBytes,
  awaited: h.awaited,
})

const twinOf = (h: ArmHistory): RawArm => ({
  ...armOf(h),
  batchMs: [...h.batchMs].reverse().map((v) => v * h.twinFactor),
})

const perRunOf = (arm: RawArm): Array<number> =>
  arm.batchMs.map((v) => v / arm.inner)

/** The component calls compareArms composes, observed separately (laws 1 and 2). */
interface ArmParts {
  readonly p: number
  readonly lo: number
  readonly hi: number
}

function predictArm(h: ArmHistory, trace: ReadonlyArray<Observation>) {
  const parts = trace.find((e) => e.checkpoint === `parts`)?.value as
    ArmParts | undefined
  const perRun = h.batchMs.map((v) => v / h.inner)
  const sorted = [...perRun].sort((a, z) => a - z)
  const mean = (xs: ReadonlyArray<number>) =>
    xs.reduce((s, v) => s + v, 0) / xs.length
  const m = modelMedian(perRun)
  const twin = twinOf(h).batchMs.map((v) => v / h.inner)
  return {
    summary: {
      medianMs: m,
      // numpy.quantile, method inverted_cdf: the smallest value whose
      // empirical CDF reaches 0.95.
      p95Ms: sorted[Math.ceil(0.95 * sorted.length) - 1]!,
      sampleMs: modelMedian(h.batchMs),
      innerRepeats: h.inner,
      awaited: h.awaited,
      warmup: {
        headMs: mean(perRun.slice(0, 3)),
        tailMs: mean(perRun.slice(-3)),
      },
      allocKB: modelMedian(h.allocBytes) / 1024,
      warmupRegime: classifyWarmupRegime(perRun).regime,
    },
    relation: {
      ratio: modelMedian(perRun.map((v, i) => v / twin[i]!)),
      p: parts?.p ?? Number.NaN,
      lo: parts?.lo ?? Number.NaN,
      hi: parts?.hi ?? Number.NaN,
    },
  }
}

oracleProperty({
  id: `perf-samples.summarize-raw-arms`,
  owns: [`src/perf-samples.ts#summarizeArm`, `src/perf-samples.ts#compareArms`],
  law: {
    statement: `For every raw arm (batch wall times in order, runs per batch, allocation samples), summarizeArm reports, unrounded, the per-run median (batch ms / inner), the per-run p95 (numpy quantile, inverted_cdf: the smallest value whose empirical CDF reaches 0.95), the median batch, the means of the first and last three per-run values, the runs per batch, whether any run was awaited, the median allocation in KB, and classifyWarmupRegime of the per-run series; for every two raw arms, compareArms reports, over the per-run series paired by round, the median pair ratio, the Wilcoxon signed-rank p, and the paired bootstrap interval.`,
    authority: AUTHORITY,
    limits: `The warmup regime and the statistics are judged by their own laws; this law judges what each summary field is computed from.`,
  },
  histories: {
    arbitrary: armArb,
    runs: 150,
    fixedSeeds: [20261217],
    states: [`batched`, `even-count`, `twin-slower`],
    constructed: [
      {
        name: `batched-even-slower`,
        enters: [`batched`, `even-count`, `twin-slower`],
        build: (): ArmHistory => ({
          batchMs: [4, 2, 2, 1, 1, 1],
          inner: 4,
          allocBytes: [2048, 1024, 4096, 3072],
          awaited: false,
          twinFactor: 3,
        }),
      },
    ],
  },
  reached: (h) => [
    ...(h.inner > 1 ? [`batched`] : []),
    ...(h.batchMs.length % 2 === 0 ? [`even-count`] : []),
    ...(h.twinFactor > 1 ? [`twin-slower`] : []),
  ],
  model: predictArm,
  driver: async (h, observe) => {
    observe(`summary`, await py.summarizeArm(armOf(h)))
    observe(`relation`, await py.compareArms(armOf(h), twinOf(h), 1))
    const x = perRunOf(armOf(h))
    const y = perRunOf(twinOf(h))
    const interval = await py.ci(x, y, 1, 2000)
    observe(`parts`, {
      p: (await py.wilcoxon(x, y)).p,
      lo: interval.lo,
      hi: interval.hi,
    })
  },
  check: (_h, trace, expected) => {
    const read = (c: string): unknown =>
      trace.find((entry) => entry.checkpoint === c)?.value
    const rel = read(`relation`) as {
      ratio: number
      p: number
      lo: number
      hi: number
    }
    return (
      differs(`summary`, `summarize-arm`, read(`summary`), expected.summary) ??
      differs(
        `relation`,
        `compare-arms`,
        { ratio: rel.ratio, p: rel.p, lo: rel.lo, hi: rel.hi },
        expected.relation,
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `median-of-batches-not-runs`,
      history: { constructed: `batched-even-slower` },
      law: `summarize-arm`,
      corrupt: (trace, h) =>
        trace.map((entry) =>
          entry.checkpoint === `summary`
            ? {
                ...entry,
                value: {
                  ...(entry.value as object),
                  medianMs: modelMedian(h.batchMs),
                },
              }
            : entry,
        ),
    },
  ],
})

// ============================================================================
// Law 5: ladders
// ============================================================================

/**
 * The runner records each workload's ladder raw: one warm-up per workload
 * (Kyle's prototype: warm until block medians agree, not per size), each
 * point's single arm and how long the point took. summarizeLadder reports
 * each point as its arm's summary with its elapsed time, the Theil-Sen
 * log-log slopes of the medians and allocations, the last point's warm-up
 * regime, and passes the warm-up record and the ladder's description and
 * cold flag through. There is no twin: comparisons are relations (law 6).
 */
interface LadderHistory {
  readonly points: ReadonlyArray<ArmHistory>
  readonly cold: boolean
  readonly warmupMs: number
}

const ladderArb: fc.Arbitrary<LadderHistory> = fc.record({
  points: fc.array(armArb, { minLength: 2, maxLength: 5 }),
  cold: fc.boolean(),
  warmupMs: fc.constantFrom(0, 60, 1200),
})

const sizeOf = (i: number): number => 10 * 2 ** i

function ladderOf(h: LadderHistory): RawLadder {
  return {
    desc: `ladder`,
    cold: h.cold,
    warmup: { ms: h.warmupMs, calls: 100, converged: h.warmupMs > 0 },
    points: h.points.map((p, i) => ({
      n: sizeOf(i),
      arm: armOf(p),
      elapsedMs: 10 * (i + 1),
    })),
  }
}

/** Theil-Sen: the median of the pairwise slopes. */
function modelSlope(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): number {
  const slopes: Array<number> = []
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      slopes.push((ys[j]! - ys[i]!) / (xs[j]! - xs[i]!))
    }
  }
  return modelMedian(slopes)
}

/** Each point's summarizeArm, observed separately (law 4). */
type LadderParts = ReadonlyArray<
  Record<string, unknown> & {
    readonly medianMs: number
    readonly allocKB: number
    readonly warmupRegime: string
  }
>

function predictLadder(h: LadderHistory, trace: ReadonlyArray<Observation>) {
  const parts = trace.find((e) => e.checkpoint === `parts`)?.value as
    LadderParts | undefined
  if (parts === undefined) return null
  const xs = h.points.map((_, i) => Math.log(sizeOf(i)))
  const raw = ladderOf(h)
  return {
    desc: `ladder`,
    cold: h.cold,
    warmup: raw.warmup,
    elapsedMs: raw.points.reduce((s, p) => s + p.elapsedMs, 0),
    bWall: modelSlope(
      xs,
      parts.map((p) => Math.log(Math.max(p.medianMs, 1e-6))),
    ),
    bAlloc: modelSlope(
      xs,
      parts.map((p) => Math.log(Math.max(p.allocKB, 1))),
    ),
    warmupRegime: parts.at(-1)!.warmupRegime,
    points: parts.map((p, i) => ({
      n: sizeOf(i),
      ...p,
      elapsedMs: raw.points[i]!.elapsedMs,
    })),
  }
}

/** np.log and V8's Math.log may differ in the last bit; slopes agree to 1e-9. */
const SLOPE_TOLERANCE = 1e-9

function sameLadder(actual: unknown, expected: unknown): boolean {
  const slopes = [`bWall`, `bAlloc`] as const
  if (actual === null || expected === null) return actual === expected
  const a = actual as Record<string, unknown>
  const e = expected as Record<string, unknown>
  const close = (x: unknown, y: unknown): boolean =>
    x === y ||
    (typeof x === `number` &&
      typeof y === `number` &&
      Math.abs(x - y) <= SLOPE_TOLERANCE * Math.max(1, Math.abs(y)))
  const rest = (r: Record<string, unknown>) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(r)
          .filter(([k]) => !(slopes as ReadonlyArray<string>).includes(k))
          .sort(([x], [y]) => x.localeCompare(y)),
      ),
    )
  return slopes.every((k) => close(a[k], e[k])) && rest(a) === rest(e)
}

oracleProperty({
  id: `perf-samples.summarize-ladder`,
  owns: [`analysis/perf_analysis/samples.py#summarize_ladder`],
  law: {
    statement: `For every raw ladder, summarizeLadder reports each point as n plus its arm's summarizeArm and its elapsed ms; the ladder's total elapsed ms; the unrounded Theil-Sen log-log slopes of the medians (floored at 1e-6 ms) and of the allocations (floored at 1 KB); the last point's warmup regime; and the warm-up record, description and cold flag as recorded. A ladder has no twin.`,
    authority: `${AUTHORITY}; Kyle Mathews, 2026-12-18 ("Why are you still doing twins? You do a warmup per size?? Look at how the skill did it")`,
    limits: `Point summaries are judged by law 4; this law judges the ladder's slopes and assembly.`,
  },
  histories: {
    arbitrary: ladderArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [`sub-kb-alloc`, `warmed`, `not-warmed`],
    constructed: [
      {
        name: `small-alloc-warmed`,
        enters: [`sub-kb-alloc`, `warmed`],
        build: (): LadderHistory => ({
          cold: false,
          warmupMs: 60,
          points: [1, 2, 4].map((k) => ({
            batchMs: [k, k, k, k, k],
            inner: 4,
            allocBytes: [100 * k],
            awaited: false,
            twinFactor: 1,
          })),
        }),
      },
      {
        name: `cold-unwarmed`,
        enters: [`not-warmed`],
        build: (): LadderHistory => ({
          cold: true,
          warmupMs: 0,
          points: [1, 4].map((k) => ({
            batchMs: [k, 2 * k, k, k],
            inner: 1,
            allocBytes: [4096 * k],
            awaited: true,
            twinFactor: 1,
          })),
        }),
      },
    ],
  },
  reached: (h) => [
    h.warmupMs > 0 ? `warmed` : `not-warmed`,
    ...(h.points.some((p) => modelMedian(p.allocBytes) < 1024)
      ? [`sub-kb-alloc`]
      : []),
  ],
  model: predictLadder,
  driver: async (h, observe) => {
    const raw = ladderOf(h)
    observe(`result`, await py.summarizeLadder(raw))
    const parts = []
    for (const point of raw.points) parts.push(await py.summarizeArm(point.arm))
    observe(`parts`, parts)
  },
  check: (_h, trace, expected) => {
    const actual = readResult(trace)
    return sameLadder(actual, expected)
      ? pass
      : violation(`result`, `the ladder report differs`, `summarize-ladder`, {
          actual,
          expected,
        })
  },
  calibrations: [
    {
      name: `alloc-slope-unfloored`,
      history: { constructed: `small-alloc-warmed` },
      law: `summarize-ladder`,
      corrupt: (trace, h) => {
        const cur = readResult<Record<string, unknown>>(trace)
        const xs = h.points.map((_, i) => Math.log(sizeOf(i)))
        const bAlloc = modelSlope(
          xs,
          h.points.map((p) => Math.log(modelMedian(p.allocBytes) / 1024)),
        )
        return trace.map((e) =>
          e.checkpoint === `result` ? { ...e, value: { ...cur, bAlloc } } : e,
        )
      },
    },
  ],
})

// ============================================================================
// Law 6: relations across the Node stage
// ============================================================================

/**
 * A performance law relates two of the target's own workloads (an arm
 * `x@variant` against its base `x`, implicitly, or any pair the spec
 * declares): Kyle's prototype's twins were relations inside the library
 * (batched vs separate, plugin on vs off, produce vs produceWithPatches),
 * not an outside library. The runner samples related workloads in the same
 * rounds, so round i of each arm forms a pair, and it records the round
 * floor it aimed for: the rounds the exact signed-rank test needs to reach
 * Holm significance over one claim per relation. A point stops at its time
 * budget once it has 7 rounds, so an expensive point can fall short of the
 * floor.
 *
 * summarizeNodeStage reports every ladder (law 5) and every relation with,
 * at each size both sides share (ascending), the paired comparison of a
 * against b (law 4, seeded by the size). A relation is judged at its
 * decisive point: the largest shared size whose rounds reach the floor.
 * Its Holm p is taken over the decisive points of every relation (in
 * relation order), and its finding there is a-slower when the interval
 * lies above 1 and the Holm p is below 0.05, a-faster when it lies below 1
 * and the Holm p is below 0.05, else no-difference; a relation with no
 * decisive point is underpowered. holds is whether the finding is the
 * relation's expectation (null without one, or when underpowered).
 */
type Finding = `a-slower` | `a-faster` | `no-difference`

interface RelationPlan {
  readonly a: number
  readonly b: number
  readonly expect: Finding | null
}

interface StageHistory {
  readonly ladders: ReadonlyArray<{
    readonly factor: number
    readonly from: 0 | 1
    readonly batchMs: ReadonlyArray<number>
  }>
  readonly relations: ReadonlyArray<RelationPlan>
  /** Rounds sampled at each of the three sizes (budget-limited or not). */
  readonly roundsBySize: ReadonlyArray<8 | 14>
  readonly roundsFloor: 9 | 12
}

const STAGE_SIZES = [10, 20, 40]

/** Every arm at a size shares that size's rounds: related arms are sampled together. */
const stageArb: fc.Arbitrary<StageHistory> = fc.record({
  ladders: fc.array(
    fc.record({
      factor: fc.constantFrom(0.25, 1, 1.02, 4),
      from: fc.constantFrom<0 | 1>(0, 1),
      batchMs: fc.array(fc.double({ min: 0.5, max: 2, noNaN: true }), {
        minLength: 14,
        maxLength: 14,
      }),
    }),
    { minLength: 2, maxLength: 4 },
  ),
  relations: fc.array(
    fc.record({
      a: fc.integer({ min: 0, max: 3 }),
      b: fc.integer({ min: 0, max: 3 }),
      expect: fc.constantFrom<Finding | null>(
        `a-slower`,
        `a-faster`,
        `no-difference`,
        null,
      ),
    }),
    { maxLength: 4 },
  ),
  roundsBySize: fc.array(fc.constantFrom<8 | 14>(8, 14), {
    minLength: 3,
    maxLength: 3,
  }),
  roundsFloor: fc.constantFrom<9 | 12>(9, 12),
})

/** Relations between existing, distinct ladders. */
const relationsOf = (h: StageHistory) =>
  h.relations.filter(
    (r) => r.a < h.ladders.length && r.b < h.ladders.length && r.a !== r.b,
  )

const roundsAt = (h: StageHistory, n: number): number =>
  h.roundsBySize[STAGE_SIZES.indexOf(n)]!

function stageOf(h: StageHistory) {
  const ladders: Record<string, RawLadder> = {}
  h.ladders.forEach((l, i) => {
    ladders[`w${i}`] = {
      desc: `w${i}`,
      cold: false,
      warmup: { ms: 60, calls: 100, converged: true },
      points: STAGE_SIZES.slice(l.from).map((n) => {
        const batchMs = l.batchMs
          .slice(0, roundsAt(h, n))
          .map((v, r) => v * l.factor * n * (1 + 0.01 * r))
        return {
          n,
          // Shared base noise, scaled: related arms differ by their factors.
          arm: {
            batchMs,
            inner: 1,
            startMs: batchMs.map((_, r) => r * 10),
            allocBytes: [2048],
            awaited: false,
          },
          elapsedMs: 5,
        }
      }),
    }
  })
  const relations = relationsOf(h).map((r, k) => ({
    id: `r${k}`,
    kind: `declared`,
    a: `w${r.a}`,
    b: `w${r.b}`,
    expect: r.expect,
  }))
  return { ladders, relations, roundsFloor: h.roundsFloor }
}

/** Holm's step-down adjustment (Holm 1979): sorted p_(k) times (m - k), running maximum, capped at 1. */
function modelHolm(ps: ReadonlyArray<number>): Array<number> {
  const order = ps.map((p, i) => [p, i] as const).sort((x, y) => x[0] - y[0])
  const out = new Array<number>(ps.length)
  let running = 0
  order.forEach(([p, i], k) => {
    running = Math.max(running, Math.min(1, (ps.length - k) * p))
    out[i] = running
  })
  return out
}

interface Comparison {
  readonly ratio: number
  readonly lo: number
  readonly hi: number
  readonly level: number
  readonly p: number
}

function predictStage(h: StageHistory, trace: ReadonlyArray<Observation>) {
  const read = (c: string) => trace.find((e) => e.checkpoint === c)?.value
  const ladders = read(`ladders`) as Record<string, unknown> | undefined
  const pairs = read(`pairs`) as
    ReadonlyArray<ReadonlyArray<{ n: number } & Comparison>> | undefined
  if (ladders === undefined || pairs === undefined) return null
  const { relations } = stageOf(h)
  // The decisive point: the largest shared size whose rounds reach the floor.
  const decisive = pairs.map(
    (row) =>
      [...row].reverse().find((c) => roundsAt(h, c.n) >= h.roundsFloor) ?? null,
  )
  const adjusted = modelHolm(decisive.flatMap((c) => (c ? [c.p] : [])))
  let k = 0
  return {
    ladders,
    relations: relations.map((rel, i) => {
      const point = decisive[i] ?? null
      const pHolm = point ? adjusted[k++]! : null
      const finding =
        point === null || pHolm === null
          ? (`underpowered` as const)
          : point.lo > 1 && pHolm < 0.05
            ? (`a-slower` as const)
            : point.hi < 1 && pHolm < 0.05
              ? (`a-faster` as const)
              : (`no-difference` as const)
      return {
        ...rel,
        points: pairs[i],
        decisiveN: point?.n ?? null,
        pHolm,
        finding,
        holds:
          rel.expect === null || finding === `underpowered`
            ? null
            : finding === rel.expect,
      }
    }),
  }
}

const STAGE_STATES = [
  `a-slower`,
  `a-faster`,
  `no-difference`,
  `underpowered`,
  `decided-below-largest`,
  `partial-overlap`,
  `expectation-held`,
  `expectation-failed`,
]

oracleProperty({
  id: `perf-samples.node-stage-relations`,
  owns: [`analysis/perf_analysis/samples.py#summarize_node_stage`],
  law: {
    statement: `For every Node stage (raw ladders, relations between them, and the round floor the runner aimed for), summarizeNodeStage reports each ladder as summarizeLadder does, and each relation with compareArms of a's arm against b's (seed n) at every size both sides share (ascending); its decisive size, the largest shared size whose rounds reach the floor (null if none); its Holm p over the decisive points of every relation in relation order; its finding at the decisive size (a-slower: lo > 1 and Holm p < 0.05; a-faster: hi < 1 and Holm p < 0.05; else no-difference; underpowered with no decisive size); and holds, whether the finding equals its expectation (null without one, or when underpowered).`,
    authority: `${AUTHORITY}; Kyle Mathews, 2026-12-18 ("Why are you still doing twins?"; "Metamorphic relationships are what we focus on"; the prototype's catalog, gist 8a92ff4b SKILL.md:28-29, 72-73, and its >= 25-30 pairs, :223-224)`,
    limits: `Relations judged here are Node wall-time relations; the browser stage and the hypercube still pair subject and twin.`,
  },
  histories: {
    arbitrary: stageArb,
    runs: 80,
    fixedSeeds: [20261217],
    states: STAGE_STATES,
    constructed: [
      {
        name: `every-finding`,
        enters: STAGE_STATES.filter((st) => st !== `underpowered`),
        build: (): StageHistory => ({
          ladders: [
            {
              factor: 4,
              from: 0,
              batchMs: [
                1, 1.1, 0.9, 1, 1.2, 0.8, 1, 1.05, 1, 1.1, 0.9, 1, 1.2, 0.8,
              ],
            },
            {
              factor: 1,
              from: 1,
              batchMs: [
                1, 1.1, 0.9, 1, 1.2, 0.8, 1, 1.05, 1, 1.1, 0.9, 1, 1.2, 0.8,
              ],
            },
            {
              factor: 1.02,
              from: 0,
              batchMs: [
                1.9, 0.6, 1.3, 1.1, 0.7, 1.6, 0.9, 1.2, 1.5, 0.8, 1.4, 1, 0.9,
                1.3,
              ],
            },
            {
              factor: 1,
              from: 0,
              batchMs: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            },
          ],
          relations: [
            { a: 0, b: 1, expect: `a-slower` },
            { a: 1, b: 0, expect: `a-slower` },
            { a: 2, b: 1, expect: `no-difference` },
            { a: 3, b: 0, expect: null },
          ],
          // Only the middle size reaches the floor: the largest is budget-limited.
          roundsBySize: [8, 14, 8],
          roundsFloor: 12,
        }),
      },
      {
        name: `nothing-reaches-the-floor`,
        enters: [`underpowered`],
        build: (): StageHistory => ({
          ladders: [
            {
              factor: 4,
              from: 0,
              batchMs: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            },
            {
              factor: 1,
              from: 0,
              batchMs: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
            },
          ],
          relations: [{ a: 0, b: 1, expect: `a-slower` }],
          roundsBySize: [8, 8, 8],
          roundsFloor: 9,
        }),
      },
    ],
  },
  reached: (h, trace) => {
    const out = predictStage(h, trace)
    const st: Array<string> = []
    for (const r of out?.relations ?? []) {
      st.push(r.finding)
      if (r.holds === true) st.push(`expectation-held`)
      if (r.holds === false) st.push(`expectation-failed`)
      const largest = r.points?.at(-1)?.n
      if (
        r.decisiveN !== null &&
        largest !== undefined &&
        r.decisiveN < largest
      ) {
        st.push(`decided-below-largest`)
      }
    }
    const { relations } = stageOf(h)
    if (
      relations.some(
        (r) =>
          h.ladders[Number(r.a.slice(1))]!.from !==
          h.ladders[Number(r.b.slice(1))]!.from,
      )
    ) {
      st.push(`partial-overlap`)
    }
    return st
  },
  model: predictStage,
  driver: async (h, observe) => {
    const raw = stageOf(h)
    observe(
      `result`,
      await py.summarizeNodeStage(raw.ladders, raw.relations, raw.roundsFloor),
    )
    const ladders: Record<string, unknown> = {}
    for (const [id, l] of Object.entries(raw.ladders)) {
      ladders[id] = await py.summarizeLadder(l)
    }
    observe(`ladders`, ladders)
    const pairs = []
    for (const rel of raw.relations) {
      const a = raw.ladders[rel.a]!
      const b = raw.ladders[rel.b]!
      const shared = a.points.filter((p) => b.points.some((q) => q.n === p.n))
      const row = []
      for (const p of shared) {
        const q = b.points.find((x) => x.n === p.n)!
        row.push({ n: p.n, ...(await py.compareArms(p.arm, q.arm, p.n)) })
      }
      pairs.push(row)
    }
    observe(`pairs`, pairs)
  },
  check: (_h, trace, expected) =>
    differs(
      `result`,
      `node-stage-relations`,
      JSON.parse(JSON.stringify(readResult(trace))),
      JSON.parse(JSON.stringify(expected)),
    ) ?? pass,
  calibrations: [
    {
      name: `decided-at-the-largest-size`,
      history: { constructed: `every-finding` },
      law: `node-stage-relations`,
      // The design this replaced: judge at the largest size, enough rounds or not.
      corrupt: (trace) =>
        trace.map((e) => {
          if (e.checkpoint !== `result`) return e
          const cur = e.value as {
            relations: Array<{ points: Array<{ n: number }> }>
          }
          return {
            ...e,
            value: {
              ...cur,
              relations: cur.relations.map((r) => ({
                ...r,
                decisiveN: r.points.at(-1)?.n ?? null,
              })),
            },
          }
        }),
    },
  ],
})
