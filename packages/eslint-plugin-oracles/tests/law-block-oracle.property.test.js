/**
 * This oracle owns the `oracle/law-block` rule's promise that every oracle
 * file opens with a law block, and that the block's contract shows the public
 * API, checked on the reports the rule gives for one rendered file. It owns
 * `src/rules/law-block.js`.
 *
 * ```ts
 * eslint.lintText(oracleFileWithoutBlockComment) // → missingLawBlock at line 1
 * eslint.lintText(oracleFileWithProseOnlyBlock) // → missingContract at the block's first line
 * eslint.lintText(oracleFileWithAssertingContract) // → contractNotPublic at that contract line
 * eslint.lintText(companionModule) // → no report: it is not an oracle file
 * ```
 *
 * Why is a fence with code in it not a contract? A law block may show any
 * code, and only a fence with a `// →` line states results, so only such a
 * fence is held to the public API, and a block whose fences all lack the
 * arrow still has no contract.
 *
 * Three parts make the rule. The oracle file is a file that calls
 * `oracleProperty`, or passes an object with an `owns` key to a call outside
 * an assertion, as the gap check reads it: the rule asks the gap check's
 * reader (`packages/oracles/oracle-gaps/declarations.mjs`), whose forms
 * `oracle-gaps.declarations` judges. The law block is the first
 * block comment before the file's first statement. The contract is each
 * fenced code block in the law block that has an arrow line: a line whose
 * comment, from its first `//` outside a string, starts with `→`. A
 * contract line's call side is its text before that `//`.
 *
 * The laws, from `oracles-design` step 1 (the law block opens the file, and
 * its contract is `call // → result` lines in the public API, with no
 * assertion or test helper) and the decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-09, that a lint rule enforces them:
 *
 * - `law block`: for every oracle file, the rule reports `missingLawBlock`
 *   at line 1 when no block comment comes before the first statement. Line
 *   comments do not count, and neither does a block comment after it.
 * - `contract`: for every oracle file with a law block, the rule reports
 *   `missingContract` at the block's first line when no fence in it has an
 *   arrow line, whatever a later block comment holds. A `// →` inside a
 *   string is no arrow.
 * - `public contract`: for every line of a contract, the rule reports
 *   `contractNotPublic` once, naming the helper, when its call side uses `expect`, `assert`,
 *   `differs`, `observe`, `fc.`, or the identifier `pass`. A name inside a
 *   string, after the `//`, as a property (`.pass`, `pass:`), or as part of
 *   a longer name is not a use.
 * * - `budget`, its own property: one lint of a rendered file finishes
 *   within 2000 ms (decision by Kyle Mathews (GitHub KyleAMathews),
 *   2026-12-10, as test-source-recognition's budget law). A lint takes
 *   milliseconds, so the budget rejects only a rule that grows with the file.
 *
 * When a law breaks, an agent reads an oracle without knowing what it owns
 * or promises, or takes an assertion for the API.
 *
 * The model predicts each report's line and message from the plan alone: the
 * file's role (a call of `oracleProperty`, a wrapper that takes `owns`, a
 * wrapper given a spread, a computed key, a quoted key, or options in a
 * `const`, a companion module, or `owns` only inside an assertion), what comes before its first statement, the
 * block's style (JSDoc or plain), its fences and their lines (an arrow with
 * or without a space, strings with escaped quotes, a division), whether the
 * last fence is closed, and whether a second block comment follows. The driver
 * renders the file in that layout, lints it with the rule alone, and records
 * each report's line, column, message id, and the helper its message names. Each law's check compares the reports
 * of its own message id. Every state that a law needs has a constructed
 * history.
 *
 * Limits: a plain block comment whose code lines start with `*`, a string
 * that spans lines, and a template literal's substitutions are not
 * generated. The rule reads text, so a helper reached through another
 * name is not a use.
 */
import { Linter } from 'eslint'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import lawBlock from '../src/rules/law-block.js'
import { lintWithRule } from './lint-observation.js'

