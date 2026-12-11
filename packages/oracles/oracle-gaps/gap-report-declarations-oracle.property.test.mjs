/**
 * This oracle owns the promise that one reader decides what an oracle file
 * is and what its `owns` lists name, for the gap check and for lint alike,
 * and that it reads an `owns` list in any standard JavaScript form, checked
 * on what the reader returns for one rendered test file. It owns
 * `oracle-gaps/declarations.mjs`.
 *
 * ```ts
 * declarationsOf(path, `oracleProperty({ 'owns': ['src/a.ts'] })`) // → an oracle file that owns src/a.ts; the call names owns
 * declarationsOf(path, `const owns = ['src/a.ts']; oracleProperty({ owns })`) // → owns src/a.ts
 * declarationsOf(path, `const base = { id: 'x' }; oracleProperty({ ...base })`) // → the call is missing owns
 * declarationsOf(path, `function r(o) { oracleProperty({ ...o }) }`) // → owns nothing; the call is unknown
 * declarationsOf(path, `oracleProperty({ owns: lists() })`) // → a problem: the list is not a literal list
 * declarationsOf(path, `expect(x).toEqual({ owns: ['src/a.ts'] })`) // → no oracle file
 * declarationsOf(path, text); declarationsOf(path, text) // → one parse: the second reading is the first
 * ```
 *
 * Why does `{ ...o }` own nothing without a problem, while `{ owns: lists() }`
 * refuses the run? The reader reads the file, not the run. A spread of a
 * parameter is how a wrapper forwards its caller's list, and the caller's
 * call names that list, so the spread may carry `owns` unseen. A list that
 * a call returns is the oracle's own list, and the reader cannot read it,
 * so an entry it hides would hide gaps.
 *
 * Three parts make the reader. A value is read through parentheses, `as`,
 * `satisfies`, `!`, and `<T>x`, and through each identifier that a `const`
 * in scope binds; the nearest block, function, loop, or catch clause that
 * binds the name decides. An object's properties are its own and those of
 * each object it spreads, and it is opaque when it spreads another value or
 * has a computed key whose value is not a literal (a computed literal other
 * than the string `owns`, such as `[0]`, is an ordinary key). An `owns` list
 * is an array of strings, plain template literals, and spreads of such
 * arrays. The file is parsed with the TypeScript copy that the build puts in
 * `dist`, the one the published package carries.
 *
 * The laws, from the decisions by Kyle Mathews (GitHub KyleAMathews) of
 * 2026-12-10 (one source of truth for lint and the gap check, an `owns`
 * list in any standard JavaScript form, and, on the review of this change,
 * an empty list reported, a computed literal key read as an ordinary key,
 * the dist compiler, and a 2000 ms budget) and the gap check's ownership
 * rules (owners.mjs, maintainer decisions of 2026-11-10 and 2026-11-11):
 *
 * - `oracle file`: for every test file, it is an oracle file exactly when it
 *   calls `oracleProperty`, or passes an object with an `owns` key to a call
 *   outside an assertion's arguments (`expect`, a binding from Node's
 *   `assert`).
 * - `entries`: its entries are, with repeats, the strings of every list of
 *   such an `owns` key that the reader can read, each list once however
 *   many spreads reach it, so a chain of constants that spreads its
 *   predecessor twice reads in linear time.
 * - `problem`: it names a problem exactly when one of those lists, or one
 *   of their entries, cannot be read, and the problem is one of theirs.
 * - `calls`: each `oracleProperty` call, in order and at its line, names
 *   `owns` when its options have an `owns` key; is `empty` instead when
 *   every such key's list reads as a list with no entries and the options
 *   are not opaque; is `missing` when it has no argument or its options are
 *   an object that is not opaque and has none; and is `unknown` otherwise.
 *   Its span runs from `oracleProperty(` to the call's `)`.
 * - `compiler`: the reader parses with the TypeScript copy in `dist` when
 *   the build made one, and with the development alias otherwise, and a
 *   reading that names no TypeScript uses that compiler.
 * - `budget`: one reading of a rendered file finishes within 2000 ms. A
 *   reading takes milliseconds (about 32 ms for the repository's largest
 *   test file), so the budget rejects only a reader that grows with the
 *   file or its scopes.
 * - `parses`: a reading of the path and text just read, with the same
 *   TypeScript, parses nothing; another path, text, or TypeScript parses
 *   again. The two lint rules read each file one after the other, so lint
 *   parses each file once.
 *
 * When a law breaks, the gap check credits an oracle with code it does not judge, or
 * judges none of the code an oracle names, and lint disagrees with it.
 *
 * The model computes all four from the plan alone: each call's callee
 * (`oracleProperty`, a wrapper by name or through a namespace import, and
 * the assertions: `expect`, an aliased `expect`, a computed matcher, and a
 * named, default, and namespace binding of Node's `assert`), the scope it
 * sits in (a function, a block, `for`, `for...of`, `for...in`, and `catch`
 * bindings, a function or class declaration, an earlier clause of a
 * `switch`, and scopes that bind nothing), and its argument: how the options
 * are reached (inline, a `const`, a `let`, an import, a `const` hidden by
 * the call's scope, a cycle of constants, a destructured `const`) and wrapped, each key's spelling,
 * each spread, the shorthand, each list's form, and each entry's form. The
 * driver renders one call per line after a fixed header, with the
 * constants after the calls, and records what `declarationsOf` returns,
 * and how many parses a run of readings takes through a TypeScript that
 * counts them. Each law is its own property, with its own check and
 * calibrations, over the same grammar, model, and driver. Every state a law needs has
 * a constructed history.
 *
 * When two lists cannot be read, either problem may be named: the gap check
 * refuses the run for any of them. Limits: a `var` in a nested block, an
 * enum, a namespace, an import alias, and a function or class expression's
 * own name are not generated as bindings; neither is a key or entry built by
 * an operator, nor an `owns` key in a nested object or an object passed
 * further down. Flow files are judged by `oracle-gaps.flow`.
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { cliTypeScript, declarationsOf } from './declarations.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const ts = createRequire(join(here, `../package.json`))(
  `typescript-for-tanstack-oracles`,
)
const PATH = `tests/slug-oracle.property.test.ts`
const OTHER_PATH = `tests/other-oracle.property.test.ts`
// The time one reading of a rendered file may take, as in the lint
// oracles' budget laws.
const BUDGET_MS = 2000
const DIST_TYPESCRIPT = join(here, `../dist/typescript/lib/typescript.cjs`)
const FIXED_SEED = 20261210

// -- 1. Grammar ---------------------------------------------------------------

// The spellings of an `owns` key, and keys that are not `owns`: a longer
// name, computed literals other than the string `owns`, and computed keys
// whose value the reader cannot read.
const KEYS = [
  `identifier`,
  `single`,
  `double`,
  `computedSingle`,
  `computedTemplate`,
  `computedConst`,
]
const OTHER_KEYS = [
  `similar`,
  `computedNumber`,
  `computedTrue`,
  `computedFalse`,
  `computedNull`,
  `computedBigInt`,
  `computedImported`,
  `computedSubstitution`,
  `computedLet`,
]
// The keys whose value the reader cannot read, which make an object opaque.
const UNREAD_KEYS = [`computedImported`, `computedSubstitution`, `computedLet`]
// How a value is reached: written in place, through a `const`, a `let`, an
// import, a `const` whose name the call's scope binds again, a cycle, or a
// name that a `const` destructures, which binds no initializer of its own.
const VIAS = [
  `inline`,
  `const`,
  `let`,
  `imported`,
  `shadowed`,
  `cycle`,
  `destructured`,
]
const LIST_VIAS = [...VIAS, `call`, `method`]
const SHORTHAND_VIAS = [...VIAS, `call`]
const WRAPS = [`none`, `paren`, `as`, `satisfies`, `nonNull`, `angle`]
const ELEMENTS = [
  `string`,
  `double`,
  `template`,
  `constString`,
  `spreadInline`,
  `spreadConst`,
  `spreadCycle`,
  `spreadImported`,
  `imported`,
  `substitution`,
]
const SPREADS = [
  `inline`,
  `const`,
  `imported`,
  `shadowed`,
  `cycle`,
  `destructured`,
  `doubled`,
]
// A doubled spread reaches its object through a chain of constants, each of
// which spreads the one before it twice: the same list, reached 2^DEPTH ways.
// The entries law reads it once, so a reader that walks every way shows as
// thousands of entries, well within the time budget.
const DOUBLED_DEPTH = 12
// The calls: oracleProperty, a project's wrapper (imported by name or
// through a namespace), and the assertions, whose arguments are data.
const CALLEES = [`oracleProperty`, `wrapper`, `namespaceWrapper`]
const ASSERTIONS = [
  `expect`,
  `aliasedExpect`,
  `computedMatcher`,
  `nodeAssert`,
  `nodeDefault`,
  `nodeNamespace`,
  `nodeBareStrict`,
]
// The scope a call sits in. Each binding scope can bind the names that a
// shadowed value uses; a passing scope binds none, so a lookup goes through
// it to the scopes outside.
const BINDING_FRAMES = [
  `function`,
  `block`,
  `forOf`,
  `forIn`,
  `for`,
  `catch`,
  `functionDeclaration`,
  `classDeclaration`,
  `switch`,
]
const PASSING_FRAMES = [`forExpression`, `forEmpty`, `catchBare`]
const FRAMES = [`top`, ...BINDING_FRAMES, ...PASSING_FRAMES]

const valueArbitrary = (vias) =>
  fc.record({
    via: fc.constantFrom(...vias, `inline`, `const`),
    wrap: fc.constantFrom(...WRAPS, `none`, `none`),
    elements: fc.array(fc.constantFrom(...ELEMENTS, `string`, `string`), {
      maxLength: 3,
    }),
  })
const ownsProperty = fc.record({
  kind: fc.constant(`owns`),
  key: fc.constantFrom(...KEYS),
  value: valueArbitrary(LIST_VIAS),
})
const otherProperty = fc.record({ kind: fc.constant(`other`) })
const keyProperty = fc.record({
  kind: fc.constant(`key`),
  key: fc.constantFrom(...OTHER_KEYS),
})
const nestedObject = fc.record({
  props: fc.array(fc.oneof(ownsProperty, otherProperty, keyProperty), {
    maxLength: 2,
  }),
  shorthand: fc.constant(null),
})
const spreadProperty = fc.record({
  kind: fc.constant(`spread`),
  via: fc.constantFrom(...SPREADS),
  object: nestedObject,
})
const objectArbitrary = fc.record({
  props: fc.array(
    fc.oneof(
      { weight: 3, arbitrary: ownsProperty },
      { weight: 1, arbitrary: otherProperty },
      { weight: 1, arbitrary: keyProperty },
      { weight: 2, arbitrary: spreadProperty },
    ),
    { maxLength: 3 },
  ),
  shorthand: fc.option(valueArbitrary(SHORTHAND_VIAS), { freq: 4 }),
})
const argumentArbitrary = fc.record({
  via: fc.constantFrom(...VIAS, `inline`, `inline`),
  wrap: fc.constantFrom(...WRAPS, `none`, `none`),
  object: objectArbitrary,
})
const callArbitrary = fc.record({
  callee: fc.constantFrom(...CALLEES, ...ASSERTIONS, `oracleProperty`),
  frame: fc.constantFrom(...FRAMES),
  argument: fc.option(argumentArbitrary, { freq: 8 }),
})
const planArbitrary = fc.record({
  calls: fc.array(callArbitrary, { minLength: 1, maxLength: 4 }),
})

/** The plan with a number `n` on every node, in document order, for names. */
function label(plan) {
  let n = 0
  const tag = (node) => {
    if (Array.isArray(node)) return node.map(tag)
    if (node === null || typeof node !== `object`) return node
    const tagged = { n: n++ }
    for (const [key, value] of Object.entries(node)) tagged[key] = tag(value)
    return tagged
  }
  return tag(plan)
}

