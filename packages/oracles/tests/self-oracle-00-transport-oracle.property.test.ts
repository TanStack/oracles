/**
 * The real host preserves request failures and can run a clean request after
 * each failure. This oracle owns the client's worker-failure handoff. A worker
 * exit must retain its code even when its reply port closes first.
 *
 * ```ts
 * runPersistentProcess(uncloneableRequest) // → DataCloneError
 * runPersistentProcess(exitSevenConfig) // → error retaining exit code 7
 * runPersistentProcess(cleanRequest) // → registered test passes after either failure
 * ```
 * For every authored failure and recovery pair, a clone error, native worker
 * error or worker exit reaches the caller with its kind and distinguishing
 * data, and the next clean request returns its own report. Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves
 * errors and source isolation. A closed reply port is not the worker's exit
 * code; the process lifecycle supplies that fact.
 * Failure output also retains operation and request paths. Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-23: every host failure appears directly
 * with operation, relevant paths and original evidence; absent source is explicit.
 *
 * The inputs choose two nonzero exit codes, a clone failure, or two native
 * error messages. The driver uses actual postMessage cloning and real Vitest
 * configs that exit or throw before replying. It observes rejections and then
 * a passing receiving report. The check uses the authored kind/code/message,
 * and a lost recovery result calibrates it. Limits: Node workers and installed
 * Vitest, normal isolation, one fault followed by one clean request; native
 * exit 86 propagation exits the caller and needs a separate process witness.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

type History = {
  kind: `clone` | `exit` | `error`
  code: number
  message: string
}
type Seen = { name: string; message: string }
const root = dirname(dirname(fileURLToPath(import.meta.url)))
oracleProperty({
  id: `self-oracle.host-transport`,
  law: {
    statement: `For every request failure followed by a clean request, the client preserves the clone-error kind, native worker-error message or worker-exit code with operation and request paths directly in failure output, and the clean request returns its own passing report.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use persistent real Vitest preserving errors and isolation; 2026-12-23: every host failure directly includes operation, relevant paths and original evidence, with absent source stated explicitly.`,
    limits: `One clone failure, two nonzero non-86 exit codes and two native error messages, Node workers, installed Vitest, normal isolation; exit 86 terminates the caller and is not observed here.`,
  },
  histories: [
    { kind: `clone`, code: 0, message: `` },
    ...[7, 9].map((code) => ({ kind: `exit` as const, code, message: `` })),
    ...[`native host fault`, `different native fault`].map((message) => ({
      kind: `error` as const,
      code: 0,
      message,
    })),
  ] satisfies Array<History>,
  label: ({ kind, code, message }) => `${kind} ${code} ${message}`,
  model: (history) => history,
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-transport-`))
    const file = join(directory, `receiving.test.ts`)
    const report = join(directory, `report.json`)
    const config = join(directory, `fault.config.mjs`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      writeFileSync(
        file,
        `import {test} from 'vitest';test('recovered',()=>{})`,
      )
      writeFileSync(
        config,
        history.kind === `exit`
          ? `process.exit(${history.code})`
          : `setImmediate(()=>{throw new Error(${JSON.stringify(history.message)})});await new Promise(resolve=>setTimeout(resolve,20));export default {}`,
      )
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      const base = {
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        oneProcess: false,
        context: null,
      }
      try {
        await runPersistentProcess(
          history.kind === `clone`
            ? { ...base, context: { uncloneable: () => {} } }
            : { ...base, shellTail: `--config '${config}'` },
        )
        observe(`unexpected success`, true)
      } catch (error) {
        observe(`failure`, {
          name: (error as Error).name,
          // This law checks the failure kind/message and recovery; the
          // diagnostic oracle checks full original source evidence. Native
          // clone-error frames contain the outer caller's changing stack.
          message: (error as Error).message
            .replaceAll(directory, `<request>`)
            .replace(/\n\s+at[^\n]*/g, ``)
            .replace(/\.timestamp-\d+-[a-f\d]+\.mjs/g, `.mjs`),
        })
      }
      const result = await runPersistentProcess(base)
      const receiving = JSON.parse(readFileSync(report, `utf8`)) as {
        files: Array<{
          errors: Array<unknown>
          tests: Array<{ name: string; state: string; errors: Array<unknown> }>
        }>
        unhandled: Array<unknown>
      }
      observe(`recovered`, {
        status: result.status,
        errors:
          receiving.unhandled.length +
          receiving.files.reduce(
            (sum, module) => sum + module.errors.length,
            0,
          ),
        tests: receiving.files.flatMap((module) =>
          module.tests.map(({ name, state, errors }) => ({
            name,
            state,
            errors: errors.length,
          })),
        ),
      })
    } catch (error) {
      observe(`host error`, String(error))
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
    const fault = trace[0]?.value as Seen | undefined
    const text = fault?.message ?? ``
    const correct =
      expected.kind === `clone`
        ? fault?.name === `DataCloneError`
        : expected.kind === `error`
          ? fault?.name === `Error` && fault.message.includes(expected.message)
          : fault?.name === `Error` &&
            fault.message.includes(`code ${expected.code}`)
    return trace.length === 2 &&
      trace[0]?.checkpoint === `failure` &&
      correct &&
      text.includes(`run receiving tests`) &&
      text.includes(join(`<request>`, `receiving.test.ts`)) &&
      text.includes(
        expected.kind === `clone`
          ? join(root, `vite.config.ts`)
          : join(`<request>`, `fault.config.mjs`),
      ) &&
      (expected.kind !== `exit` ||
        /(?:source|stack).*unavailable/i.test(text)) &&
      trace[1]?.checkpoint === `recovered` &&
      JSON.stringify(trace[1].value) ===
        JSON.stringify({
          status: 0,
          errors: 0,
          tests: [{ name: `recovered`, state: `passed`, errors: 0 }],
        })
      ? pass
      : violation(
          `failure`,
          `host lost its failure or recovery result`,
          `transport fidelity`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost recovery`,
      history: { enumerated: 0 },
      law: `transport fidelity`,
      corrupt: (trace) => trace.slice(0, 1),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
  timeout: 30_000,
})
