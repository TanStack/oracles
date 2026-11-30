/**
 * `bug-search snapshot <name>`: clones a manifest repo's URL into the cache
 * (`repos/<name>/full`), archives the cutoff commit into `repos/<name>/snap`,
 * and runs the manifest's setup commands inside the snapshot. A marker beside
 * the snapshot (`snap.done.json`) records a finished setup, so a snapshot
 * whose setup failed is never mistaken for a good one. A manifest with live
 * fixes also gets its `live` branch built in the clone, on every run.
 *
 * Each setup command has a time limit (setup.ts: the manifest's
 * `setupTimeoutSec`, BUG_SEARCH_SETUP_TIMEOUT_SEC, or 900 seconds); a
 * timeout kills the command's process group and fails the snapshot, except
 * for a pnpm install that wrote its marker and did not exit.
 */
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { archiveInto, git } from './git.ts'
import { buildLive } from './live.ts'
import { runCapture } from './proc.ts'
import {
  pnpmHangWarning,
  runSetupCommand,
  setupFailure,
  setupTimeoutSec,
} from './setup.ts'
import { isDir, manifestPaths } from './repos.ts'
import {
  digestSnapshot,
  makeReadOnly,
  makeWritable,
  readSnapDone,
} from './seal.ts'
import type { SnapDone } from './seal.ts'
import type { Repo } from './repos.ts'

export interface SnapshotOptions {
  cache: string
  force?: boolean
  /** Warnings: a pnpm install that wrote its marker and did not exit. */
  log: (line: string) => void
}

/** The setup inputs a snapshot was made from (the marker must match them). */
function setupKey(d: Pick<SnapDone, `url` | `cutoff` | `setup`>): string {
  return JSON.stringify({ url: d.url, cutoff: d.cutoff, setup: d.setup })
}

let tmpCounter = 0

export type SnapshotStatus = `created` | `up-to-date`

export async function snapshotRepo(
  repo: Repo,
  o: SnapshotOptions,
): Promise<SnapshotStatus> {
  const p = manifestPaths(o.cache, repo.name)
  // A sealed snapshot is read-only; its files can only be removed after that is undone.
  const remove = (path: string) => {
    makeWritable(path)
    rmSync(path, { recursive: true, force: true })
  }
  const want = {
    url: repo.url,
    cutoff: repo.cutoff,
    setup: repo.setup,
  }

  // A clone made from another URL is not this repo's clone: a URL change makes a new one.
  if ((await originOf(p.full)) !== repo.url) {
    remove(p.full)
    const tmp = `${p.full}.tmp-${process.pid}-${++tmpCounter}`
    const r = await runCapture(`git`, [
      `clone`,
      `--no-checkout`,
      `--quiet`,
      repo.url,
      tmp,
    ])
    // git removes a clone it could not finish.
    if (r.code !== 0)
      throw new Error(`${repo.name}: git clone failed: ${r.stderr.trim()}`)
    renameSync(tmp, p.full)
  }
  const has = async (sha: string) =>
    (await git(p.full, [`cat-file`, `-e`, `${sha}^{commit}`])).code === 0
  // A commit the clone lacks is fetched by its sha, whether a branch holds it or not.
  const need = async (sha: string, what: string) => {
    if (await has(sha)) return
    await git(p.full, [`fetch`, `--quiet`, `origin`, sha])
    if (!(await has(sha)))
      throw new Error(`${repo.name}: ${what} ${sha} is not in ${repo.url}`)
  }
  await need(repo.cutoff, `cutoff`)
  if (repo.live) {
    await need(repo.live.base, `live base`)
    await buildLive(p.full, repo.live)
  }

  if (existsSync(p.snap)) {
    const done = readSnapDone(repo)
    const same = done !== null && setupKey(done) === setupKey(want)
    if (same && !o.force) {
      makeReadOnly(p.snap)
      return `up-to-date`
    }
    if (!o.force)
      throw new Error(
        `${repo.name}: ${p.snap} exists but ${done ? `was made from another url, cutoff or setup` : `its setup never finished`}; rerun with --force to rebuild it`,
      )
    remove(p.snap)
  }
  remove(p.done)

  const tmp = `${p.snap}.tmp-${process.pid}-${++tmpCounter}`
  mkdirSync(tmp)
  try {
    await archiveInto(p.full, repo.cutoff, tmp)
  } catch (e) {
    remove(tmp)
    throw e
  }
  // Setup runs at the final path: installers write absolute paths.
  renameSync(tmp, p.snap)
  const timeoutSec = setupTimeoutSec(repo)
  for (const cmd of repo.setup) {
    const r = await runSetupCommand(cmd, p.snap, { timeoutSec })
    if (r.pnpmHang)
      o.log(pnpmHangWarning(`${repo.name}: setup`, cmd, timeoutSec))
    else if (r.code !== 0 || r.timedOut)
      throw new Error(
        setupFailure(`${repo.name}: setup command`, cmd, r, timeoutSec),
      )
  }
  if (!isDir(p.snap))
    throw new Error(`${repo.name}: ${p.snap} vanished during setup`)
  // Hash after setup (installers write package.json and friends), then seal:
  // the marker lists every file's digest, and the snapshot becomes read-only.
  const digest = digestSnapshot(p.snap)
  const sealed: SnapDone = {
    ...want,
    ...digest,
    seal: randomBytes(16).toString(`hex`),
  }
  writeFileSync(p.done, JSON.stringify(sealed, null, 1))
  makeReadOnly(p.snap)
  return `created`
}

/** The URL a clone fetches from: empty when the path is not a clone with an origin. */
async function originOf(full: string): Promise<string> {
  return (
    await runCapture(`git`, [
      `-C`,
      full,
      `config`,
      `--get`,
      `remote.origin.url`,
    ])
  ).stdout.trim()
}
