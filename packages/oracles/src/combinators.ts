import fc from 'fast-check'

export { fc }

export interface CliffAttractors {
  readonly fastPropertyKeys: ReadonlyArray<number>
  readonly recursionDepths: ReadonlyArray<number>
  readonly spreadArgLengths: ReadonlyArray<number>
  readonly sparseGaps: ReadonlyArray<number>
  readonly largeCollectionSizes: ReadonlyArray<number>
  readonly chunkBytes: ReadonlyArray<number>
}

export const CLIFF_ATTRACTORS: CliffAttractors = Object.freeze({
  fastPropertyKeys: Object.freeze([
    63, 64, 65, 80, 512, 1020, 1024, 1025, 2048,
  ]),
  recursionDepths: Object.freeze([2500, 5000, 10000]),
  spreadArgLengths: Object.freeze([66000, 130000]),
  sparseGaps: Object.freeze([1025, 4096, 65536, 100000]),
  largeCollectionSizes: Object.freeze([8000, 32000]),
  chunkBytes: Object.freeze([1024, 16384, 65536]),
})

const EDGE_NUMBER_VALUES: ReadonlyArray<number> = [
  0,
  -0,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  Number.MIN_VALUE,
  -1,
  1,
]

const EDGE_STRING_VALUES: ReadonlyArray<string> = [
  ``,
  ` `,
  `0`,
  `-0`,
  `1`,
  `true`,
  `false`,
  `null`,
  `undefined`,
  `2026-12-16`,
  `550e8400-e29b-41d4-a716-446655440000`,
  `__proto__`,
  `constructor`,
  `toString`,
  `valueOf`,
  `ı`,
  `😀`,
  `<>&"'`,
  `a\\b\nc\0d`,
]

const LONE_SURROGATE_VALUES: ReadonlyArray<string> = [`\ud800`, `\udfff`]

const EDGE_KEY_VALUES: ReadonlyArray<string | number> = [
  `__proto__`,
  `constructor`,
  `toString`,
  `hasOwnProperty`,
  ``,
  `0`,
  0,
  `1`,
  1,
  `__number__1`,
  `-0`,
  -0,
]

export interface RegimeCell {
  readonly n: number
  readonly deltaFrac: number
  readonly deltaCount: number
}

export type PositionalEdit =
  | { readonly kind: `update-leaf`; readonly index: number }
  | { readonly kind: `prepend` }
  | { readonly kind: `append` }
  | { readonly kind: `insert`; readonly index: number }
  | { readonly kind: `remove`; readonly index: number }
  | { readonly kind: `move`; readonly from: number; readonly to: number }

export type MetamorphicTwinPlan<T> =
  | {
      readonly kind: `order-permutation`
      readonly items: ReadonlyArray<T>
      readonly shift: number
    }
  | {
      readonly kind: `scale-up`
      readonly items: ReadonlyArray<T>
      readonly factor: number
    }
  | {
      readonly kind: `batch-vs-separate`
      readonly items: ReadonlyArray<T>
    }
  | {
      readonly kind: `round-trip-cancel`
      readonly items: ReadonlyArray<T>
      readonly added: ReadonlyArray<T>
    }
  | {
      readonly kind: `irrelevant-padding`
      readonly items: ReadonlyArray<T>
      readonly padding: ReadonlyArray<T>
    }

export interface MaterializedTwin<T> {
  readonly kind: MetamorphicTwinPlan<T>[`kind`]
  readonly left: ReadonlyArray<T>
  readonly right: ReadonlyArray<T> | ReadonlyArray<ReadonlyArray<T>>
}

export interface FixturePool<T> {
  readonly size: number
  prepareBlock: () => void
  next: () => T
}

