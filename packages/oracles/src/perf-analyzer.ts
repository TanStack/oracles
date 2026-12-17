import fc from 'fast-check'

export interface StationaryDriftOptions {
  readonly blockSize?: number
  readonly perms?: number
  readonly seed?: number
}

export interface StationaryDriftResult {
  readonly tau: number
  readonly edStat: number
  readonly pEdivisive: number
  readonly cusumStat: number
  readonly pCusum: number
}

export type DivergenceFlag =
  | `UNCOUNTED_INTERNAL_SCAN`
  | `WORK_WALL_DIV`
  | `SUSPECT_COLD_CACHE_HIT`
  | `HIDDEN_CLONE`
  | `CPP_BUILTIN_DIV`

export interface DivergenceInput {
  readonly bWall: number | null
  readonly bAlloc: number | null
  readonly bWork: number | null
  readonly bBlocks: number | null
  readonly maxWork: number | null
  readonly isCold: boolean
}

export interface FactorialCell {
  readonly factors: Readonly<Record<string, string | boolean | number>>
  readonly value: number
}

export interface PairwiseFanovaResult {
  readonly mainEffects: Readonly<Record<string, number>>
  readonly pairwiseInteractions: Readonly<Record<string, number>>
}

export interface PrimRule {
  readonly feature: string
  readonly excluded: ReadonlyArray<string | boolean | number>
}

export interface PrimBoxResult {
  readonly rules: ReadonlyArray<PrimRule>
  readonly matchedCount: number
  readonly badMatchedCount: number
  readonly density: number
  readonly coverage: number
}

export interface DolanMoreCell {
  readonly costs: Readonly<Record<string, number | null>>
}

export interface DolanMoreProfile {
  readonly taus: ReadonlyArray<number>
  readonly curves: Readonly<Record<string, ReadonlyArray<number>>>
}

function sortedCopy(arr: ReadonlyArray<number>): Array<number> {
  return [...arr].sort((x, y) => x - y)
}

