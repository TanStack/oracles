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
import { resolve as resolvePath } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import {
  analyzePass0Workload,
  diffPairedArms,
  formatCoverageLocation,
} from '../src/perf-run-pass0'
import { startAnalysis } from '../src/analysis-bridge'
import type { Observation } from '../src/oracle-property'
import type {
  DecodedSourceMap,
  ScalingModelFit,
} from '../src/perf-scanner-core'
import type { Pass0Stats } from '../src/perf-run-pass0'

/** Pass 0's fits and slopes run in the Python analysis package (decision A). */
const analysis = startAnalysis(resolvePath(process.cwd(), `analysis`))
const pyStats: Pass0Stats = {
  fitScalingModelsBatch: (sizes, countsList) =>
    analysis.call(`fitScalingModelsBatch`, sizes, countsList) as Promise<
      ReadonlyArray<ScalingModelFit>
    >,
  theilSenSlope: (xs, ys) =>
    analysis.call(`theilSenSlope`, xs, ys) as Promise<number>,
}

/** Theil-Sen: the median of the pairwise slopes, to 2 decimals. */
function modelTheilSen(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): number {
  const slopes: Array<number> = []
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      if (xs[j] !== xs[i]) slopes.push((ys[j]! - ys[i]!) / (xs[j]! - xs[i]!))
    }
  }
  slopes.sort((a, z) => a - z)
  const m = slopes.length
  const median =
    m % 2 === 1
      ? slopes[(m - 1) / 2]!
      : (slopes[m / 2 - 1]! + slopes[m / 2]!) / 2
  return Number(median.toFixed(2))
}

/** bBlocks: the slope of all block hits, when every size has some. */
function withBBlocks<
  T extends {
    totalHits: ReadonlyArray<number>
    echo: { sizes: ReadonlyArray<number> }
  },
>(r: T): T & { bBlocks: number | null } {
  const ok = r.totalHits.length >= 2 && r.totalHits.every((h) => h > 0)
  return {
    ...r,
    bBlocks: ok
      ? modelTheilSen(
          r.echo.sizes.map((n) => Math.log(n)),
          r.totalHits.map((h) => Math.log(h)),
        )
      : null,
  }
}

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
  | `sqrt`
  | `under075`
  | `at075`
  | `affine`
  | `linear`
  | `at112`
  | `nlogn`
  | `at135`
  | `n1_5`
  | `n2`
  | `const`
  | `stops`

/**
 * Count laws. `atXXX` sit exactly on a band edge: a large constant keeps the
 * rounding of c·N^b from moving the fitted slope off the edge.
 */
const GROWTH: Record<GrowthClass, (n: number) => number> = {
  sqrt: (n) => Math.sqrt(n),
  // Reports as b = 0.750 (3 decimals) though its fitted slope is just below.
  under075: (n) => 1e6 * n ** 0.7497,
  at075: (n) => 1e6 * n ** 0.75,
  affine: (n) => n + 16,
  linear: (n) => n,
  at112: (n) => 1e6 * n ** 1.12,
  nlogn: (n) => n * Math.log2(n),
  at135: (n) => 1e6 * n ** 1.35,
  n1_5: (n) => n ** 1.5,
  n2: (n) => n * n,
  const: () => 1,
  stops: (n) => (n === SIZES.at(-1) ? 0 : 1),
}

interface PlantedBlock {
  readonly growth: GrowthClass
  readonly factor: number
  /** Also reported under a second entry for the same script (V8 can repeat a script). */
  readonly repeated: boolean
  /** Range length in characters; V8 reports ranges shortest first. */
  readonly span: 50 | 80
}

interface Pass0Plan {
  readonly blocks: ReadonlyArray<PlantedBlock>
  readonly desc: string | null
  readonly expectedMaxSlope: number | null
  /** `none`: the worker recorded no snapshot at all. */
  readonly snapshots: `per-size` | `none`
}

