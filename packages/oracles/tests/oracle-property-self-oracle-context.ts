/**
 * Every real receiving request uses its current source manifest and mutation
 * context, even when a previous request warmed the same Vitest session. This
 * oracle owns source forwarding through the host, client and worker.
 *
 * ```ts
 * runPersistentProcess({ ...request, context: first }) // → first source and task
 * runPersistentProcess({ ...request, context: second }) // → second context through cached source
 * runPersistentProcess({ ...request, context: null }) // → original disk source
 * ```
 * For every authored request sequence, the receiving value comes from its
 * supplied manifest and active mutation, and native hits retain that request's
 * task, including an authored test failure. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent
 * real Vitest preserves source isolation and mutation ownership.
 *
 * The same source file is requested with no active change, an active change,
 * and no manifest, in both change orders, and with rewritten manifest contents.
 * Two files allocate every native and Vite-normalized sequence once, sharing
 * this model and check. The native file calibrates their common checker.
 * Inputs alone predict its value and cumulative native hit tasks.
 * The real worker writes the report and
 * native telemetry; its normal result also retains signal, stderr and a
 * planned direct stdout marker. A changed task calibrates the comparison. This short
 * receiving witness complements the genuine CLI comparison without making
 * its six unrelated requests prerequisites for source-forwarding judgment.
 * Limits: one mutation site, a string companion source, three requests in
 * normal isolation, and the installed Vitest Node host. Transport faults
 * and changes to the owning outer task have separate checkpoints.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
export function registerHostContext({
  paths,
  owns,
}: {
  paths: `native` | `vite`
  owns: ReadonlyArray<string>
}): void {
  oracleProperty({
    id: `self-oracle.host-context`,
    law: {
      statement: `For every receiving request sequence, the real host executes the current manifest and active mutation and attributes native hits to the current task, independent of cached source.`,
      authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use persistent real Vitest with source isolation and mutation ownership.`,
      limits: `One mutation site and a string companion source, three requests in two active-change orders and a manifest rewrite sequence, installed Vitest Node host with normal isolation.`,
    },
    histories: [
      { active: [null], versions: [0], failure: true },
      { active: [null, `selected`, undefined], versions: [0, 0, 0] },
      { active: [`selected`, null, undefined], versions: [0, 0, 0] },
      { active: [null, null, null], versions: [0, 1, 0] },
    ].map(({ active, versions, failure = false }) => ({
      active,
      versions,
      failure,
      site: `selected`,
      manifestValue: `manifest string`,
      diskValue: `wrong disk source`,
      paths,
    })),
    label: ({ active, versions, failure, paths: pathForm }) =>
      `active contexts ${JSON.stringify(active)}, source versions ${versions}, failure ${failure}${pathForm === `vite` ? `, Vite paths` : ``}`,
    model: (history) =>
      history.active.map((active, index) => ({
        status: history.failure ? 1 : 0,
        tests: [
          {
            name: `source`,
            state: history.failure ? `failed` : `passed`,
            errors: history.failure ? [`source witness failure`] : [],
          },
        ],
        loads: 0,
        unhandled: 0,
        signal: null,
        stderr: ``,
        direct: [`CONTEXT_SOURCE_DIRECT`],
        values: [
          JSON.stringify({
            enabled:
              active === undefined
                ? history.diskValue
                : active === history.site,
            companion:
              active === undefined
                ? history.diskValue
                : `${history.manifestValue}:${history.versions[index]}`,
          }),
        ],
        tasks: history.active
          .slice(0, index + 1)
          .flatMap((value, at) =>
            value === undefined ? [] : [`source-${at}`],
          ),
      })),
    driver: async (history, observe) => {
      const directory = mkdtempSync(join(root, `tests`, `self-oracle-context-`))
      let stop: typeof stopPersistentRunner | undefined
      try {
        const { runPersistentProcess, stopPersistentRunner: close } =
          await import('./oracle-property-self-oracle-runtime-client.js')
        stop = close
        const subject = join(directory, `selected.ts`)
        const companion = join(directory, `companion.ts`)
        const sourceFile = join(directory, `source.test.ts`)
        const manifest = join(directory, `sources.json`)
        const sourceLog = join(directory, `source.log`)
        const sourcePath = (file: string) =>
          history.paths === `vite` ? normalizePath(file) : file
        writeFileSync(
          subject,
          `export const enabled = ${JSON.stringify(history.diskValue)}`,
        )
        writeFileSync(
          companion,
          `export const companion = ${JSON.stringify(history.diskValue)}`,
        )
        writeFileSync(
          sourceFile,
          `import {test} from 'vitest';import {enabled} from './selected';import {companion} from './companion';test('source',()=>{console.log(JSON.stringify({enabled,companion}));process.stdout.write('CONTEXT_SOURCE_DIRECT\\n');${history.failure ? `throw new Error('source witness failure')` : ``}})`,
        )
        for (const [index, active] of history.active.entries()) {
          writeFileSync(
            manifest,
            JSON.stringify([
              [
                sourcePath(subject),
                {
                  code: `export const enabled = __hostBinding().m(${JSON.stringify(history.site)})`,
                  binding: `__hostBinding`,
                  at: 0,
                  format: `module`,
                },
              ],
              [
                sourcePath(companion),
                `export const companion = ${JSON.stringify(`${history.manifestValue}:${history.versions[index]}`)}`,
              ],
            ]),
          )
          const sourceReport = join(directory, `source-${index}.json`)
          const result = await runPersistentProcess({
            files: [sourceFile],
            env: { ...process.env, SELF_ORACLE_REPORT: sourceReport },
            report: sourceReport,
            oneProcess: false,
            context:
              active === undefined
                ? null
                : {
                    manifest,
                    log: sourceLog,
                    active,
                    task: `source-${index}`,
                    probes: [],
                    budget: `10000`,
                  },
          })
          const reported = JSON.parse(readFileSync(sourceReport, `utf8`)) as {
            files: Array<{
              errors: Array<unknown>
              tests: Array<{
                name: string
                state: string
                errors: Array<{ message?: string }>
                console: string
              }>
            }>
            unhandled: Array<unknown>
          }
          const events = readFileSync(sourceLog, `utf8`)
            .trim()
            .split(`\n`)
            .map((line) => JSON.parse(line) as Array<unknown>)
          observe(`source`, {
            status: result.status,
            tests: reported.files.flatMap((module) =>
              module.tests.map((test) => ({
                name: test.name,
                state: test.state,
                errors: test.errors.map((error) => error.message),
              })),
            ),
            loads: reported.files.reduce(
              (sum, module) => sum + module.errors.length,
              0,
            ),
            unhandled: reported.unhandled.length,
            signal: result.signal,
            stderr: result.stderr,
            direct: result.stdout
              .split(`\n`)
              .filter((line) => line === `CONTEXT_SOURCE_DIRECT`),
            values: reported.files.flatMap((module) =>
              module.tests.map((test) => test.console.trim()),
            ),
            tasks: events
              .filter((event) => event[2] === `hit`)
              .map((event) => event[1]),
          })
        }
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
      const actual = trace
        .filter(({ checkpoint }) => checkpoint === `source`)
        .map(({ value }) => value)
      return trace.length === expected.length &&
        JSON.stringify(actual) === JSON.stringify(expected)
        ? pass
        : violation(
            `source`,
            `receiving source or task differed from the current request`,
            `source context`,
            { actual: trace, expected },
          )
    },
    calibrations:
      paths === `native`
        ? [
            {
              name: `reject stale native ownership`,
              history: { enumerated: 0 },
              law: `source context`,
              corrupt: (trace) => {
                const altered = structuredClone([...trace])
                ;(altered[0]!.value as { tasks: Array<string> }).tasks[0] =
                  `stale task`
                return altered
              },
            },
          ]
        : [],
    owns,
    timeout: 30_000,
  })
}
