/**
 * This oracle owns the pure V8 coverage and source-map core in
 * `src/perf-scanner-core.ts`: Source Map v3 VLQ decoding and location lookup
 * (`decodeSourceMapV3`, `resolveMappedLocation`), V8 nested range inheritance
 * (`buildCoverageSnapshot`, `lookupInheritedCount`), and scaling-model
 * classification (`fitScalingModels`), checked on their return values.
 *
 * ```ts
 * resolveMappedLocation(decodeSourceMapV3(map), 1, 15) // → { source: `src/a.ts`, line: 4, col: 3, snippet }
 * lookupInheritedCount(snapshot, `file:///a.js`, 10, 20, `f`) // → child count, or innermost enclosing parent count
 * fitScalingModels([10, 30, 90], [30, 0, 270]) // → { valid: false, reason: `interior-zero-dropout` }
 * fitScalingModels([10, 30, 90], [100, 900, 8100]) // → { valid: true, b: 2, isLogLike: false, expR: null, expWins: null }
 * ```
 *
 * V8's `Profiler.takePreciseCoverage` omits any child block range whose
 * execution count equals its enclosing parent's count, and drops hot block
 * counters to `0` mid-ladder under JIT tier-up; meanwhile minified production
 * bundles report 1-line offsets that require Source Map v3 VLQ decoding.
 *
 * Three pure parts carry the scanner: the **source-map decoder** translates
 * generated `(line, col)` positions back to original `source:line:col` and
 * snippet; the **coverage snapshot** indexes ranges by script and resolves
 * omitted children via innermost enclosing `[start, end]`; and the **scaling
 * fitter** rejects interior zero-dropouts and distinguishes `O(log N)`,
 * `O(N^b)`, and `O(r^L)` curves.
 *
 * - For every valid Source Map v3 table encoded from sorted segments (including
 *   1-field unmapped segments, 4-field segments, 5-field named segments, and
 *   empty source names), `decodeSourceMapV3` and `resolveMappedLocation`
 *   recover the exact original source, 1-based line, 1-based column, and
 *   snippet, and return `null` on unmapped lines, empty sources, or positions
 *   before the first segment
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every nested interval tree of V8 function ranges (including anonymous
 *   functions, duplicate-range max-count resolution, sibling functions sharing
 *   a span, and omitted child ranges), `buildCoverageSnapshot` and
 *   `lookupInheritedCount` report exact `totalHits`, exact `url`/`fnName`
 *   entries, and exact inherited counts from the innermost enclosing range,
 *   returning `0` for unknown scripts or unenclosed spans
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every positive scale ladder `xs`, `fitScalingModels` rejects ladders
 *   with interior zero-dropouts, trailing zeros, or fewer than 3 positive
 *   points, flags pure `c * log(N)` curves as `isLogLike: true`, recovers
 *   exact power-law slopes `b`, `bHi`, and `r2` for `c * N^b`, and populates
 *   `expR`, `expR2` and `expWins` (AIC) only when the Theil-Sen slope exceeds 2.2
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * Each law uses an independent reference encoder, full-tree table, or analytic
 * curve generator.
 *
 * Limits: Source Map v3 indexed/sectioned maps are outside scope.
 */
import { resolve } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  buildCoverageSnapshot,
  decodeSourceMapV3,
  lookupInheritedCount,
  resolveMappedLocation,
} from '../src/perf-scanner-core.js'
import { startAnalysis } from '../src/analysis-bridge'
import type { Observation } from '../src/index.js'
import type { ScriptCoverageInput } from '../src/perf-scanner-core.js'
import type { ScalingModelFit } from '../src/perf-scanner-core'

/** The fits run in the Python analysis package (decision A, 2026-12-17). */
const analysis = startAnalysis(resolve(process.cwd(), `analysis`))
const fitScalingModels = (
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): Promise<ScalingModelFit> =>
  analysis.call(`fitScalingModels`, xs, ys) as Promise<ScalingModelFit>

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: Source Map v3 VLQ decoding & resolution (independent VLQ encoder)
// ============================================================================
const B64 = `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/`

function encodeVlq(value: number): string {
  let vlq = value < 0 ? (-value << 1) | 1 : value << 1
  let out = ``
  do {
    let digit = vlq & 31
    vlq >>>= 5
    if (vlq > 0) digit |= 32
    out += B64[digit]!
  } while (vlq > 0)
  return out
}

type MapSeg = {
  readonly genLine0: number
  readonly genCol0: number
  readonly unmapped: boolean
  readonly srcIdx: number
  readonly origLine0: number
  readonly origCol0: number
  readonly includeNameIdx: boolean
}

type SourceMapHistory = {
  readonly segs: Array<MapSeg>
  readonly withContent: boolean
  readonly emptySecondSource: boolean
  readonly queryLine1: number
  readonly queryCol1: number
}

const sourceMapHistoryArb: fc.Arbitrary<SourceMapHistory> = fc.record({
  segs: fc.array(
    fc.record({
      genLine0: fc.integer({ min: 0, max: 2 }),
      genCol0: fc.integer({ min: 0, max: 60 }),
      unmapped: fc.boolean(),
      srcIdx: fc.integer({ min: 0, max: 1 }),
      origLine0: fc.integer({ min: 0, max: 3 }),
      origCol0: fc.integer({ min: 0, max: 12 }),
      includeNameIdx: fc.boolean(),
    }),
    { minLength: 1, maxLength: 8 },
  ),
  withContent: fc.boolean(),
  emptySecondSource: fc.boolean(),
  queryLine1: fc.integer({ min: 0, max: 4 }),
  queryCol1: fc.integer({ min: 0, max: 65 }),
})

function normalizeSegs(segs: ReadonlyArray<MapSeg>): Array<MapSeg> {
  const byKey = new Map<string, MapSeg>()
  for (const s of segs) {
    byKey.set(`${s.genLine0}:${s.genCol0}`, s)
  }
  return [...byKey.values()].sort(
    (a, b) => a.genLine0 - b.genLine0 || a.genCol0 - b.genCol0,
  )
}

function encodeMapFromSegs(
  sorted: ReadonlyArray<MapSeg>,
  withContent: boolean,
  emptySecondSource: boolean,
) {
  const sources = [`src/alpha.ts`, emptySecondSource ? `` : `src/beta.ts`]
  const contents = [
    `const a0 = 1;\nconst a1 = 2;\nconst a2 = 3;\nconst a3 = 4;`,
    `function b0() {}\nfunction b1() {}\nfunction b2() {}\nfunction b3() {}`,
  ]
  const maxLine = sorted.reduce((m, s) => Math.max(m, s.genLine0), 0)
  const perLine: Array<Array<MapSeg>> = Array.from(
    { length: maxLine + 1 },
    () => [],
  )
  for (const s of sorted) perLine[s.genLine0]!.push(s)

  let prevSrc = 0
  let prevOrigLine = 0
  let prevOrigCol = 0
  let prevName = 0
  const lineStrings = perLine.map((lineSegs) => {
    let prevGenCol = 0
    return lineSegs
      .map((s) => {
        const genPart = encodeVlq(s.genCol0 - prevGenCol)
        prevGenCol = s.genCol0
        if (s.unmapped) return genPart
        let chunk =
          genPart +
          encodeVlq(s.srcIdx - prevSrc) +
          encodeVlq(s.origLine0 - prevOrigLine) +
          encodeVlq(s.origCol0 - prevOrigCol)
        if (s.includeNameIdx) {
          chunk += encodeVlq(1 - prevName)
          prevName = 1
        }
        prevSrc = s.srcIdx
        prevOrigLine = s.origLine0
        prevOrigCol = s.origCol0
        return chunk
      })
      .join(`,`)
  })
  return {
    sources,
    contents,
    map: {
      mappings: lineStrings.join(`;`),
      sources,
      sourcesContent: withContent ? contents : undefined,
    },
  }
}

