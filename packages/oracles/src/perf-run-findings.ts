import { classifyDivergences, theilSenSlope } from './perf-analyzer'
import type { DivergenceFlag, DivergenceInput } from './perf-analyzer'
import type { Pass0Finding, Pass0Result } from './perf-run-pass0'

/** A timed point of a Node ladder (subject or twin). */
export interface LadderPoint {
  readonly n: number
  readonly medianMs: number
}

export interface NodeLadder {
  readonly points: ReadonlyArray<LadderPoint>
}

export interface BrowserLadder {
  readonly maxN: number
  readonly aLast?: { readonly medianMs: number } | null
}

export interface SuspectUnflushed {
  readonly id: string
  readonly env: `node` | `browser`
  readonly n: number
  readonly medianMs: number
}

/** Below this median a workload at N ≥ 100 did no measurable work: its async effect was never awaited. */
const UNFLUSHED_MEDIAN_MS = 0.0005

/** Ladders whose largest point (N ≥ 100) finished implausibly fast. */
export function findSuspectUnflushedAsync(
  nodeLadders: Readonly<Record<string, NodeLadder>>,
  browserLadders: Readonly<Record<string, BrowserLadder>>,
): Array<SuspectUnflushed> {
  const out: Array<SuspectUnflushed> = []
  for (const [id, ladder] of Object.entries(nodeLadders)) {
    const last = ladder.points.at(-1)
    if (last && last.n >= 100 && last.medianMs < UNFLUSHED_MEDIAN_MS) {
      out.push({ id, env: `node`, n: last.n, medianMs: last.medianMs })
    }
  }
  for (const [id, ladder] of Object.entries(browserLadders)) {
    const last = ladder.aLast
    if (last && ladder.maxN >= 100 && last.medianMs < UNFLUSHED_MEDIAN_MS) {
      out.push({ id, env: `browser`, n: ladder.maxN, medianMs: last.medianMs })
    }
  }
  return out
}

/** Warnings that a probe, not the target, is miscalibrated. */
export function findProbeCalibrationWarnings(
  retention: Readonly<
    Record<string, { readonly controlFreed?: boolean } | null>
  >,
  counters: Readonly<Record<string, unknown>> | null | undefined,
): Array<string> {
  const out: Array<string> = []
  for (const [id, r] of Object.entries(retention)) {
    if (r && r.controlFreed === false) {
      out.push(
        `retentionChecks.${id}: controlFreed is false (the probe closure likely holds a strong reference to the control)`,
      )
    }
  }
  for (const [k, v] of Object.entries(counters ?? {})) {
    if (/mutation/i.test(k) && v === 0) {
      out.push(
        `runCounters.${k} === 0 (call mo.takeRecords() synchronously before mo.disconnect())`,
      )
    }
  }
  return out
}

export interface SlopeViolation {
  readonly id: string
  readonly maxAllowed: number
  readonly observedSlope: number
  readonly fnName: string
  readonly loc: string
  readonly counts: ReadonlyArray<number>
  readonly snippet: unknown
}

/** Workloads whose steepest valid block fit exceeds their declared `expectedMaxSlope`. */
export function findSlopeViolations(
  pass0Results: ReadonlyArray<Pass0Result>,
  snippets: Readonly<Record<string, unknown>>,
): Array<SlopeViolation> {
  const out: Array<SlopeViolation> = []
  for (const r of pass0Results) {
    if (r.expectedMaxSlope === null) continue
    const top: Pass0Finding | undefined =
      r.maxObserved ??
      r.topSuperLinear[0] ??
      r.topLogLinear[0] ??
      r.topLinear[0]
    if (top && top.b > r.expectedMaxSlope) {
      out.push({
        id: r.id,
        maxAllowed: r.expectedMaxSlope,
        observedSlope: top.b,
        fnName: top.fnName,
        loc: top.loc,
        counts: top.counts,
        snippet: snippets[r.id] ?? null,
      })
    }
  }
  return out
}

