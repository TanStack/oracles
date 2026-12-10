/**
 * This oracle owns the `oracle/owns` rule's promise that every
 * `oracleProperty` call names the code it owns, checked on the reports the
 * rule gives for one rendered file. It owns `src/rules/owns.js`.
 *
 * ```ts
 * eslint.lintText(`oracleProperty({ id, law })`) // → missingOwns at that call
 * eslint.lintText(`oracleProperty({ id, 'owns': ['src/x.ts'] })`) // → no report
 * eslint.lintText(`oracleProperty({ ...bare, id })`) // → missingOwns: bare is a const without owns
 * eslint.lintText(`oracleProperty({ ...input, id })`) // → no report: input may carry owns
 * eslint.lintText(`oracleProperty({ id, owns: [] })`) // → emptyOwns at that call
 * eslint.lintText(`registerOwned('x', { id })`) // → no report: only oracleProperty is read
 * ```
 *
 * Why is `oracleProperty({ ...input })` not reported, when
 * `oracleProperty({ ...bare })` is? The rule reads the file, not the run. A
 * `const` in the file shows what `bare` holds, but a parameter or an import
 * may carry the list, and registration fails at run time when it does not,
 * so the rule reports only options that show that no list can be there.
 *
 * Two parts make the rule. The call is a call whose callee is the identifier
 * `oracleProperty`. Its options are its first argument, read as the gap
 * check reads them (`@tanstack/oracles/declarations`): through a `const`,
 * parentheses, `as`, and `satisfies`, with the properties of each object
 * they spread, and with an `owns` key in any static spelling.
 *
 * The laws, from the decisions by Kyle Mathews (GitHub KyleAMathews) of
 * 2026-12-09 (every oracle owns code, and lint reports a call without
 * `owns`) and 2026-12-10 (an `owns` key in any standard JavaScript form, read
 * by the one reader the gap check uses; on the review of this change, an
 * empty list reported, a computed literal key read as an ordinary key, and
 * a 2000 ms budget). `owns`: for every call of `oracleProperty`, the rule
 * reports once, spanning the call from `oracleProperty` to its `)`:
 * `missingOwns` exactly when it has no argument, or its options are an
 * object with no `owns` key, no spread of a value that is not an object,
 * and no computed key whose value is not a literal; `emptyOwns` exactly
 * when its options are such an object whose every `owns` list reads as a
 * list with no entries. `budget`: one lint of a rendered file finishes
 * within 2000 ms. A key spelled `owns`, `'owns'`, `"owns"`, `['owns']`,
 * `` [`owns`] ``, `[KEY]` for a `const` string `'owns'`, or the shorthand is
 * an `owns` key. A parameter hides a `const` of its name. When the law
 * breaks, an agent writes an oracle that the gap check never credits, and
 * only learns it when the file runs, or lint reports an oracle that names
 * its list.
 *
 * The model predicts each report's line from the plan alone: each call's
 * callee (`oracleProperty`, a project's wrapper that takes an id first,
 * another function that takes the options first, or a member named
 * `oracleProperty`), its argument, and whether it sits at the top level or
 * inside a function. The driver renders one call per line after a fixed
 * header, lints the file with the rule alone, and records each report's
 * line, message id, and the text it spans. The check compares them. Every state the law needs
 * has a constructed history. The forms of the reader beyond these are
 * judged by `oracle-gaps.declarations` in `@tanstack/oracles`.
 *
 * Limits: a call of `oracleProperty` under another local name is not
 * generated.
 */
import { Linter } from 'eslint'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import owns from '../src/rules/owns.js'
import { lintWithRule } from './lint-observation.js'

const AUTHORITY = `The decisions by Kyle Mathews (GitHub KyleAMathews): 2026-12-09, every oracle owns code, and lint reports an oracleProperty call without owns; 2026-12-10, an owns key in any standard JavaScript form, read by the one reader the gap check uses, and, on the review of this change, lint reports an empty owns list, a computed literal key is an ordinary key, and a 2000 ms budget per lint, as test-source-recognition's budget law.`
const LIMITS = `oracleProperty under another local name is not generated; the reader's other forms are judged by oracle-gaps.declarations.`
const FIXED_SEED = 20261209

