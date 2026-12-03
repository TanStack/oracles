/**
 * This oracle owns the framework's validity guarantee at returned-value sites.
 * A generated mutation must be able to change an observable result. Evaluating
 * a private helper's falsy return and substituting undefined changes nothing
 * when all its callers consume only truthiness. Exact-value consumers expose
 * that change, so their return mutations must remain.
 *
 * private helper returns 0; caller tests it // → no inert return mutation
 * caller returns helper() // → return-value mutation retained
 * helper is exported // → return-value mutation retained
 *
 * Authority: checklist "There are no exits": an undetectable mutant is invalid
 * and the framework must not generate it; Kyle Mathews, 2026-12-01: framework
 * bugs have no exceptions. No user oracle receives an exemption or weaker law.
 * The model reads a literal-value table and a table of observer capabilities.
 * Histories mix Boolean calls with value consumers, including shorthand
 * escapes and runtime class heritage, and select either of two returns.
 * The driver builds programs, calls the real instrumenter and compares public
 * values/effects on original and return-mutated programs. It records generator
 * errors as observations. Calibrations emit an inert candidate or omit an
 * observable one. Campaigns have a two-second budget.
 *
 * Limits: one selected return in a synchronous function declaration, bounded
 * literal values and consumer forms. The grammar includes export, escape,
 * mutation, shadowing, script scope, eval and type-erasure controls. It makes
 * no completeness claim for mutation validity over arbitrary programs.
 */
import { createRequire } from 'node:module'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { instrument } from './schemata.mjs'
import { invalidReturnedValues } from './return-validity.mjs'

