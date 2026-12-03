/**
 * Sealed snapshots: a snapshot is hashed when its setup finishes, made
 * read-only, and checked again before anything is scored against it.
 *
 * The digest covers every file and symlink of the snapshot except
 * `node_modules` directories (installers write there, and a repro does not
 * read the installer's own files). Each file's entry records its sha256 and
 * its execute bit; a symlink's entry records its target. `snap.done.json`
 * holds the entries (`files`), `contentHash` (the hash over them, so a changed
 * file is named, not just reported as a mismatch) and `seal`, a new id for
 * every build, which the tree cache keys its trees by.
 *
 * Read-only means the write bits are removed (execute bits stay). It stops
 * an agent's Write or Edit, and a stray shell redirect, from changing the
 * library a benchmark is about. It does not stop the owner from chmod-ing
 * the file back, so the agent launch also denies Write and Edit under the
 * snapshot and `chmod` (see pipeline/models.ts).
 */
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
} from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import type { Repo } from './repos.ts'

/** What `snap.done.json` holds: the setup inputs, the digest, and the seal id of this build. */
export interface SnapDone {
  url: string
  cutoff: string
  setup: Array<string>
  /** sha256 over the sorted `files` lines. */
  contentHash: string
  /** Relative path (forward slashes) to its entry: `file:<exec 0|1>:<sha256>` or `link:<target>`. */
  files: Record<string, string>
  /** A new id for each finished build of the snapshot. */
  seal: string
}

export interface SnapshotDigest {
  contentHash: string
  files: Record<string, string>
}

/** Directories named node_modules are not part of the digest. */
const SKIPPED = `node_modules`

function sha256(data: string | Uint8Array): string {
  return createHash(`sha256`).update(data).digest(`hex`)
}

/**
 * The digest of a snapshot's files, excluding node_modules. The entries live
 * in a map without a prototype, so a file named `__proto__` or `constructor`
 * is a path like any other.
 */
export function digestSnapshot(root: string): SnapshotDigest {
  const files: Record<string, string> = Object.create(null)
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      // Only a directory of that name is an installer's: a file or link named node_modules is an entry.
      if (e.name === SKIPPED && e.isDirectory()) continue
      const abs = join(dir, e.name)
      const rel = relative(root, abs).split(sep).join(`/`)
      if (e.isSymbolicLink()) files[rel] = `link:${readlinkSync(abs)}`
      else if (e.isDirectory()) walk(abs)
      else if (e.isFile()) {
        const exec = (lstatSync(abs).mode & 0o111) !== 0
        files[rel] = `file:${exec ? 1 : 0}:${sha256(readFileSync(abs))}`
      }
    }
  }
  walk(root)
  return { contentHash: hashFiles(files), files }
}

/** The contentHash of a files map: sha256 over `path NUL entry LF` in path order. */
export function hashFiles(files: Record<string, string>): string {
  const h = createHash(`sha256`)
  for (const k of Object.keys(files).sort()) h.update(`${k}\0${files[k]}\n`)
  return h.digest(`hex`)
}

export interface DigestDiff {
  changed: Array<string>
  added: Array<string>
  removed: Array<string>
}

/** The paths whose entry differs between the sealed and the current files. */
export function diffFiles(
  want: Record<string, string>,
  got: Record<string, string>,
): DigestDiff {
  const changed: Array<string> = []
  const added: Array<string> = []
  const removed: Array<string> = []
  for (const k of Object.keys(want).sort())
    if (!Object.hasOwn(got, k)) removed.push(k)
    else if (got[k] !== want[k]) changed.push(k)
  for (const k of Object.keys(got).sort())
    if (!Object.hasOwn(want, k)) added.push(k)
  return { changed, added, removed }
}

/**
 * Every directory and file under `path` (not following symlinks), and whether
 * it is a node_modules directory or lies in one.
 */
function eachEntry(
  path: string,
  f: (p: string, isDir: boolean, inNodeModules: boolean) => void,
  inNodeModules = false,
): void {
  if (!existsSync(path)) return
  const st = lstatSync(path)
  if (st.isSymbolicLink()) return
  const isDir = st.isDirectory()
  const nm = inNodeModules || (isDir && basename(path) === SKIPPED)
  f(path, isDir, nm)
  if (isDir)
    for (const name of readdirSync(path)) eachEntry(join(path, name), f, nm)
}

