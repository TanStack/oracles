/**
 * This oracle owns how Pass 0 turns per-size block counts into the ranked
 * scaling findings an agent reads, checked on the `Pass0Result` that
 * `analyzePass0Workload` returns and on the `path:line:col` that
 * `formatCoverageLocation` gives. It owns `src/perf-run-pass0.ts`.
 *
 * ```ts
 * analyzePass0Workload({ sizes: [16, 64, 256, 1024], rawSnapshots }, resolveLoc)
 * // → topSuperLinear: blocks with b ≥ 1.35, steepest first
 * // → topLogLinear: 1.12 ≤ b < 1.35; topLinear: 0.75 ≤ b < 1.12
 * // → maxObserved: the steepest valid fit of any block, listed or not
 * formatCoverageLocation('dist/x.mjs', text, offset, map) // → 'src/x.ts:4:1' at a segment start
 * formatCoverageLocation('dist/x.mjs', text, offset, null) // → 'dist/x.mjs:line:col', both 1-based
 * ```
 *
 * The hook: a block run `c·N²` times and one run `N²` times have the same
 * slope, so slope alone cannot order them; and a block that starts exactly
 * at a source-map segment must name that segment, not the one before it.
 *
 * A block's slope b is the least-squares slope of log(count) against
 * log(N) over the workload sizes. A block counts only when it ran at the
 * largest size and at least three sizes are positive. The bands are the
 * runner's classification. In the super-linear and log-linear bands,
 * steeper blocks come first and a tie goes to the block that ran more often
 * at the largest size. Linear blocks all scale alike, so the linear list
 * puts the block with the most calls per element first, even ahead of a
 * steeper one that runs once per element. Each list keeps its first five,
 * and every listed block reports its calls per element.
 *
 * The model plants each block as an exact count law over sizes 16, 64, 256
 * and 1024: N^0.5, N, N·log2 N, N^1.5 or N², each times a constant, plus
 * constant blocks and blocks that stop running at the largest size. It
 * derives each class's slope from the sizes with its own least-squares
 * computation. A constant factor never changes a slope, so ties are exact.
 * The driver builds one coverage snapshot per size, with every block present
 * in every snapshot, and resolves a block's location to `url@offset` so the
 * location the model predicts comes straight from the plan.
 *
 * Limits: blocks are disjoint function ranges, so range inheritance
 * (`lookupInheritedCount`) is judged by the perf-scanner-core oracle. The
 * clustering of co-scaling blocks is judged by the perf-analyzer oracle;
 * this oracle checks only that every finding is a cluster member.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import {
  analyzePass0Workload,
  formatCoverageLocation,
} from '../src/perf-run-pass0'
import type { Observation } from '../src/oracle-property'
import type { DecodedSourceMap } from '../src/perf-scanner-core'

const AUTHORITY = `Pass 0 classification in skills/oracles-performance/SKILL.md (Pass 0 pinpoints O(N), O(N log N), O(N²) work to src:line:col); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17: design-grammar form C moves this analysis into a pure module with its own oracle, and linear blocks are ranked and reported by calls per element`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: scaling classification and ranking
// ============================================================================

const SIZES = [16, 64, 256, 1024] as const

type GrowthClass =
  `sqrt` | `affine` | `linear` | `nlogn` | `n1_5` | `n2` | `const` | `stops`

const GROWTH: Record<GrowthClass, (n: number) => number> = {
  sqrt: (n) => Math.sqrt(n),
  affine: (n) => n + 16,
  linear: (n) => n,
  nlogn: (n) => n * Math.log2(n),
  n1_5: (n) => n ** 1.5,
  n2: (n) => n * n,
  const: () => 1,
  stops: (n) => (n === SIZES.at(-1) ? 0 : 1),
}

interface PlantedBlock {
  readonly growth: GrowthClass
  readonly factor: number
}

const blockArb: fc.Arbitrary<PlantedBlock> = fc.record({
  growth: fc.constantFrom<GrowthClass>(
    `sqrt`,
    `affine`,
    `linear`,
    `nlogn`,
    `n1_5`,
    `n2`,
    `const`,
    `stops`,
  ),
  factor: fc.integer({ min: 1, max: 9 }),
})

type BlockPlan = ReadonlyArray<PlantedBlock>

const blockPlanArb: fc.Arbitrary<BlockPlan> = fc.array(blockArb, {
  minLength: 1,
  maxLength: 14,
})

function countsOf(block: PlantedBlock): Array<number> {
  return SIZES.map((n) => Math.round(block.factor * GROWTH[block.growth](n)))
}

/** Least-squares slope of log(y) on log(x): the model's own computation. */
function logLogSlope(ys: ReadonlyArray<number>): number {
  const xs = SIZES.map((n) => Math.log(n))
  const ls = ys.map((y) => Math.log(y))
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ls.reduce((a, b) => a + b, 0) / ls.length
  let num = 0
  let den = 0
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i]! - mx) * (ls[i]! - my)
    den += (xs[i]! - mx) ** 2
  }
  return num / den
}

