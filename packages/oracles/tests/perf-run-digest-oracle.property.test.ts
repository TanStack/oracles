/**
 * This oracle owns the agent digest, the one file an agent reads instead of
 * the raw report. It is checked on the object `buildPerfDigest(report)`
 * returns, and it owns `src/perf-run-digest.ts`. The digest promises every
 * finding with its evidence, one short line per clean workload, and a size
 * that stays proportionate however much the target and spec produced.
 *
 * ```ts
 * buildPerfDigest(report).slopeViolations     // → the report's findings, verbatim
 * buildPerfDigest(report).superLinearClusters // → every super-linear workload, with its cluster and snippet
 * buildPerfDigest(report).linearHotspots      // → one line per linear workload: top block and its calls per element
 * buildPerfDigest(report).counters            // → small values verbatim, large ones as { omittedBytes }
 * JSON.stringify(buildPerfDigest(report)).length // → ≤ 8 KB + 400 B·workloads + 4 KB·anomalies + free-form budget
 * ```
 *
 * The hook: a spec with a hundred clean linear workloads should give a
 * digest of a hundred short lines, not a hundred code snippets. An earlier
 * digest embedded every linear workload's full block cluster and snippet,
 * so a 125-workload Immer run produced a 1 MB "compact" digest.
 *
 * The digest has three kinds of part. The findings and measurements the
 * runner already summarized (null gate, drift, GC, stack ceilings, escapes,
 * retention, the coverage ledger, slope violations, paired-arm diffs, Pass D,
 * metamorphic results, browser probes, PRIM, fANOVA, Dolan–Moré, active
 * search) pass through verbatim; missing escape lists read as empty. Per
 * workload it keeps every super-linear and log-linear workload with its top
 * cluster or block and snippet, one `linearHotspots` line for a linear-only
 * workload, and one verdict line per measured ladder. Spec-defined counters
 * and compat probes are free-form: each value whose JSON text is at most
 * 512 bytes is kept (a value with no JSON text, such as undefined, is kept
 * as it is), a larger one becomes `{ omittedBytes }`, and at most 30 compat
 * divergences are listed with their count. A workload's blocks can fall in
 * several bands: its steepest band decides which list it joins. A
 * cross-instrument divergence report is an anomaly only when it carries a
 * flag; warmup collapses and low-activity workloads are findings and pass
 * through.
 *
 * The model restates each part over the report the plan builds: a table of
 * pass-through fields, the per-workload rules, and the free-form rule. It
 * predicts the whole digest and its size budget. The driver calls
 * `buildPerfDigest` and observes the whole digest and whether it fits.
 *
 * Limits: browser data, active search and Phase 2 pass through as the
 * runner produced them; the budget counts them as they are.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { buildPerfDigest } from '../src/perf-run-digest'
import type { Observation } from '../src/oracle-property'
import type { PerfReportForDigest } from '../src/perf-run-digest'
import type { Pass0Finding, Pass0Result } from '../src/perf-run-pass0'
import type { AtlasPhase2 } from '../src/perf-run-phase2'

const AUTHORITY = `skills/oracles-performance/SKILL.md (agents read the compact digest instead of raw dumps); decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-17 (A-5): the digest holds the anomalies with their evidence and one line per clean workload, and stays clean and concise under pathological specs`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// History grammar: a report
// ============================================================================

type Band = `super` | `log` | `linear`

/**
 * A workload's blocks can fall in several bands at once (a sort's
 * comparator super-linear, its copy loop linear); `bands` empty means no
 * block scaled at all.
 */
interface WorkloadPlan {
  readonly bands: ReadonlyArray<Band>
  /** Whether its cross-instrument divergence report carries a flag. */
  readonly diverges: boolean
  readonly snippetBytes: 40 | 2000
  readonly clusterMembers: 1 | 12
  readonly ladder: `none` | `full` | `bare-point` | `no-points`
}

type FreeFormShape = `object` | `array` | `number` | `null`

/**
 * A spec-defined value: small, large, one with no JSON text (a counter that
 * returned undefined), and the two sizes either side of the 512-byte limit.
 */
