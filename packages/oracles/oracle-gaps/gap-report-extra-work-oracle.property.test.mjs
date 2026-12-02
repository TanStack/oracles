/**
 * This oracle owns the extra-work message returned by messageOf: it retains
 * the measured evidence and directs investigation without choosing a cost
 * promise. It owns report.mjs#messageOf and its call tree.
 *
 * messageOf({ outcome: 'survived', class: 'extra-work',
 *   work: { test: 'file > test', before: 15, after: 16 } })
 * // → counts and test name; inspect a later read; no prescribed threshold
 *
 * An increased site count does not establish that a mutation affects only
 * speed. A registration can overwrite state that the current history never
 * reads. For every extra-work record, the message preserves its test, counts
 * and supplied measured ratio. For every such message, the next action is
 * to check a later public observation before a work bound, to use an adopted
 * cost law's bound when it applies, and to read the installed design skill's
 * gap guidance. No measured ratio becomes a recommended threshold. Authority:
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01,
 * recorded in docs/decisions/extra-work-diagnostic.md.
 *
 * The model carries input facts; the check reads them back from the public
 * message and checks the separately stated advice. Histories vary counts,
 * ratio availability, legacy threshold metadata and nested test names. The
 * driver calls the real messageOf. Calibrations omit evidence or restore an
 * unsupported prescription. Each campaign has a one-second budget.
 *
 * Limits: numeric site counts through 2000 and one to three printable test
 * name components. Classification, capture, JSON compatibility and other
 * message kinds are separate contracts. Full-report and legend wiring are
 * also checked by the existing classification oracle and real CLI controls.
 */
import fc from 'fast-check'
import {
  differs,
  oracleProperty,
  pass,
  violation,
} from '../src/oracle-property.ts'
import { messageOf } from './report.mjs'