/**
 * How a mode change treats node_modules directories. With `keepNodeModules`
 * (a snapshot's and a tree's) they are left as their setup left them: an
 * installer may link their files from a store that other projects share, so a
 * mode change there is the store's.
 */
export interface ModeOptions {
  keepNodeModules?: boolean
}

/**
 * Removes the write bits of every file and directory under `path` (execute
 * bits stay). Symlinks are left alone, and with `keepNodeModules`, all that a
 * node_modules directory holds, itself included.
 */
export function makeReadOnly(path: string, o: ModeOptions = {}): void {
  eachEntry(path, (p, _isDir, nm) => {
    if (!(nm && o.keepNodeModules))
      chmodSync(p, lstatSync(p).mode & 0o7777 & ~0o222)
  })
}

/**
 * Adds the owner's read, write and execute bits to every directory under
 * `path`, so that it can be removed: a removal needs those of the directories
 * only. Files keep their modes (one in node_modules may be a store's).
 */
export function makeWritable(path: string): void {
  eachEntry(path, (p, isDir) => {
    if (isDir) chmodSync(p, (lstatSync(p).mode & 0o7777) | 0o700)
  })
}

/** Where a manifest repo's finished-setup marker is: beside its snapshot. */
export function snapDoneFile(repo: Repo): string {
  return join(dirname(repo.snap), `snap.done.json`)
}

/**
 * The sealed marker of a snapshot, or null when there is none, or it is cut
 * off or holds no digest (so it is not finished). An error reading the file
 * itself is thrown.
 */
export function readSnapDone(repo: Repo): SnapDone | null {
  const f = snapDoneFile(repo)
  if (!existsSync(f)) return null
  const text = readFileSync(f, `utf8`)
  let done: Partial<SnapDone> | null
  try {
    done = JSON.parse(text) as Partial<SnapDone> | null
  } catch {
    // A marker cut off mid-write holds no finished snapshot.
    return null
  }
  return done?.contentHash !== undefined &&
    done.files !== undefined &&
    done.seal !== undefined
    ? (done as SnapDone)
    : null
}

export type IntegrityCheck =
  | { ok: true }
  | {
      ok: false
      detail: string
      changed: Array<string>
      added: Array<string>
      removed: Array<string>
    }

function fail(
  detail: string,
  changed: Array<string>,
  added: Array<string>,
  removed: Array<string>,
): IntegrityCheck {
  return { ok: false, detail, changed, added, removed }
}

/**
 * Compares the snapshot's files with its sealed digest. A snapshot that is
 * gone counts as every sealed path removed; a snapshot with no finished
 * marker is not intact.
 */
export function checkSnapshotIntact(repo: Repo): IntegrityCheck {
  const done = readSnapDone(repo)
  if (!done) return fail(`no finished snapshot`, [], [], [])
  // A snapshot that is gone has every sealed path removed, and is refused even when it sealed none.
  if (!existsSync(repo.snap))
    return fail(
      `${repo.snap} is missing`,
      [],
      [],
      Object.keys(done.files).sort(),
    )
  const d = diffFiles(done.files, digestSnapshot(repo.snap).files)
  if (d.changed.length + d.added.length + d.removed.length === 0)
    return { ok: true }
  return fail(
    `${repo.snap} changed since its setup finished`,
    d.changed,
    d.added,
    d.removed,
  )
}

function list(label: string, names: Array<string>): string {
  return names.length ? `; ${label}: ${names.join(`, `)}` : ``
}

/** Throws, naming every changed, added and removed path, when a sealed snapshot no longer matches. */
export function assertSnapshotIntact(repo: Repo): void {
  const c = checkSnapshotIntact(repo)
  if (c.ok) return
  throw new Error(
    `${repo.name}: refusing to score: ${c.detail}${list(`changed`, c.changed)}${list(`added`, c.added)}${list(`removed`, c.removed)}. Rebuild the snapshot with: bug-search snapshot ${repo.name} --force`,
  )
}