function expectedLookup(h: SourceMapHistory) {
  const sorted = normalizeSegs(h.segs)
  const { sources, contents } = encodeMapFromSegs(
    sorted,
    h.withContent,
    h.emptySecondSource,
  )
  if (h.queryLine1 < 1 || h.queryCol1 < 1) return null
  const targetLine = h.queryLine1 - 1
  const targetCol = h.queryCol1 - 1
  const onLine = sorted.filter((s) => s.genLine0 === targetLine)
  let match: MapSeg | null = null
  for (const s of onLine) {
    if (s.genCol0 <= targetCol) match = s
  }
  if (!match || match.unmapped) return null
  const source = sources[match.srcIdx]
  if (!source) return null
  const snippet = h.withContent
    ? (contents[match.srcIdx]!.split(`\n`)[match.origLine0] ?? ``)
        .slice(match.origCol0)
        .trim()
    : ``
  return {
    source,
    line: match.origLine0 + 1,
    col: match.origCol0 + 1,
    snippet,
  }
}

oracleProperty({
  id: `perf-scanner-core.source-map-vlq`,
  owns: [
    `src/perf-scanner-core.ts#VLQ_CHARS`,
    `src/perf-scanner-core.ts#decodeSourceMapV3`,
    `src/perf-scanner-core.ts#resolveMappedLocation`,
  ],
  law: {
    statement: `For every valid Source Map v3 mapping table, decodeSourceMapV3 and resolveMappedLocation recover the exact original source, 1-based line, 1-based column, and snippet for any queried (line, col), and return null on unmapped lines, empty sources, or positions before the first segment.`,
    authority: `skill-retrospective Gap 8 (resolve Pass 0 (line, col) on minified production bundles through the adjacent source map by decoding VLQ mappings), retrospective shared by Kyle Mathews 2026-12-16T04:58Z; oracles-performance SKILL.md module list (Source Map v3 VLQ decoder); format: Source Map Revision 3`,
    limits: `Sectioned/indexed source maps are not supported.`,
  },
  model: (h) => ({ crashed: false, loc: expectedLookup(h) }),
  histories: {
    arbitrary: sourceMapHistoryArb,
    runs: 100,
    fixedSeeds: [20261216],
    states: [
      `exact-hit-with-content`,
      `hit-without-content`,
      `unmapped-one-field-seg`,
      `empty-source-name`,
      `query-before-first-seg`,
      `query-unmapped-line`,
      `negative-vlq-delta`,
    ],
    constructed: [
      {
        name: `exact-hit-with-content`,
        enters: [`exact-hit-with-content`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 4,
              unmapped: false,
              srcIdx: 0,
              origLine0: 2,
              origCol0: 6,
              includeNameIdx: true,
            },
          ],
          withContent: true,
          emptySecondSource: false,
          queryLine1: 1,
          queryCol1: 5,
        }),
      },
      {
        name: `hit-without-content`,
        enters: [`hit-without-content`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 1,
              genCol0: 2,
              unmapped: false,
              srcIdx: 1,
              origLine0: 1,
              origCol0: 0,
              includeNameIdx: false,
            },
          ],
          withContent: false,
          emptySecondSource: false,
          queryLine1: 2,
          queryCol1: 10,
        }),
      },
      {
        name: `unmapped-one-field-seg`,
        enters: [`unmapped-one-field-seg`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 0,
              unmapped: true,
              srcIdx: 0,
              origLine0: 0,
              origCol0: 0,
              includeNameIdx: false,
            },
            {
              genLine0: 0,
              genCol0: 8,
              unmapped: false,
              srcIdx: 0,
              origLine0: 1,
              origCol0: 2,
              includeNameIdx: false,
            },
            {
              genLine0: 1,
              genCol0: 4,
              unmapped: true,
              srcIdx: 0,
              origLine0: 0,
              origCol0: 0,
              includeNameIdx: false,
            },
          ],
          withContent: true,
          emptySecondSource: false,
          queryLine1: 1,
          queryCol1: 9,
        }),
      },
      {
        name: `empty-source-name`,
        enters: [`empty-source-name`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 0,
              unmapped: false,
              srcIdx: 1,
              origLine0: 0,
              origCol0: 0,
              includeNameIdx: false,
            },
          ],
          withContent: true,
          emptySecondSource: true,
          queryLine1: 1,
          queryCol1: 1,
        }),
      },
      {
        name: `query-before-first-seg`,
        enters: [`query-before-first-seg`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 10,
              unmapped: false,
              srcIdx: 0,
              origLine0: 0,
              origCol0: 0,
              includeNameIdx: false,
            },
          ],
          withContent: true,
          emptySecondSource: false,
          queryLine1: 1,
          queryCol1: 3,
        }),
      },
      {
        name: `query-unmapped-line`,
        enters: [`query-unmapped-line`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 0,
              unmapped: false,
              srcIdx: 0,
              origLine0: 0,
              origCol0: 0,
              includeNameIdx: false,
            },
          ],
          withContent: true,
          emptySecondSource: false,
          queryLine1: 4,
          queryCol1: 1,
        }),
      },
      {
        name: `negative-vlq-delta`,
        enters: [`negative-vlq-delta`],
        build: (): SourceMapHistory => ({
          segs: [
            {
              genLine0: 0,
              genCol0: 2,
              unmapped: false,
              srcIdx: 1,
              origLine0: 3,
              origCol0: 10,
              includeNameIdx: true,
            },
            {
              genLine0: 0,
              genCol0: 20,
              unmapped: false,
              srcIdx: 0,
              origLine0: 1,
              origCol0: 2,
              includeNameIdx: true,
            },
          ],
          withContent: true,
          emptySecondSource: false,
          queryLine1: 1,
          queryCol1: 21,
        }),
      },
    ],
  },
  reached: (h) => {
    const sorted = normalizeSegs(h.segs)
    const exp = expectedLookup(h)
    const states: Array<string> = []
    if (sorted.some((s) => s.unmapped)) states.push(`unmapped-one-field-seg`)
    if (
      h.emptySecondSource &&
      sorted.some((s) => !s.unmapped && s.srcIdx === 1)
    ) {
      states.push(`empty-source-name`)
    }
    if (exp && h.withContent) states.push(`exact-hit-with-content`)
    if (exp && !h.withContent) states.push(`hit-without-content`)
    if (!exp && h.queryLine1 >= 1) {
      const onLine = sorted.some(
        (s) => s.genLine0 === h.queryLine1 - 1 && !s.unmapped,
      )
      states.push(onLine ? `query-before-first-seg` : `query-unmapped-line`)
    }
    const mapped = sorted.filter((s) => !s.unmapped)
    for (let i = 1; i < mapped.length; i++) {
      if (mapped[i]!.origLine0 < mapped[i - 1]!.origLine0) {
        states.push(`negative-vlq-delta`)
        break
      }
    }
    return states
  },
  driver: (h, observe) => {
    const sorted = normalizeSegs(h.segs)
    const { map } = encodeMapFromSegs(
      sorted,
      h.withContent,
      h.emptySecondSource,
    )
    try {
      const decoded = decodeSourceMapV3(map)
      const loc = resolveMappedLocation(decoded, h.queryLine1, h.queryCol1)
      observe(`result`, { crashed: false, loc })
    } catch {
      observe(`result`, { crashed: true, loc: null })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `source-map-vlq-resolution`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `off-by-one-line-rejected`,
      history: { constructed: `exact-hit-with-content` },
      law: `source-map-vlq-resolution`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          loc: {
            source: `src/alpha.ts`,
            line: 2,
            col: 7,
            snippet: `a2 = 3;`,
          },
        }),
    },
  ],
})