export function grayCodeHypercube<TName extends string>(
  flagNames: ReadonlyArray<TName>,
): Array<Record<TName, boolean>> {
  const k = flagNames.length
  if (k < 1 || k > 12) {
    throw new RangeError(
      `grayCodeHypercube requires between 1 and 12 flag names`,
    )
  }
  if (new Set(flagNames).size !== k) {
    throw new RangeError(`grayCodeHypercube requires distinct flag names`)
  }
  const total = 1 << k
  const rows: Array<Record<TName, boolean>> = new Array(total)
  for (let i = 0; i < total; i++) {
    const gray = i ^ (i >> 1)
    const entries: Array<[TName, boolean]> = new Array(k)
    for (let bit = 0; bit < k; bit++) {
      entries[bit] = [flagNames[bit]!, ((gray >> bit) & 1) === 1]
    }
    rows[i] = Object.fromEntries(entries) as Record<TName, boolean>
  }
  return rows
}

export function logLadder(
  min: number,
  max: number,
  count: number,
): Array<number> {
  if (
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    !Number.isInteger(count) ||
    min < 1 ||
    count < 2 ||
    count > max - min + 1
  ) {
    throw new RangeError(
      `logLadder requires integers 1 <= min < max and 2 <= count <= max - min + 1`,
    )
  }
  const ratio = max / min
  const pts: Array<number> = [min]
  // By convexity of min * (max/min)^t, interior points never exceed max - (count - 1 - i),
  // so a single forward collision-resolution pass guarantees strict monotonicity inside [min, max].
  for (let i = 1; i < count - 1; i++) {
    const raw = Math.round(min * ratio ** (i / (count - 1)))
    pts.push(Math.max(pts[i - 1]! + 1, raw))
  }
  pts.push(max)
  return pts
}

export function regimeGrid(
  sizes: ReadonlyArray<number>,
  deltaFracs: ReadonlyArray<number>,
): Array<RegimeCell> {
  if (
    sizes.length === 0 ||
    deltaFracs.length === 0 ||
    !sizes.every((n) => Number.isInteger(n) && n >= 1) ||
    !deltaFracs.every((f) => Number.isFinite(f) && f > 0 && f <= 1)
  ) {
    throw new RangeError(
      `regimeGrid requires non-empty integer sizes >= 1 and finite deltaFracs in (0, 1]`,
    )
  }
  const cells: Array<RegimeCell> = []
  for (const n of sizes) {
    for (const deltaFrac of deltaFracs) {
      cells.push({
        n,
        deltaFrac,
        deltaCount: Math.min(n, Math.max(1, Math.round(n * deltaFrac))),
      })
    }
  }
  return cells
}

export function withCliffs<T>(
  base: fc.Arbitrary<T>,
  attractors: ReadonlyArray<T>,
  options?: { cliffWeight?: number; baseWeight?: number },
): fc.Arbitrary<T> {
  const cliffWeight = options?.cliffWeight ?? 1
  const baseWeight = options?.baseWeight ?? 2
  if (
    attractors.length === 0 ||
    !Number.isInteger(cliffWeight) ||
    cliffWeight < 1 ||
    !Number.isInteger(baseWeight) ||
    baseWeight < 1
  ) {
    throw new RangeError(
      `withCliffs requires non-empty attractors and positive integer weights`,
    )
  }
  return fc.oneof(
    { weight: baseWeight, arbitrary: base },
    { weight: cliffWeight, arbitrary: fc.constantFrom(...attractors) },
  )
}

export function edgeNumbers(): fc.Arbitrary<number> {
  return fc.oneof(
    { weight: 2, arbitrary: fc.constantFrom(...EDGE_NUMBER_VALUES) },
    { weight: 2, arbitrary: fc.integer() },
    { weight: 1, arbitrary: fc.double() },
  )
}

export function edgeStrings(options?: {
  loneSurrogates?: boolean
  maxLength?: number
}): fc.Arbitrary<string> {
  const maxLength = options?.maxLength ?? 16
  const base: Array<{ weight: number; arbitrary: fc.Arbitrary<string> }> = [
    { weight: 2, arbitrary: fc.constantFrom(...EDGE_STRING_VALUES) },
    { weight: 2, arbitrary: fc.string({ unit: `binary`, maxLength }) },
  ]
  if (options?.loneSurrogates) {
    base.push({
      weight: 1,
      arbitrary: fc.constantFrom(...LONE_SURROGATE_VALUES),
    })
  }
  return fc.oneof(...base)
}

