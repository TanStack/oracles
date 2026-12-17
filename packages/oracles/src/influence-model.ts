export type FeatureValue = number | boolean

export type FeatureVector = Readonly<Record<string, FeatureValue>>

export interface InfluenceSample {
  readonly features: FeatureVector
  readonly target: number
}

export interface InfluenceFitOptions {
  readonly featureNames: ReadonlyArray<string>
  readonly includeInteractions?: boolean
  readonly includeSquares?: boolean
  readonly lambda?: number
}

export interface InfluenceTerm {
  readonly term: string
  readonly weight: number
}

export interface InfluenceResidual {
  readonly index: number
  readonly observed: number
  readonly predicted: number
  readonly residual: number
  readonly absResidual: number
}

export interface InfluencePrediction {
  readonly predicted: number
  readonly uncertainty: number
}

export interface InfluenceModel {
  readonly featureNames: ReadonlyArray<string>
  readonly termNames: ReadonlyArray<string>
  readonly weights: Readonly<Record<string, number>>
  readonly standardErrors: Readonly<Record<string, number>>
  readonly underdetermined: boolean
  readonly topTerms: ReadonlyArray<InfluenceTerm>
  readonly r2: number
  readonly rmse: number
  readonly worstResiduals: ReadonlyArray<InfluenceResidual>
  readonly predict: (features: FeatureVector) => InfluencePrediction
}

export interface AcquisitionOptions {
  readonly count: number
  readonly mode?: `violation` | `uncertainty` | `combined`
  readonly violationWeight?: number
  readonly uncertaintyWeight?: number
}

export interface ScoredCandidate {
  readonly index: number
  readonly features: FeatureVector
  readonly predicted: number
  readonly uncertainty: number
  readonly score: number
}

export interface InfluenceTermDiff {
  readonly term: string
  readonly before: number
  readonly after: number
  readonly delta: number
  readonly absDelta: number
  readonly standardError: number
  readonly zScore: number
  readonly significant: boolean
}

export interface InfluenceDiffOptions {
  readonly tolerance?: number
  readonly zCritical?: number
}

export interface ScalingCurveInput {
  readonly id: string
  readonly sizes: ReadonlyArray<number>
  readonly costs: ReadonlyArray<number>
}

export interface ScalingCurveCluster {
  readonly clusterId: number
  readonly meanSlope: number
  readonly members: ReadonlyArray<{
    readonly id: string
    readonly slope: number
    readonly intercept: number
  }>
}

export interface DecisionTreeSample {
  readonly features: FeatureVector
  readonly label: string
}

export interface DecisionTreeRule {
  readonly label: string
  readonly conditions: ReadonlyArray<string>
  readonly support: number
  readonly purity: number
}

export interface DecisionTreeModel {
  readonly rules: ReadonlyArray<DecisionTreeRule>
  readonly predict: (features: FeatureVector) => string
}

export interface InfluenceModelDiff {
  readonly terms: ReadonlyArray<InfluenceTermDiff>
  readonly improved: ReadonlyArray<InfluenceTermDiff>
  readonly regressed: ReadonlyArray<InfluenceTermDiff>
}

function toNumeric(v: FeatureValue | undefined): number {
  if (typeof v === `boolean`) return v ? 1 : 0
  if (typeof v === `number` && Number.isFinite(v)) return v
  return 0
}

function buildTermNames(
  names: ReadonlyArray<string>,
  includeInteractions: boolean,
  squareNames: ReadonlyArray<string>,
): Array<string> {
  const terms: Array<string> = [`__intercept__`, ...names]
  if (includeInteractions) {
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        terms.push(`${names[i]}*${names[j]}`)
      }
    }
  }
  for (const name of squareNames) terms.push(`${name}^2`)
  return terms
}

function expandRow(
  features: FeatureVector,
  names: ReadonlyArray<string>,
  includeInteractions: boolean,
  squareIndices: ReadonlyArray<number>,
): Array<number> {
  const vals = names.map((n) => toNumeric(features[n]))
  const row: Array<number> = [1, ...vals]
  if (includeInteractions) {
    for (let i = 0; i < vals.length; i++) {
      for (let j = i + 1; j < vals.length; j++) {
        row.push(vals[i]! * vals[j]!)
      }
    }
  }
  for (const idx of squareIndices) {
    const v = vals[idx]!
    row.push(v * v)
  }
  return row
}