const LIMITS = `Plain block comments have no code line that starts with \`*\`; strings do not span lines, and template literals have no substitutions. A helper reached through another name is not read.`
const AUTHORITY = `oracles-design step 1 (the law block and its contract), the decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-09, that oracle/law-block enforces it, and his decision of 2026-12-10 on a 2000 ms budget per lint, as test-source-recognition's budget law.`
// The time one lint of a rendered file may take.
const BUDGET_MS = 2000
const FIXED_SEED = 20261209
const RUNS = 100

// -- 1. Grammar ---------------------------------------------------------------

// What the file is: an oracle file that calls oracleProperty, one that passes
// owns to a project's wrapper, a companion module, or a test file whose only
// owns key sits inside an assertion.
const ROLES = [
  `oracleProperty`,
  `wrapper`,
  `companion`,
  `asserted`,
  `wrapperSpread`,
  `wrapperComputed`,
  `wrapperQuoted`,
  `wrapperConst`,
]
// What comes before the first statement.
// `adjacent` ends the law block where the first statement starts.
const LEADS = [`none`, `line`, `block`, `lineThenBlock`, `adjacent`, `late`]
const STYLES = [`jsdoc`, `plain`]
const KINDS = [
  `contract`,
  `tightArrow`,
  `resultOnly`,
  `continuation`,
  `comment`,
]
const REPORTED = [
  `expect`,
  `assert`,
  `assertMember`,
  `differs`,
  `observe`,
  `fc`,
  `pass`,
  `passAfterUrl`,
  `escaped`,
  `division`,
  `postfixDivision`,
  `decrementDivision`,
  `postfixThenRegex`,
  `regexThenPass`,
]
const UNREPORTED = [
  `none`,
  `quoted`,
  `template`,
  `property`,
  `lookalike`,
  `dollarName`,
  `unicodeName`,
  `regex`,
  `regexClass`,
  `inResult`,
]
const HELPERS = [...REPORTED, ...UNREPORTED]

const lineArbitrary = fc.record({
  kind: fc.constantFrom(...KINDS),
  helper: fc.constantFrom(...HELPERS),
})
const fenceArbitrary = fc.record({
  lang: fc.constantFrom(``, `ts`),
  lines: fc.array(lineArbitrary, { minLength: 1, maxLength: 4 }),
})
const planArbitrary = fc.record({
  role: fc.constantFrom(...ROLES, `oracleProperty`, `wrapper`),
  // A law block leads most files, so `block` is drawn three times as often.
  lead: fc.constantFrom(...LEADS, `block`, `block`),
  style: fc.constantFrom(...STYLES),
  fences: fc.array(fenceArbitrary, { maxLength: 3 }),
  extraBlock: fc.boolean(),
  unclosed: fc.boolean(),
})

// -- 2. Model -----------------------------------------------------------------

const isOracleFile = (plan) =>
  [`oracleProperty`, `wrapper`, `wrapperQuoted`, `wrapperConst`].includes(
    plan.role,
  )
const hasLawBlock = (plan) =>
  plan.lead === `block` ||
  plan.lead === `lineThenBlock` ||
  plan.lead === `adjacent`
const ARROWS = [`contract`, `tightArrow`, `resultOnly`]
const isContract = (fence) =>
  fence.lines.some((line) => ARROWS.includes(line.kind))
const hasCallSide = (line) =>
  line.kind === `contract` ||
  line.kind === `tightArrow` ||
  line.kind === `continuation`

// The name a contractNotPublic report gives for each helper it reports.
const NAME_OF = {
  expect: `expect`,
  assert: `assert`,
  assertMember: `assert`,
  differs: `differs`,
  observe: `observe`,
  fc: `fc`,
  pass: `pass`,
  passAfterUrl: `pass`,
  escaped: `pass`,
  division: `pass`,
  postfixDivision: `pass`,
  decrementDivision: `pass`,
  postfixThenRegex: `pass`,
  regexThenPass: `pass`,
}

/**
 * The reports the rule owes, as `{ line, column, messageId, name }`: every
 * report starts its line, and only contractNotPublic names a helper. The law block's opener
 * is on its first line and a sentence on the next; each fence is its opening
 * line, its lines, its closing line, and a sentence after it.
 */
