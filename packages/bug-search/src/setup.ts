/**
 * Setup commands (a snapshot's `setup`, a tree's `treeSetup`) with a time
 * limit. A command runs in its own process group, and a timeout kills the
 * whole group (see proc.ts).
 *
 * pnpm sometimes finishes an install and never exits. So a command that is a
 * lone pnpm install and times out counts as a success when it wrote
 * `node_modules/.modules.yaml` (the file pnpm writes at the end of an
 * install): the marker is new or has another time than before, from the
 * start's second on. The caller logs a warning.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { runCapture } from './proc.ts'

/** Seconds one setup command may run, unless the manifest or the environment says otherwise. */
export const DEFAULT_SETUP_TIMEOUT_SEC = 900

/**
 * The setup time limit for a repo: the manifest's `setupTimeoutSec`, else
 * BUG_SEARCH_SETUP_TIMEOUT_SEC, else 900 seconds.
 */
export function setupTimeoutSec(
  repo: { setupTimeoutSec?: number },
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (repo.setupTimeoutSec !== undefined) return repo.setupTimeoutSec
  const v = env.BUG_SEARCH_SETUP_TIMEOUT_SEC
  if (v === undefined || v === ``) return DEFAULT_SETUP_TIMEOUT_SEC
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0)
    throw new Error(
      `BUG_SEARCH_SETUP_TIMEOUT_SEC must be a positive number, got ${v}`,
    )
  return n
}

/**
 * A command that is one pnpm install (`pnpm install` or `pnpm i`, with its
 * flags) and nothing else: no shell operator outside quotes, so no step runs
 * after the install, and pnpm is the program the shell runs.
 */
export function isPnpmInstall(command: string): boolean {
  const bare = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, `''`)
  const words = bare.trim().split(/\s+/)
  // pnpm's command is its first word after pnpm's own options and their values (`pnpm -C dir install`).
  let i = 1
  while (words[i]?.startsWith(`-`)) i += PNPM_VALUED.has(words[i]!) ? 2 : 1
  return (
    !/[;&|()<>`\n]|\$\(/.test(bare) &&
    words[0] === `pnpm` &&
    (words[i] === `install` || words[i] === `i`)
  )
}

/** pnpm's options before a command that take the next word as their value. */
const PNPM_VALUED = new Set([`-C`, `--dir`, `-F`, `--filter`])

/** A command's result; a pnpm install that timed out after writing its marker is a success, `pnpmHang`. */
export type SetupResult =
  | { pnpmHang: true }
  | {
      pnpmHang?: undefined
      code: number
      /** The last 4000 characters of stdout and stderr. */
      output: string
      timedOut: boolean
    }

export interface SetupRunOptions {
  timeoutSec: number
  env?: NodeJS.ProcessEnv
}

/**
 * Whether a pnpm marker counts as a command's own: the command left it new or
 * with another time than `before`, and that time is at or after the start of
 * the start's own second, since some file systems keep whole seconds.
 */
export function markerWritten(
  before: number | undefined,
  after: number | undefined,
  startMs: number,
): boolean {
  return (
    after !== undefined &&
    after !== before &&
    after >= Math.floor(startMs / 1000) * 1000
  )
}

export async function runSetupCommand(
  command: string,
  cwd: string,
  o: SetupRunOptions,
): Promise<SetupResult> {
  const marker = join(cwd, `node_modules`, `.modules.yaml`)
  const timeOf = () => statSync(marker, { throwIfNoEntry: false })?.mtimeMs
  const before = timeOf()
  const start = Date.now()
  const r = await runCapture(`sh`, [`-c`, command], {
    cwd,
    env: o.env,
    timeoutMs: o.timeoutSec * 1000,
  })
  if (
    r.timedOut &&
    isPnpmInstall(command) &&
    markerWritten(before, timeOf(), start)
  )
    return { pnpmHang: true }
  return {
    code: r.code,
    output: (r.stdout + r.stderr).slice(-4000),
    timedOut: r.timedOut,
  }
}

/** The warning for a pnpm install that finished but did not exit. */
export function pnpmHangWarning(
  where: string,
  command: string,
  timeoutSec: number,
): string {
  return `${where}: warning: pnpm did not exit within ${timeoutSec}s but node_modules/.modules.yaml was written after it started; counting the install as done (process group killed): ${command}`
}

/** The error text for a failed or timed-out setup command (`at`: e.g. ` in <sha>`). */
export function setupFailure(
  where: string,
  command: string,
  r: { code: number; output: string; timedOut: boolean },
  timeoutSec: number,
  at = ``,
): string {
  if (r.timedOut)
    return `${where} timed out${at} after ${timeoutSec}s (process group killed; raise the manifest's setupTimeoutSec or BUG_SEARCH_SETUP_TIMEOUT_SEC): ${command}\n${r.output}`
  return `${where} failed${at} (exit ${r.code}, limit ${timeoutSec}s): ${command}\n${r.output}`
}
