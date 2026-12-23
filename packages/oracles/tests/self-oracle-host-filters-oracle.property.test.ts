/**
 * Positional filename filters select the union of their matching receiving
 * files. This oracle owns selection in the persistent real Vitest host,
 * checked on the reported test names and run status.
 *
 * ```ts
 * runPersistentProcess({...request, shellTail: 'alpha beta'}) // → alpha and beta run
 * runPersistentProcess({...request, shellTail: ''}) // → every supplied file runs
 * ```
 * For every receiving request, each file matching any positional filter runs
 * once; an empty filter list selects all supplied files. Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-22: the persistent real Vitest host
 * preserves filtering. The genuine CLI supplies the receiving reference.
 *
 * The histories vary empty, single, disjoint and absent matches among three
 * authored files. The checkout's name cannot select unrelated files. The
 * model predicts the union from the input names. Both
 * entry points receive the same files and filters; the driver records their
 * names, states, errors and status. Losing one selected file calibrates the
 * law. Limits: substring filename filters, Node and installed Vitest; test-name
 * expressions and other CLI options have separate owners.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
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
const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`
const names = [`alpha`, `beta`, `gamma`]
type Seen = {
  status: number | null
  files: Array<{ file: string; tests: Array<{ name: string; state: string }> }>
  errors: number
}
const project = (status: number | null, path: string): Seen => {
  const report = JSON.parse(readFileSync(path, `utf8`)) as {
    files: Array<{
      file: string
      errors: Array<unknown>
      tests: Array<{ name: string; state: string; errors: Array<unknown> }>
    }>
    unhandled: Array<unknown>
  }
  return {
    status,
    files: report.files
      .map((file) => ({
        file: basename(file.file),
        tests: file.tests.map(({ name, state }) => ({ name, state })),
      }))
      .sort((a, b) => a.file.localeCompare(b.file)),
    errors:
      report.unhandled.length +
      report.files.reduce(
        (total, file) =>
          total +
          file.errors.length +
          file.tests.reduce((count, test) => count + test.errors.length, 0),
        0,
      ),
  }
}
oracleProperty({
  id: `self-oracle.host-filters`,
  law: {
    statement: `For every supplied receiving file list, positional filename filters select the union of their matches, with every file selected when no filter is supplied, as in the genuine Vitest CLI.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves filtering.`,
    limits: `Three files and empty, single, disjoint or absent substring matches; Node, installed Vitest and normal worker isolation.`,
  },
  histories: [[], [`alpha`], [`alpha`, `beta`], [`absent`], [basename(root)]],
  label: (filters) => `filename filters ${JSON.stringify(filters)}`,
  model: (filters): Seen => {
    const selected = new Set(
      filters.length === 0
        ? names
        : filters.flatMap((filter) =>
            names.filter((name) => name.includes(filter)),
          ),
    )
    return {
      status: selected.size === 0 ? 1 : 0,
      files: names
        .filter((name) => selected.has(name))
        .map((name) => ({
          file: `${name}.test.ts`,
          tests: [{ name, state: `passed` }],
        })),
      errors: 0,
    }
  },
  driver: async (filters, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-filters-`))
    try {
      const files = names.map((name) => {
        const file = join(directory, `${name}.test.ts`)
        writeFileSync(
          file,
          `import {test} from 'vitest';test('${name}',()=>{})`,
        )
        return file
      })
      const report = join(directory, `persistent.json`)
      const result = await runPersistentProcess({
        files,
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        shellTail: filters.map(quote).join(` `),
        oneProcess: false,
        context: null,
      })
      observe(`persistent`, project(result.status, report))
      const referenceReport = join(directory, `cli.json`)
      const reference = spawnSync(
        process.execPath,
        [
          cli,
          `run`,
          `--config=${join(root, `vite.config.ts`)}`,
          `--coverage.enabled=false`,
          `--typecheck.enabled=false`,
          `--maxWorkers=1`,
          `--reporter=${join(here, `oracle-property-self-oracle-reporter.mjs`)}`,
          `--dir=${directory}`,
          ...filters,
        ],
        {
          cwd: root,
          env: { ...process.env, SELF_ORACLE_REPORT: referenceReport },
          encoding: `utf8`,
          timeout: 30_000,
        },
      )
      if (reference.error) throw reference.error
      observe(`cli`, project(reference.status, referenceReport))
    } catch (error) {
      observe(`error`, String(error).replaceAll(directory, `<request>`))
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
    trace.length === 2 &&
    trace[0]?.checkpoint === `persistent` &&
    trace[1]?.checkpoint === `cli` &&
    trace.every(
      ({ value }) => JSON.stringify(value) === JSON.stringify(expected),
    )
      ? pass
      : violation(
          `selected`,
          `filename selection disagrees with the receiving CLI`,
          `filename filtering`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a lost disjoint match`,
      history: { enumerated: 2 },
      law: `filename filtering`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: {
            ...(entry.value as Seen),
            files: (entry.value as Seen).files.slice(0, 1),
          },
        })),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime.mjs`],
  timeout: 30_000,
})
