/**
 * A first request can fail before Vitest runs any test file. This oracle owns
 * the client's cold failure diagnostics and their handoff through the worker.
 * It checks rejection text, then closes the host without a recovery run.
 *
 * ```ts
 * runPersistentProcess(uncloneableContext) // → Node's clone error with operation and paths
 * runPersistentProcess(conflictingCliOptions) // → Vitest's CLI error with operation and paths
 * runPersistentProcess(invalidPrefix) // → preparation error with operation and test paths
 * ```
 * For every cold failure below, the agent receives operation/path context
 * and available original source evidence; native clone and CLI errors retain
 * their original kind and message. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-23: every host failure appears directly with operation,
 * relevant paths and original thrown evidence, including available stack/cause
 * and explicit missing source information.
 *
 * The driver obtains native reference errors from actual structuredClone and
 * installed Vitest parseCLI, independently of the owned transport. The check
 * compares that evidence and the request's input paths with printable failure
 * output. Invalid prefixes also exercise closing a worker whose runner never
 * loaded. The model predicts an Error with source evidence, not the wording
 * of the private prefix validator. A lost operation calibrates it.
 * Repeated CLI errors compare Node warnings with the native reference sequence,
 * reusing the real-host warning fidelity law from the 2026-12-22 decision.
 * Retaining old worker listeners can add MaxListenersExceededWarning after
 * otherwise identical failures. Limits: four cold fault kinds and one repeated
 * CLI sequence, Node and installed Vitest; no receiving test execution or
 * relative callback order. The other receiving owners cover warm histories.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCLI } from 'vitest/node'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  runPersistentProcess,
  stopPersistentRunner,
} from './oracle-property-self-oracle-runtime-client.js'

type Fault = `clone` | `operator` | `assignment` | `cli`
type ErrorData = { name: string; message: string }
type Input = {
  file: string
  config: string
  references: Array<ErrorData | undefined>
}
type Failure = { text: string; name: string }
const root = dirname(dirname(fileURLToPath(import.meta.url)))
oracleProperty({
  id: `self-oracle.cold-host-failures`,
  law: {
    statement: `For every cold request failure below, printable output retains the operation, relevant config/test paths and original source evidence, with native clone/CLI error kinds, messages and warnings preserved.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: persistent real Vitest preserves receiving errors and warnings; 2026-12-23: every host failure appears directly with operation, relevant paths, original thrown value and available stack/cause, with missing source stated explicitly.`,
    limits: `Cold clone, operator, assignment and CLI faults, including twelve repeated CLI failures, on Node and installed Vitest; native references are independent, private prefix-validator wording is free, warm receiving histories and callback ordering are covered elsewhere.`,
  },
  histories: [
    ...([`clone`, `operator`, `assignment`, `cli`] as const).map((fault) => ({
      fault,
      repeats: 1,
    })),
    { fault: `cli` as const, repeats: 12 },
  ],
  label: ({ fault, repeats }) => `${fault} x${repeats}`,
  model: ({ fault, repeats }: { fault: Fault; repeats: number }) => ({
    preparing: fault === `operator` || fault === `assignment`,
    repeats,
  }),
  driver: async ({ fault, repeats }, observe) => {
    const file = join(root, `tests/not-read-by-cold-host.test.ts`)
    const input: Input = {
      file,
      references: [],
      config:
        fault === `operator` || fault === `assignment`
          ? `unavailable`
          : join(root, `vite.config.ts`),
    }
    const uncloneable = {
      uncloneableHostInput: function uncloneableHostInput() {},
    }
    // Node's observable warnings are compared with the same native reference
    // sequence. No listener-count or internal storage invariant is imposed.
    const warnings: { reference: Array<ErrorData>; actual: Array<ErrorData> } =
      { reference: [], actual: [] }
    let phase: keyof typeof warnings = `reference`
    const warning = (value: Error) =>
      warnings[phase].push({ name: value.name, message: value.message })
    process.on(`warning`, warning)
    try {
      for (let at = 0; at < repeats; at++) {
        let reference: ErrorData | undefined
        try {
          if (fault === `clone`) structuredClone(uncloneable)
          if (fault === `cli`)
            parseCLI([`vitest`, `run`, `--api=x`, `--api.port=1`])
        } catch (error) {
          reference = {
            name: (error as Error).name,
            message: (error as Error).message,
          }
        }
        input.references.push(reference)
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
      observe(`input`, input)
      phase = `actual`
      for (let at = 0; at < repeats; at++) {
        try {
          await runPersistentProcess({
            files: [file],
            env: { ...process.env },
            report: `unused`,
            oneProcess: false,
            context: fault === `clone` ? uncloneable : null,
            shellHead:
              fault === `operator`
                ? `A=x; echo invalid`
                : fault === `assignment`
                  ? `echo invalid`
                  : ``,
            shellTail: fault === `cli` ? `--api=x --api.port=1` : ``,
          })
          observe(`unexpected result`, true)
        } catch (error) {
          // Outer caller frames differ between history and determinism units;
          // keep the original client frames in the directly printable text.
          observe(`failure`, {
            name: (error as Error).name,
            text: String(error).replace(
              /\n\s+at(?![^\n]*oracle-property-self-oracle-runtime-client\.ts:)[^\n]*/g,
              ``,
            ),
          })
        }
      }
    } finally {
      try {
        await stopPersistentRunner()
      } catch (error) {
        observe(`cleanup error`, String(error))
      }
      await new Promise<void>((resolve) => setImmediate(resolve))
      process.off(`warning`, warning)
      observe(`warnings`, warnings)
    }
  },
  check: (_fault, trace, expected) => {
    const input = trace[0]?.value as Input | undefined
    const warnings = trace[trace.length - 1]?.value as
      { reference: Array<ErrorData>; actual: Array<ErrorData> } | undefined
    const failures = trace.slice(1, -1)
    return trace.length === expected.repeats + 2 &&
      trace[0]?.checkpoint === `input` &&
      trace[trace.length - 1]?.checkpoint === `warnings` &&
      JSON.stringify(warnings?.actual) ===
        JSON.stringify(warnings?.reference) &&
      failures.every((entry, at) => {
        const failure = entry.value as Failure
        const reference = input?.references[at]
        return (
          entry.checkpoint === `failure` &&
          [`run receiving tests`, input!.file, input!.config].every((value) =>
            failure.text.includes(value),
          ) &&
          (expected.preparing
            ? failure.text.includes(
                `oracle-property-self-oracle-runtime-client.ts:`,
              )
            : reference !== undefined &&
              failure.name === reference.name &&
              failure.text.includes(reference.message))
        )
      })
      ? pass
      : violation(
          `failure`,
          `cold host failure lost context, original evidence or native warnings`,
          `cold failure diagnostics`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost failure operation`,
      history: { enumerated: 0 },
      law: `cold failure diagnostics`,
      corrupt: (trace) =>
        trace.map((entry) =>
          entry.checkpoint === `failure`
            ? {
                ...entry,
                value: {
                  ...(entry.value as Failure),
                  text: (entry.value as Failure).text.replaceAll(
                    `run receiving tests`,
                    `unknown operation`,
                  ),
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
})