const ts = createRequire(import.meta.url)('typescript-for-tanstack-oracles')
const values = {
  false: { text: 'false', truthy: false },
  null: { text: 'null', truthy: false },
  zero: { text: '0', truthy: false },
  'negative zero': { text: '-0', truthy: false },
  'positive zero': { text: '+0', truthy: false },
  'negative one': { text: '-1', truthy: true },
  'negated zero': { text: '!0', truthy: true },
  bigint: { text: '0n', truthy: false },
  empty: { text: "''", truthy: false },
  template: { text: '``', truthy: false },
  true: { text: 'true', truthy: true },
  one: { text: '1', truthy: true },
  word: { text: "'value'", truthy: true },
}
// The model's distinction is the observer's capability, not an AST walk.
const booleanConsumers = [
  'if',
  'negation',
  'ternary',
  'loop',
  'logical test',
  'shadowed binding',
  'parenthesized',
  'do loop',
  'for loop',
  'host export',
  'shadowed shorthand',
  'interface reference',
  'implements reference',
  'heritage type argument',
]
const consumers = [
  ...booleanConsumers,
  'value',
  'comparison',
  'escape',
  'export',
  'export list',
  'direct export list',
  'script',
  'eval',
  'alias',
  'reassignment',
  'script reflection',
  'shorthand object',
  'shorthand spread',
  'exported shorthand',
  'default shorthand',
  'array escape',
  'class direct',
  'class expression',
  'class declaration',
  'class reference',
  'class base value',
]
const histories = fc.record({
  value: fc.constantFrom(...Object.keys(values)),
  consumer: fc.constantFrom(...consumers),
  name: fc.constantFrom('helper', 'read', 'write'),
  typed: fc.boolean(),
  wrapper: fc.constantFrom('none', 'as', 'assertion', 'nonnull', 'satisfies'),
  multiple: fc.boolean(),
  typeReference: fc.boolean(),
  mixed: fc.constantFrom('none', 'before', 'after'),
  returnIndex: fc.integer({ min: 0, max: 1 }),
})
function programOf(h) {
  const name = h.name,
    typed =
      (h.typed ||
        [
          'interface reference',
          'implements reference',
          'heritage type argument',
        ].includes(h.consumer)) &&
      h.consumer !== 'host export',
    parameter = typed ? 'x: unknown' : 'x'
  const wrap = (value) => {
    if (!typed) return value
    return {
      none: value,
      as: `(${value} as unknown)`,
      assertion: `(<unknown>${value})`,
      nonnull: `(${value}!)`,
      satisfies: `(${value} satisfies unknown)`,
    }[h.wrapper]
  }
  const expression = wrap(values[h.value].text)
  const declaration = `${h.consumer === 'export' ? 'export ' : ''}function ${name}(${parameter}) { effects.push('called'); ${h.multiple ? `if (typeof x === 'boolean') return ${expression}; ` : ''}return ${expression}; }`
  const call = wrap(`${name}(x)`)
  const entries = {
    if: `if (${call}) return 'yes'; return 'no';`,
    negation: `return !${call};`,
    ternary: `return (${call}) ? 'yes' : 'no';`,
    loop: `let n = 0; while (${call} && n < 1) n++; return n;`,
    'do loop': `let n = 0; do { n++; } while (${call} && n < 2); return n;`,
    'for loop': `let n = 0; for (; ${call} && n < 1; n++) {} return n;`,
    'host export': `return ${call} ? 'yes' : 'no';`,
    'logical test': `if (${call} || x) return 'yes'; return 'no';`,
    parenthesized: `return ((((${name}))))(x) ? 'yes' : 'no';`,
    'shadowed binding': `const first = ${call} ? 'yes' : 'no'; { const ${name} = (y) => y; return [first, ${name}(x)]; }`,
    value: `return ${call};`,
    comparison: `return ${call} === ${expression};`,
    escape: `return ${name};`,
    export: `return ${call} ? 'yes' : 'no';`,
    'export list': `return ${call} ? 'yes' : 'no';`,
    'direct export list': `return ${call} ? 'yes' : 'no';`,
    script: `return ${call} ? 'yes' : 'no';`,
    eval: `return eval('${name}(x)');`,
    alias: `const other = ${name}; return other(x);`,
    reassignment: `if (x) ${name} = (y) => y; return ${call};`,
    'shadowed shorthand': `const first = !${call}; { const ${name} = (y) => y; const api = { ${name} }; return [first, api.${name}(x)]; }`,
    'shorthand object': `if (${call}) {} return { ${name} };`,
    'shorthand spread': `if (${call}) {} return { ...{ ${name} } };`,
    'exported shorthand': `return !${call};`,
    'default shorthand': `return !${call};`,
    'array escape': `if (${call}) {} return [${name}];`,
    'class direct': `const C = class extends ${call} {}; return Object.getPrototypeOf(C.prototype) === null;`,
    'class expression': `const C = class extends (${call} === undefined ? Object : null) {}; return Object.getPrototypeOf(C.prototype) === null;`,
    'class declaration': `class C extends (${call} === undefined ? Object : null) {}; return Object.getPrototypeOf(C.prototype) === null;`,
    'class reference': `function base(read) { return read(x) === undefined ? Object : null; } const C = class extends base(${name}) {}; return Object.getPrototypeOf(C.prototype) === null;`,
    'class base value': `const C = class extends ${name} {}; return Object.getPrototypeOf(C)(x);`,
    'interface reference': `interface Descriptor<T> {} interface Snapshot extends Descriptor<typeof ${name}> {} return !${call};`,
    'implements reference': `interface Descriptor<T> {} class Snapshot implements Descriptor<typeof ${name}> {} return !${call};`,
    'heritage type argument': `class Base<T> {} class Snapshot extends Base<typeof ${name}> {} return !${call};`,
  }
  // Mixed references make the veto on a value consumer independently necessary:
  // a Boolean call alone must never hide a later exact-value observation.
  const entry =
    h.mixed === 'before'
      ? `if (${call}) {} ${entries[h.consumer]}`
      : h.mixed === 'after'
        ? `const result = (() => { ${entries[h.consumer]} })(); if (${call}) {} return result;`
        : entries[h.consumer]
  const exportedObject =
    h.consumer === 'exported shorthand'
      ? `\nexport const api = { ${name} };`
      : h.consumer === 'default shorthand'
        ? `\nexport default { ${name} };`
        : ''
  const text =
    h.consumer === 'script reflection'
      ? `const effects = []; function f(${parameter}) { let leaked; function ${name}(y) { effects.push('called'); leaked = arguments.callee; return ${expression}; } if (${name}(x)) {} return leaked; }`
      : `const effects = [];\n${typed && h.typeReference ? `type Snapshot = typeof ${name};\n` : ''}${declaration}\n${['script', 'host export'].includes(h.consumer) ? '' : 'export '}function f(${parameter}) { ${entry} }${h.consumer === 'export list' ? `\nexport { ${name} as exposed };` : h.consumer === 'direct export list' ? `\nexport { ${name} };` : h.consumer === 'host export' ? '\nexternalExports.f = f;' : ''}${exportedObject}`
  return {
    text,
    typed,
  }
}
// TypeScript only locates the selected expression. The capability table,
// independent of this parser, decides whether the emitted site is valid.
function selectedReturn(text, index = 0) {
  const file = ts.createSourceFile(
    '/selected.ts',
    text,
    ts.ScriptTarget.ESNext,
    true,
  )
  const expressions = []
  const visit = (node) => {
    if (ts.isReturnStatement(node) && node.expression)
      expressions.push(node.expression)
    ts.forEachChild(node, visit)
  }
  visit(file)
  const expression = expressions[index]
  return {
    position: expression.getStart(file),
    text: expression.getText(file),
    end: expression.end,
  }
}
function model(h) {
  const invalid =
    !values[h.value].truthy && booleanConsumers.includes(h.consumer)
  return { emitted: !invalid, erasedEmitted: !invalid, inert: invalid }
}
const same = (a, b) =>
  Object.is(a, b) ||
  (Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((v, i) => same(v, b[i])))