// ============================================================================
// Law 2: V8 nested range inheritance & snapshot metadata
// ============================================================================
type RangeTreeHistory = {
  readonly outerCount: number
  readonly midCount: number
  readonly innerCount: number
  readonly siblingOuterCount: number
  readonly dupHigherCount: number
  readonly anonymousFn: boolean
  readonly omitEqualMid: boolean
  readonly omitEqualInner: boolean
  readonly queryTarget:
    | `outer`
    | `mid`
    | `inner`
    | `inner-boundary`
    | `sibling-fn`
    | `unknown-script`
    | `outside`
}

const rangeTreeHistoryArb: fc.Arbitrary<RangeTreeHistory> = fc.record({
  outerCount: fc.integer({ min: 0, max: 50 }),
  midCount: fc.integer({ min: 0, max: 50 }),
  innerCount: fc.integer({ min: 0, max: 50 }),
  siblingOuterCount: fc.integer({ min: 0, max: 50 }),
  dupHigherCount: fc.integer({ min: 0, max: 60 }),
  anonymousFn: fc.boolean(),
  omitEqualMid: fc.boolean(),
  omitEqualInner: fc.boolean(),
  queryTarget: fc.constantFrom(
    `outer` as const,
    `mid` as const,
    `inner` as const,
    `inner-boundary` as const,
    `sibling-fn` as const,
    `unknown-script` as const,
    `outside` as const,
  ),
})

function effectiveTreeCounts(h: RangeTreeHistory) {
  const outer = h.outerCount
  const mid = h.omitEqualMid ? outer : h.midCount
  const inner = h.omitEqualInner ? mid : h.innerCount
  return { outer, mid, inner }
}

