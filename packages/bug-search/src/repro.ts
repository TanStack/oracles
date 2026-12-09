/**
 * Running one saved repro against one tree, and what its exit means.
 *
 * - 1: the repro reports the bug.
 * - 0: the repro passes (no bug).
 * - 2: the repro crashed: exit 1 with nothing on stdout and an `Error` on
 *   stderr (an import or API that does not exist in that tree).
 * - `T`: it ran past the timeout.
 * - Any other code is kept as is; a signal is minus its number, as Python's
 *   `returncode` reports it.
 */
import { mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { REPRO_TIMEOUT_SEC } from './config.ts'
import { runCapture } from './proc.ts'
import { pyStrip } from './text.ts'
import type { RunResult } from './proc.ts'
import type { Repo } from './repos.ts'

export type ExitStatus = number | `T`

export function classifyExit(r: RunResult): ExitStatus {
  if (r.timedOut) return `T`
  if (r.code === 1 && pyStrip(r.stdout) === `` && r.stderr.includes(`Error`))
    return 2
  return r.code
}

/** The node command line the scorer (and a worker, before logging) runs. */
export function reproCommand(
  repo: Repo,
  repro: string,
  root: string,
): Array<string> {
  const nm = join(repo.snap, `node_modules`)
  return [
    ...(repo.tsx ? [`--import`, `${nm}/tsx/dist/esm/index.mjs`] : []),
    `--expose-gc`,
    basename(repro),
    root,
  ]
}

/**
 * Environment for a repro: the runner's own, without a NODE_OPTIONS a tool
 * injected, and with TMPDIR set to `tmpDir`, a folder under the cache. tsx keeps its compile
 * cache in TMPDIR; a crowded shared TMPDIR (100k entries and a 1 GB tsx cache
 * on one machine) made each tsx start take 10 s, which pushed slow repros
 * past the 20 s timeout.
 */
export function reproEnv(
  env: NodeJS.ProcessEnv,
  tmpDir: string,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env, TMPDIR: tmpDir }
  delete out.NODE_OPTIONS
  for (const k of Object.keys(out)) if (k.startsWith(`VITEST`)) delete out[k]
  return out
}

export type ReproRunner = (
  repo: Repo,
  repro: string,
  root: string,
) => Promise<ExitStatus>

/** A runner whose repros get TMPDIR `tmpDir`, a folder under the cache. */
export function nodeReproRunner(
  timeoutSec = REPRO_TIMEOUT_SEC,
  nodeBin = `node`,
  tmpDir: string,
): ReproRunner {
  mkdirSync(tmpDir, { recursive: true })
  const env = reproEnv(process.env, tmpDir)
  return async (repo, repro, root) =>
    classifyExit(
      await runCapture(nodeBin, reproCommand(repo, repro, root), {
        cwd: dirname(repro),
        timeoutMs: timeoutSec * 1000,
        env,
      }),
    )
}
