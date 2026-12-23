/**
 * An empty receiving reply is a host failure with the same useful diagnostic
 * as a thrown failure. This oracle owns the client's reply boundary after a
 * successful warm request, including explicit and default config paths.
 *
 * ```ts
 * runPersistentProcess(warmRequest) // → the receiving test passes
 * runPersistentProcess(emptyReplyRequest) // → operation, paths, missing result, no original source
 * runPersistentProcess(cleanRequest) // → its own receiving test passes
 * ```
 * A global setup can attach a real Node parentPort listener. Its next message
 * can publish an empty reply before the runner publishes its result. Nothing
 * was thrown in the receiving test, so there is no original stack to invent.
 *
 * For every receiving failure below, printable output retains the operation,
 * relevant config/test paths and original failure evidence, with missing
 * source explicit. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23:
 * every host failure appears directly with this evidence. The passing neighbor
 * preserves the real-host result promise from the 2026-12-22 decision.
 *
 * The model reads the authored reply and config choice. The driver uses real
 * Node MessagePorts, real Vitest global setup and registered receiving tests;
 * it observes both warm and subsequent results or rejection text. A dropped
 * context calibrates it. Limits: an empty reply after one warm request,
 * installed Vitest and Node, both isolation modes; arbitrary malformed reply
 * payloads are not enumerated. Formatting and rejection identity are free.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
type History = { empty: boolean; explicit: boolean; oneProcess: boolean }
type Receiving = {
  status: number | null
  tests: Array<{ name: string; state: string }>
  errors: number
}
type Failure = { text: string; config: string; file: string }
oracleProperty({
  id: `self-oracle.host-protocol`,
  law: {
    statement: `For every receiving request below, a valid reply preserves its registered result and an empty reply reports a host failure directly with operation, relevant config/test paths, original evidence and explicit missing source information.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use persistent real Vitest preserving registration and errors; 2026-12-23: every host failure directly includes operation, relevant paths, original evidence and available stack/cause, with missing source explicit.`,
    limits: `An empty reply after one warm request, explicit/default configs, both isolation modes, installed Vitest and Node; other malformed payloads are not enumerated. Formatting and rejection identity are free.`,
  },
  histories: [
    { empty: true, explicit: true, oneProcess: false },
    { empty: true, explicit: false, oneProcess: true },
    { empty: true, explicit: false, oneProcess: false },
    { empty: false, explicit: false, oneProcess: false },
  ] satisfies Array<History>,
  label: (history) => JSON.stringify(history),
  model: (history) => ({ empty: history.empty }),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-protocol-`))
    const warm = join(directory, `warm.test.ts`)
    const file = join(directory, `receiving.test.ts`)
    const setup = join(directory, `setup.mjs`)
    const config = history.explicit
      ? join(directory, `reply.config.mjs`)
      : join(
          root,
          history.oneProcess
            ? `tests/oracle-property-self-oracle-one-process.config.ts`
            : `vite.config.ts`,
        )
    const report = join(directory, `report.json`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      writeFileSync(warm, `import {test} from 'vitest';test('warm',()=>{})`)
      writeFileSync(
        file,
        `import {test} from 'vitest';test('receiving',()=>{})`,
      )
      writeFileSync(
        setup,
        `import {parentPort} from 'node:worker_threads';export default ()=>{${history.empty ? `parentPort.on('message', request=>request.port.postMessage({}))` : ``}}`,
      )
      if (history.explicit)
        writeFileSync(
          config,
          `export default {test:{globalSetup:[${JSON.stringify(setup)}]}}`,
        )
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      const request = {
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        oneProcess: history.oneProcess,
        context: null,
        shellTail: history.explicit
          ? `--config '${config}'`
          : `--globalSetup '${setup}'`,
      }
      const receiving = (status: number | null): Receiving => {
        const value = JSON.parse(readFileSync(report, `utf8`)) as {
          files: Array<{
            errors: Array<unknown>
            tests: Array<{
              name: string
              state: string
              errors: Array<unknown>
            }>
          }>
          unhandled: Array<unknown>
        }
        return {
          status,
          tests: value.files.flatMap((module) =>
            module.tests.map(({ name, state }) => ({ name, state })),
          ),
          errors:
            value.unhandled.length +
            value.files.reduce(
              (sum, module) =>
                sum +
                module.errors.length +
                module.tests.reduce(
                  (total, test) => total + test.errors.length,
                  0,
                ),
              0,
            ),
        }
      }
      const first = await runPersistentProcess({ ...request, files: [warm] })
      observe(`warm`, receiving(first.status))
      try {
        const result = await runPersistentProcess({ ...request, files: [file] })
        observe(`result`, receiving(result.status))
      } catch (error) {
        const normalize = (value: string) =>
          value.replaceAll(directory, `<request>`)
        observe(`failure`, {
          text: normalize(String(error)),
          config: normalize(config),
          file: normalize(file),
        })
      }
    } catch (error) {
      observe(`driver error`, String(error))
    } finally {
      try {
        await stop?.()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const warm = trace[0]?.value as Receiving | undefined
    const next = trace[1]
    const failure = next?.value as Failure | undefined
    const result = next?.value as Receiving | undefined
    const text = failure?.text ?? ``
    return trace.length === 2 &&
      trace[0]?.checkpoint === `warm` &&
      JSON.stringify(warm) ===
        JSON.stringify({
          status: 0,
          tests: [{ name: `warm`, state: `passed` }],
          errors: 0,
        }) &&
      (expected.empty
        ? next?.checkpoint === `failure` &&
          [
            `run receiving tests`,
            `the Vitest host returned no result`,
            failure!.config,
            failure!.file,
          ].every((value) => text.includes(value)) &&
          /(?:source|stack).*unavailable/i.test(text)
        : next?.checkpoint === `result` &&
          JSON.stringify(result) ===
            JSON.stringify({
              status: 0,
              tests: [{ name: `receiving`, state: `passed` }],
              errors: 0,
            }))
      ? pass
      : violation(
          `reply`,
          `host lost its receiving result or failure evidence`,
          `reply fidelity`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject missing failure context`,
      history: { enumerated: 0 },
      law: `reply fidelity`,
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === `failure`
            ? {
                ...entry,
                value: { ...(entry.value as Failure), text: `missing result` },
              }
            : entry,
        ),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
  timeout: 30_000,
})