const histories = fc.record({
  before: fc.integer({ min: 0, max: 1000 }),
  extra: fc.integer({ min: 1, max: 1000 }),
  showRatio: fc.boolean(),
  threshold: fc.integer({ min: 100, max: 300 }),
  names: fc.array(
    fc.constantFrom(`receipt.first`, `stop`, `read`, `size 1`, `nested test`),
    {
      minLength: 1,
      maxLength: 3,
    },
  ),
})
const states = [
  `positive baseline`,
  `zero baseline`,
  `ratio omitted`,
  `singular count`,
  `nested test name`,
]
const constructed = [
  {
    name: `positive`,
    enters: [`positive baseline`],
    build: (h) => ({ ...h, before: 15, extra: 1, showRatio: true }),
  },
  {
    name: `zero`,
    enters: [`zero baseline`],
    build: (h) => ({ ...h, before: 0, showRatio: false }),
  },
  {
    name: `without ratio`,
    enters: [`ratio omitted`],
    build: (h) => ({ ...h, showRatio: false }),
  },
  {
    name: `one site`,
    enters: [`singular count`],
    build: (h) => ({ ...h, before: 0, extra: 1, showRatio: false }),
  },
  {
    name: `nested`,
    enters: [`nested test name`],
    build: (h) => ({ ...h, names: [`receipt.first`, `read`] }),
  },
]
// The expected facts are the input record, not a rendering of production.
const model = (h) => ({
  test: h.names.join(` > `),
  before: h.before,
  after: h.before + h.extra,
  ratio:
    h.showRatio && h.before > 0
      ? ((h.before + h.extra) / h.before).toFixed(3)
      : undefined,
})
const reached = (h) => [
  ...(h.before > 0 ? [`positive baseline`] : [`zero baseline`]),
  ...(!h.showRatio || h.before === 0 ? [`ratio omitted`] : []),
  ...(h.before + h.extra === 1 ? [`singular count`] : []),
  ...(h.names.length > 1 ? [`nested test name`] : []),
]
function driver(h, observe) {
  const facts = model(h)
  try {
    observe(
      `message`,
      messageOf({
        outcome: `survived`,
        class: `extra-work`,
        work: {
          ...facts,
          test: `/fixture/oracle.property.test.mjs > ${facts.test}`,
          bound: (h.threshold / 100).toFixed(2),
        },
      }),
    )
  } catch (error) {
    observe(`message`, { error: String(error) })
  }
}
function factsCheck(_h, trace, expected) {
  const text = trace[0]?.value
  const counts =
    typeof text === `string`
      ? /rose from (\d+) to (\d+) site evaluations?(?: \((\d+\.\d{3})× the unmodified run's\))?/.exec(
          text,
        )
      : undefined
  return (
    differs(
      `message`,
      `measured work evidence`,
      {
        test:
          typeof text === `string` && text.includes(`\`${expected.test}\``)
            ? expected.test
            : undefined,
        before: counts ? Number(counts[1]) : undefined,
        after: counts ? Number(counts[2]) : undefined,
        ratio: counts?.[3],
      },
      expected,
    ) ?? pass
  )
}
function adviceCheck(_h, trace) {
  const text = trace[0]?.value
  const correct =
    typeof text === `string` &&
    text.includes(`recorded observations were unchanged`) &&
    text.includes(
      `Check a later public observation before adding a work bound`,
    ) &&
    text.includes(`use an adopted cost law's bound when it applies`) &&
    text.includes(`Read \`oracles-design\` section 8 (Close every gap)`) &&
    !/Declare|work:\s*\{|only (?:for )?speed|only (?:for )?performance/.test(
      text,
    )
  return correct
    ? pass
    : violation(
        `message`,
        `the extra-work advice overstates the evidence or omits the investigation or context`,
        `evidence before bound`,
        { actual: text },
      )
}

oracleProperty({
  id: `oracle-gaps.extra-work-evidence`,
  law: {
    statement: `For every extra-work record, its message retains the affected test, before and after site counts, and supplied measured ratio without inventing an absent ratio.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: keep measured work evidence in the CLI diagnostic.`,
    limits: `The count and printable-name grammar above; capture and classification are not inferred from message records.`,
  },
  owns: [`oracle-gaps/report.mjs#messageOf`],
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states,
    constructed,
  },
  model,
  reached,
  driver,
  check: factsCheck,
  timeout: 1000,
  calibrations: [
    {
      name: `lost measured count`,
      history: { constructed: `positive` },
      law: `measured work evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: r.value.replace(`rose from 15`, `rose from 14`),
        })),
    },
  ],
})

oracleProperty({
  id: `oracle-gaps.extra-work-advice`,
  law: {
    statement: `For every extra-work record, its message states unchanged recorded observations, directs a later public observation before a work bound, reuses an adopted cost law when applicable, and points to design step 8 without prescribing a threshold from the measured rise.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: modify the CLI as proposed after reviewing Manuel's PR #214 example, the count's limits and the distinction between a missing read and an adopted cost promise.`,
    limits: `The report cannot infer a missing call or adopt a cost law. This checks guidance, not whether an agent follows it.`,
  },
  owns: [`oracle-gaps/report.mjs#messageOf`],
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states,
    constructed,
  },
  model,
  reached,
  driver,
  check: adviceCheck,
  timeout: 1000,
  calibrations: [
    {
      name: `unapproved numeric prescription`,
      history: { constructed: `positive` },
      law: `evidence before bound`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: `${r.value} Declare work: { ratio: 1.06 }.`,
        })),
    },
    {
      name: `missing public observation step`,
      history: { constructed: `positive` },
      law: `evidence before bound`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: r.value.replace(
            `Check a later public observation before adding a work bound`,
            `Add a work bound`,
          ),
        })),
    },
    {
      name: `missing context pointer`,
      history: { constructed: `positive` },
      law: `evidence before bound`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: r.value.replace(
            `Read \`oracles-design\` section 8 (Close every gap)`,
            `Continue`,
          ),
        })),
    },
  ],
})
