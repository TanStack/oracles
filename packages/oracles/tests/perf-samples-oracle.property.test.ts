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
 * 1. Wilcoxon signed-rank, as @stdlib/stats-wilcoxon computes it (R's
 *    `wilcox.test` semantics; Kyle Mathews, 2026-12-17: "use stdlib"). For
 *    every two equal-length samples, the zero differences a_i - b_i are
 *    dropped, the rest are ranked by absolute value (ties at their mean rank),
 *    W is the positive rank sum, and p is two-sided: exact (twice the tail of
 *    the 2^n equally likely sign patterns on W's side of the mean) when at
 *    most 50 differences remain, none was zero and no two tie, else the
 *    normal approximation with tie correction and a 0.5 continuity
 *    correction. Our wrapper caps p at 1 and gives p = 1 when no differences
 *    remain (the library throws). Unequal lengths are a RangeError.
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
 * 4. Raw arms (below). 5. Ladders (below). 6. Holm-Bonferroni across a report
 *    (below).
 *
 * The models are independent: the exact p by enumerating every sign pattern
 * (not a recurrence), the normal CDF by Simpson integration (not the ported
 * erf), the median by sorting, and the interval's laws as bounds rather than a
 * re-run of the resampling.
 *
 * Limits: the calibration law samples log-normal arms with log-normal drift.
 */
import fc from 'fast-check'
import {
  differs,
  oracleProperty,
  pass,
  violation,
} from '../src/oracle-property'
import { classifyWarmupRegime, holmBonferroni } from '../src/perf-analyzer'
import {
  compareArms,
  median,
  pairedRatioCi,
  summarizeArm,
  summarizeLadder,
  summarizeLadders,
  wilcoxonSignedRank,
} from '../src/perf-samples'
import type { Observation } from '../src/oracle-property'
import type { RawArm, RawLadder } from '../src/perf-samples'

const AUTHORITY = `Design grammar v2 (FP1, FP10, O3 matched A/B pairs, P5 ABTest + BootRatioCI); Kyle Mathews's prototype analyzer (gist 8a92ff4b, phase2-analyzer.py:394-418: paired bootstrap of per-pair ratios, Wilcoxon signed-rank, Holm-Bonferroni); Wilcoxon 1945; Kyle Mathews, 2026-12-17 ("Yes, use stdlib"): @stdlib/stats-wilcoxon 0.2.3 (R wilcox.test semantics), @stdlib/stats-padjust (holm), @stdlib/random-sample; Efron 1979; Holm 1979`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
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

/** Whether the library takes the exact distribution (R's wilcox.test rule). */
function exactFor(h: PairHistory): boolean {
  const a = aOf(h)
  const b = bOf(h)
  const d = a.map((v, i) => v - b[i]!)
  const kept = d.filter((x) => x !== 0)
  return (
    kept.length <= 50 &&
    kept.length === d.length &&
    new Set(kept.map(Math.abs)).size === kept.length
  )
}

function predictWilcoxon(h: PairHistory): WilcoxonOutcome {
  const a = aOf(h)
  const b = bOf(h)
  if (b.length !== a.length) return { crashed: `RangeError` }
  const d = a.map((v, i) => v - b[i]!).filter((x) => x !== 0)
  const n = d.length
  if (n === 0) return { crashed: false, w: 0, n: 0, p: 1 }
  const ranks = modelRanks(d.map(Math.abs))
  const w = ranks.reduce((s, r, i) => (d[i]! > 0 ? s + r : s), 0)
  const mean = (n * (n + 1)) / 4
  if (exactFor(h)) {
    if (n > 14) {
      throw new Error(
        `the model enumerates exact sign patterns for n <= 14 only`,
      )
    }
    // Every sign pattern's positive rank sum; the two-sided p doubles the
    // tail on W's side of the mean.
    let atMost = 0
    let atLeast = 0
    for (let mask = 0; mask < 2 ** n; mask++) {
      let sum = 0
      for (let r = 1; r <= n; r++) if (mask & (1 << (r - 1))) sum += r
      if (sum <= w) atMost++
      if (sum >= w) atLeast++
    }
    const tail = w > mean ? atLeast : atMost
    return { crashed: false, w, n, p: Math.min(1, (2 * tail) / 2 ** n) }
  }
  const counts = new Map<number, number>()
  for (const v of d.map(Math.abs)) counts.set(v, (counts.get(v) ?? 0) + 1)
  let ties = 0
  for (const t of counts.values()) ties += t * t * t - t
  const se = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - ties / 48)
  // Continuity correction: 0.5 toward the mean.
  const z = (w - mean - 0.5 * Math.sign(w - mean)) / se
  return {
    crashed: false,
    w,
    n,
    p: Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))),
  }
}

