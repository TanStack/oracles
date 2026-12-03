/**
 * This oracle owns how a benchmark's answer key is read: which lines are bug
 * lines, which lines look like one but are not, which bugs a key flags, which
 * key is unreadable, and which fix commits each bug names. It owns
 * `src/key.ts#readKey` (with `parseKeyText`, which it calls) and
 * `src/key.ts#keyClasses` (with `fixShas`, which it calls). The text helpers
 * that read the file are owned through `readKey`.
 *
 * ```ts
 * readKey(file) // → bugs A1, B2 in file order; C3 is a lookalike (indented), not a bug
 * readKey(file) // → throws, naming E1: E1 is listed twice
 * keyClasses(repo, order, trees) // → E1 has fix 7c1d2e3 with its parent; F2 is unusable: only a root commit
 * keyClasses(repo, order, trees) // → G1 is flagged weak: its line says `weak (configuration only)`
 * ```
 *
 * Why does a key's first line go missing when the file starts with a byte
 * order mark? Editors add one, and a BOM before the first bug line is not
 * a line that the scorer can read. A key whose first class vanished would
 * score the benchmark without it, and nothing would report the loss.
 *
 * Laws. For every key file, each line that starts with a bug id (one capital
 * letter and digits) followed by `|` is one bug, in file order, also when the
 * file starts with a BOM; a line that looks like a bug line but is indented
 * or bulleted is a lookalike, not a bug (bug lines). For every bug, it is
 * flagged weak or contaminated when its line carries that word, bare or
 * followed by a reason in parentheses, or when the manifest lists it (flags).
 * For every key with a repeated bug id, reading it fails and names the id
 * (repeated id). For every bug, its fixes are the 7-to-40 character lowercase
 * hex words on its line that name a commit in the clone, each paired with its
 * parent; a bug with no such fix, or whose only fix is a root commit, is listed
 * as unusable with the reason (fixes).
 *
 * How the oracle knows. The grammar builds a key file from a plan: bug
 * lines with their id, title, hex-like words and flag columns; lookalike
 * lines in the three shapes the docs name; other lines (headers, prose, a
 * two-capital id, a lowercase id); an optional BOM and CRLF endings; and a
 * small commit graph for the fix words. The model reads the plan and the
 * rendered text. Its word rule is "a run of letters, digits and underscores",
 * and its fix rule is "lowercase hex, 7 to 40 characters, a prefix of a
 * commit", which the production code states as a regular expression. The
 * driver writes the file bytes and calls the real reader; the fixture clone
 * is a parent map and a tree per commit.
 *
 * Limits. An id's digits are ASCII digits: a line whose id has others is
 * neither a bug nor a lookalike. Flag words are generated in lowercase only: whether `Weak` counts is
 * not decided here. A word that is a prefix of two commits is not generated
 * (the first commit is taken, as before). Whitespace before the bar is spaces
 * and tabs. Repeated ids are checked for naming each id that repeats, not
 * only one. Only the read, flag, and fix rules are judged here; the key's
 * repros and their verdicts belong to other oracles.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import * as key from '../../src/key.ts'
import type { Observation, Verdict } from '@tanstack/oracles'
import type { Repo } from '../../src/repos.ts'
import type { TreeSource } from '../../src/trees.ts'

const IDS = [`A1`, `A2`, `B2`, `C3`, `D4`, `E5`, `F6`, `G7`]

type Token = { kind: string; commit: number; len: number; noise: string }
type Column = { flag: string; reason: string | null } | { text: string }
type Line =
  | {
      kind: `bug`
      id: string
      title: string
      tokens: Array<Token>
      columns: Array<Column>
    }
  | { kind: `lookalike`; shape: string; id: string }
  | { kind: `other`; text: string }
interface Commit {
  sha: string
  parent: number
}
interface Plan {
  bom: boolean
  crlf: boolean
  /** Whether the last line ends with a line ending; without one, it is still a line. */
  trailing: boolean
  commits: Array<Commit>
  lines: Array<Line>
  weak: Array<string>
  contaminated: Array<string>
}

const shaOf = (plan: Plan): Array<string> => plan.commits.map((c) => c.sha)

