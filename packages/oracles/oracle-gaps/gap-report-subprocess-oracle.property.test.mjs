/**
 * The shared mutation switch preserves JavaScript's value and evaluation
 * effects except at the selected operator. The native loader preserves its
 * delegate's metadata and source syntax while inserting that switch runtime.
 * Native resolution forwards its request and prevents unsafe evidence reuse.
 *
 * switch.b(site, true) // → true, or false when this site's mutant is selected
 * switch.cond(yes, no, value) // → value, or the selected forced truth value
 * load(url, context, delegate) // → delegate metadata plus instrumented ESM
 * resolve(request, context, delegate) // → delegate result, with native reuse disabled
 *
 * Baseline comparisons report operands and conservative infection evidence.
 * Recursive optional calls must keep a completed null result distinct from a
 * skipped call, including when a nested receiver throws. Native operators and
 * uninstrumented source executions predict those observations independently.
 * The loader grammar varies source endings, metadata, requests and module
 * formats. Parsing and tokens check source preservation, rather than checking
 * only that the output contains an import. Resolver histories include failure
 * and unwritable telemetry channels; transport histories receive those marks
 * in real child processes and check cached results against cold results.
 *
 * These are component-boundary contracts. OS loading, nested workers and
 * evidence-store receiving behavior are checked by the transport oracle and
 * native subprocess witnesses. Optional-source generation is bounded to the
 * lexical scopes and failure schedules declared below, not every JS program.
 */
import loaderFs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { vi } from 'vitest'
import * as loaderAPI from './child-schemata-loader.mjs'
import ts from 'typescript-for-tanstack-oracles'
import fc from 'fast-check'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { differs, oracleProperty, pass } from '../src/index.js'
import mutationSwitch from './mutation-switch.cjs'
import { initialize, load } from './child-schemata-loader.mjs'
import { instrument as switchInstrument } from './schemata.mjs'

