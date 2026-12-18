import type { DivergenceReport } from './perf-run-findings'
import type { AtlasPhase2 } from './perf-run-phase2'
import type { Pass0Result } from './perf-run-pass0'

interface DigestLadderPoint {
  readonly n: number
  readonly medianMs: number
  readonly p95Ms?: number
  readonly allocKB?: number
}

interface DigestNodeLadder {
  readonly desc: string
  readonly bWall: number
  readonly warmupRegime: string
  readonly elapsedMs: number
  readonly points: ReadonlyArray<DigestLadderPoint>
}

type RelationFinding = `a-slower` | `a-faster` | `no-difference`
type StageFinding = RelationFinding | `underpowered`

/** A Node-stage relation between two of the target's workloads (a against b). */
interface DigestRelation {
  readonly id: string
  readonly kind: string
  readonly a: string
  readonly b: string
  readonly expect: RelationFinding | null
  readonly finding: StageFinding
  readonly holds: boolean | null
  /** The largest shared size whose rounds reached the floor; null when underpowered. */
  readonly decisiveN: number | null
  /** Holm p over the stage's decisive points; null when underpowered. */
  readonly pHolm: number | null
  readonly points: ReadonlyArray<{
    readonly n: number
    readonly ratio: number
    readonly lo: number
    readonly hi: number
  }>
}

interface DigestBrowserLadder {
  readonly maxN: number
  readonly bA: number
  readonly bB: number
  readonly ratio: number | null
  readonly aLast?: { readonly medianMs: number; readonly p95Ms?: number } | null
  readonly bLast?: { readonly medianMs: number } | null
}

/** The parts of `perf-report.json` the digest reads. */
export interface PerfReportForDigest {
  readonly name: string
  readonly elapsedSec: number
  readonly pass0: {
    readonly pass0Results: ReadonlyArray<Pass0Result>
    readonly stackCeilings: unknown
    readonly uncaughtEscapes?: ReadonlyArray<unknown>
    readonly errorPathEscapes?: ReadonlyArray<unknown>
  }
  readonly node1: {
    readonly nullGate?: unknown
    readonly chainedDrift?: unknown
    readonly gcSummary?: unknown
    readonly eventLoopLagP99Ms?: unknown
    readonly retention?: unknown
    readonly jitStackCeilings?: unknown
    readonly counters?: unknown
    readonly compatProbes?: unknown
    readonly nodeLadders: Readonly<Record<string, DigestNodeLadder>>
    readonly relations: ReadonlyArray<DigestRelation>
  }
  readonly browserLadders: Readonly<Record<string, DigestBrowserLadder>>
  readonly browserFrameMetrics: unknown
  readonly browserProbes: unknown
  readonly trustedClick: unknown
  readonly retainedHeap: unknown
  readonly devResults: unknown
  readonly atlasPhase2: AtlasPhase2 | null
  readonly activeSearch: unknown
  readonly autoSnippets: Readonly<Record<string, unknown>>
  readonly coverageLedger: unknown
  readonly suspectUnflushedAsync: unknown
  readonly probeCalibrationWarnings: unknown
  readonly slopeViolations: unknown
  readonly pairedArmDiffs: unknown
  readonly divergences: ReadonlyArray<DivergenceReport>
  /** Each workload's top allocators, from its recorded heap profile. */
  readonly allocAttribution: Readonly<
    Record<
      string,
      {
        readonly sampledKB: number
        readonly topAllocators: ReadonlyArray<unknown>
      }
    >
  >
  readonly warmupCollapses: unknown
  readonly lowActivity: unknown
  /** Sections that threw: the run is incomplete. */
  readonly sectionErrors: unknown
  readonly passDCpuAttribution: unknown
  readonly metamorphicSuite: unknown
}

/** A spec-defined value larger than this is reported by its size; the report keeps it whole. */
const FREE_FORM_MAX_BYTES = 512
/** Compat divergences beyond this many are counted, not listed. */
const MAX_DIVERGENCES = 30

/** A free-form value verbatim when small, otherwise `{ omittedBytes }`. */
function keepFreeForm(value: unknown): unknown {
  // JSON.stringify returns undefined for undefined, though its type says string.
  const bytes = (JSON.stringify(value) as string | undefined)?.length ?? 0
  return bytes <= FREE_FORM_MAX_BYTES ? value : { omittedBytes: bytes }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  v !== null && typeof v === `object` && !Array.isArray(v)

function compactFields(
  record: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(record).map(([k, v]) => [k, keepFreeForm(v)]),
  )
}

/** A record keeps each field by the free-form rule; any other value is judged whole. */
function compactRecord(value: unknown): unknown {
  return isRecord(value) ? compactFields(value) : keepFreeForm(value)
}