const blockArb: fc.Arbitrary<PlantedBlock> = fc.record({
  growth: fc.constantFrom<GrowthClass>(
    `sqrt`,
    `under075`,
    `at075`,
    `affine`,
    `linear`,
    `at112`,
    `nlogn`,
    `at135`,
    `n1_5`,
    `n2`,
    `const`,
    `stops`,
  ),
  factor: fc.integer({ min: 1, max: 9 }),
  repeated: fc.boolean(),
  span: fc.constantFrom<50 | 80>(50, 80),
})

const pass0PlanArb: fc.Arbitrary<Pass0Plan> = fc.record({
  blocks: fc.array(blockArb, { minLength: 1, maxLength: 14 }),
  desc: fc.constantFrom<string | null>(null, `planted blocks`),
  expectedMaxSlope: fc.constantFrom<number | null>(null, 1.25),
  snapshots: fc.constantFrom<`per-size` | `none`>(
    `per-size`,
    `per-size`,
    `none`,
  ),
})

function countsOf(block: PlantedBlock): Array<number> {
  return SIZES.map((n) => Math.round(block.factor * GROWTH[block.growth](n)))
}

/** Least-squares fit of log(y) on log(N): the model's own computation. */
function logLogFit(ys: ReadonlyArray<number>): { slope: number; r2: number } {
  const xs = SIZES.map((n) => Math.log(n))
  const ls = ys.map((y) => Math.log(y))
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length
  const my = ls.reduce((a, b) => a + b, 0) / ls.length
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < xs.length; i++) {
    sxy += (xs[i]! - mx) * (ls[i]! - my)
    sxx += (xs[i]! - mx) ** 2
    syy += (ls[i]! - my) ** 2
  }
  const slope = sxy / sxx
  return { slope, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) }
}

interface ModelFinding {
  readonly index: number
  readonly span: number
  readonly loc: string
  readonly b: number
  readonly bHi: number
  readonly r2: number
  readonly counts: ReadonlyArray<number>
  readonly fnName: string
  readonly callsPerElem: number
}

const locOf = (i: number): string => `file:///w.mjs@${i * 100}`

function findingRecord(f: ModelFinding) {
  return {
    loc: f.loc,
    b: f.b,
    bHi: f.bHi,
    r2: f.r2,
    counts: f.counts,
    fnName: f.fnName,
    callsPerElem: f.callsPerElem,
  }
}

