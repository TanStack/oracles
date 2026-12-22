/**
 * The persistent real Vitest host keeps the receiving CLI's test outcomes,
 * errors, warnings, console and direct stdout across repeated requests. It
 * owns the host, its synchronous worker port and its reporter. A failing run
 * followed by a filtered passing run must lose the old errors and environment.
 *
 * ```ts
 * runPersistentProcess({ files, env, report, oneProcess: false }) // → real Vitest's receiving report
 * runPersistentProcess({ files, env: {}, shellTail: "-t '^selected$'", report, oneProcess: true }) // → only selected runs, without prior errors
 * ```
 * For every receiving sequence below, each request agrees with the genuine
 * CLI under the same files, environment, filtering and worker isolation.
 * Authority: Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22:
 * use a persistent real Vitest host. AGENTS.md requires a real receiving
 * witness for the execution premises and a calibration for the check.
 *
 * Both hosts run the same authored test source, which uses real asynchronous
 * file reads, repeated fake-timer installation, thrown errors with causes,
 * a native Promise rejection, todo registration and per-test console output.
 * A sequence changes environments and filtering, then returns to the full
 * run without the environment variable. The driver retains each raw report
 * and compares its public projection. Dropping a result calibrates it.
 * Limits: Node environment and the installed Vitest version; two worker
 * isolation modes, one file, three requests per mode. The framework's own
 * histories independently cover source mutation ownership, nested suites,
 * cross-file registration and path sequencing.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve(`vitest/package.json`)), `vitest.mjs`)
const reporter = join(here, `oracle-property-self-oracle-reporter.mjs`)
const quote = (word: string) => `'${word.replace(/'/g, `'\\''`)}'`
type Receiving = {
  files: Array<{ file: string; [key: string]: unknown }>
  warnings: Array<unknown>
  unhandled: Array<unknown>
}
type Result = {
  status: number | null
  signal: string | null
  stdout: string
  report: Receiving
}
type Seen = { persistent: Result; cli: Result }
const project = (
  result: { status: number | null; signal: string | null; stdout: string },
  report: string,
): Result => ({
  status: result.status,
  signal: result.signal,
  stdout: result.stdout
    .split(`\n`)
    .filter((line) => line.startsWith(`HOST_DIRECT`))
    .join(`\n`),
  report: (() => {
    const value = JSON.parse(readFileSync(report, `utf8`)) as Receiving
    return {
      ...value,
      files: value.files.map((file) => ({
        ...file,
        file: file.file.slice(file.file.lastIndexOf(`/`) + 1),
      })),
    }
  })(),
})
oracleProperty({
  id: `self-oracle.host`,
  law: {
    statement: `For every receiving sequence, persistent real Vitest preserves the CLI's registration, filtering, environment, errors, timing-dependent test outcomes and output on every request.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host; AGENTS.md requires receiving witnesses and owning laws.`,
    limits: `Installed Vitest, Node, one test file, three requests in each of isolated and shared-worker modes. Framework histories cover multiple-file sequencing and source-mutation forwarding.`,
  },
  histories: [
    {
      values: [`first`, `quote';$HOME\n`],
      site: `selected`,
      active: [null, `selected`, undefined],
      manifestValue: `manifest string`,
      diskValue: `wrong disk source`,
    },
  ],
  label: () => `failed, filtered, then absent environment`,
  model: (history) =>
    history.active.map((active, index) => ({
      status: 0,
      values: [
        JSON.stringify({
          enabled:
            active === undefined ? history.diskValue : active === history.site,
          companion:
            active === undefined ? history.diskValue : history.manifestValue,
        }),
      ],
      tasks: history.active
        .slice(0, index + 1)
        .flatMap((value, at) => (value === undefined ? [] : [`source-${at}`])),
    })),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `.self-oracle-host-`))
    const file = join(directory, `receiving.test.ts`)
    writeFileSync(
      file,
      `
import {test,expect,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
console.warn('transitional candidate search: host receiving witness');
test('selected',async()=>{
 vi.useFakeTimers({toFake:['setTimeout']});
 vi.useFakeTimers({toFake:['queueMicrotask']});
 expect(vi.isFakeTimers()).toBe(true);vi.useRealTimers();
 await readFile(import.meta.filename);await readFile(import.meta.filename);await readFile(import.meta.filename);
 console.log(JSON.stringify({value:process.env.HOST_VALUE??null}));process.stdout.write('HOST_DIRECT\\n');
});
test('failure',()=>{throw new Error('host-error',{cause:new Error('host-cause')})});
test('native job',async()=>{void Promise.resolve().then(()=>{throw new Error('host-late')});await new Promise(setImmediate)});
test.todo('future');
`,
    )
    const originalSource = readFileSync(file, `utf8`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      for (const oneProcess of [false, true]) {
        for (const [index, value] of [...history.values, undefined].entries()) {
          const env: Record<string, string | undefined> = { ...process.env }
          delete env.HOST_VALUE
          writeFileSync(
            file,
            originalSource +
              (index === 2
                ? `\ntest('changed source',()=>console.log('updated source'))`
                : ``),
          )
          const selected = index === 1
          const tail = selected ? [`-t`, `^selected$`] : []
          const persistentReport = join(
            directory,
            `persistent-${oneProcess}-${index}.json`,
          )
          const cliReport = join(directory, `cli-${oneProcess}-${index}.json`)
          const persistent = await runPersistentProcess({
            files: [file],
            env: { ...env, SELF_ORACLE_REPORT: persistentReport },
            report: persistentReport,
            shellHead: value === undefined ? `` : `HOST_VALUE=${quote(value)}`,
            shellTail: tail.map(quote).join(` `),
            oneProcess,
          })
          const argv = [
            cli,
            `run`,
            `--coverage.enabled=false`,
            `--typecheck.enabled=false`,
            `--config=${oneProcess ? join(here, `oracle-property-self-oracle-one-process.config.ts`) : join(root, `vite.config.ts`)}`,
            `--maxWorkers=1`,
            ...(oneProcess ? [`--no-isolate`, `--no-file-parallelism`] : []),
            `--reporter=${reporter}`,
            `--dir=${directory}`,
            file,
            ...tail,
          ]
          const reference = spawnSync(process.execPath, argv, {
            cwd: root,
            env: {
              ...env,
              ...(value === undefined ? {} : { HOST_VALUE: value }),
              SELF_ORACLE_REPORT: cliReport,
              SELF_ORACLE_OUTPUT: (
                globalThis as typeof globalThis & {
                  __oracleGapsOutput?: string
                }
              ).__oracleGapsOutput,
            },
            encoding: `utf8`,
            timeout: 60_000,
          })
          if (reference.error) throw reference.error
          observe(`request`, {
            persistent: project(persistent, persistentReport),
            cli: project(reference, cliReport),
          })
        }
      }
      const subject = join(directory, `selected.ts`)
      const companion = join(directory, `companion.ts`)
      const sourceFile = join(directory, `source.test.ts`)
      const manifest = join(directory, `sources.json`)
      const sourceLog = join(directory, `source.log`)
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
        `import {test} from 'vitest';import {enabled} from './selected';import {companion} from './companion';test('source',()=>console.log(JSON.stringify({enabled,companion})))`,
      )
      writeFileSync(
        manifest,
        JSON.stringify([
          [
            subject,
            {
              code: `export const enabled = __hostBinding().m(${JSON.stringify(history.site)})`,
              binding: `__hostBinding`,
              at: 0,
              format: `module`,
            },
          ],
          [
            companion,
            `export const companion = ${JSON.stringify(history.manifestValue)}`,
          ],
        ]),
      )
      for (const [index, active] of history.active.entries()) {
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
          files: Array<{ tests: Array<{ console: string }> }>
        }
        const events = readFileSync(sourceLog, `utf8`)
          .trim()
          .split(`\n`)
          .map((line) => JSON.parse(line) as Array<unknown>)
        observe(`source`, {
          status: result.status,
          values: reported.files.flatMap((module) =>
            module.tests.map((test) => test.console.trim()),
          ),
          tasks: events
            .filter((event) => event[2] === `hit`)
            .map((event) => event[1]),
        })
      }
    } catch (error) {
      observe(`host-error`, String(error))
    } finally {
      try {
        await stop?.()
      } catch (error) {
        observe(`host-cleanup-error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expectedSources) => {
    const requests = trace.filter(({ checkpoint }) => checkpoint === `request`)
    const sources = trace
      .filter(({ checkpoint }) => checkpoint === `source`)
      .map(({ value }) => value)
    if (
      trace.length !== 9 ||
      requests.length !== 6 ||
      JSON.stringify(sources) !== JSON.stringify(expectedSources)
    )
      return violation(
        `request`,
        `host did not report every request`,
        `receiving host`,
        { actual: trace, expected: { requests: 6, sources: expectedSources } },
      )
    for (const { value } of requests) {
      const { persistent, cli: reference } = value as Seen
      if (JSON.stringify(persistent) !== JSON.stringify(reference))
        return violation(
          `request`,
          `persistent host disagrees with real CLI`,
          `receiving host`,
          { actual: persistent, expected: reference },
        )
    }
    return pass
  },
  calibrations: [
    {
      name: `reject a lost receiving request`,
      history: { enumerated: 0 },
      law: `receiving host`,
      corrupt: (trace) => trace.slice(1),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
    `tests/oracle-property-self-oracle-reporter.mjs`,
  ],
  timeout: 120_000,
})
