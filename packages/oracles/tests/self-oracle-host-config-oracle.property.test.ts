/**
 * Receiving configuration sees the current request's environment, including
 * when the same config path is reused. This oracle owns configuration/session
 * selection in the persistent host, checked on the receiving registration.
 *
 * ```ts
 * runPersistentProcess({...request, env: {...env, CONFIG_SELECTION: 'alpha'}}) // → configuration alpha
 * runPersistentProcess({...request, env: {...env, CONFIG_SELECTION: 'beta'}}) // → configuration beta
 * ```
 * For every receiving environment sequence, configuration selects the same
 * setup and tests as a fresh real Vitest CLI under that request's variables.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real
 * Vitest preserves receiving environments and registration.
 *
 * The authored config chooses a setup from an environment variable; each
 * setup supplies the value used in the receiving test's name. The model reads
 * only the requested values. Both real entry points run the same source and
 * config. A stale middle registration calibrates the law. Limits: one custom
 * config, Node, installed Vitest and a three-request change/restore sequence;
 * external configuration inputs other than the supplied environment are not
 * exercised by these histories.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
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
type Seen = {
  status: number | null
  errors: number
  tests: Array<{ name: string; state: string }>
}
const project = (status: number | null, path: string): Seen => {
  const report = JSON.parse(readFileSync(path, `utf8`)) as {
    unhandled: Array<unknown>
    files: Array<{
      errors: Array<unknown>
      tests: Array<{ name: string; state: string; errors: Array<unknown> }>
    }>
  }
  return {
    status,
    errors:
      report.unhandled.length +
      report.files.reduce(
        (count, file) =>
          count +
          file.errors.length +
          file.tests.reduce((sum, test) => sum + test.errors.length, 0),
        0,
      ),
    tests: report.files.flatMap((file) =>
      file.tests.map(({ name, state }) => ({ name, state })),
    ),
  }
}
oracleProperty({
  id: `self-oracle.host-config`,
  law: {
    statement: `For every receiving environment sequence, configuration selects the same setup and registered tests as a fresh real Vitest CLI under the current request's variables.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves receiving environments and registration.`,
    limits: `One custom config, one passing test, Node, installed Vitest and three environment requests including restoration; other external configuration inputs are not exercised here.`,
  },
  histories: [[`alpha`, `beta`, `alpha`]],
  label: (values) => `configuration environments ${values.join(`,`)}`,
  model: (values): Array<Seen> =>
    values.map((value) => ({
      status: 0,
      errors: 0,
      tests: [{ name: `configuration ${value}`, state: `passed` }],
    })),
  driver: async (values, observe) => {
    const directory = mkdtempSync(join(root, `.self-oracle-config-`))
    try {
      const config = join(directory, `receiving.config.mjs`)
      const file = join(directory, `receiving.test.ts`)
      const setups = Object.fromEntries(
        [...new Set(values)].map((value) => {
          const setup = join(directory, `${value}.setup.mjs`)
          writeFileSync(
            setup,
            `globalThis.receivingConfigChoice=${JSON.stringify(value)}`,
          )
          return [value, setup]
        }),
      )
      writeFileSync(
        config,
        `const setups=${JSON.stringify(setups)};export default{test:{dir:${JSON.stringify(directory)},setupFiles:[setups[process.env.CONFIG_SELECTION]]}}`,
      )
      writeFileSync(
        file,
        `import{test}from'vitest';test('configuration '+globalThis.receivingConfigChoice,()=>{})`,
      )
      for (const [index, value] of values.entries()) {
        const persistentReport = join(directory, `${index}-persistent.json`)
        const referenceReport = join(directory, `${index}-cli.json`)
        const env = { ...process.env, CONFIG_SELECTION: value }
        const result = await runPersistentProcess({
          files: [file],
          env: { ...env, SELF_ORACLE_REPORT: persistentReport },
          report: persistentReport,
          oneProcess: false,
          context: null,
          shellTail: `--config '${config.replace(/'/g, `'\\''`)}'`,
        })
        const reference = spawnSync(
          process.execPath,
          [
            cli,
            `run`,
            `--config=${config}`,
            `--coverage.enabled=false`,
            `--typecheck.enabled=false`,
            `--maxWorkers=1`,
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
          persistent: project(result.status, persistentReport),
          cli: project(reference.status, referenceReport),
        })
      }
    } catch (error) {
      observe(
        `error`,
        String(error)
          .replaceAll(directory, `<request>`)
          .replaceAll(normalizePath(directory), `<request>`),
      )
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
      : violation(
          `request`,
          `configuration retained another request's environment`,
          `configuration environment`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a stale middle configuration`,
      history: { enumerated: 0 },
      law: `configuration environment`,
      corrupt: (trace) =>
        trace.map((entry, index) =>
          index === 1 ? { ...entry, value: trace[0]!.value } : entry,
        ),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime.mjs`],
  timeout: 30_000,
})
