/**
 * This oracle owns the pure TypeScript Phase 2 statistical and Algorithmic
 * Atlas core in `src/perf-analyzer.ts`: exact 1D energy-distance E-Divisive,
 * baseline-prefix circular-block permutation `CUSUM+`, Holm-Bonferroni FWER,
 * Theil-Sen median slope, cross-instrument divergence classification, pairwise
 * factorial ANOVA, PRIM bump-hunting, and Dolan–Moré performance profiles.
 *
 * ```ts
 * energyDistance1d([0, 0], [-5, 5]) // → 5 (same mean, non-zero spread shift!)
 * holmBonferroni([0.04, 0.005, 0.02]) // → [0.04, 0.015, 0.04]
 * theilSenSlope([1, 2, 3, 4, 5], [2, 4, 6, 8, 999]) // → 2 (outlier-resistant!)
 * classifyDivergences({ bWall: 1.0, bAlloc: 1.5, bWork: 1.0, bBlocks: 1.0, maxWork: 100, isCold: false }) // → [`HIDDEN_CLONE`, `CPP_BUILTIN_DIV`]
 * dolanMoreProfile([`head`, `fixed`], cells, [1, 2]) // → crash-honest curves capped at non-crash fraction
 * ```
 *
 * Hand-written statistical reducers routinely introduce silent math bugs —
 * such as substituting squared mean difference for 1D energy distance (which
 * returns `0` on equal-mean variance shifts), dropping cross-instrument
 * divergence flags, or letting crashing variants appear to reach 100% on
 * performance profiles.
 *
 * Five pure families carry the analyzer: **changepoint & drift**
 * (`energyDistance1d`, `edivisive1dExact`, `cusumPlusStat`,
 * `testStationaryTwinDiff`) compares fast `O(n log n)` prefix-sum energy
 * distance against the naive `O(n^2)` definition and permutation-calibrates
 * `CUSUM+`; **multiple-testing & robust slopes** (`holmBonferroni`,
 * `theilSenSlope`) control FWER and resist outliers; **divergence triage**
 * (`classifyDivergences`) bridges deterministic counters and noisy wall/alloc
 * sweeps; **fANOVA & PRIM** (`fanovaPairwise`, `primBumpHunt`) isolate mode
 * interactions and conjunctive failure boxes; and **Dolan–Moré profiles**
 * (`dolanMoreProfile`) summarize robustness across the full hypercube.
 *
 * - For every pair of non-empty finite numeric arrays, `energyDistance1d`
 *   matches the naive `O(n^2)` formula `2 E|X-Y| - E|X-X'| - E|Y-Y'|`, and
 *   `edivisive1dExact` / `testStationaryTwinDiff` detect equal-mean variance
 *   shifts and sustained upward shifts while passing stationary controls
 *   deterministically for a fixed seed
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every p-value vector in `[0, 1]`, `holmBonferroni` returns step-down
 *   adjusted p-values matching the exact sorted-rank definition in `[p_i, 1]`,
 *   and for every dataset with `>= 2` distinct `x` points, `theilSenSlope`
 *   recovers the exact median pairwise slope (resisting single extreme
 *   outliers) and throws `RangeError` when fewer than 2 distinct `x` exist
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every cross-instrument exponent tuple, `classifyDivergences` emits
 *   each of the five divergence flags if and only if its exact relational
 *   threshold holds
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every balanced factorial grid, `fanovaPairwise` recovers exact main
 *   and pairwise variance shares (summing to `1` on pure 2-way models), and
 *   `primBumpHunt` returns box rules whose reported `matchedCount`,
 *   `badMatchedCount`, `density`, and `coverage` match naive cell filtering
 *   and achieve `density = 1, coverage = 1` on planted conjunctive failure
 *   boxes
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every set of variants, cells with optional `null` crashes, and sorted
 *   `taus >= 1`, `dolanMoreProfile` returns non-decreasing curves bounded by
 *   each variant's non-crash fraction and equal to `1` at `tau = 1` for a
 *   strictly dominant non-crashing variant
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * Limits: `fanovaPairwise` assumes balanced factorial coverage over the named
 * factors; unstructured LHS grids remain out of scope here.
 */
import { resolve } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  classifyDivergences,
  classifyWarmupRegime,
  clusterCoScalingBlocks,
  compareTwinOutcomes,
  cusumPlusStat,
  dolanMoreProfile,
  edivisive1dExact,
  energyDistance1d,
  evaluateMetamorphicLaw,
  evaluateMetamorphicSuite,
  fanovaPairwise,
  holmBonferroni,
  primBumpHunt,
  testStationaryTwinDiff,
  updatePerfFuzzFrontier,
} from '../src/perf-analyzer.js'
import { startAnalysis } from '../src/analysis-bridge'
import type { Observation } from '../src/index.js'
import type {
  DivergenceFlag,
  DivergenceInput,
  DolanMoreCell,
  FactorialCell,
} from '../src/perf-analyzer.js'

/** Slopes run in the Python analysis package (decision A, 2026-12-17). */
const analysis = startAnalysis(resolve(process.cwd(), `analysis`))
const theilSenSlope = (
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): Promise<number> => analysis.call(`theilSenSlope`, xs, ys) as Promise<number>

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: Exact 1D Energy Distance, E-Divisive, & Circular-Block Perm CUSUM+
// ============================================================================
function naiveEnergyDistance(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
): number {
  const m = a.length
  const k = b.length
  if (m === 0 || k === 0) return 0
  let sxy = 0
  for (const x of a) for (const y of b) sxy += Math.abs(x - y)
  let sxx = 0
  for (const x of a) for (const x2 of a) sxx += Math.abs(x - x2)
  let syy = 0
  for (const y of b) for (const y2 of b) syy += Math.abs(y - y2)
  return Math.max(0, (2 * sxy) / (m * k) - sxx / (m * m) - syy / (k * k))
}

type EnergyDriftHistory =
  | {
      readonly kind: `pair`
      readonly a: Array<number>
      readonly b: Array<number>
    }
  | { readonly kind: `variance-shift`; readonly spread: number }
  | {
      readonly kind: `upward-shift`
      readonly shift: number
      readonly useDefaults: boolean
    }
  | {
      readonly kind: `stationary`
      readonly amp: number
      readonly useDefaults: boolean
    }
  | { readonly kind: `short-series` }

const energyDriftArb: fc.Arbitrary<EnergyDriftHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`pair` as const),
    a: fc.array(fc.integer({ min: -20, max: 20 }), {
      minLength: 0,
      maxLength: 10,
    }),
    b: fc.array(fc.integer({ min: -20, max: 20 }), {
      minLength: 0,
      maxLength: 10,
    }),
  }),
  fc.record({
    kind: fc.constant(`variance-shift` as const),
    spread: fc.integer({ min: 6, max: 20 }),
  }),
  fc.record({
    kind: fc.constant(`upward-shift` as const),
    shift: fc.integer({ min: 6, max: 20 }),
    useDefaults: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant(`stationary` as const),
    amp: fc.integer({ min: 1, max: 4 }),
    useDefaults: fc.boolean(),
  }),
  fc.record({ kind: fc.constant(`short-series` as const) }),
)