/** Workloads Pass D profiles: every super-linear one and every slope violation. */
export function flaggedWorkloadIds(
  pass0Results: ReadonlyArray<Pass0Result>,
  slopeViolations: ReadonlyArray<SlopeViolation>,
): Set<string> {
  return new Set([
    ...pass0Results.filter((r) => r.topSuperLinear.length > 0).map((r) => r.id),
    ...slopeViolations.map((v) => v.id),
  ])
}

/** A node of a V8 CPU profile (`Profiler.stop`); CDP positions are 0-based. */
export interface CpuProfileNode {
  readonly hitCount?: number
  readonly callFrame: {
    readonly functionName: string
    readonly url: string
    readonly lineNumber?: number
    readonly columnNumber?: number
  }
  /** Self ticks per 1-based source line of the function. */
  readonly positionTicks?: ReadonlyArray<{
    readonly line: number
    readonly ticks: number
  }>
}

/** Maps a frame's script and 0-based position to `path:line:col` (source-mapped when possible). */
export type ResolveFrame = (url: string, line0: number, col0: number) => string

export interface CpuTopFunction {
  readonly fnName: string
  readonly url: string
  /** 1-based line in the emitted script. */
  readonly line: number
  /** Where the frame is: the original source position when a source map covers it. */
  readonly loc: string
  readonly selfPct: number
  /**
   * The function's three hottest lines, as a share of all samples. V8
   * charges a native builtin (Array.prototype.shift, splice) to its
   * JavaScript caller, so a builtin's time shows as the caller's self time
   * on the line that calls it.
   */
  readonly hotLines: ReadonlyArray<{
    readonly loc: string
    readonly pct: number
  }>
}

/**
 * The five target functions-at-a-location with the most self samples, as a
 * share of all samples. Frames are told apart by resolved location, so two
 * functions on one minified line stay separate. Frames whose script
 * `isHarness` names are the instrument: they count in the total but take no
 * place in the list.
 */
export function summarizeCpuProfile(
  nodes: ReadonlyArray<CpuProfileNode>,
  resolveFrame: ResolveFrame,
  isHarness: (url: string) => boolean,
): {
  readonly totalHits: number
  readonly topFunctions: Array<CpuTopFunction>
} {
  const groups = new Map<
    string,
    {
      top: Omit<CpuTopFunction, `selfPct` | `hotLines`>
      hits: number
      /** The script as the profile names it (empty for native frames). */
      script: string
      lineTicks: Map<number, number>
    }
  >()
  let totalHits = 0
  for (const node of nodes) {
    const hits = node.hitCount ?? 0
    if (hits <= 0) continue
    totalHits += hits
    const cf = node.callFrame
    if (isHarness(cf.url)) continue
    const line0 = cf.lineNumber ?? 0
    const fnName = cf.functionName || `(anon)`
    const loc = resolveFrame(cf.url, line0, cf.columnNumber ?? 0)
    const key = `${fnName}|${loc}`
    const group = groups.get(key) ?? {
      top: { fnName, url: cf.url || `(native)`, line: line0 + 1, loc },
      hits: 0,
      script: cf.url,
      lineTicks: new Map<number, number>(),
    }
    group.hits += hits
    for (const t of node.positionTicks ?? []) {
      group.lineTicks.set(t.line, (group.lineTicks.get(t.line) ?? 0) + t.ticks)
    }
    groups.set(key, group)
  }
  const pctOf = (n: number): number =>
    Number(((n / totalHits) * 100).toFixed(1))
  const topFunctions = [...groups.values()]
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 5)
    .map(({ top, hits, script, lineTicks }) => ({
      ...top,
      // A group exists only for positive samples, so totalHits > 0 here.
      selfPct: pctOf(hits),
      // A tick names a line, not a column: located at the line's start.
      hotLines: [...lineTicks]
        .sort((a, z) => z[1] - a[1] || a[0] - z[0])
        .slice(0, 3)
        .map(([line, ticks]) => ({
          loc: resolveFrame(script, line - 1, 0),
          pct: pctOf(ticks),
        })),
    }))
  return { totalHits, topFunctions }
}

/** The cross-instrument slopes of one workload, and the divergences they show. */
export interface DivergenceReport {
  readonly id: string
  readonly input: DivergenceInput
  readonly flags: ReadonlyArray<DivergenceFlag>
}