type FreeFormValue = `small` | `large` | `no-json` | `at-limit` | `over-limit`

interface DigestPlan {
  readonly workloads: ReadonlyArray<WorkloadPlan>
  /** Extra copies of the clean linear workload: the pathological spec. */
  readonly cleanCopies: 0 | 40 | 200
  readonly counters: ReadonlyArray<FreeFormValue>
  readonly counterShape: FreeFormShape
  readonly divergences: 0 | 3 | 45
  readonly divergenceBytes: 60 | 900
  readonly divergencesAreList: boolean
  readonly probeExtra: `small` | `large`
  readonly probeShape: `object` | `string` | `list`
  readonly escapesRecorded: boolean
  readonly atlas: boolean
  readonly browserLadders: 0 | 1 | 2
  /** The Node stage's relations: what each found, and what it expected. */
  readonly relations: ReadonlyArray<{
    readonly finding: StageFinding
    readonly expect: RelationFinding | null
  }>
}

type RelationFinding = `a-slower` | `a-faster` | `no-difference`
type StageFinding = RelationFinding | `underpowered`

const workloadArb: fc.Arbitrary<WorkloadPlan> = fc.record({
  bands: fc.subarray<Band>([`super`, `log`, `linear`]),
  diverges: fc.boolean(),
  snippetBytes: fc.constantFrom<40 | 2000>(40, 2000),
  clusterMembers: fc.constantFrom<1 | 12>(1, 12),
  ladder: fc.constantFrom<WorkloadPlan[`ladder`]>(
    `none`,
    `full`,
    `full`,
    `bare-point`,
    `no-points`,
  ),
})

const digestPlanArb: fc.Arbitrary<DigestPlan> = fc.record({
  workloads: fc.array(workloadArb, { minLength: 1, maxLength: 8 }),
  cleanCopies: fc.constantFrom<0 | 40 | 200>(0, 0, 40, 200),
  counters: fc.array(
    fc.constantFrom<FreeFormValue>(
      `small`,
      `large`,
      `no-json`,
      `at-limit`,
      `over-limit`,
    ),
    { maxLength: 4 },
  ),
  counterShape: fc.constantFrom<FreeFormShape>(
    `object`,
    `object`,
    `array`,
    `number`,
    `null`,
  ),
  divergences: fc.constantFrom<0 | 3 | 45>(0, 3, 45),
  divergenceBytes: fc.constantFrom<60 | 900>(60, 900),
  divergencesAreList: fc.boolean(),
  probeExtra: fc.constantFrom<`small` | `large`>(`small`, `large`),
  probeShape: fc.constantFrom<DigestPlan[`probeShape`]>(
    `object`,
    `object`,
    `string`,
    `list`,
  ),
  escapesRecorded: fc.boolean(),
  atlas: fc.boolean(),
  browserLadders: fc.constantFrom<0 | 1 | 2>(0, 1, 2),
  relations: fc.array(
    fc.record({
      finding: fc.constantFrom<StageFinding>(
        `a-slower`,
        `a-faster`,
        `no-difference`,
        `underpowered`,
      ),
      expect: fc.constantFrom<RelationFinding | null>(
        `a-slower`,
        `a-faster`,
        `no-difference`,
        null,
      ),
    }),
    { maxLength: 6 },
  ),
})

const CLEAN_COPY: WorkloadPlan = {
  bands: [`linear`],
  diverges: false,
  snippetBytes: 2000,
  clusterMembers: 12,
  ladder: `full`,
}

function allWorkloads(plan: DigestPlan): Array<WorkloadPlan> {
  return [
    ...plan.workloads,
    ...Array.from({ length: plan.cleanCopies }, () => CLEAN_COPY),
  ]
}

const SLOPE: Record<Band | `flat`, number> = {
  super: 2,
  log: 1.2,
  linear: 1,
  flat: 0.5,
}

