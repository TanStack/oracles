/**
 * This oracle owns `harvestAuthority` in `src/authority-harvest.ts`, checked on
 * the ranked, bounded `AuthorityHit[]` list it extracts across docs, JSDoc,
 * test titles, and git commit subjects for a list of discovered public symbols.
 *
 * ```ts
 * harvestAuthority([{ path: `README.md`, kind: `doc`, text: `Decision by Alice: set is O(1)` }], [`set`])
 * // → [{ symbol: `set`, kind: `decision`, location: `README.md:1`, excerpt: `Decision by Alice: set is O(1)` }]
 * harvestAuthority([{ path: `README.md`, kind: `doc`, text: `reset offset setState` }], [`set`])
 * // → [] (word-boundary precision: never matches substrings!)
 * harvestAuthority(sources, [`set`], commits, { excludePaths: [`oracles/`], maxRefsPerSymbol: 4 })
 * // → ranked decision > doc > jsdoc > commit > test, skipping excluded paths and respecting caps
 * ```
 *
 * Naive substring greps match `set` inside `offset` or `reset`, leak existing
 * `oracles/` solutions into blind tests, or dump hundreds of kilobytes of
 * changelog lines into a small model's context.
 *
 * Three pure rules carry `harvestAuthority`: **word-boundary matching**
 * ensures a symbol only matches complete identifier tokens (while honoring
 * `excludePaths`); **priority ranking** orders hits `decision > doc > jsdoc >
 * commit > test` with deterministic deduplication; and **budget caps** bound
 * excerpt length (`<= maxExcerptChars`), hits per symbol
 * (`<= maxRefsPerSymbol`), and total output (`<= maxTotalRefs`).
 *
 * - For every set of doc/jsdoc/test sources, commit subjects, symbols, and
 *   valid options, `harvestAuthority` matches symbols strictly on identifier
 *   boundaries, skips excluded paths, classifies `Decision by` doc lines as
 *   `decision`, extracts test titles from `describe`/`it`/`test` calls, ranks
 *   hits strictly by `decision > doc > jsdoc > commit > test`, enforces
 *   `maxExcerptChars`, `maxRefsPerSymbol`, and `maxTotalRefs`, and throws
 *   `RangeError` on invalid options
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * The model reads only the generated corpus plan and independently predicts
 * the exact ranked hit list, verifying word boundaries, exclusions, priority
 * ordering, truncation, and cap invariants.
 *
 * Limits: test title extraction handles single-line string literals; dynamic
 * template titles computed at runtime are outside static harvesting.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { harvestAuthority } from '../src/authority-harvest.js'
import type { Observation } from '../src/index.js'
import type {
  AuthorityCommitInput,
  AuthorityHarvestOptions,
  AuthorityHit,
  AuthorityHitKind,
  AuthoritySourceInput,
} from '../src/authority-harvest.js'

const PRIORITY: Readonly<Record<AuthorityHitKind, number>> = {
  decision: 0,
  doc: 1,
  jsdoc: 2,
  commit: 3,
  test: 4,
}

type HarvestHistory = {
  readonly symbol: `set` | `batch` | `compareDeep`
  readonly includeDecision: boolean
  readonly includeDoc: boolean
  readonly includeSubstrDecoy: boolean
  readonly includeExcludedOracleFile: boolean
  readonly includeJsdoc: boolean
  readonly includeTest: boolean
  readonly includeCommit: boolean
  readonly includeLongLine: boolean
  readonly duplicateLineCount: number
  readonly optionsMode:
    | `defaults`
    | `tight-caps`
    | `exact-boundaries`
    | `bad-per-sym`
    | `bad-total`
    | `bad-chars`
}

const harvestHistoryArb: fc.Arbitrary<HarvestHistory> = fc.record({
  symbol: fc.constantFrom(
    `set` as const,
    `batch` as const,
    `compareDeep` as const,
  ),
  includeDecision: fc.boolean(),
  includeDoc: fc.boolean(),
  includeSubstrDecoy: fc.boolean(),
  includeExcludedOracleFile: fc.boolean(),
  includeJsdoc: fc.boolean(),
  includeTest: fc.boolean(),
  includeCommit: fc.boolean(),
  includeLongLine: fc.boolean(),
  duplicateLineCount: fc.integer({ min: 1, max: 3 }),
  optionsMode: fc.constantFrom(
    `defaults` as const,
    `tight-caps` as const,
    `exact-boundaries` as const,
    `bad-per-sym` as const,
    `bad-total` as const,
    `bad-chars` as const,
  ),
})

const CLEAN_ALL: HarvestHistory = {
  symbol: `set`,
  includeDecision: true,
  includeDoc: true,
  includeSubstrDecoy: true,
  includeExcludedOracleFile: true,
  includeJsdoc: true,
  includeTest: true,
  includeCommit: true,
  includeLongLine: true,
  duplicateLineCount: 1,
  optionsMode: `defaults`,
}

function buildInputs(h: HarvestHistory): {
  sources: Array<AuthoritySourceInput>
  symbols: Array<string>
  commits: Array<AuthorityCommitInput>
  options: AuthorityHarvestOptions | undefined
} {
  const docLines: Array<string> = []
  if (h.includeSubstrDecoy) {
    docLines.push(
      `offset reset ${h.symbol}Extra prefix${h.symbol} ${h.symbol}Ω`,
    )
  }
  if (h.includeDoc) {
    docLines.push(`Public API \`${h.symbol}\` guarantees deterministic order.`)
  }
  if (h.includeDecision) {
    docLines.push(`Decision by Kyle: ${h.symbol} must never silently drop.`)
  }
  if (h.includeLongLine) {
    docLines.push(
      `${h.symbol} behavior with detailed context: ${`x`.repeat(220)}`,
    )
  }
  const sources: Array<AuthoritySourceInput> = [
    { path: `README.md`, kind: `doc`, text: docLines.join(`\n`) },
  ]
  if (h.includeExcludedOracleFile) {
    sources.push({
      path: `./oracles/secret-oracle.ts`,
      kind: `doc`,
      text: `Decision by secret: ${h.symbol} leaked`,
    })
  }
  if (h.includeJsdoc) {
    sources.push({
      path: `src/core.ts`,
      kind: `jsdoc`,
      text: `/** ${h.symbol} updates lazily */`,
    })
  }
  if (h.includeTest) {
    const testLines: Array<string> = [
      `const helper = 1`,
      `emit('${h.symbol} false positive decoy', () => {})`,
      `submit("${h.symbol} false positive decoy", () => {})`,
    ]
    for (let i = 0; i < h.duplicateLineCount; i++) {
      testLines.push(`it("${h.symbol} doesn't drop edge ${i}", () => {})`)
    }
    testLines.push(`it('unrelated offset check', () => {})`)
    sources.push({
      path: `tests/core.test.ts`,
      kind: `test`,
      text: testLines.join(`\n`),
    })
  }
  const commits: Array<AuthorityCommitInput> = h.includeCommit
    ? [
        { hash: `abc1234`, subject: `fix(${h.symbol}): avoid quadratic scan` },
        { hash: `abc1234`, subject: `fix(${h.symbol}): duplicate hash` },
        { hash: `def5678`, subject: `chore: update offset docs` },
      ]
    : []

  if (h.optionsMode === `exact-boundaries`) {
    return {
      sources: [
        // Duplicate location where lower-priority test precedes higher-priority doc (doc must win!)
        {
          path: `README.md`,
          kind: `test`,
          text: `it('set and batch test', () => {})`,
        },
        {
          path: `README.md`,
          kind: `doc`,
          text: [
            `set and batch 16`,
            ...Array.from({ length: 8 }, () => `filler`),
            `set line ten`,
          ].join(`\n`),
        },
        {
          path: `tests/t.test.ts`,
          kind: `test`,
          text: `const setup = 0\nit('set and batch test', () => {})`,
        },
      ],
      symbols: [`set`, `batch`, ``],
      commits: [{ hash: `c1`, subject: `fix set and batch` }],
      options: {
        maxRefsPerSymbol: 2,
        maxTotalRefs: 4,
        maxExcerptChars: 16,
      },
    }
  }

  const options: AuthorityHarvestOptions | undefined =
    h.optionsMode === `defaults`
      ? undefined
      : h.optionsMode === `tight-caps`
        ? {
            excludePaths: [`oracles/`],
            maxRefsPerSymbol: 1,
            maxTotalRefs: 1,
            maxExcerptChars: 40,
          }
        : h.optionsMode === `bad-per-sym`
          ? { maxRefsPerSymbol: 0 }
          : h.optionsMode === `bad-total`
            ? { maxTotalRefs: 0 }
            : { maxExcerptChars: 15 }

  return { sources, symbols: [h.symbol, ``], commits, options }
}

function clampExcerpt(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ` `).trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`
}

