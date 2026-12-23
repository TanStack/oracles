/**
 * Host failures tell the agent which receiving operation failed and retain
 * the original evidence. This oracle owns the worker/client rejection path,
 * checked on the directly printable failure received by its caller.
 *
 * ```ts
 * runPersistentProcess(setupThrowingNull) // → operation, config/test paths, null, explicit missing source
 * runPersistentProcess(setupThrowingErrorWithCause) // → operation, paths, original stack and cause
 * ```
 * Why does a failure at the client relay not identify the failing setup?
 * The request supplies context; the thrown value supplies source evidence.
 * A primitive supplies no stack, so the diagnostic must say that instead of
 * substituting the relay's location. Nested causes are evidence too.
 *
 * For every host failure, directly printable output retains the operation,
 * relevant config/test paths and original thrown value, including original
 * stack and cause when available and explicit missing source information.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: every host failure
 * appears directly in the agent's failure output with that evidence.
 *
 * The model predicts evidence from authored setup throws and invalid request
 * prefixes. The driver writes real global setups, awaits the real host
 * rejection and records String(error).
 * It never uses a reconstructed Error stack as reference evidence. A dropped
 * diagnostic calibrates the check; the transport oracle keeps the nearby clean
 * recovery. Formatting and primitive rejection identity are free. Limits:
 * installed Vitest, Node, setup and preparation failures; the pure oracle covers
 * other operation contexts without launching additional receiving workers.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { normalizePath } from 'vite'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import type { stopPersistentRunner } from './oracle-property-self-oracle-runtime-client.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const histories = [
  { expression: `null`, evidence: [`null`], source: false },
  { expression: `undefined`, evidence: [`undefined`], source: false },
  {
    expression: `'setup unavailable'`,
    evidence: [`setup unavailable`],
    source: false,
  },
  {
    expression: `new Error('database unavailable', {cause: new Error('connection refused', {cause: 'socket closed'})})`,
    evidence: [
      `Error: database unavailable`,
      `Error: connection refused`,
      `socket closed`,
    ],
    source: true,
  },
  {
    expression: `({reason: 'setup object', retry: 3})`,
    evidence: [`reason`, `setup object`, `retry`, `3`],
    source: false,
  },
  {
    expression: `null`,
    command: { head: `A=x; echo invalid`, tail: `` },
    evidence: [`the synthetic shell command contains an operator`],
    source: true,
  },
  {
    expression: `null`,
    command: { head: `echo invalid`, tail: `` },
    evidence: [`the synthetic environment word is not an assignment`],
    source: true,
  },
]
oracleProperty({
  id: `self-oracle.host-diagnostics`,
  law: {
    statement: `For every host failure, directly printable output includes the operation, relevant config/test paths and original thrown value, retaining original stack and cause when available and stating missing source information explicitly.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: every host failure appears directly in the agent's failure output with the operation, relevant config/test paths and original thrown value; original stack and cause are retained when available and missing source information is stated explicitly.`,
    limits: `Real receiving global-setup and request-preparation failures on installed Vitest and Node; formatting and rejection-value identity are free. Other operation contexts are covered by the pure diagnostic oracle.`,
  },
  histories,
  label: (history) =>
    history.command !== undefined ? history.command.head : history.expression,
  model: (history) => ({
    evidence: history.evidence,
    source: history.source,
    preparation: history.command !== undefined,
  }),
  driver: async (history, observe) => {
    const directory = mkdtempSync(
      join(root, `tests`, `self-oracle-diagnostics-`),
    )
    const file = join(directory, `receiving.test.ts`)
    const config = join(directory, `failure.config.mjs`)
    const setup = join(directory, `setup.mjs`)
    const report = join(directory, `report.json`)
    let stop: typeof stopPersistentRunner | undefined
    try {
      writeFileSync(file, `import {test} from 'vitest';test('unused',()=>{})`)
      writeFileSync(
        config,
        `export default {test:{globalSetup:[${JSON.stringify(setup)}]}}`,
      )
      writeFileSync(setup, `export default ()=>{throw ${history.expression}}`)
      const { runPersistentProcess, stopPersistentRunner: close } =
        await import('./oracle-property-self-oracle-runtime-client.js')
      stop = close
      try {
        await runPersistentProcess({
          files: [file],
          env: { ...process.env, SELF_ORACLE_REPORT: report },
          report,
          oneProcess: false,
          context: null,
          shellHead: history.command !== undefined ? history.command.head : ``,
          shellTail:
            history.command !== undefined
              ? history.command.tail
              : `--config '${config}'`,
        })
        observe(`unexpected success`, true)
      } catch (error) {
        // The random scratch directory identifies an input resource, not a
        // promised output. Preserve its identity consistently in the text and
        // input paths so determinism still checks every diagnostic field.
        const normalize = (value: string) => {
          const normalized = value
            .replaceAll(directory, `<request>`)
            .replaceAll(normalizePath(directory), `<request>`)
            .replaceAll(`<request>\\`, `<request>/`)
          // Local validation stacks include the changing outer caller. Keep
          // every originating client frame. Remote setup stacks and pure
          // authored stacks remain checked without this frame projection.
          return history.command !== undefined
            ? normalized.replace(
                /\n\s+at(?![^\n]*oracle-property-self-oracle-runtime-client\.ts:)[^\n]*/g,
                ``,
              )
            : normalized
        }
        observe(`failure`, {
          text: normalize(String(error)),
          file: normalize(file),
          config:
            history.command !== undefined ? `unavailable` : normalize(config),
          setup: normalize(setup),
        })
      }
    } finally {
      try {
        await stop?.()
      } catch (cleanupError) {
        observe(`cleanup error`, String(cleanupError))
      }
      rmSync(directory, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) => {
    const actual = trace[0]?.value as
      { text: string; file: string; config: string; setup: string } | undefined
    const text = actual?.text ?? ``
    return trace.length === 1 &&
      trace[0]?.checkpoint === `failure` &&
      text.includes(`run receiving tests`) &&
      text.includes(actual!.file) &&
      text.includes(actual!.config) &&
      expected.evidence.every((value) => text.includes(value)) &&
      (expected.source
        ? text.includes(
            expected.preparation
              ? `oracle-property-self-oracle-runtime-client.ts:`
              : `${actual!.setup}:1:`,
          )
        : /(?:source|stack).*unavailable/i.test(text))
      ? pass
      : violation(
          `failure`,
          `host failure lost its diagnostic evidence`,
          `failure diagnostics`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a diagnostic without its original evidence`,
      history: { enumerated: 3 },
      law: `failure diagnostics`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: { ...(entry.value as object), text: `Error at client relay` },
        })),
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-runtime.mjs`,
    `tests/oracle-property-self-oracle-runtime-client.ts`,
    `tests/oracle-property-self-oracle-runtime-worker.mjs`,
  ],
  timeout: 30_000,
})