function findingOf(id: string, band: Band | `flat`, k: number): Pass0Finding {
  return {
    b: SLOPE[band],
    bHi: SLOPE[band],
    r2: 1,
    counts: [10, 20, 40],
    fnName: `${id}-${band}-fn${k}`,
    loc: `src/${id}-${band}.ts:${k + 1}:1`,
    callsPerElem: 3 - k * 0.5,
  }
}

const sizedValue = (bytes: number, tag: string): string =>
  `${tag}:`.padEnd(bytes, `x`)

/** A distinct value per pass-through field, so a swapped or dropped field shows. */
const marker = (field: string) => ({ field })

function freeFormCounters(plan: DigestPlan): unknown {
  // A string's JSON adds two quotes: 510 characters serialize to 512 bytes.
  const VALUE: Record<FreeFormValue, (k: number) => unknown> = {
    small: (k) => k,
    large: (k) => ({ samples: sizedValue(3000, `counter${k}`) }),
    'no-json': () => undefined,
    'at-limit': (k) => sizedValue(510, `counter${k}`),
    'over-limit': (k) => sizedValue(511, `counter${k}`),
  }
  const entries = plan.counters.map((c, k) => [`counter${k}`, VALUE[c](k)])
  switch (plan.counterShape) {
    case `object`:
      return Object.fromEntries(entries)
    case `array`:
      return entries.map(([, v]) => v)
    case `number`:
      return 7
    case `null`:
      return null
  }
}

