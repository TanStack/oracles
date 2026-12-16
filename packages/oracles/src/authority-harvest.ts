export type AuthorityHitKind = `decision` | `doc` | `jsdoc` | `commit` | `test`

export interface AuthoritySourceInput {
  readonly path: string
  readonly kind: `doc` | `jsdoc` | `test`
  readonly text: string
}

export interface AuthorityCommitInput {
  readonly hash: string
  readonly subject: string
}

export interface AuthorityHarvestOptions {
  readonly excludePaths?: ReadonlyArray<string>
  readonly maxRefsPerSymbol?: number
  readonly maxTotalRefs?: number
  readonly maxExcerptChars?: number
}

export interface AuthorityHit {
  readonly symbol: string
  readonly kind: AuthorityHitKind
  readonly location: string
  readonly excerpt: string
}

const KIND_PRIORITY: Readonly<Record<AuthorityHitKind, number>> = {
  decision: 0,
  doc: 1,
  jsdoc: 2,
  commit: 3,
  test: 4,
}

const DECISION_RE = /\bdecision\s+by\b/i
const TEST_TITLE_RE = /(?:describe|it|test)(?:\.\w+)?\s*\(\s*(['"`])([^'"`]+)\1/

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`)
}

function buildSymbolMatchers(
  symbols: ReadonlyArray<string>,
): Array<{ readonly symbol: string; readonly re: RegExp }> {
  const unique = [...new Set(symbols.filter((s) => s.length > 0))]
  return unique.map((symbol) => ({
    symbol,
    re: new RegExp(
      `(?<![A-Za-z0-9_$])${escapeRegExp(symbol)}(?![A-Za-z0-9_$])`,
    ),
  }))
}

function clampExcerpt(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ` `).trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`
}

function isExcludedPath(
  path: string,
  excludePaths: ReadonlyArray<string>,
): boolean {
  const norm = path.replace(/\\/g, `/`)
  return excludePaths.some((prefix) => norm.startsWith(prefix))
}

export function harvestAuthority(
  sources: ReadonlyArray<AuthoritySourceInput>,
  symbols: ReadonlyArray<string>,
  commits: ReadonlyArray<AuthorityCommitInput> = [],
  options?: AuthorityHarvestOptions,
): Array<AuthorityHit> {
  const maxRefsPerSymbol = options?.maxRefsPerSymbol ?? 4
  const maxTotalRefs = options?.maxTotalRefs ?? 64
  const maxExcerptChars = options?.maxExcerptChars ?? 180
  const excludePaths = options?.excludePaths ?? []

  if (
    !Number.isInteger(maxRefsPerSymbol) ||
    maxRefsPerSymbol < 1 ||
    !Number.isInteger(maxTotalRefs) ||
    maxTotalRefs < 1 ||
    !Number.isInteger(maxExcerptChars) ||
    maxExcerptChars < 16
  ) {
    throw new RangeError(
      `harvestAuthority requires integer maxRefsPerSymbol >= 1, maxTotalRefs >= 1, and maxExcerptChars >= 16`,
    )
  }

  const matchers = buildSymbolMatchers(symbols)
  const raw: Array<AuthorityHit> = []
  const seen = new Set<string>()

  const pushHit = (
    symbol: string,
    kind: AuthorityHitKind,
    location: string,
    rawText: string,
  ) => {
    const key = `${symbol}\0${location}`
    if (seen.has(key)) return
    seen.add(key)
    raw.push({
      symbol,
      kind,
      location,
      excerpt: clampExcerpt(rawText, maxExcerptChars),
    })
  }

  for (const src of sources) {
    if (isExcludedPath(src.path, excludePaths)) continue
    const lines = src.text.split(/\r?\n/)
    for (const [idx, line] of lines.entries()) {
      const loc = `${src.path}:${idx + 1}`
      if (src.kind === `test`) {
        const m = TEST_TITLE_RE.exec(line)
        if (!m) continue
        const title = m[2]!
        for (const { symbol, re } of matchers) {
          if (re.test(title)) pushHit(symbol, `test`, loc, title)
        }
        continue
      }
      const kind: AuthorityHitKind =
        src.kind === `doc` && DECISION_RE.test(line) ? `decision` : src.kind
      for (const { symbol, re } of matchers) {
        if (re.test(line)) pushHit(symbol, kind, loc, line)
      }
    }
  }

  for (const commit of commits) {
    for (const { symbol, re } of matchers) {
      if (re.test(commit.subject)) {
        pushHit(symbol, `commit`, commit.hash, commit.subject)
      }
    }
  }

  raw.sort(
    (a, b) =>
      KIND_PRIORITY[a.kind] - KIND_PRIORITY[b.kind] ||
      a.symbol.localeCompare(b.symbol) ||
      a.location.localeCompare(b.location),
  )

  const counts = new Map<string, number>()
  const out: Array<AuthorityHit> = []
  for (const hit of raw) {
    if (out.length >= maxTotalRefs) break
    const cur = counts.get(hit.symbol) ?? 0
    if (cur >= maxRefsPerSymbol) continue
    counts.set(hit.symbol, cur + 1)
    out.push(hit)
  }
  return out
}