function predictReports(plan) {
  if (!isOracleFile(plan)) return []
  if (!hasLawBlock(plan))
    return [{ line: 1, column: 1, messageId: `missingLawBlock`, name: `` }]
  const start = plan.lead === `lineThenBlock` ? 2 : 1
  const reports = []
  let opening = start + 2
  for (const fence of plan.fences) {
    if (isContract(fence))
      fence.lines.forEach((line, index) => {
        if (hasCallSide(line) && REPORTED.includes(line.helper))
          reports.push({
            line: opening + 1 + index,
            column: 1,
            messageId: `contractNotPublic`,
            name: NAME_OF[line.helper],
          })
      })
    opening += fence.lines.length + 3
  }
  if (!plan.fences.some(isContract))
    reports.push({
      line: start,
      column: 1,
      messageId: `missingContract`,
      name: ``,
    })
  return reports
}

// -- 3. Driver ----------------------------------------------------------------

const CALL_SIDE = {
  expect: `expect(slugify('a'))`,
  assert: `assert(slugify('a'))`,
  assertMember: `assert.equal(slugify('a'), 'a')`,
  differs: `differs('slug', 'value', slugify('a'), 'a')`,
  observe: `observe('slug', slugify('a'))`,
  fc: `slugify(fc.string())`,
  pass: `check(slugify('a')) ?? pass`,
  passAfterUrl: `open('https://example.com/a') ?? pass`,
  escaped: `slugify('don\\'t // stop') ?? pass`,
  division: `scale(4 / 2) ?? pass`,
  // After a postfix `++` or `--`, a `/` divides.
  postfixDivision: `scale(n++ / 2) ?? pass`,
  decrementDivision: `scale(n-- / 2) ?? pass`,
  // `n+++/'/` is `n++ +` and then a literal: an odd run of `+` ends in an
  // operator.
  postfixThenRegex: `scale(n+++/'/.test(v)) ?? pass`,
  none: `slugify('Hello, World!')`,
  quoted: `slugify('expect(pass) and fc.string()')`,
  template: 'slugify(`assert(x) // → y`)',
  property: `login({ pass: 'x' }).pass`,
  lookalike: `expectations(observer(slugify('a')))`,
  // Longer identifiers that end in a helper's name.
  dollarName: `$expect(slugify('a'))`,
  unicodeName: `πexpect(slugify('a'))`,
  // A quote inside a regular expression literal opens no string.
  regex: `String(/'/)`,
  // In a character class, a `/` closes no literal.
  regexClass: `String(/[/']/)`,
  regexThenPass: `String(/'/) ?? pass`,
  inResult: `slugify('a')`,
}

function lineText(line) {
  const call = CALL_SIDE[line.helper]
  const result =
    line.helper === `inResult` ? `'a', never expect(1) or pass` : `'a'`
  return {
    contract: `${call} // → ${result}`,
    tightArrow: `${call} //→ ${result}`,
    resultOnly: `// → 'b'`,
    continuation: call,
    comment: `// a note on the call below`,
  }[line.kind]
}

function blockLines(plan) {
  const prefix = plan.style === `jsdoc` ? ` * ` : ``
  return [
    plan.style === `jsdoc` ? `/**` : `/*`,
    `${prefix}This oracle owns slugify.`,
    ...plan.fences.flatMap((fence, index) => [
      `${prefix}\`\`\`${fence.lang}`,
      ...fence.lines.map((line) => prefix + lineText(line)),
      // An unclosed last fence runs to the end of the block.
      ...(plan.unclosed && index === plan.fences.length - 1
        ? []
        : [`${prefix}\`\`\``]),
      `${prefix}More prose.`,
    ]),
    plan.style === `jsdoc` ? ` */` : `*/`,
  ]
}

// A second block comment whose fence would be a contract with an assertion.
const EXTRA_BLOCK = [
  `/**`,
  ` * \`\`\`ts`,
  ` * expect(slugify(1)) // → 1`,
  ` * \`\`\``,
  ` */`,
]