function buildReport(plan: DigestPlan): PerfReportForDigest {
  const workloads = allWorkloads(plan)
  const pass0Results: Array<Pass0Result> = workloads.map((w, i) => {
    const id = `w${i}`
    const listed = (band: Band): Array<Pass0Finding> =>
      w.bands.includes(band)
        ? Array.from({ length: 3 }, (_, k) => findingOf(id, band, k))
        : []
    const steepest = ([`super`, `log`, `linear`] as const).find((b) =>
      w.bands.includes(b),
    )
    const clustered = ([`super`, `linear`] as const).find((b) =>
      w.bands.includes(b),
    )
    return {
      id,
      desc: undefined,
      sizes: [10, 20, 40],
      expectedMaxSlope: null,
      maxObserved: findingOf(id, steepest ?? `flat`, 0),
      bBlocks: null,
      totalHits: [10, 20, 40],
      topSuperLinear: listed(`super`),
      topLogLinear: listed(`log`),
      topLinear: listed(`linear`),
      blockClusters:
        clustered === undefined
          ? []
          : [
              {
                slopeBand: SLOPE[clustered],
                representative: {
                  loc: findingOf(id, clustered, 0).loc,
                  fnName: findingOf(id, clustered, 0).fnName,
                  b: SLOPE[clustered],
                  maxCount: 40,
                },
                members: Array.from({ length: w.clusterMembers }, (_, k) => ({
                  loc: `src/w${i}.ts:${k + 1}:1`,
                  fnName: `w${i}-member${k}`,
                  b: SLOPE[clustered],
                  maxCount: 40,
                })),
              },
            ],
      pairsWith: null,
      blocks: [],
    }
  })
  const nodeLadders = Object.fromEntries(
    workloads.flatMap((w, i) => {
      if (w.ladder === `none`) return []
      const point =
        w.ladder === `bare-point`
          ? { n: 40, medianMs: 1 }
          : {
              n: 40,
              medianMs: 1.5 + i,
              p95Ms: 2 + i,
              allocKB: 3 + i,
              elapsedMs: 7 + i,
            }
      return [
        [
          `w${i}`,
          {
            desc: `ladder ${i}`,
            bWall: 1 + i,
            warmupRegime: `flat`,
            elapsedMs: 70 + i,
            points: w.ladder === `no-points` ? [] : [point],
          },
        ],
      ]
    }),
  )
  const browserLadders = Object.fromEntries(
    Array.from({ length: plan.browserLadders }, (_, k) => [
      `b${k}`,
      {
        maxN: 100 + k,
        bA: 1 + k,
        bB: 2 + k,
        ratio: 0.5 + k,
        ...(k === 0
          ? { aLast: { medianMs: 3, p95Ms: 4 }, bLast: { medianMs: 5 } }
          : {}),
      },
    ]),
  )
  const divergenceList = Array.from({ length: plan.divergences }, (_, k) => ({
    id: `div${k}`,
    detail: sizedValue(plan.divergenceBytes, `div${k}`),
  }))
  return {
    name: `digest-oracle`,
    elapsedSec: 1.5,
    pass0: {
      pass0Results,
      stackCeilings: marker(`stackCeilings`),
      ...(plan.escapesRecorded
        ? {
            uncaughtEscapes: [marker(`uncaught`)],
            errorPathEscapes: [marker(`errorPath`)],
          }
        : {}),
    },
    node1: {
      nodeLadders,
      relations: plan.relations.map((r, k) => ({
        id: `rel${k}`,
        kind: `variant`,
        a: `w${k}@v`,
        b: `w${k}`,
        expect: r.expect,
        // Two shared sizes; the decisive one is the smaller unless underpowered.
        points: [
          {
            n: 20,
            ratio: 1.5 + k,
            lo: 1.2 + k,
            hi: 1.8 + k,
            level: 0.95,
            p: 0.01,
          },
          {
            n: 40,
            ratio: 2.5 + k,
            lo: 2.2 + k,
            hi: 2.8 + k,
            level: 0.95,
            p: 0.2,
          },
        ],
        decisiveN: r.finding === `underpowered` ? null : 20,
        pHolm: r.finding === `underpowered` ? null : 0.02,
        finding: r.finding,
        holds:
          r.expect === null || r.finding === `underpowered`
            ? null
            : r.expect === r.finding,
      })),
      nullGate: marker(`nullGate`),
      chainedDrift: marker(`chainedDrift`),
      gcSummary: marker(`gcSummary`),
      eventLoopLagP99Ms: 9.5,
      retention: marker(`retention`),
      jitStackCeilings: marker(`jitStackCeilings`),
      counters: freeFormCounters(plan),
      compatProbes:
        plan.probeShape === `string`
          ? sizedValue(plan.probeExtra === `small` ? 20 : 5000, `probes`)
          : plan.probeShape === `list`
            ? divergenceList
            : {
                divergences: plan.divergencesAreList
                  ? divergenceList
                  : { count: plan.divergences },
                examples:
                  plan.probeExtra === `small`
                    ? `few`
                    : sizedValue(50000, `examples`),
              },
    },
    browserLadders,
    browserFrameMetrics: marker(`browserFrameMetrics`),
    browserProbes: marker(`browserProbes`),
    trustedClick: marker(`trustedClick`),
    retainedHeap: marker(`retainedHeap`),
    devResults: marker(`devResults`),
    atlasPhase2: plan.atlas
      ? ({
          prim: marker(`prim`),
          fanovaWall: marker(`fanova`),
          dolanMore: marker(`dolanMore`),
        } as unknown as AtlasPhase2)
      : null,
    activeSearch: marker(`activeSearch`),
    autoSnippets: Object.fromEntries(
      workloads.map((w, i) => [
        `w${i}`,
        { code: sizedValue(w.snippetBytes, `w${i}`) },
      ]),
    ),
    coverageLedger: marker(`coverageLedger`),
    suspectUnflushedAsync: [marker(`unflushed`)],
    probeCalibrationWarnings: [`warning`],
    slopeViolations: [marker(`slopeViolation`)],
    pairedArmDiffs: [marker(`pairedArmDiff`)],
    divergences: workloads.map((w, i) => ({
      id: `w${i}`,
      input: {
        bWall: 1 + i,
        bAlloc: null,
        bWork: 1,
        bBlocks: null,
        maxWork: 40,
        isCold: false,
      },
      flags: w.diverges ? [`WORK_WALL_DIV` as const] : [],
    })),
    // Allocation attribution for every workload; the digest keeps it only
    // for anomalies (flagged divergences), top three allocators.
    allocAttribution: Object.fromEntries(
      workloads.map((_, i) => [
        `w${i}`,
        {
          sampledKB: 10 + i,
          topAllocators: [0, 1, 2, 3].map((k) => ({
            fnName: `w${i}-alloc${k}`,
            loc: `src/w${i}.ts:${k + 1}:1`,
            pct: 40 - k * 10,
          })),
        },
      ]),
    ),
    warmupCollapses: [marker(`warmupCollapse`)],
    lowActivity: [marker(`lowActivity`)],
    sectionErrors: [marker(`sectionError`)],
    passDCpuAttribution: [marker(`passD`)],
    metamorphicSuite: marker(`metamorphic`),
  }
}

