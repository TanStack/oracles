/**
 * One real Vitest receiving request returns its registered test and result.
 * This oracle owns the persistent host's basic API handoff, worker reply and
 * reporter destination. It supplies no mutation context, so a normal run
 * needs neither a source manifest nor source-owner metadata. A parent variable
 * omitted from a receiving environment must be absent in the child, while an
 * explicitly supplied child value overrides the parent.
 *
 * ```ts
 * runPersistentProcess({ files, env, report, context: null, oneProcess: false }) // → the selected test passed, no errors
 * runPersistentProcess({ ...request, shellTail: "--config throwingConfig" }) // → the configuration error is preserved
 * ```
 * For every request below, the result and JSON report preserve the receiving
 * test's name, passing state and console. A throwing configuration preserves
 * the installed Vitest API's error. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: use a persistent real Vitest host preserving
 * registration and errors. The separate CLI comparison supplies the real
 * receiving witness; this small law makes the basic handoff independently
 * observable without first running all the compound host histories.
 *
 * The model reads the authored test name and message. For configuration
 * failures the installed API in a separate process supplies the reference:
 * Vitest may itself replace a primitive throw with an Error. The host adds
 * operation/path diagnostics while retaining that error. Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-23: failures directly retain original
 * evidence with operation and paths. The driver writes a
 * real TypeScript test, awaits its actual report and closes its host. A wrong
 * state calibrates the comparison. Limits: a passing test or a throwing configuration, Node, installed
 * Vitest, normal isolation, explicit report destination and no source override.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
type History = {
  name: string
  message: string
  failure: `none` | `error` | `primitive`
  parent: `absent` | `provided`
}
type Seen = {
  status: number | null
  files: Array<{ name: string; state: string; console: string }>
  errors: number
}
oracleProperty({
  id: `self-oracle.host-api`,
  law: {
    statement: `For every basic receiving request, the real host returns the registered test name, result and console under the requested environment, including absent parent variables, or the receiving configuration error.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host preserving registration and errors.`,
    limits: `A passing TypeScript test and Error/primitive configuration failures, Node, installed Vitest, normal isolation, explicit report destination and no source override.`,
  },
  histories: [
    ...([`none`, `error`, `primitive`] as const).map((failure): History => ({
      name: `receiving`,
      message: `received`,
      failure,
      parent: `absent`,
    })),
    {
      name: `receiving`,
      message: `received`,
      failure: `none`,
      parent: `provided`,
    } satisfies History,
  ],
  label: ({ failure, parent }) => `receiving ${failure}, parent ${parent}`,
  model: ({ name, message, failure, parent }) =>
    failure === `none`
      ? {
          checkpoint: `received`,
          value: {
            status: 0,
            files: [
              {
                name,
                state: `passed`,
                console: `${JSON.stringify({ value: message, parent: parent === `absent` ? null : `provided` })}\n`,
              },
            ],
            errors: 0,
          },
        }
      : { checkpoint: `error`, value: null },
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-api-`))
    const file = join(directory, `receiving.test.ts`)
    const report = join(directory, `report.json`)
    const config = join(directory, `failure.config.mjs`)
    let stop: typeof stopPersistentRunner | undefined
    let reference: string | undefined
    const previousParent = process.env.SELF_ORACLE_PARENT
    process.env.SELF_ORACLE_PARENT = `outer`
    try {
      writeFileSync(
        file,
        `import {test} from 'vitest';test(${JSON.stringify(history.name)},()=>console.log(JSON.stringify({value:${JSON.stringify(history.message)},parent:process.env.SELF_ORACLE_PARENT??null})))`,
      )
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      if (history.failure !== `none`)
        writeFileSync(
          config,
          history.failure === `error`
            ? `throw new Error('receiving config error')`
            : `throw 'receiving config primitive'`,
        )
      if (history.failure !== `none`) {
        const received = spawnSync(
          process.execPath,
          [
            `--input-type=module`,
            `-e`,
            `import {createVitest} from 'vitest/node';try{const v=await createVitest('test',{config:process.argv[1]});await v.close();process.stdout.write(JSON.stringify(null))}catch(error){process.stdout.write(JSON.stringify(String(error)))}`,
            config,
          ],
          { cwd: root, env: process.env, encoding: `utf8`, timeout: 30_000 },
        )
        if (received.error) throw received.error
        const value: unknown = JSON.parse(received.stdout)
        if (received.status !== 0 || typeof value !== `string`)
          throw new Error(
            `the reference host did not report its configuration error`,
          )
        reference = value
      }
      const env: Record<string, string | undefined> = {
        ...process.env,
        SELF_ORACLE_REPORT: report,
      }
      if (history.parent === `absent`) delete env.SELF_ORACLE_PARENT
      else env.SELF_ORACLE_PARENT = `provided`
      const result = await runPersistentProcess({
        files: [file],
        env,
        report,
        oneProcess: false,
        context: null,
        ...(history.failure === `none`
          ? {}
          : {
              shellTail: `--config '${config.replace(/'/g, `'\\''`)}'`,
            }),
      })
      const actual = JSON.parse(readFileSync(report, `utf8`)) as {
        files: Array<{
          errors: Array<unknown>
          tests: Array<{
            name: string
            state: string
            console: string
            errors: Array<unknown>
          }>
        }>
        unhandled: Array<unknown>
      }
      observe(`received`, {
        status: result.status,
        files: actual.files.flatMap(({ tests }) =>
          tests.map(({ name, state, console }) => ({ name, state, console })),
        ),
        errors:
          actual.unhandled.length +
          actual.files.reduce(
            (sum, module) =>
              sum +
              module.errors.length +
              module.tests.reduce(
                (count, test) => count + test.errors.length,
                0,
              ),
            0,
          ),
      })
    } catch (error) {
      observe(`error`, {
        actual: String(error)
          .replaceAll(directory, `<request>`)
          .replace(/\.timestamp-\d+-[a-f\d]+\.mjs/g, `.mjs`),
        reference,
      })
    } finally {
      try {
        await stop?.()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      if (previousParent === undefined) delete process.env.SELF_ORACLE_PARENT
      else process.env.SELF_ORACLE_PARENT = previousParent
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const seen = trace[0]
    const error = seen?.value as
      { actual?: string; reference?: string } | undefined
    const matches =
      expected.checkpoint === `error`
        ? typeof error?.reference === `string` &&
          typeof error.actual === `string` &&
          error.actual.includes(error.reference)
        : JSON.stringify(seen?.value) === JSON.stringify(expected.value)
    return trace.length === 1 &&
      seen?.checkpoint === expected.checkpoint &&
      matches
      ? pass
      : violation(
          `received`,
          `host did not preserve the receiving result or error`,
          `receiving API`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a changed receiving state`,
      history: { enumerated: 0 },
      law: `receiving API`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[0]!.value as Seen).files[0]!.state = `failed`
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
  timeout: 30_000,
})
