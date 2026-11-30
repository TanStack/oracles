/**
 * The tree cache: one extracted source tree per commit of a finished snapshot.
 *
 * A tree is `git archive <sha>` of the full clone, with the snapshot's
 * node_modules symlinked in (when the snapshot has one), then the repo's tree
 * setup commands, then the write bits removed (see seal.ts). It is built in a
 * private temporary directory and renamed into place, so the final directory
 * exists exactly when the tree is complete: a reader never sees a partial
 * tree, and two builders of one tree agree on its path.
 *
 * A tree belongs to one build of its snapshot. Its directory is keyed by the
 * snapshot's seal (a new id for every build), the snapshot path and the tree
 * setup, so a rebuilt snapshot gets new trees, and a tree is served only while
 * its snapshot is finished: `snap.done.json` and `snap/` both exist. A tree is
 * never served after its snapshot is gone, and never with the output of an
 * earlier build.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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
}

export interface TreeCacheOptions {
  /** The cache root, absolute: trees go under `<root>/<repo>-<hash>/<sha>`. */
  root: string
  /** Warnings: a pnpm install that wrote its marker and did not exit. */
  log: (line: string) => void
}

let tmpCounter = 0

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

export class TreeCache implements TreeSource {
  private readonly o: TreeCacheOptions

  constructor(o: TreeCacheOptions) {
    this.o = o
  }

  /**
   * The tree at `rev`: refused unless the snapshot is finished; null when
   * `rev` names no commit; served when built for the snapshot as it is now,
   * else built.
   */
  async tree(repo: Repo, rev: string): Promise<string | null> {
    const seal = finishedSeal(repo)
    const sha = await revParse(repo.full, rev)
    if (!sha) return null
    const dir = join(treeRepoDir(this.o.root, repo, seal), sha)
    if (isDir(dir)) return dir
    return this.build(repo, sha, dir)
  }

  private async build(repo: Repo, sha: string, dir: string): Promise<string> {
    mkdirSync(dirname(dir), { recursive: true })
    const tmp = `${dir}.tmp-${process.pid}-${++tmpCounter}`
    mkdirSync(tmp)
    try {
      await archiveInto(repo.full, sha, tmp)
      const snapDeps = join(repo.snap, `node_modules`)
      if (isDir(snapDeps)) {
        rmSync(join(tmp, `node_modules`), { recursive: true, force: true })
        symlinkSync(snapDeps, join(tmp, `node_modules`))
      }
      const timeoutSec = repo.treeSetup.length ? setupTimeoutSec(repo) : 0
      for (const cmd of repo.treeSetup) {
        const r = await runSetupCommand(cmd, tmp, {
          timeoutSec,
          env: { ...process.env, SNAP: repo.snap, TREE: tmp },
        })
        const where = `${repo.name}: tree setup`
        if (r.pnpmHang)
          this.o.log(pnpmHangWarning(`${where} in ${sha}`, cmd, timeoutSec))
        else if (r.code !== 0 || r.timedOut)
          throw new Error(setupFailure(where, cmd, r, timeoutSec, ` in ${sha}`))
      }
      makeReadOnly(tmp)
      try {
        renameSync(tmp, dir)
      } catch (e) {
        // Another builder finished the same tree first.
        if (!isDir(dir)) throw e
        remove(tmp)
      }
      return dir
    } catch (e) {
      remove(tmp)
      throw e
    }
  }
}

/** Removes a build's folder, read-only or not. */
function remove(path: string): void {
  makeWritable(path)
  rmSync(path, { recursive: true })
}
