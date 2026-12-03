/**
 * `bug-search snapshot <name>`: clones a manifest repo's URL into the cache
 * (`repos/<name>/full`), archives the cutoff commit into `repos/<name>/snap`,
 * and runs the manifest's setup commands inside the snapshot. A marker beside
 * the snapshot (`snap.done.json`) records a finished setup, so a snapshot
 * whose setup failed is never mistaken for a good one. A manifest with live
 * fixes also gets its live chain built in the clone (`refs/bug-search/live`),
 * on every run; a manifest without them has that ref removed.
 *
 * Each setup command has a time limit (setup.ts: the manifest's
 * `setupTimeoutSec`, BUG_SEARCH_SETUP_TIMEOUT_SEC, or 900 seconds); a
 * timeout kills the command's process group and fails the snapshot, except
 * for a pnpm install that wrote its marker and did not exit.
 *
 * One run of a repo works at a time: a run holds `<cache>/locks/<name>.snapshot.lock`
 * (its pid) from its start to its end, and another run waits for it, saying
 * so; a lock whose holder is gone is taken over. A run that refuses changes
 * nothing, so the refusal comes before the clone or its live fixes change.
 */
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { archiveInto, git } from './git.ts'
import { buildLive, clearLive } from './live.ts'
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

/** Whether a pid names a live process (one this user may signal or not). */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === `EPERM`
  }
}

/** What this process writes in a lock it takes: one with this pid and other text is a dead run's (a pid comes back). */
const MARK = `${process.pid} ${randomBytes(8).toString(`hex`)}`

/**
 * Takes the repo's snapshot lock: creates the lock file with this process's
 * pid, waiting (and saying so, once) while another live run holds it, and
 * taking over a lock whose holder is gone. Returns its release.
 */
async function lockRepo(
  cache: string,
  name: string,
  log: (line: string) => void,
): Promise<() => void> {
  const lock = join(cache, `locks`, `${name}.snapshot.lock`)
  mkdirSync(dirname(lock), { recursive: true })
  let told = false
  for (;;) {
    try {
      writeFileSync(lock, MARK, { flag: `wx` })
      return () => rmSync(lock)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== `EEXIST`)
        throw new Error(
          `${name}: cannot take the snapshot lock ${lock}: ${(e as Error).message}`,
        )
    }
    // A lock whose holder is gone (a run that died, or one of this pid without this process's mark) is taken over.
    // One still being written reads as pid 0, which names this process's own group, so it counts as held. Every pass
    // waits once, so the next try comes on a timer.
    // A lock given back between the create and this read reads as empty, as one still being written does.
    const text = readOr(lock)
    const holder = Number(text.split(` `)[0])
    const gone = holder === process.pid ? text !== MARK : !alive(holder)
    if (gone) rmSync(lock, { force: true })
    else if (!told) {
      log(`${name}: waiting for another snapshot run (pid ${holder}) to end`)
      told = true
    }
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** A file's text, or `` when it cannot be read (it is gone). */
function readOr(path: string): string {
  try {
    return readFileSync(path, `utf8`)
  } catch {
    return ``
  }
}

export async function snapshotRepo(
  repo: Repo,
  o: SnapshotOptions,
): Promise<SnapshotStatus> {
  const release = await lockRepo(o.cache, repo.name, o.log)
  try {
    return await snapshotLocked(repo, o)
  } finally {
    release()
  }
}

async function snapshotLocked(
  repo: Repo,
  o: SnapshotOptions,
): Promise<SnapshotStatus> {
  const p = manifestPaths(o.cache, repo.name)
  // A sealed snapshot is read-only; its files can only be removed once its directories are writable again.
  const remove = (path: string) => {
    makeWritable(path)
    rmSync(path, { recursive: true, force: true })
  }
  const want = {
    url: repo.url,
    cutoff: repo.cutoff,
    setup: repo.setup,
  }
  // A snapshot of other inputs, or one never finished, is refused before anything changes, the clone included.
  const done = readSnapDone(repo)
  const same = done !== null && setupKey(done) === setupKey(want)
  if (existsSync(p.snap) && !same && !o.force)
    throw new Error(
      `${repo.name}: ${p.snap} exists but ${done ? `was made from another url, cutoff or setup` : `its setup never finished`}; rerun with --force to rebuild it`,
    )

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
  } else await clearLive(p.full)

  if (existsSync(p.snap)) {
    if (same && !o.force) {
      makeReadOnly(p.snap, { keepNodeModules: true })
      return `up-to-date`
    }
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
  // Hash after setup (installers write package.json and friends), then seal: the snapshot becomes read-only, and only
  // then is the marker, which lists every file's digest, published (written aside and renamed into place).
  let digest: ReturnType<typeof digestSnapshot>
  try {
    digest = digestSnapshot(p.snap)
    makeReadOnly(p.snap, { keepNodeModules: true })
  } catch (e) {
    throw new Error(
      `${repo.name}: the seal of ${p.snap} failed: ${(e as Error).message}`,
    )
  }
  const sealed: SnapDone = {
    ...want,
    ...digest,
    seal: randomBytes(16).toString(`hex`),
  }
  const marker = `${p.done}.tmp-${process.pid}-${++tmpCounter}`
  writeFileSync(marker, JSON.stringify(sealed, null, 1))
  renameSync(marker, p.done)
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