// -- 2. Model -----------------------------------------------------------------

const HEADER = [
  `import { oracleProperty } from '@tanstack/oracles'`,
  `import { expect, expect as check } from 'vitest'`,
  `import { deepStrictEqual } from 'node:assert'`,
  `import assertDefault from 'node:assert'`,
  `import * as strict from 'node:assert/strict'`,
  `import bareStrict from 'assert/strict'`,
  `import { registerOwned } from './register'`,
  `import * as shared from './register-all'`,
  `import fc from 'fast-check'`,
  // A declaration without a name, which a lookup at the top passes.
  `export default function () {}`,
  `import { IMPORTED_OPTIONS, IMPORTED_LIST, IMPORTED_PATH, IMPORTED_KEY, lists, read, rows } from './shared'`,
]
const LIST_PROBLEM = `its owns list is not a literal list, so the gap report cannot read what it owns`
const entryProblem = (text) => `its owns entry ${text} is not a literal string`
const UNREAD_ENTRY = {
  imported: `IMPORTED_PATH`,
  substitution: '`src/${IMPORTED_PATH}.ts`',
}
const entry = (element, suffix = ``) => `src/e${element.n}${suffix}.ts`

/** Whether a value reached this way is read: `local` is inside the call's scope. */
const readable = (via, local) =>
  via === `inline` ||
  via === `const` ||
  via === `doubled` ||
  (via === `shadowed` && !local)

