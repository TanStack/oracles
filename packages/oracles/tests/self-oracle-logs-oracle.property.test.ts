/**
 * Every console message from a self-oracle child remains available in the
 * gap run's test-output.log, including messages outside tests. This oracle
 * owns the reporter and persistent host's forwarding of those messages.
 *
 * ```ts
 * console.log('setup') // → retained in test-output.log before a test starts
 * test('work', () => console.log('inside')) // → retained in test-output.log
 * afterAll(() => console.log('cleanup')) // → retained in test-output.log after the test
 * ```
 * For every receiving request, each child console message survives in the
 * raw output file whether Vitest attributes it to a test, file or no task.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: Retain every
 * child console message in test-output.log, including messages outside tests.
 * Buffering remains an implementation choice; JSON attribution keeps its
 * separate reporter law.
 *
 * The model predicts the authored messages for two requests. The driver runs
 * a real Vitest child, first with an explicit output destination and then
 * through the receiving context's default destination in another history.
 * The ordinary Vitest runner supplies that input as a controlled local path;
 * a gap check uses its actual runner destination as the receiving witness.
 * A unique input marker selects this history's messages from a shared raw log and is
 * removed from the observation. The actual retained text and multiplicity
 * remain compared. Removing one retained message calibrates the check.
 * Limits: the installed Vitest Node host, three single-line console.log calls
 * per request, two receiving requests and one test; persistent API and real
 * CLI hosts; no cross-stream order.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const messages = [`setup`, `inside`, `cleanup`]
oracleProperty({
  id: `self-oracle.logs`,
  law: {
    statement: `For every receiving request, retain every child console message in test-output.log, including messages outside tests.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: Retain every child console message in test-output.log, including messages outside tests.`,
    limits: `Installed Vitest's Node host; setup, test and afterAll console.log messages, two requests, persistent API and real CLI, explicit and default gap output destinations; no cross-stream ordering promise.`,
  },
  histories: [`explicit`, `gap`, `cli`] as const,
  label: (destination) => destination,
  model: () => [...messages, ...messages].sort(),
  driver: async (destination, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-logs-`))
    const marker = `${basename(directory)}:`
    const file = join(directory, `logging.test.ts`)
    const receivingContext = globalThis as typeof globalThis & {
      __oracleGapsOutput?: string
    }
    const suppliedOutput = receivingContext.__oracleGapsOutput
    const originalOutput = Object.getOwnPropertyDescriptor(
      receivingContext,
      `__oracleGapsOutput`,
    )
    // Ordinary Vitest supplies no gap context. Control that receiving input
    // for this case; a real gap run keeps its actual shared log destination.
    const controlledOutput =
      destination === `gap` && suppliedOutput === undefined
    const output =
      destination === `gap`
        ? (suppliedOutput ?? join(directory, `test-output.log`))
        : join(directory, `test-output.log`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      if (controlledOutput)
        Object.defineProperty(receivingContext, `__oracleGapsOutput`, {
          value: output,
          configurable: true,
          writable: true,
        })
      if (!output)
        throw new Error(`the gap runner supplied no output destination`)
      const emitted = (message: string) => JSON.stringify(marker + message)
      writeFileSync(
        file,
        `import {test,afterAll} from 'vitest';console.log(${emitted(`setup`)});test('logging',()=>console.log(${emitted(`inside`)}));afterAll(()=>console.log(${emitted(`cleanup`)}))`,
      )
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      for (let request = 0; request < 2; request++) {
        const report = join(directory, `${request}.json`)
        const env = {
          ...process.env,
          SELF_ORACLE_REPORT: report,
          ...(destination !== `gap` ? { SELF_ORACLE_OUTPUT: output } : {}),
        }
        if (destination === `cli`) {
          const result = spawnSync(
            process.execPath,
            [
              join(root, `node_modules/vitest/vitest.mjs`),
              `run`,
              `--config=${join(root, `vite.config.ts`)}`,
              `--reporter=${join(root, `tests/oracle-property-self-oracle-reporter.mjs`)}`,
              `--coverage.enabled=false`,
              `--typecheck.enabled=false`,
              `--maxWorkers=1`,
              `--dir=${directory}`,
              file,
            ],
            { cwd: root, env, encoding: `utf8`, timeout: 30_000 },
          )
          if (result.error) throw result.error
        } else
          await runPersistentProcess({
            files: [file],
            env,
            report,
            oneProcess: false,
            context: null,
          })
      }
      const text = existsSync(output) ? readFileSync(output, `utf8`) : ``
      observe(
        `retained`,
        text
          .split(`\n`)
          .filter((line) => line.startsWith(marker))
          .map((line) => line.slice(marker.length))
          .sort(),
      )
    } catch (error) {
      observe(`host error`, String(error))
    } finally {
      try {
        await stop?.()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      if (controlledOutput) {
        if (originalOutput)
          Object.defineProperty(
            receivingContext,
            `__oracleGapsOutput`,
            originalOutput,
          )
        else delete receivingContext.__oracleGapsOutput
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    trace.length === 1 &&
    trace[0]!.checkpoint === `retained` &&
    JSON.stringify(trace[0]!.value) === JSON.stringify(expected)
      ? pass
      : violation(
          `retained`,
          `child console messages were lost or duplicated`,
          `log retention`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a lost console message`,
      history: { enumerated: 0 },
      law: `log retention`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: (entry.value as Array<string>).slice(1),
        })),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-reporter.mjs`,
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
  ],
  timeout: 30_000,
})
