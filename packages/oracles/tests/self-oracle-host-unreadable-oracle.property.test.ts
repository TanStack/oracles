/**
 * A cached helper becoming unreadable does not poison an unrelated receiving
 * file. This oracle owns the persistent host's pre-run invalidation path,
 * checked on registrations before the failure, beside it and after recovery.
 *
 * ```ts
 * runPersistentProcess({files: [importsHelper], ...request}) // → current helper value
 * runPersistentProcess({files: [unrelated], ...request}) // → unrelated passes when the old helper is missing or a directory
 * runPersistentProcess({files: [importsHelper], ...request}) // → restored helper value
 * ```
 * For every receiving sequence, an unavailable cached dependency affects only
 * requests that need it, and restoration runs the current source. Decision by
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves
 * receiving registration, source isolation and errors as in the real CLI.
 *
 * The driver loads a helper, deletes it or replaces it with a directory, runs
 * an independent file, then restores changed bytes. The independent file is
 * also run through the genuine CLI. Inputs predict every test name and status.
 * Omitting the unrelated result calibrates the law. Limits: one helper and two
 * receiving files, missing/directory faults, Node and installed Vitest. Other
 * permission errors and file changes during a receiving run are not exercised.
 */
import { spawnSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
const project = (status: number | null, path: string) => {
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
        (sum, file) =>
          sum +
          file.errors.length +
          file.tests.reduce((n, test) => n + test.errors.length, 0),
        0,
      ),
    tests: report.files.flatMap((file) =>
      file.tests.map(({ name, state }) => ({ name, state })),
    ),
  }
}
oracleProperty({
  id: `self-oracle.host-unreadable`,
  law: {
    statement: `For every receiving sequence, an unavailable cached dependency leaves unrelated requests runnable, and restoration runs the current source.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves receiving registration, source isolation and errors as in the real CLI.`,
    limits: `One helper and two receiving files; missing/directory faults, Node and installed Vitest. Other permission errors and concurrent file changes are not exercised.`,
  },
  histories: {
    enumerated: [`missing`, `directory`],
    states: [`missing`, `directory`],
  },
  reached: (kind) => [kind],
  model: () =>
    [`source 0`, `unrelated`, `source 1`].map((name) => ({
      status: 0,
      errors: 0,
      tests: [{ name, state: `passed` }],
    })),
  driver: async (kind, observe) => {
    const directory = mkdtempSync(
      join(root, `tests`, `self-oracle-unreadable-`),
    )
    const helper = join(directory, `helper.ts`)
    const source = join(directory, `source.test.ts`)
    const unrelated = join(directory, `unrelated.test.ts`)
    try {
      writeFileSync(
        source,
        `import{test}from'vitest';import{value}from'./helper';test('source '+value,()=>{})`,
      )
      writeFileSync(
        unrelated,
        `import{test}from'vitest';test('unrelated',()=>{})`,
      )
      writeFileSync(helper, `export const value=0`)
      for (let index = 0; index < 3; index++) {
        if (index === 1) {
          rmSync(helper)
          if (kind === `directory`) mkdirSync(helper)
        }
        if (index === 2) {
          rmSync(helper, { recursive: true, force: true })
          writeFileSync(helper, `export const value=1`)
        }
        const file = index === 1 ? unrelated : source
        const report = join(directory, `${index}.json`)
        const result = await runPersistentProcess({
          files: [file],
          env: { ...process.env, SELF_ORACLE_REPORT: report },
          report,
          oneProcess: false,
          context: null,
        })
        observe(`request`, project(result.status, report))
        if (index === 1) {
          const referenceReport = join(directory, `cli.json`)
          const reference = spawnSync(
            process.execPath,
            [
              cli,
              `run`,
              `--config=${join(root, `vite.config.ts`)}`,
              `--dir=${directory}`,
              `--coverage.enabled=false`,
              `--typecheck.enabled=false`,
              `--maxWorkers=1`,
              `--reporter=${join(here, `oracle-property-self-oracle-reporter.mjs`)}`,
              unrelated,
            ],
            {
              cwd: root,
              env: { ...process.env, SELF_ORACLE_REPORT: referenceReport },
              encoding: `utf8`,
              timeout: 30_000,
            },
          )
          if (reference.error) throw reference.error
          observe(`cli unrelated`, project(reference.status, referenceReport))
        }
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
  check: (_history, trace, expected) => {
    const requests = trace
      .filter((entry) => entry.checkpoint === `request`)
      .map((entry) => entry.value)
    const reference = trace.find(
      (entry) => entry.checkpoint === `cli unrelated`,
    )
    return trace.length === 4 &&
      JSON.stringify(requests) === JSON.stringify(expected) &&
      JSON.stringify(reference?.value) === JSON.stringify(expected[1])
      ? pass
      : violation(
          `request`,
          `cached unreadable source poisoned a receiving request`,
          `source invalidation`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost unrelated request`,
      history: { enumerated: 0 },
      law: `source invalidation`,
      corrupt: (trace) =>
        trace.filter((entry) => entry.checkpoint !== `cli unrelated`),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime.mjs`],
  timeout: 30_000,
})
