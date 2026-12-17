/**
 * This oracle owns the DoE grids, engine-cliff and value-edge arbitraries,
 * positional-edit and metamorphic-twin generators, and stateful fixture pool in
 * `src/combinators.ts`, checked on the grids, sampled values, round-trip checks,
 * and pool invocations they return.
 *
 * ```ts
 * grayCodeHypercube([`am`, `af`, `strict`]) // → 8 unique states, adjacent Hamming distance 1
 * logLadder(10, 10000, 5) // → 5 strictly increasing integers from 10 to 10000
 * regimeGrid([100], [0.001, 0.5]) // → deltaCount 1 and 50, always inside [1, n]
 * withCliffs(sizeArb, [64, 1024]) // → hits both sets, shrinks every value back
 * makeFixturePool(3, factory) // → allocates 3 upfront, 0 inside next(), refills only when exhausted
 * ```
 *
 * `fast-check` defaults to `size: 'small'` (at most 10 elements), so generated
 * histories miss JS/V8 phase boundaries, edge keys, single-item forward moves,
 * and combinatorial flag collisions; meanwhile, any `.map` without an inverse
 * or `fc.constantFrom` over fresh objects breaks `oracleProperty`'s load-time
 * `canShrinkWithoutContext` check.
 *
 * Five moving parts carry the module: the **hypercube** (`grayCodeHypercube`)
 * orders `2^k` mode-flag states so neighbors flip one bit; the **ladder** and
 * **regime grid** (`logLadder`, `regimeGrid`) space scales uniformly across
 * decades and `(N, Δ/N)` fractions; the **cliff and edge arbitraries**
 * (`CLIFF_ATTRACTORS`, `withCliffs`, `edgeNumbers`, `edgeStrings`, `edgeKeys`,
 * `positionalEdit`) mix normal values with runtime boundaries while staying
 * round-trippable; the **metamorphic twins** (`metamorphicTwinPlan`,
 * `materializeTwin`) pair related inputs without `.map` fragility; and the
 * **fixture pool** (`makeFixturePool`) keeps destructive setup outside timed
 * blocks.
 *
 * - For every list of `k` distinct flag names (`1 <= k <= 12`),
 *   `grayCodeHypercube` returns `2^k` distinct records starting at all `false`,
 *   with Hamming distance `1` between every consecutive pair and from last back
 *   to first, and throws `RangeError` on empty, over-12, or duplicate names
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every integer `1 <= min < max` and `2 <= count <= max - min + 1`,
 *   `logLadder` returns `count` strictly increasing log-spaced integers
 *   starting at `min` and ending at `max`, and throws `RangeError` outside that
 *   domain; for every non-empty positive integer `sizes` and `deltaFracs` in
 *   `(0, 1]`, `regimeGrid` emits `sizes.length * deltaFracs.length` cells with
 *   `deltaCount = Math.min(n, Math.max(1, Math.round(n * deltaFrac)))`, and
 *   throws `RangeError` on invalid inputs
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every valid attractor list and invertible base arbitrary, `withCliffs`,
 *   `edgeNumbers`, `edgeStrings`, `edgeKeys`, and `positionalEdit` sample both
 *   normal and boundary/attractor values, satisfy
 *   `canShrinkWithoutContext(v) === true` for every legal value, reject
 *   out-of-domain shrink targets, and throw `RangeError` on invalid arguments
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every `MetamorphicTwinPlan`, `materializeTwin` preserves the exact
 *   relational invariant of its kind (cyclic non-trivial rotation with same
 *   multiset for `order-permutation`, length `factor * items.length` for
 *   `scale-up`, flattened `separate` equals `batch` for `batch-vs-separate`,
 *   `round-trip-cancel` returns `items`, `irrelevant-padding` preserves `items`
 *   as `left` and prefix of `right`)
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every integer `count >= 1`, `makeFixturePool` exposes `size === count`,
 *   calls `factory` `count` times on creation and on each exhausted
 *   `prepareBlock()`, zero times inside `next()`, returns distinct fresh
 *   instances per block, and throws `RangeError` on invalid `count` or reading
 *   past `count` without refilling
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * Each law uses an independent reference model (counting distinct states,
 * Hamming distances, geometric interpolation, `fast-check` round-trip checks,
 * multiset/rotation equality, and exact call counts).
 *
 * Limits: sampling coverage checks use 96 draws per run rather than asymptotic
 * distributions.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  CLIFF_ATTRACTORS,
  burstySchedule,
  coveringArray2,
  edgeKeys,
  edgeNumbers,
  edgeRecordPairs,
  edgeStrings,
  freshModuleUrl,
  grayCodeHypercube,
  logLadder,
  makeFixturePool,
  materializeTwin,
  metamorphicTwinPlan,
  positionalEdit,
  regimeGrid,
  restrictionPairs,
  teardownOrders,
  widthDepthGrid,
  withCliffs,
  workingSetSizes,
  zipfIndices,
} from '../src/combinators.js'
import type { Observation } from '../src/index.js'
import type { MetamorphicTwinPlan, PositionalEdit } from '../src/combinators.js'

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: Gray-code hypercube
// ============================================================================
type HypercubeHistory =
  | { readonly mode: `valid`; readonly count: number; readonly prefix: string }
  | { readonly mode: `empty` }
  | { readonly mode: `too-many` }
  | { readonly mode: `duplicate`; readonly count: number }

const hypercubeHistoryArb: fc.Arbitrary<HypercubeHistory> = fc.oneof(
  fc.record({
    mode: fc.constant(`valid` as const),
    count: fc.integer({ min: 1, max: 12 }),
    prefix: fc.constantFrom(`f`, `flag`, `mode`),
  }),
  fc.record({ mode: fc.constant(`empty` as const) }),
  fc.record({ mode: fc.constant(`too-many` as const) }),
  fc.record({
    mode: fc.constant(`duplicate` as const),
    count: fc.integer({ min: 2, max: 5 }),
  }),
)

function buildFlagNames(h: HypercubeHistory): Array<string> {
  if (h.mode === `empty`) return []
  if (h.mode === `too-many`)
    return Array.from({ length: 13 }, (_, i) => `k${i}`)
  if (h.mode === `duplicate`) {
    const names = Array.from({ length: h.count }, (_, i) => `d${i}`)
    names[names.length - 1] = names[0]!
    return names
  }
  return Array.from({ length: h.count }, (_, i) => `${h.prefix}_${i}`)
}

function hamming(
  a: Record<string, boolean>,
  b: Record<string, boolean>,
  keys: ReadonlyArray<string>,
): number {
  let d = 0
  for (const k of keys) if (a[k] !== b[k]) d++
  return d
}

oracleProperty({
  id: `combinators.gray-code-hypercube`,
  owns: [`src/combinators.ts#grayCodeHypercube`],
  law: {
    statement: `For every list of 1..12 distinct flag names, grayCodeHypercube returns 2^k unique records starting at all-false with adjacent and wrap-around Hamming distance 1, and throws RangeError on empty, duplicate, or >12 names.`,
    authority: `Kyle Mathews, 2026-12-16T16:05Z: approved the generic combinator set including grayCodeHypercube ("this is sick — yes let's do this"); method from skill-retrospective §3 view 1 (Gray-code order flips exactly one flag per adjacent column), claimed by the user 2026-12-16T15:26Z; RangeError on invalid input per decision 2026-12-17T14:59Z ("a specific error type is needed")`,
    limits: `Upper bound is 12 flags (4,096 combinations).`,
  },
  model: (h) => ({
    expectError: h.mode !== `valid`,
    expectedCount: h.mode === `valid` ? 1 << h.count : 0,
  }),
  histories: {
    arbitrary: hypercubeHistoryArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [`single-flag`, `max-flags`, `rejected-invalid`],
    constructed: [
      {
        name: `single-flag`,
        enters: [`single-flag`],
        build: (): HypercubeHistory => ({
          mode: `valid`,
          count: 1,
          prefix: `f`,
        }),
      },
      {
        name: `max-flags`,
        enters: [`max-flags`],
        build: (): HypercubeHistory => ({
          mode: `valid`,
          count: 12,
          prefix: `mode`,
        }),
      },
      {
        name: `rejected-invalid`,
        enters: [`rejected-invalid`],
        build: (base): HypercubeHistory =>
          base.mode === `valid` && base.count % 3 === 0
            ? { mode: `empty` }
            : base.mode === `valid` && base.count % 3 === 1
              ? { mode: `too-many` }
              : { mode: `duplicate`, count: 3 },
      },
    ],
  },
  reached: (h) => [
    ...(h.mode === `valid` && h.count === 1 ? [`single-flag`] : []),
    ...(h.mode === `valid` && h.count === 12 ? [`max-flags`] : []),
    ...(h.mode !== `valid` ? [`rejected-invalid`] : []),
  ],
  driver: (h, observe) => {
    const names = buildFlagNames(h)
    try {
      const cube = grayCodeHypercube(names)
      const signatures = new Set(
        cube.map((row) => names.map((k) => (row[k] ? `1` : `0`)).join(``)),
      )
      const allBooleans = cube.every(
        (row) =>
          Object.keys(row).length === names.length &&
          names.every((k) => typeof row[k] === `boolean`),
      )
      const startsAllFalse =
        cube.length > 0 && names.every((k) => cube[0]![k] === false)
      const adjDistances = cube.map((row, idx) =>
        hamming(row, cube[(idx + 1) % cube.length]!, names),
      )
      const protoCube = grayCodeHypercube([`__proto__`, `strict`])
      const protoOk =
        protoCube.length === 4 &&
        protoCube.every(
          (row) =>
            Object.keys(row).length === 2 &&
            Object.prototype.hasOwnProperty.call(row, `__proto__`) &&
            typeof row[`__proto__`] === `boolean`,
        )
      observe(`result`, {
        threwRangeError: false,
        length: cube.length,
        uniqueCount: signatures.size,
        allBooleans: allBooleans && protoOk,
        startsAllFalse,
        allAdjHammingOne:
          adjDistances.length > 0 && adjDistances.every((d) => d === 1),
      })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        length: 0,
        uniqueCount: 0,
        allBooleans: false,
        startsAllFalse: false,
        allAdjHammingOne: false,
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult<{
      threwRangeError: boolean
      length: number
      uniqueCount: number
      allBooleans: boolean
      startsAllFalse: boolean
      allAdjHammingOne: boolean
    }>(trace)
    if (expected.expectError) {
      return (
        differs(
          `result`,
          `gray-code-reject-invalid`,
          obs.threwRangeError,
          true,
        ) ?? pass
      )
    }
    return (
      differs(`result`, `gray-code-hypercube`, obs, {
        threwRangeError: false,
        length: expected.expectedCount,
        uniqueCount: expected.expectedCount,
        allBooleans: true,
        startsAllFalse: true,
        allAdjHammingOne: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `binary-order-breaks-hamming-1`,
      history: { constructed: `max-flags` },
      law: `gray-code-hypercube`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          length: 4096,
          uniqueCount: 4096,
          allBooleans: true,
          startsAllFalse: true,
          allAdjHammingOne: false,
        }),
    },
  ],
})

// ============================================================================
// Law 2: Log-spaced DoE ladder and 2D regime grid
// ============================================================================
type LadderGridHistory =
  | {
      readonly op: `ladder`
      readonly min: number
      readonly max: number
      readonly count: number
    }
  | {
      readonly op: `grid`
      readonly sizes: Array<number>
      readonly deltaFracs: Array<number>
    }

const ladderGridHistoryArb: fc.Arbitrary<LadderGridHistory> = fc.oneof(
  fc.record({
    op: fc.constant(`ladder` as const),
    min: fc.oneof(fc.integer({ min: 0, max: 200 }), fc.constantFrom(1.5, 2.5)),
    max: fc.oneof(
      fc.integer({ min: 1, max: 50000 }),
      fc.constantFrom(10.5, 100.5),
    ),
    count: fc.oneof(fc.integer({ min: 1, max: 12 }), fc.constantFrom(2.5, 3.5)),
  }),
  fc.record({
    op: fc.constant(`grid` as const),
    sizes: fc.array(
      fc.oneof(fc.integer({ min: 0, max: 5000 }), fc.constantFrom(1.5, 2.5)),
      { minLength: 0, maxLength: 5 },
    ),
    deltaFracs: fc.array(
      fc.constantFrom(-0.1, 0, 0.0001, 0.01, 0.1, 0.5, 1, 1.5, Number.NaN),
      { minLength: 0, maxLength: 5 },
    ),
  }),
)

function isValidLadder(min: number, max: number, count: number): boolean {
  return (
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    Number.isInteger(count) &&
    min >= 1 &&
    max > min &&
    count >= 2 &&
    count <= max - min + 1
  )
}

function isValidGrid(
  sizes: ReadonlyArray<number>,
  deltaFracs: ReadonlyArray<number>,
): boolean {
  return (
    sizes.length > 0 &&
    deltaFracs.length > 0 &&
    sizes.every((n) => Number.isInteger(n) && n >= 1) &&
    deltaFracs.every((f) => Number.isFinite(f) && f > 0 && f <= 1)
  )
}

// Independent reference computation using log/exp interpolation so the model
// verifies logarithmic spacing (not linear or constant stepping) as well as
// exact endpoints and strict monotonicity.
function referenceLogLadder(
  min: number,
  max: number,
  count: number,
): Array<number> {
  const lnMin = Math.log(min)
  const lnSpan = Math.log(max) - lnMin
  const out: Array<number> = [min]
  for (let i = 1; i < count - 1; i++) {
    const target = Math.round(Math.exp(lnMin + (lnSpan * i) / (count - 1)))
    out.push(Math.max(out[i - 1]! + 1, target))
  }
  out.push(max)
  return out
}

oracleProperty({
  id: `combinators.doe-ladders-and-grids`,
  owns: [`src/combinators.ts#logLadder`, `src/combinators.ts#regimeGrid`],
  law: {
    statement: `For every valid (min, max, count), logLadder emits count strictly increasing log-spaced integers from min to max; for every valid (sizes, deltaFracs), regimeGrid emits sizes.length * deltaFracs.length cells with clamped deltaCount in [1, n]; invalid inputs throw RangeError.`,
    authority: `Frozen design grammar v2 FP11/R5 (axis-matched experimental design; user-approved 2026-12-14); Kyle Mathews 2026-12-16T16:05Z approved logLadder & regimeGrid ("this is sick — yes let's do this"); skill-retrospective §4 structured DoE (log-spaced N ladders, 2D N × Δ/N grids); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Does not cover sizes above Number.MAX_SAFE_INTEGER.`,
  },
  model: (h) => {
    if (h.op === `ladder`) {
      const valid = isValidLadder(h.min, h.max, h.count)
      return {
        op: `ladder` as const,
        valid,
        expectedPoints: valid ? referenceLogLadder(h.min, h.max, h.count) : [],
      }
    }
    const valid = isValidGrid(h.sizes, h.deltaFracs)
    return {
      op: `grid` as const,
      valid,
      expectedCells: valid
        ? h.sizes.flatMap((n) =>
            h.deltaFracs.map((deltaFrac) => ({
              n,
              deltaFrac,
              deltaCount: Math.min(n, Math.max(1, Math.round(n * deltaFrac))),
            })),
          )
        : [],
    }
  },
  histories: {
    arbitrary: ladderGridHistoryArb,
    runs: 100,
    fixedSeeds: [20261216],
    states: [
      `dense-ladder-collision`,
      `two-point-ladder`,
      `wide-log-ladder`,
      `invalid-ladder-non-int`,
      `invalid-ladder-equal-bounds`,
      `valid-regime-grid`,
      `invalid-regime-grid-non-int`,
      `invalid-regime-grid-fracs`,
    ],
    constructed: [
      {
        name: `dense-ladder-collision`,
        enters: [`dense-ladder-collision`],
        build: (): LadderGridHistory => ({
          op: `ladder`,
          min: 1,
          max: 5,
          count: 5,
        }),
      },
      {
        name: `two-point-ladder`,
        enters: [`two-point-ladder`],
        build: (): LadderGridHistory => ({
          op: `ladder`,
          min: 2,
          max: 20,
          count: 2,
        }),
      },
      {
        name: `wide-log-ladder`,
        enters: [`wide-log-ladder`],
        build: (): LadderGridHistory => ({
          op: `ladder`,
          min: 10,
          max: 10000,
          count: 5,
        }),
      },
      {
        name: `invalid-ladder-non-int`,
        enters: [`invalid-ladder-non-int`],
        build: (base): LadderGridHistory =>
          base.op === `ladder` && Math.floor(base.min) % 2 === 0
            ? { op: `ladder`, min: 1.5, max: 10, count: 3 }
            : { op: `ladder`, min: 2, max: 10.5, count: 3 },
      },
      {
        name: `invalid-ladder-equal-bounds`,
        enters: [`invalid-ladder-equal-bounds`],
        build: (): LadderGridHistory => ({
          op: `ladder`,
          min: 10,
          max: 10,
          count: 2,
        }),
      },
      {
        name: `valid-regime-grid`,
        enters: [`valid-regime-grid`],
        build: (): LadderGridHistory => ({
          op: `grid`,
          sizes: [1, 10, 100, 1000],
          deltaFracs: [0.0001, 0.1, 1],
        }),
      },
      {
        name: `invalid-regime-grid-non-int`,
        enters: [`invalid-regime-grid-non-int`],
        build: (): LadderGridHistory => ({
          op: `grid`,
          sizes: [1.5, 10],
          deltaFracs: [0.5],
        }),
      },
      {
        name: `invalid-regime-grid-fracs`,
        enters: [`invalid-regime-grid-fracs`],
        build: (base): LadderGridHistory =>
          base.op === `grid` && base.sizes.length % 2 === 0
            ? { op: `grid`, sizes: [10], deltaFracs: [0] }
            : { op: `grid`, sizes: [10], deltaFracs: [Number.NaN] },
      },
    ],
  },
  reached: (h) => {
    if (h.op === `ladder`) {
      if (
        !Number.isInteger(h.min) ||
        !Number.isInteger(h.max) ||
        !Number.isInteger(h.count)
      ) {
        return [`invalid-ladder-non-int`]
      }
      if (h.min >= 1 && h.max === h.min && h.count === 2) {
        return [`invalid-ladder-equal-bounds`]
      }
      if (!isValidLadder(h.min, h.max, h.count)) return []
      return [
        ...(h.count === h.max - h.min + 1 ? [`dense-ladder-collision`] : []),
        ...(h.count === 2 ? [`two-point-ladder`] : []),
        ...(h.max / h.min >= 100 ? [`wide-log-ladder`] : []),
      ]
    }
    if (h.sizes.some((n) => !Number.isInteger(n) && n >= 1)) {
      return [`invalid-regime-grid-non-int`]
    }
    if (
      h.sizes.length > 0 &&
      h.sizes.every((n) => Number.isInteger(n) && n >= 1) &&
      h.deltaFracs.some((f) => f === 0 || Number.isNaN(f))
    ) {
      return [`invalid-regime-grid-fracs`]
    }
    return isValidGrid(h.sizes, h.deltaFracs) ? [`valid-regime-grid`] : []
  },
  driver: (h, observe) => {
    if (h.op === `ladder`) {
      try {
        const pts = logLadder(h.min, h.max, h.count)
        observe(`result`, { threwRangeError: false, pts })
      } catch (err) {
        observe(`result`, {
          threwRangeError: err instanceof RangeError,
          pts: [],
        })
      }
      return
    }
    try {
      const cells = regimeGrid(h.sizes, h.deltaFracs)
      observe(`result`, { threwRangeError: false, cells })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        cells: [],
      })
    }
  },
  check: (_h, trace, expected) => {
    if (expected.op === `ladder`) {
      const obs = readResult<{
        threwRangeError: boolean
        pts: Array<number>
      }>(trace)
      if (!expected.valid) {
        return (
          differs(
            `result`,
            `log-ladder-reject-invalid`,
            obs.threwRangeError,
            true,
          ) ?? pass
        )
      }
      return (
        differs(`result`, `log-ladder-valid`, obs, {
          threwRangeError: false,
          pts: expected.expectedPoints,
        }) ?? pass
      )
    }
    const obs = readResult<{
      threwRangeError: boolean
      cells: Array<{ n: number; deltaFrac: number; deltaCount: number }>
    }>(trace)
    if (!expected.valid) {
      return (
        differs(
          `result`,
          `regime-grid-reject-invalid`,
          obs.threwRangeError,
          true,
        ) ?? pass
      )
    }
    return (
      differs(`result`, `regime-grid-valid`, obs, {
        threwRangeError: false,
        cells: expected.expectedCells,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `linear-ladder-rejected`,
      history: { constructed: `wide-log-ladder` },
      law: `log-ladder-valid`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          pts: [10, 2508, 5005, 7503, 10000],
        }),
    },
    {
      name: `zero-delta-count-rejected`,
      history: { constructed: `valid-regime-grid` },
      law: `regime-grid-valid`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          cells: [{ n: 10, deltaFrac: 0.0001, deltaCount: 0 }],
        }),
    },
  ],
})

// ============================================================================
// Law 3: Round-trippable cliff, value-edge, and positional-edit combinators
// ============================================================================
type CombinatorCheckHistory =
  | {
      readonly kind: `with-cliffs`
      readonly attractors: Array<number>
      readonly useDefaults: boolean
      readonly cliffWeight: number
      readonly baseWeight: number
      readonly seed: number
    }
  | { readonly kind: `cliff-tables` }
  | { readonly kind: `edge-numbers`; readonly seed: number }
  | {
      readonly kind: `edge-strings`
      readonly useDefaults: boolean
      readonly loneSurrogates: boolean
      readonly maxLength: number
      readonly seed: number
    }
  | { readonly kind: `edge-keys`; readonly seed: number }
  | {
      readonly kind: `positional-edit`
      readonly size: number
      readonly seed: number
    }

const combinatorCheckArb: fc.Arbitrary<CombinatorCheckHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`with-cliffs` as const),
    attractors: fc.array(fc.integer({ min: 50, max: 5000 }), {
      minLength: 0,
      maxLength: 5,
    }),
    useDefaults: fc.boolean(),
    cliffWeight: fc.integer({ min: 0, max: 4 }),
    baseWeight: fc.integer({ min: 0, max: 4 }),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
  fc.record({ kind: fc.constant(`cliff-tables` as const) }),
  fc.record({
    kind: fc.constant(`edge-numbers` as const),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
  fc.record({
    kind: fc.constant(`edge-strings` as const),
    useDefaults: fc.boolean(),
    loneSurrogates: fc.boolean(),
    maxLength: fc.integer({ min: 1, max: 20 }),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
  fc.record({
    kind: fc.constant(`edge-keys` as const),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
  fc.record({
    kind: fc.constant(`positional-edit` as const),
    size: fc.integer({ min: 0, max: 40 }),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
)

function isValidPositionalEdit(edit: PositionalEdit, size: number): boolean {
  switch (edit.kind) {
    case `prepend`:
    case `append`:
      return true
    case `update-leaf`:
    case `remove`:
      return (
        Number.isInteger(edit.index) && edit.index >= 0 && edit.index < size
      )
    case `insert`:
      return (
        Number.isInteger(edit.index) && edit.index >= 0 && edit.index <= size
      )
    case `move`:
      return (
        size >= 2 &&
        Number.isInteger(edit.from) &&
        Number.isInteger(edit.to) &&
        edit.from >= 0 &&
        edit.from < size &&
        edit.to >= 0 &&
        edit.to < size &&
        edit.from !== edit.to
      )
  }
}

oracleProperty({
  id: `combinators.cliffs-edges-and-positional-edits`,
  owns: [
    `src/combinators.ts#CLIFF_ATTRACTORS`,
    `src/combinators.ts#withCliffs`,
    `src/combinators.ts#edgeNumbers`,
    `src/combinators.ts#edgeStrings`,
    `src/combinators.ts#edgeKeys`,
    `src/combinators.ts#positionalEdit`,
  ],
  law: {
    statement: `Every cliff, value-edge, and positional-edit combinator generates legal values covering both base and boundary domains, passes canShrinkWithoutContext for every legal value, rejects out-of-domain shrink targets, and throws RangeError on invalid arguments.`,
    authority: `Kyle Mathews, 2026-12-16T15:58Z/16:05Z: asked for a richer generic combinator set ("richer is good to reduce what the swarm needs to get right") and approved withCliffs/edge*/positionalEdit with canShrinkWithoutContext round-trip ("this is sick — yes let's do this"); cliff attractor table from skill-retrospective §4; RangeError per decision 2026-12-17T14:59Z`,
    limits: `Sampling uses 96 draws per run; lone-surrogate generation checks explicit surrogate edge tokens when loneSurrogates is true.`,
  },
  model: (h) => {
    if (h.kind === `with-cliffs`) {
      const invalid =
        h.attractors.length === 0 ||
        (!h.useDefaults && (h.cliffWeight < 1 || h.baseWeight < 1))
      return { expectError: invalid }
    }
    if (h.kind === `positional-edit`) {
      return { expectError: !Number.isInteger(h.size) || h.size < 1 }
    }
    return { expectError: false }
  },
  histories: {
    arbitrary: combinatorCheckArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [
      `cliff-tables-populated`,
      `with-cliffs-defaults`,
      `with-cliffs-custom-weights`,
      `with-cliffs-invalid`,
      `edge-numbers-checked`,
      `edge-strings-defaults`,
      `edge-strings-with-surrogates`,
      `edge-strings-custom-max`,
      `edge-keys-checked`,
      `positional-edit-singleton`,
      `positional-edit-multi`,
      `positional-edit-invalid`,
    ],
    constructed: [
      {
        name: `cliff-tables-populated`,
        enters: [`cliff-tables-populated`],
        build: (): CombinatorCheckHistory => ({ kind: `cliff-tables` }),
      },
      {
        name: `with-cliffs-defaults`,
        enters: [`with-cliffs-defaults`],
        build: (): CombinatorCheckHistory => ({
          kind: `with-cliffs`,
          attractors: [64, 1024, 2048],
          useDefaults: true,
          cliffWeight: 1,
          baseWeight: 2,
          seed: 42,
        }),
      },
      {
        name: `with-cliffs-custom-weights`,
        enters: [`with-cliffs-custom-weights`],
        build: (): CombinatorCheckHistory => ({
          kind: `with-cliffs`,
          attractors: [64, 1024, 2048],
          useDefaults: false,
          cliffWeight: 1,
          baseWeight: 1,
          seed: 43,
        }),
      },
      {
        name: `with-cliffs-invalid`,
        enters: [`with-cliffs-invalid`],
        build: (): CombinatorCheckHistory => ({
          kind: `with-cliffs`,
          attractors: [],
          useDefaults: false,
          cliffWeight: 1,
          baseWeight: 1,
          seed: 44,
        }),
      },
      {
        name: `edge-numbers-checked`,
        enters: [`edge-numbers-checked`],
        build: (): CombinatorCheckHistory => ({
          kind: `edge-numbers`,
          seed: 77,
        }),
      },
      {
        name: `edge-strings-defaults`,
        enters: [`edge-strings-defaults`],
        build: (): CombinatorCheckHistory => ({
          kind: `edge-strings`,
          useDefaults: true,
          loneSurrogates: false,
          maxLength: 16,
          seed: 87,
        }),
      },
      {
        name: `edge-strings-with-surrogates`,
        enters: [`edge-strings-with-surrogates`],
        build: (): CombinatorCheckHistory => ({
          kind: `edge-strings`,
          useDefaults: false,
          loneSurrogates: true,
          maxLength: 12,
          seed: 88,
        }),
      },
      {
        name: `edge-strings-custom-max`,
        enters: [`edge-strings-custom-max`],
        build: (): CombinatorCheckHistory => ({
          kind: `edge-strings`,
          useDefaults: false,
          loneSurrogates: false,
          maxLength: 4,
          seed: 89,
        }),
      },
      {
        name: `edge-keys-checked`,
        enters: [`edge-keys-checked`],
        build: (): CombinatorCheckHistory => ({ kind: `edge-keys`, seed: 99 }),
      },
      {
        name: `positional-edit-singleton`,
        enters: [`positional-edit-singleton`],
        build: (): CombinatorCheckHistory => ({
          kind: `positional-edit`,
          size: 1,
          seed: 101,
        }),
      },
      {
        name: `positional-edit-multi`,
        enters: [`positional-edit-multi`],
        build: (): CombinatorCheckHistory => ({
          kind: `positional-edit`,
          size: 12,
          seed: 102,
        }),
      },
      {
        name: `positional-edit-invalid`,
        enters: [`positional-edit-invalid`],
        build: (): CombinatorCheckHistory => ({
          kind: `positional-edit`,
          size: 0,
          seed: 103,
        }),
      },
    ],
  },
  reached: (h) => {
    switch (h.kind) {
      case `cliff-tables`:
        return [`cliff-tables-populated`]
      case `with-cliffs`:
        if (
          h.attractors.length === 0 ||
          (!h.useDefaults && (h.cliffWeight < 1 || h.baseWeight < 1))
        ) {
          return [`with-cliffs-invalid`]
        }
        return h.useDefaults
          ? [`with-cliffs-defaults`]
          : [`with-cliffs-custom-weights`]
      case `edge-numbers`:
        return [`edge-numbers-checked`]
      case `edge-strings`:
        if (h.useDefaults) return [`edge-strings-defaults`]
        return h.loneSurrogates
          ? [`edge-strings-with-surrogates`]
          : [`edge-strings-custom-max`]
      case `edge-keys`:
        return [`edge-keys-checked`]
      case `positional-edit`:
        if (h.size < 1) return [`positional-edit-invalid`]
        return h.size === 1
          ? [`positional-edit-singleton`]
          : [`positional-edit-multi`]
    }
  },
  driver: (h, observe) => {
    try {
      if (h.kind === `cliff-tables`) {
        const ok =
          CLIFF_ATTRACTORS.fastPropertyKeys.includes(64) &&
          CLIFF_ATTRACTORS.fastPropertyKeys.includes(1024) &&
          CLIFF_ATTRACTORS.recursionDepths.some((d) => d >= 2500) &&
          CLIFF_ATTRACTORS.spreadArgLengths.some((n) => n >= 66000) &&
          CLIFF_ATTRACTORS.sparseGaps.some((g) => g >= 1025) &&
          CLIFF_ATTRACTORS.largeCollectionSizes.some((n) => n >= 8000) &&
          CLIFF_ATTRACTORS.chunkBytes.length >= 3
        observe(`result`, { threwRangeError: false, ok })
        return
      }
      if (h.kind === `with-cliffs`) {
        const base = fc.integer({ min: 1, max: 20 })
        const arb = h.useDefaults
          ? withCliffs(base, h.attractors)
          : withCliffs(base, h.attractors, {
              cliffWeight: h.cliffWeight,
              baseWeight: h.baseWeight,
            })
        const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
        const allRoundTrip =
          samples.every((v) => arb.canShrinkWithoutContext(v)) &&
          h.attractors.every((a) => arb.canShrinkWithoutContext(a))
        const hitBase = samples.some((v) => v >= 1 && v <= 20)
        const hitAttractor = samples.some((v) => h.attractors.includes(v))
        observe(`result`, {
          threwRangeError: false,
          ok: allRoundTrip && hitBase && hitAttractor,
        })
        return
      }
      if (h.kind === `edge-numbers`) {
        const arb = edgeNumbers()
        const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
        const requiredEdges = [
          0,
          -0,
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          Number.MAX_SAFE_INTEGER,
          Number.MIN_SAFE_INTEGER,
        ]
        const ok =
          samples.every(
            (v) => typeof v === `number` && arb.canShrinkWithoutContext(v),
          ) && requiredEdges.every((e) => arb.canShrinkWithoutContext(e))
        observe(`result`, { threwRangeError: false, ok })
        return
      }
      if (h.kind === `edge-strings`) {
        const arb = h.useDefaults
          ? edgeStrings()
          : edgeStrings({
              loneSurrogates: h.loneSurrogates,
              maxLength: h.maxLength,
            })
        const effectiveMax = h.useDefaults ? 16 : h.maxLength
        const effectiveSurrogates = h.useDefaults ? false : h.loneSurrogates
        const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
        const requiredEdges = [
          ``,
          `__proto__`,
          `constructor`,
          `2026-12-16`,
          `true`,
          `<>&"'`,
          `a\\b\nc\0d`,
        ]
        const hitMetachars = samples.some(
          (v) => v === `<>&"'` || v === `a\\b\nc\0d`,
        )
        const acceptsControlChar = arb.canShrinkWithoutContext(`\x00`)
        const rejectsTooLong = !arb.canShrinkWithoutContext(
          `z`.repeat(effectiveMax + 1),
        )
        const acceptsMaxLen = arb.canShrinkWithoutContext(
          `z`.repeat(effectiveMax),
        )
        const surrogateAccepted = arb.canShrinkWithoutContext(`\ud800`)
        const ok =
          hitMetachars &&
          samples.every(
            (v) => typeof v === `string` && arb.canShrinkWithoutContext(v),
          ) &&
          requiredEdges.every((e) => arb.canShrinkWithoutContext(e)) &&
          acceptsControlChar &&
          acceptsMaxLen &&
          rejectsTooLong &&
          surrogateAccepted === effectiveSurrogates
        observe(`result`, { threwRangeError: false, ok })
        return
      }
      if (h.kind === `edge-keys`) {
        const arb = edgeKeys()
        const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
        const requiredEdges: Array<string | number> = [
          `__proto__`,
          `constructor`,
          `1`,
          1,
          `__number__1`,
          0,
          -0,
          `\x00`,
          -100,
          100,
          `k`.repeat(16),
        ]
        const rejectsOutOfBounds =
          !arb.canShrinkWithoutContext(`k`.repeat(17)) &&
          !arb.canShrinkWithoutContext(-101) &&
          !arb.canShrinkWithoutContext(101)
        const ok =
          samples.every(
            (v) =>
              (typeof v === `string` || typeof v === `number`) &&
              arb.canShrinkWithoutContext(v),
          ) &&
          requiredEdges.every((e) => arb.canShrinkWithoutContext(e)) &&
          rejectsOutOfBounds
        observe(`result`, { threwRangeError: false, ok })
        return
      }
      const arb = positionalEdit(h.size)
      const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
      const allValid = samples.every(
        (e) =>
          isValidPositionalEdit(e, h.size) && arb.canShrinkWithoutContext(e),
      )
      const acceptsLeaf = arb.canShrinkWithoutContext({
        kind: `update-leaf`,
        index: 0,
      })
      const rejectsNonObjects =
        !arb.canShrinkWithoutContext(null) && !arb.canShrinkWithoutContext(42)
      const moveCheck =
        h.size >= 2
          ? arb.canShrinkWithoutContext({
              kind: `move`,
              from: 0,
              to: h.size - 1,
            }) &&
            arb.canShrinkWithoutContext({
              kind: `move`,
              from: h.size - 1,
              to: 0,
            }) &&
            !arb.canShrinkWithoutContext({ kind: `move`, from: 0, to: 0 }) &&
            !arb.canShrinkWithoutContext({ kind: `move`, from: -1, to: 1 }) &&
            !arb.canShrinkWithoutContext({
              kind: `move`,
              from: 1,
              to: h.size,
            }) &&
            !arb.canShrinkWithoutContext({ kind: `move`, from: 0, to: -1 }) &&
            !arb.canShrinkWithoutContext({ kind: `move`, from: 0, to: 1.5 })
          : !arb.canShrinkWithoutContext({ kind: `move`, from: 0, to: 0 })
      observe(`result`, {
        threwRangeError: false,
        ok: allValid && acceptsLeaf && rejectsNonObjects && moveCheck,
      })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        ok: false,
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult<{
      threwRangeError: boolean
      ok: boolean
    }>(trace)
    if (expected.expectError) {
      return (
        differs(
          `result`,
          `combinator-reject-invalid`,
          obs.threwRangeError,
          true,
        ) ?? pass
      )
    }
    return (
      differs(`result`, `combinator-round-trip-and-domain`, obs, {
        threwRangeError: false,
        ok: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `non-round-trippable-combinator-rejected`,
      history: { constructed: `positional-edit-multi` },
      law: `combinator-round-trip-and-domain`,
      corrupt: () => replaceResult({ threwRangeError: false, ok: false }),
    },
  ],
})

