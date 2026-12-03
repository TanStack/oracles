/**
 * The tree cache: one extracted source tree per commit of a finished snapshot.
 *
 * A tree is `git archive <sha>` of the full clone, with the snapshot's
 * node_modules folders linked in (see `depsPlan`), then the repo's tree setup
 * commands, then the write bits removed (see seal.ts). It is built in a folder
 * of its own, `<sha>.b-<pid>-<n>`, which it keeps: the tree setup runs there,
 * with $TREE naming it, so a path a command writes stays valid. The tree is
 * published by a link at `<sha>`, made last and at once: a reader never sees a
 * partial tree, and of two builders of one tree the second finds the link,
 * removes its own folder and serves the first one's.
 *
 * A tree belongs to one build of its snapshot. Its directory is keyed by the
 * snapshot's seal (a new id for every build), the snapshot path and the tree
 * setup, so a rebuilt snapshot gets new trees, and a tree is served only while
 * its snapshot is finished: `snap.done.json` and `snap/` both exist. A tree is
 * never served after its snapshot is gone, and never with the output of an
 * earlier build.
 */
import { createHash } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
} from 'node:fs'
import { dirname, join, posix, relative, resolve, sep } from 'node:path'
import { archiveInto, revParse } from './git.ts'
import {
  pnpmHangWarning,
  runSetupCommand,
  setupFailure,
  setupTimeoutSec,
} from './setup.ts'
import { isDir } from './repos.ts'
import { makeReadOnly, makeWritable, readSnapDone } from './seal.ts'
import type { Repo } from './repos.ts'

export interface TreeSource {
  /** The directory of the tree at `rev`, or null when `rev` names no commit. */
  tree: (repo: Repo, rev: string) => Promise<string | null>
  /** Whether `rev` names a commit, without building its tree. */
  has: (repo: Repo, rev: string) => Promise<boolean>
}

export interface TreeCacheOptions {
  /** The cache root, absolute: trees go under `<root>/<repo>-<hash>/<sha>`. */
  root: string
  /** Warnings: a pnpm install that wrote its marker and did not exit. */
  log: (line: string) => void
}

let buildCounter = 0

/** The tries a tree request makes while its snapshot keeps being rebuilt; past them it fails, naming the rebuilds. */
export const TREE_TRIES = 3

/** The entry at a path, a link not followed, or undefined when there is none. */
function entryAt(path: string) {
  try {
    return lstatSync(path)
  } catch {
    return undefined
  }
}

/** The seal of the repo's finished snapshot. A tree is built only from one, and served only while it holds. */
function finishedSeal(repo: Repo): string {
  const done = readSnapDone(repo)
  if (!done || !isDir(repo.snap))
    throw new Error(
      `${repo.name}: its snapshot is not finished, so no tree of it is served; run: bug-search snapshot ${repo.name}`,
    )
  return done.seal
}

/** The cache directory of a repo's trees for one build of its snapshot. */
export function treeRepoDir(root: string, repo: Repo, seal: string): string {
  const h = createHash(`sha256`)
    .update(resolve(repo.snap))
    .update(`\0${JSON.stringify(repo.treeSetup)}\0`)
    .update(seal)
    .digest(`hex`)
    .slice(0, 8)
  return join(resolve(root), `${repo.name}-${h}`)
}

/**
 * The snapshot's node_modules folders, outside any other one (`node_modules`,
 * `packages/a/node_modules`), and the links under them that resolve into the
 * snapshot's own source, outside every node_modules folder (a workspace
 * package): each as [path, where it resolves], relative to snap/.
 */
export interface SnapshotDeps {
  folders: Array<string>
  workspace: Array<readonly [string, string]>
}

/** What a tree makes of the snapshot's node_modules folders, by path relative to the tree. */
export interface DepsPlan {
  /** The node_modules folders the tree gets; a tracked one of the commit gives way. */
  folders: Array<string>
  /** Folders linked whole to the snapshot's same path. */
  whole: Array<string>
  /** Real folders, each after its parent. */
  dirs: Array<string>
  /** Entries linked to the snapshot's same path. */
  links: Array<string>
  /** Links into the tree: each path and its relative link text. */
  local: Array<readonly [string, string]>
}