oracleProperty({
  id: `perf-scanner-core.v8-range-inheritance`,
  owns: [
    `src/perf-scanner-core.ts#buildCoverageSnapshot`,
    `src/perf-scanner-core.ts#lookupInheritedCount`,
  ],
  law: {
    statement: `For every nested V8 coverage interval tree (including anonymous functions, duplicate-key max counts, and sibling functions sharing a span), buildCoverageSnapshot and lookupInheritedCount report exact totalHits, exact entry metadata, and exact inherited counts from the innermost enclosing range, returning 0 for unknown scripts or spans outside every range.`,
    authority: `skill-retrospective Gap 3 (Pass 0 measures with node --jitless V8 Precise Coverage), retrospective shared by Kyle Mathews 2026-12-16T04:58Z; oracles-performance SKILL.md core invariant 2 (Tier 1: V8 Precise Coverage on unmodified production bundles)`,
    limits: `Assumes valid non-crossing V8 nested interval trees.`,
  },
  model: (h) => {
    const { outer, mid, inner } = effectiveTreeCounts(h)
    const effectiveOuter = Math.max(outer, h.dupHigherCount)
    const effectiveMid = h.omitEqualMid ? effectiveOuter : mid
    const effectiveInner = h.omitEqualInner ? effectiveMid : inner
    const primaryFn = h.anonymousFn ? `(anon)` : `work`
    let expectedCount = 0
    switch (h.queryTarget) {
      case `outer`:
        expectedCount = effectiveOuter
        break
      case `mid`:
        expectedCount = effectiveMid
        break
      case `inner`:
        expectedCount = effectiveInner
        break
      case `inner-boundary`:
        expectedCount = effectiveMid
        break
      case `sibling-fn`:
        expectedCount = h.siblingOuterCount
        break
      case `unknown-script`:
      case `outside`:
        expectedCount = 0
        break
    }
    const totalHits =
      outer +
      h.dupHigherCount +
      (h.omitEqualMid ? 0 : mid) +
      (h.omitEqualInner ? 0 : inner) +
      h.siblingOuterCount
    return {
      crashed: false,
      count: expectedCount,
      totalHits,
      primaryUrl: `file:///target.js`,
      primaryFn,
    }
  },
  histories: {
    arbitrary: rangeTreeHistoryArb,
    runs: 100,
    fixedSeeds: [20261216],
    states: [
      `inherited-from-parent`,
      `inherited-from-grandparent`,
      `inherited-boundary-offsets`,
      `sibling-same-span`,
      `duplicate-key-max`,
      `anonymous-fn`,
      `unknown-script`,
      `outside-span`,
    ],
    constructed: [
      {
        name: `inherited-from-parent`,
        enters: [`inherited-from-parent`],
        build: (): RangeTreeHistory => ({
          outerCount: 10,
          midCount: 25,
          innerCount: 25,
          siblingOuterCount: 4,
          dupHigherCount: 5,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: true,
          queryTarget: `inner`,
        }),
      },
      {
        name: `inherited-from-grandparent`,
        enters: [`inherited-from-grandparent`],
        build: (): RangeTreeHistory => ({
          outerCount: 40,
          midCount: 40,
          innerCount: 40,
          siblingOuterCount: 7,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: true,
          omitEqualInner: true,
          queryTarget: `inner`,
        }),
      },
      {
        name: `inherited-boundary-offsets`,
        enters: [`inherited-boundary-offsets`],
        build: (): RangeTreeHistory => ({
          outerCount: 10,
          midCount: 25,
          innerCount: 25,
          siblingOuterCount: 4,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: true,
          queryTarget: `inner-boundary`,
        }),
      },
      {
        name: `sibling-same-span`,
        enters: [`sibling-same-span`],
        build: (): RangeTreeHistory => ({
          outerCount: 10,
          midCount: 20,
          innerCount: 5,
          siblingOuterCount: 33,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: false,
          queryTarget: `sibling-fn`,
        }),
      },
      {
        name: `duplicate-key-max`,
        enters: [`duplicate-key-max`],
        build: (): RangeTreeHistory => ({
          outerCount: 45,
          midCount: 20,
          innerCount: 5,
          siblingOuterCount: 3,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: false,
          queryTarget: `outer`,
        }),
      },
      {
        name: `anonymous-fn`,
        enters: [`anonymous-fn`],
        build: (): RangeTreeHistory => ({
          outerCount: 12,
          midCount: 12,
          innerCount: 12,
          siblingOuterCount: 3,
          dupHigherCount: 12,
          anonymousFn: true,
          omitEqualMid: true,
          omitEqualInner: true,
          queryTarget: `outer`,
        }),
      },
      {
        name: `unknown-script`,
        enters: [`unknown-script`],
        build: (): RangeTreeHistory => ({
          outerCount: 10,
          midCount: 20,
          innerCount: 5,
          siblingOuterCount: 3,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: false,
          queryTarget: `unknown-script`,
        }),
      },
      {
        name: `outside-span`,
        enters: [`outside-span`],
        build: (): RangeTreeHistory => ({
          outerCount: 10,
          midCount: 20,
          innerCount: 5,
          siblingOuterCount: 3,
          dupHigherCount: 10,
          anonymousFn: false,
          omitEqualMid: false,
          omitEqualInner: false,
          queryTarget: `outside`,
        }),
      },
    ],
  },
  reached: (h) => {
    const states: Array<string> = []
    if (h.anonymousFn) states.push(`anonymous-fn`)
    if (h.outerCount > h.dupHigherCount && h.queryTarget === `outer`) {
      states.push(`duplicate-key-max`)
    }
    if (h.queryTarget === `sibling-fn`) states.push(`sibling-same-span`)
    if (h.queryTarget === `unknown-script`) states.push(`unknown-script`)
    if (h.queryTarget === `outside`) states.push(`outside-span`)
    if (
      h.queryTarget === `inner-boundary` &&
      h.omitEqualInner &&
      !h.omitEqualMid
    ) {
      states.push(`inherited-boundary-offsets`)
    }
    if (h.queryTarget === `inner`) {
      if (h.omitEqualInner && h.omitEqualMid) {
        states.push(`inherited-from-grandparent`)
      } else if (h.omitEqualInner && !h.omitEqualMid) {
        states.push(`inherited-from-parent`)
      }
    }
    return states
  },
  driver: (h, observe) => {
    const { outer, mid, inner } = effectiveTreeCounts(h)
    const ranges = [
      { startOffset: 0, endOffset: 100, count: outer },
      { startOffset: 0, endOffset: 100, count: h.dupHigherCount },
    ]
    if (!h.omitEqualMid) {
      ranges.push({ startOffset: 10, endOffset: 80, count: mid })
    }
    if (!h.omitEqualInner) {
      ranges.push({ startOffset: 20, endOffset: 40, count: inner })
    }
    const primaryFn = h.anonymousFn ? `(anon)` : `work`
    const scripts: Array<ScriptCoverageInput> = [
      {
        url: `file:///target.js`,
        functions: [
          { functionName: h.anonymousFn ? `` : `work`, ranges },
          {
            functionName: `sibling`,
            ranges: [
              { startOffset: 0, endOffset: 100, count: h.siblingOuterCount },
            ],
          },
        ],
      },
    ]
    try {
      const snap = buildCoverageSnapshot(scripts)
      const queryMap = {
        outer: { url: `file:///target.js`, start: 0, end: 100, fn: primaryFn },
        mid: { url: `file:///target.js`, start: 10, end: 80, fn: primaryFn },
        inner: { url: `file:///target.js`, start: 20, end: 40, fn: primaryFn },
        'inner-boundary': {
          url: `file:///target.js`,
          start: 15,
          end: 75,
          fn: primaryFn,
        },
        'sibling-fn': {
          url: `file:///target.js`,
          start: 0,
          end: 100,
          fn: `sibling`,
        },
        'unknown-script': {
          url: `file:///other.js`,
          start: 20,
          end: 40,
          fn: primaryFn,
        },
        outside: {
          url: `file:///target.js`,
          start: 120,
          end: 140,
          fn: primaryFn,
        },
      }
      const q = queryMap[h.queryTarget]
      const count = lookupInheritedCount(snap, q.url, q.start, q.end, q.fn)
      const outerEntry = snap.byScript
        .get(`file:///target.js`)
        ?.find((r) => r.start === 0 && r.end === 100 && r.fnName === primaryFn)
      observe(`result`, {
        crashed: false,
        count,
        totalHits: snap.totalHits,
        primaryUrl: outerEntry?.url ?? ``,
        primaryFn: outerEntry?.fnName ?? ``,
      })
    } catch {
      observe(`result`, {
        crashed: true,
        count: -1,
        totalHits: -1,
        primaryUrl: ``,
        primaryFn: ``,
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `v8-range-inheritance`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `omitted-child-returning-zero-rejected`,
      history: { constructed: `inherited-from-parent` },
      law: `v8-range-inheritance`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          count: 0,
          totalHits: 44,
          primaryUrl: `file:///target.js`,
          primaryFn: `work`,
        }),
    },
  ],
})

// ============================================================================
// Law 3: Scaling-model classification & zero-dropout rejection
// ============================================================================
type ScalingCurveHistory =
  | { readonly shape: `interior-zero`; readonly scale: number }
  | { readonly shape: `trailing-zero`; readonly scale: number }
  | { readonly shape: `trailing-double-zero` }
  | { readonly shape: `empty` }
  | { readonly shape: `too-few` }
  | { readonly shape: `leading-double-zero` }
  | { readonly shape: `leading-zero-x-invalid` }
  | { readonly shape: `leading-zero-valid` }
  | { readonly shape: `flat`; readonly value: number }
  | { readonly shape: `bhi-zero-log` }
  | { readonly shape: `exact-bhi-05` }
  | { readonly shape: `r2-tie-in-range` }
  | {
      readonly shape: `power`
      readonly exponent: number
      readonly coeff: number
    }
  | { readonly shape: `boundary-exp-threshold` }
  /** Three points is the fewest distinct sizes that can show a log curve. */
  | { readonly shape: `log`; readonly coeff: number; readonly points: 3 | 4 }
  | { readonly shape: `exp`; readonly base: number }
  /** Integer block counts over RAGGED_SIZES, as coverage reports them. */
  | { readonly shape: `ragged`; readonly counts: ReadonlyArray<number> }
  /**
   * Two distinct sizes (one repeated): both two-parameter models fit them
   * exactly, so the data cannot tell log from power.
   */
  | {
      readonly shape: `two-distinct-sizes`
      readonly first: number
      readonly last: number
    }

const RAGGED_SIZES = [10, 20, 40, 80, 160, 320]

/**
 * The log-like rule, by the model's own least squares: the last-segment
 * slope bHi is in (0, 0.5) and c + d·ln N predicts the raw counts with a
 * smaller squared error than a·N^b does. Both models are scored on the
 * same (raw) scale; R² of y and of ln y are not comparable.
 */