/**
 * What the file declares, and the states the plan reaches. Each value's
 * position is local when its text sits in the call, inside the call's
 * scope, and not when it sits in a constant at the top of the file.
 */
function walk(plan) {
  const out = { oracleFile: false, entries: [], problems: new Set() }
  const calls = []
  const states = new Set()
  const readList = ({ value, shorthand, local }) => {
    const read = shorthand
      ? local && (value.via === `inline` || value.via === `const`)
      : readable(value.via, local)
    if (shorthand)
      states.add(
        local
          ? `a shorthand list ${value.via}`
          : `a shorthand outside the call`,
      )
    else if (value.via === `shadowed` && !local)
      states.add(`a list shadowed outside the call`)
    else states.add(`a list ${value.via}`)
    if (!read) {
      out.problems.add(LIST_PROBLEM)
      return false
    }
    if (value.wrap !== `none`) states.add(`a list wrapped ${value.wrap}`)
    for (const element of value.elements) {
      const kind = element.value
      states.add(`an entry ${kind}`)
      if (kind === `spreadConst`)
        out.entries.push(entry(element, `a`), entry(element, `b`))
      else if (kind === `spreadCycle`) {
        out.entries.push(entry(element, `a`))
        out.problems.add(LIST_PROBLEM)
      } else if (kind === `spreadImported`) out.problems.add(LIST_PROBLEM)
      else if (kind in UNREAD_ENTRY)
        out.problems.add(entryProblem(UNREAD_ENTRY[kind]))
      else out.entries.push(entry(element))
    }
    // Every element above adds an entry or a problem.
    return value.elements.length === 0
  }
  const collect = (object, local, found = { owns: [], opaque: false }) => {
    if (object.shorthand)
      found.owns.push({ value: object.shorthand, shorthand: true, local })
    for (const prop of object.props)
      if (prop.kind === `owns`) {
        states.add(`an owns key spelled ${prop.key}`)
        found.owns.push({ value: prop.value, shorthand: false, local })
      } else if (prop.kind === `key`) {
        states.add(`a key ${prop.key}`)
        if (UNREAD_KEYS.includes(prop.key)) found.opaque = true
      } else if (prop.kind === `spread`) {
        states.add(
          prop.via === `shadowed` && !local
            ? `a spread shadowed outside the call`
            : `a spread ${prop.via}`,
        )
        if (readable(prop.via, local))
          collect(prop.object, local && prop.via === `inline`, found)
        else {
          if (prop.via === `cycle`) collect(prop.object, false, found)
          found.opaque = true
        }
      }
    return found
  }
  plan.calls.forEach((call, index) => {
    const compared = ASSERTIONS.includes(call.callee)
    const property = call.callee === `oracleProperty`
    if (property) out.oracleFile = true
    const { argument } = call
    const info =
      argument && readable(argument.via, true)
        ? collect(argument.object, argument.via === `inline`)
        : undefined
    if (argument && !compared) {
      states.add(`options ${argument.via}`)
      if (argument.wrap !== `none` && readable(argument.via, true))
        states.add(`options wrapped ${argument.wrap}`)
    }
    // Whether each owns list reads as a list with no entries.
    const empties = info && !compared ? info.owns.map(readList) : []
    if (property) {
      const state = !argument
        ? `missing`
        : info?.owns.length
          ? empties.every(Boolean) && !info.opaque
            ? `empty`
            : `named`
          : info && !info.opaque
            ? `missing`
            : `unknown`
      states.add(argument ? `a call ${state}` : `a call without an argument`)
      calls.push({ line: HEADER.length + 1 + index, list: state, span: true })
    }
    if (compared && info?.owns.length) states.add(`owns in ${call.callee}`)
    if (call.callee === `namespaceWrapper` && info?.owns.length)
      states.add(`owns read from a namespace wrapper`)
    if (!compared && info) {
      const local = argument.via === `inline`
      if (
        reachesLocally(argument.object, local, `shadowed`) &&
        info.owns.length
      )
        states.add(
          PASSING_FRAMES.includes(call.frame)
            ? `a function around a ${call.frame} that hides a const`
            : `a ${call.frame === `top` ? `function` : call.frame} that hides a const`,
        )
      if (
        reachesLocally(argument.object, local, `const`) &&
        PASSING_FRAMES.includes(call.frame)
      )
        states.add(`a const read through a ${call.frame}`)
      if (info.owns.length) out.oracleFile = true
    }
  })
  if (!out.oracleFile) states.add(`no oracle file`)
  return {
    expected: {
      oracleFile: out.oracleFile,
      entries: out.entries.sort(),
      problems: [...out.problems].sort(),
      calls,
      budget: `within ${BUDGET_MS} ms`,
      // A new TypeScript, a changed text, and another path each parse once.
      parses: 3,
    },
    states: [...states],
  }
}