function medianSorted(sorted: ReadonlyArray<number>): number {
  const n = sorted.length
  const mid = n >> 1
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function meanAbsDiffSelf(sorted: ReadonlyArray<number>): number {
  const m = sorted.length
  let total = 0
  for (let i = 0; i < m; i++) {
    total += sorted[i]! * (2 * i - m + 1)
  }
  return (2 * total) / (m * m)
}

function meanAbsDiffCross(
  sa: ReadonlyArray<number>,
  sb: ReadonlyArray<number>,
): number {
  const k = sb.length
  const prefix = new Float64Array(k + 1)
  for (const [i, v] of sb.entries()) prefix[i + 1] = prefix[i]! + v
  const totalB = prefix[k]!
  let pos = 0
  let sum = 0
  for (const x of sa) {
    while (sb[pos]! < x) pos++
    const leftSum = pos * x - prefix[pos]!
    const rightSum = totalB - prefix[pos]! - (k - pos) * x
    sum += leftSum + rightSum
  }
  return sum / (sa.length * k)
}

export function energyDistance1d(
  a: ReadonlyArray<number>,
  b: ReadonlyArray<number>,
): number {
  if (a.length === 0 || b.length === 0) return 0
  const sa = sortedCopy(a)
  const sb = sortedCopy(b)
  return Math.max(
    0,
    2 * meanAbsDiffCross(sa, sb) - meanAbsDiffSelf(sa) - meanAbsDiffSelf(sb),
  )
}

export function edivisive1dExact(series: ReadonlyArray<number>): {
  readonly stat: number
  readonly tau: number
} {
  for (const v of series) {
    if (!Number.isFinite(v)) {
      throw new RangeError(`edivisive1dExact requires finite series values`)
    }
  }
  const n = series.length
  if (n < 4) return { stat: 0, tau: 0 }
  // Minimum segment length. The E-divisive reference (Matteson & James 2014;
  // R package ecp) defaults to min.size = 30; our ladders hold tens of
  // points, so a quarter of the series, clamped to [2, 10], is our own
  // calibration, not a published value.
  const minSeg = Math.min(Math.max(2, Math.floor(n / 4)), 10)
  let best = 0
  let bestTau = minSeg
  for (let k = minSeg; k <= n - minSeg; k++) {
    const ed = energyDistance1d(series.slice(0, k), series.slice(k))
    const stat = ((k * (n - k)) / n) * ed
    if (stat > best) {
      best = stat
      bestTau = k
    }
  }
  return { stat: best, tau: bestTau }
}

export function cusumPlusStat(series: ReadonlyArray<number>): number {
  const n = series.length
  const prefixLen = Math.min(n, Math.max(4, Math.floor(n / 4)))
  const prefix = series.slice(0, prefixLen)
  const mu = medianSorted(sortedCopy(prefix))
  const absDevs = sortedCopy(prefix.map((v) => Math.abs(v - mu)))
  const mad = medianSorted(absDevs) * 1.4826
  const mean = prefix.reduce((s, v) => s + v, 0) / prefixLen
  const variance = prefix.reduce((s, v) => s + (v - mean) ** 2, 0) / prefixLen
  const sigma = Math.max(mad, Math.sqrt(variance), 1e-9)
  let c = 0
  let maxC = 0
  for (const v of series) {
    c = Math.max(0, c + (v - mu) / sigma - 0.5)
    maxC = Math.max(maxC, c)
  }
  return maxC
}

export function testStationaryTwinDiff(
  diffs: ReadonlyArray<number>,
  options?: StationaryDriftOptions,
): StationaryDriftResult {
  const n = diffs.length
  if (n === 0) {
    throw new RangeError(`testStationaryTwinDiff requires a non-empty series`)
  }
  for (const v of diffs) {
    if (!Number.isFinite(v)) {
      throw new RangeError(
        `testStationaryTwinDiff requires finite series values`,
      )
    }
  }
  const blockSize = options?.blockSize ?? 10
  const perms = options?.perms ?? 100
  const seed = options?.seed ?? 42
  const bs = Math.min(Math.max(1, blockSize), n)
  const numBlocks = Math.ceil(n / bs)
  const permStarts = fc.sample(
    fc.array(fc.integer({ min: 0, max: n - 1 }), {
      minLength: numBlocks,
      maxLength: numBlocks,
    }),
    { seed, numRuns: perms },
  )
  const obsEd = edivisive1dExact(diffs)
  const obsCu = cusumPlusStat(diffs)
  let geEd = 0
  let geCu = 0
  for (const blockStarts of permStarts) {
    const permuted: Array<number> = []
    for (const start of blockStarts) {
      const take = Math.min(bs, n - permuted.length)
      for (let j = 0; j < take; j++) {
        permuted.push(diffs[(start + j) % n]!)
      }
    }
    if (edivisive1dExact(permuted).stat >= obsEd.stat) geEd++
    if (cusumPlusStat(permuted) >= obsCu) geCu++
  }
  return {
    tau: obsEd.tau,
    edStat: obsEd.stat,
    pEdivisive: (geEd + 1) / (perms + 1),
    cusumStat: obsCu,
    pCusum: (geCu + 1) / (perms + 1),
  }
}

export function holmBonferroni(pValues: ReadonlyArray<number>): Array<number> {
  const m = pValues.length
  const order = pValues
    .map((_, i) => i)
    .sort((a, b) => pValues[a]! - pValues[b]!)
  const adjusted = pValues.slice()
  let running = 0
  for (const [rank, idx] of order.entries()) {
    running = Math.min(1, Math.max(running, pValues[idx]! * (m - rank)))
    adjusted[idx] = running
  }
  return adjusted
}

export function theilSenSlope(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): number {
  if (xs.length !== ys.length || xs.length < 2) {
    throw new RangeError(
      `theilSenSlope requires equal-length arrays with at least 2 points`,
    )
  }
  const slopes: Array<number> = []
  for (const [i, xi] of xs.entries()) {
    for (let j = i + 1; j < xs.length; j++) {
      const dx = xs[j]! - xi
      if (dx !== 0) slopes.push((ys[j]! - ys[i]!) / dx)
    }
  }
  if (slopes.length === 0) {
    throw new RangeError(`theilSenSlope requires at least 2 distinct x values`)
  }
  return medianSorted(sortedCopy(slopes))
}

export function classifyDivergences(
  input: DivergenceInput,
): Array<DivergenceFlag> {
  // The 0.45 and 0.35 slope gaps are our calibration (SKILL.md, from the
  // Immer and Redact runs), not published thresholds: a log-log slope is
  // noisy to about ±0.2 over a 3–4 point ladder.
  const flags: Array<DivergenceFlag> = []
  if (input.bWork !== null && input.bWall !== null) {
    if (input.bWork === 0 && input.bWall > 0.45) {
      flags.push(`UNCOUNTED_INTERNAL_SCAN`)
    } else if (
      input.bWork !== 0 &&
      Math.abs(input.bWork - input.bWall) > 0.35
    ) {
      flags.push(`WORK_WALL_DIV`)
    }
  }
  if (
    input.isCold &&
    input.bWork === 0 &&
    input.maxWork !== null &&
    input.maxWork <= 2
  ) {
    flags.push(`SUSPECT_COLD_CACHE_HIT`)
  }
  if (
    input.bAlloc !== null &&
    input.bWork !== null &&
    input.bAlloc - input.bWork > 0.35
  ) {
    flags.push(`HIDDEN_CLONE`)
  }
  if (
    input.bBlocks !== null &&
    ((input.bWall !== null && input.bWall - input.bBlocks > 0.35) ||
      (input.bAlloc !== null && input.bAlloc - input.bBlocks > 0.35))
  ) {
    flags.push(`CPP_BUILTIN_DIV`)
  }
  return flags
}

export function fanovaPairwise(
  cells: ReadonlyArray<FactorialCell>,
  factorNames: ReadonlyArray<string>,
): PairwiseFanovaResult {
  const n = cells.length
  const grandMean = cells.reduce((s, c) => s + c.value, 0) / n
  const ssTotal = cells.reduce((s, c) => s + (c.value - grandMean) ** 2, 0)

  const mainMeans = new Map<
    string,
    Map<string | boolean | number, { sum: number; count: number }>
  >()
  const mainEffects: Record<string, number> = {}

  for (const name of factorNames) {
    const groups = new Map<
      string | boolean | number,
      { sum: number; count: number }
    >()
    for (const cell of cells) {
      const level = cell.factors[name]!
      const entry = groups.get(level) ?? { sum: 0, count: 0 }
      entry.sum += cell.value
      entry.count++
      groups.set(level, entry)
    }
    mainMeans.set(name, groups)
    let ssMain = 0
    for (const { sum, count } of groups.values()) {
      ssMain += count * (sum / count - grandMean) ** 2
    }
    mainEffects[name] = ssTotal > 0 ? ssMain / ssTotal : 0
  }

  const pairwiseInteractions: Record<string, number> = {}
  for (const [i, fA] of factorNames.entries()) {
    for (let j = i + 1; j < factorNames.length; j++) {
      const fB = factorNames[j]!
      const groupsA = mainMeans.get(fA)!
      const groupsB = mainMeans.get(fB)!
      const pairGroups = new Map<
        string,
        {
          a: string | boolean | number
          b: string | boolean | number
          sum: number
          count: number
        }
      >()
      for (const cell of cells) {
        const a = cell.factors[fA]!
        const b = cell.factors[fB]!
        const key = `${typeof a}:${String(a)}\0${typeof b}:${String(b)}`
        const entry = pairGroups.get(key) ?? { a, b, sum: 0, count: 0 }
        entry.sum += cell.value
        entry.count++
        pairGroups.set(key, entry)
      }
      let ssInter = 0
      for (const { a, b, sum, count } of pairGroups.values()) {
        const meanAB = sum / count
        const gA = groupsA.get(a)!
        const gB = groupsB.get(b)!
        const effect =
          meanAB - gA.sum / gA.count - gB.sum / gB.count + grandMean
        ssInter += count * effect * effect
      }
      pairwiseInteractions[`${fA}*${fB}`] = ssTotal > 0 ? ssInter / ssTotal : 0
    }
  }

  return { mainEffects, pairwiseInteractions }
}

/**
 * Categorical PRIM: peel the factor level whose removal most raises the bad
 * density, until the box is all bad. `minSupport` (Friedman & Fisher 1999,
 * their β₀) is the share of all cells a box must keep; a peel below it is
 * not taken. 0 peels to density 1, as a crash box needs.
 */
export function primBumpHunt<TCell extends FactorialCell>(
  cells: ReadonlyArray<TCell>,
  isBad: (cell: TCell) => boolean,
  featureNames: ReadonlyArray<string>,
  minSupport = 0,
): PrimBoxResult {
  const totalBad = cells.filter(isBad).length
  if (totalBad === 0) {
    return {
      rules: [],
      matchedCount: cells.length,
      badMatchedCount: 0,
      density: 0,
      coverage: 0,
    }
  }

  let current = [...cells]
  let currentBad = totalBad
  let currentDensity = currentBad / current.length
  const excludedByFeature = new Map<string, Array<string | boolean | number>>()

  while (currentDensity < 1) {
    let best: {
      feature: string
      level: string | boolean | number
      next: Array<TCell>
      bad: number
      density: number
    } | null = null

    for (const feature of featureNames) {
      const levels = new Set(current.map((c) => c.factors[feature]!))
      for (const level of levels) {
        const next = current.filter((c) => c.factors[feature] !== level)
        if (next.length < minSupport * cells.length) continue
        const nextBad = next.filter(isBad).length
        const nextDensity = nextBad / next.length
        if (nextDensity > (best ? best.density : currentDensity)) {
          best = { feature, level, next, bad: nextBad, density: nextDensity }
        }
      }
    }

    if (best === null) break
    const list = excludedByFeature.get(best.feature) ?? []
    list.push(best.level)
    excludedByFeature.set(best.feature, list)
    current = best.next
    currentBad = best.bad
    currentDensity = best.density
  }

  const rules: Array<PrimRule> = []
  for (const [feature, excluded] of excludedByFeature) {
    rules.push({ feature, excluded })
  }
  return {
    rules,
    matchedCount: current.length,
    badMatchedCount: currentBad,
    density: currentDensity,
    coverage: currentBad / totalBad,
  }
}

export function dolanMoreProfile(
  variants: ReadonlyArray<string>,
  cells: ReadonlyArray<DolanMoreCell>,
  taus: ReadonlyArray<number>,
): DolanMoreProfile {
  const bests = cells.map((cell) => {
    let best = Number.POSITIVE_INFINITY
    for (const v of variants) {
      const cost = cell.costs[v]
      if (cost !== null && cost !== undefined) best = Math.min(best, cost)
    }
    return best
  })
  const curves: Record<string, Array<number>> = {}
  for (const v of variants) {
    curves[v] = taus.map((tau) => {
      let within = 0
      for (const [i, cell] of cells.entries()) {
        const cost = cell.costs[v]
        const best = bests[i]!
        if (
          cost !== null &&
          cost !== undefined &&
          Number.isFinite(best) &&
          cost <= tau * best
        ) {
          within++
        }
      }
      return within / cells.length
    })
  }
  return { taus: [...taus], curves }
}

// ============================================================================
// Barrett 4-Way Warmup Classifier, trend-prof Block Clustering,
// PerfFuzz Frontier, Open Metamorphic Law Algebra, and Compact Agent Digest
// ============================================================================
export type WarmupRegime = `flat` | `warmup` | `slowdown` | `no-steady-state`

export interface WarmupClassification {
  readonly regime: WarmupRegime
  readonly headMean: number
  readonly tailMean: number
  readonly tailCv: number
}

export interface CoScalingBlockInput {
  readonly loc: string
  readonly fnName: string
  readonly b: number
  readonly maxCount: number
}

export interface CoScalingBlockCluster {
  readonly slopeBand: number
  readonly representative: CoScalingBlockInput
  readonly members: ReadonlyArray<CoScalingBlockInput>
}

export interface PerfFuzzFrontierEntry<T> {
  readonly maxCount: number
  readonly input: T
}

export type MetamorphicLawSpec =
  | {
      readonly id: string
      readonly kind: `order`
      readonly lhs: number
      readonly rhs: number
      readonly tolerance?: number
    }
  | {
      readonly id: string
      readonly kind: `symmetry`
      readonly left: number
      readonly right: number
      readonly tolerance?: number
    }
  | {
      readonly id: string
      readonly kind: `invariance`
      readonly baseline: number
      readonly perturbed: number
      readonly absTolerance?: number
    }
  | {
      readonly id: string
      readonly kind: `scaling`
      readonly sizes: ReadonlyArray<number>
      readonly costs: ReadonlyArray<number>
      readonly maxExponent: number
    }
  | {
      readonly id: string
      readonly kind: `exact`
      readonly left: unknown
      readonly right: unknown
    }
  | {
      readonly id: string
      readonly kind: `custom`
      readonly evaluate: () => { readonly ok: boolean; readonly detail: string }
    }

export interface MetamorphicVerdict {
  readonly id: string
  readonly status: `pass` | `violated`
  readonly detail: string
}

export interface MetamorphicSuiteResult {
  readonly ok: boolean
  readonly passedCount: number
  readonly violated: ReadonlyArray<MetamorphicVerdict>
  readonly all: ReadonlyArray<MetamorphicVerdict>
}

export function classifyWarmupRegime(
  samples: ReadonlyArray<number>,
): WarmupClassification {
  if (samples.length < 4) {
    throw new RangeError(`classifyWarmupRegime requires at least 4 samples`)
  }
  for (const v of samples) {
    if (!Number.isFinite(v)) {
      throw new RangeError(`classifyWarmupRegime requires finite samples`)
    }
  }
  const mid = Math.floor(samples.length / 2)
  const head = samples.slice(0, mid)
  const tail = samples.slice(mid)
  const mean = (arr: ReadonlyArray<number>) =>
    arr.reduce((s, v) => s + v, 0) / arr.length
  const headMean = mean(head)
  const tailMean = mean(tail)
  const tailVar =
    tail.reduce((s, v) => s + (v - tailMean) ** 2, 0) / tail.length
  const tailCv = tailMean > 0 ? Math.sqrt(tailVar) / tailMean : 0
  let regime: WarmupRegime = `flat`
  if (tailCv > 0.25) {
    regime = `no-steady-state`
  } else if (headMean > 0 && (headMean - tailMean) / headMean > 0.15) {
    regime = `warmup`
  } else if (
    (headMean === 0 && tailMean > 0) ||
    (headMean > 0 && (tailMean - headMean) / headMean > 0.15)
  ) {
    regime = `slowdown`
  }
  return { regime, headMean, tailMean, tailCv }
}

export function clusterCoScalingBlocks(
  blocks: ReadonlyArray<CoScalingBlockInput>,
  bandWidth = 0.25,
): Array<CoScalingBlockCluster> {
  const byBand = new Map<number, Array<CoScalingBlockInput>>()
  for (const blk of blocks) {
    const band = Math.round(blk.b / bandWidth) * bandWidth
    const list = byBand.get(band) ?? []
    list.push(blk)
    byBand.set(band, list)
  }
  const clusters: Array<CoScalingBlockCluster> = []
  for (const [slopeBand, members] of byBand.entries()) {
    const sorted = [...members].sort(
      (a, b) => b.maxCount - a.maxCount || a.loc.localeCompare(b.loc),
    )
    clusters.push({
      slopeBand,
      representative: sorted[0]!,
      members: sorted,
    })
  }
  return clusters.sort(
    (a, b) =>
      b.slopeBand - a.slopeBand ||
      b.representative.maxCount - a.representative.maxCount,
  )
}

export function updatePerfFuzzFrontier<T>(
  frontier: Map<string, PerfFuzzFrontierEntry<T>>,
  rangeCounts: Readonly<Record<string, number>>,
  input: T,
): Array<string> {
  const updated: Array<string> = []
  for (const [rangeId, count] of Object.entries(rangeCounts)) {
    if (!Number.isFinite(count) || count <= 0) continue
    const prev = frontier.get(rangeId)
    if (!prev || count > prev.maxCount) {
      frontier.set(rangeId, { maxCount: count, input })
      updated.push(rangeId)
    }
  }
  return updated.sort((a, b) => a.localeCompare(b))
}

function deepEqualValues(
  a: unknown,
  b: unknown,
  seen = new WeakMap<object, WeakSet<object>>(),
): boolean {
  if (Object.is(a, b)) return true
  if (
    typeof a !== `object` ||
    typeof b !== `object` ||
    a === null ||
    b === null
  ) {
    return false
  }
  let seenForA = seen.get(a)
  if (seenForA?.has(b)) return true
  if (!seenForA) {
    seenForA = new WeakSet<object>()
    seen.set(a, seenForA)
  }
  seenForA.add(b)
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false
    }
    return a.every((v, idx) => deepEqualValues(v, b[idx], seen))
  }
  if (a instanceof Date && b instanceof Date) {
    return Object.is(a.getTime(), b.getTime())
  }
  if (a instanceof RegExp && b instanceof RegExp) {
    return a.source === b.source && a.flags === b.flags
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false
    for (const [k, v] of a.entries()) {
      if (!b.has(k) || !deepEqualValues(v, b.get(k), seen)) return false
    }
    return true
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false
    for (const v of a.values()) {
      if (!b.has(v)) return false
    }
    return true
  }
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const k of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false
    if (
      !deepEqualValues(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k],
        seen,
      )
    ) {
      return false
    }
  }
  return true
}

