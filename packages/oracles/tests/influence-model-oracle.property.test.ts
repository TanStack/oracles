/**
 * Literate Oracle for `src/influence-model.ts` (L-I1..L-I3).
 *
 * ```ts
 * const model = fitInfluenceModel(samples, { featureNames: ['n', 'indexed'], includeInteractions: true })
 * // → recovers exact main + pairwise interaction weights, r2, rmse, worstResiduals, and predict(x)
 * selectNextCandidates(model, pool, { count: 2, mode: 'combined' }) // → top violation/uncertainty picks
 * diffInfluenceModels(before, after) // → exact per-term improved vs regressed latent diff
 * ```
 *
 * Authority:
 *  - Maintainer decision (2026-12-16): Siegmund-style Performance-Influence
 *    Models + active law-violation / uncertainty / residual acquisition to
 *    direct fuzzing across the latent space and explain before/after fixes.
 *  - Strict contract boundary: the surrogate guides exploration and explains
 *    variation; metamorphic laws remain the sole authority for correctness/perf.
 *
 * Limits:
 *  - Pure ridge linear surrogate over main, pairwise, and quadratic feature
 *    expansions; non-smooth discontinuities surface via `worstResiduals`.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import {
  diffInfluenceModels,
  fitInfluenceModel,
  selectNextCandidates,
} from '../src/influence-model'
import type { Observation } from '../src/oracle-property'
import type { FeatureVector, InfluenceSample } from '../src/influence-model'

const AUTHORITY = `Maintainer decision (2026-12-16) — Performance-Influence Surrogate`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: Exact recovery of main, pairwise, and quadratic terms + residual cliff detection
// ============================================================================
interface FitHistory {
  readonly intercept: number
  readonly wA: number
  readonly wB: number
  readonly wAB: number
  readonly wA2: number
  readonly includeSquares: boolean
  readonly injectCliff: boolean
}

const fitHistoryArb: fc.Arbitrary<FitHistory> = fc.record({
  intercept: fc.integer({ min: -5, max: 5 }),
  wA: fc.integer({ min: -4, max: 4 }),
  wB: fc.integer({ min: -4, max: 4 }),
  wAB: fc.integer({ min: -4, max: 4 }),
  wA2: fc.integer({ min: -3, max: 3 }),
  includeSquares: fc.boolean(),
  injectCliff: fc.boolean(),
})

oracleProperty({
  id: `influence-model.fit-and-residuals`,
  owns: [`src/influence-model.ts#fitInfluenceModel`],
  law: {
    statement: `For every smooth polynomial ground truth over main, pairwise interaction, and optional quadratic terms, fitInfluenceModel recovers every weight accurately (r2 > 0.9999), exposes exact predict(x), surfaces any injected non-smooth cliff as worstResiduals[0], and throws RangeError on invalid inputs.`,
    authority: `${AUTHORITY}: L-I1 ridge influence fit & residual cliff surfacing`,
    limits: `Tests 2-feature dense grids with lambda=1e-8.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: fitHistoryArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [
      `smooth-with-squares`,
      `smooth-no-squares`,
      `planted-cliff-residual`,
    ],
    constructed: [
      {
        name: `smooth-with-squares`,
        enters: [`smooth-with-squares`],
        build: (): FitHistory => ({
          intercept: 2,
          wA: 3,
          wB: -2,
          wAB: 4,
          wA2: 2,
          includeSquares: true,
          injectCliff: false,
        }),
      },
      {
        name: `smooth-no-squares`,
        enters: [`smooth-no-squares`],
        build: (): FitHistory => ({
          intercept: 1,
          wA: 2,
          wB: 3,
          wAB: -2,
          wA2: 0,
          includeSquares: false,
          injectCliff: false,
        }),
      },
      {
        name: `planted-cliff-residual`,
        enters: [`planted-cliff-residual`],
        build: (): FitHistory => ({
          intercept: 1,
          wA: 2,
          wB: 1,
          wAB: 3,
          wA2: 0,
          includeSquares: false,
          injectCliff: true,
        }),
      },
    ],
  },
  reached: (h) => {
    const st: Array<string> = []
    if (h.injectCliff) st.push(`planted-cliff-residual`)
    else if (h.includeSquares) st.push(`smooth-with-squares`)
    else st.push(`smooth-no-squares`)
    return st
  },
  driver: (h, observe) => {
    try {
      const samples: Array<InfluenceSample> = []
      const aVals = [-2, -1, 0, 1, 2]
      const bVals = [false, true]
      for (const a of aVals) {
        for (const b of bVals) {
          const bn = b ? 1 : 0
          const sq = h.includeSquares ? h.wA2 * a * a : 0
          const y = h.intercept + h.wA * a + h.wB * bn + h.wAB * a * bn + sq
          samples.push({ features: { a, b }, target: y })
        }
      }
      const cliffIdx = 5 // interior point (a = 0, b = true): low leverage so residual dominates!
      if (h.injectCliff) {
        samples[cliffIdx] = {
          features: samples[cliffIdx]!.features,
          target: samples[cliffIdx]!.target + 500,
        }
      }
      const model = fitInfluenceModel(samples, {
        featureNames: [`b`, `a`],
        includeInteractions: true,
        includeSquares: h.includeSquares,
        lambda: 1e-8,
      })
      const invalidEmpty = (() => {
        try {
          fitInfluenceModel([], { featureNames: [`a`] })
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const invalidFeatures = (() => {
        try {
          fitInfluenceModel(samples, { featureNames: [] })
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const invalidLambda = (() => {
        try {
          fitInfluenceModel(samples, { featureNames: [`a`], lambda: 0 })
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const pred = model.predict({ a: 2, b: true })
      const smoothOk = h.injectCliff
        ? model.worstResiduals[0]?.index === cliffIdx &&
          model.worstResiduals[0].absResidual > 100 &&
          model.rmse > 10
        : Math.abs(model.weights[`__intercept__`]! - h.intercept) < 1e-4 &&
          Math.abs(model.weights[`a`]! - h.wA) < 1e-4 &&
          Math.abs(model.weights[`b`]! - h.wB) < 1e-4 &&
          Math.abs(model.weights[`a*b`]! - h.wAB) < 1e-4 &&
          (!h.includeSquares ||
            Math.abs(model.weights[`a^2`]! - h.wA2) < 1e-4) &&
          model.r2 >= 0.9999 &&
          model.rmse < 1e-4 &&
          Math.abs(
            pred.predicted -
              (h.intercept +
                h.wA * 2 +
                h.wB +
                h.wAB * 2 +
                (h.includeSquares ? h.wA2 * 4 : 0)),
          ) < 1e-3 &&
          pred.uncertainty > 0
      observe(`result`, {
        ok:
          smoothOk &&
          invalidEmpty &&
          invalidFeatures &&
          invalidLambda &&
          model.featureNames.join(`,`) === `a,b`,
      })
    } catch {
      observe(`result`, { ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `influence-fit`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `bad-influence-fit-rejected`,
      history: { constructed: `smooth-with-squares` },
      law: `influence-fit`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})

// ============================================================================
// Law 2 & 3: Active Acquisition (violation / uncertainty / combined) & Before/After Diff
// ============================================================================
type ActiveAndDiffCase =
  | `acq-violation`
  | `acq-uncertainty`
  | `acq-combined`
  | `acq-invalid`
  | `diff-improved-and-regressed`
  | `diff-mismatched-terms`

const activeAndDiffArb = fc.constantFrom<ActiveAndDiffCase>(
  `acq-violation`,
  `acq-uncertainty`,
  `acq-combined`,
  `acq-invalid`,
  `diff-improved-and-regressed`,
  `diff-mismatched-terms`,
)

oracleProperty({
  id: `influence-model.acquisition-and-diff`,
  owns: [
    `src/influence-model.ts#selectNextCandidates`,
    `src/influence-model.ts#diffInfluenceModels`,
  ],
  law: {
    statement: `selectNextCandidates ranks candidates by predicted violation, epistemic uncertainty (preferring unexplored corners), or normalized combined score (throwing RangeError on empty candidates or count < 1); diffInfluenceModels computes exact per-term before/after deltas separating improved vs regressed terms and rejecting mismatched term schemas.`,
    authority: `${AUTHORITY}: L-I2..L-I3 active acquisition & latent model diff`,
    limits: `Tests synthetic orthogonal exploration corners and controlled term shifts.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: activeAndDiffArb,
    runs: 30,
    fixedSeeds: [20261216],
    states: [
      `acq-violation`,
      `acq-uncertainty`,
      `acq-combined`,
      `acq-invalid`,
      `diff-improved-and-regressed`,
      `diff-mismatched-terms`,
    ],
    constructed: (
      [
        `acq-violation`,
        `acq-uncertainty`,
        `acq-combined`,
        `acq-invalid`,
        `diff-improved-and-regressed`,
        `diff-mismatched-terms`,
      ] as const
    ).map((k) => ({
      name: k,
      enters: [k],
      build: (): ActiveAndDiffCase => k,
    })),
  },
  reached: (k) => [k],
  driver: (kind, observe) => {
    try {
      // Train only on low x (0..1) and y=0 so high x=10, y=5 is high uncertainty!
      const train: Array<InfluenceSample> = [
        { features: { x: 0, y: 0 }, target: 1 },
        { features: { x: 1, y: 0 }, target: 4 },
        { features: { x: 0.5, y: 0 }, target: 2.5 },
        { features: { x: 0, y: 0.1 }, target: 1.05 },
      ]
      const model = fitInfluenceModel(train, {
        featureNames: [`x`, `y`],
        includeInteractions: false,
        lambda: 1e-4,
      })
      const pool: Array<FeatureVector> = [
        { x: 0.5, y: 0 }, // observed center: low uncertainty, medium y
        { x: 10, y: 0 }, // high predicted violation
        { x: 0, y: 20 }, // unexplored orthogonal direction: huge uncertainty!
      ]
      if (kind === `acq-violation`) {
        const picks = selectNextCandidates(model, pool, {
          count: 2,
          mode: `violation`,
        })
        observe(`result`, {
          ok: picks.length === 2 && picks[0]!.index === 1,
        })
        return
      }
      if (kind === `acq-uncertainty`) {
        const picks = selectNextCandidates(model, pool, {
          count: 2,
          mode: `uncertainty`,
        })
        observe(`result`, {
          ok:
            picks.length === 2 &&
            picks[0]!.index === 2 &&
            picks[0]!.uncertainty > picks[1]!.uncertainty,
        })
        return
      }
      if (kind === `acq-combined`) {
        const picks = selectNextCandidates(model, pool, { count: 2 })
        observe(`result`, {
          ok:
            picks.length === 2 &&
            picks[0]!.score >= picks[1]!.score &&
            picks[0]!.index !== 0,
        })
        return
      }
      if (kind === `acq-invalid`) {
        let e1 = false
        let e2 = false
        try {
          selectNextCandidates(model, [], { count: 1 })
        } catch (err) {
          e1 = err instanceof RangeError
        }
        try {
          selectNextCandidates(model, pool, { count: 0 })
        } catch (err) {
          e2 = err instanceof RangeError
        }
        observe(`result`, { ok: e1 && e2 })
        return
      }
      const grid = [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 1, y: 1 },
      ]
      const mBefore = fitInfluenceModel(
        grid.map((f) => ({
          features: f,
          target: 1 + 5 * f.x + 1 * f.y + 4 * f.x * f.y,
        })),
        { featureNames: [`x`, `y`], includeInteractions: true, lambda: 1e-8 },
      )
      const mAfter = fitInfluenceModel(
        grid.map((f) => ({
          features: f,
          target: 1 + 5 * f.x + 3 * f.y + 0 * f.x * f.y,
        })),
        { featureNames: [`x`, `y`], includeInteractions: true, lambda: 1e-8 },
      )
      if (kind === `diff-improved-and-regressed`) {
        const diff = diffInfluenceModels(mBefore, mAfter)
        observe(`result`, {
          ok:
            diff.improved.map((t) => t.term).join(`,`) === `x*y` &&
            diff.regressed.map((t) => t.term).join(`,`) === `y` &&
            Math.abs(diff.improved[0]!.delta - -4) < 1e-3 &&
            Math.abs(diff.regressed[0]!.delta - 2) < 1e-3 &&
            diff.terms[0]!.term === `x*y`,
        })
        return
      }
      const mOther = fitInfluenceModel([{ features: { z: 1 }, target: 2 }], {
        featureNames: [`z`],
        includeInteractions: false,
      })
      let threw = false
      try {
        diffInfluenceModels(mBefore, mOther)
      } catch (err) {
        threw = err instanceof RangeError
      }
      observe(`result`, { ok: threw })
    } catch {
      observe(`result`, { ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `acquisition-and-diff`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `broken-acquisition-rejected`,
      history: { constructed: `acq-uncertainty` },
      law: `acquisition-and-diff`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})