function sameScaleLogLike(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): boolean {
  const line = (u: ReadonlyArray<number>, v: ReadonlyArray<number>) => {
    const mu = u.reduce((a, b) => a + b, 0) / u.length
    const mv = v.reduce((a, b) => a + b, 0) / v.length
    let suv = 0
    let suu = 0
    u.forEach((x, i) => {
      suv += (x - mu) * (v[i]! - mv)
      suu += (x - mu) ** 2
    })
    const slope = suv / suu
    return { slope, intercept: mv - slope * mu }
  }
  const lx = xs.map(Math.log)
  const pow = line(
    lx,
    ys.map((y) => Math.log(y)),
  )
  const log = line(lx, ys)
  let ssePow = 0
  let sseLog = 0
  lx.forEach((l, i) => {
    ssePow += (ys[i]! - Math.exp(pow.intercept + pow.slope * l)) ** 2
    sseLog += (ys[i]! - (log.intercept + log.slope * l)) ** 2
  })
  const n = xs.length
  const bHi =
    Math.log(ys[n - 1]! / ys[n - 2]!) / Math.log(xs[n - 1]! / xs[n - 2]!)
  const distinctSizes = new Set(xs).size
  return distinctSizes >= 3 && bHi > 0 && bHi < 0.5 && sseLog < ssePow
}

const scalingCurveArb: fc.Arbitrary<ScalingCurveHistory> = fc.oneof(
  fc.record({
    shape: fc.constant(`interior-zero` as const),
    scale: fc.integer({ min: 1, max: 20 }),
  }),
  fc.record({
    shape: fc.constant(`trailing-zero` as const),
    scale: fc.integer({ min: 1, max: 20 }),
  }),
  fc.record({ shape: fc.constant(`trailing-double-zero` as const) }),
  fc.record({ shape: fc.constant(`empty` as const) }),
  fc.record({ shape: fc.constant(`too-few` as const) }),
  fc.record({ shape: fc.constant(`leading-double-zero` as const) }),
  fc.record({ shape: fc.constant(`leading-zero-x-invalid` as const) }),
  fc.record({ shape: fc.constant(`leading-zero-valid` as const) }),
  fc.record({
    shape: fc.constant(`flat` as const),
    value: fc.integer({ min: 1, max: 50 }),
  }),
  fc.record({ shape: fc.constant(`bhi-zero-log` as const) }),
  fc.record({ shape: fc.constant(`exact-bhi-05` as const) }),
  fc.record({ shape: fc.constant(`r2-tie-in-range` as const) }),
  fc.record({
    shape: fc.constant(`power` as const),
    exponent: fc.constantFrom(0.5, 1, 1.5, 2, 2.1, 3),
    coeff: fc.integer({ min: 1, max: 10 }),
  }),
  fc.record({ shape: fc.constant(`boundary-exp-threshold` as const) }),
  fc.record({
    shape: fc.constant(`log` as const),
    coeff: fc.integer({ min: 5, max: 30 }),
    points: fc.constantFrom<3 | 4>(3, 4),
  }),
  fc.record({
    shape: fc.constant(`exp` as const),
    base: fc.constantFrom(2, 3),
  }),
  fc.record({
    shape: fc.constant(`ragged` as const),
    counts: fc
      .array(fc.integer({ min: 1, max: 60 }), {
        minLength: RAGGED_SIZES.length,
        maxLength: RAGGED_SIZES.length,
      })
      .map(
        (c) => [...c].sort((a, b) => a - b),
        // A sorted ladder is its own source: generate it back unchanged.
        (v) => {
          if (!Array.isArray(v) || v.some((x, i) => i > 0 && x < v[i - 1])) {
            throw new Error(`not a sorted count ladder`)
          }
          return v
        },
      ),
  }),
  fc.record({
    shape: fc.constant(`two-distinct-sizes` as const),
    // At most 4x over one doubling keeps b <= 2, so no exp fit.
    first: fc.integer({ min: 10, max: 20 }),
    last: fc.integer({ min: 21, max: 40 }),
  }),
)

function seriesOf(h: ScalingCurveHistory): [Array<number>, Array<number>] {
  let xs: Array<number>
  let ys: Array<number>
  switch (h.shape) {
    case `interior-zero`:
      xs = [10, 30, 90]
      ys = [10 * h.scale, 0, 90 * h.scale]
      break
    case `trailing-zero`:
      xs = [10, 30, 90]
      ys = [10 * h.scale, 30 * h.scale, 0]
      break
    case `trailing-double-zero`:
      xs = [10, 30, 90]
      ys = [10, 0, 0]
      break
    case `empty`:
      xs = []
      ys = []
      break
    case `too-few`:
      xs = [10, 30, 90]
      ys = [0, 30, 90]
      break
    case `leading-double-zero`:
      xs = [10, 30, 90]
      ys = [0, 0, 90]
      break
    case `leading-zero-x-invalid`:
      xs = [0, 30, 90]
      ys = [10, 30, 90]
      break
    case `leading-zero-valid`:
      xs = [0, 10, 30, 90]
      ys = [0, 10, 30, 90]
      break
    case `flat`:
      xs = [10, 30, 90]
      ys = [h.value, h.value, h.value]
      break
    case `bhi-zero-log`:
      xs = [1, 4, 16, 64]
      ys = [1, 4, 6, 6]
      break
    case `exact-bhi-05`:
      xs = [1, 4, 16]
      ys = [1, 3, 6]
      break
    case `r2-tie-in-range`:
      xs = [1, 16, 256]
      ys = [1, 1, Math.E]
      break
    case `power`:
      xs = [10, 30, 90, 270]
      ys = xs.map((x) => h.coeff * x ** h.exponent)
      break
    case `boundary-exp-threshold`:
      xs = [1, 2, 4, 8]
      ys = [1, 4, 16, 64]
      break
    case `log`:
      xs = [8, 64, 512, 4096].slice(0, h.points)
      ys = xs.map((x) => h.coeff * Math.log(x))
      break
    case `exp`:
      xs = [4, 6, 8, 10]
      ys = xs.map((x) => h.base ** x)
      break
    case `ragged`:
      xs = RAGGED_SIZES
      ys = [...h.counts]
      break
    case `two-distinct-sizes`:
      xs = [10, 10, 20]
      ys = [h.first, h.first, h.last]
      break
  }
  return [xs, ys]
}

/** Least squares of ys on xs: slope, intercept, residual sum of squares and r². */
function leastSquares(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>) {
  const n = xs.length
  const mx = xs.reduce((a, v) => a + v, 0) / n
  const my = ys.reduce((a, v) => a + v, 0) / n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my)
    sxx += (xs[i]! - mx) ** 2
    syy += (ys[i]! - my) ** 2
  }
  const slope = sxy / sxx
  const intercept = my - slope * mx
  const rss = ys.reduce(
    (a, y, i) => a + (y - intercept - slope * xs[i]!) ** 2,
    0,
  )
  return {
    slope,
    intercept,
    rss,
    r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy),
  }
}

/**
 * The prototype analyzer's exponential check (phase2-analyzer.py:171-187):
 * only when the Theil-Sen log-log slope exceeds 2.2, fit ln y = c + x ln r
 * and compare it with the power law by AIC, n ln(RSS/n) + 4 on ln y.
 */