/** The text of one token: a full or prefix sha, its uppercase or glued form, or a plain word. */
function tokenText(t: Token, shas: ReadonlyArray<string>): string {
  if (t.kind === `noise` || t.kind === `plain` || shas.length === 0)
    return t.noise
  const sha = shas[t.commit % shas.length]!
  const prefix = sha.slice(0, t.len)
  switch (t.kind) {
    case `full`:
      return sha
    case `prefix`:
      return prefix
    case `upper`:
      return prefix.toUpperCase()
    case `glued`:
      return `v${prefix}`
    default:
      throw new Error(`unknown token kind ${t.kind}`)
  }
}

const columnText = (c: Column): string =>
  `flag` in c ? `${c.flag}${c.reason === null ? `` : ` (${c.reason})`}` : c.text

/** One line as the file holds it, before the line ending. */
function renderLine(l: Line, shas: ReadonlyArray<string>): string {
  if (l.kind === `other`) return l.text
  if (l.kind === `lookalike`) {
    const body = `${l.id} | x`
    if (l.shape === `indent`) return `   ${body}`
    if (l.shape === `bullet`) return `- ${body}`
    return `**${l.id}** | x`
  }
  const words = l.tokens.map((t) => tokenText(t, shas)).join(` `)
  return [`${l.id} | ${l.title} | ${words}`, ...l.columns.map(columnText)].join(
    ` | `,
  )
}

/** The whole file's text, with its BOM, its line endings, and whether the last line ends. */
function renderFile(plan: Plan): string {
  const shas = shaOf(plan)
  const eol = plan.crlf ? `\r\n` : `\n`
  const body = plan.lines.map((l) => renderLine(l, shas)).join(eol)
  const end = plan.lines.length > 0 && plan.trailing ? eol : ``
  return (plan.bom ? `\uFEFF` : ``) + body + end
}

/** The stripped line of a bug or lookalike, as the reader keeps it. */
const trimmed = (l: Line, shas: ReadonlyArray<string>) =>
  renderLine(l, shas).trim()

/** The lines the model calls bug lines, in file order. A repeated id appears twice. */
const bugsOf = (plan: Plan) =>
  plan.lines
    .filter((l): l is Extract<Line, { kind: `bug` }> => l.kind === `bug`)
    .map((l) => ({ id: l.id, line: trimmed(l, shaOf(plan)) }))

const lookalikesOf = (plan: Plan) =>
  plan.lines
    .filter((l) => l.kind === `lookalike`)
    .map((l) => trimmed(l, shaOf(plan)))

/** The flags of each bug: its line's flag columns, and the manifest's lists. */
function flagsOf(plan: Plan): Array<[string, Array<string>]> {
  const ids = new Set(bugsOf(plan).map((b) => b.id))
  const out: Array<[string, Array<string>]> = []
  for (const id of [...ids].sort()) {
    const flags = new Set<string>()
    for (const l of plan.lines)
      if (l.kind === `bug` && l.id === id)
        for (const c of l.columns) if (`flag` in c) flags.add(c.flag)
    if (plan.weak.includes(id)) flags.add(`weak`)
    if (plan.contaminated.includes(id)) flags.add(`contaminated`)
    if (flags.size) out.push([id, [...flags].sort()])
  }
  return out
}

/** The words of the rest of a bug line: runs of letters, digits and underscores after its first bar. */
function restWords(line: string): Array<string> {
  const rest = line.slice(line.indexOf(`|`) + 1)
  return rest.split(/[^A-Za-z0-9_]+/).filter((w) => w.length > 0)
}

/** The model's fix rule: a lowercase hex word of 7 to 40 characters that starts a commit. */
function fixesOf(line: string, shas: ReadonlyArray<string>): Array<string> {
  const out: Array<string> = []
  for (const w of restWords(line)) {
    if (!/^[0-9a-f]{7,40}$/.test(w)) continue
    const sha = shas.find((s) => s.startsWith(w))
    if (sha !== undefined && !out.includes(sha)) out.push(sha)
  }
  return out
}

