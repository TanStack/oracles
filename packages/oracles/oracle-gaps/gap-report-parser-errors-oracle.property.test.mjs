/**
 * This oracle owns the parser wrapper's existing distinction between malformed
 * user input and an internal failure. Node's syntax errors become Refusal;
 * an unexpected collaborator error must retain its evidence as an internal
 * failure, so the CLI reports its own bug rather than blaming the command.
 *
 * Node parser throws Error('host failure') // → internal error evidence retained
 *
 * Authority: the maintainer's report-shaped-ending decision, 2026-11-10, and
 * ending.mjs' distinction between Refusal (exit 2) and CLI bugs (exit 3).
 * Histories supply controlled parser failures, including non-string error
 * codes and primitive throws. Categorizing one must not replace its evidence.
 * The model predicts only its category and retained cause. The driver invokes
 * the real wrapper; the mock supplies the boundary failure it cannot induce
 * in a healthy Node runtime. A calibration masks the failure as a refusal.
 * Limits: controlled collaborator errors, not a real Node internal defect.
 * Real syntax errors are checked by oracle-gaps.standard-argument-syntax in
 * gap-report-options-oracle.property.test.mjs; the static CLI oracle checks exits.
 */
import fc from 'fast-check'
import { vi } from 'vitest'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { parseArgs } from './args.mjs'
import { Refusal } from './ending.mjs'

const collaborator = vi.hoisted(() => ({ error: undefined }))
vi.mock('node:util', async (load) => ({
  ...(await load()),
  parseArgs: () => {
    throw collaborator.error
  },
}))
const histories = fc.record({
  coded: fc.boolean(),
  codeKind: fc.constantFrom('text', 'number', 'boolean', 'object'),
  thrown: fc.constantFrom('error', 'null', 'undefined', 'number', 'string'),
  message: fc.constantFrom(
    'host failure',
    'unexpected parser failure',
    'unavailable runtime',
  ),
})
oracleProperty({
  id: 'oracle-gaps.parser-internal-errors',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every unexpected Node-parser failure, the wrapper preserves its internal-error category and cause evidence rather than reporting a malformed user command.',
    authority:
      'Maintainer ending decision 2026-11-10; ending.mjs internal-error versus Refusal contract.',
    limits:
      'Controlled collaborator failures, including primitive throws and non-string error codes; real Node syntax errors are checked by oracle-gaps.standard-argument-syntax in gap-report-options-oracle.property.test.mjs. The static CLI oracle checks process exits.',
  },
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: [
      'plain internal error',
      'coded internal error',
      ...['null', 'undefined', 'number', 'string'].map(
        (kind) => 'throw ' + kind,
      ),
      ...['text', 'number', 'boolean', 'object'].map((kind) => 'code ' + kind),
    ],
    constructed: [
      {
        name: 'plain failure',
        enters: ['plain internal error'],
        build: (h) => ({ ...h, coded: false, thrown: 'error' }),
      },
      {
        name: 'coded failure',
        enters: ['coded internal error'],
        build: (h) => ({
          ...h,
          coded: true,
          thrown: 'error',
          codeKind: 'text',
        }),
      },
      ...['null', 'undefined', 'number', 'string'].map((thrown) => ({
        name: 'throw ' + thrown,
        enters: ['throw ' + thrown],
        build: (h) => ({ ...h, thrown }),
      })),
      ...['text', 'number', 'boolean', 'object'].map((codeKind) => ({
        name: 'code ' + codeKind,
        enters: ['code ' + codeKind],
        build: (h) => ({ ...h, coded: true, thrown: 'error', codeKind }),
      })),
    ],
  },
  timeout: 1000,
  model: () => ({ kind: 'internal', retainedCause: true }),
  reached: (h) =>
    h.thrown !== 'error'
      ? ['throw ' + h.thrown]
      : [
          h.coded ? 'coded internal error' : 'plain internal error',
          ...(h.coded ? ['code ' + h.codeKind] : []),
        ],
  driver: (h, observe) => {
    collaborator.error =
      h.thrown === 'error'
        ? new Error(h.message)
        : { null: null, undefined: undefined, number: 5, string: h.message }[
            h.thrown
          ]
    if (h.thrown === 'error' && h.coded)
      collaborator.error.code = {
        text: 'EIO',
        number: 5,
        boolean: true,
        object: {},
      }[h.codeKind]
    try {
      parseArgs(['--help'])
      observe('error', { kind: 'accepted' })
    } catch (error) {
      observe('error', {
        kind: error instanceof Refusal ? 'refused' : 'internal',
        retainedCause: Object.is(error, collaborator.error),
      })
    } finally {
      collaborator.error = undefined
    }
  },
  check: (_h, trace, expected) =>
    differs('error', 'internal failure fidelity', trace, [
      { checkpoint: 'error', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'runtime failure blamed on argv',
      history: { constructed: 'plain failure' },
      law: 'internal failure fidelity',
      corrupt: () => [
        {
          checkpoint: 'error',
          value: { kind: 'refused', retainedCause: true },
        },
      ],
    },
  ],
})