// ============================================================================
// Model
// ============================================================================

/** Digest fields copied verbatim from the report, by path. */
const PASS_THROUGH: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  [`name`, [`name`]],
  [`elapsedSec`, [`elapsedSec`]],
  [`nullGate`, [`node1`, `nullGate`]],
  [`chainedDrift`, [`node1`, `chainedDrift`]],
  [`gcSummary`, [`node1`, `gcSummary`]],
  [`eventLoopLagP99Ms`, [`node1`, `eventLoopLagP99Ms`]],
  [`browserFrameMetrics`, [`browserFrameMetrics`]],
  [`stackCeilings`, [`pass0`, `stackCeilings`]],
  [`jitStackCeilings`, [`node1`, `jitStackCeilings`]],
  [`retention`, [`node1`, `retention`]],
  [`coverageLedger`, [`coverageLedger`]],
  [`suspectUnflushedAsync`, [`suspectUnflushedAsync`]],
  [`probeCalibrationWarnings`, [`probeCalibrationWarnings`]],
  [`slopeViolations`, [`slopeViolations`]],
  [`pairedArmDiffs`, [`pairedArmDiffs`]],
  [`warmupCollapses`, [`warmupCollapses`]],
  [`lowActivity`, [`lowActivity`]],
  [`sectionErrors`, [`sectionErrors`]],
  [`passDCpuAttribution`, [`passDCpuAttribution`]],
  [`metamorphicSuite`, [`metamorphicSuite`]],
  [`browserProbes`, [`browserProbes`]],
  [`trustedClick`, [`trustedClick`]],
  [`retainedHeap`, [`retainedHeap`]],
  [`devResults`, [`devResults`]],
  [`activeSearch`, [`activeSearch`]],
]

const at = (obj: unknown, path: ReadonlyArray<string>): unknown =>
  path.reduce<unknown>(
    (o, k) =>
      o === null || o === undefined
        ? undefined
        : (o as Record<string, unknown>)[k],
    obj,
  )

const jsonBytes = (v: unknown): number => JSON.stringify(v).length

/**
 * A free-form value as the digest keeps it: verbatim when its JSON text is
 * at most 512 bytes, else its size. A value with no JSON text (undefined) is
 * kept as it is: it writes nothing.
 */