/** The expected classes and unusable bugs for a key: a fix's parent, or the reason it has none. */
function expectFixes(plan: Plan) {
  const shas = shaOf(plan)
  const parent = new Map<string, string | null>()
  plan.commits.forEach((c, i) =>
    parent.set(
      c.sha,
      c.parent >= 0 && c.parent < i ? plan.commits[c.parent]!.sha : null,
    ),
  )
  const classes: Array<{
    id: string
    pairs: Array<{ sha: string; before: string; after: string }>
  }> = []
  const unusable: Array<{ id: string; reason: string }> = []
  for (const b of plan.lines.filter(
    (l): l is Extract<Line, { kind: `bug` }> => l.kind === `bug`,
  )) {
    const line = trimmed(b, shas)
    const fixes = fixesOf(line, shas)
    if (fixes.length === 0) {
      unusable.push({ id: b.id, reason: `no fix sha found in the key line` })
      continue
    }
    const pairs = fixes
      .filter((sha) => parent.get(sha) !== null)
      .map((sha) => ({
        sha,
        before: `tree ${parent.get(sha)}`,
        after: `tree ${sha}`,
      }))
    if (pairs.length) classes.push({ id: b.id, pairs })
    else unusable.push({ id: b.id, reason: `only a root commit` })
  }
  return { classes, unusable }
}

/** A fixture clone: each commit's tree is its sha, and `<sha>^` is its parent's tree, or none for a root. */
function fixtureTrees(plan: Plan): TreeSource {
  const shas = shaOf(plan)
  const parent = new Map<string, string | null>()
  plan.commits.forEach((c, i) =>
    parent.set(
      c.sha,
      c.parent >= 0 && c.parent < i ? plan.commits[c.parent]!.sha : null,
    ),
  )
  const lookup = (rev: string): string | null => {
    if (rev.endsWith(`^`)) {
      const p = parent.get(rev.slice(0, -1)) ?? null
      return p === null ? null : `tree ${p}`
    }
    return shas.includes(rev) ? `tree ${rev}` : null
  }
  return {
    tree: (_repo: Repo, rev: string) => Promise.resolve(lookup(rev)),
    has: (_repo: Repo, rev: string) => Promise.resolve(lookup(rev) !== null),
  }
}

function fixtureRepo(
  file: string,
  weak: Array<string>,
  contaminated: Array<string>,
): Repo {
  return {
    name: `fixture`,
    split: `train`,
    full: ``,
    snap: ``,
    key: file,
    keyReproDir: ``,
    tsx: false,
    kind: ``,
    area: ``,
    hint: ``,
    weak,
    contaminated,
    treeSetup: [],
    url: ``,
    cutoff: ``,
    setup: [],
  }
}

const seen = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value

/** Writes the file's bytes, and gives its path to the driver's body. */
function withFile<T>(
  plan: Plan,
  body: (file: string) => Promise<T> | T,
): Promise<T> | T {
  const dir = mkdtempSync(join(tmpdir(), `bench-key-`))
  const file = join(dir, `ANSWER-KEY.md`)
  writeFileSync(file, renderFile(plan), `utf8`)
  const finish = () => rmSync(dir, { recursive: true, force: true })
  try {
    const r = body(file)
    if (r instanceof Promise) return r.finally(finish)
    finish()
    return r
  } catch (e) {
    finish()
    throw e
  }
}

