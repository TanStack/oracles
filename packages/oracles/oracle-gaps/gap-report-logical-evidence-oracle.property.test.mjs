/**
 * Logical mutation evidence describes the literal token edit in its enclosing
 * expression. A dead-code mark must survive every admitted distinguishing
 * input; a primitive annotation must not hide an object's coercion effect.
 *
 * ```js
 * instrument('a && a && b') // → the first swap is distinguishable
 * instrument('(a && a) && b') // → the inner repeated-name swap is dead
 * ```
 *
 * Lowering an inner && to || can bypass the rest of an unparenthesized chain.
 * Equality of that node's two operands therefore does not establish equality
 * of the edited function. Identical branches still cannot hide a changed
 * check() call or an object's valueOf call in the enclosing condition.
 *
 * The existing dead-code and outside-annotation laws decide these cases.
 * The model evaluates untouched and independently edited JavaScript, recording
 * result identity relative to the supplied operands and ordered effects.
 * Typed conditions with identical literal branches contain only pure reads
 * and primitive comparisons: typed inputs cannot distinguish them, while a
 * coercing object outside the annotation can. The driver reads instrument's
 * reported evidence, never its generated program, at the evidence checkpoint.
 *
 * Histories vary repeated-name count, logical operator, grouping, prefix,
 * return/if/ternary context, comparison/call tails, annotations and inputs.
 * This is evidence soundness for this expression grammar, not a claim that a
 * finite input sample proves arbitrary JavaScript dead. Mutable bindings,
 * async functions and additional annotation forms are outside it. A counted global
 * getter is the negative control for the stable-local identity.
 */
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import { instrument } from './schemata.mjs'
import { oracleProperty, pass, violation } from '../src/index.js'

const arbitrary = fc.record({
  name: fc.constantFrom(`a`, `g`),
  op: fc.constantFrom(`&&`, `||`),
  repeats: fc.integer({ min: 2, max: 4 }),
  grouped: fc.boolean(),
  prefix: fc.constantFrom(`none`, `&&`, `||`),
  tail: fc.constantFrom(`b`, `compare`, `call`),
  holder: fc.constantFrom(`return`, `if`, `ternary`, `identical`),
  annotated: fc.boolean(),
  a: fc.boolean(),
  b: fc.boolean(),
  c: fc.boolean(),
  p: fc.integer({ min: -1, max: 1 }),
  q: fc.integer({ min: -1, max: 1 }),
})

function planOf(h) {
  const repeated = Array(h.repeats)
    .fill(h.name ?? `a`)
    .join(` ${h.op} `)
  const tail = { b: `b`, compare: `p < q`, call: `check()` }[h.tail]
  let expression = `${h.grouped ? `(${repeated})` : repeated} ${h.op} ${tail}`
  if (h.prefix !== `none`) expression = `c ${h.prefix} ${expression}`
  const body = {
    return: `return ${expression}`,
    if: `if (${expression}) return 1; return 2`,
    ternary: `return ${expression} ? 1 : 2`,
    identical: `if (${expression}) return 1; return 1`,
  }[h.holder]
  const params = h.annotated
    ? `a: boolean,b: boolean,c: boolean,p: number,q: number,check: () => boolean`
    : `a,b,c,p,q,check`
  const header = `${h.annotated && h.name === `g` ? `declare var g: boolean; ` : ``}function f(${params}) { `
  return {
    source: `${header}${body} }`,
    body,
    sites: [...body.matchAll(/&&|\|\|/g)].map((m) => ({
      offset: m.index,
      position: header.length + m.index,
      replacement: m[0] === `&&` ? `||` : `&&`,
    })),
  }
}

