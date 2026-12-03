/** The git operations the scorer and the snapshot command need. */
import { rmSync } from 'node:fs'
import { LIVE_REF } from './live.ts'
import { runCapture } from './proc.ts'
import type { RunResult } from './proc.ts'

export async function git(repoDir: string, args: ReadonlyArray<string>) {
  return runCapture(`git`, [`-C`, repoDir, ...args])
}

/** Runs a command and throws `<what> failed: <its stderr>` when it exits non-zero. */
async function must(what: string, run: Promise<RunResult>): Promise<string> {
  const r = await run
  if (r.code !== 0) throw new Error(`${what} failed: ${r.stderr.trim()}`)
  return r.stdout
}

/**
 * `git rev-list --topo-order --reverse HEAD [--remotes=origin] [live]`: every
 * commit, oldest first, with origin's branches when `remotes` is set, and the
 * live fix commits when the clone has the live ref (`refs/bug-search/live`).
 */
export async function revList(
  full: string,
  o: { remotes?: boolean } = {},
): Promise<Array<string>> {
  const live = await revParse(full, LIVE_REF)
  const out = await must(
    `git rev-list in ${full}`,
    git(full, [
      `rev-list`,
      `--topo-order`,
      `--reverse`,
      `HEAD`,
      ...(o.remotes ? [`--remotes=origin`] : []),
      ...(live ? [LIVE_REF] : []),
    ]),
  )
  return out.split(/\s+/).filter(Boolean)
}

/** `git fetch origin`: the clone's origin branches as upstream has them now. */
export async function fetchOrigin(full: string): Promise<void> {
  await must(`git fetch in ${full}`, git(full, [`fetch`, `--quiet`, `origin`]))
}

/** The full sha a revision names, or `` when it names no commit. */
export async function revParse(full: string, rev: string): Promise<string> {
  return (
    await git(full, [`rev-parse`, `--verify`, `--quiet`, `${rev}^{commit}`])
  ).stdout.trim()
}

/**
 * Extracts the tree of `sha` into `dir`: `git archive` to a tar file beside
 * it (not in it, so no path the commit tracks is the archive's), `tar -x`,
 * then the tar file is removed, also on a failure. On a failure the caller
 * removes `dir`.
 */
export async function archiveInto(
  full: string,
  sha: string,
  dir: string,
): Promise<void> {
  const tarFile = `${dir}.archive.tar`
  try {
    await must(
      `git archive ${sha}`,
      git(full, [`archive`, `--format=tar`, `-o`, tarFile, sha]),
    )
    await must(
      `tar for ${sha}`,
      runCapture(`tar`, [`-x`, `-f`, tarFile, `-C`, dir]),
    )
  } finally {
    // git archive -o makes its file even when the commit is broken, but not when git cannot start (its clone is gone).
    rmSync(tarFile, { force: true })
  }
}
