/**
 * A completed worker is not a reusable receiving host. This oracle owns the
 * client's cache selection after native termination, checked on the next real
 * Vitest registration and on closing a cache whose worker has already ended.
 *
 * ```ts
 * runPersistentProcess(first) // → first receiving test passes
 * runPersistentProcess(next) // → next test passes after the old worker terminates
 * stopPersistentRunner() // → completes when the cached worker already ended
 * ```
 * For every completed-host continuation, the next receiving request succeeds
 * in a replacement, and closing an already completed host requires no reply
 * from that host. Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22:
 * preserve real receiving results and source isolation; 2026-12-23: retire
 * failed workers and allow later requests to recover within the bounded policy.
 *
 * A constructor observer records genuine native Workers without changing any
 * ownership metadata. The driver awaits real termination before continuing.
 * A missing cache check can still be cleaned up by the controlled request
 * guard. Native worker construction and execution keep their real clocks.
 * The model predicts the authored names and passing states. A lost replacement
 * calibrates the check. Limits: Node, installed Vitest, explicit termination
 * after a successful request, and run/close continuations in one owning scope.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { captureRequestClock } from './oracle-property-self-oracle-deadline-clock.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'
import type { Worker } from 'node:worker_threads'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const threads = process.getBuiltinModule(`node:worker_threads`) as {
  Worker: typeof Worker
}
oracleProperty({
  id: `self-oracle.host-idle`,
  law: {
    statement: `For every receiving host whose native worker has completed, a later receiving run uses a live replacement and closing the completed cache needs no reply from the dead worker.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: preserve receiving results and source isolation; 2026-12-23: retire failed workers and allow later requests to recover. Node's Worker contract drops messages after termination.`,
    limits: `Node, installed Vitest, one successful warm request followed by genuine native termination and a run or close continuation in the same owning scope.`,
  },
  histories: {
    enumerated: [`run`, `close`],
    states: [`run`, `close`],
  },
  reached: (continuation) => [continuation],
  model: (continuation) => [
    {
      checkpoint: `warm`,
      value: { status: 0, names: [`before native termination`] },
    },
    ...(continuation === `run`
      ? [
          {
            checkpoint: `recovery`,
            value: { status: 0, names: [`after native termination`] },
          },
        ]
      : [{ checkpoint: `closed`, value: true }]),
  ],
  driver: async (continuation, observe) => {
    const NativeWorker = threads.Worker
    const workers: Array<Worker> = []
    const clock = captureRequestClock()
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-idle-`))
    const file = join(directory, `receiving.test.ts`)
    const output = join(directory, `report.json`)
    // Every recorded receipt is the actual Worker returned by Node. Timers
    // inside its constructor (including harness timers) remain native.
    threads.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        const resume = clock.native()
        try {
          super(...args)
        } finally {
          resume()
        }
        workers.push(this)
      }
    }
    syncBuiltinESMExports()
    const run = () =>
      runPersistentProcess({
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: output },
        report: output,
        oneProcess: false,
        context: null,
      })
    const project = (status: number | null) => {
      const result = JSON.parse(readFileSync(output, `utf8`)) as {
        files: Array<{ tests: Array<{ name: string }> }>
      }
      return {
        status,
        names: result.files.flatMap((entry) =>
          entry.tests.map((test) => test.name),
        ),
      }
    }
    try {
      writeFileSync(
        file,
        `import{test}from'vitest';test('before native termination',()=>{})`,
      )
      observe(`warm`, project((await run()).status))
      const target = workers.find((worker) => worker.threadId !== -1)
      if (!target) {
        observe(`missing native receipt`, false)
        return
      }
      await target.terminate()
      writeFileSync(
        file,
        `import{test}from'vitest';test('after native termination',()=>{})`,
      )
      const next = clock
        .capture(() =>
          continuation === `run` ? run() : stopPersistentRunner(),
        )
        .then(
          (result) => ({ result }),
          (error: unknown) => ({ error: String(error) }),
        )
      // This only drives cleanup when no real worker remains able to reply.
      // A live prewarmed replacement remains free to answer normally.
      if (workers.every((worker) => worker.threadId === -1))
        await clock.advance(240_000)
      const result = await next
      if (`error` in result)
        observe(`failure`, result.error.replaceAll(directory, `<case>`))
      else if (continuation === `run` && result.result)
        observe(`recovery`, project(result.result.status))
      else observe(`closed`, true)
    } catch (error) {
      observe(`driver failure`, String(error).replaceAll(directory, `<case>`))
    } finally {
      try {
        for (const worker of workers) await worker.terminate()
        const closing = clock
          .capture(() => stopPersistentRunner())
          .then(
            () => undefined,
            (error: unknown) => {
              observe(
                `cleanup failure`,
                String(error).replaceAll(directory, `<case>`),
              )
            },
          )
        await clock.advance(240_000)
        await closing
      } catch (error) {
        observe(
          `cleanup failure`,
          String(error).replaceAll(directory, `<case>`),
        )
      } finally {
        threads.Worker = NativeWorker
        syncBuiltinESMExports()
        clock.restore()
        rmSync(directory, { recursive: true, force: true })
      }
    }
  },
  check: (_history, trace, expected) =>
    JSON.stringify(trace) === JSON.stringify(expected)
      ? pass
      : violation(
          `continuation`,
          `a completed worker remained the receiving host`,
          `idle host recovery`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a missing replacement result`,
      history: { enumerated: 0 },
      law: `idle host recovery`,
      corrupt: (trace) => trace.slice(0, 1),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime-client.ts`],
  timeout: 30_000,
})