function expectedExp(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>,
): { r: number; r2: number; wins: boolean } | null {
  const pts = xs.flatMap((x, i) => (x > 0 && ys[i]! > 0 ? [[x, ys[i]!]] : []))
  if (pts.length < 3) return null
  const lx = pts.map(([x]) => Math.log(x!))
  const ly = pts.map(([, y]) => Math.log(y!))
  const slopes: Array<number> = []
  for (let i = 0; i < lx.length; i++) {
    for (let j = i + 1; j < lx.length; j++) {
      if (lx[j] !== lx[i]) slopes.push((ly[j]! - ly[i]!) / (lx[j]! - lx[i]!))
    }
  }
  slopes.sort((a, z) => a - z)
  const m = slopes.length
  const ts =
    m % 2 === 1
      ? slopes[(m - 1) / 2]!
      : (slopes[m / 2 - 1]! + slopes[m / 2]!) / 2
  if (!(ts > 2.2)) return null
  const n = pts.length
  const aic = (rss: number) => n * Math.log(Math.max(rss / n, 1e-18)) + 4
  const exp = leastSquares(
    pts.map(([x]) => x!),
    ly,
  )
  const power = leastSquares(lx, ly)
  return {
    r: Math.exp(exp.slope),
    r2: exp.r2,
    wins: aic(exp.rss) < aic(power.rss),
  }
}