/** Whether the call's own text reaches a list `via` a const or a hidden one. */
const reachesLocally = (object, local, via) =>
  local &&
  object.props.some((prop) => prop.kind === `owns` && prop.value.via === via)

// A plan holds each entry as its form; the walk and the renderer number it.
const asElements = (plan) => {
  const lift = (value) =>
    value && { ...value, elements: value.elements.map((e) => ({ value: e })) }
  const object = (o) => ({
    props: o.props.map((p) =>
      p.kind === `owns`
        ? { ...p, value: lift(p.value) }
        : p.kind === `spread`
          ? { ...p, object: object(p.object) }
          : p,
    ),
    shorthand: lift(o.shorthand),
  })
  return {
    calls: plan.calls.map((call) => ({
      ...call,
      argument: call.argument && {
        ...call.argument,
        object: object(call.argument.object),
      },
    })),
  }
}

const model = (plan) => walk(label(asElements(plan))).expected
const reached = (plan) => walk(label(asElements(plan))).states

// -- 3. Driver ----------------------------------------------------------------

const wrapText = (text, wrap) =>
  ({
    none: text,
    paren: `(${text})`,
    as: `${text} as object`,
    satisfies: `${text} satisfies unknown`,
    nonNull: `${text}!`,
    angle: `<object>${text}`,
  })[wrap]

function elementText(element, declarations) {
  const name = `${element.n}`
  switch (element.value) {
    case `string`:
      return `'${entry(element)}'`
    case `double`:
      return `"${entry(element)}"`
    case `template`:
      return `\`${entry(element)}\``
    case `constString`:
      declarations.push(`const PATH_${name} = '${entry(element)}'`)
      return `PATH_${name}`
    case `spreadInline`:
      return `...['${entry(element)}']`
    case `spreadConst`:
      declarations.push(
        `const MORE_${name} = ['${entry(element, `a`)}', '${entry(element, `b`)}']`,
      )
      return `...MORE_${name}`
    case `spreadCycle`:
      declarations.push(
        `const MORE_${name} = ['${entry(element, `a`)}', ...MORE_${name}]`,
      )
      return `...MORE_${name}`
    case `spreadImported`:
      return `...IMPORTED_LIST`
    default:
      return UNREAD_ENTRY[element.value]
  }
}

/** The text that reaches `text` by `via`, declaring what it needs. */
function reference(via, wrap, name, text, imported, scope, declarations) {
  switch (via) {
    case `inline`:
      return wrapText(text, wrap)
    case `const`:
      declarations.push(`const ${name} = ${text}`)
      return wrapText(name, wrap)
    case `let`:
      declarations.push(`let ${name} = ${text}`)
      return name
    case `destructured`:
      declarations.push(`const { ${name} } = { ${name}: ${text} }`)
      return name
    case `imported`:
      return imported
    case `shadowed`:
      declarations.push(`const ${name} = ${text}`)
      scope?.shadows.push(name)
      return name
    case `cycle`:
      declarations.push(
        `const ${name} = ${name}_b`,
        `const ${name}_b = ${name}`,
      )
      return name
    default:
      return `lists()`
  }
}

const arrayText = (value, declarations) =>
  `[${value.elements.map((e) => elementText(e, declarations)).join(`, `)}]`

