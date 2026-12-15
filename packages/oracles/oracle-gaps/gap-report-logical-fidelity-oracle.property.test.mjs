/**
 * Logical binary swaps mean the reported token edit, parsed again as source.
 * This oracle owns instrument's returned program: every selected logical
 * mutant preserves that edit's value, exception, ordered operand effects and
 * evaluated logical sites. Invalid token edits are omitted.
 *
 * ```js
 * instrument('a && b && c') // → first swap returns true for [true, true, false]
 * instrument('a || b || c') // → last swap returns true for [true, true, false]
 * ```
 *
 * Wrapping a subtree can freeze a grouping that the token edit changes.
 * Node parses the independently edited source for the model; a separate
 * TypeScript walk marks its logical sites for reach and work. The driver
 * evaluates the real emitted program with the shared production switch.
 * Agreement means the same completion and every operand read in order,
 * rather than merely both mutants differing somewhere from the original.
 *
 * For every expression in this domain and logical site, active instrumentation
 * must match the literal token edit, and inactive instrumentation must match
 * untouched source. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11.
 * Chains vary length, operator positions, parentheses and primitive values;
 * throwing operands distinguish skipped work from duplicated work. A UTC
 * date chain reconstructs the impossible-day witness through the same law.
 *
 * The domain is synchronous JavaScript: chains of two to four operators,
 * up to six nested logical islands, primitive operands and UTC January dates. Reach is compared as per-site counts; hit order is free.
 * Operand effects remain ordered. Nullish chains test invalid edits and explicit parentheses
 * that make them valid. A derived constructor's super region has no sites
 * or unallocated helper hits. Async/generator expressions are outside the domain.
 */
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import mutationSwitch from './mutation-switch.cjs'
import { instrument } from './schemata.mjs'
import { differs, oracleProperty, pass } from '../src/index.js'

const arbitrary = fc.record({
  kind: fc.constantFrom(`chain`, `date`, `nullish`, `super and`, `super or`),
  operators: fc.array(fc.constantFrom(`&&`, `||`), {
    minLength: 2,
    maxLength: 4,
  }),
  grouping: fc.constantFrom(
    `flat`,
    `left`,
    `right`,
    `middle`,
    `islands`,
    `cross`,
  ),
  depth: fc.integer({ min: 1, max: 6 }),
  atom: fc.constantFrom(`read`, `not`, `ternary`, `comma`, `argument`),
  atomMutations: fc.boolean(),
  marker: fc.boolean(),
  values: fc.tuple(
    ...Array.from({ length: 5 }, () =>
      fc.constantFrom(false, true, null, undefined, 0, 1, ``, `value`, `throw`),
    ),
  ),
  day: fc.integer({ min: 28, max: 33 }),
})

// Parentheses are source characters, not AST nodes shared with production.
// Every axis changes grouping, completion, or which read effects must occur.
function expressionOf(h) {
  if (h.kind === `date`)
    return `new Date(Date.UTC(2026, 0, ${h.day})).getUTCFullYear() === 2026 && new Date(Date.UTC(2026, 0, ${h.day})).getUTCMonth() === 0 && new Date(Date.UTC(2026, 0, ${h.day})).getUTCDate() === ${h.day}`
  const operators =
    h.kind === `nullish` ? h.operators.map(() => `??`) : h.operators
  const atom = (i) =>
    ({
      read: `read(${i})`,
      not: `!read(${i})`,
      ternary: `(read(${i}) ? read(${(i + 1) % 5}) : read(${(i + 2) % 5}))`,
      comma: `(read(${i}), read(${(i + 1) % 5}))`,
      argument: `((value) => value)(read(${i}))`,
    })[h.atom]
  if (h.grouping === `cross`)
    return `(${atom(0)} ?? ${atom(1)}) ${h.operators[0]} (${atom(2)} ?? ${atom(3)})`
  if (h.grouping === `islands`) {
    let expression = atom(2)
    for (let i = 0; i < h.depth; i++)
      expression = `${atom(0)} ${operators[0]} ${atom(1)} ${operators[1]} (${expression})`
    return expression
  }
  if (h.grouping === `middle`) {
    let expression = `${atom(0)} ${operators[0]} (${atom(1)} ${operators[1]} ${atom(2)})`
    for (let i = 2; i < operators.length; i++)
      expression += ` ${operators[i]} ${atom(i + 1)}`
    return expression
  }
  const parts = operators.map((op, i) => `${op} ${atom(i + 1)}`)
  if (h.grouping === `left`)
    return parts.reduce((left, part) => `(${left} ${part})`, atom(0))
  if (h.grouping === `right`)
    return operators.reduceRight(
      (right, op, i) => `${atom(i)} ${op} (${right})`,
      atom(h.operators.length),
    )
  return `${atom(0)} ${parts.join(` `)}`
}
function planOf(h) {
  const source = h.kind.startsWith(`super `)
    ? `class Base {} class Child extends Base { constructor(read) { read(0) ${h.kind === `super and` ? `&&` : `||`} super(); } } function f(read) { new Child(read); return 1 }`
    : h.marker
      ? `function f(read) { const marker = "__oracleLogical_0__"; return [marker, (${expressionOf(h)})] }`
      : `function f(read) { return ${expressionOf(h)} }`
  const sites = [...source.matchAll(/&&|\|\||\?\?/g)].map((m) => ({
    operator: `binary-swap`,
    position: m.index,
    original: m[0],
    replacement: m[0] === `&&` ? `||` : `&&`,
  }))
  if (h.atomMutations) {
    for (const m of source.matchAll(/read\(\d\)/g))
      sites.push({
        operator: `value-undefined`,
        position: m.index,
        original: m[0],
        replacement: `undefined`,
      })
    for (const m of source.matchAll(/!/g))
      sites.push({
        operator: `drop-not`,
        position: m.index,
        original: `!`,
        replacement: ``,
      })
    sites.sort((a, b) => a.position - b.position)
  }
  return { source, sites }
}

