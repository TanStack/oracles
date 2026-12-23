/**
 * A host diagnostic retains request context and thrown evidence without
 * depending on a cloneable Error. This oracle owns the diagnostic formatter
 * and context selection, checked on the text delivered across the worker.
 *
 * ```ts
 * describeHostFailure(null, context) // → operation, paths, null, missing original source
 * describeHostFailure(errorWithCause, context) // → original stack and nested cause
 * hostFailureContext({args: ['--config=custom.mjs']}) // → custom.mjs
 * ```
 * For every host failure, directly printable output retains the operation,
 * relevant config/test paths, original thrown value and available stack/cause,
 * explicitly identifying missing source information. Decision by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-23: every host failure appears directly in the
 * agent's failure output with this evidence. Buffering and formatting are free.
 *
 * The model predicts required evidence from authored failure data and request
 * intent, independently of serialization. The driver creates Error stacks and
 * causes or throws ordinary values, then records direct formatting and the
 * prepared diagnostic retained before a receiving session is disposed.
 * Context inputs vary both config spellings, defaults, repeated options,
 * shutdown and test-list size. Closing candidates retain every known path;
 * their order and repetition do not matter. Real setup and deadline recovery
 * oracles supply receiving witnesses.
 * A lost cause and deleted interior evidence calibrate this law. The complete
 * primitive string and every array value are checked. Limits: finite error/value shapes and CLI
 * config forms below; getter execution and rejection-value identity are not
 * required. Long evidence must not be truncated; arbitrary punctuation is free.
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect } from 'node:util'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import {
  ReportedHostFailure,
  describeHostFailure,
  hostFailureContext,
} from './oracle-property-self-oracle-host-failure.mjs'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const longEvidence = `long evidence ` + `x`.repeat(11000) + ` tail-evidence`
const failures = [
  {
    value: { level: { next: { next: { reason: `deep-evidence` } } } },
    error: false,
    stack: undefined,
    evidence: [`deep-evidence`],
  },
  {
    value: { reason: `custom-evidence` },
    custom: true,
    error: false,
    stack: undefined,
    evidence: [`custom-evidence`],
  },
  { value: null, error: false, stack: undefined, evidence: [`null`] },
  { value: undefined, error: false, stack: undefined, evidence: [`undefined`] },
  {
    value: `primitive evidence`,
    error: false,
    stack: undefined,
    evidence: [`primitive evidence`],
  },
  {
    value: { code: 19, reason: `object evidence` },
    error: false,
    stack: undefined,
    evidence: [`code`, `19`, `reason`, `object evidence`],
  },
  {
    value: { name: `RangeError`, message: `range evidence` },
    error: false,
    stack: undefined,
    evidence: [`RangeError`, `range evidence`],
  },
  {
    value: `database unavailable`,
    error: true,
    stack: `Error: database unavailable\n    at origin (/original/setup.mjs:17:9)`,
    evidence: [
      `database unavailable`,
      `/original/setup.mjs:17:9`,
      `connection refused`,
      `socket closed`,
    ],
  },
  {
    value: `stackless error`,
    error: true,
    stack: undefined,
    evidence: [`stackless error`, `connection refused`, `socket closed`],
  },
  {
    value: `empty stack`,
    error: true,
    stack: ``,
    evidence: [`empty stack`, `connection refused`, `socket closed`],
  },
  {
    value: longEvidence,
    error: false,
    stack: undefined,
    evidence: [`tail-evidence`, longEvidence],
  },
  {
    value: Array.from({ length: 120 }, (_, index) => `item-${index}`),
    error: false,
    stack: undefined,
    evidence: [`item-0`, `item-119`],
  },
]
const requests = [
  { files: [], args: [], oneProcess: false, close: false, config: null },
  {
    files: [`/tests/one.test.ts`],
    args: [],
    oneProcess: true,
    close: false,
    config: null,
  },
  ...[`--config`, `-c`].flatMap((flag) => [
    {
      files: [`/tests/one.test.ts`, `/tests/two.test.ts`],
      args: [flag, `/configs/custom.mjs`, `-t`, `DO_NOT_ECHO_FILTER`],
      oneProcess: false,
      close: false,
      config: `/configs/custom.mjs`,
    },
    {
      files: [`/tests/equal.test.ts`],
      args: [flag + `=/configs/equal.mjs`],
      oneProcess: false,
      close: false,
      config: `/configs/equal.mjs`,
    },
  ]),
  {
    files: [`/tests/repeat.test.ts`],
    args: [`--config`, `/configs/first.mjs`, `-c=/configs/last.mjs`],
    oneProcess: true,
    close: false,
    config: `/configs/last.mjs`,
  },
  { files: [], args: [], oneProcess: false, close: true, config: null },
  {
    files: [`/tests/closing.test.ts`],
    args: [`--config`, `/configs/closing.mjs`],
    oneProcess: false,
    close: true,
    config: `/configs/closing.mjs`,
  },
  ...[
    [],
    [`/configs/alpha.mjs`, `/configs/beta.mjs`],
    [`/configs/beta.mjs`, `/configs/alpha.mjs`, `/configs/beta.mjs`],
  ].map((configurations) => ({
    files: [`/tests/alpha.test.ts`, `/tests/beta.test.ts`],
    args: [`-t`, `DO_NOT_ECHO_FILTER`],
    oneProcess: false,
    close: true,
    configurations,
    config: null,
  })),
]
type History = {
  failure: (typeof failures)[number]
  request: (typeof requests)[number]
}
oracleProperty({
  id: `self-oracle.failure-message`,
  law: {
    statement: `For every host failure, the diagnostic retains operation, relevant config/test paths, original thrown value and available original stack/cause, with explicit missing source information.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: every host failure appears directly in the agent's failure output with this evidence.`,
    limits: `Finite error/value shapes, long values and CLI config forms; no getter execution or rejection-value identity is required. Formatting is free.`,
  },
  histories: failures.flatMap((failure) =>
    requests.map((request) => ({ failure, request })),
  ),
  label: ({ failure, request }: History) =>
    `${failure.evidence[0]} / ${JSON.stringify(request)}`,
  model: ({ failure, request }: History) => ({
    name: failure.error
      ? `Error`
      : ((failure.value as { name?: string } | null | undefined)?.name ??
        `Error`),
    evidence: failure.evidence,
    arrayEvidence: Array.isArray(failure.value) ? failure.value : [],
    source: Boolean(failure.stack),
    operation: request.close
      ? `close persistent runner`
      : `run receiving tests`,
    files: request.files,
    config:
      `configurations` in request && request.configurations.length
        ? request.configurations
        : request.close
          ? (request.config ?? undefined)
          : (request.config ??
            join(
              root,
              request.oneProcess
                ? `tests/oracle-property-self-oracle-one-process.config.ts`
                : `vite.config.ts`,
            )),
  }),
  driver: ({ failure, request }, observe) => {
    let error: unknown = failure.value
    if (failure.error) {
      const cause = new Error(`connection refused`, { cause: `socket closed` })
      cause.stack = `Error: connection refused\n    at socket (/original/socket.mjs:4:2)`
      error = new Error(String(failure.value), {
        cause,
      })
      ;(error as Error).stack = failure.stack
    }
    if (`custom` in failure)
      error = {
        ...(failure.value as object),
        [inspect.custom]: () => `misleading inspector`,
      }
    try {
      const context = hostFailureContext(request)
      const prepared = new ReportedHostFailure(error, context)
      observe(`diagnostic`, {
        context,
        ...describeHostFailure(error, context),
        prepared: { name: prepared.name, message: prepared.message },
      })
    } catch (formattingError) {
      observe(`formatting error`, String(formattingError))
    }
  },
  check: (_history, trace, expected) => {
    const actual = trace[0]?.value as
      | {
          context: {
            operation: string
            files: Array<string>
            config?: string | Array<string>
          }
          name: string
          message?: string
          prepared: { name: string; message?: string }
        }
      | undefined
    const diagnostics = actual
      ? [actual, { context: actual.context, ...actual.prepared }]
      : []
    return trace.length === 1 &&
      trace[0]?.checkpoint === `diagnostic` &&
      diagnostics.length === 2 &&
      diagnostics.every((diagnostic) => {
        const text = diagnostic.message ?? ``
        // Numbered array values are maximal tokens: item-1 inside item-10 is no
        // evidence for item-1. Preserve their input order without prescribing the
        // formatter's quotes, commas, whitespace or line wrapping.
        const items: Array<string> = text.match(/item-\d+/g) ?? []
        let next = 0
        const completeArray = expected.arrayEvidence.every((item) => {
          const found = items.indexOf(item, next)
          next = found + 1
          return found >= 0
        })
        const selectedConfig = diagnostic.context.config
        const sameConfiguration = Array.isArray(expected.config)
          ? Array.isArray(selectedConfig) &&
            JSON.stringify([...new Set(selectedConfig)].sort()) ===
              JSON.stringify([...new Set(expected.config)].sort())
          : selectedConfig === expected.config
        return (
          diagnostic.name === expected.name &&
          sameConfiguration &&
          JSON.stringify({
            operation: diagnostic.context.operation,
            files: diagnostic.context.files,
          }) ===
            JSON.stringify({
              operation: expected.operation,
              files: expected.files,
            }) &&
          [
            expected.operation,
            ...expected.files,
            ...expected.evidence,
            ...(Array.isArray(expected.config)
              ? expected.config
              : expected.config
                ? [expected.config]
                : []),
          ].every((value) => text.includes(value)) &&
          completeArray &&
          (expected.source || /(?:source|stack).*unavailable/i.test(text)) &&
          !text.includes(`DO_NOT_ECHO_FILTER`)
        )
      })
      ? pass
      : violation(
          `diagnostic`,
          `failure diagnostic lost original evidence or request context`,
          `failure diagnostics`,
          { actual: trace, expected },
        )
  },
  calibrations: [
    {
      name: `reject a lost nested cause`,
      history: {
        enumerated:
          failures.findIndex((failure) => failure.error) * requests.length,
      },
      law: `failure diagnostics`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: {
            ...(entry.value as { message: string }),
            message: (entry.value as { message: string }).message.replaceAll(
              `socket closed`,
              `lost cause`,
            ),
          },
        })),
    },
    {
      name: `reject a lost long-string interior`,
      history: {
        enumerated:
          failures.findIndex((failure) => failure.value === longEvidence) *
          requests.length,
      },
      law: `failure diagnostics`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: {
            ...(entry.value as { message: string }),
            message: (entry.value as { message: string }).message.replace(
              `x`.repeat(11000),
              ``,
            ),
          },
        })),
    },
    {
      name: `reject a lost interior array value`,
      history: {
        enumerated:
          failures.findIndex((failure) => Array.isArray(failure.value)) *
          requests.length,
      },
      law: `failure diagnostics`,
      corrupt: (trace) =>
        trace.map((entry) => ({
          ...entry,
          value: {
            ...(entry.value as { message: string }),
            message: (entry.value as { message: string }).message.replace(
              `item-60`,
              ``,
            ),
          },
        })),
    },
  ],
  owns: [`tests/oracle-property-self-oracle-host-failure.mjs`],
})
