/**
 * Child processes and bounded parallel maps.
 *
 * A child runs in its own process group, so a timeout stops the child and
 * anything it started, by the group of the PID this module recorded. Nothing
 * is ever stopped by name.
 */
import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { decodeLossy, universalNewlines } from './text.ts'

export interface RunResult {
  /** The exit code, or minus the signal number, as Python's `returncode`. */
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface CaptureOptions {
  cwd?: string
  timeoutMs?: number
  env?: NodeJS.ProcessEnv
  /** Bytes written to standard input; otherwise standard input is empty. */
  input?: string
  /** Standard input from /dev/null instead of a pipe. */
  stdinNull?: boolean
}

const live = new Set<number>()

/** Kills the process group `pid` leads. A pid that is NaN (no child) is a caught no-op. */
function killGroup(pid: number): void {
  try {
    process.kill(-pid, `SIGKILL`)
  } catch {
    // Already gone.
  }
}

/** Decoded as Python's text mode decodes it: lossy UTF-8, universal newlines. */
function textOf(chunks: ReadonlyArray<Buffer>): string {
  return universalNewlines(decodeLossy(Buffer.concat(chunks)))
}

let guarded = false

/**
 * Installed once, with the first child: when the runner itself exits or is
 * interrupted, the handlers stop every process group it still runs.
 */
function guardExit(): void {
  if (guarded) return
  guarded = true
  const stopAll = () => {
    for (const pid of live) killGroup(pid)
  }
  process.on(`exit`, stopAll)
  for (const signal of [`SIGINT`, `SIGTERM`] as const)
    process.on(signal, () => {
      stopAll()
      process.exit(signal === `SIGINT` ? 130 : 143)
    })
}

/**
 * Runs a command and captures its output, decoded as Python's
 * `subprocess.run(..., text=True, errors='replace')` decodes it. With a
 * timeout, the whole run (exit and the closing of both pipes, as Python's
 * `communicate` waits for both) must end in time, or the process group is
 * killed and `timedOut` is set.
 */
export function runCapture(
  command: string,
  args: ReadonlyArray<string>,
  options: CaptureOptions = {},
): Promise<RunResult> {
  guardExit()
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: [options.stdinNull ? `ignore` : `pipe`, `pipe`, `pipe`],
    })
    const out: Array<Buffer> = []
    const err: Array<Buffer> = []
    let timer: NodeJS.Timeout | undefined
    // A command that cannot start has no pid, and killGroup of NaN is a no-op.
    const pid = child.pid as number
    live.add(pid)
    const done = (result: RunResult) => {
      clearTimeout(timer)
      live.delete(pid)
      resolve(result)
    }
    child.stdout!.on(`data`, (b: Buffer) => out.push(b))
    child.stderr!.on(`data`, (b: Buffer) => err.push(b))
    child.stdin?.on(`error`, () => {})
    child.on(`error`, (e) => {
      done({ code: 127, stdout: ``, stderr: String(e), timedOut: false })
    })
    child.on(`close`, (code, signal) => {
      done({
        code: code ?? -constants.signals[signal!],
        stdout: textOf(out),
        stderr: textOf(err),
        timedOut: false,
      })
    })
    if (options.timeoutMs !== undefined)
      timer = setTimeout(() => {
        killGroup(pid)
        done({
          code: -9,
          stdout: textOf(out),
          stderr: textOf(err),
          timedOut: true,
        })
      }, options.timeoutMs)
    child.stdin?.end(options.input ?? ``)
  })
}

/** `ThreadPoolExecutor(limit).map(fn, items)`: results in input order. */
export async function mapPool<T, TResult>(
  items: ReadonlyArray<T>,
  limit: number,
  fn: (item: T, index: number) => Promise<TResult>,
): Promise<Array<TResult>> {
  const results = new Array<TResult>(items.length)
  let next = 0
  const lanes = Math.max(1, Math.min(limit, items.length))
  await Promise.all(
    Array.from({ length: lanes }, async () => {
      while (next < items.length) {
        const i = next++
        results[i] = await fn(items[i]!, i)
      }
    }),
  )
  return results
}
