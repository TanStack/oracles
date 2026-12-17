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
      readonly expR: number | null
      readonly expR2: number | null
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

// The three functions below are adapted from regression-js 2.0.1
// (https://github.com/Tom-Alexander/regression-js), its `logarithmic` and
// `power` least-squares fits and `determinationCoefficient`, without its
// default rounding of coefficients and predictions to 2 decimals.
//
// The MIT License (MIT). Copyright (c) Tom Alexander <me@tomalexander.co.nz>
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to
// deal in the Software without restriction, including without limitation the
// rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
// sell copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions: The above
// copyright notice and this permission notice shall be included in all copies
// or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS",
// WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED
// TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
// NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
// LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF
// CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
// SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

type Point = readonly [number, number]

/** y = a + b·ln(x), least squares. */
function logarithmicFit(data: ReadonlyArray<Point>): (x: number) => number {
  const sum = [0, 0, 0, 0]
  const len = data.length
  for (const [x, y] of data) {
    sum[0]! += Math.log(x)
    sum[1]! += y * Math.log(x)
    sum[2]! += y
    sum[3]! += Math.log(x) ** 2
  }
  const b =
    (len * sum[1]! - sum[2]! * sum[0]!) / (len * sum[3]! - sum[0]! * sum[0]!)
  const a = (sum[2]! - b * sum[0]!) / len
  return (x) => a + b * Math.log(x)
}

/** y = a·x^b, least squares on ln(y) against ln(x). */
function powerFit(data: ReadonlyArray<Point>): (x: number) => number {
  const sum = [0, 0, 0, 0]
  const len = data.length
  for (const [x, y] of data) {
    sum[0]! += Math.log(x)
    sum[1]! += Math.log(y) * Math.log(x)
    sum[2]! += Math.log(y)
    sum[3]! += Math.log(x) ** 2
  }
  const b = (len * sum[1]! - sum[0]! * sum[2]!) / (len * sum[3]! - sum[0]! ** 2)
  const a = Math.exp((sum[2]! - b * sum[0]!) / len)
  return (x) => a * x ** b
}

/** r² of a fit's predictions against the observations, on their own scale. */
function determinationCoefficient(
  data: ReadonlyArray<Point>,
  predict: (x: number) => number,
): number {
  const mean = data.reduce((a, [, y]) => a + y, 0) / data.length
  const ssyy = data.reduce((a, [, y]) => a + (y - mean) ** 2, 0)
  const sse = data.reduce((a, [x, y]) => a + (y - predict(x)) ** 2, 0)
  return 1 - sse / ssyy
}

function olsR2(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>) {
  const n = xs.length
  const mx = xs.reduce((s, v) => s + v, 0) / n
  const my = ys.reduce((s, v) => s + v, 0) / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx
    const dy = ys[i]! - my
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const slope = num / denX
  const r2 = ys.every((y) => y === ys[0]) ? 1 : (num * num) / (denX * denY)
  return { slope, r2 }
}

export function fitScalingModels(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): ScalingModelFit {
  const n = xs.length
  for (let i = 1; i < n - 1; i++) {
    if (ys[i]! === 0 && ys[i - 1]! > 0 && ys[i + 1]! > 0) {
      return { valid: false, reason: `interior-zero-dropout` }
    }
  }
  if (n === 0) {
    return { valid: false, reason: `too-few-positive-points` }
  }
  if (ys[n - 1]! <= 0) {
    return { valid: false, reason: `trailing-zero` }
  }
  const pts: Array<readonly [number, number]> = []
  for (const [i, x] of xs.entries()) {
    const y = ys[i]!
    if (x > 0 && y > 0) pts.push([x, y])
  }
  // Equal last two sizes also covers a ladder of one repeated size.
  if (pts.length < 3 || pts[pts.length - 1]![0] === pts[pts.length - 2]![0]) {
    return { valid: false, reason: `too-few-positive-points` }
  }
  const lxs = pts.map((p) => Math.log(p[0]))
  const lys = pts.map((p) => Math.log(p[1]))
  const pow = olsR2(lxs, lys)
  const pLast = pts[pts.length - 1]!
  const pPrev = pts[pts.length - 2]!
  const bHi = Math.log(pLast[1] / pPrev[1]) / Math.log(pLast[0] / pPrev[0])
  // Both models are scored by r² on the raw counts, as regression-js does:
  // the R² of y and of ln y are on different scales and do not compare.
  // Two distinct sizes fit both two-parameter models exactly: no evidence.
  const distinctSizes = new Set(pts.map((p) => p[0])).size
  const isLogLike =
    distinctSizes >= 3 &&
    bHi > 0 &&
    bHi < 0.5 &&
    determinationCoefficient(pts, logarithmicFit(pts)) >
      determinationCoefficient(pts, powerFit(pts))
  let expR: number | null = null
  let expR2: number | null = null
  if (pow.slope > 2) {
    const expFit = olsR2(
      pts.map((p) => p[0]),
      lys,
    )
    expR = Math.exp(expFit.slope)
    expR2 = expFit.r2
  }
  return {
    valid: true,
    b: pow.slope,
    bHi,
    r2: pow.r2,
    isLogLike,
    expR,
    expR2,
  }
}