export function evaluateMetamorphicLaw(
  law: MetamorphicLawSpec,
): MetamorphicVerdict {
  switch (law.kind) {
    case `order`: {
      const tol = law.tolerance ?? 1
      const ok =
        Number.isFinite(law.lhs) &&
        Number.isFinite(law.rhs) &&
        law.lhs <= law.rhs * tol
      return {
        id: law.id,
        status: ok ? `pass` : `violated`,
        detail: `${law.lhs} <= ${law.rhs} * ${tol}`,
      }
    }
    case `symmetry`: {
      const tol = law.tolerance ?? 1.25
      if (!Number.isFinite(law.left) || !Number.isFinite(law.right)) {
        return { id: law.id, status: `violated`, detail: `non-finite operands` }
      }
      if (law.left < 0 || law.right < 0) {
        const ok = law.left === law.right
        return {
          id: law.id,
          status: ok ? `pass` : `violated`,
          detail: `negative symmetry operands (${law.left}, ${law.right})`,
        }
      }
      const hi = Math.max(law.left, law.right)
      const lo = Math.min(law.left, law.right)
      const ratio =
        lo === 0 ? (hi === 0 ? 1 : Number.POSITIVE_INFINITY) : hi / lo
      const ok = ratio <= tol
      return {
        id: law.id,
        status: ok ? `pass` : `violated`,
        detail: `ratio ${ratio.toFixed(2)}x (limit ${tol}x)`,
      }
    }
    case `invariance`: {
      const tol = law.absTolerance ?? 0
      const diff = Math.abs(law.perturbed - law.baseline)
      const ok = Number.isFinite(diff) && diff <= tol
      return {
        id: law.id,
        status: ok ? `pass` : `violated`,
        detail: `|${law.perturbed} - ${law.baseline}| = ${diff} (limit ${tol})`,
      }
    }
    case `scaling`: {
      if (
        law.sizes.length < 2 ||
        law.sizes.length !== law.costs.length ||
        law.sizes.some((s) => !Number.isFinite(s) || s <= 0) ||
        law.costs.some((c) => !Number.isFinite(c) || c <= 0)
      ) {
        throw new RangeError(
          `scaling metamorphic law requires >= 2 paired finite positive sizes and costs`,
        )
      }
      const xs = law.sizes.map((s) => Math.log(s))
      const ys = law.costs.map((c) => Math.log(c))
      const slope = theilSenSlope(xs, ys)
      const ok = slope <= law.maxExponent
      return {
        id: law.id,
        status: ok ? `pass` : `violated`,
        detail: `slope b=${slope.toFixed(2)} (limit ${law.maxExponent})`,
      }
    }
    case `exact`: {
      const ok = deepEqualValues(law.left, law.right)
      return {
        id: law.id,
        status: ok ? `pass` : `violated`,
        detail: ok ? `exact match` : `mismatch`,
      }
    }
    case `custom`: {
      const res = law.evaluate()
      return {
        id: law.id,
        status: res.ok ? `pass` : `violated`,
        detail: res.detail,
      }
    }
  }
}