// Completion and effect traces preserve undefined and non-Boolean values.
// Node supplies completion and operand effects from literal source. The
// separate marker reference below trusts TypeScript's parser for site binding;
// it does not call the production emitter or precedence reconstruction.
function execute(source, h, runtimeOf) {
  const reads = []
  const hits = []
  const hit = (position) => hits.push(position)
  try {
    const f = new Function(`globalThis`, `site`, `${source}; return f`)(
      { __oracleGaps: runtimeOf?.(hit) },
      hit,
    )
    const value = f((i) => {
      reads.push(i)
      if (h.values[i] === `throw`) throw new RangeError(`operand ${i}`)
      return h.values[i]
    })
    return { value, reads, hits }
  } catch (error) {
    return { error: error.name, message: error.message, reads, hits }
  }
}

// This reference walks the independently edited source, never the emitted
// program. A marker at each parsed logical expression records its token's
// offset; Node still supplies values, exceptions and operand evaluation.
function markedSource(source, positions) {
  const file = ts.createSourceFile(
    `reference.js`,
    source,
    ts.ScriptTarget.Latest,
    true,
  )
  function mark(node) {
    let out = ``
    let at = node.getStart(file)
    ts.forEachChild(node, (child) => {
      out += source.slice(at, child.getStart(file)) + mark(child)
      at = child.end
    })
    out += source.slice(at, node.end)
    return ts.isBinaryExpression(node) &&
      positions.has(node.operatorToken.getStart(file))
      ? `(site(${node.operatorToken.getStart(file)}), (${out}))`
      : out
  }
  return mark(file)
}
const editedSource = (source, site) =>
  source.slice(0, site.position) +
  (site.operator === `value-undefined`
    ? `void 0 `.padEnd(site.original.length)
    : site.operator === `drop-not`
      ? ` `
      : site.replacement) +
  source.slice(site.position + site.original.length)
function validSource(source) {
  try {
    new Function(source)
    return true
  } catch {
    return false
  }
}
function model(h) {
  const { source, sites } = planOf(h)
  // The existing super-region contract excludes every site before and
  // through super(), including a logical operator that controls its call.
  const validSites = h.kind.startsWith(`super `)
    ? []
    : sites.filter((site) => validSource(editedSource(source, site)))
  const positions = new Set(
    validSites
      .filter((site) => site.operator === `binary-swap`)
      .map((site) => site.position),
  )
  return {
    sites: validSites,
    runs: [source, ...validSites.map((site) => editedSource(source, site))].map(
      (text) => ({
        ...execute(text, h),
        hits: hitCounts(execute(markedSource(text, positions), h).hits),
      }),
    ),
  }
}
// Reach consumers count each site, without depending on callback ordering.
function hitCounts(hits) {
  const counts = new Map()
  for (const site of hits) counts.set(site, (counts.get(site) ?? 0) + 1)
  return [...counts].sort(([a], [b]) => String(a).localeCompare(String(b)))
}
function driver(h, observe) {
  const { source } = planOf(h)
  try {
    const { code, mutants } = instrument(
      ts,
      `/logical.js`,
      source,
      `logical.js`,
    )
    const selected = mutants
      .filter(
        (m) =>
          (m.operator === `binary-swap` &&
            [`&&`, `||`, `??`].includes(m.original)) ||
          (h.atomMutations &&
            ((m.operator === `value-undefined` &&
              /^read\(\d\)$/.test(m.original)) ||
              m.operator === `drop-not`)),
      )
      .sort((a, b) => a.position - b.position)
    const byNumber = new Map(
      selected
        .filter((m) => m.operator === `binary-swap`)
        .map((m) => [m.number, m.position]),
    )
    const allocated = new Set(mutants.map((m) => m.number))
    const runs = [null, ...selected.map((m) => m.number)].map((active) =>
      execute(code, h, (hit) =>
        mutationSwitch({
          active,
          hit(id) {
            if (byNumber.has(id)) hit(byNumber.get(id))
            else if (!allocated.has(id)) hit(`unallocated site`)
          },
          infect() {},
          outcome() {},
        }),
      ),
    )
    observe(`completed`, {
      sites: selected.map(({ operator, position, original, replacement }) => ({
        operator,
        position,
        original,
        replacement,
      })),
      runs: runs.map((run) => ({ ...run, hits: hitCounts(run.hits) })),
    })
  } catch (error) {
    observe(`completed`, { error: error.name, message: error.message })
  }
}

