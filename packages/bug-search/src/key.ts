/**
 * The answer key. A bug line starts with its id (one capital letter and
 * digits) and then the bar. A line that looks like a bug line but is
 * indented or bulleted is a lookalike, and is reported, not read as a bug. A
 * leading byte order mark is not part of the first line. A bug's fixes are
 * its 7-to-40 character lowercase hex words after the first bar that start a
 * commit of the clone, so a hex-like English word ("defaced") names no commit
 * and is ignored. A line may flag its bug `weak` or `contaminated`, bare or
 * with a reason in parentheses.
 */
import { readFileSync } from 'node:fs'
import { fetchOrigin, revList } from './git.ts'
import { PY_WS, pyStrip, textLines, universalNewlines } from './text.ts'
import type { Repo } from './repos.ts'
import type { TreeSource } from './trees.ts'

export type KeyFlag = `weak` | `contaminated`

export interface KeyEntry {
  id: string
  /** The stripped line, as the judge sees it. */
  line: string
  /** The hex words after the bar, in order, before the commit filter. */
  hexWords: Array<string>
  flags: Array<KeyFlag>
}

export interface ParsedKey {
  /** Every bug line, in file order. */
  entries: Array<KeyEntry>
  /** id -> stripped line. */
  lines: Map<string, string>
  /** The stripped lines that look like a bug line but are indented or bulleted. */
  lookalikes: Array<string>
}

// A class id is one capital letter and ASCII digits, as the manifest validator reads it.
const bugLineRe = new RegExp(`^([A-Z][0-9]+)[${PY_WS}]*\\|`, `u`)
const lookalikeRe = new RegExp(
  `^[${PY_WS}*+-]*([A-Z][0-9]+)\\**[${PY_WS}]*\\|`,
  `u`,
)
// Python's \b is a Unicode word boundary: \w is a letter, a number or `_`.
const hexRe = /(?<![\p{L}\p{N}_])[0-9a-f]{7,40}(?![\p{L}\p{N}_])/gu
const flagColumnRe = /^(weak|contaminated)( \([^()]*\))?$/

function hexWords(text: string): Array<string> {
  return text.match(hexRe) ?? []
}

/** The flags a line's columns carry: the word, bare or followed by a reason in parentheses. */
function flagsOf(rest: string): Array<KeyFlag> {
  const flags = new Set<KeyFlag>()
  for (const col of rest.split(`|`)) {
    const m = flagColumnRe.exec(pyStrip(col).toLowerCase())
    if (m) flags.add(m[1] as KeyFlag)
  }
  return [...flags]
}

/**
 * Reads key text that has no byte order mark (readKey removes it). Throws when
 * a bug id appears twice, naming each repeated id.
 */
export function parseKeyText(text: string): ParsedKey {
  const entries: Array<KeyEntry> = []
  const lines = new Map<string, string>()
  const lookalikes: Array<string> = []
  for (const raw of textLines(text)) {
    const bug = bugLineRe.exec(raw)
    if (bug) {
      const id = bug[1]!
      const rest = raw.slice(bug[0].length)
      const line = pyStrip(raw)
      lines.set(id, line)
      entries.push({ id, line, hexWords: hexWords(rest), flags: flagsOf(rest) })
    } else if (lookalikeRe.test(raw)) {
      lookalikes.push(pyStrip(raw))
    }
  }
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const e of entries) {
    if (seen.has(e.id)) repeated.add(e.id)
    seen.add(e.id)
  }
  if (repeated.size > 0)
    throw new Error(`key repeats bug ids: ${[...repeated].join(`, `)}`)
  return { entries, lines, lookalikes }
}

/**
 * A key file as text: UTF-8 with a leading byte order mark removed and invalid
 * bytes replaced, then universal newlines.
 */
export function readKey(path: string): ParsedKey {
  try {
    return parseKeyText(
      universalNewlines(new TextDecoder().decode(readFileSync(path))),
    )
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`)
  }
}

/**
 * The clone's commits that a key's fix shas are looked up in: HEAD's history
 * (with the live chain). When a key line names no commit there, origin is
 * fetched once and its branches are read too, so a fix merged upstream after
 * the clone, or on another branch, is found; with every line found, nothing
 * touches the network. A fetch that fails (origin unreachable) leaves the
 * local history, with a warning that carries git's error.
 */
export async function keyCommits(
  full: string,
  parsed: ParsedKey,
  warn: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Promise<Array<string>> {
  const local = await revList(full)
  if (parsed.entries.every((e) => fixShas(e, local).length > 0)) return local
  try {
    await fetchOrigin(full)
  } catch (e) {
    warn(
      `warning: the key names a fix the clone lacks, and fetching origin failed, so only the local history is read: ${(e as Error).message}`,
    )
    return local
  }
  return revList(full, { remotes: true })
}

/**
 * The full shas of an entry's fixes: each hex word that starts a commit in
 * `order`, deduplicated in order of first appearance.
 */
export function fixShas(
  entry: KeyEntry,
  order: ReadonlyArray<string>,
): Array<string> {
  const shas = new Set<string>()
  for (const w of entry.hexWords) {
    const sha = order.find((c) => c.startsWith(w))
    if (sha !== undefined) shas.add(sha)
  }
  return [...shas]
}

export interface KeyPair {
  /** The fix commit, as a full sha. */
  sha: string
  /** The tree of the fix commit's parent (the bug present). */
  before: string
  /** The tree of the fix commit (the bug fixed). */
  after: string
}

export interface KeyClass {
  id: string
  /** At least one pair: a fix with a parent. */
  pairs: Array<KeyPair>
}

export interface KeyClasses {
  /** Each bug with at least one fix that has a parent. */
  classes: Array<KeyClass>
  /** A bug with no fix in the clone, or whose only fix is a root commit. */
  unusable: Array<{ id: string; reason: string }>
  lines: Map<string, string>
  /** Class id -> its flags, from the key lines and the manifest. */
  flags: Map<string, Array<KeyFlag>>
}

/**
 * The scorer's view of the key: each bug with its fix pairs, or the reason it
 * has none.
 */
export async function keyClasses(
  repo: Repo,
  order: ReadonlyArray<string>,
  trees: Pick<TreeSource, `tree`>,
  parsed: ParsedKey = readKey(repo.key),
): Promise<KeyClasses> {
  const classes: Array<KeyClass> = []
  const unusable: Array<{ id: string; reason: string }> = []
  const flags = new Map<string, Array<KeyFlag>>()
  for (const e of parsed.entries) {
    const f = new Set<KeyFlag>(e.flags)
    if (repo.weak.includes(e.id)) f.add(`weak`)
    if (repo.contaminated.includes(e.id)) f.add(`contaminated`)
    if (f.size) flags.set(e.id, [...f].sort())
    const shas = fixShas(e, order)
    if (shas.length === 0) {
      unusable.push({ id: e.id, reason: `no fix sha found in the key line` })
      continue
    }
    const pairs: Array<KeyPair> = []
    for (const sha of shas) {
      const before = await trees.tree(repo, `${sha}^`)
      // A root commit names no parent tree.
      if (before === null) continue
      // Every fix sha names a commit of the clone, so its tree exists.
      const after = await trees.tree(repo, sha)
      pairs.push({ sha, before, after: after! })
    }
    if (pairs.length > 0) classes.push({ id: e.id, pairs })
    else unusable.push({ id: e.id, reason: `only a root commit` })
  }
  return { classes, unusable, lines: parsed.lines, flags }
}