const STATEMENTS = {
  // The call alone makes an oracle file: its options name no owns key.
  oracleProperty: [
    `import { oracleProperty } from '@tanstack/oracles'`,
    `oracleProperty({ id: 'x', ...options })`,
  ],
  wrapper: [
    `import { registerOwned } from './register-oracle'`,
    `registerOwned('x', { owns: ['src/x.ts'] })`,
  ],
  companion: [`export const model = (x: number) => x + 1`],
  wrapperSpread: [
    `import { registerOwned } from './register-oracle'`,
    `registerOwned('x', { ...options })`,
  ],
  wrapperComputed: [
    `import { registerOwned } from './register-oracle'`,
    `registerOwned('x', { [owns]: ['src/x.ts'] })`,
  ],
  wrapperQuoted: [
    `import { registerOwned } from './register-oracle'`,
    `registerOwned('x', { 'owns': ['src/x.ts'] })`,
  ],
  wrapperConst: [
    `import { registerOwned } from './register-oracle'`,
    `const options = { owns: ['src/x.ts'] }`,
    `registerOwned('x', options)`,
  ],
  asserted: [
    `import { expect, test } from 'vitest'`,
    `test('reads owns', () => { expect(read()).toEqual({ owns: ['src/x.ts'] }) })`,
  ],
}

function renderFile(plan) {
  const [first, ...rest] = STATEMENTS[plan.role]
  const block = [...blockLines(plan), ...(plan.extraBlock ? EXTRA_BLOCK : [])]
  const lines = {
    none: [first, ...rest],
    line: [`// A note.`, first, ...rest],
    block: [...block, first, ...rest],
    lineThenBlock: [`// @vitest-environment node`, ...block, first, ...rest],
    adjacent: [...block.slice(0, -1), block.at(-1) + first, ...rest],
    late: [first, ...block, ...rest],
  }[plan.lead]
  return [...lines, ``].join(`\n`)
}

const linter = new Linter({ configType: `flat` })