/** Ladder fields the measurement checks read (the runner's Node ladder). */
export interface MeasuredLadder {
  readonly bWall: number
  readonly bAlloc?: number | null
  readonly cold?: boolean
  readonly points: ReadonlyArray<{
    readonly n: number
    readonly medianMs: number
    /** Mean of the first and last samples at this size; absent when not sampled. */
    readonly warmup?: { readonly headMs: number; readonly tailMs: number }
  }>
}

/**
 * Cross-instrument divergence for every workload with a Node ladder: its wall
 * and allocation slopes against its Pass 0 work (the steepest block) and all
 * block hits, classified by classifyDivergences.
 */
export function findDivergences(
  pass0Results: ReadonlyArray<Pass0Result>,
  nodeLadders: Readonly<Record<string, MeasuredLadder>>,
): Array<DivergenceReport> {
  const pass0ById = new Map(pass0Results.map((r) => [r.id, r]))
  return Object.entries(nodeLadders).map(([id, ladder]) => {
    const p0 = pass0ById.get(id)
    const top = p0?.maxObserved ?? null
    const bBlocks =
      p0 && p0.totalHits.length >= 2 && p0.totalHits.every((h) => h > 0)
        ? Number(
            theilSenSlope(
              p0.sizes.map((n) => Math.log(n)),
              p0.totalHits.map((h) => Math.log(h)),
            ).toFixed(2),
          )
        : null
    const input: DivergenceInput = {
      bWall: ladder.bWall,
      bAlloc: ladder.bAlloc ?? null,
      bWork: top?.b ?? null,
      bBlocks,
      maxWork: top ? (top.counts.at(-1) ?? null) : null,
      isCold: ladder.cold === true,
    }
    return { id, input, flags: classifyDivergences(input) }
  })
}

export interface WarmupCollapse {
  readonly id: string
  readonly n: number
  readonly headMs: number
  readonly tailMs: number
}

/** A sample tail below this share of its head: the JIT optimized the work away. */
const COLLAPSE_RATIO = 0.1

/** Ladders whose largest point collapsed during sampling. */
export function findWarmupCollapses(
  nodeLadders: Readonly<Record<string, MeasuredLadder>>,
): Array<WarmupCollapse> {
  return Object.entries(nodeLadders).flatMap(([id, ladder]) => {
    const last = ladder.points.at(-1)
    const warm = last?.warmup
    return last && warm && warm.tailMs < COLLAPSE_RATIO * warm.headMs
      ? [{ id, n: last.n, headMs: warm.headMs, tailMs: warm.tailMs }]
      : []
  })
}

/** Below this many block hits at every size, the workload barely ran the library. */
const LOW_ACTIVITY_HITS = 10

/** Pass 0 workloads that recorded almost no library work at any size. */
export function findLowActivity(
  pass0Results: ReadonlyArray<Pass0Result>,
): Array<{ readonly id: string; readonly maxHits: number }> {
  return pass0Results.flatMap((r) => {
    const maxHits = Math.max(0, ...r.totalHits)
    return maxHits < LOW_ACTIVITY_HITS ? [{ id: r.id, maxHits }] : []
  })
}

/** A node of V8's sampling heap profile (`HeapProfiler.stopSampling`). */
export interface HeapProfileNode {
  readonly callFrame: CpuProfileNode[`callFrame`]
  readonly selfSize: number
  readonly children?: ReadonlyArray<HeapProfileNode>
}

/**
 * The heap tree as profile nodes, depth first, weighted by bytes: the input
 * summarizeCpuProfile attributes. Iterative, so a deep allocation stack
 * cannot overflow the analysis.
 */
export function flattenHeapProfile(
  head: HeapProfileNode,
): Array<CpuProfileNode> {
  const out: Array<CpuProfileNode> = []
  const stack: Array<HeapProfileNode> = [head]
  while (stack.length > 0) {
    const node = stack.pop()!
    out.push({ callFrame: node.callFrame, hitCount: node.selfSize })
    const children = node.children ?? []
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]!)
  }
  return out
}