function keyText(prop, declarations) {
  if (prop.key === `computedConst` || prop.key === `computedLet`)
    declarations.push(
      `${prop.key === `computedConst` ? `const` : `let`} KEY_${prop.n} = 'owns'`,
    )
  return {
    identifier: `owns`,
    single: `'owns'`,
    double: `"owns"`,
    computedSingle: `['owns']`,
    computedTemplate: '[`owns`]',
    computedConst: `[KEY_${prop.n}]`,
    similar: `ownsList`,
    computedImported: `[IMPORTED_KEY]`,
    computedSubstitution: '[`ow${IMPORTED_KEY}`]',
    computedLet: `[KEY_${prop.n}]`,
    computedNumber: `[1]`,
    computedTrue: `[true]`,
    computedFalse: `[false]`,
    computedNull: `[null]`,
    computedBigInt: `[1n]`,
  }[prop.key]
}

/** The shorthand's binding of `owns` inside the call's scope. */
function shorthandBinding(value, scope, declarations) {
  const list = `LIST_${value.n}`
  const array = arrayText(value, declarations)
  if (value.via === `const`) declarations.push(`const ${list} = ${array}`)
  if (value.via === `cycle`)
    declarations.push(`const ${list} = ${list}_b`, `const ${list}_b = ${list}`)
  if (value.via === `shadowed`) scope.shadows.push(`owns`)
  const local = {
    inline: `const owns = ${wrapText(array, value.wrap)};`,
    const: `const owns = ${wrapText(list, value.wrap)};`,
    let: `let owns = ${array};`,
    destructured: `const { owns } = { owns: ${array} };`,
    cycle: `const owns = ${list};`,
    call: `const owns = lists();`,
  }[value.via]
  if (local) scope.locals.push(local)
}

function objectText(object, scope, declarations, lead = []) {
  const parts = [...lead]
  if (object.shorthand) {
    parts.push(`owns`)
    if (scope) shorthandBinding(object.shorthand, scope, declarations)
  }
  for (const prop of object.props)
    if (prop.kind === `other`) parts.push(`id: 'x'`)
    else if (prop.kind === `key`)
      parts.push(`${keyText(prop, declarations)}: []`)
    else if (prop.kind === `owns`)
      parts.push(
        prop.value.via === `method`
          ? `${keyText(prop, declarations)}() { return [] }`
          : `${keyText(prop, declarations)}: ${reference(
              prop.value.via,
              prop.value.wrap,
              `LIST_${prop.value.n}`,
              arrayText(prop.value, declarations),
              `IMPORTED_LIST`,
              scope,
              declarations,
            )}`,
      )
    else {
      const base = `BASE_${prop.n}`
      if (prop.via === `doubled`) {
        declarations.push(
          `const ${base}_0 = ${objectText(prop.object, null, declarations)}`,
        )
        for (let k = 1; k <= DOUBLED_DEPTH; k++)
          declarations.push(
            `const ${base}_${k} = { ...${base}_${k - 1}, ...${base}_${k - 1} }`,
          )
        parts.push(`...${base}_${DOUBLED_DEPTH}`)
      } else if (prop.via === `cycle`) {
        declarations.push(
          `const ${base} = ${objectText(prop.object, null, declarations, [`...${base}`])}`,
        )
        parts.push(`...${base}`)
      } else
        parts.push(
          `...${reference(
            prop.via,
            `none`,
            base,
            objectText(
              prop.object,
              prop.via === `inline` ? scope : null,
              declarations,
            ),
            `IMPORTED_OPTIONS`,
            scope,
            declarations,
          )}`,
        )
    }
  return `{ ${parts.join(`, `)} }`
}

function callLine(call, index, declarations) {
  const scope = { shadows: [], locals: [] }
  const { argument } = call
  const options = argument
    ? reference(
        argument.via,
        argument.wrap,
        `OPTS_${argument.n}`,
        objectText(
          argument.object,
          argument.via === `inline` ? scope : null,
          declarations,
        ),
        `IMPORTED_OPTIONS`,
        scope,
        declarations,
      )
    : ``
  const text = {
    oracleProperty: `oracleProperty(${options})`,
    wrapper: options ? `registerOwned('x', ${options})` : `registerOwned('x')`,
    namespaceWrapper: `shared.registerOwned('x', ${options})`,
    expect: `expect(read()).toEqual(${options})`,
    aliasedExpect: `check(read()).toEqual(${options})`,
    computedMatcher: `expect(read())['toEqual'](${options})`,
    nodeAssert: `deepStrictEqual(read(), ${options})`,
    nodeDefault: `assertDefault.deepEqual(read(), ${options})`,
    nodeNamespace: `strict.deepStrictEqual(read(), ${options})`,
    nodeBareStrict: `bareStrict.deepEqual(read(), ${options})`,
  }[call.callee]
  const { shadows, locals } = scope
  const body = [...locals, text].join(` `)
  const names = shadows.join(`, `)
  const inFunction = (inner) =>
    `function register${index}(${shadows.map((s) => `${s}: unknown`).join(`, `)}) { ${inner} }`
  // A passing scope with names to bind sits inside a function that binds them.
  const passing = (inner) => (shadows.length ? inFunction(inner) : inner)
  const frame =
    call.frame !== `top`
      ? call.frame
      : shadows.length
        ? `function`
        : locals.length
          ? `block`
          : `top`
  const binds = shadows.length > 0
  return {
    top: body,
    function: inFunction(body),
    block: binds ? `{ let ${names}; ${body} }` : `{ ${body} }`,
    forOf: `for (const ${binds ? `[, ${names}]` : `row`} of rows) { ${body} }`,
    forIn: `for (const ${binds ? `[${names}]` : `key`} in rows) { ${body} }`,
    for: `for (let ${binds ? names : `i`}; false; ) { ${body} }`,
    catch: `try {} catch (${binds ? `{ ${names} }` : `error`}) { ${body} }`,
    functionDeclaration: `{ ${shadows.map((s) => `function ${s}() {}`).join(` `)} ${body} }`,
    classDeclaration: `{ ${shadows.map((s) => `class ${s} {}`).join(` `)} ${body} }`,
    // One scope holds every clause of a switch, so a name bound in an
    // earlier clause hides a const for the clauses after it.
    switch: `switch (rows) { case 0: ${binds ? `let ${names};` : ``} default: ${body} }`,
    forExpression: passing(`for (row of rows) { ${body} }`),
    forEmpty: passing(`for (;;) { ${body} }`),
    catchBare: passing(`try {} catch { ${body} }`),
  }[frame]
}