// The shared switch owes the original JavaScript value with no active mutant,
// and the one selected operator's value when its site is active. A baseline
// comparison also reports its operands and conservative infection evidence;
// callbacks must not evaluate an operand again. Native JavaScript operators
// are the reference, not the switch's own comparator or classifier.
//
// A completed optional call returning null is distinct from a skipped call.
// If its receiver recursively evaluates the same call site and throws, the
// completed outer call still has to infect, and its active property mutant
// still has to throw. The generated source driver compares this boundary in
// functions, arrows, defaults, fields, script scope, and await arguments.
const SWITCH_VALUES = [
  `undefined`,
  `null`,
  `false`,
  `true`,
  `zero`,
  `negative zero`,
  `one`,
  `negative one`,
  `nan`,
  `infinity`,
  `empty string`,
  `numeric string`,
  `text`,
  `bigint`,
  `symbol`,
  `object one`,
  `object string`,
  `object throws`,
  `function`,
]
const SWITCH_OPS = [`===`, `!==`, `<`, `<=`, `>`, `>=`]
const SWITCH_OPPOSITE = {
  '===': `!==`,
  '!==': `===`,
  '<': `<=`,
  '<=': `<`,
  '>': `>=`,
  '>=': `>`,
}
// The native evaluator is a separately trusted language implementation. It
// predicts comparison values, errors and coercion effects directly from an
// operator, rather than reproducing production's comparison dispatch.
const NATIVE_SWITCH_COMPARE = Object.fromEntries(
  SWITCH_OPS.map((op) => [op, new Function(`a`, `b`, `return a ${op} b`)]),
)
function switchValue(index, effects) {
  const primitive = [
    undefined,
    null,
    false,
    true,
    0,
    -0,
    1,
    -1,
    NaN,
    Infinity,
    ``,
    `1`,
    `text`,
    1n,
    Symbol(`value`),
  ]
  if (index < primitive.length) return primitive[index]
  const value = index === 18 ? function callable() {} : {}
  value[Symbol.toPrimitive] = () => {
    effects.count++
    if (index === 17) throw new RangeError(`coercion`)
    return index === 16 ? `1` : 1
  }
  return value
}
const switchShape = (value, input) => ({
  kind: typeof value,
  value:
    value === null
      ? `null`
      : typeof value === `object` ||
          typeof value === `function` ||
          typeof value === `symbol`
        ? ``
        : Object.is(value, -0)
          ? `-0`
          : String(value),
  sameInput: Object.is(value, input),
})
function switchInputs(h) {
  const effects = { count: 0 }
  const a = switchValue(h.a, effects),
    b = h.same ? a : switchValue(h.b, effects)
  return { a, b, effects }
}
function switchOutcome(call, a) {
  try {
    return { value: switchShape(call(), a) }
  } catch (error) {
    return { error: error.name }
  }
}
const switchMethods = [`m`, `v`, `not`, `b`, `cond`, `chain`, ...SWITCH_OPS]
function nativeSwitchModel(h) {
  return switchMethods.map((method) => {
    const { a, b, effects } = switchInputs(h)
    const callbacks = []
    if (method !== `v`) callbacks.push([`hit`, 1])
    let result
    if (SWITCH_OPS.includes(method)) {
      if (h.active === null) callbacks.push([`operand`, 1, true, true])
      const reference = NATIVE_SWITCH_COMPARE[method]
      const swapped = NATIVE_SWITCH_COMPARE[SWITCH_OPPOSITE[method]]
      const object = (v) =>
        v !== null && (typeof v === `object` || typeof v === `function`)
      let infects = object(a) || object(b)
      if (h.active === null && !infects) {
        try {
          infects = reference(a, b) !== swapped(a, b)
        } catch {
          /* A throwing primitive comparison records no infection. */
        }
      }
      if (h.active === null && infects) callbacks.push([`infect`, 1])
      result = switchOutcome(
        () => (h.active === 1 ? swapped : reference)(a, b),
        a,
      )
    } else {
      const operations = {
        m: () => h.active === 1,
        v: () => a,
        not: () => (h.active === 1 ? a : !a),
        b: () => (h.active === 1 ? !h.boolean : h.boolean),
        cond: () => (h.active === 1 ? true : h.active === 2 ? false : a),
        chain: () => {
          if (h.active === 1 && a == null) throw new TypeError(`nullish`)
          return a
        },
      }
      if ([`m`, `not`, `b`].includes(method)) callbacks.push([`infect`, 1])
      if (method === `cond`)
        callbacks.push(
          [`hit`, 2],
          [`infect`, a ? 2 : 1],
          [`outcome`, 1, Boolean(a)],
        )
      if (method === `chain` && a == null) callbacks.push([`infect`, 1])
      result = switchOutcome(operations[method], a)
    }
    return { method, result, callbacks, coercions: effects.count }
  })
}
function runSharedSwitch(h, observe) {
  const rows = switchMethods.map((method) => {
    const { a, b, effects } = switchInputs(h)
    const callbacks = []
    const runtime = mutationSwitch({
      active: h.active,
      hit: (id) => callbacks.push([`hit`, id]),
      infect: (id) => callbacks.push([`infect`, id]),
      operand: (id, left, right) =>
        callbacks.push([
          `operand`,
          id,
          Object.is(left, a),
          Object.is(right, b),
        ]),
      outcome: (id, value) => callbacks.push([`outcome`, id, value]),
    })
    const operations = {
      m: () => runtime.m(1),
      v: () => runtime.v(a),
      not: () => runtime.not(1, a),
      b: () => runtime.b(1, h.boolean),
      cond: () => runtime.cond(1, 2, a),
      chain: () => runtime.chain(1, a),
    }
    const result = switchOutcome(
      SWITCH_OPS.includes(method)
        ? () => runtime.cmp(1, a, b, method)
        : operations[method],
      a,
    )
    return { method, result, callbacks, coercions: effects.count }
  })
  observe(`runtime`, rows)
}
const SWITCH_STATES = SWITCH_VALUES.map((v) => `operand ${v}`).concat([
  `unmutated`,
  `selected`,
  `other selected`,
  `false condition`,
  `true condition`,
  `false literal`,
  `true literal`,
  `false branch selected`,
  `reference shared`,
  `reference distinct`,
])
const SWITCH_BASE = { active: null, a: 4, b: 6, boolean: true, same: false }
const switchReached = (h) => [
  `operand ${SWITCH_VALUES[h.a]}`,
  h.active === null
    ? `unmutated`
    : h.active === 1
      ? `selected`
      : `other selected`,
  h.a <= 2 || h.a === 4 || h.a === 5 || h.a === 8 || h.a === 10
    ? `false condition`
    : `true condition`,
  h.boolean ? `true literal` : `false literal`,
  ...(h.active === 2 ? [`false branch selected`] : []),
  ...(h.a >= 15 && (h.same || h.b >= 15)
    ? [h.same ? `reference shared` : `reference distinct`]
    : []),
]
oracleProperty({
  id: `oracle-gaps.subprocess-switch`,
  owns: [`oracle-gaps/mutation-switch.cjs`],
  law: {
    statement: `For every emitted operator and legal operand, the switch preserves the original result or applies exactly the selected mutation, and its baseline callbacks report reach, operands, infection and original branch outcomes without extra coercion.`,
    authority: `schemata.mjs operator contract (lines 1–56), and capture-setup.mjs baseline infection/operand contract.`,
    limits: `The grammar includes every comparison, primitive kind, coercing objects and callable references, with bounded primitive contents. The emitted optional-call protocol is judged by the adjacent source property; process transport is judged separately.`,
  },
  histories: {
    arbitrary: fc.record({
      active: fc.constantFrom(null, 1, 2, 99),
      a: fc.integer({ min: 0, max: SWITCH_VALUES.length - 1 }),
      b: fc.integer({ min: 0, max: SWITCH_VALUES.length - 1 }),
      boolean: fc.boolean(),
      same: fc.boolean(),
    }),
    runs: 100,
    fixedSeeds: [20261207],
    states: SWITCH_STATES,
    bases: 1,
    constructed: [
      ...SWITCH_VALUES.map((v, a) => ({
        name: `operand ${v}`,
        enters: [`operand ${v}`],
        build: (h) => ({ ...h, a }),
      })),
      {
        name: `unmutated`,
        enters: [`unmutated`],
        build: (h) => ({ ...h, active: null }),
      },
      {
        name: `selected`,
        enters: [`selected`],
        build: (h) => ({ ...h, active: 1 }),
      },
      {
        name: `other selected`,
        enters: [`other selected`],
        build: (h) => ({ ...h, active: 99 }),
      },
      {
        name: `false condition`,
        enters: [`false condition`],
        build: (h) => ({ ...h, a: 2 }),
      },
      {
        name: `false literal`,
        enters: [`false literal`],
        build: (h) => ({ ...h, boolean: false }),
      },
      {
        name: `true literal`,
        enters: [`true literal`],
        build: (h) => ({ ...h, boolean: true }),
      },
      {
        name: `false branch selected`,
        enters: [`false branch selected`],
        build: (h) => ({ ...h, active: 2, a: 3 }),
      },
      {
        name: `reference shared`,
        enters: [`reference shared`],
        build: (h) => ({ ...h, a: 15, b: 15, same: true }),
      },
      {
        name: `reference distinct`,
        enters: [`reference distinct`],
        build: (h) => ({ ...h, a: 15, b: 15, same: false }),
      },
      {
        name: `true condition`,
        enters: [`true condition`],
        build: (h) => ({ ...h, a: 3 }),
      },
    ],
    fixed: [{ name: `unchanged primitive comparisons`, history: SWITCH_BASE }],
  },
  reached: switchReached,
  model: nativeSwitchModel,
  driver: runSharedSwitch,
  check: (_h, trace, expected) =>
    differs(`runtime`, `runtime semantics`, trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: `a lost operator result`,
      law: `runtime semantics`,
      history: { fixed: `unchanged primitive comparisons` },
      corrupt: (trace) => trace.map((row) => ({ ...row, value: [] })),
    },
  ],
})