/** Compat probes: their divergences are anomalies (first 30, with the count); other fields are free-form. */
function compactCompatProbes(value: unknown): unknown {
  if (!isRecord(value) || !Array.isArray(value.divergences)) {
    return compactRecord(value)
  }
  const { divergences, ...rest } = value as Readonly<
    Record<string, unknown> & { divergences: ReadonlyArray<unknown> }
  >
  return {
    ...compactFields(rest),
    divergenceCount: divergences.length,
    divergences: divergences.slice(0, MAX_DIVERGENCES).map(keepFreeForm),
  }
}

/**
 * The digest agents read instead of the raw report: every anomaly with its
 * evidence, one line per clean workload, and free-form spec data cut to size.
 */
export function buildPerfDigest(
  report: PerfReportForDigest,
): Record<string, unknown> {
  const { pass0, node1, autoSnippets, atlasPhase2 } = report
  // A divergence report without a flag is a clean workload, not an anomaly.
  const flagged = report.divergences.filter((d) => d.flags.length > 0)
  const results = pass0.pass0Results
  return {
    name: report.name,
    elapsedSec: report.elapsedSec,
    nullGate: node1.nullGate,
    chainedDrift: node1.chainedDrift,
    gcSummary: node1.gcSummary,
    eventLoopLagP99Ms: node1.eventLoopLagP99Ms,
    browserFrameMetrics: report.browserFrameMetrics,
    stackCeilings: pass0.stackCeilings,
    jitStackCeilings: node1.jitStackCeilings,
    uncaughtEscapes: pass0.uncaughtEscapes ?? [],
    errorPathEscapes: pass0.errorPathEscapes ?? [],
    retention: node1.retention,
    coverageLedger: report.coverageLedger,
    suspectUnflushedAsync: report.suspectUnflushedAsync,
    probeCalibrationWarnings: report.probeCalibrationWarnings,
    slopeViolations: report.slopeViolations,
    pairedArmDiffs: report.pairedArmDiffs,
    divergences: flagged,
    // Where each anomaly's bytes were allocated: its top three allocators.
    allocHotspots: flagged.flatMap((d) => {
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
    }),
    warmupCollapses: report.warmupCollapses,
    lowActivity: report.lowActivity,
    sectionErrors: report.sectionErrors,
    passDCpuAttribution: report.passDCpuAttribution,
    metamorphicSuite: report.metamorphicSuite,
    counters: compactRecord(node1.counters),
    compatProbes: compactCompatProbes(node1.compatProbes),
    browserProbes: report.browserProbes,
    trustedClick: report.trustedClick,
    retainedHeap: report.retainedHeap,
    devResults: report.devResults,
    superLinearClusters: results
      .filter((r) => r.topSuperLinear.length > 0)
      .map((r) => ({
        id: r.id,
        topCluster: r.blockClusters[0] ?? null,
        snippet: autoSnippets[r.id] ?? null,
      })),
    logLinearClusters: results
      .filter((r) => r.topSuperLinear.length === 0 && r.topLogLinear.length > 0)
      .map((r) => ({
        id: r.id,
        top: r.topLogLinear[0] ?? null,
        snippet: autoSnippets[r.id] ?? null,
      })),
    // A clean linear workload is one line: its block with the most calls per element.
    linearHotspots: results.flatMap((r) => {
      const top = r.topLinear[0]
      if (r.topSuperLinear.length > 0 || r.topLogLinear.length > 0 || !top) {
        return []
      }
      return [
        {
          id: r.id,
          fnName: top.fnName,
          loc: top.loc,
          b: top.b,
          callsPerElem: top.callsPerElem,
        },
      ]
    }),
    nodeLadderVerdicts: Object.fromEntries(
      Object.entries(node1.nodeLadders).map(([k, v]) => {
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
    ),
    // A relation that found a difference, or failed its expectation.
    relationFindings: node1.relations
      .filter(
        (r) =>
          r.points.length > 0 &&
          (r.finding !== `no-difference` || r.holds === false),
      )
      .map((r) => {
        // At the decisive size; an underpowered relation at its largest.
        const at =
          r.points.find((pt) => pt.n === r.decisiveN) ?? r.points.at(-1)!
        return {
          id: r.id,
          kind: r.kind,
          a: r.a,
          b: r.b,
          expect: r.expect,
          finding: r.finding,
          holds: r.holds,
          n: at.n,
          ratio: at.ratio,
          lo: at.lo,
          hi: at.hi,
          pHolm: r.pHolm,
        }
      }),
    browserLadderVerdicts: Object.fromEntries(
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
    ),
    primBoxes: atlasPhase2?.prim ?? null,
    topFanova: atlasPhase2?.fanovaWall ?? null,
    dolanMore: atlasPhase2?.dolanMore ?? null,
    activeSearch: report.activeSearch,
  }
}