// ============================================================================
// Law 4: Metamorphic twin plans and materialization
// ============================================================================
type TwinHistory = {
  readonly seed: number
  readonly useDefaults: boolean
  readonly minLength: number
  readonly maxLength: number
}

const twinHistoryArb: fc.Arbitrary<TwinHistory> = fc.record({
  seed: fc.integer({ min: 1, max: 10000 }),
  useDefaults: fc.boolean(),
  minLength: fc.oneof(fc.integer({ min: 0, max: 4 }), fc.constant(2.5)),
  maxLength: fc.oneof(fc.integer({ min: 1, max: 8 }), fc.constant(4.5)),
})

function sameMultiset(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort((x, y) => x - y)
  const sb = [...b].sort((x, y) => x - y)
  return sa.every((v, i) => v === sb[i])
}

function checkMaterialized(plan: MetamorphicTwinPlan<number>): boolean {
  const mat = materializeTwin(plan)
  if (mat.kind !== plan.kind) return false
  if (
    mat.left.length !== plan.items.length ||
    !mat.left.every((v, i) => v === plan.items[i])
  ) {
    return false
  }
  switch (plan.kind) {
    case `order-permutation`: {
      if (!Number.isInteger(plan.shift) || plan.shift < 1) return false
      const right = mat.right as ReadonlyArray<number>
      const len = plan.items.length
      const expectedStep = 1 + ((plan.shift - 1) % (len - 1))
      const expectedRight = [
        ...plan.items.slice(expectedStep),
        ...plan.items.slice(0, expectedStep),
      ]
      return (
        sameMultiset(mat.left, right) &&
        right.every((v, i) => v === expectedRight[i])
      )
    }
    case `scale-up`: {
      const right = mat.right as ReadonlyArray<number>
      return (
        right.length === plan.items.length * plan.factor &&
        right.every((v, i) => v === plan.items[i % plan.items.length])
      )
    }
    case `batch-vs-separate`: {
      const right = mat.right as ReadonlyArray<ReadonlyArray<number>>
      return (
        right.length === plan.items.length &&
        right.every((chunk) => chunk.length === 1) &&
        right.flat().every((v, i) => v === mat.left[i])
      )
    }
    case `round-trip-cancel`: {
      const right = mat.right as ReadonlyArray<number>
      return (
        right.length === plan.items.length &&
        right.every((v, i) => v === plan.items[i])
      )
    }
    case `irrelevant-padding`: {
      const right = mat.right as ReadonlyArray<number>
      return (
        right.length === plan.items.length + plan.padding.length &&
        plan.items.every((v, i) => right[i] === v) &&
        plan.padding.every((v, i) => right[plan.items.length + i] === v)
      )
    }
  }
}