function lintFile(code) {
  const run = lintWithRule(linter, `law-block`, lawBlock, code)
  if (run.threw !== undefined) return run
  return run.messages.map(({ line, column, messageId, message }) => ({
    line,
    column,
    messageId,
    // The helper a contractNotPublic report names, as its message shows it.
    name:
      messageId === `contractNotPublic`
        ? (/calls `([^`]+)`/.exec(message)?.[1] ?? `?`)
        : ``,
  }))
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

const keysOf = (reports, messageId) =>
  reports.threw !== undefined
    ? [`threw: ${reports.threw}`]
    : reports
        .filter((report) => report.messageId === messageId)
        .map(
          (report) =>
            `${report.line}:${report.column}:${report.messageId}:${report.name}`,
        )
        .sort()

/** The check for the law whose reports carry `messageId`. */
const checkOf = (law, messageId) => (_plan, trace, expected) => {
  const at = (name) => trace.find((o) => o.checkpoint === name).value
  return (
    differs(
      `reports`,
      law,
      keysOf(at(`reports`), messageId),
      keysOf(expected.reports, messageId),
    ) ?? pass
  )
}

// -- 5. Histories -------------------------------------------------------------

const contractLine = (helper = `none`) => ({ kind: `contract`, helper })
const fence = (...lines) => ({ lang: `ts`, lines })
/** A history that is the generated one with `parts` in place. */
const withParts = (parts) => (generated) => ({ ...generated, ...parts })
const lawBlockFile = (fences, parts = {}) =>
  withParts({
    role: `oracleProperty`,
    lead: `block`,
    style: `jsdoc`,
    fences,
    extraBlock: false,
    unclosed: false,
    ...parts,
  })
const constructedOf = (states) =>
  Object.entries(states).map(([name, build]) => ({
    name,
    enters: [name],
    build,
  }))

// The states of the `law block` law, by what the plan holds.
const LAW_BLOCK_STATES = {
  'an oracle file without a block comment': (p) =>
    isOracleFile(p) && p.lead === `none`,
  'an oracle file with only line comments': (p) =>
    isOracleFile(p) && p.lead === `line`,
  'a block comment after the first statement': (p) =>
    isOracleFile(p) && p.lead === `late`,
  'a law block after line comments': (p) =>
    isOracleFile(p) && p.lead === `lineThenBlock`,
  'a law block that ends where the first statement starts': (p) =>
    isOracleFile(p) && p.lead === `adjacent` && !p.extraBlock,
  'a wrapper that takes owns': (p) => p.role === `wrapper` && !hasLawBlock(p),
  'a companion module': (p) => p.role === `companion` && !hasLawBlock(p),
  'owns only inside an assertion': (p) =>
    p.role === `asserted` && !hasLawBlock(p),
  'a wrapper given a spread': (p) =>
    p.role === `wrapperSpread` && !hasLawBlock(p),
  'a wrapper given a computed owns key': (p) =>
    p.role === `wrapperComputed` && !hasLawBlock(p),
  'a wrapper given a quoted owns key': (p) =>
    p.role === `wrapperQuoted` && !hasLawBlock(p),
  'a wrapper given options in a const': (p) =>
    p.role === `wrapperConst` && !hasLawBlock(p),
}
const LAW_BLOCK_BUILDS = {
  'an oracle file without a block comment': lawBlockFile([], { lead: `none` }),
  'an oracle file with only line comments': lawBlockFile([], { lead: `line` }),
  'a block comment after the first statement': lawBlockFile(
    [fence(contractLine())],
    { lead: `late` },
  ),
  'a law block after line comments': lawBlockFile([fence(contractLine())], {
    lead: `lineThenBlock`,
  }),
  'a law block that ends where the first statement starts': lawBlockFile(
    [fence(contractLine())],
    { lead: `adjacent` },
  ),
  'a wrapper that takes owns': lawBlockFile([], {
    role: `wrapper`,
    lead: `none`,
  }),
  'a companion module': lawBlockFile([], { role: `companion`, lead: `none` }),
  'owns only inside an assertion': lawBlockFile([], {
    role: `asserted`,
    lead: `none`,
  }),
  'a wrapper given a spread': lawBlockFile([], {
    role: `wrapperSpread`,
    lead: `none`,
  }),
  'a wrapper given a computed owns key': lawBlockFile([], {
    role: `wrapperComputed`,
    lead: `none`,
  }),
  'a wrapper given a quoted owns key': lawBlockFile([], {
    role: `wrapperQuoted`,
    lead: `none`,
  }),
  'a wrapper given options in a const': lawBlockFile([], {
    role: `wrapperConst`,
    lead: `none`,
  }),
}

const inLawBlock = (p) => isOracleFile(p) && hasLawBlock(p)
const CONTRACT_STATES = {
  'a law block without a fence': (p) => inLawBlock(p) && p.fences.length === 0,
  'a fence without an arrow line': (p) =>
    inLawBlock(p) && p.fences.length > 0 && !p.fences.some(isContract),
  'a contract': (p) => inLawBlock(p) && p.fences.some(isContract),
  'a contract whose only line has a quote in a regex': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        f.lines.length === 1 &&
        f.lines[0].kind === `contract` &&
        f.lines[0].helper === `regex`,
    ),
  'a contract whose only line has a slash in a regex class': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        f.lines.length === 1 &&
        f.lines[0].kind === `contract` &&
        f.lines[0].helper === `regexClass`,
    ),
  'a contract whose arrows are on result lines alone': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        isContract(f) &&
        !f.lines.some((line) => line.kind === `contract`) &&
        f.lines.some((line) => line.kind === `continuation`),
    ),
  'a contract in a plain block comment': (p) =>
    inLawBlock(p) && p.style === `plain` && p.fences.some(isContract),
  'a later block comment holds a contract': (p) =>
    inLawBlock(p) && p.extraBlock && !p.fences.some(isContract),
  'an unclosed contract fence': (p) =>
    inLawBlock(p) &&
    p.unclosed &&
    p.fences.length > 0 &&
    p.fences.findIndex(isContract) === p.fences.length - 1,
  'an arrow without a space': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        f.lines.some((line) => line.kind === `tightArrow`) &&
        !f.lines.some(
          (line) => line.kind === `contract` || line.kind === `resultOnly`,
        ),
    ),
  'an arrow only inside a string': (p) =>
    inLawBlock(p) &&
    !p.fences.some(isContract) &&
    p.fences.some((f) =>
      f.lines.some(
        (line) => line.kind === `continuation` && line.helper === `template`,
      ),
    ),
}
const CONTRACT_BUILDS = {
  'a law block without a fence': lawBlockFile([]),
  'a contract whose only line has a quote in a regex': lawBlockFile([
    fence({ kind: `contract`, helper: `regex` }),
  ]),
  'a contract whose only line has a slash in a regex class': lawBlockFile([
    fence({ kind: `contract`, helper: `regexClass` }),
  ]),
  'a fence without an arrow line': lawBlockFile([
    fence(
      { kind: `continuation`, helper: `expect` },
      { kind: `comment`, helper: `none` },
    ),
  ]),
  'a contract': lawBlockFile([fence(contractLine())]),
  'a contract whose arrows are on result lines alone': lawBlockFile([
    fence(
      { kind: `continuation`, helper: `none` },
      { kind: `resultOnly`, helper: `none` },
    ),
  ]),
  'a contract in a plain block comment': lawBlockFile([fence(contractLine())], {
    style: `plain`,
  }),
  'a later block comment holds a contract': lawBlockFile([], {
    extraBlock: true,
  }),
  'an arrow only inside a string': lawBlockFile([
    fence({ kind: `continuation`, helper: `template` }),
  ]),
  'an unclosed contract fence': lawBlockFile([fence(contractLine())], {
    unclosed: true,
  }),
  'an arrow without a space': lawBlockFile([
    fence({ kind: `tightArrow`, helper: `none` }),
  ]),
}

const contractLines = (p) =>
  inLawBlock(p)
    ? p.fences.filter(isContract).flatMap((f) => f.lines.filter(hasCallSide))
    : []
const PUBLIC_STATES = {
  ...Object.fromEntries(
    [...REPORTED, ...UNREPORTED.filter((h) => h !== `none`)].map((helper) => [
      `a contract line with ${helper}`,
      (p) => contractLines(p).some((line) => line.helper === helper),
    ]),
  ),
  'a helper on a continuation line': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        isContract(f) &&
        f.lines.some(
          (line) =>
            line.kind === `continuation` && REPORTED.includes(line.helper),
        ),
    ),
  'a continuation line that ends in pass': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        isContract(f) &&
        f.lines.some(
          (line) => line.kind === `continuation` && line.helper === `pass`,
        ),
    ),
  'a helper in a fence that is no contract': (p) =>
    inLawBlock(p) &&
    p.fences.some(
      (f) =>
        !isContract(f) &&
        f.lines.some(
          (line) => hasCallSide(line) && REPORTED.includes(line.helper),
        ),
    ),
}
const PUBLIC_BUILDS = {
  ...Object.fromEntries(
    [...REPORTED, ...UNREPORTED.filter((h) => h !== `none`)].map((helper) => [
      `a contract line with ${helper}`,
      lawBlockFile([fence(contractLine(`none`), contractLine(helper))]),
    ]),
  ),
  'a helper on a continuation line': lawBlockFile([
    fence(
      { kind: `continuation`, helper: `observe` },
      { kind: `resultOnly`, helper: `none` },
    ),
  ]),
  'a continuation line that ends in pass': lawBlockFile([
    fence(
      { kind: `continuation`, helper: `pass` },
      { kind: `resultOnly`, helper: `none` },
    ),
  ]),
  'a helper in a fence that is no contract': lawBlockFile([
    fence({ kind: `continuation`, helper: `differs` }),
    fence(contractLine()),
  ]),
}

const reachedOf = (states) => (plan) =>
  Object.entries(states)
    .filter(([, holds]) => holds(plan))
    .map(([name]) => name)

// A wrong answer for each law: its reports dropped, or moved down a line.
const corrupting = (messageId, change) => (trace) => {
  const observed = trace.find((o) => o.checkpoint === `reports`)
  if (!observed.value.some((report) => report.messageId === messageId))
    return undefined
  return trace.map((o) =>
    o.checkpoint === `reports` ? { ...o, value: change(o.value) } : o,
  )
}
const dropped = (messageId) =>
  corrupting(messageId, (reports) =>
    reports.filter((report) => report.messageId !== messageId),
  )
const moved = (messageId) =>
  corrupting(messageId, (reports) =>
    reports.map((report) =>
      report.messageId === messageId
        ? { ...report, line: report.line + 1 }
        : report,
    ),
  )

const LAWS = [
  {
    id: `lint.law-block.law-block`,
    law: `law block`,
    messageId: `missingLawBlock`,
    statement: `For every oracle file (one that calls oracleProperty, or passes an object literal with an owns key to a call outside an assertion), oracle/law-block reports missingLawBlock at line 1 exactly when no block comment comes before its first statement`,
    states: LAW_BLOCK_STATES,
    builds: LAW_BLOCK_BUILDS,
    calibrated: `an oracle file without a block comment`,
  },
  {
    id: `lint.law-block.contract`,
    law: `contract`,
    messageId: `missingContract`,
    statement: `For every oracle file with a law block (its first block comment before the first statement), oracle/law-block reports missingContract at the block's first line exactly when no fenced code block in it has an arrow line (a line whose comment, from its first // outside a string or a regular expression literal, starts with →)`,
    states: CONTRACT_STATES,
    builds: CONTRACT_BUILDS,
    calibrated: `a law block without a fence`,
  },
  {
    id: `lint.law-block.public-contract`,
    law: `public contract`,
    messageId: `contractNotPublic`,
    statement: `For every line of a law block's contract, oracle/law-block reports contractNotPublic once, naming the helper, exactly when the line's call side (its text before the first // outside a string or a regular expression literal) uses expect, assert, differs, observe, fc., or the identifier pass; a name in a string, after the //, as a property, or inside a longer name is no use.`,
    states: PUBLIC_STATES,
    builds: PUBLIC_BUILDS,
    calibrated: `a contract line with expect`,
  },
]

// The budget law, over the law-block law's histories.
const budgetCheck = (_plan, trace, expected) => {
  const budget = trace.find((o) => o.checkpoint === `budget`).value
  return differs(`budget`, `budget`, budget, expected.budget) ?? pass
}

const register = (law, check, calibrations) =>
  oracleProperty({
    id: law.id,
    owns: [`src/rules/law-block.js`],
    law: { statement: law.statement, authority: AUTHORITY, limits: LIMITS },
    histories: {
      arbitrary: planArbitrary,
      runs: RUNS,
      fixedSeeds: [FIXED_SEED],
      states: Object.keys(law.states),
      constructed: constructedOf(law.builds),
    },
    reached: reachedOf(law.states),
    model: (plan) => ({
      reports: predictReports(plan),
      budget: `within ${BUDGET_MS} ms`,
    }),
    driver,
    check,
    calibrations,
  })

for (const law of LAWS)
  register(law, checkOf(law.law, law.messageId), [
    {
      name: `the ${law.law} reports dropped`,
      law: law.law,
      history: { constructed: law.calibrated },
      corrupt: dropped(law.messageId),
    },
    {
      name: `the ${law.law} reports a line late`,
      law: law.law,
      history: { constructed: law.calibrated },
      corrupt: moved(law.messageId),
    },
  ])

register(
  {
    id: `lint.law-block.budget`,
    law: `budget`,
    statement: `For every rendered file, one lint with oracle/law-block alone finishes within 2000 ms.`,
    states: LAW_BLOCK_STATES,
    builds: LAW_BLOCK_BUILDS,
  },
  budgetCheck,
  [
    {
      name: `a lint over the budget`,
      law: `budget`,
      history: { constructed: `an oracle file without a block comment` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `budget`
            ? { ...o, value: `over ${BUDGET_MS} ms: ${BUDGET_MS + 1} ms` }
            : o,
        ),
    },
  ],
)
