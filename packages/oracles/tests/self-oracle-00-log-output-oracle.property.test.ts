/**
 * The receiving reporter retains every console message separately from JSON
 * task attribution. This oracle owns its raw output effect, including messages
 * before tests have task ids and the standalone stdout destination.
 *
 * ```ts
 * reporter.onUserConsoleLog({ content: 'before test' }) // → raw output retains the message
 * reporter.onUserConsoleLog({ taskId: 'test', content: 'inside test' }) // → raw output retains this message too
 * ```
 * For every authored event sequence, raw output contains each message once in
 * order regardless of its task id. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: retain every child console message in
 * test-output.log, including messages outside tests. Buffering is free.
 *
 * The model joins supplied text. The driver calls the real reporter with an
 * instance output path, its environment fallback or its standalone stdout
 * fallback, and observes the file bytes or stdout write arguments. A missing
 * message calibrates the check. The real-host and real-CLI log witnesses
 * independently cover the full forwarding path into the gap output file.
 * Limits: finite task-id and primitive-content witnesses; the stdout port
 * records write arguments synchronously and does not model OS buffering.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import SelfOracleReporter from './oracle-property-self-oracle-reporter.mjs'

const events = [
  { content: `outside\n` },
  { taskId: `file-id`, content: `module\n` },
  { taskId: `test-id`, content: `inside\n` },
  { content: 0 },
  { taskId: `test-id`, content: null },
]
oracleProperty({
  id: `self-oracle.log-output`,
  law: {
    statement: `For every authored console sequence, the reporter emits each message once in order independently of its task id.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: retain every child console message in test-output.log, including messages outside tests; buffering remains an implementation choice.`,
    limits: `Three destination routes, finite task ids and primitive contents; stdout is observed at its synchronous write port, with real CLI and API witnesses covering file forwarding.`,
  },
  histories: [`instance`, `environment`, `stdout`] as const,
  label: (destination) => destination,
  model: () => events.map((event) => String(event.content)).join(``),
  driver: (destination, observe) => {
    const directory = mkdtempSync(join(tmpdir(), `self-oracle-output-`))
    const file = join(directory, `output.log`)
    const previousOutput = process.env.SELF_ORACLE_OUTPUT
    const originalWrite = process.stdout.write
    let captured = ``
    try {
      delete process.env.SELF_ORACLE_OUTPUT
      const reporter = new SelfOracleReporter()
      if (destination === `instance`) {
        reporter.output = file
        process.env.SELF_ORACLE_OUTPUT = join(directory, `unused.log`)
      } else if (destination === `environment`)
        process.env.SELF_ORACLE_OUTPUT = file
      else
        process.stdout.write = (chunk: unknown) => {
          captured += String(chunk)
          return true
        }
      reporter.onTestRunStart()
      for (const event of events) reporter.onUserConsoleLog(event)
      observe(
        `raw output`,
        destination === `stdout` ? captured : readFileSync(file, `utf8`),
      )
    } catch (error) {
      observe(`output error`, String(error))
    } finally {
      process.stdout.write = originalWrite
      if (previousOutput === undefined) delete process.env.SELF_ORACLE_OUTPUT
      else process.env.SELF_ORACLE_OUTPUT = previousOutput
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    trace.length === 1 &&
    trace[0]?.checkpoint === `raw output` &&
    trace[0].value === expected
      ? pass
      : violation(
          `raw output`,
          `reporter lost or duplicated raw console text`,
          `log retention`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a missing message`,
      history: { enumerated: 0 },
      law: `log retention`,
      corrupt: (trace) => [
        { ...trace[0]!, value: String(trace[0]!.value).slice(1) },
      ],
    },
  ],
  owns: [`tests/oracle-property-self-oracle-reporter.mjs`],
})