function invertMatrix(
  matrix: ReadonlyArray<ReadonlyArray<number>>,
): Array<Array<number>> {
  const d = matrix.length
  const aug: Array<Array<number>> = matrix.map((row, i) => [
    ...row,
    ...Array.from({ length: d }, (_, j) => (i === j ? 1 : 0)),
  ])
  for (let col = 0; col < d; col++) {
    let pivot = col
    let maxAbs = Math.abs(aug[col]![col]!)
    for (let r = col + 1; r < d; r++) {
      const a = Math.abs(aug[r]![col]!)
      if (a > maxAbs) {
        maxAbs = a
        pivot = r
      }
    }
    if (pivot !== col) {
      const tmp = aug[col]!
      aug[col] = aug[pivot]!
      aug[pivot] = tmp
    }
    const diag = aug[col]![col]!
    if (!Number.isFinite(diag) || Math.abs(diag) <= 1e-15) {
      throw new RangeError(
        `Matrix is singular or ill-conditioned at pivot ${col}`,
      )
    }
    for (let c = 0; c < 2 * d; c++) aug[col]![c] = aug[col]![c]! / diag
    for (let r = 0; r < d; r++) {
      if (r === col) continue
      const factor = aug[r]![col]!
      if (factor === 0) continue
      for (let c = 0; c < 2 * d; c++) {
        aug[r]![c] = aug[r]![c]! - factor * aug[col]![c]!
      }
    }
  }
  return aug.map((row) => row.slice(d))
}

export function fitInfluenceModel(
  samples: ReadonlyArray<InfluenceSample>,
  options: InfluenceFitOptions,
): InfluenceModel {
  // Ridge penalty (Hoerl & Kennard 1970). Their λ is chosen from the data
  // (ridge trace); this fixed 1e-4 on unscaled 0/1 features only keeps the
  // normal equations invertible, and is our calibration.
  const lambda = options.lambda ?? 1e-4
  const includeInteractions = options.includeInteractions ?? true
  const includeSquares = options.includeSquares ?? false
  const featureNames = [...new Set(options.featureNames)].sort((a, b) =>
    a.localeCompare(b),
  )
  if (
    samples.length === 0 ||
    featureNames.length === 0 ||
    !Number.isFinite(lambda) ||
    lambda <= 0
  ) {
    throw new RangeError(
      `fitInfluenceModel requires non-empty samples, non-empty featureNames, and lambda > 0`,
    )
  }
  for (const s of samples) {
    if (!Number.isFinite(s.target)) {
      throw new RangeError(`fitInfluenceModel requires finite sample targets`)
    }
    for (const name of featureNames) {
      const raw = s.features[name]
      if (typeof raw === `number` && !Number.isFinite(raw)) {
        throw new RangeError(
          `fitInfluenceModel requires finite numeric feature values`,
        )
      }
    }
  }

  // Only add quadratic terms for non-binary numeric features (for 0/1 flags, x^2 === x is collinear!)
  const squareIndices: Array<number> = []
  const squareNames: Array<string> = []
  if (includeSquares) {
    for (let i = 0; i < featureNames.length; i++) {
      const name = featureNames[i]!
      const isNonBinary = samples.some((s) => {
        const v = toNumeric(s.features[name])
        return v !== 0 && v !== 1
      })
      if (isNonBinary) {
        squareIndices.push(i)
        squareNames.push(name)
      }
    }
  }

  const termNames = buildTermNames(
    featureNames,
    includeInteractions,
    squareNames,
  )
  const p = termNames.length
  const X = samples.map((s) =>
    expandRow(s.features, featureNames, includeInteractions, squareIndices),
  )

  // Normal equations: (X^T X + lambda * I_no_intercept) w = X^T y
  const gram: Array<Array<number>> = Array.from({ length: p }, () =>
    new Array<number>(p).fill(0),
  )
  const xty = new Array<number>(p).fill(0)
  for (let i = 0; i < samples.length; i++) {
    const row = X[i]!
    const y = samples[i]!.target
    for (let a = 0; a < p; a++) {
      xty[a] = xty[a]! + row[a]! * y
      for (let b = a; b < p; b++) {
        gram[a]![b] = gram[a]![b]! + row[a]! * row[b]!
      }
    }
  }
  for (let a = 0; a < p; a++) {
    for (let b = 0; b < a; b++) gram[a]![b] = gram[b]![a]!
    // Small ridge on all terms (tiny 1e-12 floor on intercept for numerical invertibility)
    gram[a]![a] = gram[a]![a]! + (a === 0 ? Math.min(lambda, 1e-12) : lambda)
  }

  const invGram = invertMatrix(gram)
  const wVec = new Array<number>(p).fill(0)
  for (let a = 0; a < p; a++) {
    let s = 0
    for (let b = 0; b < p; b++) s += invGram[a]![b]! * xty[b]!
    wVec[a] = s
  }

  const weights: Record<string, number> = {}
  for (let a = 0; a < p; a++) weights[termNames[a]!] = wVec[a]!
  const topTerms: Array<InfluenceTerm> = termNames
    .slice(1)
    .map((term) => ({ term, weight: weights[term]! }))
    .sort(
      (a, b) =>
        Math.abs(b.weight) - Math.abs(a.weight) || a.term.localeCompare(b.term),
    )

  const predict = (features: FeatureVector): InfluencePrediction => {
    const x = expandRow(
      features,
      featureNames,
      includeInteractions,
      squareIndices,
    )
    let predicted = 0
    for (let a = 0; a < p; a++) predicted += x[a]! * wVec[a]!
    let quad = 0
    for (let a = 0; a < p; a++) {
      let rowSum = 0
      for (let b = 0; b < p; b++) rowSum += invGram[a]![b]! * x[b]!
      quad += x[a]! * rowSum
    }
    return { predicted, uncertainty: Math.sqrt(Math.max(0, quad)) }
  }

  const yMean = samples.reduce((s, sm) => s + sm.target, 0) / samples.length
  let ssRes = 0
  let ssTot = 0
  const residuals: Array<InfluenceResidual> = samples.map((sm, index) => {
    const { predicted } = predict(sm.features)
    const residual = sm.target - predicted
    ssRes += residual * residual
    ssTot += (sm.target - yMean) ** 2
    return {
      index,
      observed: sm.target,
      predicted,
      residual,
      absResidual: Math.abs(residual),
    }
  })
  const allConstY = samples.every((sm) => sm.target === samples[0]!.target)
  const r2 = allConstY ? 1 : 1 - ssRes / ssTot
  const rmse = Math.sqrt(ssRes / samples.length)
  residuals.sort((a, b) => b.absResidual - a.absResidual || a.index - b.index)

  const dof = Math.max(1, samples.length - p)
  const sigmaHat = Math.sqrt(ssRes / dof)
  const standardErrors: Record<string, number> = {}
  for (let a = 0; a < p; a++) {
    standardErrors[termNames[a]!] =
      sigmaHat * Math.sqrt(Math.max(0, invGram[a]![a]!))
  }

  return {
    featureNames,
    termNames,
    weights,
    standardErrors,
    underdetermined: samples.length <= p,
    topTerms,
    r2,
    rmse,
    worstResiduals: residuals,
    predict,
  }
}