const WILCOXON_STATES = [
  `zeros-dropped`,
  `tied-differences`,
  `exact`,
  `approx-past-50`,
  `zeros-force-approx`,
  `no-differences`,
  `unequal-lengths`,
  `significant`,
]

function wilcoxonReached(h: PairHistory): Array<string> {
  const st: Array<string> = []
  const m = predictWilcoxon(h)
  if (isUnequal(h)) st.push(`unequal-lengths`)
  const deltas = h.pairs.map((p) => p.delta)
  if (deltas.some((x) => x === 0)) st.push(`zeros-dropped`)
  const abs = deltas.filter((x) => x !== 0).map(Math.abs)
  if (new Set(abs).size < abs.length) st.push(`tied-differences`)
  if (m.crashed === false) {
    if (m.n === 0) st.push(`no-differences`)
    const exact = exactFor(h)
    if (exact && m.n > 0) st.push(`exact`)
    if (!exact && m.n > 50) st.push(`approx-past-50`)
    if (!exact && m.n > 0 && m.n <= 50 && deltas.some((x) => x === 0)) {
      st.push(`zeros-force-approx`)
    }
    if (m.p < 0.05) st.push(`significant`)
  }
  return st
}

/** The ported erf is good to 1.2e-7; Simpson's rule here to about 1e-12. */
const P_TOLERANCE = 1e-6