function predictPass0(plan: Pass0Plan) {
  const largest = SIZES.at(-1)!
  const valid: Array<ModelFinding> = []
  if (plan.snapshots === `per-size`) {
    for (const [i, block] of plan.blocks.entries()) {
      const counts = countsOf(block)
      if (counts.at(-1)! <= 0) continue
      const fit = logLogFit(counts)
      valid.push({
        index: i,
        span: block.span,
        loc: locOf(i),
        b: Number(fit.slope.toFixed(3)),
        // The slope over the last two sizes.
        bHi: Number(
          (
            Math.log(counts[3]! / counts[2]!) / Math.log(SIZES[3] / SIZES[2])
          ).toFixed(3),
        ),
        r2: Number(fit.r2.toFixed(4)),
        counts,
        fnName: `f${i}`,
        callsPerElem: Number((counts.at(-1)! / largest).toFixed(2)),
      })
    }
  }
  // Full ties keep V8's report order: shorter range first, then coverage order.
  const reportOrder = (a: ModelFinding, z: ModelFinding): number =>
    a.span - z.span || a.index - z.index
  const bySlope = (a: ModelFinding, z: ModelFinding): number =>
    z.b - a.b || z.counts.at(-1)! - a.counts.at(-1)! || reportOrder(a, z)
  const listed = valid.filter((f) => f.b >= 0.75).sort(bySlope)
  const steepest = [...valid].sort(bySlope)[0]
  // Linear blocks all scale alike, so the one doing the most work per
  // element is the one to read first; a tie goes to the steeper block, then
  // to report order.
  const linear = listed
    .filter((f) => f.b < 1.12)
    .sort(
      (a, z) =>
        z.counts.at(-1)! - a.counts.at(-1)! || z.b - a.b || reportOrder(a, z),
    )
  return {
    crashed: false,
    echo: {
      id: `w`,
      desc: plan.desc ?? undefined,
      sizes: plan.snapshots === `per-size` ? [...SIZES] : [],
      expectedMaxSlope: plan.expectedMaxSlope,
    },
    maxObserved: steepest ? findingRecord(steepest) : null,
    topSuperLinear: listed
      .filter((f) => f.b >= 1.35)
      .slice(0, 5)
      .map(findingRecord),
    topLogLinear: listed
      .filter((f) => f.b >= 1.12 && f.b < 1.35)
      .slice(0, 5)
      .map(findingRecord),
    topLinear: linear.slice(0, 5).map(findingRecord),
    // totalHits sums every reported range, so a repeated script entry counts
    // twice while the block's own count takes the larger report (the
    // perf-scanner-core law for duplicate keys; open question whether a
    // repeat should count once).
    totalHits:
      plan.snapshots === `per-size`
        ? SIZES.map((_, si) =>
            plan.blocks.reduce(
              (s, block) => s + countsOf(block)[si]! * (block.repeated ? 2 : 1),
              0,
            ),
          )
        : [],
    clusterMembers: listed
      .map((f) => [f.loc, f.fnName, f.b, f.counts.at(-1)!])
      .sort((a, z) => String(a[0]).localeCompare(String(z[0]))),
    // Every block that ran at the largest size, once, with its final count,
    // in V8's report order (shorter range first, then more executions).
    blocks:
      plan.snapshots === `per-size`
        ? plan.blocks
            .map((block, i) => ({ block, i, last: countsOf(block).at(-1)! }))
            .filter((x) => x.last > 0)
            .sort(
              (a, z) =>
                a.block.span - z.block.span || z.last - a.last || a.i - z.i,
            )
            .map((x) => [locOf(x.i), `f${x.i}`, x.last])
        : [],
  }
}

function snapshotsOf(plan: Pass0Plan) {
  if (plan.snapshots === `none`) return []
  const fnOf = (block: PlantedBlock, i: number, si: number) => ({
    functionName: `f${i}`,
    ranges: [
      {
        startOffset: i * 100,
        endOffset: i * 100 + block.span,
        count: countsOf(block)[si]!,
      },
    ],
  })
  return SIZES.map((_, si) => [
    {
      url: `file:///w.mjs`,
      functions: plan.blocks.map((block, i) => fnOf(block, i, si)),
    },
    {
      url: `file:///w.mjs`,
      functions: plan.blocks
        .map((block, i) => [block, i] as const)
        .filter(([block]) => block.repeated)
        .map(([block, i]) => fnOf(block, i, si)),
    },
  ])
}

function reachedPass0(plan: Pass0Plan): Array<string> {
  const p = predictPass0(plan)
  const st: Array<string> = []
  if (p.topSuperLinear.length > 0) st.push(`super-linear`)
  if (p.topLogLinear.length > 0) st.push(`log-linear`)
  if (p.topLinear.length > 0) st.push(`linear`)
  const live = plan.snapshots === `per-size` ? plan.blocks : []
  if (live.filter((b) => b.growth === `n2`).length >= 2) st.push(`slope-tie`)
  const firstN2 = live.findIndex((b) => b.growth === `n2`)
  if (
    firstN2 >= 0 &&
    // V8 reports the tie smaller-count-first: the larger block has the longer span.
    live.some(
      (b) =>
        b.growth === `n2` &&
        b.span > live[firstN2]!.span &&
        b.factor > live[firstN2]!.factor,
    )
  ) {
    st.push(`max-tie-larger-first`)
  }
  if (
    live.filter((b) => b.growth === `linear` || b.growth === `affine`).length >
    5
  ) {
    st.push(`list-capped`)
  }
  if (live.some((b) => b.growth === `stops`)) st.push(`stops-at-largest`)
  if (
    live.some((b) => b.growth === `at075`) &&
    live.some((b) => b.growth === `at112`) &&
    live.some((b) => b.growth === `at135`)
  ) {
    st.push(`band-edges`)
  }
  if (live.some((b) => b.repeated)) st.push(`repeated-script-entry`)
  if (plan.snapshots === `none`) st.push(`no-snapshots`)
  const affineLast = live
    .filter((b) => b.growth === `affine`)
    .map((b) => countsOf(b).at(-1)!)
  if (
    live.some(
      (b) =>
        b.growth === `linear` &&
        affineLast.some((last) => last > countsOf(b).at(-1)!),
    )
  ) {
    st.push(`flatter-block-does-more-work`)
  }
  return st
}

