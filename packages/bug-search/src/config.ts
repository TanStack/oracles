/**
 * Paths and knobs. Every path is taken literally: `~` is not expanded, and
 * no location is refused. The cache and the keys each come from a flag, then
 * an environment variable, then a default under the home directory.
 */
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The bench this package ships: `<package>/bench`. */
export function defaultBench(): string {
  return join(dirname(fileURLToPath(import.meta.url)), `..`, `bench`)
}

/** Entries per judge call. */
export const JUDGE_BATCH = 12
/** Seconds one judge call may run. */
export const JUDGE_TIMEOUT_SEC = 600
/** Judge calls per batch: the first try and one retry. */
export const JUDGE_ATTEMPTS = 2
/** Seconds one repro may run. */
export const REPRO_TIMEOUT_SEC = 20

export interface Knobs {
  /** A cap on repro processes across all repos (BUG_SEARCH_REPRO_PROCS); the largest safe integer when unset. */
  reproProcs: number
  /** Judge batches in parallel (AR_JUDGE_PARALLEL, 6). */
  judgeParallel: number
}

/**
 * A positive integer written in digits that a number holds exactly (a safe integer), from an environment variable,
 * or the fallback when it is unset or empty.
 */
function positiveInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const v = env[name]
  if (v === undefined || v === ``) return fallback
  const n = Number(v)
  if (!/^[0-9]+$/.test(v) || n < 1 || !Number.isSafeInteger(n))
    throw new Error(
      `${name} must be a positive integer written in digits, at most ${Number.MAX_SAFE_INTEGER}, got "${v}"`,
    )
  return n
}

export function knobsFromEnv(env: NodeJS.ProcessEnv = process.env): Knobs {
  return {
    reproProcs: positiveInt(
      env,
      `BUG_SEARCH_REPRO_PROCS`,
      Number.MAX_SAFE_INTEGER,
    ),
    judgeParallel: positiveInt(env, `AR_JUDGE_PARALLEL`, 6),
  }
}

/** `--cache`, else BUG_SEARCH_CACHE, else $XDG_CACHE_HOME/bug-search, else ~/.cache/bug-search. */
export function cacheDir(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const home = env.HOME || homedir()
  const fallback = env.XDG_CACHE_HOME
    ? join(env.XDG_CACHE_HOME, `bug-search`)
    : join(home, `.cache`, `bug-search`)
  return resolve(explicit || env.BUG_SEARCH_CACHE || fallback)
}

/** `--keys`, else BUG_SEARCH_KEYS, else ~/.local/share/bug-search/keys. */
export function keysDir(
  explicit: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const home = env.HOME || homedir()
  return resolve(
    explicit ||
      env.BUG_SEARCH_KEYS ||
      join(home, `.local`, `share`, `bug-search`, `keys`),
  )
}