export function evaluateMetamorphicSuite(
  laws: ReadonlyArray<MetamorphicLawSpec>,
): MetamorphicSuiteResult {
  const all = laws.map(evaluateMetamorphicLaw)
  const violated = all.filter((v) => v.status === `violated`)
  return {
    ok: violated.length === 0,
    passedCount: all.length - violated.length,
    violated,
    all,
  }
}

export interface TwinOutcomeSnapshot {
  readonly value?: unknown
  readonly text?: string
  readonly html?: string
  readonly threw?: boolean
  readonly errorName?: string
}

export interface TwinOutcomeCase {
  readonly id: string
  readonly category?: string
  readonly subject: TwinOutcomeSnapshot
  readonly twin: TwinOutcomeSnapshot
}

export type TwinDivergenceKind =
  `throw-mismatch` | `value-mismatch` | `dom-mismatch` | `html-only-diff`

export interface TwinDivergence {
  readonly id: string
  readonly category: string
  readonly kind: TwinDivergenceKind
  readonly subject: TwinOutcomeSnapshot
  readonly twin: TwinOutcomeSnapshot
}

export interface TwinComparisonSummary {
  readonly total: number
  readonly matched: number
  readonly divergences: ReadonlyArray<TwinDivergence>
  readonly byKind: Readonly<Record<TwinDivergenceKind, number>>
}

