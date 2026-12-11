/**
 * Logical binary swaps mean the reported token edit, parsed again as source.
 * This oracle owns instrument's returned program: every selected logical
 * mutant preserves that edit's value, exception, ordered operand effects and
 * evaluated logical sites. Invalid token edits are omitted.
 *
 * instrument('a && b && c'); run(firstSwap, true, true, false) // → true
 * instrument('a || b || c'); run(lastSwap, true, true, false) // → true
 *
 * Wrapping a subtree can freeze a grouping that the token edit changes.
 * Node parses the independently edited source for the model; a separate
 * TypeScript walk marks its logical sites for reach and work. The driver
 * evaluates the real emitted program with the shared production switch.
 * Agreement means the same completion and every operand read in order,
 * rather than merely both mutants differing somewhere from the original.
 *
 * For every generated expression and logical site, active instrumentation
 * must match the literal token edit, and inactive instrumentation must match
 * untouched source. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11.
 * Chains vary length, operator positions, parentheses and primitive values;
 * throwing operands distinguish skipped work from duplicated work. A UTC
 * date chain reconstructs the impossible-day witness through the same law.
 *
 * The domain is synchronous JavaScript expressions with two to four logical
 * operators, flat or explicitly grouped chains, primitive operands and UTC
 * January dates. Nullish chains test invalid edits and explicit parentheses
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
  grouping: fc.constantFrom(`flat`, `left`, `right`),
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
  const parts = operators.map((op, i) => `${op} read(${i + 1})`)
  if (h.grouping === `left`)
    return parts.reduce((left, part) => `(${left} ${part})`, `read(0)`)
  if (h.grouping === `right`)
    return operators.reduceRight(
      (right, op, i) => `read(${i}) ${op} (${right})`,
      `read(${h.operators.length})`,
    )
  return `read(0) ${parts.join(` `)}`
}
function planOf(h) {
  const source = h.kind.startsWith(`super `)
    ? `class Base {} class Child extends Base { constructor(read) { read(0) ${h.kind === `super and` ? `&&` : `||`} super(); } } function f(read) { new Child(read); return 1 }`
    : `function f(read) { return ${expressionOf(h)} }`
  const sites = [...source.matchAll(/&&|\|\||\?\?/g)].map((m) => ({
    position: m.index,
    original: m[0],
    replacement: m[0] === `&&` ? `||` : `&&`,
  }))
  return { source, sites }
}

// Completion and effect traces preserve undefined and non-Boolean values.
// The only trusted semantic engine here is JavaScript itself, evaluating the
// literal source; no production parsing, emission or helper enters the model.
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
  site.replacement +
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
  const positions = new Set(validSites.map((site) => site.position))
  return {
    sites: validSites,
    runs: [source, ...validSites.map((site) => editedSource(source, site))].map(
      (text) => ({
        ...execute(text, h),
        hits: execute(markedSource(text, positions), h).hits,
      }),
    ),
  }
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
          m.operator === `binary-swap` &&
          [`&&`, `||`, `??`].includes(m.original),
      )
      .sort((a, b) => a.position - b.position)
    const byNumber = new Map(selected.map((m) => [m.number, m.position]))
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
      sites: selected.map(({ position, original, replacement }) => ({
        position,
        original,
        replacement,
      })),
      runs,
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
]
oracleProperty({
  id: `oracle-gaps.logical-token-fidelity`,
  owns: [
    `oracle-gaps/schemata.mjs#instrument`,
    `oracle-gaps/mutation-switch.cjs`,
  ],
  law: {
    statement: `For every generated expression, emit exactly the eligible syntactically valid logical token edits, with no sites in the super region; inactive instrumentation preserves source completion and effects, and every active swap preserves its literal edit's completion, ordered operand effects and evaluated logical sites.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: approved token-edit mutation fidelity, per-input comparisons and preservation of reach for issue #370; omit invalid mutants because all mutated JavaScript must be valid. Existing schemata contract, 2026-11-09: no site lies in a derived constructor's super region.`,
    limits: `Synchronous JavaScript, two to four &&/|| operators or ?? chains, flat/left/right grouping, primitive values, throwing reads, UTC January dates, and a single logical operator controlling a derived constructor's super call. No async/generators or loader behavior. Node supplies completion semantics; TypeScript's independent parse of raw edited source supplies the logical-site telemetry reference.`,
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
    ],
  },
  model,
  driver,
  reached: (h) =>
    h.kind.startsWith(`super `)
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
            : [`${h.grouping} grouping`],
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
      name: `lost operand effect`,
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