interface ModelFinding {
  readonly index: number
  readonly loc: string
  readonly b: number
  readonly last: number
}

const locOf = (i: number): string => `file:///w.mjs@${i * 100}`

function predictPass0(plan: BlockPlan) {
  const valid: Array<ModelFinding> = []
  for (const [i, block] of plan.entries()) {
    const counts = countsOf(block)
    if (counts.at(-1)! <= 0) continue
    valid.push({
      index: i,
      loc: locOf(i),
      b: Number(logLogSlope(counts).toFixed(3)),
      last: counts.at(-1)!,
    })
  }
  const order = (a: ModelFinding, z: ModelFinding): number =>
    z.b - a.b || z.last - a.last
  const listed = valid.filter((f) => f.b >= 0.75).sort(order)
  const steepest = [...valid].sort(order)[0]
  return {
    crashed: false,
    maxObserved: steepest ? steepest.loc : null,
    topSuperLinear: listed
      .filter((f) => f.b >= 1.35)
      .slice(0, 5)
      .map((f) => f.loc),
    topLogLinear: listed
      .filter((f) => f.b >= 1.12 && f.b < 1.35)
      .slice(0, 5)
      .map((f) => f.loc),
    // Linear blocks all scale alike, so the one doing the most work per
    // element is the one to read first; a tie goes to the steeper block, then
    // to coverage order.
    topLinear: listed
      .filter((f) => f.b < 1.12)
      .sort((a, z) => z.last - a.last || z.b - a.b || a.index - z.index)
      .slice(0, 5)
      .map((f) => f.loc),
    callsPerElem: [
      ...listed.filter((f) => f.b >= 1.35).slice(0, 5),
      ...listed.filter((f) => f.b >= 1.12 && f.b < 1.35).slice(0, 5),
      ...listed
        .filter((f) => f.b < 1.12)
        .sort((a, z) => z.last - a.last || z.b - a.b || a.index - z.index)
        .slice(0, 5),
    ].map((f) => [f.loc, Number((f.last / SIZES.at(-1)!).toFixed(2))]),
    totalHits: SIZES.map((_, si) =>
      plan.reduce((s, block) => s + countsOf(block)[si]!, 0),
    ),
    findingsInClusters: true,
  }
}

function snapshotsOf(plan: BlockPlan) {
  return SIZES.map((_, si) => [
    {
      url: `file:///w.mjs`,
      functions: plan.map((block, i) => ({
        functionName: `f${i}`,
        ranges: [
          {
            startOffset: i * 100,
            endOffset: i * 100 + 50,
            count: countsOf(block)[si]!,
          },
        ],
      })),
    },
  ])
}