// -- 1. Grammar ---------------------------------------------------------------

const CALLEES = [`oracleProperty`, `wrapper`, `member`, `other`]
const ARGUMENTS = [
  `owns`,
  `quoted`,
  `doubleQuoted`,
  `shorthand`,
  `spread`,
  `spreadBare`,
  `spreadInput`,
  `identifier`,
  `bareIdentifier`,
  `shadowed`,
  `computed`,
  `computedTemplate`,
  `computedKey`,
  `computedName`,
  `computedNumber`,
  `emptyList`,
  `emptyConst`,
  `wrapped`,
  `wrappedBare`,
  `none`,
  `empty`,
]
const PLACES = [`top`, `function`]

const callArbitrary = fc.record({
  callee: fc.constantFrom(...CALLEES, `oracleProperty`),
  argument: fc.constantFrom(...ARGUMENTS),
  place: fc.constantFrom(...PLACES),
})
const planArbitrary = fc.array(callArbitrary, { minLength: 1, maxLength: 4 })

// -- 2. Model -----------------------------------------------------------------

// The arguments that show no list: no argument, or options with no owns key
// and nothing that may carry one.
const MISSING = [
  `spreadBare`,
  `bareIdentifier`,
  `wrappedBare`,
  `computedNumber`,
  `none`,
  `empty`,
]
// The arguments whose every owns list has no entries.
const EMPTY = [`emptyList`, `emptyConst`]
const reportOf = (call) =>
  call.callee !== `oracleProperty`
    ? undefined
    : MISSING.includes(call.argument)
      ? `missingOwns`
      : EMPTY.includes(call.argument)
        ? `emptyOwns`
        : undefined
const owesReport = (call) => reportOf(call) !== undefined

const HEADER = [
  `import { oracleProperty } from '@tanstack/oracles'`,
  `import { registerOwned } from './register-oracle'`,
  `const options = { id: 'o', owns: ['src/x.ts'] }`,
  `const owns = ['src/x.ts']`,
  `const bare = { id: 'b' }`,
  `const KEY = 'owns'`,
  `const none: string[] = []`,
  `const harness = { oracleProperty: (_options?: object) => {} }`,
]

// The time one lint of a rendered file may take, as in
// test-source-recognition's budget law: a lint takes milliseconds, so the
// budget rejects only a reader that grows with the file.
const BUDGET_MS = 2000

/** The reports the rule owes: one per call that names no list, on its line. */
const predictReports = (plan) => ({
  reports: plan.flatMap((call, index) =>
    owesReport(call)
      ? [
          {
            line: HEADER.length + 1 + index,
            messageId: reportOf(call),
            text: `oracleProperty(${ARGUMENT_TEXT[call.argument]})`,
          },
        ]
      : [],
  ),
  budget: `within ${BUDGET_MS} ms`,
})

// -- 3. Driver ----------------------------------------------------------------

// `input` is bound by nothing in the file; `shadowed` passes `bare` inside
// an arrow whose parameter `bare` hides the const.
const ARGUMENT_TEXT = {
  owns: `{ id: 'x', owns: ['src/x.ts'] }`,
  quoted: `{ id: 'x', 'owns': ['src/x.ts'] }`,
  doubleQuoted: `{ id: 'x', "owns": ['src/x.ts'] }`,
  shorthand: `{ id: 'x', owns }`,
  spread: `{ ...options, id: 'x' }`,
  spreadBare: `{ ...bare, id: 'x' }`,
  spreadInput: `{ ...input, id: 'x' }`,
  identifier: `options`,
  bareIdentifier: `bare`,
  shadowed: `bare`,
  computed: `{ id: 'x', ['owns']: ['src/x.ts'] }`,
  computedTemplate: `{ id: 'x', [\`owns\`]: ['src/x.ts'] }`,
  computedKey: `{ id: 'x', [KEY]: ['src/x.ts'] }`,
  computedName: `{ id: 'x', [owns]: ['src/x.ts'] }`,
  computedNumber: `{ id: 'x', [0]: ['src/x.ts'] }`,
  emptyList: `{ id: 'x', owns: [] }`,
  emptyConst: `{ id: 'x', owns: none }`,
  wrapped: `({ id: 'x', owns: ['src/x.ts'] } satisfies object)`,
  wrappedBare: `(bare as object)`,
  none: `{ id: 'x', law: 'l' }`,
  empty: ``,
}