function renderFile(plan) {
  const declarations = []
  const lines = label(asElements(plan)).calls.map((call, index) =>
    callLine(call, index, declarations),
  )
  return [...HEADER, ...lines, ...declarations, ``].join(`\n`)
}

/** What `read` returns, or what it threw. */
function charged(read) {
  try {
    return read()
  } catch (error) {
    return { threw: String(error) }
  }
}

const lineOf = (file, offset) =>
  file.getLineAndCharacterOfPosition(offset).line + 1

/**
 * The parses that a run of readings takes, through a TypeScript that
 * counts them, after the driver's own reading with the CLI's TypeScript:
 * the text four times, then changed, then the changed text under another
 * path. Each change of TypeScript, text, or path parses once, and each
 * repeat parses nothing, so the run parses three times; a cache that
 * ignored any of the three, or none at all, would count otherwise.
 */
function parsesOf(text) {
  let parses = 0
  // TypeScript's exports are getters, so the count is an own property.
  const counting = Object.create(ts, {
    createSourceFile: {
      value: (...args) => {
        parses++
        return ts.createSourceFile(...args)
      },
    },
  })
  for (let i = 0; i < 4; i++) declarationsOf(PATH, text, counting)
  declarationsOf(PATH, `${text}\n`, counting)
  declarationsOf(OTHER_PATH, `${text}\n`, counting)
  return parses
}

/** Which TypeScript `cliTypeScript` loads: the dist copy, the alias, or another. */
function compilerLoaded() {
  const loaded = cliTypeScript()
  const load = createRequire(join(here, `../package.json`))
  if (existsSync(DIST_TYPESCRIPT) && loaded === load(DIST_TYPESCRIPT))
    return `dist`
  return loaded === ts ? `alias` : `another`
}

const driver = (plan, observe) => {
  const text = renderFile(plan)
  const file = ts.createSourceFile(PATH, text, ts.ScriptTarget.Latest, true)
  observe(`compiler`, {
    dist: existsSync(DIST_TYPESCRIPT),
    loaded: compilerLoaded(),
  })
  const started = performance.now()
  observe(
    `declarations`,
    charged(() => {
      const declared = declarationsOf(PATH, text)
      return {
        oracleFile: declared.oracleFile,
        entries: [...declared.entries].sort(),
        problem: declared.problem,
        calls: declared.calls.map((call) => {
          const slice = text.slice(call.start, call.end)
          return {
            line: lineOf(file, call.start),
            list: call.list,
            span:
              slice.startsWith(`oracleProperty(`) &&
              slice.endsWith(`)`) &&
              !slice.includes(`\n`) &&
              !/[\w$.]/.test(text[call.start - 1] ?? ``),
          }
        }),
      }
    }),
  )
  const took = performance.now() - started
  // A reading with the CLI's TypeScript given returns the kept reading only
  // when the default reading above used that same TypeScript.
  observe(
    `default compiler`,
    charged(() =>
      declarationsOf(PATH, text, cliTypeScript()) === declarationsOf(PATH, text)
        ? `cli`
        : `another`,
    ),
  )
  observe(
    `parses`,
    charged(() => parsesOf(text)),
  )
  observe(
    `budget`,
    took <= BUDGET_MS
      ? `within ${BUDGET_MS} ms`
      : `over ${BUDGET_MS} ms: ${Math.round(took)} ms`,
  )
}

// -- 4. Check -----------------------------------------------------------------

/** The problem a reading owes: none, or one of the problems the model found. */
const problemOwed = (problem, problems) =>
  problems.length === 0
    ? differs(`problem`, `problem`, problem, undefined)
    : problems.includes(problem)
      ? undefined
      : differs(
          `problem`,
          `problem`,
          problem,
          problems,
          `the problem is none of the lists that cannot be read`,
        )

const at = (trace, name) => trace.find((o) => o.checkpoint === name).value

/** A check that first rejects a reading that threw, then runs `compare`. */
const readingCheck = (law, compare) => (_plan, trace, expected) => {
  const declared = at(trace, `declarations`)
  if (declared.threw !== undefined)
    return differs(`declarations`, law, declared, expected)
  return compare(declared, expected, trace) ?? pass
}

