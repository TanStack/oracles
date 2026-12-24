/**
 * A reused host must attribute its own work to the current owning task. This
 * oracle owns the client's native-scope handoff, checked by a real Vitest
 * global setup reading its host worker's immutable bootstrap context.
 *
 * ```ts
 * runPersistentProcess(firstOwnerRequest) // → host bootstrap names the first caller
 * runPersistentProcess(nextOwnerRequest) // → host bootstrap names the next caller
 * ```
 * The shared actor warms before the tests and lives for this file, as in the
 * framework suite. Each selected test gets that starting actor; no earlier
 * history is needed to create it. Between
 * owning tasks its next request must bind the current native owner, even when
 * receiving files and source contexts remain ordinary. A stale host can run a
 * test successfully while charging native calls to the preceding test.
 *
 * For every receiving request, host bootstrap ownership agrees with the
 * caller's actual native context. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: persistent real Vitest preserves source isolation
 * and mutation ownership. Native-runtime supplies the trusted caller input;
 * the owned client decides whether its actor can be reused.
 *
 * The driver reads, never modifies, the real caller context and observes a
 * global setup's bootstrap task and registered receiving result. Native task
 * ids are renamed relative to the actual caller, preserving identity without
 * exposing process/thread/log ids as deterministic output. Temporary
 * files belong to each drive; afterAll releases the file-owned actor. A stale
 * task calibrates the check. Limits: two authored receiving labels and actual
 * native task transitions; absent native metadata is accepted in ordinary
 * runs but cannot be manufactured inside an owning gap-check task.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll } from 'vitest'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import nativeRuntime from '../oracle-gaps/native-runtime.cjs'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const nativePath = fileURLToPath(
  new URL(`../oracle-gaps/native-runtime.cjs`, import.meta.url),
)
beforeAll(async () => {
  // The starting actor belongs to the file's real background context. A gap
  // check that selects only one named case still creates this same premise.
  const directory = mkdtempSync(
    join(root, `tests`, `self-oracle-bootstrap-start-`),
  )
  const report = join(directory, `report.json`)
  try {
    await runPersistentProcess({
      files: [],
      env: { ...process.env, SELF_ORACLE_REPORT: report },
      report,
      oneProcess: false,
      context: null,
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
afterAll(stopPersistentRunner)
type Input = { task: string | null }
type Seen = {
  task: string | null
  status: number | null
  tests: Array<{ name: string; state: string }>
  errors: number
}
oracleProperty({
  id: `self-oracle.host-bootstrap-owner`,
  law: {
    statement: `For every receiving request, the host worker's native bootstrap attributes its work to the caller's actual current owning task.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use persistent real Vitest with source isolation and mutation ownership.`,
    limits: `Two receiving labels, Node, installed Vitest and actual native task transitions. Metadata absence is accepted outside a gap check and is not fabricated within an owning task.`,
  },
  histories: [`first`, `next`],
  label: (label) => label,
  model: (label) => ({
    tests: [{ name: `receiving ${label}`, state: `passed` }],
    status: 0,
    errors: 0,
  }),
  driver: async (label, observe) => {
    const directory = mkdtempSync(join(root, `tests`, `self-oracle-bootstrap-`))
    const file = join(directory, `receiving.test.ts`)
    const setup = join(directory, `setup.mjs`)
    const bootstrap = join(directory, `bootstrap.json`)
    const report = join(directory, `report.json`)
    try {
      const context = nativeRuntime.contextFor(undefined) as
        { task?: string | null } | undefined
      // Native task ids contain process/thread/log identities. Rename the
      // actual caller consistently; retain the distinction from every other
      // owner without making those incidental ids part of determinism.
      const taskName = (value: string | null | undefined) =>
        value == null
          ? null
          : value === context?.task
            ? `current owner`
            : `other owner`
      observe(`input`, { task: taskName(context?.task) })
      writeFileSync(
        file,
        `import{test}from'vitest';test(${JSON.stringify(`receiving ${label}`)},()=>{})`,
      )
      writeFileSync(
        setup,
        `import{writeFileSync}from'node:fs';import native from ${JSON.stringify(nativePath)};export default()=>writeFileSync(${JSON.stringify(bootstrap)},JSON.stringify({task:native.contextFor(undefined)?.task??null}))`,
      )
      const result = await runPersistentProcess({
        files: [file],
        env: { ...process.env, SELF_ORACLE_REPORT: report },
        report,
        oneProcess: false,
        context: null,
        shellTail: `--globalSetup '${setup}'`,
      })
      const received = JSON.parse(readFileSync(report, `utf8`)) as {
        files: Array<{
          errors: Array<unknown>
          tests: Array<{ name: string; state: string; errors: Array<unknown> }>
        }>
        unhandled: Array<unknown>
      }
      const task = JSON.parse(readFileSync(bootstrap, `utf8`)) as Input
      observe(`received`, {
        task: taskName(task.task),
        status: result.status,
        tests: received.files.flatMap((module) =>
          module.tests.map(({ name, state }) => ({ name, state })),
        ),
        errors:
          received.unhandled.length +
          received.files.reduce(
            (sum, module) =>
              sum +
              module.errors.length +
              module.tests.reduce((n, test) => n + test.errors.length, 0),
            0,
          ),
      })
    } catch (error) {
      observe(`driver error`, String(error))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const input = trace[0]?.value as Input | undefined
    const actual = trace[1]?.value as Seen | undefined
    return trace.length === 2 &&
      trace[0]?.checkpoint === `input` &&
      trace[1]?.checkpoint === `received` &&
      actual?.task === input?.task &&
      actual?.status === expected.status &&
      actual.errors === expected.errors &&
      JSON.stringify(actual.tests) === JSON.stringify(expected.tests)
      ? pass
      : violation(
          `received`,
          `host bootstrap retained another task's native ownership`,
          `bootstrap ownership`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject stale host ownership`,
      history: { enumerated: 0 },
      law: `bootstrap ownership`,
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === `received`
            ? {
                ...entry,
                value: {
                  ...(entry.value as Seen),
                  task: `stale:${(entry.value as Seen).task}`,
                },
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
