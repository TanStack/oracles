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
  clusterScalingCurves,
  diffInfluenceModels,
  fitDecisionTree,
  fitInfluenceModel,
  selectNextCandidates,
} from '../src/influence-model'
import type { Observation } from '../src/oracle-property'
import type { FeatureVector, InfluenceSample } from '../src/influence-model'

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
  owns: [
    `src/influence-model.ts#fitInfluenceModel`,
    `src/influence-model.ts#invertMatrix`,
  ],
  law: {
    statement: `For every smooth polynomial ground truth over main, pairwise interaction, and optional quadratic terms, fitInfluenceModel recovers every weight accurately (r2 > 0.9999), exposes exact predict(x), sets underdetermined iff samples.length <= termNames.length, surfaces any injected non-smooth cliff as worstResiduals[0], and throws RangeError on invalid/non-finite inputs.`,
    authority: `Kyle Mathews, 2026-12-17T00:58Z (train "a little model while benchmarking to guide further benchmarking"; the message mentions performance-influence models and "The worst residual is the next thing to measure") and 01:01Z approval ("yes, this seems really promising"); RangeError per decision 2026-12-17T14:59Z`,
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
      const invalidNonFiniteTarget = (() => {
        try {
          fitInfluenceModel(
            [{ features: { a: 1, b: true }, target: Number.NaN }],
            {
              featureNames: [`a`, `b`],
            },
          )
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const invalidNonFiniteFeature = (() => {
        try {
          fitInfluenceModel(
            [
              {
                features: { a: Number.POSITIVE_INFINITY, b: false },
                target: 1,
              },
            ],
            { featureNames: [`a`, `b`] },
          )
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      })()
      const underdeterminedFit = fitInfluenceModel(samples.slice(0, 2), {
        featureNames: [`a`, `b`],
        includeInteractions: true,
      })
      const underdeterminedOk =
        underdeterminedFit.underdetermined === true &&
        model.underdetermined === false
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
          invalidNonFiniteTarget &&
          invalidNonFiniteFeature &&
          underdeterminedOk &&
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
    authority: `Kyle Mathews, 2026-12-17T00:58Z ("Sample where the model predicts a relation is closest to breaking…, or where the model is most uncertain or most wrong"; "retrain after each fix and diff the two models") and 01:01Z approval ("yes, this seems really promising"); RangeError per decision 2026-12-17T14:59Z`,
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
        const extendedPool: Array<FeatureVector> = [
          ...pool,
          { x: 10, y: 20 }, // both highest violation AND highest uncertainty!
        ]
        const picks = selectNextCandidates(model, extendedPool, { count: 3 })
        observe(`result`, {
          ok:
            picks.length === 3 &&
            picks[0]!.index === 3 &&
            picks[0]!.score > picks[1]!.score &&
            picks[1]!.score >= picks[2]!.score &&
            !picks.map((p) => p.index).includes(0),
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

// ============================================================================
// Law 4: SE-Gated Diffs, DPFuzz Curve Clustering & CART Decision-Tree Explanation
// ============================================================================
type DpfuzzCase =
  | `se-gate-blocks-noise`
  | `curve-clustering-3-regimes`
  | `curve-clustering-invalid`
  | `cart-multi-branch-rules`
  | `cart-invalid`

const dpfuzzCaseArb = fc.constantFrom<DpfuzzCase>(
  `se-gate-blocks-noise`,
  `curve-clustering-3-regimes`,
  `curve-clustering-invalid`,
  `cart-multi-branch-rules`,
  `cart-invalid`,
)

oracleProperty({
  id: `influence-model.se-diff-and-dpfuzz-explain`,
  owns: [
    `src/influence-model.ts#fitInfluenceModel`,
    `src/influence-model.ts#diffInfluenceModels`,
    `src/influence-model.ts#clusterScalingCurves`,
    `src/influence-model.ts#fitDecisionTree`,
  ],
  law: {
    statement: `fitInfluenceModel computes positive coefficient standardErrors from invGram on noisy fits so diffInfluenceModels filters noise regressions while flagging true interaction shifts; clusterScalingCurves groups O(1)/O(N)/O(N^2) scaling curves accurately; fitDecisionTree learns 100%-purity Gini CART rules and predicts unseen configs accurately.`,
    authority: `Kyle Mathews, 2026-12-17T01:09Z ("Use your best judgement"), in reply to the offer to add a standard-error significance gate and scaling-curve clustering + CART rules`,
    limits: `Tests synthetic noisy binary grids, 3-regime log-log curves, and separable rule trees.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: dpfuzzCaseArb,
    runs: 25,
    fixedSeeds: [20261216],
    states: [
      `se-gate-blocks-noise`,
      `curve-clustering-3-regimes`,
      `curve-clustering-invalid`,
      `cart-multi-branch-rules`,
      `cart-invalid`,
    ],
    constructed: (
      [
        `se-gate-blocks-noise`,
        `curve-clustering-3-regimes`,
        `curve-clustering-invalid`,
        `cart-multi-branch-rules`,
        `cart-invalid`,
      ] as const
    ).map((k) => ({
      name: k,
      enters: [k],
      build: (): DpfuzzCase => k,
    })),
  },
  reached: (k) => [k],
  driver: (kind, observe) => {
    try {
      if (kind === `se-gate-blocks-noise`) {
        // 16 noisy samples (2 replicates per 2^3 corner): noise +-0.4 on main terms, real +8 on a*b!
        const noiseA = [0.4, -0.4, -0.35, 0.35, 0.3, -0.3, -0.25, 0.25]
        const noiseB = [-0.35, 0.35, 0.4, -0.4, -0.25, 0.25, 0.3, -0.3]
        const beforeSamples: Array<InfluenceSample> = []
        const afterSamples: Array<InfluenceSample> = []
        let idx = 0
        for (const a of [0, 1]) {
          for (const b of [0, 1]) {
            for (const c of [0, 1]) {
              const base = 10 + 3 * a + 2 * b + c
              const na = noiseA[idx % 8]!
              const nb = noiseB[idx % 8]!
              beforeSamples.push(
                { features: { a, b, c }, target: base + na },
                { features: { a, b, c }, target: base - na * 0.6 },
              )
              afterSamples.push(
                { features: { a, b, c }, target: base + 8 * a * b + nb },
                { features: { a, b, c }, target: base + 8 * a * b - nb * 0.6 },
              )
              idx++
            }
          }
        }
        const mA = fitInfluenceModel(beforeSamples, {
          featureNames: [`a`, `b`, `c`],
          includeInteractions: true,
        })
        const mB = fitInfluenceModel(afterSamples, {
          featureNames: [`a`, `b`, `c`],
          includeInteractions: true,
        })
        const diff = diffInfluenceModels(mA, mB, {
          tolerance: 0.05,
          zCritical: 2.5,
        })
        // Independent OLS SE check: for 16 samples, 7 terms (p=7, dof=9), residual variance = ssRes / 9,
        // and for 0/1-coded 2^3 full factorial with 2 replicates (1+a+b+c+ab+ac+bc), Var(w_{a*b}) = sigma^2 * 1.0
        const ssResA = mA.worstResiduals.reduce(
          (s, r) => s + r.residual * r.residual,
          0,
        )
        const expectedSeAB = Math.sqrt((ssResA / (16 - 7)) * 1.0)
        const seAccurate =
          Math.abs(mA.standardErrors[`a*b`]! - expectedSeAB) / expectedSeAB <
          0.02
        observe(`result`, {
          ok:
            mA.standardErrors[`a*b`]! > 0 &&
            seAccurate &&
            diff.regressed.map((t) => t.term).join(`,`) === `a*b` &&
            diff.improved.length === 0 &&
            diff.regressed[0]!.zScore > 5 &&
            diff.regressed[0]!.significant,
        })
        return
      }
      if (kind === `curve-clustering-3-regimes`) {
        const sizes = [10, 20, 40, 80]
        const clusters = clusterScalingCurves(
          [
            { id: `flat1`, sizes, costs: [5, 5, 5, 5] },
            { id: `flat2`, sizes, costs: [12, 12.2, 12.1, 12.3] },
            { id: `lin1`, sizes, costs: [10, 20, 40, 80] },
            { id: `lin2`, sizes, costs: [30, 62, 121, 248] },
            { id: `quad1`, sizes, costs: [100, 400, 1600, 6400] },
          ],
          0.35,
        )
        observe(`result`, {
          ok:
            clusters.length === 3 &&
            clusters[0]!.members.map((m) => m.id).join(`,`) === `quad1` &&
            clusters[0]!.meanSlope > 1.9 &&
            clusters[1]!.members
              .map((m) => m.id)
              .sort()
              .join(`,`) === `lin1,lin2` &&
            clusters[2]!.members
              .map((m) => m.id)
              .sort()
              .join(`,`) === `flat1,flat2`,
        })
        return
      }
      if (kind === `curve-clustering-invalid`) {
        const rejects = (fn: () => unknown) => {
          try {
            fn()
            return false
          } catch (err) {
            return err instanceof RangeError
          }
        }
        const ok =
          rejects(() => clusterScalingCurves([])) &&
          rejects(() =>
            clusterScalingCurves([{ id: `short`, sizes: [10], costs: [5] }]),
          ) &&
          rejects(() =>
            clusterScalingCurves([
              { id: `zero-size`, sizes: [0, 10], costs: [1, 2] },
            ]),
          ) &&
          rejects(() =>
            clusterScalingCurves([
              { id: `neg-cost`, sizes: [10, 20], costs: [-1, 2] },
            ]),
          ) &&
          rejects(() =>
            clusterScalingCurves([
              { id: `degen-x`, sizes: [10, 10], costs: [1, 2] },
            ]),
          ) &&
          rejects(() =>
            clusterScalingCurves([
              { id: `nan-y`, sizes: [10, 20], costs: [Number.NaN, 2] },
            ]),
          )
        observe(`result`, { ok })
        return
      }
      if (kind === `cart-multi-branch-rules`) {
        // 3 distinct regimes: keyed=false -> 'linear', keyed=true & forward=true -> 'cliff', keyed=true & forward=false -> 'fast'
        const samples = [
          {
            features: { keyed: false, forward: false, depth: 10 },
            label: `linear`,
          },
          {
            features: { keyed: false, forward: true, depth: 10 },
            label: `linear`,
          },
          {
            features: { keyed: false, forward: false, depth: 50 },
            label: `linear`,
          },
          {
            features: { keyed: false, forward: true, depth: 50 },
            label: `linear`,
          },
          {
            features: { keyed: true, forward: true, depth: 10 },
            label: `cliff`,
          },
          {
            features: { keyed: true, forward: true, depth: 50 },
            label: `cliff`,
          },
          {
            features: { keyed: true, forward: false, depth: 10 },
            label: `fast`,
          },
          {
            features: { keyed: true, forward: false, depth: 50 },
            label: `fast`,
          },
        ]
        const tree = fitDecisionTree(samples, [`keyed`, `forward`, `depth`], {
          maxDepth: 3,
          minLeaf: 1,
        })
        const allCorrect = samples.every(
          (s) => tree.predict(s.features) === s.label,
        )
        const allPure = tree.rules.every((r) => r.purity === 1)
        const totalSupport = tree.rules.reduce((s, r) => s + r.support, 0)
        const labels = tree.rules
          .map((r) => r.label)
          .sort()
          .join(`,`)
        const allRulesNonEmpty = tree.rules.every(
          (r) => r.conditions.length >= 1,
        )
        observe(`result`, {
          ok:
            allCorrect &&
            allPure &&
            totalSupport === samples.length &&
            labels === `cliff,fast,linear` &&
            allRulesNonEmpty &&
            tree.rules.length === 3 &&
            tree.predict({ keyed: true, forward: true, depth: 99 }) ===
              `cliff` &&
            tree.predict({ keyed: true, forward: false, depth: 99 }) === `fast`,
        })
        return
      }
      let threw = false
      try {
        fitDecisionTree([], [`a`])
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
    return differs(`result`, `se-diff-and-dpfuzz`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `broken-dpfuzz-rejected`,
      history: { constructed: `se-gate-blocks-noise` },
      law: `se-diff-and-dpfuzz`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})
