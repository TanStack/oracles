// The static analysis (analysis.mjs) in a worker thread of its own, one per
// session (check.mjs, openSession). The analysis is synchronous: on a large
// package its type checking holds the thread it runs on for as long as it
// takes (110 s on TanStack DB's `db` package before each function's
// references were resolved once, 3.3 s since; issue #173). On the session's
// thread that stopped the daemon's beat, so the CLI that waited on it gave
// up and checked cold (v21.2 R39) although the daemon was working. On its
// own thread, the session's thread stays free, and the check beats while
// the analysis runs, as it does while a copy runs. The worker keeps the
// analysis's memory (its compiler host and last ownership) between the
// session's checks, as the session's thread did.
//
// The result crosses the thread as plain data: the instrumented sources,
// the mutants and the declarations as they are, and the ownership as its
// snapshot for the sources the check asks about (owners.mjs,
// ownershipView). A refusal crosses as its cause and its fix.
import { createRequire } from 'node:module'
import { getHeapStatistics } from 'node:v8'
import { parentPort, Worker, workerData } from 'node:worker_threads'
import { analyze } from './analysis.mjs'
import { Refusal } from './ending.mjs'
import { ownershipView } from './owners.mjs'

const role = `oracle-gaps-analysis`

if (workerData?.role === role) {
  const ts = createRequire(import.meta.url)(`typescript-for-tanstack-oracles`)
  parentPort.on(`message`, ({ id, pkg, sources, testFiles, asked }) => {
    try {
      const { instrumented, mutants, declarations, owned } = analyze(
        ts,
        pkg,
        sources,
        testFiles,
      )
      parentPort.postMessage({
        id,
        result: {
          instrumented,
          mutants,
          declarations,
          owned: owned.snapshot(
            [...new Set([...sources, ...asked])],
            [...declarations.keys()],
          ),
        },
      })
    } catch (error) {
      parentPort.postMessage({
        id,
        error: {
          refusal: error instanceof Refusal,
          message: String(error?.message ?? error),
          fix: error?.fix,
          stack: error?.stack,
        },
      })
    }
  })
}

/**
 * The session's analysis thread. `analyze` resolves with what analysis.mjs
 * returns, the ownership answering for `sources` and `asked` (the sources
 * of the check's authored mutants), and calls `beat` each `beatMs` while
 * the analysis runs. The worker holds the process open only while an
 * analysis runs; one that dies (out of memory) fails that check, and the
 * next check starts another. `close` ends it.
 */
export function analysisThread() {
  let worker
  let next = 0
  const pending = new Map()
  const failAll = (error) => {
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
    worker = undefined
  }
  const start = () => {
    // The worker may grow its heap as far as this process's: a large
    // package's program is most of the analysis's memory.
    const heapMb = Math.ceil(getHeapStatistics().heap_size_limit / 2 ** 20)
    const started = new Worker(new URL(import.meta.url), {
      workerData: { role },
      resourceLimits: { maxOldGenerationSizeMb: heapMb },
    })
    started.unref()
    started.on(`message`, ({ id, result, error }) => {
      const waiter = pending.get(id)
      if (!waiter) return
      pending.delete(id)
      if (pending.size === 0) started.unref()
      if (error === undefined) return waiter.resolve(result)
      const failure = error.refusal
        ? new Refusal(error.message, error.fix)
        : new Error(error.message)
      if (error.stack) failure.stack = error.stack
      waiter.reject(failure)
    })
    started.on(`error`, (error) => {
      if (worker === started) failAll(error)
    })
    started.on(`exit`, (code) => {
      if (worker === started)
        failAll(new Error(`the analysis thread exited with code ${code}`))
    })
    return started
  }
  return {
    async analyze({ pkg, sources, testFiles, asked = [] }, beat, beatMs) {
      worker ??= start()
      const id = (next += 1)
      worker.ref()
      const timer = setInterval(beat, beatMs)
      try {
        const result = await new Promise((resolve, reject) => {
          pending.set(id, { resolve, reject })
          worker.postMessage({ id, pkg, sources, testFiles, asked })
        })
        return { ...result, owned: ownershipView(result.owned) }
      } finally {
        clearInterval(timer)
      }
    },
    async close() {
      const closing = worker
      worker = undefined
      await closing?.terminate()
    },
  }
}
