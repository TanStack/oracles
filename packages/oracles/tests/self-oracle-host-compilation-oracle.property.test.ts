/**
 * The real Vitest host refreshes changed receiving files and imported helpers, retaining the
 * transforms of unchanged files. This oracle owns its compilation work:
 * repeating a request spends no additional transform of that file.
 *
 * ```ts
 * runPersistentProcess({ files: [file], env, oneProcess: false }) // → first version, one transform
 * runPersistentProcess({ files: [file], env, oneProcess: false }) // → unchanged version, still one transform
 * runPersistentProcess({ files: [file], env, oneProcess: false }) // → changed bytes, one additional transform
 * ```
 * For every receiving version sequence, the file is transformed at its first
 * request and after a source change, and never on an unchanged request.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: compile unchanged
 * source once per real Vitest session. The separate host receiving oracle
 * compares changed registrations with the genuine CLI.
 *
 * The model counts changes in the supplied version sequence. The driver
 * rewrites a TypeScript test or its imported helper, runs it through the real host, and records
 * the Vite transform hook's count after each successful one-test run. The
 * repeated and restored versions exercise both cache reuse and invalidation.
 * An extra transform of an unchanged version calibrates the check.
 * Limits: five requests, three source transitions for each of a test and an imported helper, installed Vitest's Node
 * environment and its normal worker isolation. This is a deterministic
 * transform budget; a process timeout is not its verdict.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'

type Seen = {
  counts: Array<number | undefined>
  states: Array<{
    status: number | null
    files: number
    errors: number
    tests: number
    names: Array<string>
  }>
  error?: string
}
const root = dirname(dirname(fileURLToPath(import.meta.url)))
oracleProperty({
  id: `self-oracle.host-compilation`,
  law: {
    statement: `For every receiving version sequence, the file is transformed once at its first request or source change, and zero additional times on an unchanged request.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: compile unchanged source once per real Vitest session.`,
    limits: `Five requests and three source transitions for a test file or its imported helper, the installed Vitest Node host and normal worker isolation; counts the Vite transform hook, not elapsed time.`,
  },
  histories: [
    { versions: [0, 0, 1, 1, 0], imported: false },
    { versions: [0, 0, 1, 1, 0], imported: true },
  ],
  label: ({ imported }) =>
    imported
      ? `repeated and restored imported helper`
      : `repeated and restored source`,
  model: ({ versions }) => ({
    names: versions.map((version) => `version ${version}`),
    counts: versions.map(
      (_, at) =>
        versions
          .slice(0, at + 1)
          .filter(
            (value, index) => index === 0 || value !== versions[index - 1],
          ).length,
    ),
  }),
  driver: async ({ versions, imported }, observe) => {
    const directory = mkdtempSync(
      join(root, `tests`, `self-oracle-compilation-`),
    )
    const file = join(directory, `version.test.ts`)
    const subject = imported ? join(directory, `helper.ts`) : file
    const seen: Seen = { counts: [], states: [] }
    try {
      if (imported)
        writeFileSync(
          file,
          `import {test} from 'vitest';import {version} from './helper';test('version '+version,()=>{})`,
        )
      for (const [index, version] of versions.entries()) {
        writeFileSync(
          subject,
          imported
            ? `export const version:number=${version}`
            : `import {test} from 'vitest';const version:number=${version};test('version '+version,()=>{})`,
        )
        const report = join(directory, `${index}.json`)
        const result = await runPersistentProcess({
          files: [file],
          env: {
            ...Object.fromEntries(
              index % 2 === 0
                ? Object.entries(process.env)
                : Object.entries(process.env).reverse(),
            ),
            SELF_ORACLE_REPORT: report,
          },
          report,
          oneProcess: false,
        })
        const actual = JSON.parse(readFileSync(report, `utf8`)) as {
          files: Array<{
            errors: Array<unknown>
            tests: Array<{ name: string }>
          }>
          unhandled: Array<unknown>
        }
        seen.counts.push(result.transforms[normalizePath(subject)])
        seen.states.push({
          status: result.status,
          files: actual.files.length,
          errors:
            actual.unhandled.length +
            actual.files.reduce((sum, module) => sum + module.errors.length, 0),
          tests: actual.files.reduce(
            (sum, module) => sum + module.tests.length,
            0,
          ),
          names: actual.files.flatMap((module) =>
            module.tests.map((test) => test.name),
          ),
        })
      }
    } catch (error) {
      seen.error = String(error)
    } finally {
      try {
        await stopPersistentRunner()
      } catch (error) {
        seen.error = String(error)
      }
      rmSync(directory, { recursive: true, force: true })
    }
    observe(`compiled`, seen)
  },
  check: (_history, trace, expected) => {
    const actual = trace.find(({ checkpoint }) => checkpoint === `compiled`)
      ?.value as Seen | undefined
    return actual &&
      !actual.error &&
      actual.states.length === expected.counts.length &&
      actual.states.every(
        ({ status, files, errors, tests, names }, index) =>
          status === 0 &&
          files === 1 &&
          errors === 0 &&
          tests === 1 &&
          names.length === 1 &&
          names[0] === expected.names[index],
      ) &&
      JSON.stringify(actual.counts) === JSON.stringify(expected.counts)
      ? pass
      : violation(
          `compiled`,
          `receiving transforms did not follow source versions`,
          `compilation budget`,
          { actual, expected },
        )
  },
  calibrations: [
    {
      name: `reject recompiling unchanged source`,
      history: { enumerated: 0 },
      law: `compilation budget`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[0]!.value as Seen).counts[1]!++
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
})