function reachedPass0(plan: BlockPlan): Array<string> {
  const p = predictPass0(plan)
  const st: Array<string> = []
  if (p.topSuperLinear.length > 0) st.push(`super-linear`)
  if (p.topLogLinear.length > 0) st.push(`log-linear`)
  if (p.topLinear.length > 0) st.push(`linear`)
  if (plan.filter((b) => b.growth === `n2`).length >= 2) st.push(`slope-tie`)
  if (
    p.topLinear.length === 5 &&
    plan.filter((b) => b.growth === `linear`).length > 5
  ) {
    st.push(`list-capped`)
  }
  if (plan.some((b) => b.growth === `stops`)) st.push(`stops-at-largest`)
  if (plan.every((b) => b.growth === `sqrt` || b.growth === `const`)) {
    st.push(`nothing-listed`)
  }
  const affineLast = plan
    .filter((b) => b.growth === `affine`)
    .map((b) => countsOf(b).at(-1)!)
  if (
    plan.some(
      (b) =>
        b.growth === `linear` &&
        affineLast.some((last) => last > countsOf(b).at(-1)!),
    )
  ) {
    st.push(`flatter-block-does-more-work`)
  }
  return st
}

oracleProperty({
  id: `perf-run-pass0.classification`,
  owns: [`src/perf-run-pass0.ts#analyzePass0Workload`],
  law: {
    statement: `For every Pass 0 workload, analyzePass0Workload lists each block that ran at the largest size under the band of its log-log least-squares slope (super-linear b ≥ 1.35, log-linear 1.12 ≤ b < 1.35, linear 0.75 ≤ b < 1.12), at most five per band; the super-linear and log-linear lists put the steepest first with ties to the larger final count, the linear list puts the most calls per element first (a tie goes to the steeper block, then coverage order), and every listed block reports callsPerElem, its count at the largest size divided by that size (2 decimals); maxObserved is the steepest valid block of any slope; totalHits sums every block per size; every listed block belongs to a co-scaling cluster.`,
    authority: AUTHORITY,
    limits: `Disjoint function-level ranges only; nested-range inheritance belongs to the perf-scanner-core oracle.`,
  },
  histories: {
    arbitrary: blockPlanArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `super-linear`,
      `log-linear`,
      `linear`,
      `slope-tie`,
      `list-capped`,
      `stops-at-largest`,
      `nothing-listed`,
      `flatter-block-does-more-work`,
    ],
    constructed: [
      {
        name: `every-band`,
        enters: [`super-linear`, `log-linear`, `linear`, `stops-at-largest`],
        build: (base: BlockPlan): BlockPlan => [
          ...base.slice(0, 3),
          { growth: `n1_5`, factor: 2 },
          { growth: `nlogn`, factor: 3 },
          { growth: `linear`, factor: 4 },
          { growth: `stops`, factor: 5 },
        ],
      },
      {
        name: `slope-tie`,
        enters: [`slope-tie`, `super-linear`],
        build: (base: BlockPlan): BlockPlan => [
          { growth: `n2`, factor: 2 },
          ...base.slice(0, 2),
          { growth: `n2`, factor: 7 },
        ],
      },
      {
        name: `list-capped`,
        enters: [`list-capped`, `linear`],
        build: (): BlockPlan =>
          [1, 2, 3, 4, 5, 6, 7].map((factor) => ({
            growth: `linear` as const,
            factor,
          })),
      },
      {
        name: `flatter-block-does-more-work`,
        enters: [`flatter-block-does-more-work`, `linear`],
        build: (base: BlockPlan): BlockPlan => [
          { growth: `linear`, factor: 1 },
          ...base.slice(0, 2),
          { growth: `affine`, factor: 9 },
        ],
      },
      {
        name: `nothing-listed`,
        enters: [`nothing-listed`],
        build: (): BlockPlan => [
          { growth: `sqrt`, factor: 3 },
          { growth: `const`, factor: 9 },
        ],
      },
    ],
  },
  reached: reachedPass0,
  model: (plan) => predictPass0(plan),
  driver: (plan, observe) => {
    try {
      const r = analyzePass0Workload(
        { id: `w`, sizes: SIZES, rawSnapshots: snapshotsOf(plan) },
        (url, offset) => `${url}@${offset}`,
      )
      const clustered = new Set(
        r.blockClusters.flatMap((c) => c.members.map((m) => m.loc)),
      )
      observe(`result`, {
        crashed: false,
        maxObserved: r.maxObserved?.loc ?? null,
        topSuperLinear: r.topSuperLinear.map((f) => f.loc),
        topLogLinear: r.topLogLinear.map((f) => f.loc),
        topLinear: r.topLinear.map((f) => f.loc),
        callsPerElem: [
          ...r.topSuperLinear,
          ...r.topLogLinear,
          ...r.topLinear,
        ].map((f) => [
          f.loc,
          (f as { callsPerElem?: number }).callsPerElem ?? null,
        ]),
        totalHits: [...r.totalHits],
        findingsInClusters: [
          ...r.topSuperLinear,
          ...r.topLogLinear,
          ...r.topLinear,
        ].every((f) => clustered.has(f.loc)),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `pass0-classification`, readResult(trace), expected) ??
    pass,
  calibrations: [
    {
      name: `tie-broken-by-insertion-order`,
      history: { constructed: `slope-tie` },
      law: `pass0-classification`,
      corrupt: (trace) => {
        const cur = readResult<{ topSuperLinear: Array<string> }>(trace)
        return replaceResult({
          ...cur,
          topSuperLinear: [...cur.topSuperLinear].reverse(),
        })
      },
    },
  ],
})

// ============================================================================
// Law 2: coverage locations are 1-based and name the mapping segment
// ============================================================================

interface LocationCase {
  /** Emitted lines, each as its length. */
  readonly lineLengths: ReadonlyArray<number>
  /** Segments start every `stride` columns on each emitted line. */
  readonly stride: number
  /** Which line, and which of its segments, the offset targets (taken modulo). */
  readonly line: number
  readonly segment: number
  /** 0 lands exactly on the segment start; 1 lands one column after it. */
  readonly nudge: 0 | 1
  readonly mapped: boolean
}

const locationCaseArb: fc.Arbitrary<LocationCase> = fc.record({
  lineLengths: fc.array(fc.integer({ min: 4, max: 40 }), {
    minLength: 1,
    maxLength: 5,
  }),
  stride: fc.integer({ min: 2, max: 7 }),
  line: fc.nat({ max: 50 }),
  segment: fc.nat({ max: 50 }),
  nudge: fc.constantFrom<0 | 1>(0, 1),
  mapped: fc.boolean(),
})

/** The targeted line, its segment start columns, and the targeted segment. */
function targetOf(c: LocationCase) {
  const segmentCols = c.lineLengths.map((len) =>
    Array.from({ length: Math.ceil(len / c.stride) }, (_, k) => k * c.stride),
  )
  const line = c.line % c.lineLengths.length
  const segment = c.segment % segmentCols[line]!.length
  return { segmentCols, line, segment }
}

/** Source line/col (1-based) a segment maps to: a pure function of its emitted position. */
function sourceOfSegment(line: number, segIndex: number) {
  return { line: line * 10 + segIndex + 1, col: segIndex * 3 + 1 }
}

function buildLocationInput(c: LocationCase) {
  const { segmentCols, line, segment } = targetOf(c)
  const text = c.lineLengths.map((len) => `x`.repeat(len)).join(`\n`)
  const offsetOfLine = (l: number): number =>
    c.lineLengths.slice(0, l).reduce((s, len) => s + len + 1, 0)
  const col0 = Math.min(
    segmentCols[line]![segment]! + c.nudge,
    c.lineLengths[line]! - 1,
  )
  const map: DecodedSourceMap = {
    sources: [`../src/x.ts`],
    contentLines: [null],
    lines: segmentCols.map((cols, l) =>
      cols.map((col, k) => {
        const src = sourceOfSegment(l, k)
        return [col, 0, src.line - 1, src.col - 1] as const
      }),
    ),
  }
  return {
    text,
    offset: offsetOfLine(line) + col0,
    col0,
    line,
    segmentCols,
    map,
  }
}

function predictLocation(c: LocationCase) {
  const { col0, line, segmentCols } = buildLocationInput(c)
  if (!c.mapped) {
    return { crashed: false, loc: `dist/x.mjs:${line + 1}:${col0 + 1}` }
  }
  // The segment that covers the column: the last one starting at or before it.
  const cols = segmentCols[line]!
  let k = 0
  for (let j = 0; j < cols.length; j++) if (cols[j]! <= col0) k = j
  const src = sourceOfSegment(line, k)
  return { crashed: false, loc: `src/x.ts:${src.line}:${src.col}` }
}

oracleProperty({
  id: `perf-run-pass0.coverage-location`,
  owns: [
    `src/perf-run-pass0.ts#locateOffset`,
    `src/perf-run-pass0.ts#formatCoverageLocation`,
  ],
  law: {
    statement: `For every offset in an emitted script, formatCoverageLocation gives path:line:col with a 1-based line and column; with a source map it names the source position of the segment covering that column (the last segment starting at or before it), so an offset exactly at a segment start names that segment; without one it names the emitted position.`,
    authority: `skills/oracles-performance/SKILL.md, Pass 0: work is pinpointed to original src/...:line:col; resolveMappedLocation's 1-based contract (src/perf-scanner-core.ts)`,
    limits: `Single-source maps with leading ../ segments stripped; multi-line offsets past the text end are clamped by construction.`,
  },
  histories: {
    arbitrary: locationCaseArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [`segment-start`, `mid-segment`, `unmapped`, `column-one`],
    constructed: [
      {
        name: `segment-start`,
        enters: [`segment-start`],
        build: (base: LocationCase): LocationCase => ({
          ...base,
          nudge: 0,
          mapped: true,
        }),
      },
      {
        name: `column-one`,
        enters: [`column-one`, `segment-start`],
        build: (base: LocationCase): LocationCase => ({
          ...base,
          segment: 0,
          nudge: 0,
          mapped: true,
        }),
      },
      {
        name: `mid-segment`,
        enters: [`mid-segment`],
        build: (base: LocationCase): LocationCase => ({
          ...base,
          segment: 0,
          nudge: 1,
          mapped: true,
        }),
      },
      {
        name: `unmapped`,
        enters: [`unmapped`],
        build: (base: LocationCase): LocationCase => ({
          ...base,
          mapped: false,
        }),
      },
    ],
  },
  reached: (c) => {
    const st: Array<string> = []
    if (!c.mapped) st.push(`unmapped`)
    else if (c.nudge === 0) st.push(`segment-start`)
    else st.push(`mid-segment`)
    if (c.mapped && c.nudge === 0 && targetOf(c).segment === 0) {
      st.push(`column-one`)
    }
    return st
  },
  model: (c) => predictLocation(c),
  driver: (c, observe) => {
    const { text, offset, map } = buildLocationInput(c)
    try {
      observe(`result`, {
        crashed: false,
        loc: formatCoverageLocation(
          `dist/x.mjs`,
          text,
          offset,
          c.mapped ? map : null,
        ),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_c, trace, expected) =>
    differs(`result`, `coverage-location`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `zero-based-column`,
      history: { constructed: `unmapped` },
      law: `coverage-location`,
      corrupt: (trace) => {
        const cur = readResult<{ loc: string }>(trace)
        return replaceResult({
          ...cur,
          loc: cur.loc.replace(
            /:(\d+)$/,
            (_m, n: string) => `:${Number(n) - 1}`,
          ),
        })
      },
    },
  ],
})