const CHECKS = {
  'oracle file': readingCheck(`oracle file`, (declared, expected) =>
    differs(
      `oracle file`,
      `oracle file`,
      declared.oracleFile,
      expected.oracleFile,
    ),
  ),
  entries: readingCheck(`entries`, (declared, expected) =>
    differs(`entries`, `entries`, declared.entries, expected.entries),
  ),
  problem: readingCheck(`problem`, (declared, expected) =>
    problemOwed(declared.problem, expected.problems),
  ),
  calls: readingCheck(`calls`, (declared, expected) =>
    differs(`calls`, `calls`, declared.calls, expected.calls),
  ),
  compiler: (_plan, trace) => {
    const compiler = at(trace, `compiler`)
    return (
      differs(
        `compiler`,
        `compiler`,
        compiler.loaded,
        compiler.dist ? `dist` : `alias`,
      ) ??
      differs(
        `default compiler`,
        `compiler`,
        at(trace, `default compiler`),
        `cli`,
      ) ??
      pass
    )
  },
  budget: (_plan, trace, expected) =>
    differs(`budget`, `budget`, at(trace, `budget`), expected.budget) ?? pass,
  parses: (_plan, trace, expected) =>
    differs(`parses`, `parses`, at(trace, `parses`), expected.parses) ?? pass,
}

// How the reader reads a value, an object, and a key, for the laws that
// read lists.
const READING = `Values are read through parentheses, as, satisfies, !, <T>x, and each const in scope (a parameter, let, loop or catch binding, or earlier switch clause hides one; a destructured name is not read), objects through the objects they spread, and keys in any static spelling; a computed key is an ordinary key when its value is a literal other than the string owns, and makes the object opaque when it is not a literal.`

const LAWS = [
  {
    law: `oracle file`,
    statement: `For every test file, the reader that the gap check and lint share decides that it is an oracle file exactly when it calls oracleProperty or passes an object with an owns key to a call outside an assertion's arguments (expect, chai, or a binding from Node's assert, under any of its module names). ${READING}`,
  },
  {
    law: `entries`,
    statement: `For every test file, the reader's entries are the strings of every readable list of an owns key outside an assertion's arguments, each list once however many spreads reach it. ${READING}`,
  },
  {
    law: `problem`,
    statement: `For every test file, the reader names a problem exactly when one of the owns lists outside an assertion's arguments, or one of their entries, cannot be read, and the problem is one of theirs. ${READING}`,
  },
  {
    law: `calls`,
    statement: `For every oracleProperty call, at its line and spanning oracleProperty( to its ), the reader says it names owns; has only empty owns lists in options that are not opaque; is missing owns (no argument, or options that are not opaque and have no owns key); or is unknown. ${READING}`,
  },
  {
    law: `compiler`,
    statement: `For every reading, the reader parses with the TypeScript copy in dist when the build made one, and with the development alias otherwise, and a reading that names no TypeScript uses that compiler.`,
  },
  {
    law: `budget`,
    statement: `For every rendered test file, one reading finishes within 2000 ms.`,
  },
  {
    law: `parses`,
    statement: `For every reading, reading the path and text just read again, with the same TypeScript, parses nothing, and another path, text, or TypeScript parses again.`,
  },
]

// -- 5. Histories -------------------------------------------------------------

const value = (via = `inline`, elements = [`string`], wrap = `none`) => ({
  via,
  wrap,
  elements,
})
const owns = (key = `identifier`, list = value()) => ({
  kind: `owns`,
  key,
  value: list,
})
const object = (props = [owns()], shorthand = null) => ({ props, shorthand })
const options = (o = object(), via = `inline`, wrap = `none`) => ({
  via,
  wrap,
  object: o,
})
const call = (
  argument = options(),
  callee = `oracleProperty`,
  frame = `top`,
) => ({
  callee,
  frame,
  argument,
})
const spread = (via, inner = object()) => ({
  kind: `spread`,
  via,
  object: inner,
})

/** Each state, and the first call of the history that reaches it. */
const FIRST_CALLS = {
  ...Object.fromEntries(
    KEYS.map((k) => [
      `an owns key spelled ${k}`,
      call(options(object([owns(k)]))),
    ]),
  ),
  ...Object.fromEntries(
    OTHER_KEYS.map((k) => [
      `a key ${k}`,
      call(options(object([{ kind: `key`, key: k }]))),
    ]),
  ),
  ...Object.fromEntries(
    VIAS.map((v) => [`options ${v}`, call(options(object(), v))]),
  ),
  ...Object.fromEntries(
    WRAPS.filter((w) => w !== `none`).flatMap((w) => [
      [`options wrapped ${w}`, call(options(object(), `inline`, w))],
      [
        `a list wrapped ${w}`,
        call(
          options(object([owns(`identifier`, value(`inline`, [`string`], w))])),
        ),
      ],
    ]),
  ),
  ...Object.fromEntries(
    LIST_VIAS.map((v) => [
      `a list ${v}`,
      call(options(object([owns(`identifier`, value(v))]))),
    ]),
  ),
  'a list shadowed outside the call': call(
    options(object([owns(`identifier`, value(`shadowed`))]), `const`),
  ),
  ...Object.fromEntries(
    SHORTHAND_VIAS.map((v) => [
      `a shorthand list ${v}`,
      call(options(object([], value(v)))),
    ]),
  ),
  'a shorthand outside the call': call(options(object([], value()), `const`)),
  ...Object.fromEntries(
    ELEMENTS.map((e) => [
      `an entry ${e}`,
      call(options(object([owns(`identifier`, value(`inline`, [e]))]))),
    ]),
  ),
  ...Object.fromEntries(
    SPREADS.map((s) => [`a spread ${s}`, call(options(object([spread(s)])))]),
  ),
  'a spread shadowed outside the call': call(
    options(object([spread(`shadowed`)]), `const`),
  ),
  ...Object.fromEntries(
    BINDING_FRAMES.map((f) => [
      `a ${f} that hides a const`,
      call(
        options(object([owns(`identifier`, value(`shadowed`))])),
        `oracleProperty`,
        f,
      ),
    ]),
  ),
  ...Object.fromEntries(
    PASSING_FRAMES.flatMap((f) => [
      [
        `a function around a ${f} that hides a const`,
        call(
          options(object([owns(`identifier`, value(`shadowed`))])),
          `oracleProperty`,
          f,
        ),
      ],
      [
        `a const read through a ${f}`,
        call(
          options(object([owns(`identifier`, value(`const`))])),
          `oracleProperty`,
          f,
        ),
      ],
    ]),
  ),
  ...Object.fromEntries(
    ASSERTIONS.map((a) => [`owns in ${a}`, call(options(), a)]),
  ),
  'owns read from a namespace wrapper': call(options(), `namespaceWrapper`),
  'a call named': call(),
  'a call empty': call(
    options(object([owns(`identifier`, value(`inline`, []))])),
  ),
  'a call missing': call(options(object([{ kind: `other` }]))),
  'a call unknown': call(options(object(), `imported`)),
  'a call without an argument': call(null),
}
const NO_ORACLE_FILE = `no oracle file`
const STATES = [...Object.keys(FIRST_CALLS), NO_ORACLE_FILE]