function normalizeZ(values: ReadonlyArray<number>): Array<number> {
  const mean = values.reduce((s, v) => s + v, 0) / values.length
  const variance =
    values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
  const sd = Math.sqrt(variance)
  return sd > 0 ? values.map((v) => (v - mean) / sd) : values.map(() => 0)
}

export function selectNextCandidates(
  model: InfluenceModel,
  candidates: ReadonlyArray<FeatureVector>,
  options: AcquisitionOptions,
): Array<ScoredCandidate> {
  if (
    candidates.length === 0 ||
    !Number.isInteger(options.count) ||
    options.count < 1
  ) {
    throw new RangeError(
      `selectNextCandidates requires non-empty candidates and integer count >= 1`,
    )
  }
  const mode = options.mode ?? `combined`
  const vWeight = options.violationWeight ?? 0.6
  const uWeight = options.uncertaintyWeight ?? 0.4
  const preds = candidates.map((f) => model.predict(f))
  const zPred = normalizeZ(preds.map((p) => p.predicted))
  const zUnc = normalizeZ(preds.map((p) => p.uncertainty))

  const scored: Array<ScoredCandidate> = candidates.map((features, index) => {
    const p = preds[index]!
    const score =
      mode === `violation`
        ? p.predicted
        : mode === `uncertainty`
          ? p.uncertainty
          : vWeight * zPred[index]! + uWeight * zUnc[index]!
    return {
      index,
      features,
      predicted: p.predicted,
      uncertainty: p.uncertainty,
      score,
    }
  })

  scored.sort((a, b) => b.score - a.score || a.index - b.index)
  return scored.slice(0, options.count)
}

