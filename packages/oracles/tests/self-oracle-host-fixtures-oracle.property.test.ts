/**
 * Global fixtures belong to each receiving request. This oracle owns the
 * persistent host's setup, failure and teardown handoff, checked after every
 * request settles, including repeated failures under an unchanged config.
 *
 * ```ts
 * runPersistentProcess(withPassingSetup) // → setup, test, teardown
 * runPersistentProcess(withThrowingSetup) // → setup failure on every attempt
 * ```
 * For every receiving sequence, setup and teardown have the same observable
 * lifecycle as separate real Vitest CLI requests. Decision by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves receiving
 * registration, errors and timing-dependent outcomes.
 *
 * A setup appends its arrival to a file, then either throws or returns a
 * teardown. The test appends its own arrival. Inputs predict the ordered
 * events; the model never reads Vitest's fixture state. The same request is
 * repeated with a fixed report path, so report routing cannot force fresh
 * sessions. Each history also has a real CLI receiving witness. A missing
 * teardown calibrates the law. Limits: Node, installed Vitest, one global
 * setup and two or three sequential requests; concurrent fixtures and
 * nonterminating hooks remain separate lifecycle questions.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
type Seen = { failed: boolean; events: Array<string> }
oracleProperty({
  id: `self-oracle.host-fixtures`,
  law: {
    statement: `For every receiving request, global setup, test execution and teardown preserve the observable lifecycle and failures of a fresh real Vitest CLI, including retries of an unchanged failed setup.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves receiving registration, errors and timing-dependent outcomes.`,
    limits: `Node, installed Vitest, one global setup, and two or three sequential requests; nonterminating hooks and concurrent fixtures are not exercised.`,
  },
  histories: {
    enumerated: [
      { throws: false, expression: `undefined`, attempts: 2 },
      { throws: true, expression: `null`, attempts: 2 },
      {
        throws: true,
        expression: `new Error('fixture unavailable')`,
        attempts: 3,
      },
    ],
    states: [`successful fixture`, `failed fixture`, `retry`],
  },
  reached: (history) => [
    history.throws ? `failed fixture` : `successful fixture`,
    ...(history.attempts > 1 ? [`retry`] : []),
  ],
  label: (history) =>
    `${history.attempts} fixture requests, ${history.expression}`,
  model: (history): Seen => ({
    failed: history.throws,
    events: history.throws ? [`setup`] : [`setup`, `test`, `teardown`],
  }),
  driver: async (history, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-fixtures-`))
    const file = join(directory, `receiving.test.ts`)
    const config = join(directory, `config.mjs`)
    const setup = join(directory, `setup.mjs`)
    const log = join(directory, `fixture.log`)
    const report = join(directory, `report.json`)
    const env = { ...process.env, SELF_ORACLE_REPORT: report }
    const events = () =>
      existsSync(log) ? readFileSync(log, `utf8`).trim().split(`\n`) : []
    try {
      writeFileSync(
        config,
        `export default{test:{dir:${JSON.stringify(directory)},globalSetup:[${JSON.stringify(setup)}]}}`,
      )
      writeFileSync(
        setup,
        `import{appendFileSync}from'node:fs';export default()=>{appendFileSync(${JSON.stringify(log)},'setup\\n');${history.throws ? `throw ${history.expression}` : `return()=>appendFileSync(${JSON.stringify(log)},'teardown\\n')`}}`,
      )
      writeFileSync(
        file,
        `import{test}from'vitest';import{appendFileSync}from'node:fs';test('receiving',()=>appendFileSync(${JSON.stringify(log)},'test\\n'))`,
      )
      for (let attempt = 0; attempt < history.attempts; attempt++) {
        rmSync(log, { force: true })
        let failed: boolean
        try {
          const result = await runPersistentProcess({
            files: [file],
            env,
            report,
            oneProcess: false,
            context: null,
            shellTail: `--config '${config.replace(/'/g, `'\\''`)}'`,
          })
          failed = result.status !== 0
        } catch {
          failed = true
        }
        observe(`persistent`, { failed, events: events() })
      }
      rmSync(log, { force: true })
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
        { cwd: root, env, encoding: `utf8`, timeout: 30_000 },
      )
      if (reference.error) throw reference.error
      observe(`cli`, { failed: reference.status !== 0, events: events() })
    } finally {
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (history, trace, expected) =>
    trace.length === history.attempts + 1 &&
    trace.every(
      (entry, index) =>
        entry.checkpoint ===
          (index === history.attempts ? `cli` : `persistent`) &&
        JSON.stringify(entry.value) === JSON.stringify(expected),
    )
      ? pass
      : violation(
          `request`,
          `fixture lifecycle differed`,
          `fixture lifecycle`,
          {
            actual: trace,
            expected,
          },
        ),
  calibrations: [
    {
      name: `reject an omitted teardown`,
      history: { enumerated: 0 },
      law: `fixture lifecycle`,
      corrupt: (trace) =>
        trace.map((entry, index) =>
          index === 0
            ? { ...entry, value: { failed: false, events: [`setup`, `test`] } }
            : entry,
        ),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-runtime.mjs`],
  timeout: 30_000,
})