/**
 * How a tree gets the snapshot's node_modules: each folder of `deps` whose
 * parent the tree has (`inTree`; `.` is the tree's root) resolves as the snapshot's does, except that
 * a workspace link resolves to the same path in the tree. A folder with no
 * workspace link under it is linked whole; else the folders on the path to each
 * workspace link are real, each workspace link points into the tree, and every
 * other entry of those folders (`listDir`, the snapshot's) links to the
 * snapshot's. The link text is relative, so it holds wherever the tree is.
 */
export function depsPlan(
  deps: SnapshotDeps,
  listDir: (dir: string) => ReadonlyArray<string>,
  inTree: (dir: string) => boolean,
): DepsPlan {
  const plan: DepsPlan = {
    folders: [],
    whole: [],
    dirs: [],
    links: [],
    local: [],
  }
  for (const f of deps.folders) {
    if (!inTree(posix.dirname(f))) continue
    plan.folders.push(f)
    const mine = new Map(deps.workspace.filter(([p]) => p.startsWith(`${f}/`)))
    if (!mine.size) {
      plan.whole.push(f)
      continue
    }
    const dirs = new Set([f])
    for (const p of mine.keys()) {
      const parts = p.split(`/`)
      for (let i = f.split(`/`).length + 1; i < parts.length; i++)
        dirs.add(parts.slice(0, i).join(`/`))
    }
    // Each folder joined the set after its parent.
    for (const d of dirs) {
      plan.dirs.push(d)
      for (const name of listDir(d)) {
        const p = `${d}/${name}`
        const to = mine.get(p)
        if (to !== undefined)
          plan.local.push([p, posix.relative(posix.dirname(p), to)])
        else if (!dirs.has(p)) plan.links.push(p)
      }
    }
  }
  return plan
}

/**
 * The snapshot's node_modules folders and its workspace links (see `SnapshotDeps`), read from disk. A node_modules
 * that is a link to a folder (a setup that links its dependencies in) is a node_modules folder too, and where it
 * resolves is inside it, not the snapshot's own source. Only real folders are walked, so a link loop is not.
 */
function scanDeps(snap: string): SnapshotDeps {
  const real = realpathSync(snap)
  const deps: SnapshotDeps = { folders: [], workspace: [] }
  const rel = (p: string) => relative(real, p).split(sep).join(`/`)
  const homes: Array<string> = []
  const links: Array<readonly [string, string]> = []
  const walkDeps = (dir: string) => {
    for (const e of readdirSync(join(snap, dir), { withFileTypes: true })) {
      const p = `${dir}/${e.name}`
      if (e.isDirectory()) walkDeps(p)
      else if (e.isSymbolicLink()) {
        let to: string
        try {
          to = realpathSync(join(snap, p))
        } catch {
          continue
        }
        links.push([p, to])
      }
    }
  }
  const walk = (dir: string) => {
    for (const e of readdirSync(join(snap, dir), { withFileTypes: true })) {
      const p = dir ? `${dir}/${e.name}` : e.name
      if (e.name === `node_modules` && isDir(join(snap, p))) {
        deps.folders.push(p)
        homes.push(realpathSync(join(snap, p)))
        walkDeps(p)
      } else if (e.isDirectory()) walk(p)
    }
  }
  walk(``)
  const within = (to: string, home: string) =>
    to === home || to.startsWith(`${home}${sep}`)
  for (const [p, to] of links)
    // The snapshot's root counts too: a package's link to itself (`node_modules/<root> -> ..`).
    if (
      within(to, real) &&
      !rel(to).split(`/`).includes(`node_modules`) &&
      !homes.some((h) => within(to, h))
    )
      deps.workspace.push([p, rel(to)])
  return deps
}

const scanned = new Map<string, SnapshotDeps>()

/**
 * The snapshot's node_modules (see `SnapshotDeps`), read once per build of it:
 * by its path and its seal, so a second tree of one build reads nothing, and a
 * rebuilt snapshot (a new seal) is read again.
 */
export function snapshotDeps(snap: string, seal: string): SnapshotDeps {
  const key = JSON.stringify([resolve(snap), seal])
  let deps = scanned.get(key)
  if (!deps) scanned.set(key, (deps = scanDeps(snap)))
  return deps
}

/**
 * Links the snapshot's node_modules folders, as `deps` records them, into a
 * tree (see `depsPlan`); a node_modules folder the commit tracks gives way.
 */