const SWITCH_CALL_SCOPES = [
  `function`,
  `arrow`,
  `default`,
  `field`,
  `script`,
  `await`,
  `super`,
]
const SWITCH_CALL_PHASES = [`none`, `receiver`, `argument`, `body`]
const SWITCH_CALL_BASE = {
  scope: `function`,
  phase: `receiver`,
  depth: 0,
  mode: `call`,
  missing: false,
  payload: `null`,
  active: true,
  args: 1,
  value: 7,
}
const switchCallStates = (h, trace) => {
  const phases =
    trace.find((row) => row.checkpoint === `call`)?.value.phases ?? {}
  const failures = SWITCH_CALL_PHASES.filter(
    (phase) => phase !== `none` && phases[phase] > 0,
  ).map((phase) => `nested ${phase} failure`)
  return [
    `scope ${h.scope}`,
    h.missing ? `call skipped` : `call completed`,
    `payload ${h.payload}`,
    `mode ${h.mode}`,
    ...(failures.length ? failures : [`no nested failure`]),
  ]
}
const SWITCH_CALL_STATES = SWITCH_CALL_SCOPES.map((v) => `scope ${v}`).concat(
  [
    `no nested failure`,
    `nested receiver failure`,
    `nested argument failure`,
    `nested body failure`,
  ],
  [
    `call skipped`,
    `call completed`,
    `payload null`,
    `payload undefined`,
    `payload value`,
    `mode call`,
    `mode property`,
  ],
)
// This grammar renders one optional call/property site. The nested invocation
// varies where it stops before returning to the outer invocation. The model
// needs no evaluation stack: the outer call's actual completion decides whether
// replacing its final optional access with a plain access must throw.
function switchCallSource(h) {
  const args = Array.from(
    { length: h.args },
    (_, i) =>
      `${h.scope === `await` && i === 0 ? `await ` : ``}argument(n, ${i})`,
  ).join(`, `)
  const expression =
    h.mode === `property` ? `getBox(n)?.value?.x` : `getFn(n)?.(${args})?.x`
  const payload = h.payload === `value` ? `{ x: ${h.value} }` : h.payload
  const recursive =
    h.scope === `await` || h.scope === `script`
      ? ``
      : `if (n > 0) { try { invoke(n - 1) } catch {} }`
  const definitions = `function getBox(n) { return ${h.missing ? `null` : `{ value: ${payload} }`} }\nfunction argument(n, i) { if (n === 0 && ${JSON.stringify(h.phase)} === 'argument') { report.argument++; throw new Error('argument') }; return i }\nfunction getFn(n) { if (n === 0 && ${JSON.stringify(h.phase)} === 'receiver') { report.receiver++; throw new Error('receiver') }; return ${h.missing ? `undefined` : `function (...args) { if (args.length !== ${h.args}) return { x: 'wrong arguments' }; if (n === 0 && ${JSON.stringify(h.phase)} === 'body') { report.body++; throw new Error('body') }; ${recursive} return ${payload} }`} }\n`
  const forms = {
    function: `function invoke(n) { return ${expression} }`,
    arrow: `const invoke = n => ${expression}`,
    default: `function invoke(n, result = ${expression}) { return result }`,
    field: `function invoke(n) { return new class { value = ${expression} }().value }`,
    script: `const n = ${h.depth + 1}`,
    await: `async function invoke(n) { return ${expression} }`,
    super: `class Parent { constructor(value) { this.value = value } } class Child extends Parent { constructor(n) { super(${expression}) } } function invoke(n) { return new Child(n).value }`,
  }
  return `${definitions}${forms[h.scope]}\nreturn ${h.scope === `script` ? expression : `invoke(${h.depth + 1})`}`
}
function switchCallModel(h) {
  const phases = { receiver: 0, argument: 0, body: 0 }
  if (
    h.mode === `call` &&
    !h.missing &&
    ![`await`, `script`].includes(h.scope) &&
    h.phase !== `none` &&
    (h.phase !== `argument` || h.args > 0)
  )
    phases[h.phase] = 1
  return {
    phases,
    result:
      h.missing || ((!h.active || h.scope === `super`) && h.payload !== `value`)
        ? { value: switchShape(undefined, undefined) }
        : h.payload === `value`
          ? { value: switchShape(h.value, undefined) }
          : { error: `TypeError` },
    hit: h.scope !== `super`,
    infected: h.scope !== `super` && !h.missing && h.payload !== `value`,
  }
}
async function runSwitchCall(h, observe) {
  const raw = switchCallSource(h)
  const { childCode: code, mutants } = switchInstrument(
    ts,
    `switch-call.js`,
    raw,
    `switch-call.js`,
  )
  const site = mutants.find((m) => m.operator === `optional-chain`)
  const hits = [],
    infected = []
  const runtime = mutationSwitch({
    active: h.active ? (site?.number ?? null) : null,
    hit: (id) => hits.push(id),
    infect: (id) => infected.push(id),
    outcome() {},
  })
  const previous = globalThis.__oracleGapsChild
  globalThis.__oracleGapsChild = runtime
  let result
  const phases = { receiver: 0, argument: 0, body: 0 }
  try {
    result = {
      value: switchShape(await new Function(`report`, code)(phases), undefined),
    }
  } catch (error) {
    result = { error: error.name }
  } finally {
    globalThis.__oracleGapsChild = previous
  }
  observe(`call`, {
    result,
    phases,
    hit: site ? hits.includes(site.number) : false,
    infected: site ? infected.includes(site.number) : false,
  })
}
oracleProperty({
  id: `oracle-gaps.subprocess-switch-optional-calls`,
  owns: [`oracle-gaps/mutation-switch.cjs`],
  law: {
    statement: `Emitted optional calls and chains preserve native outcomes for the selected property mutation, including reentrant receiver, argument and body failures; arguments in the guarded super region retain the original outcome because they have no mutation site.`,
    authority: `schemata.mjs optional-chain operator and guarded-super contracts, with JavaScript optional-call evaluation semantics; issue #387 preserves mutant behavior across realms.`,
    limits: `Generated synchronous reentrancy has depth 0..3, one call site, zero to three arguments and null, undefined or object results. Await arguments exercise scope preservation without nested asynchronous calls; interleaved asynchronous reentrancy is not established here.`,
  },
  histories: {
    arbitrary: fc.record({
      scope: fc.constantFrom(...SWITCH_CALL_SCOPES),
      mode: fc.constantFrom(`call`, `property`),
      phase: fc.constantFrom(...SWITCH_CALL_PHASES),
      depth: fc.integer({ min: 0, max: 3 }),
      missing: fc.boolean(),
      payload: fc.constantFrom(`null`, `undefined`, `value`),
      active: fc.boolean(),
      args: fc.integer({ min: 0, max: 3 }),
      value: fc.integer({ min: -10, max: 10 }),
    }),
    runs: 100,
    fixedSeeds: [20261207],
    states: SWITCH_CALL_STATES,
    bases: 1,
    constructed: [
      ...SWITCH_CALL_SCOPES.map((scope) => ({
        name: `scope ${scope}`,
        enters: [`scope ${scope}`],
        build: (h) => ({
          ...h,
          scope,
          mode: `call`,
          missing: false,
          args: 1,
          payload: `null`,
          active: true,
          depth: 0,
          phase: `none`,
        }),
      })),
      ...SWITCH_CALL_PHASES.map((phase) => ({
        name: `failure ${phase}`,
        enters: [
          phase === `none` ? `no nested failure` : `nested ${phase} failure`,
        ],
        build: (h) => ({
          ...h,
          phase,
          scope: `function`,
          mode: `call`,
          depth: 0,
          args: 1,
          missing: false,
          active: true,
          payload: `null`,
        }),
      })),
      {
        name: `call skipped`,
        enters: [`call skipped`],
        build: (h) => ({ ...h, missing: true }),
      },
      {
        name: `call completed`,
        enters: [`call completed`],
        build: (h) => ({ ...h, missing: false }),
      },
      ...[`call`, `property`].map((mode) => ({
        name: `mode ${mode}`,
        enters: [`mode ${mode}`],
        build: (h) => ({
          ...h,
          mode,
          missing: false,
          payload: `null`,
          active: true,
        }),
      })),
      ...[`null`, `undefined`, `value`].map((payload) => ({
        name: `payload ${payload}`,
        enters: [`payload ${payload}`],
        build: (h) => ({ ...h, payload }),
      })),
    ],
    fixed: [
      { name: `receiver throws during reentry`, history: SWITCH_CALL_BASE },
    ],
  },
  reached: switchCallStates,
  model: switchCallModel,
  driver: runSwitchCall,
  check: (_h, trace, expected) =>
    differs(`call`, `optional-call evaluation`, trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: `a completed call treated as skipped`,
      law: `optional-call evaluation`,
      history: { fixed: `receiver throws during reentry` },
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            result: { value: switchShape(undefined, undefined) },
          },
        })),
    },
  ],
})

