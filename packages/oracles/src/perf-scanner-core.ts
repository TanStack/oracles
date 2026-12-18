export interface SourceMapV3Input {
  readonly mappings: string
  readonly sources: ReadonlyArray<string>
  readonly sourcesContent?: ReadonlyArray<string | null>
}

export interface DecodedSourceMap {
  readonly sources: ReadonlyArray<string>
  readonly contentLines: ReadonlyArray<ReadonlyArray<string> | null>
  readonly lines: ReadonlyArray<
    ReadonlyArray<readonly [number, number, number, number]>
  >
}

export interface MappedLocation {
  readonly source: string
  readonly line: number
  readonly col: number
  readonly snippet: string
}

export interface CoverageRangeInput {
  readonly startOffset: number
  readonly endOffset: number
  readonly count: number
}

export interface ScriptCoverageInput {
  readonly url: string
  readonly functions: ReadonlyArray<{
    readonly functionName: string
    readonly ranges: ReadonlyArray<CoverageRangeInput>
  }>
}

export interface CoverageRangeEntry {
  readonly url: string
  readonly start: number
  readonly end: number
  readonly span: number
  readonly fnName: string
  readonly count: number
}

export interface CoverageSnapshot {
  readonly byScript: ReadonlyMap<string, ReadonlyArray<CoverageRangeEntry>>
  readonly keys: ReadonlyMap<string, number>
  readonly totalHits: number
}

export type ScalingModelFit =
  | {
      readonly valid: false
      readonly reason:
        `interior-zero-dropout` | `trailing-zero` | `too-few-positive-points`
    }
  | {
      readonly valid: true
      readonly b: number
      readonly bHi: number
      readonly r2: number
      readonly isLogLike: boolean
      /** Fit only when the Theil-Sen log-log slope exceeds 2.2. */
      readonly expR: number | null
      readonly expR2: number | null
      /** Whether the exponential model's AIC beats the power law's. */
      readonly expWins: boolean | null
    }

const VLQ_CHARS = `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/`

export function decodeSourceMapV3(map: SourceMapV3Input): DecodedSourceMap {
  const sourcesContent = map.sourcesContent ?? []
  const contentLines = map.sources.map((_, idx) => {
    const content = sourcesContent[idx]
    return typeof content === `string` ? content.split(/\r?\n/) : null
  })
  const mappings = map.mappings
  const lines: Array<Array<readonly [number, number, number, number]>> = []
  let lineSegs: Array<readonly [number, number, number, number]> = []
  let genCol = 0
  let srcIdx = 0
  let origLine = 0
  let origCol = 0
  let i = 0
  const len = mappings.length

  const hasMoreFields = () =>
    i < len && mappings.charCodeAt(i) !== 44 && mappings.charCodeAt(i) !== 59

  const readVlq = () => {
    let result = 0
    let shift = 0
    let digit: number
    do {
      if (i >= len) {
        throw new RangeError(`Truncated VLQ sequence in source map mappings`)
      }
      digit = VLQ_CHARS.indexOf(mappings[i++]!)
      if (digit < 0) {
        throw new RangeError(`Invalid base64 VLQ character in source map`)
      }
      result += (digit & 31) << shift
      shift += 5
    } while ((digit & 32) !== 0)
    return (result & 1) === 1 ? -(result >> 1) : result >> 1
  }

  while (i < len) {
    const ch = mappings.charCodeAt(i)
    if (ch === 59) {
      lines.push(lineSegs)
      lineSegs = []
      genCol = 0
      i++
      continue
    }
    if (ch === 44) {
      i++
      continue
    }
    genCol += readVlq()
    if (hasMoreFields()) {
      srcIdx += readVlq()
      origLine += readVlq()
      origCol += readVlq()
      if (hasMoreFields()) readVlq()
      lineSegs.push([genCol, srcIdx, origLine, origCol])
    } else {
      lineSegs.push([genCol, -1, 0, 0])
    }
  }
  lines.push(lineSegs)
  return { sources: [...map.sources], contentLines, lines }
}

export function resolveMappedLocation(
  map: DecodedSourceMap,
  genLine1: number,
  genCol1: number,
): MappedLocation | null {
  const segs = map.lines[genLine1 - 1]
  if (!segs || segs.length === 0) return null
  const targetCol = genCol1 - 1
  if (segs[0]![0] > targetCol) return null
  let lo = 0
  let hi = segs.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (segs[mid]![0] <= targetCol) lo = mid
    else hi = mid - 1
  }
  const [, srcIdx, origLine0, origCol0] = segs[lo]!
  if (srcIdx < 0) return null
  const source = map.sources[srcIdx]
  if (!source) return null
  const lines = map.contentLines[srcIdx]
  const lineText = lines ? (lines[origLine0] ?? ``) : ``
  const snippet = lineText.slice(origCol0, origCol0 + 120).trim()
  return {
    source,
    line: origLine0 + 1,
    col: origCol0 + 1,
    snippet,
  }
}

export function buildCoverageSnapshot(
  scripts: ReadonlyArray<ScriptCoverageInput>,
): CoverageSnapshot {
  const byScript = new Map<string, Array<CoverageRangeEntry>>()
  const keys = new Map<string, number>()
  let totalHits = 0
  for (const script of scripts) {
    const ranges = byScript.get(script.url) ?? []
    for (const fn of script.functions) {
      const fnName = fn.functionName || `(anon)`
      for (const range of fn.ranges) {
        const entry: CoverageRangeEntry = {
          url: script.url,
          start: range.startOffset,
          end: range.endOffset,
          span: range.endOffset - range.startOffset,
          fnName,
          count: range.count,
        }
        ranges.push(entry)
        const key = `${script.url}|${range.startOffset}|${range.endOffset}|${fnName}`
        const prev = keys.get(key)
        keys.set(
          key,
          prev === undefined ? range.count : Math.max(prev, range.count),
        )
        totalHits += range.count
      }
    }
    byScript.set(script.url, ranges)
  }
  for (const ranges of byScript.values()) {
    ranges.sort((a, b) => a.span - b.span || b.count - a.count)
  }
  return { byScript, keys, totalHits }
}

export function lookupInheritedCount(
  snapshot: CoverageSnapshot,
  url: string,
  start: number,
  end: number,
  fnName: string,
): number {
  const exact = snapshot.keys.get(`${url}|${start}|${end}|${fnName}`)
  if (exact !== undefined) return exact
  const ranges = snapshot.byScript.get(url)
  if (!ranges) return 0
  for (const r of ranges) {
    if (r.fnName === fnName && r.start <= start && r.end >= end) return r.count
  }
  return 0
}