export function compareTwinOutcomes(
  cases: ReadonlyArray<TwinOutcomeCase>,
): TwinComparisonSummary {
  const byKind: Record<TwinDivergenceKind, number> = {
    'throw-mismatch': 0,
    'value-mismatch': 0,
    'dom-mismatch': 0,
    'html-only-diff': 0,
  }
  const divergences: Array<TwinDivergence> = []
  for (const c of cases) {
    let kind: TwinDivergenceKind | null = null
    if (
      Boolean(c.subject.threw) !== Boolean(c.twin.threw) ||
      (c.subject.threw &&
        c.twin.threw &&
        c.subject.errorName !== undefined &&
        c.twin.errorName !== undefined &&
        c.subject.errorName !== c.twin.errorName)
    ) {
      kind = `throw-mismatch`
    } else if (!deepEqualValues(c.subject.value, c.twin.value)) {
      kind = `value-mismatch`
    } else if (c.subject.text !== c.twin.text) {
      kind = `dom-mismatch`
    } else if (c.subject.html !== c.twin.html) {
      kind = `html-only-diff`
    }
    if (kind !== null) {
      byKind[kind]++
      divergences.push({
        id: c.id,
        category: c.category ?? `general`,
        kind,
        subject: c.subject,
        twin: c.twin,
      })
    }
  }
  return {
    total: cases.length,
    matched: cases.length - divergences.length,
    divergences,
    byKind,
  }
}