oracleProperty({
  id: `perf-scanner-core.fit-scaling-models`,
  owns: [`analysis/perf_analysis/perf_stats.py#fit_scaling_models`],
  work: { ratio: 1.05 },
  law: {
    statement: `For every scale ladder, fitScalingModels rejects interior zero-dropouts, trailing zeros, and fewer than 3 positive points; classifies a curve as isLogLike exactly when it has at least three distinct sizes, its last-segment slope is in (0, 0.5) and the least-squares fit c + d·ln N has a higher r² on the raw counts than the least-squares fit a·N^b (r² of predictions against observations on the raw scale, as regression-js computes it; equivalently a smaller squared error), so pure log(N) curves are log-like; recovers exact power-law slope b, bHi, and r2; and, only when the Theil-Sen log-log slope exceeds 2.2, fits ln y = c + x·ln r by least squares, reporting expR = r, its r² (expR2), and expWins: the exponential model's AIC n·ln(RSS/n) + 4 on ln y is below the power model's; otherwise expR, expR2 and expWins are null.`,
    authority: `Kyle Mathews' brief (pasted 2026-12-17T00:07Z): "Expected scaling exponents. Per operation, fit cost ≈ a·nᵇ on log-log … Flag b drifting up"; method lineage: per-basic-block empirical complexity fits, Goldsmith, Aiken & Wilkerson, trend-prof, FSE 2007; JIT interior-zero-dropout rejection per oracles-performance SKILL.md module list; the log-versus-power comparison follows regression-js's r² on the original scale, per Kyle Mathews 2026-12-17 ("copy over the correct code from the npm package"); the exponential gate (Theil-Sen > 2.2) and AIC choice are Kyle's prototype analyzer's (gist 8a92ff4b, phase2-analyzer.py:171-187); fits by scipy.stats.linregress and sklearn r2_score (decision A, 2026-12-17)`,
    limits: `Checks analytic curves and integer count ladders; isLogLike's raw-scale comparison is judged on ragged integer ladders of six sizes.`,
  },
  model: (h) => {
    switch (h.shape) {
      case `interior-zero`:
        return { kind: `invalid` as const, reason: `interior-zero-dropout` }
      case `trailing-zero`:
      case `trailing-double-zero`:
        return { kind: `invalid` as const, reason: `trailing-zero` }
      case `empty`:
      case `too-few`:
      case `leading-double-zero`:
      case `leading-zero-x-invalid`:
        return { kind: `invalid` as const, reason: `too-few-positive-points` }
      case `leading-zero-valid`:
        return {
          kind: `valid` as const,
          b: 1,
          bHi: 1,
          minR2: 0.9999,
          isLogLike: false,
        }
      case `flat`:
        return {
          kind: `valid` as const,
          b: 0,
          bHi: 0,
          minR2: 0.9999,
          isLogLike: false,
        }
      case `bhi-zero-log`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: 0,
          minR2: 0.7,
          isLogLike: false,
        }
      case `exact-bhi-05`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: 0.5,
          minR2: 0.9,
          isLogLike: false,
        }
      case `r2-tie-in-range`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: null,
          minR2: 0.7,
          isLogLike: false,
        }
      case `power`:
        return {
          kind: `valid` as const,
          b: h.exponent,
          bHi: h.exponent,
          minR2: 0.9999,
          isLogLike: false,
        }
      case `boundary-exp-threshold`:
        return {
          kind: `valid` as const,
          b: 2,
          bHi: 2,
          minR2: 0.9999,
          isLogLike: false,
        }
      case `log`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: null,
          minR2: 0.8,
          isLogLike: true,
        }
      case `exp`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: null,
          minR2: 0.8,
          isLogLike: false,
        }
      // Counts of at most 60 over a 32x ladder keep b below 2: no exp fit.
      // Two distinct sizes: the fit is valid, and never log-like.
      case `two-distinct-sizes`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: null,
          minR2: 0.9999,
          isLogLike: false,
        }
      case `ragged`:
        return {
          kind: `valid` as const,
          b: null,
          bHi: null,
          minR2: 0,
          isLogLike: sameScaleLogLike(RAGGED_SIZES, h.counts),
        }
    }
  },
  histories: {
    arbitrary: scalingCurveArb,
    runs: 100,
    fixedSeeds: [20261216],
    states: [
      `interior-zero`,
      `trailing-zero`,
      `trailing-double-zero`,
      `empty-ladder`,
      `too-few`,
      `leading-double-zero`,
      `leading-zero-x-invalid`,
      `leading-zero-valid`,
      `flat-curve`,
      `bhi-zero-log-curve`,
      `exact-bhi-05-curve`,
      `r2-tie-in-range-curve`,
      `power-curve`,
      `between-exp-gates`,
      `power-past-exp-gate`,
      `boundary-exp-threshold`,
      `log-curve`,
      `exp-curve`,
      `ragged-curve`,
      `ragged-log-like`,
      `two-distinct-sizes`,
      `three-point-log`,
    ],
    constructed: [
      // R² on two scales calls this log-like; on raw counts the power law
      // fits better.
      // Rounding made [10, 10, 20] → [5, 5, 6] log-like and [2, 2, 8] →
      // [4, 4, 5] not; two sizes carry no evidence either way.
      {
        name: `two-distinct-sizes`,
        enters: [`two-distinct-sizes`],
        build: (): ScalingCurveHistory => ({
          shape: `two-distinct-sizes`,
          first: 10,
          last: 24,
        }),
      },
      {
        name: `ragged-power-wins`,
        enters: [`ragged-curve`],
        build: (): ScalingCurveHistory => ({
          shape: `ragged`,
          counts: [15, 15, 23, 32, 36, 44],
        }),
      },
      // And the reverse: on raw counts the log model fits better.
      {
        name: `ragged-log-wins`,
        enters: [`ragged-curve`, `ragged-log-like`],
        build: (): ScalingCurveHistory => ({
          shape: `ragged`,
          counts: [28, 33, 33, 54, 59, 60],
        }),
      },
      {
        name: `interior-zero`,
        enters: [`interior-zero`],
        build: (): ScalingCurveHistory => ({
          shape: `interior-zero`,
          scale: 3,
        }),
      },
      {
        name: `trailing-zero`,
        enters: [`trailing-zero`],
        build: (): ScalingCurveHistory => ({
          shape: `trailing-zero`,
          scale: 3,
        }),
      },
      {
        name: `trailing-double-zero`,
        enters: [`trailing-double-zero`],
        build: (): ScalingCurveHistory => ({ shape: `trailing-double-zero` }),
      },
      {
        name: `empty-ladder`,
        enters: [`empty-ladder`],
        build: (): ScalingCurveHistory => ({ shape: `empty` }),
      },
      {
        name: `too-few`,
        enters: [`too-few`],
        build: (): ScalingCurveHistory => ({ shape: `too-few` }),
      },
      {
        name: `leading-double-zero`,
        enters: [`leading-double-zero`],
        build: (): ScalingCurveHistory => ({ shape: `leading-double-zero` }),
      },
      {
        name: `leading-zero-x-invalid`,
        enters: [`leading-zero-x-invalid`],
        build: (): ScalingCurveHistory => ({ shape: `leading-zero-x-invalid` }),
      },
      {
        name: `leading-zero-valid`,
        enters: [`leading-zero-valid`],
        build: (): ScalingCurveHistory => ({ shape: `leading-zero-valid` }),
      },
      {
        name: `flat-curve`,
        enters: [`flat-curve`],
        build: (): ScalingCurveHistory => ({ shape: `flat`, value: 6 }),
      },
      {
        name: `bhi-zero-log-curve`,
        enters: [`bhi-zero-log-curve`],
        build: (): ScalingCurveHistory => ({ shape: `bhi-zero-log` }),
      },
      {
        name: `exact-bhi-05-curve`,
        enters: [`exact-bhi-05-curve`],
        build: (): ScalingCurveHistory => ({ shape: `exact-bhi-05` }),
      },
      {
        name: `r2-tie-in-range-curve`,
        enters: [`r2-tie-in-range-curve`],
        build: (): ScalingCurveHistory => ({ shape: `r2-tie-in-range` }),
      },
      {
        name: `power-curve`,
        enters: [`power-curve`],
        build: (): ScalingCurveHistory => ({
          shape: `power`,
          exponent: 1.5,
          coeff: 3,
        }),
      },
      {
        name: `boundary-exp-threshold`,
        enters: [`boundary-exp-threshold`],
        build: (): ScalingCurveHistory => ({ shape: `boundary-exp-threshold` }),
      },
      {
        name: `log-curve`,
        enters: [`log-curve`],
        build: (): ScalingCurveHistory => ({
          shape: `log`,
          coeff: 10,
          points: 4,
        }),
      },
      {
        name: `three-point-log-curve`,
        enters: [`log-curve`, `three-point-log`],
        build: (): ScalingCurveHistory => ({
          shape: `log`,
          coeff: 10,
          points: 3,
        }),
      },
      {
        // Between the old gate (b > 2) and the prototype's (2.2): no exponential fit.
        name: `between-exp-gates`,
        enters: [`power-curve`, `between-exp-gates`],
        build: (): ScalingCurveHistory => ({
          shape: `power`,
          exponent: 2.1,
          coeff: 1,
        }),
      },
      {
        // Past the gate, but the power law fits ln y exactly: the power model wins.
        name: `power-past-exp-gate`,
        enters: [`power-curve`, `power-past-exp-gate`],
        build: (): ScalingCurveHistory => ({
          shape: `power`,
          exponent: 3,
          coeff: 1,
        }),
      },
      {
        name: `exp-curve`,
        enters: [`exp-curve`],
        build: (): ScalingCurveHistory => ({ shape: `exp`, base: 2 }),
      },
    ],
  },
  reached: (h) => {
    switch (h.shape) {
      case `interior-zero`:
        return [`interior-zero`]
      case `trailing-zero`:
        return [`trailing-zero`]
      case `trailing-double-zero`:
        return [`trailing-double-zero`]
      case `empty`:
        return [`empty-ladder`]
      case `too-few`:
        return [`too-few`]
      case `leading-double-zero`:
        return [`leading-double-zero`]
      case `leading-zero-x-invalid`:
        return [`leading-zero-x-invalid`]
      case `leading-zero-valid`:
        return [`leading-zero-valid`]
      case `flat`:
        return [`flat-curve`]
      case `bhi-zero-log`:
        return [`bhi-zero-log-curve`]
      case `exact-bhi-05`:
        return [`exact-bhi-05-curve`]
      case `r2-tie-in-range`:
        return [`r2-tie-in-range-curve`]
      case `power`:
        return [
          `power-curve`,
          ...(h.exponent === 2.1 ? [`between-exp-gates`] : []),
          ...(h.exponent === 3 ? [`power-past-exp-gate`] : []),
        ]
      case `boundary-exp-threshold`:
        return [`boundary-exp-threshold`]
      case `log`:
        return [`log-curve`, ...(h.points === 3 ? [`three-point-log`] : [])]
      case `exp`:
        return [`exp-curve`]
      case `two-distinct-sizes`:
        return [`two-distinct-sizes`]
      case `ragged`:
        return [
          `ragged-curve`,
          ...(sameScaleLogLike(RAGGED_SIZES, h.counts)
            ? [`ragged-log-like`]
            : []),
        ]
    }
  },
  driver: async (h, observe) => {
    const [xs, ys] = seriesOf(h)
    try {
      const fit = await fitScalingModels(xs, ys)
      observe(`result`, { crashed: false, fit })
    } catch {
      observe(`result`, { crashed: true, fit: null })
    }
  },
  check: (h, trace, expected) => {
    const obs = readResult<{
      crashed: boolean
      fit:
        | null
        | { valid: false; reason: string }
        | {
            valid: true
            b: number
            bHi: number
            r2: number
            isLogLike: boolean
            expR: number | null
            expR2: number | null
            expWins: boolean | null
          }
    }>(trace)
    if (obs.crashed || obs.fit == null) {
      return differs(`result`, `scaling-no-crash`, true, false) ?? pass
    }
    const fit = obs.fit
    if (expected.kind === `invalid`) {
      return (
        differs(
          `result`,
          `scaling-reject-invalid`,
          { valid: fit.valid, reason: fit.valid ? null : fit.reason },
          { valid: false, reason: expected.reason },
        ) ?? pass
      )
    }
    if (!fit.valid) {
      return differs(`result`, `scaling-valid-fit`, fit.valid, true) ?? pass
    }
    const bOk = expected.b === null || Math.abs(fit.b - expected.b) < 1e-6
    const bHiOk =
      expected.bHi === null || Math.abs(fit.bHi - expected.bHi) < 1e-6
    const r2Ok =
      Number.isFinite(fit.r2) && fit.r2 >= expected.minR2 && fit.r2 <= 1 + 1e-9
    const logOk = fit.isLogLike === expected.isLogLike
    const want = expectedExp(...seriesOf(h))
    const close = (x: number | null, y: number) =>
      x !== null && Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(y))
    const expOk =
      want === null
        ? fit.expR === null && fit.expR2 === null && fit.expWins === null
        : close(fit.expR, want.r) &&
          close(fit.expR2, want.r2) &&
          fit.expWins === want.wins
    return (
      differs(
        `result`,
        `scaling-classification`,
        { bOk, bHiOk, r2Ok, logOk, expOk },
        { bOk: true, bHiOk: true, r2Ok: true, logOk: true, expOk: true },
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: `interior-dropout-accepted-rejected`,
      history: { constructed: `interior-zero` },
      law: `scaling-reject-invalid`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          fit: {
            valid: true,
            b: 1,
            bHi: 1,
            r2: 1,
            isLogLike: false,
            expR: null,
            expR2: null,
            expWins: null,
          },
        }),
    },
    {
      name: `log-misclassified-as-power-rejected`,
      history: { constructed: `log-curve` },
      law: `scaling-classification`,
      corrupt: () =>
        replaceResult({
          crashed: false,
          fit: {
            valid: true,
            b: 0.4,
            bHi: 0.3,
            r2: 0.9,
            isLogLike: false,
            expR: null,
            expR2: null,
            expWins: null,
          },
        }),
    },
  ],
})