export function diffInfluenceModels(
  before: InfluenceModel,
  after: InfluenceModel,
  options?: number | InfluenceDiffOptions,
): InfluenceModelDiff {
  const tolerance =
    typeof options === `number` ? options : (options?.tolerance ?? 1e-3)
  const zCritical =
    typeof options === `number` ? 2.0 : (options?.zCritical ?? 2.0)
  if (before.termNames.join(`|`) !== after.termNames.join(`|`)) {
    throw new RangeError(
      `diffInfluenceModels requires models with identical termNames`,
    )
  }
  const terms: Array<InfluenceTermDiff> = before.termNames
    .slice(1)
    .map((term) => {
      const bVal = before.weights[term]!
      const aVal = after.weights[term]!
      const delta = aVal - bVal
      const absDelta = Math.abs(delta)
      const seB = before.standardErrors[term] ?? 0
      const seA = after.standardErrors[term] ?? 0
      const standardError = Math.hypot(seB, seA)
      const zScore =
        standardError > 0
          ? absDelta / standardError
          : absDelta > tolerance
            ? Number.POSITIVE_INFINITY
            : 0
      const threshold = Math.max(tolerance, zCritical * standardError)
      const significant = absDelta > threshold
      return {
        term,
        before: bVal,
        after: aVal,
        delta,
        absDelta,
        standardError,
        zScore,
        significant,
      }
    })
    .sort((a, b) => b.absDelta - a.absDelta || a.term.localeCompare(b.term))

  return {
    terms,
    improved: terms.filter((t) => t.significant && t.delta < 0),
    regressed: terms.filter((t) => t.significant && t.delta > 0),
  }
}

function fitLogLogCurve(
  sizes: ReadonlyArray<number>,
  costs: ReadonlyArray<number>,
): { slope: number; intercept: number } {
  if (sizes.length < 2 || sizes.length !== costs.length) {
    throw new RangeError(
      `clusterScalingCurves requires >= 2 paired positive (size, cost) points per curve`,
    )
  }
  const xs: Array<number> = []
  const ys: Array<number> = []
  for (let i = 0; i < sizes.length; i++) {
    const s = sizes[i]!
    const c = costs[i]!
    if (!Number.isFinite(s) || s <= 0 || !Number.isFinite(c) || c <= 0) {
      throw new RangeError(
        `clusterScalingCurves requires finite positive sizes and costs`,
      )
    }
    xs.push(Math.log(s))
    ys.push(Math.log(c))
  }
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ys.reduce((a, b) => a + b, 0) / ys.length
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i]! - mx
    num += dx * (ys[i]! - my)
    den += dx * dx
  }
  if (den <= 0) {
    throw new RangeError(
      `clusterScalingCurves requires at least 2 distinct sizes per curve`,
    )
  }
  const slope = num / den
  return { slope, intercept: my - slope * mx }
}