// Values and effects come from Node's own interpretation of raw source.
// Fresh numeric/coercing inputs prevent one run's effects entering another.
function run(body, h, foreign) {
  const effects = []
  const p = foreign
    ? {
        valueOf() {
          effects.push(`coerce`)
          return h.p
        },
      }
    : h.p
  const check = () => {
    effects.push(`check`)
    return h.b
  }
  try {
    const scope = {
      get g() {
        effects.push(`g`)
        return h.a
      },
    }
    // The wrapper supplies a global-like getter without changing globalThis.
    // It is not part of the source sent to instrument.
    const f = new Function(
      `scope`,
      `with (scope) { return function f(a,b,c,p,q,check) { ${body} } }`,
    )(scope)
    const value = f(h.a, h.b, h.c, p, h.q, check)
    return {
      value: Object.is(value, p) && foreign ? `input p` : value,
      effects,
    }
  } catch (error) {
    return { error: error.name, effects }
  }
}
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)
function model(h) {
  const { body, sites } = planOf(h)
  // An explicit repeated-read group is the existing local identity law:
  // Any &&/|| expression made only of stable a reads returns exactly a.
  // This positive control must keep its mark as well as rejecting false marks.
  const groupStart = h.grouped ? body.indexOf(`(a ${h.op} a`) : -1
  const groupEnd = groupStart < 0 ? -1 : body.indexOf(`)`, groupStart)
  const original = [run(body, h, false), run(body, h, true)]
  return sites.map((site) => {
    const edited =
      body.slice(0, site.offset) +
      site.replacement +
      body.slice(site.offset + 2)
    const changed = [false, true].map(
      (foreign, i) => !same(run(edited, h, foreign), original[i]),
    )
    return {
      position: site.position,
      requiredDead:
        h.name !== `g` &&
        groupStart >= 0 &&
        site.offset > groupStart &&
        site.offset < groupEnd,
      changed: changed.some(Boolean),
      outside:
        h.name !== `g` &&
        h.annotated &&
        h.holder === `identical` &&
        h.tail === `compare` &&
        !changed[0] &&
        changed[1]
          ? `an object whose \`valueOf\` has an effect`
          : undefined,
    }
  })
}
function driver(h, observe) {
  const { source } = planOf(h)
  try {
    observe(
      `evidence`,
      instrument(ts, `/evidence.ts`, source, `evidence.ts`)
        .mutants.filter(
          (m) =>
            m.operator === `binary-swap` && [`&&`, `||`].includes(m.original),
        )
        .map(({ position, evidence, outside }) => ({
          position,
          evidence,
          outside,
        })),
    )
  } catch (error) {
    observe(`evidence`, { error: error.name, message: error.message })
  }
}

