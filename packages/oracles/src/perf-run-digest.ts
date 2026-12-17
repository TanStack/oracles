import type { AtlasPhase2 } from './perf-run-phase2'
import type { Pass0Result } from './perf-run-pass0'

interface DigestLadderPoint {
  readonly n: number
  readonly medianMs: number
  readonly p95Ms?: number
  readonly allocKB?: number
  readonly twin?: {
    readonly medianMs: number
    readonly allocKB?: number
  } | null
}

interface DigestNodeLadder {
  readonly desc: string
  readonly bWall: number
  readonly bTwin: number | null
  readonly warmupRegime: string
  readonly points: ReadonlyArray<DigestLadderPoint>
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
    readonly counters?: unknown
    readonly compatProbes?: unknown
    readonly nodeLadders: Readonly<Record<string, DigestNodeLadder>>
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
  readonly passDCpuAttribution: unknown
  readonly metamorphicSuite: unknown
}

/** The digest agents read instead of the raw report: anomalies, snippets and every verdict. */
export function buildPerfDigest(
  report: PerfReportForDigest,
): Record<string, unknown> {
  const { pass0, node1, autoSnippets, atlasPhase2 } = report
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
    uncaughtEscapes: pass0.uncaughtEscapes ?? [],
    errorPathEscapes: pass0.errorPathEscapes ?? [],
    retention: node1.retention,
    coverageLedger: report.coverageLedger,
    suspectUnflushedAsync: report.suspectUnflushedAsync,
    probeCalibrationWarnings: report.probeCalibrationWarnings,
    slopeViolations: report.slopeViolations,
    passDCpuAttribution: report.passDCpuAttribution,
    metamorphicSuite: report.metamorphicSuite,
    counters: node1.counters,
    compatProbes: node1.compatProbes,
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
    topLinearClusters: results
      .filter(
        (r) => r.topSuperLinear.length === 0 && r.blockClusters.length > 0,
      )
      .map((r) => ({
        id: r.id,
        totalHits: r.totalHits,
        topCluster: r.blockClusters[0] ?? null,
        snippet: autoSnippets[r.id] ?? null,
      })),
    nodeLadderVerdicts: Object.fromEntries(
      Object.entries(node1.nodeLadders).map(([k, v]) => {
        const last = v.points.at(-1)
        return [
          k,
          {
            desc: v.desc,
            bWall: v.bWall,
            bTwin: v.bTwin,
            warmupRegime: v.warmupRegime,
            maxN: last?.n ?? null,
            lastMs: last?.medianMs ?? null,
            lastP95Ms: last?.p95Ms ?? null,
            lastAllocKB: last?.allocKB ?? null,
            twinMs: last?.twin?.medianMs ?? null,
            twinAllocKB: last?.twin?.allocKB ?? null,
          },
        ]
      }),
    ),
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