/** A history whose first call is `first`, before the generated rest. */
const firstCall = (first) => (generated) => ({
  calls: [first, ...generated.calls.slice(1)],
})

const AUTHORITY = `The decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: one source of truth for lint and the gap check, and an owns list in any standard JavaScript form; on the review of this change, lint reports an empty owns list, a computed literal key is an ordinary key, the reader uses the dist compiler, and a 2000 ms budget per reading, as the lint budget law, the gap check reading through declarationsOf with no readOwns adapter, and one parse per file for the two lint rules; owners.mjs's ownership rules (maintainer decisions of 2026-11-10 and 2026-11-11).`
const LIMITS = `When two lists cannot be read, either problem may be named. A var in a nested block, an enum, a namespace, an import alias, a function or class expression's name, a key or entry built by an operator, and an owns key in a nested object are not generated. Flow files are judged by oracle-gaps.flow.`

// Each law's wrong answers, which its check must reject.
const CALIBRATIONS = [
  {
    name: `a default reading with another compiler`,
    law: `compiler`,
    history: { constructed: `a call named` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `default compiler` ? { ...o, value: `another` } : o,
      ),
  },
  {
    name: `an oracle file read as none`,
    law: `oracle file`,
    history: { constructed: `an owns key spelled single` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `declarations`
          ? { ...o, value: { ...o.value, oracleFile: false } }
          : o,
      ),
  },
  {
    name: `an entry dropped`,
    law: `entries`,
    history: { constructed: `an entry spreadConst` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `declarations`
          ? { ...o, value: { ...o.value, entries: o.value.entries.slice(1) } }
          : o,
      ),
  },
  {
    name: `a problem left out`,
    law: `problem`,
    history: { constructed: `a list call` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `declarations`
          ? { ...o, value: { ...o.value, problem: undefined } }
          : o,
      ),
  },
  {
    name: `the dev alias loaded when dist has a copy`,
    law: `compiler`,
    history: { constructed: `a call named` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `compiler`
          ? {
              ...o,
              value: {
                ...o.value,
                loaded: o.value.loaded === `dist` ? `alias` : `dist`,
              },
            }
          : o,
      ),
  },
  {
    name: `a reading parsed again`,
    law: `parses`,
    history: { constructed: `a call named` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `parses` ? { ...o, value: o.value + 1 } : o,
      ),
  },
  {
    name: `a reading over the budget`,
    law: `budget`,
    history: { constructed: `a call named` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `budget`
          ? { ...o, value: `over ${BUDGET_MS} ms: ${BUDGET_MS + 1} ms` }
          : o,
      ),
  },
  {
    name: `an empty call read as named`,
    law: `calls`,
    history: { constructed: `a call empty` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `declarations`
          ? {
              ...o,
              value: {
                ...o.value,
                calls: o.value.calls.map((c, i) =>
                  i === 0 ? { ...c, list: `named` } : c,
                ),
              },
            }
          : o,
      ),
  },
  {
    name: `a missing call read as unknown`,
    law: `calls`,
    history: { constructed: `a call missing` },
    corrupt: (trace) =>
      trace.map((o) =>
        o.checkpoint === `declarations`
          ? {
              ...o,
              value: {
                ...o.value,
                calls: o.value.calls.map((c) => ({ ...c, list: `unknown` })),
              },
            }
          : o,
      ),
  },
]

for (const { law, statement } of LAWS)
  oracleProperty({
    id: `oracle-gaps.declarations.${law.replaceAll(` `, `-`)}`,
    owns: [`oracle-gaps/declarations.mjs`],
    law: { statement, authority: AUTHORITY, limits: LIMITS },
    histories: {
      arbitrary: planArbitrary,
      runs: 200,
      fixedSeeds: [FIXED_SEED],
      states: STATES,
      constructed: [
        ...Object.entries(FIRST_CALLS).map(([name, first]) => ({
          name,
          enters: [name],
          build: firstCall(first),
        })),
        {
          name: NO_ORACLE_FILE,
          enters: [NO_ORACLE_FILE],
          build: () => ({
            calls: [call(options(object([{ kind: `other` }])), `wrapper`)],
          }),
        },
      ],
    },
    reached,
    model,
    driver,
    check: CHECKS[law],
    calibrations: CALIBRATIONS.filter((c) => c.law === law),
  })