export function edgeKeys(): fc.Arbitrary<string | number> {
  return fc.oneof(
    { weight: 2, arbitrary: fc.constantFrom(...EDGE_KEY_VALUES) },
    { weight: 2, arbitrary: fc.string({ unit: `binary`, maxLength: 16 }) },
    { weight: 1, arbitrary: fc.integer({ min: -100, max: 100 }) },
  )
}

export function positionalEdit(size: number): fc.Arbitrary<PositionalEdit> {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`positionalEdit requires an integer size >= 1`)
  }
  const branches: Array<fc.Arbitrary<PositionalEdit>> = [
    fc.record({
      kind: fc.constant(`update-leaf` as const),
      index: fc.integer({ min: 0, max: size - 1 }),
    }),
    fc.record({ kind: fc.constant(`prepend` as const) }),
    fc.record({ kind: fc.constant(`append` as const) }),
    fc.record({
      kind: fc.constant(`insert` as const),
      index: fc.integer({ min: 0, max: size }),
    }),
    fc.record({
      kind: fc.constant(`remove` as const),
      index: fc.integer({ min: 0, max: size - 1 }),
    }),
  ]
  if (size >= 2) {
    branches.push(
      fc
        .record({
          kind: fc.constant(`move` as const),
          from: fc.integer({ min: 0, max: size - 1 }),
          offset: fc.integer({ min: 1, max: size - 1 }),
        })
        .map(
          ({ kind, from, offset }) => ({
            kind,
            from,
            to: (from + offset) % size,
          }),
          (value) => {
            const { kind, from, to } = value as {
              kind: `move`
              from: number
              to: number
            }
            if (!Number.isInteger(to) || to < 0 || to >= size) {
              throw new Error(`invalid move edit`)
            }
            return {
              kind,
              from,
              offset: (to - from + size) % size,
            }
          },
        ),
      fc.record({
        kind: fc.constant(`move` as const),
        from: fc.constant(0),
        to: fc.constant(size - 1),
      }),
      fc.record({
        kind: fc.constant(`move` as const),
        from: fc.constant(size - 1),
        to: fc.constant(0),
      }),
    )
  }
  return fc.oneof(...branches)
}

export function metamorphicTwinPlan<T>(
  itemArb: fc.Arbitrary<T>,
  options?: { minLength?: number; maxLength?: number },
): fc.Arbitrary<MetamorphicTwinPlan<T>> {
  const minLength = options?.minLength ?? 2
  const maxLength = options?.maxLength ?? 12
  if (
    !Number.isInteger(minLength) ||
    !Number.isInteger(maxLength) ||
    minLength < 2 ||
    maxLength < minLength
  ) {
    throw new RangeError(
      `metamorphicTwinPlan requires integers 2 <= minLength <= maxLength`,
    )
  }
  const items = fc.array(itemArb, { minLength, maxLength })
  return fc.oneof(
    fc.record({
      kind: fc.constant(`order-permutation` as const),
      items,
      shift: fc.integer({ min: 1, max: maxLength }),
    }),
    fc.record({
      kind: fc.constant(`scale-up` as const),
      items,
      factor: fc.integer({ min: 2, max: 4 }),
    }),
    fc.record({
      kind: fc.constant(`batch-vs-separate` as const),
      items,
    }),
    fc.record({
      kind: fc.constant(`round-trip-cancel` as const),
      items,
      added: fc.array(itemArb, { minLength: 1, maxLength: 4 }),
    }),
    fc.record({
      kind: fc.constant(`irrelevant-padding` as const),
      items,
      padding: fc.array(itemArb, { minLength: 1, maxLength: 6 }),
    }),
  )
}