const readOutcome = (file: string) => {
  try {
    const p = key.readKey(file) as {
      entries: Array<{ id: string; line: string }>
      lookalikes: Array<string>
      lines: Map<string, string>
    }
    return {
      entries: p.entries.map((e) => ({ id: e.id, line: e.line })),
      lookalikes: p.lookalikes,
      lines: sortedPairs(p.lines),
    }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** A map as its entries, sorted by key. */
const sortedPairs = (m: Map<string, string>): Array<[string, string]> =>
  [...m].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
/** The id -> line map the reader keeps: the last line of each id, which the reader refuses to repeat anyway. */
const linesOf = (p: Plan): Array<[string, string]> =>
  sortedPairs(new Map(bugsOf(p).map((b) => [b.id, b.line] as [string, string])))

// Grammar pieces.
const idArb = fc.constantFrom(...IDS)
const titleArb = fc.constantFrom(`first`, `defaced`, `row`, `the fix`)
const tokenArb: fc.Arbitrary<Token> = fc.record({
  kind: fc.constantFrom(`full`, `prefix`, `upper`, `glued`, `noise`, `plain`),
  commit: fc.integer({ min: 0, max: 4 }),
  len: fc.integer({ min: 7, max: 40 }),
  noise: fc.constantFrom(
    `defaced`,
    `acceded`,
    `fix`,
    `abcdef1`,
    `cafe123`,
    `0123456789ab`,
    `ABCDEF1`,
  ),
})
const columnArb: fc.Arbitrary<Column> = fc.oneof(
  fc.record({
    flag: fc.constantFrom(`weak`, `contaminated`),
    reason: fc.constantFrom<string | null>(
      null,
      `configuration only`,
      `author date 2025-06-01`,
    ),
  }),
  fc.record({
    text: fc.constantFrom(
      `family: boundary`,
      `weakly`,
      `not weak`,
      `weak reason`,
      `weak (x) extra`,
      `contaminated?`,
      `x`,
    ),
  }),
)
const bugArb: fc.Arbitrary<Line> = fc.record({
  kind: fc.constant(`bug` as const),
  id: idArb,
  title: titleArb,
  tokens: fc.array(tokenArb, { maxLength: 3 }),
  columns: fc.array(columnArb, { maxLength: 2 }),
})
const lookalikeArb: fc.Arbitrary<Line> = fc.record({
  kind: fc.constant(`lookalike` as const),
  shape: fc.constantFrom(`indent`, `bullet`, `bold`),
  id: idArb,
})
const otherArb: fc.Arbitrary<Line> = fc.record({
  kind: fc.constant(`other` as const),
  text: fc.constantFrom(
    `# Answer key`,
    ``,
    `some prose`,
    `ID | title | fix`,
    `AB12 | two capitals`,
    `e1 | lowercase`,
    `E | no digits`,
    `E1 title without a bar`,
    `| E1 | leading bar`,
    `the E1 | in prose`,
    // Digits that are not ASCII: no bug id, and, indented or bulleted, no lookalike either.
    `A١ | arabic-indic digits`,
    `  B٢ | indented, arabic-indic digits`,
    `- C٣ | bulleted, arabic-indic digits`,
  ),
})
const lineArb = fc.oneof(bugArb, lookalikeArb, otherArb)
const commitArb: fc.Arbitrary<Commit> = fc.record({
  sha: fc.stringMatching(/^[0-9a-f]{40}$/),
  parent: fc.integer({ min: -1, max: 4 }),
})
const listArb = fc.array(idArb, { maxLength: 2 })
const planArb = (
  lines: fc.Arbitrary<Array<Line>>,
  commits: fc.Arbitrary<Array<Commit>>,
): fc.Arbitrary<Plan> =>
  fc.record({
    bom: fc.boolean(),
    crlf: fc.boolean(),
    trailing: fc.boolean(),
    commits,
    lines,
    weak: listArb,
    contaminated: listArb,
  })
// Each bug id appears once, so the reader's repeat rule does not apply here.
const uniqueLines = fc.uniqueArray(lineArb, {
  selector: (l) => (l.kind === `bug` ? `bug ${l.id}` : JSON.stringify(l)),
  maxLength: 8,
})
const noCommits = fc.array(commitArb, { maxLength: 0 })

const bugNamed = (id: string, title = `first`): Line => ({
  kind: `bug`,
  id,
  title,
  tokens: [],
  columns: [],
})
const plan = (lines: Array<Line>, extra: Partial<Plan> = {}): Plan => ({
  bom: false,
  crlf: false,
  trailing: true,
  commits: [],
  lines,
  weak: [],
  contaminated: [],
  ...extra,
})

// Bug lines.
const lineStates = [
  `a BOM before the first bug line`,
  `an indented bug-like line`,
  `a bulleted lookalike`,
  `a two-capital id line`,
  `an id written with digits that are not ASCII`,
]
const bugLinesConstructed = [
  {
    name: lineStates[0]!,
    enters: [lineStates[0]!],
    build: (): Plan => plan([bugNamed(`A1`)], { bom: true }),
  },
  {
    name: lineStates[1]!,
    enters: [lineStates[1]!],
    build: (): Plan =>
      plan([{ kind: `lookalike`, shape: `indent`, id: `B2` }, bugNamed(`A1`)]),
  },
  {
    name: lineStates[2]!,
    enters: [lineStates[2]!],
    build: (): Plan => plan([{ kind: `lookalike`, shape: `bullet`, id: `B2` }]),
  },
  {
    name: lineStates[3]!,
    enters: [lineStates[3]!],
    build: (): Plan =>
      plan([{ kind: `other`, text: `AB12 | two capitals` }, bugNamed(`A1`)]),
  },
  {
    name: lineStates[4]!,
    enters: [lineStates[4]!],
    build: (): Plan =>
      plan([
        { kind: `other`, text: `A١ | arabic-indic digits` },
        { kind: `other`, text: `  B٢ | indented, arabic-indic digits` },
        bugNamed(`A1`),
      ]),
  },
]
const bugLinesReached = (p: Plan) => {
  const states: Array<string> = []
  // The BOM sits before a bug line only when the first line is a bug.
  if (p.bom && p.lines[0]?.kind === `bug`) states.push(lineStates[0]!)
  if (p.lines.some((l) => l.kind === `lookalike` && l.shape === `indent`))
    states.push(lineStates[1]!)
  if (p.lines.some((l) => l.kind === `lookalike` && l.shape === `bullet`))
    states.push(lineStates[2]!)
  if (p.lines.some((l) => l.kind === `other` && l.text.startsWith(`AB12`)))
    states.push(lineStates[3]!)
  if (p.lines.some((l) => l.kind === `other` && /[١٢٣]/.test(l.text)))
    states.push(lineStates[4]!)
  return states
}

// Flags.
const flagStates = [`a reason in parentheses`, `a flag the manifest lists`]
const flagsConstructed = [
  {
    name: flagStates[0]!,
    enters: [flagStates[0]!],
    build: (): Plan =>
      plan([
        {
          kind: `bug`,
          id: `A1`,
          title: `first`,
          tokens: [],
          columns: [{ flag: `weak`, reason: `configuration only` }],
        },
      ]),
  },
  {
    name: flagStates[1]!,
    enters: [flagStates[1]!],
    build: (): Plan => plan([bugNamed(`A1`)], { weak: [`A1`] }),
  },
]
const flagsReached = (p: Plan) => {
  const states: Array<string> = []
  if (
    p.lines.some(
      (l) =>
        l.kind === `bug` &&
        l.columns.some((c) => `flag` in c && c.reason !== null),
    )
  )
    states.push(flagStates[0]!)
  if (p.weak.some((id) => bugsOf(p).some((b) => b.id === id)))
    states.push(flagStates[1]!)
  return states
}

// Repeated ids.
const repeatStates = [`a repeated id`, `two repeated ids`]
const repeatedConstructed = [
  {
    name: repeatStates[0]!,
    enters: [repeatStates[0]!],
    build: (): Plan => plan([bugNamed(`A1`), bugNamed(`A1`, `row`)]),
  },
  {
    name: repeatStates[1]!,
    enters: [repeatStates[1]!],
    build: (): Plan =>
      plan([
        bugNamed(`A1`),
        bugNamed(`B2`),
        bugNamed(`A1`, `row`),
        bugNamed(`B2`, `row`),
      ]),
  },
]
const repeatedOf = (p: Plan) => {
  const count = new Map<string, number>()
  for (const b of bugsOf(p)) count.set(b.id, (count.get(b.id) ?? 0) + 1)
  return [...count]
    .filter(([, n]) => n > 1)
    .map(([id]) => id)
    .sort()
}
const repeatedReached = (p: Plan) => {
  const r = repeatedOf(p)
  return r.length === 1
    ? [repeatStates[0]!]
    : r.length >= 2
      ? [repeatStates[1]!]
      : []
}
const namedIn = (message: string, id: string) =>
  message.split(/[^A-Za-z0-9_]+/).includes(id)

// Fixes.
const fixStates = [
  `a fix named in full`,
  `a fix named by its prefix`,
  `a root-only fix`,
  `a fix that names no commit`,
  `a root and a fix with a parent`,
]
const ROOT = `1111111111111111111111111111111111111111`
const CHILD = `2222222222222222222222222222222222222222`
const tokenOf = (
  kind: string,
  commit: number,
  len = 40,
  noise = `fix`,
): Token => ({ kind, commit, len, noise })
const fixConstructed = [
  {
    name: fixStates[0]!,
    enters: [fixStates[0]!],
    build: (): Plan =>
      plan(
        [
          {
            kind: `bug`,
            id: `A1`,
            title: `first`,
            tokens: [tokenOf(`full`, 1)],
            columns: [],
          },
        ],
        {
          commits: [
            { sha: ROOT, parent: -1 },
            { sha: CHILD, parent: 0 },
          ],
        },
      ),
  },
  {
    name: fixStates[1]!,
    enters: [fixStates[1]!],
    build: (): Plan =>
      plan(
        [
          {
            kind: `bug`,
            id: `A1`,
            title: `first`,
            tokens: [tokenOf(`prefix`, 1, 7)],
            columns: [],
          },
        ],
        {
          commits: [
            { sha: ROOT, parent: -1 },
            { sha: CHILD, parent: 0 },
          ],
        },
      ),
  },
  {
    name: fixStates[2]!,
    enters: [fixStates[2]!],
    build: (): Plan =>
      plan(
        [
          {
            kind: `bug`,
            id: `A1`,
            title: `first`,
            tokens: [tokenOf(`full`, 0)],
            columns: [],
          },
        ],
        { commits: [{ sha: ROOT, parent: -1 }] },
      ),
  },
  {
    name: fixStates[3]!,
    enters: [fixStates[3]!],
    build: (): Plan =>
      plan(
        [
          {
            kind: `bug`,
            id: `A1`,
            title: `first`,
            tokens: [tokenOf(`noise`, 0, 7, `abcdef1`)],
            columns: [],
          },
        ],
        { commits: [{ sha: ROOT, parent: -1 }] },
      ),
  },
]
const fixConstructedMixed = {
  name: `a root and a fix with a parent`,
  enters: [`a root and a fix with a parent`],
  build: (): Plan =>
    plan(
      [
        {
          kind: `bug`,
          id: `A1`,
          title: `first`,
          tokens: [tokenOf(`full`, 0), tokenOf(`full`, 1)],
          columns: [],
        },
      ],
      {
        commits: [
          { sha: ROOT, parent: -1 },
          { sha: CHILD, parent: 0 },
        ],
      },
    ),
}
const fixReached = (p: Plan) => {
  const shas = shaOf(p)
  const states: Array<string> = []
  const ok = expectFixes(p)
  // A token's state is credited only when that token itself names a commit with a parent: a usable pair of its own.
  const hasParent = new Map(
    p.commits.map((c, i) => [c.sha, c.parent >= 0 && c.parent < i]),
  )
  const pairsFrom = (t: Token) =>
    fixesOf(tokenText(t, shas), shas).some((f) => hasParent.get(f) === true)
  const tokens = p.lines.flatMap((l) => (l.kind === `bug` ? l.tokens : []))
  if (tokens.some((t) => t.kind === `full` && pairsFrom(t)))
    states.push(fixStates[0]!)
  if (tokens.some((t) => t.kind === `prefix` && pairsFrom(t)))
    states.push(fixStates[1]!)
  if (ok.unusable.some((u) => u.reason === `only a root commit`))
    states.push(fixStates[2]!)
  if (ok.unusable.some((u) => u.reason === `no fix sha found in the key line`))
    states.push(fixStates[3]!)
  // A root commit is a fix without a parent: the fix shas that name one.
  const rootShas = new Set(
    p.commits
      .filter((c, i) => !(c.parent >= 0 && c.parent < i))
      .map((c) => c.sha),
  )
  const mixed = p.lines.some((l) => {
    if (l.kind !== `bug`) return false
    const fixes = fixesOf(trimmed(l, shas), shas)
    return (
      fixes.some((f) => rootShas.has(f)) && fixes.some((f) => !rootShas.has(f))
    )
  })
  if (mixed) states.push(fixStates[4]!)
  return states
}

oracleProperty({
  id: `bug-search.key.bug-lines`,
  law: {
    statement: `For every key file, each line that starts with a bug id (one capital letter and ASCII digits) followed by \`|\` is one bug, in file order, also when the file starts with a BOM; a line that looks like a bug line but is indented or bulleted is a lookalike, not a bug; a line whose id has other digits is neither.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, §3-4 (the key line: \`<ID> | ...\`, with an ID of one capital letter and digits); Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: a line that looks like a bug line but is indented or bulleted is reported as a lookalike, and verify warns about it. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: a class id is one capital letter and ASCII digits, in the key reader and the manifest validator alike.`,
    limits: `Digits that are not ASCII are generated as Arabic-Indic ones. Whitespace before the bar is spaces and tabs. A two-letter id is not a bug line.`,
  },
  owns: [`src/key.ts#readKey`],
  histories: {
    arbitrary: planArb(uniqueLines, noCommits),
    runs: 100,
    fixedSeeds: [20261124],
    states: lineStates,
    constructed: bugLinesConstructed,
  },
  model: (p: Plan) => ({ entries: bugsOf(p), lookalikes: lookalikesOf(p) }),
  reached: (p: Plan) => bugLinesReached(p),
  driver: (p: Plan, observe) =>
    withFile(p, (file) => observe(`key`, readOutcome(file))),
  check: (p: Plan, trace: ReadonlyArray<Observation>) => {
    const exp = {
      entries: bugsOf(p),
      lookalikes: lookalikesOf(p),
      lines: linesOf(p),
    }
    const got = seen(trace, `key`) as {
      entries?: unknown
      lookalikes?: unknown
      lines?: unknown
      error?: string
    }
    return (
      differs(`key`, `bug lines`, got.entries ?? got.error, exp.entries) ??
      differs(`key`, `lookalike`, got.lookalikes ?? null, exp.lookalikes) ??
      differs(`key`, `bug lines`, got.lines ?? null, exp.lines) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a BOM hides the first bug line`,
      law: `bug lines`,
      history: { constructed: lineStates[0]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `key`
            ? { ...o, value: { ...(o.value as object), entries: [] } }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.key.flags`,
  law: {
    statement: `For every bug, it is flagged weak or contaminated when its line carries that word, bare or followed by a reason in parentheses, or when the manifest lists it.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, §4 (append \` | weak\`, or \` | contaminated (<reason>)\`; copy each weak and contaminated ID into the manifest); packages/bug-search/README.md (the key line may end with \`| weak\` or \`| contaminated\`).`,
    limits: `The flag word is generated in lowercase; whether a capitalized word counts is not decided here. Only a whole column is a flag: a word inside another phrase, such as \`weakly\`, is not.`,
  },
  owns: [`src/key.ts#keyClasses`],
  histories: {
    arbitrary: planArb(uniqueLines, noCommits),
    runs: 100,
    fixedSeeds: [20261124],
    states: flagStates,
    constructed: flagsConstructed,
  },
  model: (p: Plan) => flagsOf(p),
  reached: (p: Plan) => flagsReached(p),
  driver: async (p: Plan, observe) => {
    await withFile(p, async (file) => {
      try {
        const r = await key.keyClasses(
          fixtureRepo(file, p.weak, p.contaminated),
          [],
          fixtureTrees(p),
        )
        const flags = [
          ...(r as { flags: Map<string, Array<string>> }).flags,
        ].map(([id, f]) => [id, [...f].sort()] as [string, Array<string>])
        observe(
          `flags`,
          flags.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        )
      } catch (e) {
        observe(`flags`, { error: e instanceof Error ? e.message : String(e) })
      }
    })
  },
  check: (p: Plan, trace: ReadonlyArray<Observation>) =>
    differs(`flags`, `flags`, seen(trace, `flags`), flagsOf(p)) ?? pass,
  calibrations: [
    {
      name: `a reason in parentheses is read as no flag`,
      law: `flags`,
      history: { constructed: flagStates[0]! },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === `flags` ? { ...o, value: [] } : o)),
    },
  ],
})

oracleProperty({
  id: `bug-search.key.repeated-id`,
  law: {
    statement: `For every key with a repeated bug id, reading it fails and names the id.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: a key that repeats a bug id fails to read, and the error names the id.`,
    limits: `Each repeated id is checked to be named, when a key repeats more than one. A key with no repeat is read without error.`,
  },
  owns: [`src/key.ts#readKey`],
  histories: {
    arbitrary: planArb(fc.array(lineArb, { maxLength: 6 }), noCommits),
    runs: 100,
    fixedSeeds: [20261124],
    states: repeatStates,
    constructed: repeatedConstructed,
  },
  model: (p: Plan) => ({ repeated: repeatedOf(p) }),
  reached: (p: Plan) => repeatedReached(p),
  driver: (p: Plan, observe) =>
    withFile(p, (file) => {
      try {
        key.readKey(file)
        observe(`read`, { ok: true })
      } catch (e) {
        // The reader names the file; its temporary folder differs on every run, so it is written as <dir>.
        observe(`read`, {
          error: (e instanceof Error ? e.message : String(e))
            .split(dirname(file))
            .join(`<dir>`),
        })
      }
    }),
  check: (p: Plan, trace: ReadonlyArray<Observation>): Verdict => {
    const repeated = repeatedOf(p)
    const got = seen(trace, `read`) as { ok?: boolean; error?: string }
    if (repeated.length === 0)
      return (
        differs(
          `read`,
          `repeated id`,
          got.ok === true ? `ok` : got.error,
          `ok`,
        ) ?? pass
      )
    if (got.error === undefined)
      return (
        differs(
          `read`,
          `repeated id`,
          `ok`,
          `error naming ${repeated.join(`, `)}`,
        ) ?? pass
      )
    const unnamed = repeated.filter((id) => !namedIn(got.error!, id))
    return (
      differs(
        `read`,
        `repeated id`,
        unnamed.length ? `unnamed ${unnamed.join(`, `)}` : `named`,
        `named`,
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: `a key with a repeated id is read as one line`,
      law: `repeated id`,
      history: { constructed: repeatStates[0]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `read` ? { ...o, value: { ok: true } } : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.key.fixes`,
  law: {
    statement: `For every bug, its fixes are the 7-to-40 character lowercase hex words on its line that name a commit in the clone, each paired with its parent; a bug with no such fix, or whose only fix is a root commit, is listed as unusable with the reason.`,
    authority: `packages/bug-search/docs/adding-a-benchmark.md, §4 (the scorer matches every 7-to-40-character hex word against the repo's history); packages/bug-search/README.md, Answer keys: "A bug is unusable, and is listed apart and left out of the total, when no fix sha names a commit of the clone, or when its only fix is a root commit." Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: verify fails an unusable bug, and prefix leaves it out of the total and lists it.`,
    limits: `A word that is a prefix of two commits is not generated. Lowercase only: an uppercase or glued word is not a fix. The classes are checked as sets, so pair order is not judged.`,
  },
  owns: [`src/key.ts#keyClasses`, `src/key.ts#readKey`],
  histories: {
    arbitrary: planArb(uniqueLines, fc.array(commitArb, { maxLength: 5 })),
    runs: 60,
    fixedSeeds: [20261124],
    states: fixStates,
    constructed: [...fixConstructed, fixConstructedMixed],
  },
  model: (p: Plan) => expectFixes(p),
  reached: (p: Plan) => fixReached(p),
  driver: async (p: Plan, observe) => {
    await withFile(p, async (file) => {
      try {
        const r = (await key.keyClasses(
          fixtureRepo(file, [], []),
          shaOf(p),
          fixtureTrees(p),
        )) as {
          classes: Array<{
            id: string
            pairs: Array<{ sha: string; before: string; after: string }>
          }>
          unusable: Array<{ id: string; reason: string }>
          lines: Map<string, string>
        }
        observe(`classes`, r.classes)
        observe(`unusable`, r.unusable)
        observe(`lines`, sortedPairs(r.lines))
      } catch (e) {
        observe(`classes`, {
          error: e instanceof Error ? e.message : String(e),
        })
      }
    })
  },
  check: (p: Plan, trace: ReadonlyArray<Observation>) => {
    const want = expectFixes(p)
    const failed = seen(trace, `classes`)
    if (typeof failed === `object` && failed !== null && !Array.isArray(failed))
      return differs(`classes`, `fixes`, `error`, `classes`) ?? pass
    const norm = <T extends { id: string }>(xs: Array<T>) =>
      xs.map((x) => JSON.stringify(x)).sort()
    const sortPairs = (c: {
      id: string
      pairs?: Array<{ sha: string; before: string; after: string }>
    }) => ({
      id: c.id,
      pairs: [...(Array.isArray(c.pairs) ? c.pairs : [])].sort((a, b) =>
        a.sha < b.sha ? -1 : 1,
      ),
    })
    const classes = ((failed as typeof want.classes | undefined) ?? []).map(
      sortPairs,
    )
    return (
      differs(
        `classes`,
        `fixes`,
        norm(classes),
        norm(want.classes.map(sortPairs)),
      ) ??
      differs(
        `unusable`,
        `fixes`,
        norm(
          (seen(trace, `unusable`) as typeof want.unusable | undefined) ?? [],
        ),
        norm(want.unusable),
      ) ??
      differs(`lines`, `fixes`, seen(trace, `lines`) ?? null, linesOf(p)) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a root-only fix is counted as a class`,
      law: `fixes`,
      history: { constructed: fixStates[2]! },
      corrupt: (trace) => {
        const c = [
          {
            id: `A1`,
            pairs: [
              { sha: ROOT, before: `tree undefined`, after: `tree ${ROOT}` },
            ],
          },
        ]
        return trace.map((o) =>
          o.checkpoint === `classes`
            ? { ...o, value: c }
            : o.checkpoint === `unusable`
              ? { ...o, value: [] }
              : o,
        )
      },
    },
  ],
})