function keptFreeForm(v: unknown): unknown {
  const text = JSON.stringify(v) as string | undefined
  if (text === undefined) return v
  return text.length <= 512 ? v : { omittedBytes: text.length }
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === `object` && !Array.isArray(v)

function expectedDigest(report: PerfReportForDigest): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, path] of PASS_THROUGH) out[key] = at(report, path)
  // A divergence report without a flag is a clean workload, not an anomaly.
  out.divergences = report.divergences.filter((d) => d.flags.length > 0)
  // Where an anomaly's bytes were allocated: its top three allocators.
  out.allocHotspots = (out.divergences as typeof report.divergences).flatMap(
    (d) => {
      const a = report.allocAttribution[d.id]
      return a
        ? [
            {
              id: d.id,
              sampledKB: a.sampledKB,
              top: a.topAllocators.slice(0, 3),
            },
          ]
        : []
    },
  )
  out.uncaughtEscapes = report.pass0.uncaughtEscapes ?? []
  out.errorPathEscapes = report.pass0.errorPathEscapes ?? []
  const counters = report.node1.counters
  out.counters = isRecord(counters)
    ? Object.fromEntries(
        Object.entries(counters).map(([k, v]) => [k, keptFreeForm(v)]),
      )
    : keptFreeForm(counters)
  const probes = report.node1.compatProbes
  if (isRecord(probes)) {
    const kept: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(probes)) {
      if (k === `divergences` && Array.isArray(v)) {
        kept.divergenceCount = v.length
        kept.divergences = v.slice(0, 30).map(keptFreeForm)
      } else {
        kept[k] = keptFreeForm(v)
      }
    }
    out.compatProbes = kept
  } else {
    out.compatProbes = keptFreeForm(probes)
  }
  const results = report.pass0.pass0Results
  out.superLinearClusters = results
    .filter((r) => r.topSuperLinear.length > 0)
    .map((r) => ({
      id: r.id,
      topCluster: r.blockClusters[0] ?? null,
      snippet: report.autoSnippets[r.id] ?? null,
    }))
  out.logLinearClusters = results
    .filter((r) => r.topSuperLinear.length === 0 && r.topLogLinear.length > 0)
    .map((r) => ({
      id: r.id,
      top: r.topLogLinear[0] ?? null,
      snippet: report.autoSnippets[r.id] ?? null,
    }))
  out.linearHotspots = results.flatMap((r) =>
    r.topSuperLinear.length === 0 &&
    r.topLogLinear.length === 0 &&
    r.topLinear[0]
      ? [
          {
            id: r.id,
            fnName: r.topLinear[0].fnName,
            loc: r.topLinear[0].loc,
            b: r.topLinear[0].b,
            callsPerElem: r.topLinear[0].callsPerElem,
          },
        ]
      : [],
  )
  out.nodeLadderVerdicts = Object.fromEntries(
    Object.entries(report.node1.nodeLadders).map(([k, v]) => {
      const last = v.points.at(-1)
      return [
        k,
        {
          desc: v.desc,
          bWall: v.bWall,
          warmupRegime: v.warmupRegime,
          elapsedMs: v.elapsedMs,
          maxN: last?.n ?? null,
          lastMs: last?.medianMs ?? null,
          lastP95Ms: last?.p95Ms ?? null,
          lastAllocKB: last?.allocKB ?? null,
        },
      ]
    }),
  )
  // A relation that found a difference, or failed its expectation, at its
  // largest shared size.
  out.relationFindings = report.node1.relations
    .filter(
      (r) =>
        r.points.length > 0 &&
        (r.finding !== `no-difference` || r.holds === false),
    )
    .map((r) => {
      // At the decisive size; an underpowered relation at its largest.
      const point =
        r.points.find((pt) => pt.n === r.decisiveN) ?? r.points.at(-1)!
      return {
        id: r.id,
        kind: r.kind,
        a: r.a,
        b: r.b,
        expect: r.expect,
        finding: r.finding,
        holds: r.holds,
        n: point.n,
        ratio: point.ratio,
        lo: point.lo,
        hi: point.hi,
        pHolm: r.pHolm,
      }
    })
  out.browserLadderVerdicts = Object.fromEntries(
    Object.entries(report.browserLadders).map(([k, v]) => [
      k,
      {
        maxN: v.maxN,
        bA: v.bA,
        bB: v.bB,
        aMs: v.aLast?.medianMs ?? null,
        aP95Ms: v.aLast?.p95Ms ?? null,
        bMs: v.bLast?.medianMs ?? null,
        ratio: v.ratio,
      },
    ]),
  )
  out.primBoxes = report.atlasPhase2?.prim ?? null
  out.topFanova = report.atlasPhase2?.fanovaWall ?? null
  out.dolanMore = report.atlasPhase2?.dolanMore ?? null
  return out
}

/** Keys in one order, so two digests compare by content alone. */
function sortedKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortedKeys)
  if (!isRecord(v)) return v
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, sortedKeys(v[k])]),
  )
}