export function linkDeps(snap: string, tree: string, deps: SnapshotDeps): void {
  // A folder of the tree's own: every step from the tree's root a real folder, not a link the commit archived.
  const own = (d: string) =>
    d
      .split(`/`)
      .every(
        (_, i, parts) =>
          entryAt(join(tree, ...parts.slice(0, i + 1)))?.isDirectory() === true,
      )
  const plan = depsPlan(deps, (d) => readdirSync(join(snap, d)), own)
  for (const f of plan.folders)
    rmSync(join(tree, f), { recursive: true, force: true })
  for (const f of plan.whole) symlinkSync(join(snap, f), join(tree, f))
  for (const d of plan.dirs) mkdirSync(join(tree, d))
  for (const p of plan.links) symlinkSync(join(snap, p), join(tree, p))
  for (const [p, text] of plan.local) symlinkSync(text, join(tree, p))
}

export class TreeCache implements TreeSource {
  private readonly o: TreeCacheOptions

  constructor(o: TreeCacheOptions) {
    this.o = o
  }

  /**
   * The tree at `rev`: refused unless the snapshot is finished; null when
   * `rev` names no commit; served when built for the snapshot as it is now,
   * else built. The snapshot can be rebuilt while this runs (a concurrent
   * `snapshot --force` takes no tree's lock): its seal is read again before a
   * tree is served, and a moved seal starts over under the new one (a tree
   * built for the old seal stays in that seal's folder, which is never served
   * again).
   */
  async has(repo: Repo, rev: string): Promise<boolean> {
    return (await revParse(repo.full, rev)) !== ``
  }

  async tree(repo: Repo, rev: string): Promise<string | null> {
    for (let t = 0; t < TREE_TRIES; t++) {
      const seal = finishedSeal(repo)
      const sha = await revParse(repo.full, rev)
      if (!sha) return null
      const dir = join(treeRepoDir(this.o.root, repo, seal), sha)
      if (!isDir(dir))
        try {
          await this.build(repo, sha, dir, seal)
        } catch (e) {
          // A build that failed while its snapshot was rebuilt (a new url replaces the clone) starts over on the new
          // build; one whose snapshot is still that build failed on its own.
          if (readSnapDone(repo)?.seal === seal) throw e
          continue
        }
      // Served only while its build is the snapshot's: a rebuild during the build (or the lookup) starts over.
      if (finishedSeal(repo) === seal) return dir
    }
    throw new Error(
      `${repo.name}: the snapshot was rebuilt during each of ${TREE_TRIES} tries to build its tree of ${rev}; ask again when no snapshot run of it is going`,
    )
  }

  private async build(
    repo: Repo,
    sha: string,
    dir: string,
    seal: string,
  ): Promise<void> {
    mkdirSync(dirname(dir), { recursive: true })
    const home = `${dir}.b-${process.pid}-${++buildCounter}`
    mkdirSync(home)
    try {
      await archiveInto(repo.full, sha, home)
      linkDeps(repo.snap, home, snapshotDeps(repo.snap, seal))
      const timeoutSec = repo.treeSetup.length ? setupTimeoutSec(repo) : 0
      for (const cmd of repo.treeSetup) {
        const r = await runSetupCommand(cmd, home, {
          timeoutSec,
          env: { ...process.env, SNAP: repo.snap, TREE: home },
        })
        const where = `${repo.name}: tree setup`
        if (r.pnpmHang)
          this.o.log(pnpmHangWarning(`${where} in ${sha}`, cmd, timeoutSec))
        else if (r.code !== 0 || r.timedOut)
          throw new Error(setupFailure(where, cmd, r, timeoutSec, ` in ${sha}`))
      }
      makeReadOnly(home, { keepNodeModules: true })
      try {
        symlinkSync(home, dir)
      } catch (e) {
        // Another builder published the same tree first: serve its tree.
        if (isDir(dir)) remove(home)
        // A link left with no tree behind it (its folder deleted): this build takes its place, at once.
        else if (lstatSync(dir).isSymbolicLink()) {
          symlinkSync(home, `${home}.link`)
          renameSync(`${home}.link`, dir)
        } else throw e
      }
    } catch (e) {
      remove(home)
      throw e
    }
  }
}

/** Removes a build's folder, read-only or not; one already gone (a tree setup that removed it) is left so. */
function remove(path: string): void {
  if (!entryAt(path)) return
  makeWritable(path)
  rmSync(path, { recursive: true })
}