// ============================================================================
// Law 4: Malformed VLQ rejection, unmapped ranges, fn-scoped/merged inheritance, degenerate-x
// ============================================================================
type HardeningHistory =
  | { readonly kind: `malformed-vlq`; readonly mappings: string }
  | { readonly kind: `unmapped-after-mapped` }
  | { readonly kind: `fn-scoped-and-dup-url`; readonly reverse: boolean }
  | { readonly kind: `duplicate-x`; readonly xVal: number }

const hardeningArb: fc.Arbitrary<HardeningHistory> = fc.oneof(
  fc.record({
    kind: fc.constant(`malformed-vlq` as const),
    mappings: fc.constantFrom(`g`, `AAAA,g`, `!`, `A!AA`),
  }),
  fc.record({ kind: fc.constant(`unmapped-after-mapped` as const) }),
  fc.record({
    kind: fc.constant(`fn-scoped-and-dup-url` as const),
    reverse: fc.boolean(),
  }),
  fc.record({
    kind: fc.constant(`duplicate-x` as const),
    xVal: fc.integer({ min: 1, max: 50 }),
  }),
)

oracleProperty({
  id: `perf-scanner-core.review-hardening`,
  owns: [
    `src/perf-scanner-core.ts#decodeSourceMapV3`,
    `src/perf-scanner-core.ts#resolveMappedLocation`,
    `src/perf-scanner-core.ts#buildCoverageSnapshot`,
    `src/perf-scanner-core.ts#lookupInheritedCount`,
    `src/perf-scanner-core.ts#fitScalingModels`,
  ],
  law: {
    statement: `decodeSourceMapV3 throws RangeError (never hangs) on truncated or invalid VLQ; resolveMappedLocation returns null inside 1-field unmapped ranges; lookupInheritedCount scopes fallback to fnName, merges duplicate script URLs, and picks max on equal-span ties regardless of input order; fitScalingModels rejects duplicate-x series cleanly.`,
    authority: `Oracle-review findings requested by Kyle Mathews 2026-12-17T05:14Z ("run a number of subagents using the oracle-review skill to review your oracles"); RangeError on invalid input per decision 2026-12-17T14:59Z ("a specific error type is needed"); VLQ segment rules per Source Map Revision 3`,
    limits: `Covers bounded malformed VLQ strings and 2-script merges.`,
  },
  model: () => ({ ok: true }),
  histories: {
    arbitrary: hardeningArb,
    runs: 30,
    fixedSeeds: [20261216],
    states: [
      `malformed-vlq`,
      `unmapped-after-mapped`,
      `fn-scoped-and-dup-url`,
      `duplicate-x`,
    ],
    constructed: [
      {
        name: `malformed-vlq`,
        enters: [`malformed-vlq`],
        build: (): HardeningHistory => ({
          kind: `malformed-vlq`,
          mappings: `g`,
        }),
      },
      {
        name: `unmapped-after-mapped`,
        enters: [`unmapped-after-mapped`],
        build: (): HardeningHistory => ({ kind: `unmapped-after-mapped` }),
      },
      {
        name: `fn-scoped-and-dup-url`,
        enters: [`fn-scoped-and-dup-url`],
        build: (): HardeningHistory => ({
          kind: `fn-scoped-and-dup-url`,
          reverse: true,
        }),
      },
      {
        name: `duplicate-x`,
        enters: [`duplicate-x`],
        build: (): HardeningHistory => ({ kind: `duplicate-x`, xVal: 10 }),
      },
    ],
  },
  reached: (h) => [h.kind],
  driver: async (h, observe) => {
    if (h.kind === `malformed-vlq`) {
      let threwRange = false
      try {
        decodeSourceMapV3({ mappings: h.mappings, sources: [`a.ts`] })
      } catch (err) {
        threwRange = err instanceof RangeError
      }
      observe(`result`, { ok: threwRange })
      return
    }
    if (h.kind === `unmapped-after-mapped`) {
      const dec = decodeSourceMapV3({ mappings: `AAAA,K`, sources: [`a.ts`] })
      const hitBefore = resolveMappedLocation(dec, 1, 2)
      const missInside = resolveMappedLocation(dec, 1, 7)
      observe(`result`, {
        ok: hitBefore?.source === `a.ts` && missInside === null,
      })
      return
    }
    if (h.kind === `fn-scoped-and-dup-url`) {
      const ranges = [
        { startOffset: 0, endOffset: 100, count: 10 },
        { startOffset: 0, endOffset: 100, count: 20 },
      ]
      const ordered = h.reverse ? [...ranges].reverse() : ranges
      const snap = buildCoverageSnapshot([
        {
          url: `file:///u.js`,
          functions: [{ functionName: `f`, ranges: ordered }],
        },
        {
          url: `file:///u.js`,
          functions: [
            {
              functionName: `g`,
              ranges: [{ startOffset: 0, endOffset: 50, count: 3 }],
            },
          ],
        },
      ])
      const fChild = lookupInheritedCount(snap, `file:///u.js`, 10, 20, `f`)
      const gChild = lookupInheritedCount(snap, `file:///u.js`, 10, 20, `g`)
      observe(`result`, { ok: fChild === 20 && gChild === 3 })
      return
    }
    const fit = await fitScalingModels([h.xVal, h.xVal, h.xVal], [1, 2, 3])
    observe(`result`, {
      ok: !fit.valid && fit.reason === `too-few-positive-points`,
    })
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `review-hardening`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `hardening-broken`,
      history: { constructed: `unmapped-after-mapped` },
      law: `review-hardening`,
      corrupt: () => replaceResult({ ok: false }),
    },
  ],
})