const states = [
  `regrouped local`,
  `explicit boundary`,
  `coercing holder`,
  `effectful holder`,
  `global getter`,
]
oracleProperty({
  timeout: 5_000,
  id: `oracle-gaps.logical-evidence`,
  owns: [`oracle-gaps/schemata.mjs#instrument`],
  law: {
    statement: `For every logical token edit in the admitted expressions, dead-code evidence implies no admitted result or effect distinguishes it; every swap inside an explicitly parenthesized group of the same stable local read keeps its dead-code mark; a typed identical-branch condition distinguished by object coercion carries outside-annotation evidence.`,
    authority: `Existing oracle-gaps.report-mutant-validity dead-code and outside-annotation laws; maintainer decisions 2026-11-10 and 2026-11-11. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: logical swaps mean literal token edits.`,
    limits: `Two to four repeated local reads with a variable, comparison or check-call tail, optional logical prefix and repeated-group parentheses; returned values, if, ternary and identical branches. Boolean locals or a counted global getter, bounded numeric comparison inputs and one coercing object; annotations are boolean/number/function parameters. No mutable bindings or async functions; the only accessor is a counted global getter returning the selected Boolean.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [370],
    states,
    constructed: [
      {
        name: `regrouped local`,
        enters: [`regrouped local`],
        build: (h) => ({
          ...h,
          name: `a`,
          op: `&&`,
          repeats: 2,
          grouped: false,
          prefix: `none`,
          tail: `b`,
          holder: `return`,
          a: true,
          b: false,
        }),
      },
      {
        name: `explicit boundary`,
        enters: [`explicit boundary`],
        build: (h) => ({
          ...h,
          name: `a`,
          op: `&&`,
          repeats: 2,
          grouped: true,
          prefix: `none`,
          tail: `b`,
          holder: `return`,
          a: true,
          b: false,
        }),
      },
      ...[3, 4].map((repeats) => ({
        name: `explicit boundary with ${repeats} reads`,
        enters: [`explicit boundary`],
        build: (h) => ({
          ...h,
          name: `a`,
          op: `&&`,
          repeats,
          grouped: true,
          prefix: `none`,
          tail: `b`,
          holder: `return`,
          a: true,
          b: false,
        }),
      })),
      {
        name: `global getter`,
        enters: [`global getter`],
        build: (h) => ({
          ...h,
          name: `g`,
          op: `&&`,
          repeats: 2,
          grouped: true,
          prefix: `none`,
          tail: `b`,
          holder: `return`,
          a: true,
          b: false,
        }),
      },
      {
        name: `coercing holder`,
        enters: [`coercing holder`],
        build: (h) => ({
          ...h,
          name: `a`,
          op: `&&`,
          repeats: 2,
          grouped: false,
          prefix: `none`,
          tail: `compare`,
          holder: `identical`,
          annotated: true,
          a: true,
        }),
      },
      {
        name: `effectful holder`,
        enters: [`effectful holder`],
        build: (h) => ({
          ...h,
          name: `a`,
          op: `&&`,
          repeats: 2,
          grouped: false,
          prefix: `none`,
          tail: `call`,
          holder: `identical`,
          a: true,
        }),
      },
    ],
  },
  model,
  driver,
  reached: (h) => [
    ...(h.name === `g` ? [`global getter`] : []),
    ...(h.op === `&&` &&
    !h.grouped &&
    h.a &&
    !h.b &&
    h.tail === `b` &&
    h.holder === `return` &&
    h.prefix === `none`
      ? [`regrouped local`]
      : []),
    ...(h.grouped && h.prefix === `none` ? [`explicit boundary`] : []),
    ...(h.tail === `compare` &&
    h.holder === `identical` &&
    h.annotated &&
    h.a &&
    !h.grouped &&
    h.prefix === `none`
      ? [`coercing holder`]
      : []),
    ...(h.tail === `call` &&
    h.holder === `identical` &&
    h.a &&
    !h.grouped &&
    h.prefix === `none`
      ? [`effectful holder`]
      : []),
  ],
  check: (_h, trace, expected) => {
    const rows = trace.find((r) => r.checkpoint === `evidence`)?.value
    if (!Array.isArray(rows))
      return violation(`evidence`, `No evidence list`, `logical evidence`)
    for (const site of expected) {
      const found = rows.find((row) => row.position === site.position)
      if (
        !found ||
        (site.changed && found.evidence === `dead code`) ||
        (site.requiredDead && found.evidence !== `dead code`) ||
        (site.outside && found.outside !== site.outside)
      )
        return violation(
          `evidence`,
          `Evidence disagrees with the literal edit at ${site.position}`,
          `logical evidence`,
        )
    }
    return pass
  },
  calibrations: [
    {
      name: `coercion label names the wrong input class`,
      history: { constructed: `coercing holder` },
      law: `logical evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: Array.isArray(r.value)
            ? r.value.map((row) => ({
                ...row,
                outside: `a string of the literal's digits`,
              }))
            : r.value,
        })),
    },
    {
      name: `an effectful global read is mistaken for a local identity`,
      history: { constructed: `global getter` },
      law: `logical evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: Array.isArray(r.value)
            ? r.value.map((row) => ({ ...row, evidence: `dead code` }))
            : r.value,
        })),
    },
    {
      name: `a local identity loses its dead-code mark`,
      history: { constructed: `explicit boundary` },
      law: `logical evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: Array.isArray(r.value)
            ? r.value.map((row) => ({ ...row, evidence: undefined }))
            : r.value,
        })),
    },
    {
      name: `distinguishable local marked dead`,
      history: { constructed: `regrouped local` },
      law: `logical evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: Array.isArray(r.value)
            ? r.value.map((row) => ({ ...row, evidence: `dead code` }))
            : r.value,
        })),
    },
    {
      name: `coercion label removed`,
      history: { constructed: `coercing holder` },
      law: `logical evidence`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: Array.isArray(r.value)
            ? r.value.map((row) => ({ ...row, outside: undefined }))
            : r.value,
        })),
    },
  ],
})
