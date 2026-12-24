/**
 * A receiving configuration decides both setup selection and file eligibility.
 * This oracle owns that handoff in the persistent host, checked after each
 * same-path configuration revision against the genuine Vitest CLI.
 *
 * ```ts
 * runPersistentProcess(withConfigSelectingAlpha) // → configuration alpha
 * runPersistentProcess(withRevisedConfigSelectingBeta) // → configuration beta
 * runPersistentProcess(withConfigExcludingTheFile) // → no registered tests
 * ```
 * For every receiving configuration revision, registration and filtering
 * agree with a fresh real Vitest CLI. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: persistent real Vitest preserves registration,
 * filtering and source isolation.
 *
 * Inputs select one of two fixed setup files and whether the test is eligible.
 * The configuration or its imported settings module changes; receiving test
 * and setup sources stay unchanged. The model predicts names and status from
 * those inputs. Include and exclude histories also retain the nearby eligible
 * file and restore the initial configuration. A stale middle result calibrates
 * the check. Limits: Node, installed Vitest, one project and a direct or imported
 * configuration; external config inputs beyond source and environment have
 * no receiving witness here.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const require = createRequire(import.meta.url)
const cli = join(dirname(require.resolve(`vitest/package.json`)), `vitest.mjs`)
const revisions = [
  { version: 0, eligible: true },
  { version: 1, eligible: true },
  { version: 1, eligible: false },
  { version: 0, eligible: true },
]
type Seen = { status: number | null; tests: Array<string>; errors: number }
const project = (status: number | null, report: string): Seen => {
  const value = JSON.parse(readFileSync(report, `utf8`)) as {
    files: Array<{
      errors: Array<unknown>
      tests: Array<{ name: string; errors: Array<unknown> }>
    }>
    unhandled: Array<unknown>
  }
  return {
    status,
    tests: value.files.flatMap((file) => file.tests.map((test) => test.name)),
    errors:
      value.unhandled.length +
      value.files.reduce(
        (sum, file) =>
          sum +
          file.errors.length +
          file.tests.reduce((count, test) => count + test.errors.length, 0),
        0,
      ),
  }
}
oracleProperty({
  id: `self-oracle.host-discovery`,
  law: {
    statement: `For every receiving configuration revision, setup selection and file eligibility produce the same registrations, status and errors as the genuine Vitest CLI.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves registration, filtering and source isolation.`,
    limits: `Node, installed Vitest, one receiving file and project, four revisions of direct or imported settings; other external configuration inputs are not exercised.`,
  },
  histories: {
    enumerated: [
      { imported: false, excludes: true },
      { imported: true, excludes: false },
    ],
    states: [
      `direct config`,
      `imported config`,
      `include`,
      `exclude`,
      `restore`,
    ],
  },
  reached: (history) => [
    history.imported ? `imported config` : `direct config`,
    history.excludes ? `exclude` : `include`,
    `restore`,
  ],
  label: ({ imported, excludes }) =>
    `${imported ? `imported` : `direct`} configuration, ${excludes ? `exclude` : `include`} eligibility`,
  model: (): Array<Seen> =>
    revisions.map(({ version, eligible }) => ({
      status: eligible ? 0 : 1,
      tests: eligible ? [`configuration ${version}`] : [],
      errors: 0,
    })),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-discovery-`))
    const config = join(directory, `config.mjs`)
    const settings = join(directory, `settings.mjs`)
    const file = join(directory, `receiving.test.ts`)
    const report = join(directory, `persistent.json`)
    const referenceReport = join(directory, `cli.json`)
    const env = { ...process.env, SELF_ORACLE_REPORT: report }
    try {
      const setups = [0, 1].map((version) => {
        const setup = join(directory, `setup-${version}.mjs`)
        writeFileSync(setup, `globalThis.configVersion=${version}`)
        return setup
      })
      writeFileSync(
        file,
        `import{test}from'vitest';test('configuration '+globalThis.configVersion,()=>{})`,
      )
      if (history.imported)
        writeFileSync(config, `export {default} from './settings.mjs'`)
      for (const { version, eligible } of revisions) {
        writeFileSync(
          history.imported ? settings : config,
          `export default{test:${JSON.stringify({
            dir: directory,
            setupFiles: [setups[version]],
            ...(history.excludes
              ? { exclude: eligible ? [] : [`**/receiving.test.ts`] }
              : {
                  include: eligible ? [`**/*.test.ts`] : [`**/absent.test.ts`],
                }),
          })}}`,
        )
        const result = await runPersistentProcess({
          files: [file],
          env,
          report,
          shellTail: `--config '${config.replace(/'/g, `'\\''`)}'`,
          oneProcess: false,
          context: null,
        })
        const persistent = project(result.status, report)
        const reference = spawnSync(
          process.execPath,
          [
            cli,
            `run`,
            `--config=${config}`,
            `--maxWorkers=1`,
            `--coverage.enabled=false`,
            `--typecheck.enabled=false`,
            `--reporter=${join(here, `oracle-property-self-oracle-reporter.mjs`)}`,
            file,
          ],
          {
            cwd: root,
            env: { ...env, SELF_ORACLE_REPORT: referenceReport },
            encoding: `utf8`,
            timeout: 30_000,
          },
        )
        if (reference.error) throw reference.error
        observe(`request`, {
          persistent,
          cli: project(reference.status, referenceReport),
        })
      }
    } finally {
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    trace.length === expected.length &&
    trace.every((entry, index) => {
      const value = entry.value as { persistent: Seen; cli: Seen }
      return (
        entry.checkpoint === `request` &&
        JSON.stringify(value.persistent) === JSON.stringify(expected[index]) &&
        JSON.stringify(value.cli) === JSON.stringify(expected[index])
      )
    })
      ? pass
      : violation(`request`, `configuration discovery differed`, `discovery`, {
          actual: trace,
          expected,
        }),
  calibrations: [
    {
      name: `reject stale setup selection`,
      history: { enumerated: 0 },
      law: `discovery`,
      corrupt: (trace) =>
        trace.map((entry, index) =>
          index === 1 ? { ...entry, value: trace[0]!.value } : entry,
        ),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime.mjs`],
  timeout: 30_000,
})