function predictHits(h: HarvestHistory) {
  if (
    h.optionsMode === `bad-per-sym` ||
    h.optionsMode === `bad-total` ||
    h.optionsMode === `bad-chars`
  ) {
    return { threwRangeError: true, hits: [] as Array<AuthorityHit> }
  }
  if (h.optionsMode === `exact-boundaries`) {
    return {
      threwRangeError: false,
      hits: [
        {
          symbol: `batch`,
          kind: `doc` as const,
          location: `README.md:1`,
          excerpt: `set and batch 16`,
        },
        {
          symbol: `set`,
          kind: `doc` as const,
          location: `README.md:1`,
          excerpt: `set and batch 16`,
        },
        {
          symbol: `set`,
          kind: `doc` as const,
          location: `README.md:10`,
          excerpt: `set line ten`,
        },
        {
          symbol: `batch`,
          kind: `commit` as const,
          location: `c1`,
          excerpt: `fix set and b...`,
        },
      ],
    }
  }
  const maxPer = h.optionsMode === `tight-caps` ? 1 : 4
  const maxTotal = h.optionsMode === `tight-caps` ? 1 : 64
  const maxChars = h.optionsMode === `tight-caps` ? 40 : 180
  const candidates: Array<AuthorityHit> = []

  let line = 0
  if (h.includeSubstrDecoy) line++
  if (h.includeDoc) {
    line++
    candidates.push({
      symbol: h.symbol,
      kind: `doc`,
      location: `README.md:${line}`,
      excerpt: clampExcerpt(
        `Public API \`${h.symbol}\` guarantees deterministic order.`,
        maxChars,
      ),
    })
  }
  if (h.includeDecision) {
    line++
    candidates.push({
      symbol: h.symbol,
      kind: `decision`,
      location: `README.md:${line}`,
      excerpt: clampExcerpt(
        `Decision by Kyle: ${h.symbol} must never silently drop.`,
        maxChars,
      ),
    })
  }
  if (h.includeLongLine) {
    line++
    candidates.push({
      symbol: h.symbol,
      kind: `doc`,
      location: `README.md:${line}`,
      excerpt: clampExcerpt(
        `${h.symbol} behavior with detailed context: ${`x`.repeat(220)}`,
        maxChars,
      ),
    })
  }
  if (h.includeExcludedOracleFile && h.optionsMode === `defaults`) {
    candidates.push({
      symbol: h.symbol,
      kind: `decision`,
      location: `./oracles/secret-oracle.ts:1`,
      excerpt: clampExcerpt(`Decision by secret: ${h.symbol} leaked`, maxChars),
    })
  }
  if (h.includeJsdoc) {
    candidates.push({
      symbol: h.symbol,
      kind: `jsdoc`,
      location: `src/core.ts:1`,
      excerpt: clampExcerpt(`/** ${h.symbol} updates lazily */`, maxChars),
    })
  }
  if (h.includeTest) {
    for (let i = 0; i < h.duplicateLineCount; i++) {
      candidates.push({
        symbol: h.symbol,
        kind: `test`,
        location: `tests/core.test.ts:${i + 4}`,
        excerpt: clampExcerpt(`${h.symbol} doesn't drop edge ${i}`, maxChars),
      })
    }
  }
  if (h.includeCommit) {
    candidates.push({
      symbol: h.symbol,
      kind: `commit`,
      location: `abc1234`,
      excerpt: clampExcerpt(`fix(${h.symbol}): avoid quadratic scan`, maxChars),
    })
  }

  candidates.sort(
    (a, b) =>
      PRIORITY[a.kind] - PRIORITY[b.kind] ||
      a.symbol.localeCompare(b.symbol) ||
      a.location.localeCompare(b.location),
  )

  return {
    threwRangeError: false,
    hits: candidates.slice(0, Math.min(maxPer, maxTotal)),
  }
}

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