function driver(h, observe) {
  try {
    const { text, typed } = programOf(h)
    const index =
      h.multiple && h.consumer !== 'script reflection' ? h.returnIndex : 0
    const { position } = selectedReturn(text, index)
    const sites = instrument(
      ts,
      `/return-validity.${typed ? 'ts' : h.consumer.startsWith('script') ? 'js' : 'mjs'}`,
      text,
      'fixture.mjs',
    ).mutants
    const erased = ts.transpile(text, {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    })
    const selected = selectedReturn(erased, index)
    const erasedPosition = selected.position
    const erasedSites = instrument(
      ts,
      `/return-validity.${h.consumer.startsWith('script') ? 'js' : 'mjs'}`,
      erased,
      'fixture.mjs',
    ).mutants
    const changed =
      erased.slice(0, erasedPosition) +
      `((${selected.text}), undefined)` +
      erased.slice(selected.end)
    const run = (source, input) => {
      const loaded = new Function(
        'externalExports',
        (h.consumer.startsWith('script') ? '' : '"use strict";\n') +
          source
            .replace(/\bexport\s+\{[^}]*\};?/g, '')
            .replace(/\bexport default /g, 'const defaultExport = ')
            .replace(/\bexport /g, '') +
          `\nreturn { f, helper: typeof ${h.name} === 'undefined' ? undefined : ${h.name}, api: typeof api !== 'undefined' ? api : typeof defaultExport !== 'undefined' ? defaultExport : undefined, effects };`,
      )({})
      let value
      try {
        value = [
          'export',
          'export list',
          'direct export list',
          'script',
        ].includes(h.consumer)
          ? loaded.helper(input)
          : ['escape', 'script reflection'].includes(h.consumer)
            ? loaded.f(input)(input)
            : ['shorthand object', 'shorthand spread'].includes(h.consumer)
              ? loaded.f(input)[h.name](input)
              : ['exported shorthand', 'default shorthand'].includes(h.consumer)
                ? loaded.api[h.name](input)
                : h.consumer === 'array escape'
                  ? loaded.f(input)[0](input)
                  : loaded.f(input)
      } catch (error) {
        value = ['thrown', error.name, error.message]
      }
      return { value, effects: loaded.effects }
    }
    const inert = [false, true, 0].every((input) => {
      const original = run(erased, input),
        mutant = run(changed, input)
      return (
        same(original.value, mutant.value) &&
        same(original.effects, mutant.effects)
      )
    })
    observe('return', {
      emitted: sites.some(
        (m) => m.operator === 'return-undefined' && m.position === position,
      ),
      erasedEmitted: erasedSites.some(
        (m) =>
          m.operator === 'return-undefined' && m.position === erasedPosition,
      ),
      inert,
    })
  } catch (error) {
    observe('return', { error: String(error) })
  }
}
const constructed = [
  ...consumers.map((consumer) => ({
    name: 'consumer ' + consumer,
    enters: ['consumer ' + consumer],
    build: (h) => ({ ...h, consumer, value: 'false', mixed: 'before' }),
  })),
  ...Object.keys(values).map((value) => ({
    name: 'value ' + value,
    enters: ['value ' + value],
    build: (h) => ({ ...h, value, consumer: 'if' }),
  })),
  {
    name: 'typed scope',
    enters: ['typed'],
    build: (h) => ({ ...h, typed: true, consumer: 'if' }),
  },
  {
    name: 'untyped scope',
    enters: ['untyped'],
    build: (h) => ({ ...h, typed: false, consumer: 'if' }),
  },
  ...['none', 'as', 'assertion', 'nonnull', 'satisfies'].map((wrapper) => ({
    name: 'wrapper ' + wrapper,
    enters: ['wrapper ' + wrapper],
    build: (h) => ({
      ...h,
      typed: true,
      consumer: 'if',
      value: 'false',
      wrapper,
    }),
  })),
  {
    name: 'multiple returns',
    enters: ['multiple returns'],
    build: (h) => ({ ...h, multiple: true, consumer: 'if', value: 'false' }),
  },
  {
    name: 'type-only reference',
    enters: ['type-only reference'],
    build: (h) => ({
      ...h,
      typed: true,
      typeReference: true,
      consumer: 'if',
      value: 'false',
    }),
  },
  ...['before', 'after'].map((mixed) => ({
    name: 'mixed consumer ' + mixed,
    enters: ['mixed consumer ' + mixed],
    build: (h) => ({ ...h, consumer: 'value', value: 'false', mixed }),
  })),
  {
    name: 'second return',
    enters: ['second return'],
    build: (h) => ({
      ...h,
      multiple: true,
      returnIndex: 1,
      consumer: 'if',
      value: 'false',
    }),
  },
]
oracleProperty({
  id: 'oracle-gaps.return-validity',
  owns: [
    'oracle-gaps/schemata.mjs#instrument',
    'oracle-gaps/return-validity.mjs',
  ],
  law: {
    statement:
      'For every generated program in the bounded observer grammar, the instrumenter emits the selected return-value mutation exactly when a public value or effect can distinguish it; type erasure changes no such decision.',
    authority:
      'Existing checklist prohibition on undetectable generated mutants; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: framework bugs, no exceptions.',
    limits:
      'One selected return, the bounded literal/consumer tables above, erased wrappers and type-only references, multiple and mixed references, and three bounded public input histories. No general decision procedure for program equivalence is claimed.',
  },
  histories: {
    arbitrary: histories,
    runs: 25,
    bases: 1,
    fixedSeeds: [20261201],
    states: constructed.flatMap((c) => c.enters),
    constructed,
  },
  timeout: 2000,
  model,
  driver,
  reached: (h) => [
    'consumer ' + h.consumer,
    'value ' + h.value,
    programOf(h).typed ? 'typed' : 'untyped',
    'wrapper ' + (programOf(h).typed ? h.wrapper : 'none'),
    ...(h.multiple && h.consumer !== 'script reflection'
      ? ['multiple returns']
      : []),
    ...(programOf(h).typed &&
    h.typeReference &&
    h.consumer !== 'script reflection'
      ? ['type-only reference']
      : []),
    ...(h.consumer !== 'script reflection' && h.mixed !== 'none'
      ? ['mixed consumer ' + h.mixed]
      : []),
    ...(h.multiple && h.returnIndex === 1 && h.consumer !== 'script reflection'
      ? ['second return']
      : []),
  ],
  check: (_h, trace, expected) =>
    differs('return', 'return mutation validity', trace, [
      { checkpoint: 'return', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'inert mutation emitted',
      history: { constructed: 'consumer if' },
      law: 'return mutation validity',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, emitted: true },
        })),
    },
    {
      name: 'observable mutation omitted',
      history: { constructed: 'consumer value' },
      law: 'return mutation validity',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, emitted: false },
        })),
    },
  ],
})

