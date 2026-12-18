import { clusterCoScalingBlocks } from './perf-analyzer'
import {
  buildCoverageSnapshot,
  lookupInheritedCount,
  resolveMappedLocation,
} from './perf-scanner-core'
import type { CoScalingBlockCluster } from './perf-analyzer'
import type {
  DecodedSourceMap,
  ScalingModelFit,
  ScriptCoverageInput,
} from './perf-scanner-core'

/** The statistics Pass 0 needs, from the analysis package (decision A). */
export interface Pass0Stats {
  /** fitScalingModels of every count series over one ladder of sizes. */
  readonly fitScalingModelsBatch: (
    sizes: ReadonlyArray<number>,
    countsList: ReadonlyArray<ReadonlyArray<number>>,
  ) => Promise<ReadonlyArray<ScalingModelFit>>
  readonly theilSenSlope: (
    xs: ReadonlyArray<number>,
    ys: ReadonlyArray<number>,
  ) => Promise<number>
}

/** One Pass 0 workload as the `--jitless` worker records it: a coverage snapshot per size. */
export interface RawPass0Workload {
  readonly id: string
  readonly desc?: string
  readonly sizes: ReadonlyArray<number>
  readonly expectedMaxSlope?: number | null
  /** The baseline arm this workload varies (a flag, plugin or option turned on). */
  readonly pairsWith?: string | null
  readonly rawSnapshots: ReadonlyArray<ReadonlyArray<ScriptCoverageInput>>
}

/** A block's execution count at the largest size: what a paired-arm diff compares. */
export interface BlockCount {
  readonly loc: string
  readonly fnName: string
  readonly last: number
}

export interface PairedArmBlockDelta {
  readonly loc: string
  readonly fnName: string
  /** Extra executions per element in the variant (negative: fewer). */
  readonly perElem: number
}

export interface PairedArmDiff {
  readonly id: string
  readonly baseId: string
  /** False when the arms ran at different largest sizes, so counts do not compare. */
  readonly comparable: boolean
  readonly added: ReadonlyArray<PairedArmBlockDelta>
  readonly removed: ReadonlyArray<PairedArmBlockDelta>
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
  readonly pairsWith: string | null
  readonly blocks: ReadonlyArray<BlockCount>
  /** The Theil-Sen log-log slope of totalHits (2 decimals); null unless every size has hits. */
  readonly bBlocks: number | null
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
export async function analyzePass0Workload(
  workload: RawPass0Workload,
  resolveLoc: ResolveCoverageLocation,
  stats: Pass0Stats,
): Promise<Pass0Result> {
  const snapshots = workload.rawSnapshots.map((s) => buildCoverageSnapshot(s))
  const lastSnap = snapshots[snapshots.length - 1]
  const largestN = workload.sizes.at(-1) ?? 1
  const findings: Array<Pass0Finding> = []
  const blocks: Array<BlockCount> = []
  let maxValidFinding: Pass0Finding | null = null
  const seen = new Set<string>()
  const series: Array<{ loc: string; fnName: string; counts: Array<number> }> =
    []
  for (const [url, ranges] of lastSnap?.byScript.entries() ?? []) {
    for (const r of ranges) {
      const k = `${url}|${r.start}|${r.end}|${r.fnName}`
      if (seen.has(k)) continue
      seen.add(k)
      const counts = snapshots.map((sn) =>
        lookupInheritedCount(sn, url, r.start, r.end, r.fnName),
      )
      const loc = resolveLoc(url, r.start)
      const last = counts.at(-1) ?? 0
      if (last > 0) blocks.push({ loc, fnName: r.fnName, last })
      series.push({ loc, fnName: r.fnName, counts })
    }
  }
  // One call fits every block of the workload.
  const fits =
    series.length === 0
      ? []
      : await stats.fitScalingModelsBatch(
          workload.sizes,
          series.map((b) => b.counts),
        )
  for (const [i, { loc, fnName, counts }] of series.entries()) {
    const fit = fits[i]!
    if (!fit.valid) continue
    const entry: Pass0Finding = {
      b: Number(fit.b.toFixed(3)),
      bHi: Number(fit.bHi.toFixed(3)),
      r2: Number(fit.r2.toFixed(4)),
      counts,
      fnName,
      loc,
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
  findings.sort(
    (a, b) => b.b - a.b || (b.counts.at(-1) ?? 0) - (a.counts.at(-1) ?? 0),
  )
  // Slope bands are our calibration: N log N fits b ≈ 1.1–1.3 over a
  // 10–1000 ladder, so 1.12 and 1.35 separate linear, log-linear and
  // super-linear; 0.75 drops sub-linear blocks from the lists.
  const totalHits = snapshots.map((s) => s.totalHits)
  const bBlocks =
    totalHits.length >= 2 && totalHits.every((h) => h > 0)
      ? Number(
          (
            await stats.theilSenSlope(
              workload.sizes.map((n) => Math.log(n)),
              totalHits.map((h) => Math.log(h)),
            )
          ).toFixed(2),
        )
      : null
  return {
    id: workload.id,
    desc: workload.desc,
    sizes: workload.sizes,
    expectedMaxSlope: workload.expectedMaxSlope ?? null,
    maxObserved: maxValidFinding,
    totalHits,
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
    pairsWith: workload.pairsWith ?? null,
    blocks,
    bBlocks,
  }
}

/** Per-block differences between each variant arm and its baseline. */
export function diffPairedArms(
  results: ReadonlyArray<Pass0Result>,
): Array<PairedArmDiff> {
  const byId = new Map(results.map((r) => [r.id, r]))
  const out: Array<PairedArmDiff> = []
  for (const variant of results) {
    const at = variant.id.indexOf(`@`)
    const baseId =
      variant.pairsWith ?? (at > 0 ? variant.id.slice(0, at) : null)
    const base = baseId === null ? undefined : byId.get(baseId)
    if (!base || baseId === null) continue
    const n = variant.sizes.at(-1)
    if (n === undefined || n !== base.sizes.at(-1)) {
      out.push({
        id: variant.id,
        baseId,
        comparable: false,
        added: [],
        removed: [],
      })
      continue
    }
    const key = (b: BlockCount): string => `${b.loc}|${b.fnName}`
    const changes = new Map<string, { block: BlockCount; delta: number }>()
    for (const b of base.blocks)
      changes.set(key(b), { block: b, delta: -b.last })
    for (const b of variant.blocks) {
      const prev = changes.get(key(b))
      changes.set(key(b), { block: b, delta: (prev?.delta ?? 0) + b.last })
    }
    // An unchanged block (delta 0) falls in neither list below.
    const deltas = [...changes.values()]
      .map(({ block, delta }) => ({
        loc: block.loc,
        fnName: block.fnName,
        perElem: Number((delta / n).toFixed(2)),
      }))
      .sort(
        (a, z) =>
          Math.abs(z.perElem) - Math.abs(a.perElem) ||
          a.loc.localeCompare(z.loc),
      )
    out.push({
      id: variant.id,
      baseId,
      comparable: true,
      added: deltas.filter((d) => d.perElem > 0).slice(0, 5),
      removed: deltas.filter((d) => d.perElem < 0).slice(0, 5),
    })
  }
  return out
}