// BEGIN LOADER ORACLE
// The load hook changes a program's envelope, not its meaning: a selected
// ESM file gains one runtime import, its body tokens and initial hashbang stay
// valid, and Node receives every field returned by the next loader. A hashbang
// at EOF is a complete JavaScript program, even without a trailing newline.
// The independent TypeScript parser checks syntax and token preservation;
// metadata values come from the history, never the production loader.
const loaderTerminators = {
  none: ``,
  lf: `\n`,
  crlf: `\r\n`,
  cr: `\r`,
  ls: `\u2028`,
  ps: `\u2029`,
  eof: ``,
}
const loaderSource = (h) => {
  const header =
    h.shebang === `none`
      ? ``
      : `#!${h.interpreter}${loaderTerminators[h.shebang]}`
  return h.shebang === `eof`
    ? header
    : `${header}export const marker = ${JSON.stringify(h.literal)}`
}
// Token ranges for imports are removed only from the observed program view.
// Their count and destination are checked separately, so no added import can
// disappear from the judgment. Whitespace differences remain an allowed choice.
const loaderProgram = (source) => {
  const parsed = ts.createSourceFile(
    `source.mjs`,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  const imports = parsed.statements.filter(ts.isImportDeclaration)
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  )
  const tokens = []
  for (
    let kind = scanner.scan();
    kind !== ts.SyntaxKind.EndOfFileToken;
    kind = scanner.scan()
  ) {
    const at = scanner.getTokenPos()
    if (!imports.some((node) => at >= node.getStart(parsed) && at < node.end))
      tokens.push([kind, scanner.getTokenText()])
  }
  return {
    syntax: parsed.parseDiagnostics.length === 0,
    imports: imports.map((node) => node.moduleSpecifier.text),
    tokens,
  }
}
const loaderMetadata = (h) => ({
  format: h.format,
  shortCircuit: h.shortCircuit,
  responseURL: `file:///virtual/${h.tag}.mjs`,
  extension: h.metadata,
})
const loaderStates = [
  `selected ESM`,
  `unchanged format`,
  `unselected file`,
  `nonfile URL`,
  ...Object.keys(loaderTerminators).map((kind) => `hashbang ${kind}`),
]
const loaderArbitrary = fc.record({
  request: fc.constantFrom(`selected`, `other`, `builtin`),
  format: fc.constantFrom(`module`, `commonjs`, `module-typescript`, `custom`),
  shebang: fc.constantFrom(...Object.keys(loaderTerminators)),
  interpreter: fc.constantFrom(
    `/usr/bin/env node`,
    `/bin/node`,
    `node --flag`,
    `a b`,
  ),
  literal: fc.string({ unit: `binary`, maxLength: 24 }),
  shortCircuit: fc.boolean(),
  tag: fc.integer({ min: 0, max: 99 }),
  metadata: fc.record({ marker: fc.integer(), enabled: fc.boolean() }),
})
const delegatedLoaderHistory = (h) => ({
  ...h,
  literal: `delegated:${h.literal}`,
  interpreter: `${h.interpreter}-delegated`,
})
const loaderSelected = (h) => h.request === `selected` && h.format === `module`
const loaderReach = (h) => [
  `hashbang ${h.shebang}`,
  ...(loaderSelected(h) ? [`selected ESM`] : []),
  ...(h.request === `selected` && h.format !== `module`
    ? [`unchanged format`]
    : []),
  ...(h.request === `other` ? [`unselected file`] : []),
  ...(h.request === `builtin` ? [`nonfile URL`] : []),
]