export function materializeTwin<T>(
  plan: MetamorphicTwinPlan<T>,
): MaterializedTwin<T> {
  switch (plan.kind) {
    case `order-permutation`: {
      const len = plan.items.length
      if (len < 2) {
        throw new RangeError(`order-permutation requires at least 2 items`)
      }
      if (!Number.isInteger(plan.shift) || plan.shift < 1) {
        throw new RangeError(`order-permutation requires an integer shift >= 1`)
      }
      const step = 1 + ((plan.shift - 1) % (len - 1))
      const right = [...plan.items.slice(step), ...plan.items.slice(0, step)]
      return { kind: plan.kind, left: [...plan.items], right }
    }
    case `scale-up`: {
      if (!Number.isInteger(plan.factor) || plan.factor < 2) {
        throw new RangeError(`scale-up requires an integer factor >= 2`)
      }
      const right: Array<T> = []
      for (let i = 0; i < plan.factor; i++) right.push(...plan.items)
      return { kind: plan.kind, left: [...plan.items], right }
    }
    case `batch-vs-separate`:
      return {
        kind: plan.kind,
        left: [...plan.items],
        right: plan.items.map((item) => [item]),
      }
    case `round-trip-cancel`: {
      const combined = [...plan.items, ...plan.added]
      const right = combined.slice(0, plan.items.length)
      return { kind: plan.kind, left: [...plan.items], right }
    }
    case `irrelevant-padding`:
      return {
        kind: plan.kind,
        left: [...plan.items],
        right: [...plan.items, ...plan.padding],
      }
  }
}

export function makeFixturePool<T>(
  count: number,
  factory: (index: number) => T,
): FixturePool<T> {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`makeFixturePool requires an integer count >= 1`)
  }
  const pool: Array<T> = new Array(count)
  let cursor = 0
  const fill = () => {
    for (let i = 0; i < count; i++) pool[i] = factory(i)
    cursor = 0
  }
  fill()
  return {
    size: count,
    prepareBlock() {
      if (cursor >= count) fill()
    },
    next() {
      if (cursor >= count) {
        throw new RangeError(
          `FixturePool exhausted; call prepareBlock() before next()`,
        )
      }
      return pool[cursor++]!
    },
  }
}

export interface WidthDepthPoint {
  readonly width: number
  readonly depth: number
}

export interface TeardownSchedule {
  readonly kind: `fifo` | `lifo` | `mid-out` | `interleaved`
  readonly order: ReadonlyArray<number>
}

export interface EdgeRecordPair {
  readonly kind:
    | `identical-ref`
    | `key-swap-undefined`
    | `nan-same`
    | `signed-zero`
    | `extra-key`
    | `wide-cliff`
  readonly prev: Readonly<Record<string, unknown>>
  readonly next: Readonly<Record<string, unknown>>
  readonly expectedEqual: boolean
}

function validatePositiveIntList(
  values: ReadonlyArray<number>,
  label: string,
): Array<number> {
  if (
    values.length === 0 ||
    !values.every((v) => Number.isInteger(v) && v >= 1)
  ) {
    throw new RangeError(`${label} must be a non-empty array of integers >= 1`)
  }
  return [...new Set(values)].sort((a, b) => a - b)
}

export function widthDepthGrid(
  widths: ReadonlyArray<number>,
  depths: ReadonlyArray<number>,
): Array<WidthDepthPoint> {
  const ws = validatePositiveIntList(widths, `widths`)
  const ds = validatePositiveIntList(depths, `depths`)
  const out: Array<WidthDepthPoint> = []
  for (const width of ws) {
    for (const depth of ds) out.push({ width, depth })
  }
  return out
}

export function teardownOrders(count: number): Array<TeardownSchedule> {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`teardownOrders requires an integer count >= 1`)
  }
  const fifo: Array<number> = []
  const lifo: Array<number> = []
  const midOut: Array<number> = []
  const interleaved: Array<number> = []
  for (let i = 0; i < count; i++) {
    fifo.push(i)
    lifo.push(count - 1 - i)
  }
  for (let lo = Math.floor((count - 1) / 2), hi = lo + 1; lo >= 0; lo--, hi++) {
    midOut.push(lo)
    if (hi < count) midOut.push(hi)
  }
  for (let i = 0; i < count; i += 2) interleaved.push(i)
  for (let i = 1; i < count; i += 2) interleaved.push(i)
  return [
    { kind: `fifo`, order: fifo },
    { kind: `lifo`, order: lifo },
    { kind: `mid-out`, order: midOut },
    { kind: `interleaved`, order: interleaved },
  ]
}