function budgetOf(plan: DigestPlan): number {
  const workloads = allWorkloads(plan)
  const anomalies =
    workloads.filter(
      (w) => w.bands.includes(`super`) || w.bands.includes(`log`),
    ).length + Math.min(plan.divergences, 30)
  const relationFindings = plan.relations.filter(
    (r) =>
      r.finding !== `no-difference` ||
      (r.expect !== null && r.expect !== r.finding),
  ).length
  return (
    8192 +
    400 * workloads.length +
    4096 * anomalies +
    512 * (plan.counters.length + 2) +
    300 * relationFindings
  )
}

function reachedDigest(plan: DigestPlan): Array<string> {
  const st: Array<string> = []
  if (plan.cleanCopies >= 200) st.push(`pathological-clean-spec`)
  if (plan.counterShape === `object` && plan.counters.includes(`large`))
    st.push(`large-counter`)
  if (plan.counterShape !== `object`) st.push(`counters-not-a-record`)
  if (
    plan.probeShape === `object` &&
    plan.divergencesAreList &&
    plan.divergences > 30
  ) {
    st.push(`divergences-capped`)
  }
  if (plan.probeShape === `object` && !plan.divergencesAreList)
    st.push(`divergences-not-a-list`)
  if (plan.probeShape === `string`) st.push(`probes-not-a-record`)
  if (plan.probeShape === `list`) st.push(`probes-a-list`)
  if (plan.workloads.some((w) => w.bands.includes(`super`)))
    st.push(`super-linear-anomaly`)
  if (plan.workloads.some((w) => w.bands.includes(`log`)))
    st.push(`log-linear-anomaly`)
  if (
    plan.workloads.some(
      (w) =>
        w.bands.includes(`log`) &&
        w.bands.includes(`linear`) &&
        !w.bands.includes(`super`),
    )
  ) {
    st.push(`log-linear-with-linear-blocks`)
  }
  if (plan.counterShape === `object`) {
    if (plan.counters.includes(`at-limit`)) st.push(`counter-at-limit`)
    if (plan.counters.includes(`no-json`)) st.push(`counter-without-json`)
  }
  if (plan.workloads.some((w) => w.ladder === `no-points`))
    st.push(`node-ladder-without-points`)
  if (allWorkloads(plan).some((w) => w.diverges)) st.push(`divergence-flagged`)
  if (allWorkloads(plan).some((w) => !w.diverges)) st.push(`divergence-clean`)
  if (!plan.escapesRecorded) st.push(`escapes-missing`)
  if (plan.atlas) st.push(`with-atlas`)
  if (plan.browserLadders === 2) st.push(`browser-ladder-without-points`)
  if (plan.workloads.some((w) => w.ladder === `bare-point`))
    st.push(`bare-ladder-point`)
  return st
}