export function clusterScalingCurves(
  curves: ReadonlyArray<ScalingCurveInput>,
  // Our calibration: the same slope-noise margin as classifyDivergences.
  maxSlopeDistance = 0.35,
): Array<ScalingCurveCluster> {
  if (curves.length === 0) {
    throw new RangeError(`clusterScalingCurves requires at least 1 curve`)
  }
  type Member = {
    readonly id: string
    readonly slope: number
    readonly intercept: number
  }
  const groups: Array<Array<Member>> = curves.map((c) => [
    { id: c.id, ...fitLogLogCurve(c.sizes, c.costs) },
  ])
  const groupMean = (g: ReadonlyArray<Member>) =>
    g.reduce((s, m) => s + m.slope, 0) / g.length

  while (groups.length > 1) {
    let bestI = -1
    let bestJ = -1
    let bestDist = Number.POSITIVE_INFINITY
    for (let i = 0; i < groups.length; i++) {
      const mi = groupMean(groups[i]!)
      for (let j = i + 1; j < groups.length; j++) {
        const dist = Math.abs(mi - groupMean(groups[j]!))
        if (dist < bestDist) {
          bestDist = dist
          bestI = i
          bestJ = j
        }
      }
    }
    if (bestDist > maxSlopeDistance || bestI < 0) break
    groups[bestI] = [...groups[bestI]!, ...groups[bestJ]!]
    groups.splice(bestJ, 1)
  }

  return groups
    .map((members) => ({
      meanSlope: groupMean(members),
      members: [...members].sort((a, b) => a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => b.meanSlope - a.meanSlope)
    .map((g, clusterId) => ({ clusterId, ...g }))
}

interface CartNode {
  readonly leaf: boolean
  readonly label: string
  readonly support: number
  readonly purity: number
  readonly feature?: string
  readonly threshold?: number
  readonly left?: CartNode
  readonly right?: CartNode
}

function giniAndMajority(samples: ReadonlyArray<DecisionTreeSample>): {
  gini: number
  label: string
  purity: number
} {
  const counts = new Map<string, number>()
  for (const s of samples) counts.set(s.label, (counts.get(s.label) ?? 0) + 1)
  let sumSq = 0
  let bestLabel = ``
  let bestCount = -1
  for (const [label, count] of counts.entries()) {
    const p = count / samples.length
    sumSq += p * p
    if (
      count > bestCount ||
      (count === bestCount && label.localeCompare(bestLabel) < 0)
    ) {
      bestCount = count
      bestLabel = label
    }
  }
  return {
    gini: 1 - sumSq,
    label: bestLabel,
    purity: bestCount / samples.length,
  }
}

export function fitDecisionTree(
  samples: ReadonlyArray<DecisionTreeSample>,
  featureNames: ReadonlyArray<string>,
  options?: { readonly maxDepth?: number; readonly minLeaf?: number },
): DecisionTreeModel {
  if (samples.length === 0 || featureNames.length === 0) {
    throw new RangeError(
      `fitDecisionTree requires non-empty samples and featureNames`,
    )
  }
  const maxDepth = options?.maxDepth ?? 4
  const minLeaf = options?.minLeaf ?? 1
  const sortedNames = [...new Set(featureNames)].sort((a, b) =>
    a.localeCompare(b),
  )

  const build = (
    subset: ReadonlyArray<DecisionTreeSample>,
    depth: number,
  ): CartNode => {
    const { gini, label, purity } = giniAndMajority(subset)
    if (gini === 0 || depth >= maxDepth || subset.length < 2 * minLeaf) {
      return { leaf: true, label, support: subset.length, purity }
    }
    let bestGain = 1e-12
    let bestFeature = ``
    let bestThreshold = 0
    let bestLeft: Array<DecisionTreeSample> = []
    let bestRight: Array<DecisionTreeSample> = []

    for (const feature of sortedNames) {
      const vals = [
        ...new Set(subset.map((s) => toNumeric(s.features[feature]))),
      ].sort((a, b) => a - b)
      for (let i = 0; i < vals.length - 1; i++) {
        const threshold = (vals[i]! + vals[i + 1]!) / 2
        const left: Array<DecisionTreeSample> = []
        const right: Array<DecisionTreeSample> = []
        for (const s of subset) {
          if (toNumeric(s.features[feature]) <= threshold) left.push(s)
          else right.push(s)
        }
        if (left.length < minLeaf || right.length < minLeaf) continue
        const weighted =
          (left.length * giniAndMajority(left).gini +
            right.length * giniAndMajority(right).gini) /
          subset.length
        const gain = gini - weighted
        if (gain > bestGain) {
          bestGain = gain
          bestFeature = feature
          bestThreshold = threshold
          bestLeft = left
          bestRight = right
        }
      }
    }

    if (!bestFeature) {
      return { leaf: true, label, support: subset.length, purity }
    }
    return {
      leaf: false,
      label,
      support: subset.length,
      purity,
      feature: bestFeature,
      threshold: bestThreshold,
      left: build(bestLeft, depth + 1),
      right: build(bestRight, depth + 1),
    }
  }

  const root = build(samples, 0)
  const rules: Array<DecisionTreeRule> = []
  const collectRules = (node: CartNode, conds: ReadonlyArray<string>) => {
    if (node.leaf) {
      rules.push({
        label: node.label,
        conditions: conds,
        support: node.support,
        purity: node.purity,
      })
      return
    }
    collectRules(node.left!, [...conds, `${node.feature} <= ${node.threshold}`])
    collectRules(node.right!, [...conds, `${node.feature} > ${node.threshold}`])
  }
  collectRules(root, [])

  const predict = (features: FeatureVector): string => {
    let cur = root
    while (!cur.leaf) {
      cur =
        toNumeric(features[cur.feature!]) <= cur.threshold!
          ? cur.left!
          : cur.right!
    }
    return cur.label
  }

  return { rules, predict }
}