oracleProperty({
  id: `perf-samples.wilcoxon-signed-rank`,
  owns: [`src/perf-samples.ts#wilcoxonSignedRank`],
  law: {
    statement: `For every two equal-length samples, wilcoxonSignedRank drops zero differences a_i - b_i, ranks the rest by absolute value (ties at their mean rank), reports W = the positive rank sum, the number of differences kept, and the two-sided p, capped at 1: exact (twice the tail of the 2^n sign patterns on W's side of n(n+1)/4) when at most 50 remain, none was zero and none tie, else the normal approximation with tie correction (variance n(n+1)(2n+1)/24 - sum(t^3 - t)/48) and a 0.5 continuity correction toward the mean, within 1e-6; p = 1 with no differences left; unequal lengths are a RangeError.`,
    authority: AUTHORITY,
    limits: `Zero differences are dropped (the library's default zeroMethod wilcox), not split (Pratt). The exact p is judged for up to 14 differences (the model enumerates every sign pattern); 15..50 untied differences are not generated.`,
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
          `zeros-force-approx`,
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
  driver: (h, observe) => {
    try {
      const r = wilcoxonSignedRank(aOf(h), bOf(h))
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
  // stdlib seeds are 1..2^32 - 1; it silently ignores 0 (unseeded).
  seed: fc.oneof(
    { weight: 8, arbitrary: fc.integer({ min: 1, max: 2 ** 32 - 1 }) },
    { weight: 1, arbitrary: fc.constantFrom(0, 2 ** 32, 1.5) },
  ),
  scaleExp: fc.integer({ min: -3, max: 3 }),
})

const validSeed = (seed: number): boolean =>
  Number.isInteger(seed) && seed >= 1 && seed <= 2 ** 32 - 1

const ciA = (h: CiHistory): Array<number> => h.pairs.map((p) => p.a)
const ciB = (h: CiHistory): Array<number> => {
  const b = h.pairs.map((p) => p.b)
  return h.dropLast && b.length > 1 ? b.slice(0, -1) : b
}

const CI_STATES = [
  `invalid-seed`,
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
  if (!validSeed(h.seed)) st.push(`invalid-seed`)
  if (equalLengths) {
    const r = pairRatios(h)
    if (new Set(r).size < r.length) st.push(`tied-ratios`)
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
  if (
    a.length !== ciB(h).length ||
    a.some((v) => !(v > 0)) ||
    !validSeed(h.seed)
  ) {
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
    statement: `For every two equal-length samples of positive values and seed, pairedRatioCi returns ratio = the median of the pair ratios a_i / b_i (the middle value, or the mean of the two middle values) and a 0.95 interval with lo <= hi inside [min, max] of the pair ratios, the same interval for the same seed, and exactly 2^k times the interval when a is scaled by 2^k; a non-positive value, unequal lengths, or a seed outside the integers 1..2^32 - 1 (stdlib ignores 0 and rejects larger) are a RangeError.`,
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
        name: `seed-zero`,
        enters: [`invalid-seed`],
        build: (): CiHistory => ({
          pairs: [
            { a: 1, b: 2 },
            { a: 4, b: 1 },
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
  driver: (h, observe) => {
    try {
      const a = ciA(h)
      const b = ciB(h)
      const r = pairedRatioCi(a, b, { seed: h.seed, resamples: 400 })
      const again = pairedRatioCi(a, b, { seed: h.seed, resamples: 400 })
      const scale = 2 ** h.scaleExp
      const scaled = pairedRatioCi(
        a.map((v) => v * scale),
        b,
        { seed: h.seed, resamples: 400 },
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

const rates = (
  h: CalibrationHistory,
  p: (t: Trial, which: `a` | `equal`) => number,
  ci: (t: Trial, seed: number) => { lo: number; hi: number },
) => {
  let covered = 0
  let falseRejects = 0
  let detected = 0
  trialsOf(h).forEach((t, i) => {
    const c = ci(t, h.seed + i)
    if (c.lo <= h.trueRatio && h.trueRatio <= c.hi) covered++
    if (p(t, `equal`) < 0.05) falseRejects++
    if (p(t, `a`) < 0.05) detected++
  })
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
  driver: (h, observe) => {
    observe(
      `result`,
      rates(
        h,
        (t, which) => wilcoxonSignedRank(t[which], t.b).p,
        (t, seed) => pairedRatioCi(t.a, t.b, { seed, resamples: 500 }),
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
      driver: (h, observe) => {
        observe(
          `result`,
          rates(
            h,
            (t, which) => unpairedP(t[which], t.b),
            (t, seed) => pairedRatioCi(t.a, t.b, { seed, resamples: 500 }),
          ),
        )
      },
    },
    {
      name: `point-interval`,
      history: { constructed: `hardest` },
      law: `calibrated`,
      // An interval collapsed to its point estimate covers the truth almost never.
      driver: (h, observe) => {
        observe(
          `result`,
          rates(
            h,
            (t, which) => wilcoxonSignedRank(t[which], t.b).p,
            (t) => {
              const ratio = median(t.a.map((v, i) => v / t.b[i]!))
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

const sig = (v: number): number => Number(v.toPrecision(6))

function predictArm(h: ArmHistory) {
  const perRun = h.batchMs.map((v) => v / h.inner)
  const sorted = [...perRun].sort((a, z) => a - z)
  const mean = (xs: ReadonlyArray<number>) =>
    xs.reduce((s, v) => s + v, 0) / xs.length
  const m = modelMedian(perRun)
  const twin = twinOf(h).batchMs.map((v) => v / h.inner)
  return {
    summary: {
      medianMs: sig(m),
      p95Ms: sig(sorted[Math.floor(0.95 * sorted.length)]!),
      sampleMs: sig(modelMedian(h.batchMs)),
      innerRepeats: h.inner,
      awaited: h.awaited,
      warmup: {
        headMs: sig(mean(perRun.slice(0, 3))),
        tailMs: sig(mean(perRun.slice(-3))),
      },
      allocKB: Number((modelMedian(h.allocBytes) / 1024).toFixed(1)),
      warmupRegime: classifyWarmupRegime(perRun).regime,
    },
    relation: {
      ratio: modelMedian(perRun.map((v, i) => v / twin[i]!)),
      p: wilcoxonSignedRank(perRun, twin).p,
      interval: pairedRatioCi(perRun, twin, { seed: 1 }),
    },
  }
}

oracleProperty({
  id: `perf-samples.summarize-raw-arms`,
  owns: [`src/perf-samples.ts#summarizeArm`, `src/perf-samples.ts#compareArms`],
  law: {
    statement: `For every raw arm (batch wall times in order, runs per batch, allocation samples), summarizeArm reports, to 6 significant digits, the per-run median (batch ms / inner), the per-run p95 (sorted index floor(0.95 n)), the median batch, the means of the first and last three per-run values, the runs per batch, whether any run was awaited, the median allocation in KB (1 decimal), and classifyWarmupRegime of the per-run series; for every two raw arms, compareArms reports, over the per-run series paired by round, the median pair ratio, the Wilcoxon signed-rank p, and the paired bootstrap interval.`,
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
  driver: (h, observe) => {
    observe(`summary`, summarizeArm(armOf(h)))
    observe(`relation`, compareArms(armOf(h), twinOf(h), { seed: 1 }))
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
        {
          ratio: expected.relation.ratio,
          p: expected.relation.p,
          lo: expected.relation.interval.lo,
          hi: expected.relation.interval.hi,
        },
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
                  medianMs: sig(modelMedian(h.batchMs)),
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

interface LadderHistory {
  readonly points: ReadonlyArray<ArmHistory>
  readonly withTwin: boolean
  readonly cold: boolean
}

const ladderArb: fc.Arbitrary<LadderHistory> = fc.record({
  points: fc.array(armArb, { minLength: 2, maxLength: 5 }),
  withTwin: fc.boolean(),
  cold: fc.boolean(),
})

const sizeOf = (i: number): number => 10 * 2 ** i

function ladderOf(h: LadderHistory): RawLadder {
  return {
    desc: `ladder`,
    cold: h.cold,
    points: h.points.map((p, i) => ({
      n: sizeOf(i),
      arms: h.withTwin
        ? { subject: armOf(p), twin: twinOf(p) }
        : { subject: armOf(p) },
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
  return Number(modelMedian(slopes).toFixed(2))
}

function predictLadder(h: LadderHistory) {
  const xs = h.points.map((_, i) => Math.log(sizeOf(i)))
  const summaries = h.points.map((p) => predictArm(p))
  return {
    desc: `ladder`,
    cold: h.cold,
    bWall: modelSlope(
      xs,
      summaries.map((s) => Math.log(Math.max(s.summary.medianMs, 1e-6))),
    ),
    bAlloc: modelSlope(
      xs,
      summaries.map((s) => Math.log(Math.max(s.summary.allocKB, 1))),
    ),
    bTwin: h.withTwin
      ? modelSlope(
          xs,
          h.points.map((p) =>
            Math.log(Math.max(summarizeArm(twinOf(p)).medianMs, 1e-6)),
          ),
        )
      : null,
    warmupRegime: summaries.at(-1)!.summary.warmupRegime,
    points: h.points.map((p, i) => ({
      n: sizeOf(i),
      ...summarizeArm(armOf(p)),
      twin: h.withTwin ? summarizeArm(twinOf(p)) : null,
      relation: h.withTwin
        ? compareArms(armOf(p), twinOf(p), { seed: sizeOf(i) })
        : null,
    })),
  }
}

oracleProperty({
  id: `perf-samples.summarize-ladder`,
  owns: [`src/perf-samples.ts#summarizeLadder`],
  law: {
    statement: `For every raw ladder, summarizeLadder reports each point as n plus its subject's summarizeArm, the twin's summarizeArm and compareArms(subject, twin, seed n), or null for both without a twin, and the Theil-Sen log-log slopes to 2 decimals of the subject's medians (floored at 1e-6 ms), its allocations (floored at 1 KB) and the twin's medians (null without a twin), the last point's warmup regime, and the ladder's description and cold flag.`,
    authority: AUTHORITY,
    limits: `Point summaries are judged by law 4; this law judges the ladder's slopes and assembly.`,
  },
  histories: {
    arbitrary: ladderArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [`with-twin`, `without-twin`, `sub-kb-alloc`],
    constructed: [
      {
        name: `twin-and-small-alloc`,
        enters: [`with-twin`, `sub-kb-alloc`],
        build: (): LadderHistory => ({
          withTwin: true,
          cold: false,
          points: [1, 2, 4].map((k) => ({
            batchMs: [k, k, k, k, k],
            inner: 4,
            allocBytes: [100 * k],
            awaited: false,
            twinFactor: 3,
          })),
        }),
      },
      {
        name: `no-twin`,
        enters: [`without-twin`],
        build: (): LadderHistory => ({
          withTwin: false,
          cold: true,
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
    h.withTwin ? `with-twin` : `without-twin`,
    ...(h.points.some((p) => modelMedian(p.allocBytes) < 1024)
      ? [`sub-kb-alloc`]
      : []),
  ],
  model: predictLadder,
  driver: (h, observe) => {
    observe(`result`, summarizeLadder(ladderOf(h)))
  },
  check: (_h, trace, expected) =>
    differs(
      `result`,
      `summarize-ladder`,
      JSON.parse(JSON.stringify(readResult(trace))),
      JSON.parse(JSON.stringify(expected)),
    ) ?? pass,
  calibrations: [
    {
      name: `alloc-slope-unfloored`,
      history: { constructed: `twin-and-small-alloc` },
      law: `summarize-ladder`,
      corrupt: (trace, h) => {
        const cur = readResult<Record<string, unknown>>(trace)
        const xs = h.points.map((_, i) => Math.log(sizeOf(i)))
        return replaceResult({
          ...cur,
          bAlloc: modelSlope(
            xs,
            h.points.map((p) => Math.log(modelMedian(p.allocBytes) / 1024)),
          ),
        })
      },
    },
  ],
})

// ============================================================================
// Law 6: Holm-Bonferroni across a report
// ============================================================================

/**
 * A report holds many relations (every point of every ladder with a twin), so
 * some will reach p < 0.05 by chance. summarizeLadders reports each ladder as
 * summarizeLadder does and adds to every relation its Holm-adjusted p over all
 * the report's relations, in ladder then point order (Holm 1979; the
 * prototype's "Holm-Bonferroni" over all paired A/B records). holmBonferroni
 * itself is judged by the analyzer's oracle; this law judges what it is
 * applied to.
 */
interface ReportHistory {
  readonly ladders: ReadonlyArray<LadderHistory>
}

const reportArb: fc.Arbitrary<ReportHistory> = fc.record({
  ladders: fc.array(ladderArb, { minLength: 0, maxLength: 3 }),
})

function rawReportOf(h: ReportHistory): Record<string, RawLadder> {
  return Object.fromEntries(h.ladders.map((l, i) => [`w${i}`, ladderOf(l)]))
}

function predictReport(h: ReportHistory) {
  const ladders = h.ladders.map((l) => summarizeLadder(ladderOf(l)))
  const ps = ladders.flatMap((l) =>
    l.points.flatMap((p) => (p.relation ? [p.relation.p] : [])),
  )
  const adjusted = holmBonferroni(ps)
  let k = 0
  return Object.fromEntries(
    ladders.map((l, i) => [
      `w${i}`,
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

oracleProperty({
  id: `perf-samples.holm-across-report`,
  owns: [`src/perf-samples.ts#summarizeLadders`],
  law: {
    statement: `For every set of raw ladders, summarizeLadders reports each ladder as summarizeLadder does, and adds to every subject-twin relation pHolm, the Holm-Bonferroni adjustment of its p over every relation in the report, taken in ladder order and then point order; a ladder without a twin keeps null relations.`,
    authority: AUTHORITY,
    limits: `Relations from other stages (browser, hypercube) are not yet in the family.`,
  },
  histories: {
    arbitrary: reportArb,
    runs: 60,
    fixedSeeds: [20261217],
    states: [`several-relations`, `mixed-twins`, `empty-report`],
    constructed: [
      {
        name: `mixed`,
        enters: [`several-relations`, `mixed-twins`],
        build: (): ReportHistory => ({
          ladders: [
            {
              withTwin: true,
              cold: false,
              points: [1, 2].map((k) => ({
                batchMs: [k, k * 1.1, k * 0.9, k, k * 1.2],
                inner: 1,
                allocBytes: [2048],
                awaited: false,
                twinFactor: 3,
              })),
            },
            {
              withTwin: false,
              cold: false,
              points: [1, 2].map((k) => ({
                batchMs: [k, k, k, k],
                inner: 1,
                allocBytes: [2048],
                awaited: false,
                twinFactor: 1,
              })),
            },
          ],
        }),
      },
      {
        name: `empty`,
        enters: [`empty-report`],
        build: (): ReportHistory => ({ ladders: [] }),
      },
    ],
  },
  reached: (h) => {
    const withTwin = h.ladders.filter((l) => l.withTwin)
    return [
      ...(withTwin.flatMap((l) => l.points).length >= 2
        ? [`several-relations`]
        : []),
      ...(withTwin.length > 0 && withTwin.length < h.ladders.length
        ? [`mixed-twins`]
        : []),
      ...(h.ladders.length === 0 ? [`empty-report`] : []),
    ]
  },
  model: predictReport,
  driver: (h, observe) => {
    observe(`result`, summarizeLadders(rawReportOf(h)))
  },
  check: (_h, trace, expected) =>
    differs(
      `result`,
      `holm-across-report`,
      JSON.parse(JSON.stringify(readResult(trace))),
      JSON.parse(JSON.stringify(expected)),
    ) ?? pass,
  calibrations: [
    {
      name: `unadjusted-p`,
      history: { constructed: `mixed` },
      law: `holm-across-report`,
      corrupt: (trace) => {
        const cur = readResult<
          Record<
            string,
            {
              points: Array<{ relation: { p: number; pHolm: number } | null }>
            }
          >
        >(trace)
        return replaceResult(
          Object.fromEntries(
            Object.entries(cur).map(([id, l]) => [
              id,
              {
                ...l,
                points: l.points.map((p) => ({
                  ...p,
                  relation: p.relation
                    ? { ...p.relation, pHolm: p.relation.p }
                    : null,
                })),
              },
            ]),
          ),
        )
      },
    },
  ],
})