oracleProperty({
  id: `perf-analyzer.energy-distance-and-drift`,
  owns: [
    `src/perf-analyzer.ts#meanAbsDiffCross`,
    `src/perf-analyzer.ts#energyDistance1d`,
    `src/perf-analyzer.ts#edivisive1dExact`,
    `src/perf-analyzer.ts#cusumPlusStat`,
    `src/perf-analyzer.ts#testStationaryTwinDiff`,
  ],
  work: { ratio: 1.05 },
  law: {
    statement: `energyDistance1d matches naive O(n^2) 2E|X-Y|-E|X-X'|-E|Y-Y'| for every pair of arrays, edivisive1dExact detects equal-mean variance shifts, and testStationaryTwinDiff flags sustained upward shifts while passing stationary controls deterministically for a fixed seed.`,
    authority: `Frozen design grammar v2 P5/FP10 (Changepoint(E-Divisive + CUSUM) over raw per-sample series; user-approved 2026-12-14); methods: E-Divisive changepoint detection on CI performance data (Daly et al., ICPE 2020) and CUSUM (Page, 1954), both from Kyle Mathews' lineage list 2026-12-14T23:07Z; exact energy-distance definition from skill-retrospective Gap 5; A/A + stationary twin-difference control per oracles-performance SKILL.md core invariant 5`,
    limits: `Permutation tests use seeded finite draws (default 60 in tests for speed).`,
  },
  model: (h) => ({ kind: h.kind }),
  histories: {
    arbitrary: energyDriftArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [
      `pair-energy-exact`,
      `equal-mean-variance-shift`,
      `upward-shift-detected`,
      `stationary-passes`,
      `short-series-handled`,
    ],
    constructed: [
      {
        name: `pair-energy-exact`,
        enters: [`pair-energy-exact`],
        build: (): EnergyDriftHistory => ({
          kind: `pair`,
          a: [-5, 5, -5, 5],
          b: [0, 0, 0, 0],
        }),
      },
      {
        name: `equal-mean-variance-shift`,
        enters: [`equal-mean-variance-shift`],
        build: (): EnergyDriftHistory => ({
          kind: `variance-shift`,
          spread: 10,
        }),
      },
      {
        name: `upward-shift-detected`,
        enters: [`upward-shift-detected`],
        build: (): EnergyDriftHistory => ({
          kind: `upward-shift`,
          shift: 10,
          useDefaults: false,
        }),
      },
      {
        name: `stationary-passes`,
        enters: [`stationary-passes`],
        build: (): EnergyDriftHistory => ({
          kind: `stationary`,
          amp: 2,
          useDefaults: true,
        }),
      },
      {
        name: `short-series-handled`,
        enters: [`short-series-handled`],
        build: (): EnergyDriftHistory => ({ kind: `short-series` }),
      },
    ],
  },
  reached: (h) => {
    switch (h.kind) {
      case `pair`:
        return [`pair-energy-exact`]
      case `variance-shift`:
        return [`equal-mean-variance-shift`]
      case `upward-shift`:
        return [`upward-shift-detected`]
      case `stationary`:
        return [`stationary-passes`]
      case `short-series`:
        return [`short-series-handled`]
    }
  },
  driver: (h, observe) => {
    try {
      if (h.kind === `pair`) {
        const fast = energyDistance1d(h.a, h.b)
        const ref = naiveEnergyDistance(h.a, h.b)
        const ties = [0, 0, 0, 0, 0, 0]
        const emptyOk =
          energyDistance1d([], [1, 2]) === 0 &&
          energyDistance1d([1, 2], []) === 0 &&
          energyDistance1d(ties, ties) === 0
        observe(`result`, {
          crashed: false,
          ok: Math.abs(fast - ref) < 1e-9 && emptyOk,
        })
        return
      }
      if (h.kind === `variance-shift`) {
        const series: Array<number> = []
        for (let i = 0; i < 16; i++) series.push(i % 2 === 0 ? -1 : 1)
        for (let i = 0; i < 16; i++)
          series.push(i % 2 === 0 ? -h.spread : h.spread)
        const ed = edivisive1dExact(series)
        const dr = testStationaryTwinDiff(series, {
          blockSize: 4,
          perms: 20,
          seed: 42,
        })
        observe(`result`, {
          crashed: false,
          ok:
            ed.stat > 1 &&
            ed.tau === 16 &&
            dr.edStat === ed.stat &&
            dr.pEdivisive < 0.15,
        })
        return
      }
      if (h.kind === `upward-shift`) {
        const series: Array<number> = []
        for (let i = 0; i < 16; i++) series.push(i % 2 === 0 ? -0.5 : 0.5)
        for (let i = 0; i < 16; i++)
          series.push(h.shift + (i % 2 === 0 ? -0.5 : 0.5))
        const cStat = cusumPlusStat(series)
        const dr1 = h.useDefaults
          ? testStationaryTwinDiff(series)
          : testStationaryTwinDiff(series, {
              blockSize: 4,
              perms: 20,
              seed: 99,
            })
        const dr2 = h.useDefaults
          ? testStationaryTwinDiff(series)
          : testStationaryTwinDiff(series, {
              blockSize: 4,
              perms: 20,
              seed: 99,
            })
        const deterministic =
          dr1.tau === dr2.tau &&
          dr1.edStat === dr2.edStat &&
          dr1.cusumStat === dr2.cusumStat &&
          dr1.pEdivisive === dr2.pEdivisive &&
          dr1.pCusum === dr2.pCusum
        observe(`result`, {
          crashed: false,
          ok:
            cStat > 5 &&
            dr1.cusumStat === cStat &&
            dr1.pCusum < 0.15 &&
            dr1.pEdivisive < 0.15 &&
            dr1.tau === 16 &&
            deterministic,
        })
        return
      }
      if (h.kind === `stationary`) {
        const pattern = [-h.amp, h.amp + 1, -1, 0]
        const series = Array.from({ length: 32 }, (_, i) => pattern[i % 4]!)
        const dr = h.useDefaults
          ? testStationaryTwinDiff(series, {})
          : testStationaryTwinDiff(series, { blockSize: 4, perms: 20, seed: 7 })
        const flat = [5, 5, 5, 5, 5, 5, 5, 5]
        const drFlat = testStationaryTwinDiff(flat, {
          blockSize: 2,
          perms: 1,
          seed: 7,
        })
        const mild = [0, 2, -1, 1, 0, 2, -1, 1, 1, 3, 0, 2, 1, 3, 0, 2]
        const drSeedA = testStationaryTwinDiff(mild, {
          blockSize: 4,
          perms: 28,
          seed: 1,
        })
        const drSeedB = testStationaryTwinDiff(mild, {
          blockSize: 4,
          perms: 28,
          seed: 2,
        })
        // Reference check: verify exact permutation count and start-index domain [0, n - 1]:
        const refStarts = fc.sample(
          fc.array(fc.integer({ min: 0, max: mild.length - 1 }), {
            minLength: 4,
            maxLength: 4,
          }),
          { seed: 1, numRuns: 28 },
        )
        const refEdObs = edivisive1dExact(mild).stat
        let refGe = 0
        for (const bsRow of refStarts) {
          const perm: Array<number> = []
          for (const st of bsRow) {
            for (let j = 0; j < 4; j++) perm.push(mild[(st + j) % mild.length]!)
          }
          if (edivisive1dExact(perm).stat >= refEdObs) refGe++
        }
        const refPEd = (refGe + 1) / 29
        observe(`result`, {
          crashed: false,
          ok:
            dr.pEdivisive >= 0.05 &&
            dr.pCusum >= 0.05 &&
            drFlat.edStat === 0 &&
            drFlat.cusumStat === 0 &&
            drFlat.tau === 2 &&
            drFlat.pEdivisive === 1 &&
            drFlat.pCusum === 1 &&
            drSeedA.pEdivisive === refPEd &&
            drSeedA.pEdivisive > 1 / 29 &&
            drSeedA.pEdivisive < 1 &&
            (drSeedA.pEdivisive !== drSeedB.pEdivisive ||
              drSeedA.pCusum !== drSeedB.pCusum),
        })
        return
      }
      const ed3 = edivisive1dExact([1, 2, 3])
      const ed4 = edivisive1dExact([1, 1, 9, 9])
      const edRightEdge = edivisive1dExact([1, 1, 1, 1, 9, 9])
      const rejectsEmptyDrift = (() => {
        try {
          testStationaryTwinDiff([])
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const rejectsNanEdivisive = (() => {
        try {
          edivisive1dExact([1, Number.NaN, 3, 4])
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      // Peak occurs mid-series then drops back to 0: exact cusumPlusStat = (10 / 1e-9) - 0.5 ... use sigma = 1:
      // prefix = [-1, 1, -1, 1] -> mu = 0, mad = 1.4826, std = 1 -> sigma = 1.4826
      const spike = [-1, 1, -1, 1, 4 * 1.4826, -10, -10]
      const cuSpike = cusumPlusStat(spike)
      observe(`result`, {
        crashed: false,
        ok:
          ed3.stat === 0 &&
          ed3.tau === 0 &&
          ed4.stat > 0 &&
          ed4.tau === 2 &&
          edRightEdge.stat > 0 &&
          edRightEdge.tau === 4 &&
          rejectsEmptyDrift &&
          rejectsNanEdivisive &&
          Math.abs(cuSpike - (4 - 0.5 + (1 / 1.4826 - 0.5))) < 1e-6,
      })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace) => {
    const obs = readResult<{ crashed: boolean; ok: boolean }>(trace)
    return (
      differs(`result`, `energy-and-drift-laws`, obs, {
        crashed: false,
        ok: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `squared-mean-diff-misses-variance-shift`,
      history: { constructed: `equal-mean-variance-shift` },
      law: `energy-and-drift-laws`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
  ],
})

// ============================================================================
// Law 2: Holm-Bonferroni FWER & Outlier-Resistant Theil-Sen Slope
// ============================================================================
type HolmTheilHistory =
  | { readonly op: `holm`; readonly pValues: Array<number> }
  | {
      readonly op: `theil-linear`
      readonly slope: number
      readonly intercept: number
      readonly outlier: number
    }
  | {
      readonly op: `theil-invalid`
      readonly variant: `empty` | `same-x` | `mismatch`
    }

const holmTheilArb: fc.Arbitrary<HolmTheilHistory> = fc.oneof(
  fc.record({
    op: fc.constant(`holm` as const),
    pValues: fc.array(
      fc.constantFrom(0, 0.001, 0.01, 0.025, 0.04, 0.2, 0.8, 1),
      { minLength: 0, maxLength: 8 },
    ),
  }),
  fc.record({
    op: fc.constant(`theil-linear` as const),
    slope: fc.integer({ min: -5, max: 5 }),
    intercept: fc.integer({ min: -10, max: 10 }),
    outlier: fc.integer({ min: 500, max: 2000 }),
  }),
  fc.record({
    op: fc.constant(`theil-invalid` as const),
    variant: fc.constantFrom(
      `empty` as const,
      `same-x` as const,
      `mismatch` as const,
    ),
  }),
)

function referenceHolm(ps: ReadonlyArray<number>): Array<number> {
  const m = ps.length
  const ranked = ps.map((p, idx) => ({ p, idx })).sort((a, b) => a.p - b.p)
  const out = new Array<number>(m)
  let running = 0
  for (let rank = 0; rank < m; rank++) {
    const item = ranked[rank]!
    running = Math.min(1, Math.max(running, item.p * (m - rank)))
    out[item.idx] = running
  }
  return out
}

oracleProperty({
  id: `perf-analyzer.holm-and-theil-sen`,
  owns: [
    `src/perf-analyzer.ts#holmBonferroni`,
    `analysis/perf_analysis/perf_stats.py#theil_sen_slope`,
  ],
  law: {
    statement: `holmBonferroni matches exact step-down FWER adjustment in [p_i, 1]; theilSenSlope recovers the exact slope of linear data despite an extreme outlier, averages the two middle pairwise slopes on even counts, and throws RangeError on invalid inputs.`,
    authority: `Frozen design grammar v2 P5 (Scaling(OLS + Theil-Sen + bootstrap CI); user-approved 2026-12-14); skill-retrospective Gap 5 (bootstrap Theil-Sen CIs in the shipped analyzer); A/A null gate p_holm >= 0.01 per oracles-performance SKILL.md core invariant 5; built on Kyle Mathews' go-ahead 2026-12-16T17:20Z ("ok excellent, yes continue"); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Checks exact integer slopes and finite p-values in [0, 1].`,
  },
  model: (h) => h,
  histories: {
    arbitrary: holmTheilArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [
      `holm-non-empty`,
      `holm-empty`,
      `theil-outlier-resistant`,
      `theil-even-pairs`,
      `theil-invalid`,
    ],
    constructed: [
      {
        name: `holm-non-empty`,
        enters: [`holm-non-empty`],
        build: (): HolmTheilHistory => ({
          op: `holm`,
          pValues: [0.04, 0.001, 0.025, 0.8],
        }),
      },
      {
        name: `holm-empty`,
        enters: [`holm-empty`],
        build: (): HolmTheilHistory => ({ op: `holm`, pValues: [] }),
      },
      {
        name: `theil-outlier-resistant`,
        enters: [`theil-outlier-resistant`],
        build: (): HolmTheilHistory => ({
          op: `theil-linear`,
          slope: 3,
          intercept: 5,
          outlier: 1000,
        }),
      },
      {
        name: `theil-even-pairs`,
        enters: [`theil-even-pairs`],
        build: (): HolmTheilHistory => ({
          op: `theil-linear`,
          slope: 2,
          intercept: 0,
          outlier: 500,
        }),
      },
      {
        name: `theil-invalid`,
        enters: [`theil-invalid`],
        build: (base): HolmTheilHistory => ({
          op: `theil-invalid`,
          variant:
            base.op === `theil-invalid`
              ? base.variant
              : base.op === `holm` && base.pValues.length % 3 === 0
                ? `empty`
                : base.op === `holm` && base.pValues.length % 3 === 1
                  ? `same-x`
                  : `mismatch`,
        }),
      },
    ],
  },
  reached: (h) => {
    if (h.op === `holm`) {
      return h.pValues.length === 0 ? [`holm-empty`] : [`holm-non-empty`]
    }
    if (h.op === `theil-invalid`) return [`theil-invalid`]
    return h.slope === 2
      ? [`theil-even-pairs`, `theil-outlier-resistant`]
      : [`theil-outlier-resistant`]
  },
  driver: async (h, observe) => {
    try {
      if (h.op === `holm`) {
        const got = holmBonferroni(h.pValues)
        const ref = referenceHolm(h.pValues)
        let ok = got.length === ref.length
        for (let i = 0; i < ref.length; i++) {
          if (
            !(i in got) ||
            typeof got[i] !== `number` ||
            !(Math.abs(got[i]! - ref[i]!) < 1e-12)
          ) {
            ok = false
          }
        }
        observe(`result`, { crashed: false, ok })
        return
      }
      if (h.op === `theil-linear`) {
        const xs = [1, 2, 3, 4, 5, 6]
        const ys = xs.map((x) => h.slope * x + h.intercept)
        ys[5] = h.outlier
        const sOddPairs = await theilSenSlope(xs, ys)
        const sEvenPairs = await theilSenSlope([0, 1, 2, 3], [0, 1, 5, 6])
        const sTwoPts = await theilSenSlope([1, 2], [3, 7])
        observe(`result`, {
          crashed: false,
          ok:
            Math.abs(sOddPairs - h.slope) < 1e-9 &&
            Math.abs(sEvenPairs - 2.25) < 1e-9 &&
            Math.abs(sTwoPts - 4) < 1e-9,
        })
        return
      }
      let threwRangeError = false
      try {
        if (h.variant === `empty`) await theilSenSlope([], [])
        else if (h.variant === `same-x`)
          await theilSenSlope([2, 2, 2], [1, 2, 3])
        else await theilSenSlope([1, 2, 3], [1, 2])
      } catch (err) {
        threwRangeError = err instanceof RangeError
      }
      observe(`result`, { crashed: false, ok: threwRangeError })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace) => {
    const obs = readResult<{ crashed: boolean; ok: boolean }>(trace)
    return (
      differs(`result`, `holm-and-theil-sen`, obs, {
        crashed: false,
        ok: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `unadjusted-pvalues-rejected`,
      history: { constructed: `holm-non-empty` },
      law: `holm-and-theil-sen`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
  ],
})

// ============================================================================
// Law 3: Unified 5-flag cross-instrument divergence classifier
// ============================================================================
const optSlopeArb = fc.constantFrom(
  null,
  0,
  0.1,
  0.35,
  0.45,
  0.46,
  0.7,
  1.0,
  1.35,
  1.36,
  1.5,
)

const divergenceArb: fc.Arbitrary<DivergenceInput> = fc.record({
  bWall: optSlopeArb,
  bAlloc: optSlopeArb,
  bWork: optSlopeArb,
  bBlocks: optSlopeArb,
  maxWork: fc.constantFrom(null, 0, 2, 3, 100),
  isCold: fc.boolean(),
})

function expectedDivergences(d: DivergenceInput): Array<DivergenceFlag> {
  const out: Array<DivergenceFlag> = []
  if (d.bWork !== null && d.bWall !== null) {
    if (d.bWork === 0 && d.bWall > 0.45) out.push(`UNCOUNTED_INTERNAL_SCAN`)
    else if (d.bWork !== 0 && Math.abs(d.bWork - d.bWall) > 0.35) {
      out.push(`WORK_WALL_DIV`)
    }
  }
  if (d.isCold && d.bWork === 0 && d.maxWork !== null && d.maxWork <= 2) {
    out.push(`SUSPECT_COLD_CACHE_HIT`)
  }
  if (d.bAlloc !== null && d.bWork !== null && d.bAlloc - d.bWork > 0.35) {
    out.push(`HIDDEN_CLONE`)
  }
  if (
    d.bBlocks !== null &&
    ((d.bWall !== null && d.bWall - d.bBlocks > 0.35) ||
      (d.bAlloc !== null && d.bAlloc - d.bBlocks > 0.35))
  ) {
    out.push(`CPP_BUILTIN_DIV`)
  }
  return out
}

oracleProperty({
  id: `perf-analyzer.classify-divergences`,
  owns: [`src/perf-analyzer.ts#classifyDivergences`],
  law: {
    statement: `For every cross-instrument exponent tuple, classifyDivergences emits UNCOUNTED_INTERNAL_SCAN, WORK_WALL_DIV, SUSPECT_COLD_CACHE_HIT, HIDDEN_CLONE, and CPP_BUILTIN_DIV iff their exact relational thresholds hold.`,
    authority: `Frozen design grammar v2 FP3/O1 (cross-instrument divergence: work vs time vs alloc slopes on the same cells; user-approved 2026-12-14); thresholds from oracles-performance SKILL.md core invariant 3 and skill-retrospective §1 item 2 and Gap 4; classifier wired into the runner per Kyle Mathews 2026-12-17T14:51Z ("agents aren't supposed to have to connect anything")`,
    limits: `Assumes finite numeric slopes or null when an instrument was omitted.`,
  },
  model: (d) => ({ crashed: false, flags: expectedDivergences(d) }),
  histories: {
    arbitrary: divergenceArb,
    runs: 120,
    fixedSeeds: [20261216],
    states: [
      `hidden-clone-flagged`,
      `uncounted-scan-flagged`,
      `work-wall-div-flagged`,
      `cold-cache-hit-flagged`,
      `cpp-builtin-div-flagged`,
      `all-boundaries-clean`,
    ],
    constructed: [
      {
        name: `hidden-clone-flagged`,
        enters: [`hidden-clone-flagged`],
        build: (): DivergenceInput => ({
          bWall: 1.0,
          bAlloc: 1.5,
          bWork: 1.0,
          bBlocks: 1.0,
          maxWork: 100,
          isCold: false,
        }),
      },
      {
        name: `uncounted-scan-flagged`,
        enters: [`uncounted-scan-flagged`],
        build: (): DivergenceInput => ({
          bWall: 0.46,
          bAlloc: null,
          bWork: 0,
          bBlocks: null,
          maxWork: 0,
          isCold: false,
        }),
      },
      {
        name: `work-wall-div-flagged`,
        enters: [`work-wall-div-flagged`],
        build: (): DivergenceInput => ({
          bWall: 1.36,
          bAlloc: null,
          bWork: 1.0,
          bBlocks: null,
          maxWork: 100,
          isCold: false,
        }),
      },
      {
        name: `cold-cache-hit-flagged`,
        enters: [`cold-cache-hit-flagged`],
        build: (): DivergenceInput => ({
          bWall: 0,
          bAlloc: null,
          bWork: 0,
          bBlocks: null,
          maxWork: 2,
          isCold: true,
        }),
      },
      {
        name: `cpp-builtin-div-flagged`,
        enters: [`cpp-builtin-div-flagged`],
        build: (): DivergenceInput => ({
          bWall: 1.36,
          bAlloc: 1.0,
          bWork: null,
          bBlocks: 1.0,
          maxWork: null,
          isCold: false,
        }),
      },
      {
        name: `all-boundaries-clean`,
        enters: [`all-boundaries-clean`],
        build: (): DivergenceInput => ({
          bWall: 0.45,
          bAlloc: 0.35,
          bWork: 0,
          bBlocks: 0.1,
          maxWork: 3,
          isCold: true,
        }),
      },
    ],
  },
  reached: (d) => {
    const flags = expectedDivergences(d)
    const states: Array<string> = []
    if (flags.includes(`HIDDEN_CLONE`)) states.push(`hidden-clone-flagged`)
    if (flags.includes(`UNCOUNTED_INTERNAL_SCAN`)) {
      states.push(`uncounted-scan-flagged`)
    }
    if (flags.includes(`WORK_WALL_DIV`)) states.push(`work-wall-div-flagged`)
    if (flags.includes(`SUSPECT_COLD_CACHE_HIT`)) {
      states.push(`cold-cache-hit-flagged`)
    }
    if (flags.includes(`CPP_BUILTIN_DIV`)) {
      states.push(`cpp-builtin-div-flagged`)
    }
    if (flags.length === 0 && d.bWall === 0.45 && d.bWork === 0) {
      states.push(`all-boundaries-clean`)
    }
    return states
  },
  driver: (d, observe) => {
    try {
      observe(`result`, { crashed: false, flags: classifyDivergences(d) })
    } catch {
      observe(`result`, { crashed: true, flags: [] })
    }
  },
  check: (_d, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `divergence-classification`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `missed-hidden-clone-rejected`,
      history: { constructed: `hidden-clone-flagged` },
      law: `divergence-classification`,
      corrupt: () => replaceResult({ crashed: false, flags: [] }),
    },
  ],
})

// ============================================================================
// Law 4: Balanced Pairwise fANOVA & PRIM Bump-Hunting
// ============================================================================
type AtlasModelHistory =
  | {
      readonly kind: `fanova`
      readonly wA: number
      readonly wB: number
      readonly wAB: number
    }
  | {
      readonly kind: `prim`
      readonly targetA: boolean
      readonly targetB: boolean
      readonly noBadCells: boolean
      /**
       * Minimum support (Friedman & Fisher 1999): the share of all cells a
       * box must keep. The planted box holds 4 of 16 cells (0.25).
       */
      readonly minSupport: 0 | 0.25 | 0.3 | 0.6
    }

const atlasModelArb: fc.Arbitrary<AtlasModelHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`fanova` as const),
    wA: fc.integer({ min: 0, max: 5 }),
    wB: fc.integer({ min: 0, max: 5 }),
    wAB: fc.integer({ min: 0, max: 5 }),
  }),
  fc.record({
    kind: fc.constant(`prim` as const),
    targetA: fc.boolean(),
    targetB: fc.boolean(),
    noBadCells: fc.boolean(),
    minSupport: fc.constantFrom<0 | 0.25 | 0.3 | 0.6>(0, 0, 0.25, 0.3, 0.6),
  }),
)

oracleProperty({
  id: `perf-analyzer.fanova-and-prim`,
  owns: [
    `src/perf-analyzer.ts#fanovaPairwise`,
    `src/perf-analyzer.ts#primBumpHunt`,
  ],
  work: { ratio: 1.05 },
  law: {
    statement: `On balanced 2^3 factorial grids with orthogonal main and 2-way effects, fanovaPairwise recovers exact variance shares summing to 1 (or 0 when constant); primBumpHunt returns box rules whose reported matchedCount, badMatchedCount, density, and coverage match naive cell filtering and isolate planted conjunctive failure boxes at density=1, coverage=1 unless a peel would leave fewer than minSupport of all cells (Friedman & Fisher's minimum support; 0 by default), in which case peeling stops with the box that still meets it.`,
    authority: `skill-retrospective §3 "Algorithmic Atlas" view 2 (exact pairwise fANOVA matrix + PRIM bump-hunting failure boxes with exact density and coverage), ideas claimed by Kyle Mathews 2026-12-16T15:26Z ("I came up with some new ideas in the other session so read parts 3/4 of the retrospective"); ATLAS.md §2`,
    limits: `Covers balanced factorial grids.`,
  },
  model: (h) => h,
  histories: {
    arbitrary: atlasModelArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [
      `fanova-pure-interaction`,
      `fanova-constant-zero`,
      `prim-planted-box`,
      `prim-no-bad-cells`,
      `prim-support-limited`,
      `prim-no-peel-allowed`,
      `prim-support-at-box`,
    ],
    constructed: [
      {
        name: `fanova-pure-interaction`,
        enters: [`fanova-pure-interaction`],
        build: (): AtlasModelHistory => ({
          kind: `fanova`,
          wA: 0,
          wB: 0,
          wAB: 4,
        }),
      },
      {
        name: `fanova-constant-zero`,
        enters: [`fanova-constant-zero`],
        build: (): AtlasModelHistory => ({
          kind: `fanova`,
          wA: 0,
          wB: 0,
          wAB: 0,
        }),
      },
      {
        name: `prim-planted-box`,
        enters: [`prim-planted-box`],
        build: (): AtlasModelHistory => ({
          kind: `prim`,
          targetA: true,
          targetB: false,
          noBadCells: false,
          minSupport: 0,
        }),
      },
      {
        name: `prim-support-limited`,
        enters: [`prim-planted-box`, `prim-support-limited`],
        build: (): AtlasModelHistory => ({
          kind: `prim`,
          targetA: false,
          targetB: true,
          noBadCells: false,
          minSupport: 0.3,
        }),
      },
      {
        name: `prim-support-at-box`,
        enters: [`prim-planted-box`, `prim-support-at-box`],
        build: (): AtlasModelHistory => ({
          kind: `prim`,
          targetA: true,
          targetB: false,
          noBadCells: false,
          minSupport: 0.25,
        }),
      },
      {
        name: `prim-no-peel-allowed`,
        enters: [`prim-planted-box`, `prim-no-peel-allowed`],
        build: (): AtlasModelHistory => ({
          kind: `prim`,
          targetA: true,
          targetB: true,
          noBadCells: false,
          minSupport: 0.6,
        }),
      },
      {
        name: `prim-no-bad-cells`,
        enters: [`prim-no-bad-cells`],
        build: (): AtlasModelHistory => ({
          kind: `prim`,
          targetA: true,
          targetB: false,
          noBadCells: true,
          minSupport: 0,
        }),
      },
    ],
  },
  reached: (h) => {
    if (h.kind === `fanova`) {
      if (h.wA === 0 && h.wB === 0 && h.wAB === 0) {
        return [`fanova-constant-zero`]
      }
      if (h.wA === 0 && h.wB === 0 && h.wAB > 0) {
        return [`fanova-pure-interaction`]
      }
      return []
    }
    if (h.noBadCells) return [`prim-no-bad-cells`]
    return [
      `prim-planted-box`,
      ...(h.minSupport === 0.3 ? [`prim-support-limited`] : []),
      ...(h.minSupport === 0.6 ? [`prim-no-peel-allowed`] : []),
      ...(h.minSupport === 0.25 ? [`prim-support-at-box`] : []),
    ]
  },
  driver: (h, observe) => {
    try {
      if (h.kind === `fanova`) {
        // Balanced 2x2x2 factorial grid over a, b, c in {-1, +1}
        const cells: Array<FactorialCell> = []
        for (const a of [-1, 1]) {
          for (const b of [-1, 1]) {
            for (const c of [-1, 1]) {
              cells.push({
                factors: { a, b, c },
                value: 10 + h.wA * a + h.wB * b + h.wAB * a * b,
              })
            }
          }
        }
        const res = fanovaPairwise(cells, [`a`, `b`, `c`])
        // Mixed-type levels (numeric 1 vs string "1") must never collide in pairGroups!
        const typedCells: Array<FactorialCell> = [
          { factors: { x: 1, y: 1 }, value: 0 },
          { factors: { x: 1, y: `1` }, value: 10 },
          { factors: { x: `1`, y: 1 }, value: 10 },
          { factors: { x: `1`, y: `1` }, value: 0 },
        ]
        const typedRes = fanovaPairwise(typedCells, [`x`, `y`])
        const typedInteractionExact =
          Math.abs((typedRes.pairwiseInteractions[`x*y`] ?? 0) - 1) < 1e-9
        const denom = h.wA * h.wA + h.wB * h.wB + h.wAB * h.wAB
        const expA = denom > 0 ? (h.wA * h.wA) / denom : 0
        const expB = denom > 0 ? (h.wB * h.wB) / denom : 0
        const expAB = denom > 0 ? (h.wAB * h.wAB) / denom : 0
        const ok =
          typedInteractionExact &&
          Math.abs((res.mainEffects.a ?? -1) - expA) < 1e-9 &&
          Math.abs((res.mainEffects.b ?? -1) - expB) < 1e-9 &&
          Math.abs((res.mainEffects.c ?? -1) - 0) < 1e-9 &&
          Math.abs((res.pairwiseInteractions[`a*b`] ?? -1) - expAB) < 1e-9 &&
          Math.abs((res.pairwiseInteractions[`a*c`] ?? -1) - 0) < 1e-9 &&
          Math.abs((res.pairwiseInteractions[`b*c`] ?? -1) - 0) < 1e-9
        observe(`result`, { crashed: false, ok })
        return
      }
      // 16-cell 2^4 grid where bad cells are exactly a === targetA && b === targetB (4 bad cells)
      const cells: Array<FactorialCell> = []
      for (const a of [false, true]) {
        for (const b of [false, true]) {
          for (const c of [false, true]) {
            for (const d of [false, true]) {
              const bad = !h.noBadCells && a === h.targetA && b === h.targetB
              cells.push({ factors: { a, b, c, d }, value: bad ? 100 : 1 })
            }
          }
        }
      }
      const isBad = (cell: FactorialCell) => cell.value >= 50
      const box = primBumpHunt(cells, isBad, [`a`, `b`, `c`, `d`], h.minSupport)
      const filtered = cells.filter((cell) =>
        box.rules.every(
          (rule) => !rule.excluded.includes(cell.factors[rule.feature]!),
        ),
      )
      const badTotal = cells.filter(isBad).length
      const badFiltered = filtered.filter(isBad).length
      const expectedDensity =
        filtered.length > 0 ? badFiltered / filtered.length : 0
      const expectedCoverage = badTotal > 0 ? badFiltered / badTotal : 0
      const statsMatch =
        box.matchedCount === filtered.length &&
        box.badMatchedCount === badFiltered &&
        Math.abs(box.density - expectedDensity) < 1e-9 &&
        Math.abs(box.coverage - expectedCoverage) < 1e-9
      // Every peel keeps at least minSupport of all cells: the 4-cell box is
      // reachable at support 0.25 or less (0.25 exactly is allowed); at 0.3
      // one peel (8 cells) is the limit, and at 0.6 no peel is allowed.
      const expectedMatched =
        h.minSupport <= 0.25 ? 4 : h.minSupport === 0.3 ? 8 : 16
      const isolated = h.noBadCells
        ? box.density === 0 && box.coverage === 0 && box.rules.length === 0
        : box.coverage === 1 &&
          box.matchedCount === expectedMatched &&
          box.density === 4 / expectedMatched
      // Multi-level feature where two levels peel sequentially and an irreducible 50/50 remainder
      // with an irrelevant second feature stops peeling without dropping coverage:
      const multiCells: Array<FactorialCell> = [
        { factors: { op: `a`, z: false }, value: 1 },
        { factors: { op: `b`, z: true }, value: 1 },
        { factors: { op: `c`, z: false }, value: 100 },
        { factors: { op: `c`, z: true }, value: 1 },
        { factors: { op: `c`, z: false }, value: 1 },
        { factors: { op: `c`, z: true }, value: 100 },
      ]
      const multiBox = primBumpHunt(multiCells, isBad, [`op`, `z`])
      const multiOk =
        multiBox.matchedCount === 4 &&
        multiBox.badMatchedCount === 2 &&
        multiBox.density === 0.5 &&
        multiBox.coverage === 1 &&
        multiBox.rules.length === 1 &&
        multiBox.rules[0]!.excluded.length === 2
      observe(`result`, {
        crashed: false,
        ok: statsMatch && isolated && multiOk,
      })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace) => {
    const obs = readResult<{ crashed: boolean; ok: boolean }>(trace)
    return (
      differs(`result`, `fanova-and-prim`, obs, { crashed: false, ok: true }) ??
      pass
    )
  },
  calibrations: [
    {
      name: `missed-interaction-rejected`,
      history: { constructed: `fanova-pure-interaction` },
      law: `fanova-and-prim`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
    {
      name: `prim-wrong-density-rejected`,
      history: { constructed: `prim-planted-box` },
      law: `fanova-and-prim`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
  ],
})

// ============================================================================
// Law 5: Dolan–Moré Performance Profiles (crash-honest robustness)
// ============================================================================
type DolanHistory = {
  readonly cells: Array<{
    readonly a: number | null
    readonly b: number | null
  }>
  readonly taus: Array<number>
}

const dolanHistoryArb: fc.Arbitrary<DolanHistory> = fc.record({
  cells: fc.array(
    fc.record({
      a: fc.oneof(fc.integer({ min: 1, max: 50 }), fc.constant(null)),
      b: fc.oneof(fc.integer({ min: 1, max: 50 }), fc.constant(null)),
    }),
    { minLength: 1, maxLength: 12 },
  ),
  taus: fc.array(fc.constantFrom(1, 1.5, 2, 5, 10), {
    minLength: 1,
    maxLength: 5,
  }),
})

function referenceDolan(
  cells: ReadonlyArray<DolanMoreCell>,
  variants: ReadonlyArray<string>,
  taus: ReadonlyArray<number>,
) {
  const bests = cells.map((cell) => {
    let best = Number.POSITIVE_INFINITY
    for (const v of variants) {
      const c = cell.costs[v]
      if (c !== null && c !== undefined && c < best) best = c
    }
    return best
  })
  const curves: Record<string, Array<number>> = {}
  for (const v of variants) {
    curves[v] = taus.map((tau) => {
      let ok = 0
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i]!.costs[v]
        const best = bests[i]!
        if (
          c !== null &&
          c !== undefined &&
          Number.isFinite(best) &&
          c <= tau * best
        ) {
          ok++
        }
      }
      return ok / cells.length
    })
  }
  return curves
}

oracleProperty({
  id: `perf-analyzer.dolan-more-profile`,
  owns: [`src/perf-analyzer.ts#dolanMoreProfile`],
  law: {
    statement: `For every variant set, cost matrix with optional null crashes, and non-decreasing taus >= 1, dolanMoreProfile computes exact non-decreasing fractions capped at each variant's non-crash rate, reaching 1 at tau = 1 for a strictly dominant non-crashing variant.`,
    authority: `skill-retrospective §3 view 3 (paired performance profiles "honestly capping crashing variants below 100%"), ideas claimed by Kyle Mathews 2026-12-16T15:26Z; ATLAS.md §3 (cap at nonCrashCount / totalCells); crash honesty in the preservation list approved by Kyle Mathews 2026-12-17T00:24Z ("ok looks right")`,
    limits: `Assumes positive finite costs for non-crashing cells and non-empty cells.`,
  },
  model: (h) => {
    const cells: Array<DolanMoreCell> = h.cells.map((c) => ({
      costs: { a: c.a, b: c.b },
    }))
    return {
      crashed: false,
      taus: h.taus,
      curves: referenceDolan(cells, [`a`, `b`], h.taus),
    }
  },
  histories: {
    arbitrary: dolanHistoryArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [`dominant-variant`, `crashing-variant-capped`, `all-crash-cell`],
    constructed: [
      {
        name: `dominant-variant`,
        enters: [`dominant-variant`],
        build: (): DolanHistory => ({
          cells: [
            { a: 1, b: 2 },
            { a: 2, b: 10 },
            { a: 3, b: 6 },
          ],
          taus: [1, 2, 5],
        }),
      },
      {
        name: `crashing-variant-capped`,
        enters: [`crashing-variant-capped`],
        build: (): DolanHistory => ({
          cells: [
            { a: null, b: 2 },
            { a: 1, b: 2 },
            { a: 1, b: 2 },
            { a: 1, b: 2 },
          ],
          taus: [1, 2, 10],
        }),
      },
      {
        name: `all-crash-cell`,
        enters: [`all-crash-cell`],
        build: (): DolanHistory => ({
          cells: [
            { a: null, b: null },
            { a: 2, b: 4 },
          ],
          taus: [1, 2, 10],
        }),
      },
    ],
  },
  reached: (h) => {
    const states: Array<string> = []
    if (h.cells.every((c) => c.a !== null && (c.b === null || c.a <= c.b))) {
      states.push(`dominant-variant`)
    }
    if (h.cells.some((c) => c.a === null && c.b !== null)) {
      states.push(`crashing-variant-capped`)
    }
    if (h.cells.some((c) => c.a === null && c.b === null)) {
      states.push(`all-crash-cell`)
    }
    return states
  },
  driver: (h, observe) => {
    const cells: Array<DolanMoreCell> = h.cells.map((c) => ({
      costs: { a: c.a, b: c.b },
    }))
    try {
      const profile = dolanMoreProfile([`a`, `b`], cells, h.taus)
      observe(`result`, {
        crashed: false,
        taus: profile.taus,
        curves: profile.curves,
      })
    } catch {
      observe(`result`, { crashed: true, taus: [], curves: {} })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `dolan-more-profile`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `crashing-variant-reaching-100-rejected`,
      history: { constructed: `crashing-variant-capped` },
      law: `dolan-more-profile`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          taus: [1, 2, 10],
          curves: { a: [1, 1, 1], b: [0.25, 1, 1] },
        }),
    },
  ],
})

// ============================================================================
// Law 6: Barrett Warmup, trend-prof Clustering, PerfFuzz Frontier & Open Metamorphic Algebra
// ============================================================================
type ResearchToolsCase =
  | `warmup-flat`
  | `warmup-cooling`
  | `warmup-slowdown`
  | `warmup-no-steady`
  | `warmup-too-short`
  | `block-clustering`
  | `perffuzz-frontier`
  | `metamorphic-open-suite`

const researchToolsArb = fc.constantFrom<ResearchToolsCase>(
  `warmup-flat`,
  `warmup-cooling`,
  `warmup-slowdown`,
  `warmup-no-steady`,
  `warmup-too-short`,
  `block-clustering`,
  `perffuzz-frontier`,
  `metamorphic-open-suite`,
)

oracleProperty({
  id: `perf-analyzer.research-tools-and-open-metamorphic`,
  owns: [
    `src/perf-analyzer.ts#classifyWarmupRegime`,
    `src/perf-analyzer.ts#clusterCoScalingBlocks`,
    `src/perf-analyzer.ts#compareTwinOutcomes`,
    `src/perf-analyzer.ts#updatePerfFuzzFrontier`,
    `src/perf-analyzer.ts#evaluateMetamorphicLaw`,
    `src/perf-analyzer.ts#evaluateMetamorphicSuite`,
  ],
  law: {
    statement: `classifyWarmupRegime separates flat, warmup, slowdown, and no-steady-state series (throwing RangeError for < 4 samples); clusterCoScalingBlocks groups co-scaling V8 blocks by rounded slope band sorted by descending slope and count; updatePerfFuzzFrontier retains per-range maxima across multi-dimensional inputs; evaluateMetamorphicLaw/Suite evaluates arbitrary open lists of order, symmetry, invariance, scaling, exact, and custom relational laws.`,
    authority: `Prior art in Kyle Mathews' brief (pasted 2026-12-17T00:07Z): Barrett et al., "Virtual Machine Warmup Blows Hot and Cold", OOPSLA 2017; Goldsmith, Aiken & Wilkerson, trend-prof, FSE 2007; Lemieux et al., PerfFuzz, ISSTA 2018; preservation list incl. Barrett's 4-way warmup regime approved 2026-12-17T00:24Z ("ok looks right"); open, unbounded metamorphic law list per Kyle Mathews 2026-12-17T00:40Z ("9? There's arbitrarily large numbers of these"); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Covers bounded synthetic series and open relational operators.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: researchToolsArb,
    runs: 30,
    fixedSeeds: [20261216],
    states: [
      `warmup-flat`,
      `warmup-cooling`,
      `warmup-slowdown`,
      `warmup-no-steady`,
      `warmup-too-short`,
      `block-clustering`,
      `perffuzz-frontier`,
      `metamorphic-open-suite`,
    ],
    constructed: (
      [
        `warmup-flat`,
        `warmup-cooling`,
        `warmup-slowdown`,
        `warmup-no-steady`,
        `warmup-too-short`,
        `block-clustering`,
        `perffuzz-frontier`,
        `metamorphic-open-suite`,
      ] as const
    ).map((k) => ({
      name: k,
      enters: [k],
      build: (): ResearchToolsCase => k,
    })),
  },
  reached: (k) => [k],
  driver: async (kind, observe) => {
    try {
      if (kind === `warmup-too-short`) {
        const rejects = (fn: () => unknown) => {
          try {
            fn()
            return false
          } catch (err) {
            return err instanceof RangeError
          }
        }
        observe(`result`, {
          ok:
            rejects(() => classifyWarmupRegime([1, 2, 3])) &&
            rejects(() => classifyWarmupRegime([1, Number.NaN, 1, 1])),
        })
        return
      }
      if (kind === `warmup-flat`) {
        const r = classifyWarmupRegime([10, 10.1, 9.9, 10, 10.1, 9.9, 10, 10])
        const zeroFlat = classifyWarmupRegime([0, 0, 0, 0])
        observe(`result`, {
          ok:
            r.regime === `flat` &&
            zeroFlat.regime === `flat` &&
            zeroFlat.tailCv === 0,
        })
        return
      }
      if (kind === `warmup-cooling`) {
        const r = classifyWarmupRegime([40, 38, 35, 30, 10, 10.1, 9.9, 10])
        observe(`result`, {
          ok: r.regime === `warmup` && r.headMean > r.tailMean,
        })
        return
      }
      if (kind === `warmup-slowdown`) {
        const r = classifyWarmupRegime([10, 10.1, 9.9, 10, 30, 30.2, 29.8, 30])
        const zeroToPos = classifyWarmupRegime([0, 0, 0, 0, 5, 5, 5, 5])
        observe(`result`, {
          ok:
            r.regime === `slowdown` &&
            r.tailMean > r.headMean &&
            zeroToPos.regime === `slowdown`,
        })
        return
      }
      if (kind === `warmup-no-steady`) {
        const r = classifyWarmupRegime([10, 10, 10, 10, 5, 50, 2, 60])
        observe(`result`, {
          ok: r.regime === `no-steady-state` && r.tailCv > 0.25,
        })
        return
      }
      if (kind === `block-clustering`) {
        const clusters = clusterCoScalingBlocks([
          { loc: `a.ts:1`, fnName: `f1`, b: 1.02, maxCount: 100 },
          { loc: `a.ts:2`, fnName: `f2`, b: 0.98, maxCount: 500 },
          { loc: `b.ts:9`, fnName: `quad`, b: 1.97, maxCount: 9000 },
          { loc: `b.ts:10`, fnName: `quad2`, b: 2.02, maxCount: 4000 },
        ])
        observe(`result`, {
          ok:
            clusters.length === 2 &&
            clusters[0]!.slopeBand === 2 &&
            clusters[0]!.representative.loc === `b.ts:9` &&
            clusters[0]!.members.length === 2 &&
            clusters[1]!.slopeBand === 1 &&
            clusters[1]!.representative.loc === `a.ts:2`,
        })
        return
      }
      if (kind === `perffuzz-frontier`) {
        const frontier = new Map<string, { maxCount: number; input: string }>()
        const u1 = updatePerfFuzzFrontier(
          frontier,
          {
            r1: 5,
            r2: 1,
            r0: 0,
            rNan: Number.NaN,
            rInf: Number.POSITIVE_INFINITY,
          },
          `seedA`,
        )
        const u2 = updatePerfFuzzFrontier(frontier, { r1: 3, r2: 10 }, `seedB`)
        const u3 = updatePerfFuzzFrontier(frontier, { r1: 5, r2: 10 }, `seedC`)
        observe(`result`, {
          ok:
            u1.join(`,`) === `r1,r2` &&
            u2.join(`,`) === `r2` &&
            u3.length === 0 &&
            frontier.get(`r1`)?.input === `seedA` &&
            frontier.get(`r2`)?.input === `seedB` &&
            !frontier.has(`r0`) &&
            !frontier.has(`rNan`) &&
            !frontier.has(`rInf`),
        })
        return
      }
      const suite = await evaluateMetamorphicSuite(
        [
          { id: `ord-ok`, kind: `order`, lhs: 10, rhs: 10 },
          { id: `ord-bad`, kind: `order`, lhs: 15, rhs: 10, tolerance: 1.1 },
          {
            id: `sym-ok`,
            kind: `symmetry`,
            left: 10,
            right: 11,
            tolerance: 1.2,
          },
          { id: `sym-zero`, kind: `symmetry`, left: 0, right: 0 },
          {
            id: `sym-bad`,
            kind: `symmetry`,
            left: 1,
            right: 199,
            tolerance: 1.5,
          },
          {
            id: `sym-neg-bad`,
            kind: `symmetry`,
            left: -1,
            right: -100,
            tolerance: 1.25,
          },
          { id: `inv-ok`, kind: `invariance`, baseline: 10, perturbed: 10 },
          {
            id: `inv-bad`,
            kind: `invariance`,
            baseline: 10,
            perturbed: 25,
            absTolerance: 2,
          },
          {
            id: `scale-ok`,
            kind: `scaling`,
            sizes: [10, 20, 40],
            costs: [10, 20, 40],
            maxExponent: 1.15,
          },
          {
            id: `scale-bad`,
            kind: `scaling`,
            sizes: [10, 20, 40],
            costs: [100, 400, 1600],
            maxExponent: 1.2,
          },
          {
            id: `exact-ok`,
            kind: `exact`,
            left: { a: [1, 2], b: new Map([[`k`, 1]]), c: 2n },
            right: { c: 2n, b: new Map([[`k`, 1]]), a: [1, 2] },
          },
          {
            id: `exact-map-bad`,
            kind: `exact`,
            left: new Map([[`a`, 1]]),
            right: new Map([[`b`, 2]]),
          },
          { id: `exact-nan-bad`, kind: `exact`, left: Number.NaN, right: null },
          { id: `exact-bad`, kind: `exact`, left: { a: 1 }, right: { b: 1 } },
          {
            id: `cust-ok`,
            kind: `custom`,
            evaluate: () => ({ ok: true, detail: `custom passed` }),
          },
          {
            id: `cust-bad`,
            kind: `custom`,
            evaluate: () => ({ ok: false, detail: `custom failed` }),
          },
        ],
        theilSenSlope,
      )
      const scalingRejectsNonPositive = await (async () => {
        try {
          await evaluateMetamorphicLaw(
            {
              id: `bad-scale`,
              kind: `scaling`,
              sizes: [10, 20, 40],
              costs: [0, 1, 2],
              maxExponent: 1,
            },
            theilSenSlope,
          )
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const single = await evaluateMetamorphicLaw(
        { id: `s1`, kind: `order`, lhs: 1, rhs: 2 },
        theilSenSlope,
      )
      const twin = compareTwinOutcomes([
        {
          id: `eq`,
          subject: { value: { k: 1n }, text: `a`, html: `<p>a</p>` },
          twin: { value: { k: 1n }, text: `a`, html: `<p>a</p>` },
        },
        {
          id: `threw`,
          category: `form`,
          subject: { threw: true, errorName: `TypeError` },
          twin: { threw: false, text: `ok` },
        },
        {
          id: `err-name-diff`,
          category: `form`,
          subject: { threw: true, errorName: `TypeError` },
          twin: { threw: true, errorName: `RangeError` },
        },
        {
          id: `key-diff`,
          category: `element`,
          subject: { value: null },
          twin: { value: `null` },
        },
        {
          id: `stale-dom`,
          category: `memo`,
          subject: { text: `a` },
          twin: { text: `b` },
        },
        {
          id: `quote-html`,
          category: `ssr`,
          subject: { text: `"`, html: `<p>"</p>` },
          twin: { text: `"`, html: `<p>&quot;</p>` },
        },
      ])
      const divPairs = twin.divergences
        .map((d) => `${d.id}:${d.kind}`)
        .join(`,`)
      const onlyExact = await evaluateMetamorphicSuite(
        [{ id: `only`, kind: `exact`, left: 1, right: 1 }],
        theilSenSlope,
      )
      observe(`result`, {
        ok:
          !suite.ok &&
          suite.passedCount === 7 &&
          suite.violated.map((v) => v.id).join(`,`) ===
            `ord-bad,sym-bad,sym-neg-bad,inv-bad,scale-bad,exact-map-bad,exact-nan-bad,exact-bad,cust-bad` &&
          scalingRejectsNonPositive &&
          single.status === `pass` &&
          onlyExact.ok &&
          twin.total === 6 &&
          twin.matched === 1 &&
          divPairs ===
            `threw:throw-mismatch,err-name-diff:throw-mismatch,key-diff:value-mismatch,stale-dom:dom-mismatch,quote-html:html-only-diff` &&
          twin.byKind[`throw-mismatch`] === 2 &&
          twin.byKind[`value-mismatch`] === 1 &&
          twin.byKind[`dom-mismatch`] === 1 &&
          twin.byKind[`html-only-diff`] === 1,
      })
    } catch {
      observe(`result`, { ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return (
      differs(`result`, `research-tools-and-open-metamorphic`, obs, expected) ??
      pass
    )
  },
  calibrations: [
    {
      name: `broken-research-tool`,
      history: { constructed: `metamorphic-open-suite` },
      law: `research-tools-and-open-metamorphic`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})