function callText(call) {
  const argument = ARGUMENT_TEXT[call.argument]
  const text = {
    oracleProperty: `oracleProperty(${argument})`,
    wrapper: `registerOwned('x', ${argument || `{}`})`,
    member: `harness.oracleProperty(${argument})`,
    other: `registerOracle(${argument})`,
  }[call.callee]
  return call.argument === `shadowed`
    ? `;((bare: object) => ${text})({})`
    : text
}

const renderFile = (plan) =>
  [
    ...HEADER,
    ...plan.map((call, index) =>
      call.place === `top`
        ? callText(call)
        : `export function register${index}() { ${callText(call)} }`,
    ),
    ``,
  ].join(`\n`)

const linter = new Linter({ configType: `flat` })

function lintFile(code) {
  const run = lintWithRule(linter, `owns`, owns, code)
  if (run.threw !== undefined) return run
  const lines = code.split(`\n`)
  return run.messages.map(
    ({ line, column, endLine, endColumn, messageId }) => ({
      line,
      messageId,
      // The text the report spans, when it ends on its own line.
      text:
        endLine === line
          ? lines[line - 1].slice(column - 1, endColumn - 1)
          : `ends on line ${endLine}`,
    }),
  )
}

const driver = (plan, observe) => {
  const started = performance.now()
  const reports = lintFile(renderFile(plan))
  const took = performance.now() - started
  observe(`reports`, reports)
  observe(
    `budget`,
    took <= BUDGET_MS
      ? `within ${BUDGET_MS} ms`
      : `over ${BUDGET_MS} ms: ${Math.round(took)} ms`,
  )
}

// -- 4. Check -----------------------------------------------------------------

const keysOf = (reports) =>
  reports.threw !== undefined
    ? [`threw: ${reports.threw}`]
    : reports
        .map((report) => `${report.line}:${report.messageId}:${report.text}`)
        .sort()

const at = (trace, name) => trace.find((o) => o.checkpoint === name).value

// Each law is its own property over the same grammar, model, and driver.
const LAWS = [
  {
    id: `lint.owns`,
    law: `owns`,
    statement: `For every call of oracleProperty, oracle/owns reports once, at the call: missingOwns exactly when it has no argument, or its options (read through a const, parentheses, as, and satisfies, with each object they spread) are an object with no owns key in any static spelling, no spread of a value that is not an object, and no computed key whose value is not a literal; emptyOwns exactly when its options are such an object whose every owns list reads as a list with no entries; a parameter hides a const of its name.`,
    check: (_plan, trace, expected) =>
      differs(
        `reports`,
        `owns`,
        keysOf(at(trace, `reports`)),
        keysOf(expected.reports),
      ) ?? pass,
  },
  {
    id: `lint.owns.budget`,
    law: `budget`,
    statement: `For every rendered file, one lint with oracle/owns alone finishes within 2000 ms.`,
    check: (_plan, trace, expected) =>
      differs(`budget`, `budget`, at(trace, `budget`), expected.budget) ?? pass,
  },
]

// -- 5. Histories -------------------------------------------------------------