oracleProperty({
  id: 'oracle-gaps.return-validity-unknown-binding',
  owns: ['oracle-gaps/return-validity.mjs'],
  law: {
    statement:
      'For every candidate program whose lexical binding is unresolved, the validity analysis establishes no inert-return proof.',
    authority:
      'Existing invalid-mutant guarantee and requirement to retain potentially observable mutations; a missing premise supplies no proof.',
    limits:
      'Controlled unresolved symbol callback with a real TypeScript AST; this checks the collaborator boundary, not an induced TypeScript failure.',
  },
  histories: {
    arbitrary: histories,
    runs: 25,
    fixedSeeds: [20261201],
    states: ['unknown binding'],
    bases: 1,
    constructed: [
      {
        name: 'unknown binding',
        enters: ['unknown binding'],
        build: (h) => ({ ...h, consumer: 'if', value: 'false' }),
      },
    ],
  },
  timeout: 2000,
  model: () => [],
  reached: () => ['unknown binding'],
  driver: (h, observe) => {
    try {
      const { text, typed } = programOf(h)
      const file = ts.createSourceFile(
        `/unknown.${typed ? 'ts' : 'mjs'}`,
        text,
        ts.ScriptTarget.ESNext,
        true,
      )
      observe(
        'proof',
        [...invalidReturnedValues(ts, file, () => undefined, true)].map(
          (node) => node.pos,
        ),
      )
    } catch (error) {
      observe('proof', { error: String(error) })
    }
  },
  check: (_h, trace, expected) =>
    differs('proof', 'unknown binding supplies no proof', trace, [
      { checkpoint: 'proof', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'unresolved symbol gains a proof',
      history: { constructed: 'unknown binding' },
      law: 'unknown binding supplies no proof',
      corrupt: () => [{ checkpoint: 'proof', value: [1] }],
    },
  ],
})