oracleProperty({
  id: `combinators.metamorphic-twins`,
  owns: [
    `src/combinators.ts#metamorphicTwinPlan`,
    `src/combinators.ts#materializeTwin`,
  ],
  law: {
    statement: `For every valid length range (2 <= minLength <= maxLength), metamorphicTwinPlan produces round-trippable plans across all five metamorphic families enforcing every sub-constraint, and materializeTwin satisfies each family's exact relational invariant; invalid bounds throw RangeError.`,
    authority: `Kyle Mathews, 2026-12-16T15:58Z ("I don't see anything in the swarm about looking for metamorphic relationships to test? That's very important.") and 16:05Z approval of metamorphicTwin with its five families (order-permutation, scale-up, batch-vs-separate, round-trip-cancel, irrelevant-padding); method: performance metamorphic testing, Segura et al., ICSE NIER 2017 / IST 2018 (cited in the user's brief); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Tests numeric item payloads; generic over arbitrary T.`,
  },
  model: (h) => ({
    valid:
      h.useDefaults ||
      (Number.isInteger(h.minLength) &&
        Number.isInteger(h.maxLength) &&
        h.minLength >= 2 &&
        h.maxLength >= h.minLength),
  }),
  histories: {
    arbitrary: twinHistoryArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [
      `valid-twins-custom`,
      `valid-twins-defaults`,
      `invalid-twin-bounds`,
    ],
    constructed: [
      {
        name: `valid-twins-custom`,
        enters: [`valid-twins-custom`],
        build: (): TwinHistory => ({
          seed: 55,
          useDefaults: false,
          minLength: 3,
          maxLength: 6,
        }),
      },
      {
        name: `valid-twins-defaults`,
        enters: [`valid-twins-defaults`],
        build: (): TwinHistory => ({
          seed: 56,
          useDefaults: true,
          minLength: 2,
          maxLength: 8,
        }),
      },
      {
        name: `invalid-twin-bounds`,
        enters: [`invalid-twin-bounds`],
        build: (base): TwinHistory =>
          base.seed % 2 === 0
            ? { seed: 55, useDefaults: false, minLength: 1, maxLength: 4 }
            : { seed: 55, useDefaults: false, minLength: 2.5, maxLength: 5 },
      },
    ],
  },
  reached: (h) => {
    if (h.useDefaults) return [`valid-twins-defaults`]
    return Number.isInteger(h.minLength) &&
      Number.isInteger(h.maxLength) &&
      h.minLength >= 2 &&
      h.maxLength >= h.minLength
      ? [`valid-twins-custom`]
      : [`invalid-twin-bounds`]
  },
  driver: (h, observe) => {
    try {
      const itemArb = fc.integer({ min: -50, max: 50 })
      const arb = h.useDefaults
        ? metamorphicTwinPlan(itemArb)
        : metamorphicTwinPlan(itemArb, {
            minLength: h.minLength,
            maxLength: h.maxLength,
          })
      const minLen = h.useDefaults ? 2 : h.minLength
      const maxLen = h.useDefaults ? 12 : h.maxLength
      const samples = fc.sample(arb, { seed: h.seed, numRuns: 96 })
      const allRoundTrip = samples.every((p) => arb.canShrinkWithoutContext(p))
      const allValid = samples.every((p) => checkMaterialized(p))
      const rejectsRange = (fn: () => unknown) => {
        try {
          fn()
          return false
        } catch (err) {
          return err instanceof RangeError
        }
      }
      const singletonPermThrew =
        rejectsRange(() =>
          materializeTwin({
            kind: `order-permutation`,
            items: [7],
            shift: 1,
          }),
        ) &&
        rejectsRange(() =>
          materializeTwin({
            kind: `order-permutation`,
            items: [1, 2, 3],
            shift: 0,
          }),
        ) &&
        rejectsRange(() =>
          materializeTwin({
            kind: `order-permutation`,
            items: [1, 2, 3],
            shift: -1,
          }),
        ) &&
        rejectsRange(() =>
          materializeTwin({
            kind: `scale-up`,
            items: [1, 2],
            factor: 1,
          }),
        ) &&
        rejectsRange(() =>
          materializeTwin({
            kind: `scale-up`,
            items: [1, 2],
            factor: 0,
          }),
        )
      const validItems = Array.from({ length: minLen }, (_, i) => i)
      const boundsEnforced =
        !arb.canShrinkWithoutContext({
          kind: `batch-vs-separate`,
          items: Array.from({ length: minLen - 1 }, (_, i) => i),
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `batch-vs-separate`,
          items: Array.from({ length: maxLen + 1 }, (_, i) => i),
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `order-permutation`,
          items: validItems,
          shift: 0,
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `order-permutation`,
          items: validItems,
          shift: maxLen + 1,
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `round-trip-cancel`,
          items: validItems,
          added: [],
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `round-trip-cancel`,
          items: validItems,
          added: [1, 2, 3, 4, 5],
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `irrelevant-padding`,
          items: validItems,
          padding: [],
        }) &&
        !arb.canShrinkWithoutContext({
          kind: `irrelevant-padding`,
          items: validItems,
          padding: [1, 2, 3, 4, 5, 6, 7],
        })
      const kindsSeen = new Set(samples.map((p) => p.kind)).size
      observe(`result`, {
        threwRangeError: false,
        allRoundTrip,
        allValid: allValid && singletonPermThrew && boundsEnforced,
        sawAllFiveKinds: kindsSeen === 5,
      })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        allRoundTrip: false,
        allValid: false,
        sawAllFiveKinds: false,
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult<{
      threwRangeError: boolean
      allRoundTrip: boolean
      allValid: boolean
      sawAllFiveKinds: boolean
    }>(trace)
    if (!expected.valid) {
      return (
        differs(
          `result`,
          `metamorphic-twin-reject-invalid`,
          obs.threwRangeError,
          true,
        ) ?? pass
      )
    }
    return (
      differs(`result`, `metamorphic-twin-invariants`, obs, {
        threwRangeError: false,
        allRoundTrip: true,
        allValid: true,
        sawAllFiveKinds: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `broken-multiset-twin-rejected`,
      history: { constructed: `valid-twins-custom` },
      law: `metamorphic-twin-invariants`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          allRoundTrip: true,
          allValid: false,
          sawAllFiveKinds: true,
        }),
    },
  ],
})

// ============================================================================
// Law 5: Stateful fixture pool isolation
// ============================================================================
type PoolAction = `prepare` | `next`
type PoolHistory = {
  readonly count: number
  readonly actions: Array<PoolAction>
}

const poolHistoryArb: fc.Arbitrary<PoolHistory> = fc.record({
  count: fc.integer({ min: 0, max: 6 }),
  actions: fc.array(fc.constantFrom(`prepare` as const, `next` as const), {
    minLength: 1,
    maxLength: 18,
  }),
})

oracleProperty({
  id: `combinators.fixture-pool`,
  owns: [`src/combinators.ts#makeFixturePool`],
  law: {
    statement: `For every integer count >= 1, makeFixturePool exposes size === count, invokes factory count times on creation and on each exhausted prepareBlock(), zero times during next(), yields distinct fresh instances per block, and throws RangeError on count < 1 or next() past exhaustion.`,
    authority: `skill-retrospective Gap 5 fix ("Include a 10-line makeFixturePool(size, factory) + prepareBlock snippet … for destructive/freezing ops"), retrospective shared by Kyle Mathews 2026-12-16T04:58Z; makeFixturePool approved 2026-12-16T16:05Z ("this is sick — yes let's do this"); oracles-performance SKILL.md Phase 1 hygiene (fixtures prepared outside timed blocks); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Does not test factories that throw.`,
  },
  model: (h) => {
    if (!Number.isInteger(h.count) || h.count < 1) {
      return {
        initError: true,
        size: 0,
        steps: [] as Array<{
          factoryCalls: number
          threw: boolean
          id: number | null
        }>,
      }
    }
    let nextId = 0
    let cursor = 0
    let blockIds = Array.from({ length: h.count }, () => nextId++)
    const steps: Array<{
      factoryCalls: number
      threw: boolean
      id: number | null
    }> = []
    for (const act of h.actions) {
      if (act === `prepare`) {
        if (cursor >= h.count) {
          blockIds = Array.from({ length: h.count }, () => nextId++)
          cursor = 0
          steps.push({ factoryCalls: h.count, threw: false, id: null })
        } else {
          steps.push({ factoryCalls: 0, threw: false, id: null })
        }
      } else {
        if (cursor >= h.count) {
          steps.push({ factoryCalls: 0, threw: true, id: null })
        } else {
          steps.push({
            factoryCalls: 0,
            threw: false,
            id: blockIds[cursor++]!,
          })
        }
      }
    }
    return {
      initError: false,
      size: h.count,
      initFactoryCalls: h.count,
      steps,
    }
  },
  histories: {
    arbitrary: poolHistoryArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [
      `refill-after-exhaustion`,
      `noop-prepare-mid-block`,
      `overflow-throws`,
      `invalid-pool-count`,
    ],
    constructed: [
      {
        name: `refill-after-exhaustion`,
        enters: [`refill-after-exhaustion`],
        build: (): PoolHistory => ({
          count: 2,
          actions: [`next`, `next`, `prepare`, `next`],
        }),
      },
      {
        name: `noop-prepare-mid-block`,
        enters: [`noop-prepare-mid-block`],
        build: (): PoolHistory => ({
          count: 3,
          actions: [`next`, `prepare`, `next`],
        }),
      },
      {
        name: `overflow-throws`,
        enters: [`overflow-throws`],
        build: (): PoolHistory => ({
          count: 1,
          actions: [`next`, `next`],
        }),
      },
      {
        name: `invalid-pool-count`,
        enters: [`invalid-pool-count`],
        build: (): PoolHistory => ({ count: 0, actions: [`prepare`] }),
      },
    ],
  },
  reached: (h) => {
    if (h.count < 1) return [`invalid-pool-count`]
    const states: Array<string> = []
    let cursor = 0
    for (const act of h.actions) {
      if (act === `prepare`) {
        if (cursor >= h.count) {
          states.push(`refill-after-exhaustion`)
          cursor = 0
        } else {
          states.push(`noop-prepare-mid-block`)
        }
      } else if (cursor >= h.count) {
        states.push(`overflow-throws`)
      } else {
        cursor++
      }
    }
    return states
  },
  driver: (h, observe) => {
    let totalCalls = 0
    let nextId = 0
    try {
      const pool = makeFixturePool(h.count, () => {
        totalCalls++
        return { id: nextId++ }
      })
      const initFactoryCalls = totalCalls
      const steps: Array<{
        factoryCalls: number
        threw: boolean
        id: number | null
      }> = []
      for (const act of h.actions) {
        const before = totalCalls
        if (act === `prepare`) {
          pool.prepareBlock()
          steps.push({
            factoryCalls: totalCalls - before,
            threw: false,
            id: null,
          })
        } else {
          try {
            const item = pool.next()
            steps.push({
              factoryCalls: totalCalls - before,
              threw: false,
              id: item.id,
            })
          } catch (err) {
            steps.push({
              factoryCalls: totalCalls - before,
              threw: err instanceof RangeError,
              id: null,
            })
          }
        }
      }
      observe(`result`, {
        initError: false,
        size: pool.size,
        initFactoryCalls,
        steps,
      })
    } catch (err) {
      observe(`result`, {
        initError: err instanceof RangeError,
        size: 0,
        steps: [],
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `fixture-pool-lifecycle`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `lazy-factory-inside-next-rejected`,
      history: { constructed: `refill-after-exhaustion` },
      law: `fixture-pool-lifecycle`,
      corrupt: () =>
        replaceResult({
          initError: false,
          size: 2,
          initFactoryCalls: 2,
          steps: [
            { factoryCalls: 1, threw: false, id: 0 },
            { factoryCalls: 0, threw: false, id: 1 },
            { factoryCalls: 2, threw: false, id: null },
            { factoryCalls: 0, threw: false, id: 2 },
          ],
        }),
    },
  ],
})

// ============================================================================
// Law 6: Generic latent-space axes (widthDepthGrid, teardownOrders, edgeRecordPairs)
// ============================================================================
type LatentAxesHistory =
  | {
      readonly kind: `width-depth`
      readonly widths: Array<number>
      readonly depths: Array<number>
    }
  | { readonly kind: `teardown`; readonly count: number }
  | { readonly kind: `edge-records`; readonly seed: number }

const latentAxesArb: fc.Arbitrary<LatentAxesHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`width-depth` as const),
    widths: fc.array(fc.integer({ min: 0, max: 16 }), {
      minLength: 0,
      maxLength: 3,
    }),
    depths: fc.array(fc.integer({ min: 0, max: 16 }), {
      minLength: 0,
      maxLength: 3,
    }),
  }),
  fc.record({
    kind: fc.constant(`teardown` as const),
    count: fc.integer({ min: -1, max: 8 }),
  }),
  fc.record({
    kind: fc.constant(`edge-records` as const),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
)

function shallowEqualRef(
  a: Readonly<Record<string, unknown>>,
  b: Readonly<Record<string, unknown>>,
): boolean {
  if (Object.is(a, b)) return true
  const ak = Object.keys(a)
  const bk = Object.keys(b)
  if (ak.length !== bk.length) return false
  return ak.every(
    (k) => Object.prototype.hasOwnProperty.call(b, k) && Object.is(a[k], b[k]),
  )
}

oracleProperty({
  id: `combinators.latent-space-axes`,
  owns: [
    `src/combinators.ts#widthDepthGrid`,
    `src/combinators.ts#teardownOrders`,
    `src/combinators.ts#edgeRecordPairs`,
  ],
  law: {
    statement: `widthDepthGrid returns the sorted Cartesian product of positive integer widths and depths (throwing RangeError on empty or non-positive inputs); teardownOrders(count) returns 4 distinct bijections over 0..count-1 (fifo, lifo, mid-out, interleaved) and throws RangeError for count < 1; edgeRecordPairs() preserves canShrinkWithoutContext and covers all 6 JS record-equivalence classes with exact expectedEqual matching Object.is + hasOwnProperty.`,
    authority: `Kyle Mathews, 2026-12-16T23:26Z ("the goal … is to just flesh out the latent space of the API to drive through the fast-check driven benchmarks") and 23:30Z approval of the proposed generic (N × D), teardown-order and edge-record axes ("yes exactly — the oracle should generate random latent spaces and demonstrate that the script fully maps them"); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Sampling coverage uses 96 draws per run.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: latentAxesArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [
      `valid-width-depth`,
      `invalid-width-depth`,
      `valid-teardown`,
      `invalid-teardown`,
      `edge-records`,
    ],
    constructed: [
      {
        name: `valid-width-depth`,
        enters: [`valid-width-depth`],
        build: (): LatentAxesHistory => ({
          kind: `width-depth`,
          widths: [10, 2],
          depths: [8, 1],
        }),
      },
      {
        name: `invalid-width-depth`,
        enters: [`invalid-width-depth`],
        build: (): LatentAxesHistory => ({
          kind: `width-depth`,
          widths: [0],
          depths: [4],
        }),
      },
      {
        name: `valid-teardown`,
        enters: [`valid-teardown`],
        build: (base): LatentAxesHistory => ({
          kind: `teardown`,
          count: base.kind === `teardown` && base.count === 1 ? 1 : 5,
        }),
      },
      {
        name: `invalid-teardown`,
        enters: [`invalid-teardown`],
        build: (): LatentAxesHistory => ({ kind: `teardown`, count: 0 }),
      },
      {
        name: `edge-records`,
        enters: [`edge-records`],
        build: (): LatentAxesHistory => ({ kind: `edge-records`, seed: 7 }),
      },
    ],
  },
  reached: (h) => {
    if (h.kind === `edge-records`) return [`edge-records`]
    if (h.kind === `teardown`) {
      return Number.isInteger(h.count) && h.count >= 1
        ? [`valid-teardown`]
        : [`invalid-teardown`]
    }
    const valid =
      h.widths.length > 0 &&
      h.depths.length > 0 &&
      h.widths.every((w) => Number.isInteger(w) && w >= 1) &&
      h.depths.every((d) => Number.isInteger(d) && d >= 1)
    return valid ? [`valid-width-depth`] : [`invalid-width-depth`]
  },
  driver: (h, observe) => {
    if (h.kind === `width-depth`) {
      const valid =
        h.widths.length > 0 &&
        h.depths.length > 0 &&
        h.widths.every((w) => Number.isInteger(w) && w >= 1) &&
        h.depths.every((d) => Number.isInteger(d) && d >= 1)
      try {
        const pts = widthDepthGrid(h.widths, h.depths)
        const expected = [...new Set(h.widths)]
          .sort((a, b) => a - b)
          .flatMap((width) =>
            [...new Set(h.depths)]
              .sort((a, b) => a - b)
              .map((depth) => ({ width, depth })),
          )
        observe(`result`, {
          ok: valid && JSON.stringify(pts) === JSON.stringify(expected),
        })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    if (h.kind === `teardown`) {
      const valid = Number.isInteger(h.count) && h.count >= 1
      try {
        const schedules = teardownOrders(h.count)
        const kinds = schedules.map((s) => s.kind).join(`,`)
        const allBijections = schedules.every((s) => {
          if (s.order.length !== h.count) return false
          const seen = new Set(s.order)
          return (
            seen.size === h.count &&
            s.order.every((i) => Number.isInteger(i) && i >= 0 && i < h.count)
          )
        })
        const fifoOk = schedules[0]!.order.every((v, i) => v === i)
        const lifoOk = schedules[1]!.order.every(
          (v, i) => v === h.count - 1 - i,
        )
        const expectedMidOut: Array<number> = []
        let l = Math.floor((h.count - 1) / 2)
        let r = l + 1
        while (l >= 0 || r < h.count) {
          if (l >= 0) expectedMidOut.push(l--)
          if (r < h.count) expectedMidOut.push(r++)
        }
        const expectedInter: Array<number> = []
        for (let i = 0; i < h.count; i += 2) expectedInter.push(i)
        for (let i = 1; i < h.count; i += 2) expectedInter.push(i)
        const midOk = schedules[2]!.order.join(`,`) === expectedMidOut.join(`,`)
        const interOk =
          schedules[3]!.order.join(`,`) === expectedInter.join(`,`)
        const oneOk = teardownOrders(1)[0]!.order.join(`,`) === `0`
        observe(`result`, {
          ok:
            valid &&
            oneOk &&
            kinds === `fifo,lifo,mid-out,interleaved` &&
            allBijections &&
            fifoOk &&
            lifoOk &&
            midOk &&
            interOk,
        })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    try {
      const arb = edgeRecordPairs()
      const samples = fc.sample(arb, { numRuns: 96, seed: h.seed })
      const kinds = new Set(samples.map((s) => s.kind))
      const allShrink = samples.every((s) => arb.canShrinkWithoutContext(s))
      const allMatch = samples.every(
        (s) => shallowEqualRef(s.prev, s.next) === s.expectedEqual,
      )
      const wideOk = samples
        .filter((s) => s.kind === `wide-cliff`)
        .every(
          (s) =>
            Object.keys(s.prev).length === 65 &&
            Object.keys(s.next).length === 65 &&
            s.prev[`k0`] === 0 &&
            s.prev[`k64`] === 64,
        )
      const swapOk = samples
        .filter((s) => s.kind === `key-swap-undefined`)
        .every(
          (s) =>
            Object.prototype.hasOwnProperty.call(s.prev, `a`) &&
            Object.prototype.hasOwnProperty.call(s.next, `b`) &&
            s.prev[`a`] === undefined &&
            s.next[`b`] === undefined,
        )
      const nanOk = samples
        .filter((s) => s.kind === `nan-same`)
        .every((s) => Number.isNaN(s.prev[`x`]) && Number.isNaN(s.next[`x`]))
      const negZeroOk = samples
        .filter((s) => s.kind === `signed-zero`)
        .every((s) => Object.is(s.prev[`x`], 0) && Object.is(s.next[`x`], -0))
      const identicalOk = samples
        .filter((s) => s.kind === `identical-ref`)
        .every((s) => s.prev === s.next && s.prev[`a`] === 1)
      const extraOk = samples
        .filter((s) => s.kind === `extra-key`)
        .every(
          (s) =>
            s.prev[`a`] === 1 &&
            s.next[`a`] === 1 &&
            Object.prototype.hasOwnProperty.call(s.next, `b`),
        )
      const allKindsOk =
        [...kinds].sort().join(`,`) ===
        `extra-key,identical-ref,key-swap-undefined,nan-same,signed-zero,wide-cliff`
      observe(`result`, {
        ok:
          allKindsOk &&
          allShrink &&
          allMatch &&
          wideOk &&
          swapOk &&
          nanOk &&
          negZeroOk &&
          identicalOk &&
          extraOk,
      })
    } catch {
      observe(`result`, { ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `latent-space-axes`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `broken-latent-axis`,
      history: { constructed: `edge-records` },
      law: `latent-space-axes`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})

// ============================================================================
// Law 7: Pairwise covering array, Gregg workload axes & CERT restriction pairs
// ============================================================================
type ExhaustiveAxesHistory =
  | {
      readonly kind: `covering-array`
      readonly factorCount: number
      readonly emptyDomain: boolean
    }
  | {
      readonly kind: `zipf`
      readonly universe: number
      readonly count: number
      readonly skew: number
    }
  | { readonly kind: `working-set`; readonly capacity: number }
  | {
      readonly kind: `bursty`
      readonly count: number
      readonly burstSize: number
    }
  | {
      readonly kind: `restriction`
      readonly minBase: number
      readonly maxBase: number
      readonly seed: number
    }

const exhaustiveAxesArb: fc.Arbitrary<ExhaustiveAxesHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`covering-array` as const),
    factorCount: fc.integer({ min: 0, max: 6 }),
    emptyDomain: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant(`zipf` as const),
    universe: fc.integer({ min: 0, max: 20 }),
    count: fc.integer({ min: 0, max: 40 }),
    skew: fc.constantFrom(-1, 0, 1.2, 2.0),
  }),
  fc.record({
    kind: fc.constant(`working-set` as const),
    capacity: fc.integer({ min: 0, max: 200 }),
  }),
  fc.record({
    kind: fc.constant(`bursty` as const),
    count: fc.integer({ min: 0, max: 16 }),
    burstSize: fc.integer({ min: 0, max: 6 }),
  }),
  fc.record({
    kind: fc.constant(`restriction` as const),
    minBase: fc.integer({ min: -1, max: 3 }),
    maxBase: fc.integer({ min: 0, max: 5 }),
    seed: fc.integer({ min: 1, max: 10000 }),
  }),
)

oracleProperty({
  id: `combinators.exhaustive-workload-axes`,
  owns: [
    `src/combinators.ts#coveringArray2`,
    `src/combinators.ts#zipfIndices`,
    `src/combinators.ts#workingSetSizes`,
    `src/combinators.ts#burstySchedule`,
    `src/combinators.ts#restrictionPairs`,
  ],
  law: {
    statement: `coveringArray2 covers 100% of all pairwise factor-value pairs across k>=1 factors (throwing on empty factors/domains) in sub-exponential rows; zipfIndices yields count valid indices in [0,universe) with index 0 most frequent for skew>0; workingSetSizes(c) for an integer capacity c >= 2 is the sorted distinct sizes floor(c/2), c-1, c, c+1, 2c and 4c (so at least one strictly below capacity), and throws RangeError for c < 2, where no non-empty working set is below capacity; burstySchedule returns count non-negative gaps with 0 inside bursts and >0 between bursts; restrictionPairs preserves canShrinkWithoutContext and guarantees restricted strictly extends base by >=1 predicate.`,
    authority: `Kyle Mathews, 2026-12-17T00:35Z ("better to put compute time into running really exhaustive benchmarks on a full set of input combinations (using heuristics to make this tractable)"); frozen design grammar v2 FP11 (2-way Pairwise CIT); methods: pairwise combinatorial interaction testing (Kuhn, Wallace et al., NIST), workload characterization (Gregg, Systems Performance), cardinality restriction monotonicity (Ba & Rigger, CERT, ICSE 2024), all cited in the user's lineage and brief`,
    limits: `Tests finite integer domains and deterministic inverse-CDF Zipf draws.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: exhaustiveAxesArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [
      `valid-covering-array`,
      `invalid-covering-array`,
      `valid-zipf`,
      `invalid-zipf`,
      `valid-working-set`,
      `invalid-working-set`,
      `smallest-capacity`,
      `rejected-capacity-one`,
      `valid-bursty`,
      `invalid-bursty`,
      `valid-restriction`,
      `invalid-restriction`,
    ],
    constructed: [
      {
        name: `valid-covering-array`,
        enters: [`valid-covering-array`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `covering-array`,
          factorCount: 5,
          emptyDomain: false,
        }),
      },
      {
        name: `invalid-covering-array`,
        enters: [`invalid-covering-array`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `covering-array`,
          factorCount: 2,
          emptyDomain: true,
        }),
      },
      {
        name: `valid-zipf`,
        enters: [`valid-zipf`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `zipf`,
          universe: 10,
          count: 30,
          skew: 1.2,
        }),
      },
      {
        name: `invalid-zipf`,
        enters: [`invalid-zipf`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `zipf`,
          universe: 0,
          count: 10,
          skew: 1.2,
        }),
      },
      {
        name: `valid-working-set`,
        enters: [`valid-working-set`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `working-set`,
          capacity: 100,
        }),
      },
      {
        name: `capacity-boundary`,
        enters: [`smallest-capacity`, `valid-working-set`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `working-set`,
          capacity: 2,
        }),
      },
      {
        name: `capacity-one`,
        enters: [`rejected-capacity-one`, `invalid-working-set`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `working-set`,
          capacity: 1,
        }),
      },
      {
        name: `invalid-working-set`,
        enters: [`invalid-working-set`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `working-set`,
          capacity: 0,
        }),
      },
      {
        name: `valid-bursty`,
        enters: [`valid-bursty`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `bursty`,
          count: 10,
          burstSize: 3,
        }),
      },
      {
        name: `invalid-bursty`,
        enters: [`invalid-bursty`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `bursty`,
          count: 0,
          burstSize: 2,
        }),
      },
      {
        name: `valid-restriction`,
        enters: [`valid-restriction`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `restriction`,
          minBase: 1,
          maxBase: 3,
          seed: 7,
        }),
      },
      {
        name: `invalid-restriction`,
        enters: [`invalid-restriction`],
        build: (): ExhaustiveAxesHistory => ({
          kind: `restriction`,
          minBase: 3,
          maxBase: 1,
          seed: 7,
        }),
      },
    ],
  },
  reached: (h) => {
    if (h.kind === `covering-array`) {
      return h.factorCount >= 1 && !h.emptyDomain
        ? [`valid-covering-array`]
        : [`invalid-covering-array`]
    }
    if (h.kind === `zipf`) {
      return h.universe >= 1 && h.count >= 1 && h.skew >= 0
        ? [`valid-zipf`]
        : [`invalid-zipf`]
    }
    if (h.kind === `working-set`) {
      return [
        h.capacity >= 2 ? `valid-working-set` : `invalid-working-set`,
        ...(h.capacity === 2 ? [`smallest-capacity`] : []),
        ...(h.capacity === 1 ? [`rejected-capacity-one`] : []),
      ]
    }
    if (h.kind === `bursty`) {
      return h.count >= 1 && h.burstSize >= 1
        ? [`valid-bursty`]
        : [`invalid-bursty`]
    }
    return h.minBase >= 0 && h.maxBase >= h.minBase
      ? [`valid-restriction`]
      : [`invalid-restriction`]
  },
  driver: (h, observe) => {
    if (h.kind === `covering-array`) {
      const valid = h.factorCount >= 1 && !h.emptyDomain
      const factors: Record<string, Array<string | boolean>> = {}
      for (let i = 0; i < h.factorCount; i++) {
        factors[`f${i}`] =
          i === 0 && h.emptyDomain
            ? []
            : i === 0
              ? [`a`, `b`, `c`]
              : [false, true]
      }
      try {
        const rows = coveringArray2(factors)
        const names = Object.keys(factors)
        // Verify 100% of all single-factor values and all pairwise combinations covered
        let allPairsCovered = rows.length >= 1
        for (let i = 0; i < names.length; i++) {
          const ki = names[i]!
          for (const vi of factors[ki]!) {
            if (!rows.some((r) => r[ki] === vi)) allPairsCovered = false
          }
          for (let j = i + 1; j < names.length; j++) {
            const kj = names[j]!
            for (const vi of factors[ki]!) {
              for (const vj of factors[kj]!) {
                if (!rows.some((r) => r[ki] === vi && r[kj] === vj)) {
                  allPairsCovered = false
                }
              }
            }
          }
        }
        // Tight compactness bound (R1-5): greedy IPOG covering array on (3, 2, 2, ..., 2)
        // must stay <= 12 rows for 5..6 factors (vs 48..96 full Cartesian and >18 without gain scoring)
        const compact = h.factorCount < 5 || rows.length <= 12
        observe(`result`, { ok: valid && allPairsCovered && compact })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    if (h.kind === `zipf`) {
      const valid = h.universe >= 1 && h.count >= 1 && h.skew >= 0
      try {
        const idxs =
          h.skew === 1.2
            ? zipfIndices(h.universe, h.count)
            : zipfIndices(h.universe, h.count, h.skew)
        const weights = Array.from(
          { length: h.universe },
          (_, k) => 1 / Math.pow(k + 1, h.skew),
        )
        const total = weights.reduce((a, b) => a + b, 0)
        const expected = Array.from({ length: h.count }, (_, i) => {
          const target = ((i + 0.5) / h.count) * total
          let acc = 0
          for (let j = 0; j < h.universe - 1; j++) {
            acc += weights[j]!
            if (acc >= target) return j
          }
          return h.universe - 1
        })
        observe(`result`, {
          ok: valid && JSON.stringify(idxs) === JSON.stringify(expected),
        })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    if (h.kind === `working-set`) {
      // Below capacity needs a non-empty working set smaller than c: c >= 2.
      const valid = h.capacity >= 2
      try {
        const sizes = workingSetSizes(h.capacity)
        const c = h.capacity
        const expected = [
          ...new Set([Math.floor(c / 2), c - 1, c, c + 1, 2 * c, 4 * c]),
        ].sort((a, b) => a - b)
        observe(`result`, {
          ok:
            valid &&
            sizes.some((n) => n < c) &&
            JSON.stringify(sizes) === JSON.stringify(expected),
        })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    if (h.kind === `bursty`) {
      const valid = h.count >= 1 && h.burstSize >= 1
      try {
        const gaps = burstySchedule(h.count, h.burstSize)
        const expected = Array.from({ length: h.count }, (_, i) =>
          (i + 1) % h.burstSize === 0 && i < h.count - 1 ? h.burstSize * 5 : 0,
        )
        observe(`result`, {
          ok: valid && JSON.stringify(gaps) === JSON.stringify(expected),
        })
      } catch (err) {
        observe(`result`, { ok: !valid && err instanceof RangeError })
      }
      return
    }
    const valid = h.minBase >= 0 && h.maxBase >= h.minBase
    try {
      const useDefaults = h.minBase === 1 && h.maxBase === 4
      const arb = useDefaults
        ? restrictionPairs(fc.constantFrom(`p1`, `p2`, `p3`, `p4`))
        : restrictionPairs(fc.constantFrom(`p1`, `p2`, `p3`, `p4`), {
            minBase: h.minBase,
            maxBase: h.maxBase,
          })
      const samples = fc.sample(arb, { numRuns: 32, seed: h.seed })
      const ok = samples.every(
        (p) =>
          arb.canShrinkWithoutContext(p) &&
          p.base.length >= h.minBase &&
          p.base.length <= h.maxBase &&
          p.restricted.length >= p.base.length + 1 &&
          p.restricted.length <= p.base.length + 3 &&
          p.base.every((v, i) => p.restricted[i] === v),
      )
      observe(`result`, { ok: valid && ok })
    } catch (err) {
      observe(`result`, { ok: !valid && err instanceof RangeError })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `exhaustive-workload-axes`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `broken-exhaustive-axis`,
      history: { constructed: `valid-covering-array` },
      law: `exhaustive-workload-axes`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})

// ============================================================================
// Law: one module instance per hypercube cell
// ============================================================================

/**
 * Some targets keep their modes in module state (`enablePatches()`,
 * `setAutoFreeze(false)`), so cells measured in one process leak into each
 * other. `freshModuleUrl(url, cellKey)` names a separate instance of the
 * same module for each cell: `await import(freshModuleUrl(url, key))`. The
 * encoding is free; the law is about the URLs it gives.
 */
interface FreshUrlCase {
  readonly base:
    `file` | `file-with-query` | `file-with-hash` | `http` | `relative` | `bare`
  readonly keys: ReadonlyArray<string>
}

const BASE_URLS: Record<FreshUrlCase[`base`], string> = {
  file: `file:///work/dist/immer.production.mjs`,
  'file-with-query': `file:///work/dist/x.mjs?v=1&mode=prod`,
  'file-with-hash': `file:///work/dist/x.mjs#entry`,
  http: `http://localhost:5173/src/index.ts?import`,
  relative: `./dist/x.mjs`,
  bare: `immer`,
}

const freshUrlArb: fc.Arbitrary<FreshUrlCase> = fc.record({
  base: fc.constantFrom<FreshUrlCase[`base`]>(
    `file`,
    `file-with-query`,
    `file-with-hash`,
    `http`,
    `relative`,
    `bare`,
  ),
  keys: fc.array(
    fc.oneof(
      fc.constantFrom(`p0m1a0`, `a&b=c`, `#frag?`, `ü/ünï`, ``, `p0m1a0`),
      fc.string({ unit: `binary`, maxLength: 6 }),
    ),
    { minLength: 1, maxLength: 5 },
  ),
})

const isAbsoluteBase = (base: FreshUrlCase[`base`]): boolean =>
  base !== `relative` && base !== `bare`

oracleProperty({
  id: `combinators.fresh-module-url`,
  owns: [`src/combinators.ts#freshModuleUrl`],
  law: {
    statement: `For every absolute module URL and cell keys, freshModuleUrl gives the same URL for the same key and different URLs for different keys, each keeping the original origin, path, query parameters (with their values) and hash; a module specifier that is not an absolute URL throws RangeError.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17 (A-14): add a helper for loading a fresh copy of a module per hypercube cell`,
    limits: `Only the URL is judged; that the host loads a separate instance per distinct URL is ESM semantics.`,
  },
  histories: {
    arbitrary: freshUrlArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `repeated-key`,
      `special-character-key`,
      `query-and-hash-kept`,
      `not-absolute`,
    ],
    constructed: [
      {
        name: `repeated-and-special-keys`,
        enters: [
          `repeated-key`,
          `special-character-key`,
          `query-and-hash-kept`,
        ],
        build: (base: FreshUrlCase): FreshUrlCase => ({
          ...base,
          base: `file-with-query`,
          keys: [`a&b=c`, `#frag?`, `a&b=c`, ...base.keys.slice(0, 2)],
        }),
      },
      {
        name: `not-absolute`,
        enters: [`not-absolute`],
        build: (base: FreshUrlCase): FreshUrlCase => ({
          ...base,
          base: `bare`,
        }),
      },
    ],
  },
  reached: (c) => {
    const st: Array<string> = []
    if (new Set(c.keys).size < c.keys.length) st.push(`repeated-key`)
    if (c.keys.some((k) => /[&=#?/]/.test(k))) st.push(`special-character-key`)
    if (c.base === `file-with-query` || c.base === `file-with-hash`) {
      st.push(`query-and-hash-kept`)
    }
    if (!isAbsoluteBase(c.base)) st.push(`not-absolute`)
    return st
  },
  model: (c) => {
    if (!isAbsoluteBase(c.base)) return { crashed: false, threw: `RangeError` }
    const base = new URL(BASE_URLS[c.base])
    return {
      crashed: false,
      threw: null,
      sameForSameKey: true,
      distinctForDistinctKeys: true,
      kept: c.keys.map(() => ({
        origin: base.origin,
        pathname: base.pathname,
        hash: base.hash,
        params: [...base.searchParams.entries()],
      })),
    }
  },
  driver: (c, observe) => {
    const base = BASE_URLS[c.base]
    try {
      const urls = c.keys.map((k) => freshModuleUrl(base, k))
      const byKey = new Map<string, Set<string>>()
      c.keys.forEach((k, i) =>
        byKey.set(k, (byKey.get(k) ?? new Set()).add(urls[i]!)),
      )
      const distinctUrls = new Set(urls)
      observe(`result`, {
        crashed: false,
        threw: null,
        sameForSameKey: [...byKey.values()].every((set) => set.size === 1),
        distinctForDistinctKeys: distinctUrls.size === byKey.size,
        kept: urls.map((u) => {
          const url = new URL(u)
          const original = new URL(base)
          return {
            origin: url.origin,
            pathname: url.pathname,
            hash: url.hash,
            params: [...original.searchParams.keys()].map((name) => [
              name,
              url.searchParams.get(name),
            ]),
          }
        }),
      })
    } catch (error) {
      observe(`result`, {
        crashed: false,
        threw: error instanceof RangeError ? `RangeError` : String(error),
      })
    }
  },
  check: (_c, trace, expected) =>
    differs(`result`, `fresh-module-url`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `one-url-for-every-cell`,
      history: { constructed: `repeated-and-special-keys` },
      law: `fresh-module-url`,
      corrupt: (trace) =>
        replaceResult({
          ...readResult<object>(trace),
          distinctForDistinctKeys: false,
        }),
    },
  ],
})