const STATES = {
  'a literal without owns': { callee: `oracleProperty`, argument: `none` },
  'a computed owns key': { callee: `oracleProperty`, argument: `computed` },
  'a computed template owns key': {
    callee: `oracleProperty`,
    argument: `computedTemplate`,
  },
  'a computed key that a const names owns': {
    callee: `oracleProperty`,
    argument: `computedKey`,
  },
  'a double-quoted owns key': {
    callee: `oracleProperty`,
    argument: `doubleQuoted`,
  },
  'a spread of a const without owns': {
    callee: `oracleProperty`,
    argument: `spreadBare`,
  },
  'a spread of an unbound name': {
    callee: `oracleProperty`,
    argument: `spreadInput`,
  },
  'a const without owns': {
    callee: `oracleProperty`,
    argument: `bareIdentifier`,
  },
  'a parameter that hides a const without owns': {
    callee: `oracleProperty`,
    argument: `shadowed`,
  },
  'options in satisfies': { callee: `oracleProperty`, argument: `wrapped` },
  'a const without owns in as': {
    callee: `oracleProperty`,
    argument: `wrappedBare`,
  },
  'no argument': { callee: `oracleProperty`, argument: `empty` },
  'an owns property': { callee: `oracleProperty`, argument: `owns` },
  'a quoted owns key': { callee: `oracleProperty`, argument: `quoted` },
  'a shorthand owns': { callee: `oracleProperty`, argument: `shorthand` },
  'a spread': { callee: `oracleProperty`, argument: `spread` },
  'an options variable': { callee: `oracleProperty`, argument: `identifier` },
  'a wrapper without owns': { callee: `wrapper`, argument: `none` },
  'a member call without owns': { callee: `member`, argument: `none` },
  'another function given options without owns': {
    callee: `other`,
    argument: `none`,
  },
  'a computed key whose value is no string': {
    callee: `oracleProperty`,
    argument: `computedName`,
  },
  'a computed number key': {
    callee: `oracleProperty`,
    argument: `computedNumber`,
  },
  'an empty owns list': { callee: `oracleProperty`, argument: `emptyList` },
  'an empty list in a const': {
    callee: `oracleProperty`,
    argument: `emptyConst`,
  },
}
const INSIDE = `a call without owns inside a function`

const reached = (plan) => [
  ...Object.entries(STATES)
    .filter(([, parts]) =>
      plan.some(
        (call) =>
          call.callee === parts.callee && call.argument === parts.argument,
      ),
    )
    .map(([name]) => name),
  ...(plan.some((call) => owesReport(call) && call.place === `function`)
    ? [INSIDE]
    : []),
]

/** A history whose first call is `parts`, at `place`, before the generated rest. */
const firstCall =
  (parts, place = `top`) =>
  (generated) => [{ ...parts, place }, ...generated.slice(1)]

for (const law of LAWS)
  oracleProperty({
    id: law.id,
    owns: [`src/rules/owns.js`],
    law: { statement: law.statement, authority: AUTHORITY, limits: LIMITS },
    histories: {
      arbitrary: planArbitrary,
      runs: 100,
      fixedSeeds: [FIXED_SEED],
      states: [...Object.keys(STATES), INSIDE],
      constructed: [
        ...Object.entries(STATES).map(([name, parts]) => ({
          name,
          enters: [name],
          build: firstCall(parts),
        })),
        {
          name: INSIDE,
          enters: [INSIDE],
          build: firstCall(STATES[`a literal without owns`], `function`),
        },
      ],
    },
    reached,
    model: predictReports,
    driver,
    check: law.check,
    calibrations: [
      {
        name: `a missing report`,
        law: `owns`,
        history: { constructed: `a literal without owns` },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === `reports` ? { ...o, value: o.value.slice(1) } : o,
          ),
      },
      {
        name: `a report that ends before the call's \`)\``,
        law: `owns`,
        history: { constructed: `a literal without owns` },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === `reports`
              ? {
                  ...o,
                  value: o.value.map((r) => ({
                    ...r,
                    text: r.text.slice(0, -1),
                  })),
                }
              : o,
          ),
      },
      {
        name: `an empty list reported as missing`,
        law: `owns`,
        history: { constructed: `an empty owns list` },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === `reports`
              ? {
                  ...o,
                  value: o.value.map((r) => ({
                    ...r,
                    messageId: `missingOwns`,
                  })),
                }
              : o,
          ),
      },
      {
        name: `a lint over the budget`,
        law: `budget`,
        history: { constructed: `an owns property` },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === `budget`
              ? { ...o, value: `over ${BUDGET_MS} ms: ${BUDGET_MS + 1} ms` }
              : o,
          ),
      },
      {
        name: `a report a line late`,
        law: `owns`,
        history: { constructed: `a const without owns` },
        corrupt: (trace) =>
          trace.map((o) =>
            o.checkpoint === `reports`
              ? {
                  ...o,
                  value: o.value.map((r) => ({ ...r, line: r.line + 1 })),
                }
              : o,
          ),
      },
    ].filter((calibration) => calibration.law === law.law),
  })