oracleProperty({
  id: `oracle-gaps.subprocess-loader`,
  owns: [`oracle-gaps/child-schemata-loader.mjs`],
  law: {
    statement: `The native loader substitutes only a selected ESM file, preserving valid syntax, its initial hashbang, original body tokens and source strings, and every delegated result field; exactly one runtime import is added and every load delegates exactly once. Other formats and paths are unchanged.`,
    authority: `Issue #387's harness-only instrumentation contract; Node.js module customization hooks, load(url, context, nextLoad), which return format and source; ECMAScript lexical grammar HashbangComment and LineTerminator.`,
    limits: `Program bodies are one string-valued named export, or empty for an EOF hashbang, with four representative interpreter strings and literals of up to 24 Unicode code points. TypeScript is the independent JavaScript syntax recognizer. Actual Node imports and worker propagation have separate native witnesses in oracle-gaps-child-schemata.test.ts. CommonJS, TypeScript and custom-loader formats keep their original source.`,
  },
  histories: {
    arbitrary: loaderArbitrary,
    runs: 25,
    fixedSeeds: [20261207],
    states: loaderStates,
    bases: 1,
    constructed: [
      ...Object.keys(loaderTerminators).map((shebang) => ({
        name: `selected ESM hashbang ${shebang}`,
        enters: [`selected ESM`, `hashbang ${shebang}`],
        build: (base) => ({
          ...base,
          request: `selected`,
          format: `module`,
          shebang,
        }),
      })),
      {
        name: `unselected file`,
        enters: [`unselected file`],
        build: (base) => ({ ...base, request: `other`, format: `module` }),
      },
      {
        name: `nonfile URL`,
        enters: [`nonfile URL`],
        build: (base) => ({ ...base, request: `builtin` }),
      },
      {
        name: `unchanged format`,
        enters: [`unchanged format`],
        build: (base) => ({ ...base, request: `selected`, format: `commonjs` }),
      },
    ],
  },
  // A model of preservation: the caller-supplied result fields and program
  // tokens are owed unchanged. Only the runtime-import count is conditional.
  model: (h) => ({
    calls: 1,
    metadata: loaderMetadata(h),
    syntax: true,
    tokens: loaderProgram(
      loaderSource(loaderSelected(h) ? h : delegatedLoaderHistory(h)),
    ).tokens,
    runtimeImports: loaderSelected(h) ? 1 : 0,
    foreignImports: 0,
    hashbang:
      h.shebang === `none`
        ? null
        : `#!${loaderSelected(h) ? h.interpreter : delegatedLoaderHistory(h).interpreter}`,
  }),
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), `gap-loader-`))
    try {
      const file = join(dir, `source.mjs`),
        manifest = join(dir, `sources.json`),
        runtime = join(dir, `runtime.cjs`)
      const source = loaderSource(h),
        runtimeURL = pathToFileURL(runtime).href
      writeFileSync(manifest, JSON.stringify([[file, source]]))
      initialize({ manifest, runtime })
      let calls = 0
      const got = await load(
        h.request === `builtin`
          ? `node:fs`
          : pathToFileURL(
              h.request === `selected` ? file : join(dir, `other.mjs`),
            ).href,
        {},
        async () => {
          calls++
          return {
            ...loaderMetadata(h),
            source: loaderSource(delegatedLoaderHistory(h)),
          }
        },
      )
      const { source: served, ...metadata } = got
      const parsed = loaderProgram(served)
      for (const state of loaderReach(h)) observe(`reach`, state)
      observe(`result`, {
        calls,
        metadata,
        syntax: parsed.syntax,
        tokens: parsed.tokens,
        runtimeImports: parsed.imports.filter((url) => url === runtimeURL)
          .length,
        foreignImports: parsed.imports.filter((url) => url !== runtimeURL)
          .length,
        // Tokenization skips hashbang trivia. Compare its complete line,
        // including absence, independently of program-token preservation.
        hashbang: /^#![^\r\n\u2028\u2029]*/.exec(served)?.[0] ?? null,
      })
    } catch (error) {
      observe(`result`, { error: error.name })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    differs(
      `result`,
      `native loading`,
      trace.find((row) => row.checkpoint === `result`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `hashbang interpreter has an extra suffix`,
      law: `native loading`,
      history: { constructed: `selected ESM hashbang eof` },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: {
                  ...row.value,
                  hashbang: `${row.value.hashbang}-delegated`,
                },
              }
            : row,
        ),
    },
    {
      name: `unrequested hashbang added`,
      law: `native loading`,
      history: { constructed: `selected ESM hashbang none` },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? { ...row, value: { ...row.value, hashbang: `#!/extra` } }
            : row,
        ),
    },
    {
      name: `delegated format discarded`,
      law: `native loading`,
      history: { constructed: `selected ESM hashbang lf` },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: {
                  ...row.value,
                  metadata: { ...row.value.metadata, format: undefined },
                },
              }
            : row,
        ),
    },
  ],
})

