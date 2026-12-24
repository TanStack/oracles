// A Vitest reporter for the oracleProperty self-oracle. It writes every
// file's load errors, its suites' included, and every test's state and
// errors, with their causes (fast-check attaches a property's error as the
// cause of its failure), and the console output each test printed, to the
// file named by SELF_ORACLE_REPORT.
import { appendFileSync, writeFileSync } from 'node:fs'

/**
 * @param {unknown} error
 * @returns {{ name?: string, message?: string, type?: string, cause?: unknown } | undefined}
 */
const serialize = (error) => {
  if (error === undefined) return undefined
  if (!error || typeof error !== `object`) return { message: String(error) }
  const { name, message, type, cause } =
    /** @type {{ name?: string, message?: string, type?: string, cause?: unknown }} */ (
      error
    )
  return { name, message, type, cause: serialize(cause) }
}

export default class SelfOracleReporter {
  /** @type {Map<string, string>} console output by task id */
  console = new Map()
  /** @type {string[]} registration-time warnings */
  warnings = []

  /** @type {string | undefined} receiving destination for the API host */
  destination

  /** @type {string | undefined} raw child output, separate from the JSON report */
  output

  onTestRunStart() {
    this.console.clear()
    this.warnings = []
  }

  /** @param {{ taskId?: string, content: unknown }} log */
  onUserConsoleLog(log) {
    const text = String(log.content)
    const output = this.output ?? process.env.SELF_ORACLE_OUTPUT
    if (output) appendFileSync(output, text)
    else process.stdout.write(text)
    if (String(log.content).includes(`transitional candidate search`))
      this.warnings.push(String(log.content))
    if (log.taskId === undefined) return
    this.console.set(
      log.taskId,
      (this.console.get(log.taskId) ?? ``) + String(log.content),
    )
  }

  /**
   * @param {ReadonlyArray<import('vitest/node').TestModule>} testModules
   * @param {ReadonlyArray<unknown>} unhandledErrors
   */
  onTestRunEnd(testModules, unhandledErrors) {
    const files = testModules.map((module) => ({
      file: module.moduleId,
      // A suite's collection errors count as the file's: a property
      // registered inside a describe fails to load there.
      errors: [
        ...(module.errors?.() ?? []),
        ...[...module.children.allSuites()].flatMap(
          (suite) => suite.errors?.() ?? [],
        ),
      ].map(serialize),
      tests: [...module.children.allTests()].map((test) => ({
        name: test.fullName,
        state: test.result().state,
        errors: (test.result().errors ?? []).map(serialize),
        console: this.console.get(test.id) ?? ``,
      })),
    }))
    writeFileSync(
      this.destination ??
        process.env.SELF_ORACLE_REPORT ??
        `self-oracle-report.json`,
      JSON.stringify({
        files,
        warnings: this.warnings,
        unhandled: (unhandledErrors ?? []).map(serialize),
      }),
    )
  }
}
