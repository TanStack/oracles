/**
 * The self-oracle reporter preserves receiving errors and test output as data.
 * This small owner runs before compound host owners, so its comparisons can
 * judge a reporter mutant within the gap runner's shared ten-second allowance.
 * It owns the report written at each run end, including nested causes,
 * collection errors, test states and per-test console output. A new run must
 * not inherit the previous run's console or registration warnings.
 *
 * ```ts
 * reporter.onTestRunEnd(modules, errors) // → one report with every module, test and error
 * reporter.onTestRunStart() // → the next report has only this run's output
 * ```
 * For every receiving report plan, error messages, names, types and causes
 * survive and unrelated Error fields do not. Module and suite collection
 * errors remain separate from test errors and unhandled errors. Each test
 * receives only its own console; registration warnings have no task owner.
 * Authority: Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22:
 * use a persistent real Vitest host preserving registration and errors.
 *
 * The model starts with the planned report data. The driver supplies Error
 * objects with extra fields and Vitest-shaped module objects, then reads the
 * actual JSON file. It runs the same reporter twice with different messages
 * to distinguish retained state from current output. Corrupting an error's
 * cause calibrates the comparison. The independent real CLI witness checks
 * that installed Vitest supplies these reporter methods and fields.
 * Limits: two runs, one module and suite, two tests, two-level Error causes,
 * and finite primitive/missing error witnesses. No stacks or Error identity
 * are promised by this data report.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import SelfOracleReporter from './oracle-property-self-oracle-reporter.mjs'

type ErrorPlan = {
  name: string
  message: string
  type: string
  cause: string
}
type History = { errors: Array<ErrorPlan>; output: [string, string] }
const errorPlan = fc.record({
  name: fc.string({ maxLength: 12 }),
  message: fc.string({ maxLength: 24 }),
  type: fc.constantFrom(`Unhandled Rejection`, `Uncaught Exception`, ``),
  cause: fc.string({ maxLength: 24 }),
})
const arbitrary = fc.record({
  errors: fc.array(errorPlan, { minLength: 2, maxLength: 2 }),
  output: fc.tuple(fc.string({ maxLength: 12 }), fc.string({ maxLength: 12 })),
})
const canonicalError = (error: ErrorPlan) => ({
  name: error.name,
  message: error.message,
  type: error.type,
  cause: { name: `Error`, message: error.cause },
})
const model = ({ errors, output }: History) =>
  output.map((text, index) => ({
    files: [
      {
        file: `receiving.test.ts`,
        errors: [canonicalError(errors[index]!), { message: `suite error` }],
        tests: [
          {
            name: `receiving > failed`,
            state: `failed`,
            errors: [canonicalError(errors[1 - index]!)],
            console: text + text,
          },
          {
            name: `receiving > future`,
            state: `pending`,
            errors: [],
            console: ``,
          },
        ],
      },
    ],
    warnings: [`transitional candidate search: ${text}`],
    unhandled: [
      canonicalError(errors[index]!),
      null,
      { message: `null` },
      { message: `0` },
    ],
  }))

oracleProperty({
  id: `self-oracle.reporter`,
  law: {
    statement: `For every receiving report plan, each run preserves module/test errors, test states, unhandled errors and task console, and resets prior output and warnings.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: use a persistent real Vitest host preserving registration and errors.`,
    limits: `Two reports, one module and suite, two tests, two-level Error causes, finite primitive and missing errors; no stacks or object identity.`,
  },
  histories: {
    arbitrary,
    runs: 50,
    fixedSeeds: [20261222],
    states: [`changed output`],
    constructed: [
      {
        name: `changed output`,
        enters: [`changed output`],
        build: (base: History): History => ({
          ...base,
          output: [`old`, `new`],
        }),
      },
    ],
  },
  model,
  reached: ({ output }) => (output[0] !== output[1] ? [`changed output`] : []),
  driver: (history, observe) => {
    const directory = mkdtempSync(join(tmpdir(), `self-oracle-reporter-`))
    const report = join(directory, `report.json`)
    const actual: Array<unknown> = []
    try {
      const reporter = new SelfOracleReporter()
      reporter.destination = report
      const error = (plan: ErrorPlan) =>
        Object.assign(
          new Error(plan.message, { cause: new Error(plan.cause) }),
          {
            name: plan.name,
            type: plan.type,
            privateDetail: `do not serialize`,
          },
        )
      for (const [index, text] of history.output.entries()) {
        reporter.onUserConsoleLog({ taskId: `failed`, content: `stale` })
        reporter.onUserConsoleLog({
          content: `transitional candidate search: stale`,
        })
        reporter.onTestRunStart()
        reporter.onUserConsoleLog({ content: `unattributed output` })
        reporter.onUserConsoleLog({
          content: `transitional candidate search: ${text}`,
        })
        reporter.onUserConsoleLog({ taskId: `failed`, content: text })
        reporter.onUserConsoleLog({ taskId: `failed`, content: text })
        reporter.onUserConsoleLog({
          taskId: `another task`,
          content: `not this test`,
        })
        const modules = [
          {
            moduleId: `receiving.test.ts`,
            errors: () => [error(history.errors[index]!)],
            children: {
              allSuites: () => [{ errors: () => [`suite error`] }],
              allTests: () => [
                {
                  id: `failed`,
                  fullName: `receiving > failed`,
                  result: () => ({
                    state: `failed`,
                    errors: [error(history.errors[1 - index]!)],
                  }),
                },
                {
                  id: `future`,
                  fullName: `receiving > future`,
                  result: () => ({ state: `pending` }),
                },
              ],
            },
          },
        ]
        reporter.onTestRunEnd(
          modules as unknown as Parameters<typeof reporter.onTestRunEnd>[0],
          [error(history.errors[index]!), undefined, null, 0],
        )
        actual.push(JSON.parse(readFileSync(report, `utf8`)))
      }
      observe(`reports`, actual)
    } catch (error) {
      observe(`error`, String(error))
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    trace.length === 1 &&
    trace[0]!.checkpoint === `reports` &&
    JSON.stringify(trace[0]!.value) === JSON.stringify(expected)
      ? pass
      : violation(
          `reports`,
          `receiving report lost or retained data`,
          `receiving report`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a lost nested cause`,
      history: { constructed: `changed output` },
      law: `receiving report`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        const reports = altered[0]!.value as ReturnType<typeof model>
        reports[0]!.files[0]!.tests[0]!.errors[0]!.cause.message += `!`
        return altered
      },
    },
  ],
  owns: [`tests/oracle-property-self-oracle-reporter.mjs`],
})