// Native resolution can consult package exports, imports and missing paths
// before load() sees a file. Those hidden reads are not a complete cache key.
// Until that key is observed, every non-builtin resolution marks its unit
// uncacheable before forwarding, including a resolution that rejects. Builtins
// consult no package files. Either the log event or lost-input marker survives
// a failure of the other telemetry channel; logging never changes delegation.
const loaderResolutionKinds = [`builtin`, `relative`, `file`, `package`, `data`]
const loaderResolutionModes = [
  `off`,
  `healthy`,
  `marker blocked`,
  `log blocked`,
]
const loaderResolutionArbitrary = fc.record({
  kind: fc.constantFrom(...loaderResolutionKinds),
  mode: fc.constantFrom(...loaderResolutionModes),
  reject: fc.boolean(),
  tag: fc.integer({ min: 0, max: 99 }),
})
const loaderResolutionRequest = (h) =>
  ({
    builtin: `node:fs`,
    relative: `./dep-${h.tag}.mjs`,
    file: `file:///virtual/dep-${h.tag}.mjs`,
    package: `dep-${h.tag}`,
    data: `data:text/javascript,export default ${h.tag}`,
  })[h.kind]
const loaderResolutionState = (h) => [
  `resolution ${h.kind}`,
  `telemetry ${h.mode}`,
  ...(h.reject ? [`failed resolution`] : []),
]
oracleProperty({
  id: `oracle-gaps.native-resolution`,
  owns: [`oracle-gaps/child-schemata-loader.mjs`],
  law: {
    statement: `Before delegating a non-builtin native resolution, the harness makes its unit ineligible for cache reuse, including when resolution fails; builtin resolution adds no such mark, and telemetry failures preserve the delegated result or error.`,
    authority: `The gap CLI's adopted cold-versus-cached equality law in gap-report-oracle.property.test.mjs; Node module customization resolve(specifier, context, nextResolve) and node:module isBuiltin.`,
    limits: `One controlled resolution per history and existing writable log parent directories. Lost marker or log append can fail independently; simultaneous loss of both channels follows the existing lost-telemetry limit. Native selected-source, dependency, exports-redirection and missing-dependency edits have receiving cache histories in gap-report-transport-oracle.property.test.mjs.`,
  },
  histories: {
    arbitrary: loaderResolutionArbitrary,
    runs: 25,
    fixedSeeds: [20261207],
    bases: 1,
    states: [
      ...loaderResolutionKinds.map((kind) => `resolution ${kind}`),
      ...loaderResolutionModes.map((mode) => `telemetry ${mode}`),
      `failed resolution`,
    ],
    constructed: [
      ...loaderResolutionKinds.map((kind) => ({
        name: `native ${kind}`,
        enters: [`resolution ${kind}`],
        build: (base) => ({ ...base, kind, mode: `healthy` }),
      })),
      ...loaderResolutionModes.map((mode) => ({
        name: `channel ${mode}`,
        enters: [`telemetry ${mode}`],
        build: (base) => ({ ...base, mode, kind: `relative` }),
      })),
      {
        name: `missing dependency`,
        enters: [`failed resolution`, `resolution relative`],
        build: (base) => ({
          ...base,
          mode: `healthy`,
          kind: `relative`,
          reject: true,
        }),
      },
    ],
  },
  model: (h) => ({
    calls: 1,
    request: loaderResolutionRequest(h),
    context: { conditions: [`condition-${h.tag}`] },
    status: h.reject ? `rejected` : `returned`,
    result: h.reject
      ? {
          name: `Error`,
          code: `ERR_MODULE_NOT_FOUND`,
          message: `missing-${h.tag}`,
        }
      : {
          url: `file:///virtual/${h.tag}.mjs`,
          format: `module`,
          shortCircuit: false,
        },
    unexpectedWrites: 0,
    uncacheable: h.mode !== `off` && h.kind !== `builtin`,
    uncacheableAtDelegation: h.mode !== `off` && h.kind !== `builtin`,
  }),
  driver: async (h, observe) => {
    const dir = mkdtempSync(join(tmpdir(), `gap-resolve-`))
    try {
      const manifest = join(dir, `sources.json`),
        log = join(dir, `events.jsonl`)
      writeFileSync(manifest, `[]`)
      if (h.mode === `marker blocked`) loaderFs.mkdirSync(`${log}.lost`)
      if (h.mode === `log blocked`) loaderFs.mkdirSync(log)
      initialize({
        manifest,
        runtime: join(dir, `runtime.cjs`),
        ...(h.mode === `off` ? {} : { log }),
      })
      const specifier = loaderResolutionRequest(h)
      const context = { conditions: [`condition-${h.tag}`] }
      let calls = 0,
        seen,
        result,
        status
      const cacheMark = () => {
        let logged = false,
          marked = false
        try {
          logged = loaderFs
            .readFileSync(log, `utf8`)
            .split(`\n`)
            .some((line) => line && JSON.parse(line)[0] === `U`)
        } catch {
          /* The marker can carry the mark. */
        }
        try {
          marked = loaderFs.statSync(`${log}.lost`).isFile()
        } catch {
          /* The log can carry the mark. */
        }
        return logged || marked
      }
      let uncacheableAtDelegation
      const next = async (_specifier, given) => {
        uncacheableAtDelegation = cacheMark()
        calls++
        seen = { request: _specifier, context: given }
        if (h.reject)
          throw Object.assign(new Error(`missing-${h.tag}`), {
            code: `ERR_MODULE_NOT_FOUND`,
          })
        return {
          url: `file:///virtual/${h.tag}.mjs`,
          format: `module`,
          shortCircuit: false,
        }
      }
      // A faulty off-mode guard must not leave undefined.lost in the caller's
      // checkout. Observe that forbidden write attempt at the fs boundary.
      let unexpectedWrites = 0
      const guardedWrites = [`appendFileSync`, `writeFileSync`].map(
        (method) => {
          const original = loaderFs[method]
          return vi
            .spyOn(loaderFs, method)
            .mockImplementation((path, ...args) => {
              if (path === undefined || path === `undefined.lost`) {
                unexpectedWrites++
                throw Object.assign(new Error(`unattached telemetry write`), {
                  code: `EACCES`,
                })
              }
              return original(path, ...args)
            })
        },
      )
      syncBuiltinESMExports()
      try {
        // An absent hook has Node's default transparent delegation. This made
        // the strengthened law RED before the resolve hook was added.
        result = await (loaderAPI.resolve
          ? loaderAPI.resolve(specifier, context, next)
          : next(specifier, context))
        status = `returned`
      } catch (error) {
        status = `rejected`
        result = { name: error.name, code: error.code, message: error.message }
      } finally {
        for (const spy of guardedWrites) spy.mockRestore()
        syncBuiltinESMExports()
      }
      let logged = false,
        marked = false
      try {
        logged = loaderFs
          .readFileSync(log, `utf8`)
          .split(`\n`)
          .some((line) => line && JSON.parse(line)[0] === `U`)
      } catch {
        /* The other channel must carry the mark. */
      }
      try {
        marked = loaderFs.statSync(`${log}.lost`).isFile()
      } catch {
        /* The other channel must carry the mark. */
      }
      for (const state of loaderResolutionState(h)) observe(`reach`, state)
      observe(`result`, {
        calls,
        ...seen,
        status,
        result,
        unexpectedWrites,
        uncacheable: logged || marked,
        uncacheableAtDelegation,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) =>
    differs(
      `result`,
      `native cache safety`,
      trace.find((row) => row.checkpoint === `result`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `cache mark arrives after delegation`,
      law: `native cache safety`,
      history: { constructed: `missing dependency` },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: { ...row.value, uncacheableAtDelegation: false },
              }
            : row,
        ),
    },
    {
      name: `native resolution stays cacheable`,
      law: `native cache safety`,
      history: { constructed: `missing dependency` },
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? { ...row, value: { ...row.value, uncacheable: false } }
            : row,
        ),
    },
  ],
})