export function edgeRecordPairs(): fc.Arbitrary<EdgeRecordPair> {
  const wideA: Record<string, number> = {}
  const wideB: Record<string, number> = {}
  for (let i = 0; i < 65; i++) {
    wideA[`k${i}`] = i
    wideB[`k${i}`] = i
  }
  const identical = { a: 1 }
  return fc.constantFrom<EdgeRecordPair>(
    {
      kind: `identical-ref`,
      prev: identical,
      next: identical,
      expectedEqual: true,
    },
    {
      kind: `key-swap-undefined`,
      prev: { a: undefined },
      next: { b: undefined },
      expectedEqual: false,
    },
    {
      kind: `nan-same`,
      prev: { x: Number.NaN },
      next: { x: Number.NaN },
      expectedEqual: true,
    },
    {
      kind: `signed-zero`,
      prev: { x: 0 },
      next: { x: -0 },
      expectedEqual: false,
    },
    {
      kind: `extra-key`,
      prev: { a: 1 },
      next: { a: 1, b: undefined },
      expectedEqual: false,
    },
    {
      kind: `wide-cliff`,
      prev: wideA,
      next: wideB,
      expectedEqual: true,
    },
  )
}

export function coveringArray2(
  factors: Readonly<Record<string, ReadonlyArray<string | number | boolean>>>,
): Array<Record<string, string | number | boolean>> {
  const names = Object.keys(factors)
  if (names.length === 0) {
    throw new RangeError(`coveringArray2 requires at least 1 factor`)
  }
  for (const name of names) {
    if (factors[name]!.length === 0) {
      throw new RangeError(`coveringArray2 factor "${name}" cannot be empty`)
    }
  }
  if (names.length === 1) {
    const k = names[0]!
    return factors[k]!.map((v) => ({ [k]: v }))
  }
  // Track all uncovered pairs (i, vi, j, vj) and greedily build rows that maximize new pairs covered
  const uncovered = new Set<string>()
  const pairKey = (i: number, vi: number, j: number, vj: number) =>
    `${i}:${vi}|${j}:${vj}`
  for (let i = 0; i < names.length; i++) {
    const di = factors[names[i]!]!
    for (let j = i + 1; j < names.length; j++) {
      const dj = factors[names[j]!]!
      for (let vi = 0; vi < di.length; vi++) {
        for (let vj = 0; vj < dj.length; vj++) {
          uncovered.add(pairKey(i, vi, j, vj))
        }
      }
    }
  }
  const rows: Array<Record<string, string | number | boolean>> = []
  const maxRows = uncovered.size
  for (let step = 0; step < maxRows && uncovered.size > 0; step++) {
    const chosen: Array<number> = new Array(names.length).fill(0)
    // Pick the first uncovered pair to seed the row
    const first = uncovered.values().next().value!
    const [p1, p2] = first.split(`|`)
    const [i0, vi0] = p1!.split(`:`).map(Number)
    const [j0, vj0] = p2!.split(`:`).map(Number)
    const fixed = new Set<number>([i0!, j0!])
    chosen[i0!] = vi0!
    chosen[j0!] = vj0!
    for (let f = 0; f < names.length; f++) {
      if (fixed.has(f)) continue
      const dom = factors[names[f]!]!
      let bestV = 0
      let bestGain = -1
      for (let v = 0; v < dom.length; v++) {
        let gain = 0
        for (const other of fixed) {
          const k =
            f < other
              ? pairKey(f, v, other, chosen[other]!)
              : pairKey(other, chosen[other]!, f, v)
          if (uncovered.has(k)) gain++
        }
        if (gain > bestGain) {
          bestGain = gain
          bestV = v
        }
      }
      chosen[f] = bestV
      fixed.add(f)
    }
    const row: Record<string, string | number | boolean> = {}
    for (let i = 0; i < names.length; i++) {
      row[names[i]!] = factors[names[i]!]![chosen[i]!]!
      for (let j = i + 1; j < names.length; j++) {
        uncovered.delete(pairKey(i, chosen[i]!, j, chosen[j]!))
      }
    }
    rows.push(row)
  }
  return rows
}