oracleProperty({
  id: `authority-harvest.extract-and-rank`,
  owns: [`src/authority-harvest.ts`],
  law: {
    statement: `For every doc/jsdoc/test corpus, commit list, symbol set, and options, harvestAuthority matches only full identifier tokens, skips excludePaths, ranks decision > doc > jsdoc > commit > test, clamps excerpts to maxExcerptChars, caps hits by maxRefsPerSymbol and maxTotalRefs, and throws RangeError on invalid options.`,
    authority: `Kyle Mathews, 2026-12-16T19:09Z ("once we've done the scan for the APIs, we can then extract any relevant references to that in docs, architecture docs, decisions, git histories, etc., to avoid agents having to do multiple turns") and 19:29Z approval of laws L1 (word-boundary precision, excludePaths) and L2 (decision > doc > jsdoc > commit > test ranking with excerpt and count caps) ("You're suggestions look great"); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Static string-literal test titles only.`,
  },
  model: (h) => predictHits(h),
  histories: {
    arbitrary: harvestHistoryArb,
    runs: 100,
    fixedSeeds: [20261216],
    states: [
      `all-kinds-ranked-defaults`,
      `tight-caps-and-exclusions`,
      `exact-boundaries`,
      `test-only-word-boundary`,
      `substring-decoy-only`,
      `invalid-options`,
    ],
    constructed: [
      {
        name: `all-kinds-ranked-defaults`,
        enters: [`all-kinds-ranked-defaults`],
        build: (): HarvestHistory => ({ ...CLEAN_ALL }),
      },
      {
        name: `tight-caps-and-exclusions`,
        enters: [`tight-caps-and-exclusions`],
        build: (): HarvestHistory => ({
          ...CLEAN_ALL,
          optionsMode: `tight-caps`,
        }),
      },
      {
        name: `exact-boundaries`,
        enters: [`exact-boundaries`],
        build: (): HarvestHistory => ({
          ...CLEAN_ALL,
          optionsMode: `exact-boundaries`,
        }),
      },
      {
        name: `test-only-word-boundary`,
        enters: [`test-only-word-boundary`],
        build: (): HarvestHistory => ({
          symbol: `set`,
          includeDecision: false,
          includeDoc: false,
          includeSubstrDecoy: false,
          includeExcludedOracleFile: false,
          includeJsdoc: false,
          includeTest: true,
          includeCommit: false,
          includeLongLine: false,
          duplicateLineCount: 1,
          optionsMode: `defaults`,
        }),
      },
      {
        name: `substring-decoy-only`,
        enters: [`substring-decoy-only`],
        build: (): HarvestHistory => ({
          symbol: `set`,
          includeDecision: false,
          includeDoc: false,
          includeSubstrDecoy: true,
          includeExcludedOracleFile: false,
          includeJsdoc: false,
          includeTest: false,
          includeCommit: false,
          includeLongLine: false,
          duplicateLineCount: 1,
          optionsMode: `defaults`,
        }),
      },
      {
        name: `invalid-options`,
        enters: [`invalid-options`],
        build: (base): HarvestHistory => ({
          ...CLEAN_ALL,
          optionsMode:
            base.duplicateLineCount === 1
              ? `bad-per-sym`
              : base.duplicateLineCount === 2
                ? `bad-total`
                : `bad-chars`,
        }),
      },
    ],
  },
  reached: (h) => {
    const states: Array<string> = []
    if (
      h.optionsMode === `bad-per-sym` ||
      h.optionsMode === `bad-total` ||
      h.optionsMode === `bad-chars`
    ) {
      states.push(`invalid-options`)
    }
    if (
      h.optionsMode === `defaults` &&
      h.includeDecision &&
      h.includeDoc &&
      h.includeJsdoc &&
      h.includeTest &&
      h.includeCommit
    ) {
      states.push(`all-kinds-ranked-defaults`)
    }
    if (h.optionsMode === `exact-boundaries`) {
      states.push(`exact-boundaries`)
    }
    if (
      h.optionsMode === `tight-caps` &&
      h.includeExcludedOracleFile &&
      h.includeDecision
    ) {
      states.push(`tight-caps-and-exclusions`)
    }
    if (
      h.optionsMode === `defaults` &&
      h.includeTest &&
      !h.includeDecision &&
      !h.includeDoc &&
      !h.includeExcludedOracleFile &&
      !h.includeJsdoc &&
      !h.includeCommit &&
      !h.includeLongLine
    ) {
      states.push(`test-only-word-boundary`)
    }
    if (
      h.optionsMode === `defaults` &&
      h.includeSubstrDecoy &&
      !h.includeDecision &&
      !h.includeDoc &&
      !h.includeExcludedOracleFile &&
      !h.includeJsdoc &&
      !h.includeTest &&
      !h.includeCommit &&
      !h.includeLongLine
    ) {
      states.push(`substring-decoy-only`)
    }
    return states
  },
  driver: (h, observe) => {
    const { sources, symbols, commits, options } = buildInputs(h)
    try {
      const hits =
        options === undefined
          ? harvestAuthority(sources, symbols, commits)
          : harvestAuthority(sources, symbols, commits, options)
      observe(`result`, { threwRangeError: false, hits })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        hits: [],
      })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `authority-harvest`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `substring-false-positive-rejected`,
      history: { constructed: `substring-decoy-only` },
      law: `authority-harvest`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          hits: [
            {
              symbol: `set`,
              kind: `doc`,
              location: `README.md:1`,
              excerpt: `offset reset setExtra prefixset`,
            },
          ],
        }),
    },
    {
      name: `leaked-excluded-path-rejected`,
      history: { constructed: `tight-caps-and-exclusions` },
      law: `authority-harvest`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          hits: [
            {
              symbol: `set`,
              kind: `decision`,
              location: `oracles/secret-oracle.ts:1`,
              excerpt: `Decision by secret: set leaked`,
            },
          ],
        }),
    },
  ],
})