const planOf = (
  base: Pass0Plan,
  blocks: ReadonlyArray<PlantedBlock>,
): Pass0Plan => ({ ...base, snapshots: `per-size`, blocks })

const block = (
  growth: GrowthClass,
  factor: number,
  repeated = false,
  span: 50 | 80 = 50,
): PlantedBlock => ({ growth, factor, repeated, span })

oracleProperty({
  id: `perf-run-pass0.classification`,
  owns: [`src/perf-run-pass0.ts#analyzePass0Workload`],
  law: {
    statement: `For every Pass 0 workload, analyzePass0Workload reports each block that ran at the largest size with b (its log-log least-squares slope, 3 decimals), bHi (the slope over the last two sizes), r2 (4 decimals), its counts, fnName, location and callsPerElem (count at the largest size ÷ that size, 2 decimals); it lists blocks with b ≥ 0.75 under super-linear (b ≥ 1.35), log-linear (1.12 ≤ b < 1.35) or linear (b < 1.12), at most five each; the super-linear and log-linear lists put the steepest first with ties to the larger final count, the linear list puts the most calls per element first (a tie goes to the steeper block); blocks equal in both slope and final count keep V8's report order (shorter range first, then coverage order); maxObserved is the steepest valid block of any slope (ties to the larger final count, then report order); a script reported twice lists each block once with the larger count; totalHits sums every reported range per size; every listed block is a co-scaling cluster member with its location, fnName, b and final count; blocks lists every block that ran at the largest size once, with that final count, in report order; bBlocks is the Theil-Sen log-log slope of totalHits over the sizes (2 decimals) when there are at least two sizes and every total is positive, else null; the result echoes id, desc, sizes and expectedMaxSlope (null when absent).`,
    authority: AUTHORITY,
    limits: `Disjoint function-level ranges only; nested-range inheritance belongs to the perf-scanner-core oracle.`,
  },
  histories: {
    arbitrary: pass0PlanArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `super-linear`,
      `log-linear`,
      `linear`,
      `slope-tie`,
      `max-tie-larger-first`,
      `list-capped`,
      `stops-at-largest`,
      `band-edges`,
      `repeated-script-entry`,
      `no-snapshots`,
      `flatter-block-does-more-work`,
    ],
    constructed: [
      {
        name: `every-band`,
        enters: [`super-linear`, `log-linear`, `linear`, `stops-at-largest`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [
            ...base.blocks.slice(0, 3),
            block(`n1_5`, 2),
            block(`nlogn`, 3),
            block(`linear`, 4),
            block(`stops`, 5),
          ]),
      },
      {
        name: `slope-tie`,
        enters: [`slope-tie`, `super-linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [
            block(`n2`, 2),
            ...base.blocks.slice(0, 2),
            block(`n2`, 7, false, 80),
          ]),
      },
      {
        name: `max-tie-larger-first`,
        enters: [`max-tie-larger-first`, `slope-tie`, `super-linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [
            block(`n2`, 2),
            block(`linear`, 1),
            block(`n2`, 7, false, 80),
          ]),
      },
      {
        name: `band-edges`,
        enters: [`band-edges`, `super-linear`, `log-linear`, `linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [
            block(`under075`, 1),
            block(`at075`, 1),
            block(`at112`, 1),
            block(`at135`, 1),
            ...base.blocks.slice(0, 2),
          ]),
      },
      {
        name: `repeated-script-entry`,
        enters: [`repeated-script-entry`, `linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [block(`linear`, 3, true), ...base.blocks.slice(0, 2)]),
      },
      {
        name: `list-capped`,
        enters: [`list-capped`, `linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(
            base,
            [1, 2, 3, 4, 5, 6, 7].map((factor) => block(`linear`, factor)),
          ),
      },
      {
        name: `flatter-block-does-more-work`,
        enters: [`flatter-block-does-more-work`, `linear`],
        build: (base: Pass0Plan): Pass0Plan =>
          planOf(base, [
            block(`linear`, 1),
            ...base.blocks.slice(0, 2),
            block(`affine`, 9),
          ]),
      },
      {
        name: `no-snapshots`,
        enters: [`no-snapshots`],
        build: (base: Pass0Plan): Pass0Plan => ({ ...base, snapshots: `none` }),
      },
    ],
  },
  reached: reachedPass0,
  model: (plan) => withBBlocks(predictPass0(plan)),
  driver: async (plan, observe) => {
    try {
      const r = await analyzePass0Workload(
        {
          id: `w`,
          ...(plan.desc === null ? {} : { desc: plan.desc }),
          sizes: plan.snapshots === `per-size` ? SIZES : [],
          ...(plan.expectedMaxSlope === null
            ? {}
            : { expectedMaxSlope: plan.expectedMaxSlope }),
          rawSnapshots: snapshotsOf(plan),
        },
        (url, offset) => `${url}@${offset}`,
        pyStats,
      )
      const record = (f: (typeof r.topLinear)[number]) => ({
        loc: f.loc,
        b: f.b,
        bHi: f.bHi,
        r2: f.r2,
        counts: [...f.counts],
        fnName: f.fnName,
        callsPerElem: f.callsPerElem,
      })
      observe(`result`, {
        crashed: false,
        echo: {
          id: r.id,
          desc: r.desc,
          sizes: [...r.sizes],
          expectedMaxSlope: r.expectedMaxSlope,
        },
        maxObserved: r.maxObserved ? record(r.maxObserved) : null,
        topSuperLinear: r.topSuperLinear.map(record),
        topLogLinear: r.topLogLinear.map(record),
        topLinear: r.topLinear.map(record),
        totalHits: [...r.totalHits],
        clusterMembers: r.blockClusters
          .flatMap((c) =>
            c.members.map((m) => [m.loc, m.fnName, m.b, m.maxCount]),
          )
          .sort((a, z) => String(a[0]).localeCompare(String(z[0]))),
        blocks: r.blocks.map((b) => [b.loc, b.fnName, b.last]),
        bBlocks: r.bBlocks,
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
        const cur = readResult<{ topSuperLinear: Array<unknown> }>(trace)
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

// ============================================================================
// Law 3: paired-arm block diff
// ============================================================================

/**
 * A variant arm (a flag, plugin or option turned on) pairs with its baseline
 * by an explicit `pairsWith`, or by naming itself `baseline@variant`. The
 * diff compares each block's execution count at the largest size, per
 * element: what the variant adds is the cost of the flag, even when every
 * block scales linearly and no slope differs.
 */
type PairingMode =
  `suffix` | `explicit` | `none` | `missing-base` | `at-prefixed`

interface ArmBlockPlan {
  /** Executions per element in the baseline (0: only the variant runs it). */
  readonly basePerElem: 0 | 1 | 2 | 4
  /** Change in the variant, per element. */
  readonly delta: -4 | -1 | 0 | 1 | 3
}

interface PairedPlan {
  readonly blocks: ReadonlyArray<ArmBlockPlan>
  readonly mode: PairingMode
  readonly sameSizes: boolean
}

const pairedPlanArb: fc.Arbitrary<PairedPlan> = fc.record({
  blocks: fc.array(
    fc.record({
      basePerElem: fc.constantFrom<0 | 1 | 2 | 4>(0, 1, 2, 4),
      delta: fc.constantFrom<-4 | -1 | 0 | 1 | 3>(-4, -1, 0, 1, 3),
    }),
    { minLength: 1, maxLength: 9 },
  ),
  mode: fc.constantFrom<PairingMode>(
    `suffix`,
    `explicit`,
    `none`,
    `missing-base`,
    `at-prefixed`,
  ),
  sameSizes: fc.boolean(),
})

const BASE_SIZES = [16, 64, 256, 1024] as const
const SHORT_SIZES = [16, 64, 256, 512] as const

const variantPerElem = (b: ArmBlockPlan): number =>
  Math.max(0, b.basePerElem + b.delta)

function armSnapshots(
  blocks: ReadonlyArray<ArmBlockPlan>,
  sizes: ReadonlyArray<number>,
  perElem: (b: ArmBlockPlan) => number,
) {
  return sizes.map((n) => [
    {
      url: `file:///arm.mjs`,
      functions: blocks.flatMap((b, i) =>
        perElem(b) > 0
          ? [
              {
                functionName: `g${i}`,
                ranges: [
                  {
                    startOffset: i * 100,
                    endOffset: i * 100 + 50,
                    count: perElem(b) * n,
                  },
                ],
              },
            ]
          : [],
      ),
    },
  ])
}

const variantIdOf = (mode: PairingMode): string =>
  mode === `suffix` ? `w@on` : mode === `at-prefixed` ? `@solo` : `v`
/** An id that begins with `@` names an empty baseline; a workload named `` must not pair with it. */
const baselineIdOf = (mode: PairingMode): string =>
  mode === `at-prefixed` ? `` : `w`

function predictPaired(plan: PairedPlan) {
  if (
    plan.mode === `none` ||
    plan.mode === `missing-base` ||
    plan.mode === `at-prefixed`
  ) {
    return { crashed: false, diffs: [] }
  }
  const comparable = plan.sameSizes
  const deltas = plan.blocks.flatMap((b, i) => {
    const d = variantPerElem(b) - b.basePerElem
    return d === 0
      ? []
      : [{ loc: `file:///arm.mjs@${i * 100}`, fnName: `g${i}`, perElem: d }]
  })
  const order = (
    a: { perElem: number; loc: string },
    z: { perElem: number; loc: string },
  ) => Math.abs(z.perElem) - Math.abs(a.perElem) || a.loc.localeCompare(z.loc)
  return {
    crashed: false,
    diffs: [
      {
        id: variantIdOf(plan.mode),
        baseId: `w`,
        comparable,
        added: comparable
          ? deltas
              .filter((d) => d.perElem > 0)
              .sort(order)
              .slice(0, 5)
          : [],
        removed: comparable
          ? deltas
              .filter((d) => d.perElem < 0)
              .sort(order)
              .slice(0, 5)
          : [],
      },
    ],
  }
}

oracleProperty({
  id: `perf-run-pass0.paired-arm-diff`,
  owns: [`src/perf-run-pass0.ts#diffPairedArms`],
  law: {
    statement: `For every pair of Pass 0 workloads where one names the other in pairsWith or is named baseline@variant, diffPairedArms reports, for the variant, every block whose execution count at the largest size differs from the baseline's (a block missing from one arm counts 0), as executions per element (2 decimals): blocks the variant runs more under added, fewer under removed, each the five largest changes first (ties by location); arms whose largest sizes differ are reported as not comparable with no blocks; unpaired workloads, a pairsWith naming no workload, and an id beginning with @ (an empty baseline name) give no diff.`,
    authority: `${AUTHORITY}; decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17: emit a per-block count diff for every paired arm (flag, plugin or patches on vs off)`,
    limits: `Blocks are matched by location and function name; one variant per baseline per history.`,
  },
  histories: {
    arbitrary: pairedPlanArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: [
      `suffix-pairing`,
      `explicit-pairing`,
      `variant-only-block`,
      `block-dropped`,
      `diff-capped`,
      `sizes-differ`,
      `unpaired`,
      `at-prefixed-id`,
    ],
    constructed: [
      {
        name: `flag-adds-and-drops-work`,
        enters: [
          `suffix-pairing`,
          `variant-only-block`,
          `block-dropped`,
          `diff-capped`,
        ],
        build: (base: PairedPlan): PairedPlan => ({
          ...base,
          mode: `suffix`,
          sameSizes: true,
          blocks: [
            { basePerElem: 0, delta: 3 },
            { basePerElem: 4, delta: -4 },
            { basePerElem: 1, delta: 1 },
            { basePerElem: 2, delta: 1 },
            { basePerElem: 2, delta: 3 },
            { basePerElem: 1, delta: 3 },
            { basePerElem: 4, delta: 1 },
            { basePerElem: 1, delta: 0 },
          ],
        }),
      },
      {
        name: `explicit-pairing-other-sizes`,
        enters: [`explicit-pairing`, `sizes-differ`],
        build: (base: PairedPlan): PairedPlan => ({
          ...base,
          mode: `explicit`,
          sameSizes: false,
        }),
      },
      {
        name: `unpaired`,
        enters: [`unpaired`],
        build: (base: PairedPlan): PairedPlan => ({
          ...base,
          mode: `missing-base`,
        }),
      },
      {
        name: `at-prefixed-id`,
        enters: [`at-prefixed-id`, `unpaired`],
        build: (base: PairedPlan): PairedPlan => ({
          ...base,
          mode: `at-prefixed`,
        }),
      },
    ],
  },
  reached: (plan) => {
    const st: Array<string> = []
    if (plan.mode === `suffix`) st.push(`suffix-pairing`)
    if (plan.mode === `explicit`) st.push(`explicit-pairing`)
    if (
      plan.mode === `none` ||
      plan.mode === `missing-base` ||
      plan.mode === `at-prefixed`
    ) {
      st.push(`unpaired`)
    }
    if (plan.mode === `at-prefixed`) st.push(`at-prefixed-id`)
    const paired = plan.mode === `suffix` || plan.mode === `explicit`
    if (paired && !plan.sameSizes) st.push(`sizes-differ`)
    if (paired && plan.sameSizes) {
      if (
        plan.blocks.some((b) => b.basePerElem === 0 && variantPerElem(b) > 0)
      ) {
        st.push(`variant-only-block`)
      }
      if (
        plan.blocks.some((b) => b.basePerElem > 0 && variantPerElem(b) === 0)
      ) {
        st.push(`block-dropped`)
      }
      if (
        plan.blocks.filter((b) => variantPerElem(b) > b.basePerElem).length > 5
      ) {
        st.push(`diff-capped`)
      }
    }
    return st
  },
  model: (plan) => predictPaired(plan),
  driver: async (plan, observe) => {
    try {
      const resolve = (url: string, offset: number) => `${url}@${offset}`
      const baseline = await analyzePass0Workload(
        {
          id: baselineIdOf(plan.mode),
          sizes: BASE_SIZES,
          rawSnapshots: armSnapshots(
            plan.blocks,
            BASE_SIZES,
            (b) => b.basePerElem,
          ),
        },
        resolve,
        pyStats,
      )
      const variantSizes = plan.sameSizes ? BASE_SIZES : SHORT_SIZES
      const variant = await analyzePass0Workload(
        {
          id: variantIdOf(plan.mode),
          sizes: variantSizes,
          ...(plan.mode === `explicit` ? { pairsWith: `w` } : {}),
          ...(plan.mode === `missing-base` ? { pairsWith: `nope` } : {}),
          rawSnapshots: armSnapshots(plan.blocks, variantSizes, variantPerElem),
        },
        resolve,
        pyStats,
      )
      observe(`result`, {
        crashed: false,
        diffs: diffPairedArms([baseline, variant]),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `paired-arm-diff`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `diff-only-slopes`,
      history: { constructed: `flag-adds-and-drops-work` },
      law: `paired-arm-diff`,
      corrupt: () => replaceResult({ crashed: false, diffs: [] }),
    },
  ],
})
