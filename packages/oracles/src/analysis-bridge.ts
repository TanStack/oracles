/**
 * The bridge to the Python analysis package (`packages/oracles/analysis`):
 * one long-lived `python -m perf_analysis serve` process answering one JSON
 * request per line, so a caller does not pay numpy's start-up per call.
 * Decision A (Kyle Mathews, 2026-12-17): statistics come from established
 * Python libraries until the API is settled.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { ChildProcessWithoutNullStreams } from 'node:child_process'

/** A failure inside the analysis that is not a rejected input. */
export class AnalysisError extends Error {
  readonly pythonName: string
  constructor(pythonName: string, message: string) {
    super(`${pythonName}: ${message}`)
    this.name = `AnalysisError`
    this.pythonName = pythonName
  }
}

interface Reply {
  readonly id: number
  readonly value?: unknown
  readonly error?: { readonly name: string; readonly message: string }
}

export interface AnalysisBridge {
  /** Calls a perf_analysis function; a rejected input (ValueError) is a RangeError. */
  readonly call: (
    fn: string,
    ...args: ReadonlyArray<unknown>
  ) => Promise<unknown>
  readonly close: () => void
}

/** Starts the analysis process of the uv project at `projectDir` (`packages/oracles/analysis`). */
export function startAnalysis(projectDir: string): AnalysisBridge {
  const child: ChildProcessWithoutNullStreams = spawn(
    `uv`,
    [
      `run`,
      `--quiet`,
      `--project`,
      projectDir,
      `python`,
      `-m`,
      `perf_analysis`,
      `serve`,
    ],
    { stdio: [`pipe`, `pipe`, `pipe`] },
  )
  const pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()
  let stderr = ``
  child.stderr.on(`data`, (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4000)
  })
  const failAll = (error: Error): void => {
    for (const waiter of pending.values()) waiter.reject(error)
    pending.clear()
  }
  child.on(`error`, failAll)
  child.on(`exit`, (code) => {
    failAll(
      new AnalysisError(`exit`, `analysis process exited (${code}): ${stderr}`),
    )
  })
  createInterface({ input: child.stdout }).on(`line`, (line) => {
    const reply = JSON.parse(line) as Reply
    const waiter = pending.get(reply.id)
    if (!waiter) return
    pending.delete(reply.id)
    if (reply.error === undefined) waiter.resolve(reply.value)
    else if (reply.error.name === `ValueError`) {
      waiter.reject(new RangeError(reply.error.message))
    } else
      waiter.reject(new AnalysisError(reply.error.name, reply.error.message))
  })
  let nextId = 0
  return {
    call: (fn, ...args) =>
      new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { resolve, reject })
        child.stdin.write(`${JSON.stringify({ id, fn, args })}\n`)
      }),
    close: () => {
      child.stdin.end()
    },
  }
}
