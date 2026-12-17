import { clusterCoScalingBlocks } from './perf-analyzer'
import {
  buildCoverageSnapshot,
  fitScalingModels,
  lookupInheritedCount,
  resolveMappedLocation,
} from './perf-scanner-core'
import type { CoScalingBlockCluster } from './perf-analyzer'
import type { DecodedSourceMap, ScriptCoverageInput } from './perf-scanner-core'

/** One Pass 0 workload as the `--jitless` worker records it: a coverage snapshot per size. */
export interface RawPass0Workload {
  readonly id: string
  readonly desc?: string
  readonly sizes: ReadonlyArray<number>
  readonly expectedMaxSlope?: number
  readonly rawSnapshots: ReadonlyArray<ReadonlyArray<ScriptCoverageInput>>
}

/** A coverage block whose execution count fits a power law over the workload sizes. */
export interface Pass0Finding {
  readonly b: number
  readonly bHi: number
  readonly r2: number
  readonly counts: ReadonlyArray<number>
  readonly fnName: string
  readonly loc: string
  /** Executions per element at the largest size: count ÷ N. */
  readonly callsPerElem: number
}

export interface Pass0Result {
  readonly id: string
  readonly desc: string | undefined
  readonly sizes: ReadonlyArray<number>
  readonly expectedMaxSlope: number | null
  /** The steepest valid fit of any block, whatever its slope. */
  readonly maxObserved: Pass0Finding | null
  readonly totalHits: ReadonlyArray<number>
  readonly topSuperLinear: ReadonlyArray<Pass0Finding>
  readonly topLogLinear: ReadonlyArray<Pass0Finding>
  readonly topLinear: ReadonlyArray<Pass0Finding>
  readonly blockClusters: ReadonlyArray<CoScalingBlockCluster>
}

/** Maps a script URL and a character offset in it to `path:line:col`. */
export type ResolveCoverageLocation = (url: string, offset: number) => string

/** 1-based line and column of a character offset (the `path:line:col` convention). */
export function locateOffset(
  text: string,
  offset: number,
): { readonly line: number; readonly col: number } {
  let line = 1
  let col = 1
  for (let i = 0; i < Math.min(offset, text.length); i++) {
    if (text.charCodeAt(i) === 10) {
      line++
      col = 1
    } else {
      col++
    }
  }
  return { line, col }
}

/**
 * `path:line:col` of an offset in an emitted script: the original source
 * position when a source map covers it, otherwise the emitted position.
 */
export function formatCoverageLocation(
  filePath: string,
  text: string,
  offset: number,
  map: DecodedSourceMap | null,
): string {
  const { line, col } = locateOffset(text, offset)
  return formatMappedPosition(filePath, line, col, map)
}

/**
 * `path:line:col` of a 1-based position in an emitted script: the original
 * source position when a source map covers it, otherwise the emitted one.
 * Pass 0 (coverage offsets) and Pass D (CPU profile frames) share it.
 */
export function formatMappedPosition(
  filePath: string,
  line: number,
  col: number,
  map: DecodedSourceMap | null,
): string {
  const mapped = map ? resolveMappedLocation(map, line, col) : null
  if (mapped) {
    return `${mapped.source.replace(/^(?:\.\.\/)+/, ``)}:${mapped.line}:${mapped.col}`
  }
  return `${filePath}:${line}:${col}`
}

/** Fits every coverage block of one workload and ranks the scaling ones. */
export function analyzePass0Workload(
  workload: RawPass0Workload,
  resolveLoc: ResolveCoverageLocation,
): Pass0Result {
  const snapshots = workload.rawSnapshots.map((s) => buildCoverageSnapshot(s))
  const lastSnap = snapshots[snapshots.length - 1]
  const largestN = workload.sizes.at(-1) ?? 1
  const findings: Array<Pass0Finding> = []
  let maxValidFinding: Pass0Finding | null = null
  const seen = new Set<string>()
  for (const [url, ranges] of lastSnap?.byScript.entries() ?? []) {
    for (const r of ranges) {
      const k = `${url}|${r.start}|${r.end}|${r.fnName}`
      if (seen.has(k)) continue
      seen.add(k)
      const counts = snapshots.map((sn) =>
        lookupInheritedCount(sn, url, r.start, r.end, r.fnName),
      )
      const fit = fitScalingModels(workload.sizes, counts)
      if (!fit.valid) continue
      const entry: Pass0Finding = {
        b: Number(fit.b.toFixed(3)),
        bHi: Number(fit.bHi.toFixed(3)),
        r2: Number(fit.r2.toFixed(4)),
        counts,
        fnName: r.fnName,
        loc: resolveLoc(url, r.start),
        callsPerElem: Number(((counts.at(-1) ?? 0) / largestN).toFixed(2)),
      }
      if (
        !maxValidFinding ||
        entry.b > maxValidFinding.b ||
        (entry.b === maxValidFinding.b &&
          (entry.counts.at(-1) ?? 0) > (maxValidFinding.counts.at(-1) ?? 0))
      ) {
        maxValidFinding = entry
      }
      // Listed by its reported (rounded) slope, like the bands below.
      if (entry.b >= 0.75) findings.push(entry)
    }
  }
  findings.sort(
    (a, b) => b.b - a.b || (b.counts.at(-1) ?? 0) - (a.counts.at(-1) ?? 0),
  )
  return {
    id: workload.id,
    desc: workload.desc,
    sizes: workload.sizes,
    expectedMaxSlope: workload.expectedMaxSlope ?? null,
    maxObserved: maxValidFinding,
    totalHits: snapshots.map((s) => s.totalHits),
    topSuperLinear: findings.filter((f) => f.b >= 1.35).slice(0, 5),
    topLogLinear: findings.filter((f) => f.b >= 1.12 && f.b < 1.35).slice(0, 5),
    // Linear blocks all scale alike: read the one doing the most work per element first.
    topLinear: findings
      .filter((f) => f.b < 1.12)
      .sort((a, z) => (z.counts.at(-1) ?? 0) - (a.counts.at(-1) ?? 0))
      .slice(0, 5),
    blockClusters: clusterCoScalingBlocks(
      findings.map((f) => ({
        loc: f.loc,
        fnName: f.fnName,
        b: f.b,
        maxCount: f.counts.at(-1) ?? 0,
      })),
    ).slice(0, 6),
  }
}
