/** The git operations the scorer and the snapshot command need. */
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { LIVE_REF } from './live.ts'
import { runCapture } from './proc.ts'
import type { RunResult } from './proc.ts'

export async function git(repoDir: string, args: ReadonlyArray<string>) {
  return runCapture(`git`, [`-C`, repoDir, ...args])
}

/**
 * `git rev-list --topo-order --reverse HEAD [live]`: every commit, oldest
 * first, with the live fix commits when the clone has a `live` branch.
 */
/** Runs a command and throws `<what> failed: <its stderr>` when it exits non-zero. */
async function must(what: string, run: Promise<RunResult>): Promise<string> {
  const r = await run
  if (r.code !== 0) throw new Error(`${what} failed: ${r.stderr.trim()}`)
  return r.stdout
}

/**
 * `git rev-list --topo-order --reverse HEAD [live]`: every commit, oldest
 * first, with the live fix commits when the clone has a `live` branch.
 */
export async function revList(full: string): Promise<Array<string>> {
  const live = await revParse(full, LIVE_REF)
  const out = await must(
    `git rev-list in ${full}`,
    git(full, [
      `rev-list`,
      `--topo-order`,
      `--reverse`,
      `HEAD`,
      ...(live ? [LIVE_REF] : []),
    ]),
  )
  return out.split(/\s+/).filter(Boolean)
}

/** The full sha a revision names, or `` when it names no commit. */
export async function revParse(full: string, rev: string): Promise<string> {
  return (
    await git(full, [`rev-parse`, `--verify`, `--quiet`, `${rev}^{commit}`])
  ).stdout.trim()
}

/**
 * Extracts the tree of `sha` into `dir`: `git archive` to a tar file inside
 * it, `tar -x`, then the tar file is removed. On a failure the caller removes
 * `dir`.
 */
export async function archiveInto(
  full: string,
  sha: string,
  dir: string,
): Promise<void> {
  const tarFile = join(dir, `.bug-search-archive.tar`)
  await must(
    `git archive ${sha}`,
    git(full, [`archive`, `--format=tar`, `-o`, tarFile, sha]),
  )
  await must(
    `tar for ${sha}`,
    runCapture(`tar`, [`-x`, `-f`, tarFile, `-C`, dir]),
  )
  rmSync(tarFile)
}