export function zipfIndices(
  universeSize: number,
  count: number,
  skew = 1.2,
): Array<number> {
  if (
    !Number.isInteger(universeSize) ||
    universeSize < 1 ||
    !Number.isInteger(count) ||
    count < 1 ||
    !Number.isFinite(skew) ||
    skew < 0
  ) {
    throw new RangeError(
      `zipfIndices requires integer universeSize>=1, count>=1, and finite skew>=0`,
    )
  }
  const cdf: Array<number> = []
  let sum = 0
  for (let rank = 1; rank <= universeSize; rank++) {
    sum += 1 / Math.pow(rank, skew)
    cdf.push(sum)
  }
  const out: Array<number> = []
  for (let i = 0; i < count; i++) {
    // Stratified deterministic quantile over (0, 1)
    const u = ((i + 0.5) / count) * sum
    let idx = 0
    while (idx < universeSize - 1 && cdf[idx]! < u) idx++
    out.push(idx)
  }
  return out
}

/**
 * Working-set sizes around a cache capacity: below (half, one less), at, and
 * above (one more, double, quadruple). A capacity of 1 has no non-empty
 * working set below it, so capacity must be at least 2.
 */
export function workingSetSizes(capacity: number): Array<number> {
  if (!Number.isInteger(capacity) || capacity < 2) {
    throw new RangeError(`workingSetSizes requires an integer capacity >= 2`)
  }
  const candidates = [
    Math.floor(capacity / 2),
    capacity - 1,
    capacity,
    capacity + 1,
    capacity * 2,
    capacity * 4,
  ]
  return [...new Set(candidates)].sort((a, b) => a - b)
}

export function burstySchedule(
  count: number,
  burstSize: number,
): Array<number> {
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    !Number.isInteger(burstSize) ||
    burstSize < 1
  ) {
    throw new RangeError(
      `burstySchedule requires integers count >= 1 and burstSize >= 1`,
    )
  }
  const gaps: Array<number> = []
  for (let i = 0; i < count; i++) {
    gaps.push((i + 1) % burstSize === 0 && i < count - 1 ? burstSize * 5 : 0)
  }
  return gaps
}

export interface RestrictionPairPlan<T> {
  readonly base: ReadonlyArray<T>
  readonly restricted: ReadonlyArray<T>
}

export function restrictionPairs<T>(
  predicateArb: fc.Arbitrary<T>,
  options?: { minBase?: number; maxBase?: number },
): fc.Arbitrary<RestrictionPairPlan<T>> {
  const minBase = options?.minBase ?? 1
  const maxBase = options?.maxBase ?? 4
  if (
    !Number.isInteger(minBase) ||
    !Number.isInteger(maxBase) ||
    minBase < 0 ||
    maxBase < minBase
  ) {
    throw new RangeError(
      `restrictionPairs requires integers 0 <= minBase <= maxBase`,
    )
  }
  return fc
    .record({
      base: fc.array(predicateArb, { minLength: minBase, maxLength: maxBase }),
      extra: fc.array(predicateArb, { minLength: 1, maxLength: 3 }),
    })
    .map(
      ({ base, extra }) => ({ base, restricted: [...base, ...extra] }),
      (value) => {
        const { base, restricted } = value as RestrictionPairPlan<T>
        return { base: [...base], extra: restricted.slice(base.length) }
      },
    )
}

/**
 * An import URL that loads a separate module instance for one hypercube cell,
 * for targets whose modes are module-global (plugins enabled by a call).
 */
export function freshModuleUrl(moduleUrl: string, cellKey: string): string {
  let url: URL
  try {
    url = new URL(moduleUrl)
  } catch {
    throw new RangeError(
      `freshModuleUrl needs an absolute module URL (file:, http:), got ${JSON.stringify(moduleUrl)}`,
    )
  }
  url.searchParams.set(`oracles-cell`, cellKey)
  return url.href
}