oracleProperty({
  id: `perf-run-digest.anomalies-and-concision`,
  owns: [`src/perf-run-digest.ts`],
  law: {
    statement: `For every report, buildPerfDigest copies the runner's summaries and findings verbatim (missing escape lists as []), keeps every super-linear workload with its top cluster and snippet and every log-linear one with its top block and snippet, gives every linear-only workload exactly one linearHotspots line (id, fnName, location, b and callsPerElem of its top linear block, no snippet or cluster), keeps one verdict per Node and browser ladder (the last point's values, null when absent; a Node ladder also its elapsed ms, and no twin), keeps every Node-stage relation whose finding is not no-difference (underpowered included) or whose expectation failed, at its decisive size (its largest shared size when underpowered): id, kind, a, b, expect, finding, holds, n, ratio, lo, hi and its Holm p, keeps each spec-defined counter and compat-probe value verbatim when its JSON text is at most 512 bytes or absent and otherwise as { omittedBytes } (a value that is not a record is judged whole), lists at most 30 compat divergences with their count, keeps every cross-instrument divergence report that carries a flag (verbatim, in report order) and no other, with each flagged workload's sampled allocation total and top three allocators, passes PRIM, fANOVA and Dolan–Moré through (null without Phase 2), and serializes to at most 8 KB + 400 B per workload + 4 KB per anomaly + 512 B per free-form value + 300 B per relation finding.`,
    authority: AUTHORITY,
    limits: `Browser data, active search and Phase 2 pass through unchanged; the budget counts them as the runner produced them.`,
  },
  histories: {
    arbitrary: digestPlanArb,
    runs: 60,
    fixedSeeds: [20261217],
    states: [
      `pathological-clean-spec`,
      `large-counter`,
      `counters-not-a-record`,
      `divergences-capped`,
      `divergences-not-a-list`,
      `probes-not-a-record`,
      `super-linear-anomaly`,
      `log-linear-anomaly`,
      `escapes-missing`,
      `with-atlas`,
      `browser-ladder-without-points`,
      `bare-ladder-point`,
      `probes-a-list`,
      `log-linear-with-linear-blocks`,
      `counter-at-limit`,
      `counter-without-json`,
      `node-ladder-without-points`,
      `divergence-flagged`,
      `divergence-clean`,
    ],
    constructed: [
      {
        name: `pathological-clean-spec`,
        enters: [
          `pathological-clean-spec`,
          `super-linear-anomaly`,
          `log-linear-anomaly`,
          `divergence-flagged`,
          `divergence-clean`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          workloads: [
            {
              bands: [`super`],
              diverges: true,
              snippetBytes: 2000,
              clusterMembers: 12,
              ladder: `full`,
            },
            {
              bands: [`log`],
              diverges: false,
              snippetBytes: 2000,
              clusterMembers: 12,
              ladder: `bare-point`,
            },
            CLEAN_COPY,
            ...base.workloads.slice(0, 2),
          ],
          cleanCopies: 200,
        }),
      },
      {
        name: `large-free-form`,
        enters: [
          `large-counter`,
          `divergences-capped`,
          `with-atlas`,
          `escapes-missing`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          counters: [`small`, `large`],
          counterShape: `object`,
          divergences: 45,
          divergenceBytes: 900,
          divergencesAreList: true,
          probeExtra: `large`,
          probeShape: `object`,
          escapesRecorded: false,
          atlas: true,
        }),
      },
      {
        name: `odd-shapes`,
        enters: [
          `counters-not-a-record`,
          `divergences-not-a-list`,
          `browser-ladder-without-points`,
          `bare-ladder-point`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          workloads: [
            {
              bands: [`linear`],
              diverges: false,
              snippetBytes: 40,
              clusterMembers: 1,
              ladder: `bare-point`,
            },
            ...base.workloads.slice(0, 2),
          ],
          counters: [`large`],
          counterShape: `array`,
          probeShape: `object`,
          divergencesAreList: false,
          browserLadders: 2,
        }),
      },
      {
        name: `probes-not-a-record`,
        enters: [`probes-not-a-record`],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          probeShape: `string`,
        }),
      },
      {
        name: `edge-values`,
        enters: [
          `probes-a-list`,
          `log-linear-with-linear-blocks`,
          `counter-at-limit`,
          `counter-without-json`,
          `node-ladder-without-points`,
        ],
        build: (base: DigestPlan): DigestPlan => ({
          ...base,
          workloads: [
            {
              bands: [`log`, `linear`],
              diverges: true,
              snippetBytes: 40,
              clusterMembers: 1,
              ladder: `no-points`,
            },
            ...base.workloads.slice(0, 2),
          ],
          counters: [`at-limit`, `over-limit`, `no-json`],
          counterShape: `object`,
          probeShape: `list`,
        }),
      },
    ],
  },
  reached: reachedDigest,
  model: (plan) => ({
    crashed: false,
    digest: sortedKeys(expectedDigest(buildReport(plan))),
    withinBudget: true,
  }),
  driver: (plan, observe) => {
    try {
      const d = buildPerfDigest(buildReport(plan))
      observe(`result`, {
        crashed: false,
        digest: sortedKeys(d),
        withinBudget: jsonBytes(d) <= budgetOf(plan),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `digest`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `over-budget`,
      history: { constructed: `pathological-clean-spec` },
      law: `digest`,
      corrupt: (trace) =>
        replaceResult({ ...readResult<object>(trace), withinBudget: false }),
    },
  ],
})