const states = [
  `first and`,
  `last or`,
  `left grouping`,
  `right grouping`,
  `date`,
  `invalid nullish`,
  `valid nullish`,
  `super and`,
  `super or`,
  `mixed operators`,
  `throwing operand`,
  `mixed nullish validity`,
  `left nullish`,
  `nested regions`,
  `cross nullish`,
  `inner mutants`,
  `marker collision`,
]
oracleProperty({
  id: `oracle-gaps.logical-token-fidelity`,
  timeout: 5_000,
  owns: [
    `oracle-gaps/schemata.mjs#instrument`,
    `oracle-gaps/mutation-switch.cjs`,
  ],
  law: {
    statement: `For every synchronous expression in the stated domain, emit exactly the eligible syntactically valid logical token edits, with no sites in the super region; inactive instrumentation preserves source completion and effects, and every active swap preserves its literal edit's completion, ordered operand effects and per-site logical evaluation counts.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: approved token-edit mutation fidelity, per-input comparisons and preservation of reach for issue #370; omit invalid mutants because all mutated JavaScript must be valid. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: per-site hit counts, ordered operand effects and a five-second timeout per focused test unit. Existing schemata contract, 2026-11-09: no site lies in a derived constructor's super region.`,
    limits: `Synchronous JavaScript with bounded flat, independently grouped and nested logical regions; direct, negated, ternary, comma and call-argument atoms; active read-call deletion and negation mutants inside them; primitive values, throwing reads, UTC January dates and a guarded super call. Node supplies completion semantics; TypeScript's parse of raw edited source supplies logical-site markers. childCode, childSource, async/generators and loader delivery are not exercised.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [370],
    states,
    constructed: [
      {
        name: `first and`,
        enters: [`first and`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `flat`,
          operators: [`&&`, `&&`],
          atom: `read`,
          atomMutations: false,
          values: [true, true, false, ...h.values.slice(3)],
        }),
      },
      {
        name: `last or`,
        enters: [`last or`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `flat`,
          operators: [`||`, `||`],
          atom: `read`,
          atomMutations: false,
          values: [true, true, false, ...h.values.slice(3)],
        }),
      },
      {
        name: `left grouping`,
        enters: [`left grouping`],
        build: (h) => ({ ...h, kind: `chain`, grouping: `left` }),
      },
      {
        name: `right grouping`,
        enters: [`right grouping`],
        build: (h) => ({ ...h, kind: `chain`, grouping: `right` }),
      },
      {
        name: `date`,
        enters: [`date`],
        build: (h) => ({ ...h, kind: `date`, day: 32 }),
      },
      {
        name: `invalid nullish`,
        enters: [`invalid nullish`],
        build: (h) => ({ ...h, kind: `nullish`, grouping: `flat` }),
      },
      {
        name: `valid nullish`,
        enters: [`valid nullish`],
        build: (h) => ({ ...h, kind: `nullish`, grouping: `right` }),
      },
      {
        name: `super and`,
        enters: [`super and`],
        build: (h) => ({ ...h, kind: `super and` }),
      },
      {
        name: `super or`,
        enters: [`super or`],
        build: (h) => ({ ...h, kind: `super or` }),
      },
      {
        name: `mixed operators`,
        enters: [`mixed operators`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `flat`,
          operators: [`||`, `&&`],
          atom: `read`,
        }),
      },
      {
        name: `throwing operand`,
        enters: [`throwing operand`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `flat`,
          operators: [`&&`, `&&`],
          atom: `read`,
          atomMutations: false,
          values: [true, `throw`, false, ...h.values.slice(3)],
        }),
      },
      {
        name: `mixed nullish validity`,
        enters: [`mixed nullish validity`],
        build: (h) => ({
          ...h,
          kind: `nullish`,
          grouping: `middle`,
          operators: [`&&`, `&&`, `&&`],
          atom: `read`,
          atomMutations: false,
        }),
      },
      {
        name: `left nullish`,
        enters: [`left nullish`],
        build: (h) => ({ ...h, kind: `nullish`, grouping: `left` }),
      },
      {
        name: `nested regions`,
        enters: [`nested regions`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `islands`,
          atom: `read`,
          atomMutations: false,
          depth: 3,
        }),
      },
      {
        name: `cross nullish`,
        enters: [`cross nullish`],
        build: (h) => ({ ...h, kind: `chain`, grouping: `cross` }),
      },
      {
        name: `inner mutants`,
        enters: [`inner mutants`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          grouping: `middle`,
          atom: `not`,
          atomMutations: true,
        }),
      },
      {
        name: `marker collision`,
        enters: [`marker collision`],
        build: (h) => ({
          ...h,
          kind: `chain`,
          marker: true,
          grouping: `islands`,
          depth: 2,
        }),
      },
    ],
  },
  model,
  driver,
  reached: (h, trace) => {
    const completed = /** @type {ReturnType<typeof model> | undefined} */ (
      trace.find((r) => r.checkpoint === `completed`)?.value
    )
    return [
      ...(h.kind.startsWith(`super `)
        ? [h.kind]
        : h.kind === `nullish`
          ? [h.grouping === `flat` ? `invalid nullish` : `valid nullish`]
          : h.kind === `date`
            ? [`date`]
            : h.grouping === `flat`
              ? h.operators.every((op) => op === `&&`)
                ? [`first and`]
                : h.operators.every((op) => op === `||`)
                  ? [`last or`]
                  : []
              : [`${h.grouping} grouping`]
      ).filter((state) => states.includes(state)),
      ...(h.kind === `chain` &&
      h.grouping === `flat` &&
      new Set(h.operators).size > 1
        ? [`mixed operators`]
        : []),
      ...(completed?.runs?.some((run) => run.error === `RangeError`)
        ? [`throwing operand`]
        : []),
      ...(h.kind === `nullish` &&
      h.grouping === `middle` &&
      h.operators.length > 2
        ? [`mixed nullish validity`]
        : []),
      ...(h.kind === `nullish` && h.grouping === `left`
        ? [`left nullish`]
        : []),
      ...(h.kind === `chain` && h.grouping === `islands` && h.depth > 1
        ? [`nested regions`]
        : []),
      ...(h.kind === `chain` && h.grouping === `cross`
        ? [`cross nullish`]
        : []),
      ...(h.kind === `chain` && h.atomMutations ? [`inner mutants`] : []),
      ...(h.kind === `chain` && h.marker ? [`marker collision`] : []),
    ]
  },
  check: (_h, trace, expected) =>
    differs(
      `completed`,
      `token fidelity`,
      trace.find((r) => r.checkpoint === `completed`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `changed mutant completion`,
      history: { constructed: `first and` },
      law: `token fidelity`,
      corrupt: (trace) =>
        trace.map((r) => {
          const value = /** @type {ReturnType<typeof model>} */ (r.value)
          return {
            ...r,
            value: {
              ...value,
              runs: value.runs.map((run, i) =>
                i === 1 ? { ...run, value: false } : run,
              ),
            },
          }
        }),
    },
    {
      name: `extra operand effect`,
      history: { constructed: `last or` },
      law: `token fidelity`,
      corrupt: (trace) =>
        trace.map((r) => {
          const value = /** @type {ReturnType<typeof model>} */ (r.value)
          return {
            ...r,
            value: {
              ...value,
              runs: value.runs.map((run) => ({
                ...run,
                reads: [...run.reads, 99],
              })),
            },
          }
        }),
    },
    {
      name: `lost logical site`,
      history: { constructed: `first and` },
      law: `token fidelity`,
      corrupt: (trace) =>
        trace.map((r) => {
          const value = /** @type {ReturnType<typeof model>} */ (r.value)
          return {
            ...r,
            value: {
              ...value,
              runs: value.runs.map((run) => ({ ...run, hits: [] })),
            },
          }
        }),
    },
  ],
})
