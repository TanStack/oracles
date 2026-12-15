/**
 * instrument bounds emitted logical code by source size and mutation count.
 * This oracle owns instrument's returned code length at the emitted checkpoint.
 *
 * ```js
 * instrument('a && b && (a && b && c)') // → bounded code for every single mutant
 * ```
 *
 * An active outer variant cannot also activate an inner logical variant.
 * Repeating all inner alternatives in each outer alternative multiplies source
 * size at every nesting level. Histories vary depth, operators and parentheses
 * around a nested expression or call argument. The driver counts characters
 * and mutation sites; the model uses the source length, without parsing or
 * reproducing the emission algorithm.
 *
 * For every nested logical history here, emitted code has at most
 * 128 × source characters × (mutation sites + 1) characters. Decision by
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-11. Each focused test unit has
 * a five-second timeout. Length is a deterministic work proxy; elapsed time
 * does not decide the growth law. Semantic fidelity belongs to its own oracle.
 * This grammar covers depths one through eight and synchronous expressions.
 */
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import { instrument } from './schemata.mjs'
import { oracleProperty, pass, violation } from '../src/index.js'

const arbitrary = fc.record({
  depth: fc.integer({ min: 1, max: 8 }),
  first: fc.constantFrom(`&&`, `||`),
  second: fc.constantFrom(`&&`, `||`),
  call: fc.boolean(),
})
function sourceOf(h) {
  let expression = `c`
  for (let i = 0; i < h.depth; i++) {
    const atom = h.call ? `identity(${expression})` : `(${expression})`
    expression = `a ${h.first} b ${h.second} ${atom}`
  }
  return `function f(a,b,c,identity){return ${expression}}`
}
const constructed = [
  {
    name: `nested and`,
    enters: [],
    build: (h) => ({ ...h, depth: 8, first: `&&`, second: `&&`, call: false }),
  },
  {
    name: `nested call`,
    enters: [],
    build: (h) => ({ ...h, depth: 8, first: `||`, second: `&&`, call: true }),
  },
  {
    name: `one region`,
    enters: [],
    build: (h) => ({ ...h, depth: 1, first: `&&`, second: `||`, call: false }),
  },
]
oracleProperty({
  id: `oracle-gaps.logical-source-growth`,
  owns: [`oracle-gaps/schemata.mjs#instrument`],
  timeout: 5_000,
  law: {
    statement: `For every nested logical expression in this domain, emitted source length is at most 128 times input source length times one plus its mutation-site count.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-11: this deterministic bound and a five-second timeout per focused oracle test unit.`,
    limits: `Synchronous nested logical expressions of depth one through eight, &&/|| combinations, parentheses and nested call arguments. This law bounds representation growth, not execution semantics.`,
  },
  histories: { arbitrary, runs: 30, fixedSeeds: [370], constructed },
  model: (h) => sourceOf(h).length * 128,
  driver: (h, observe) => {
    const result = instrument(ts, `/growth.js`, sourceOf(h), `growth.js`)
    observe(`emitted`, {
      length: result.code.length,
      sites: result.mutants.length,
    })
  },
  check: (_h, trace, scale) => {
    const row = /** @type {{ length: number, sites: number }} */ (
      trace.find((r) => r.checkpoint === `emitted`)?.value
    )
    return row && row.length <= scale * (row.sites + 1)
      ? pass
      : violation(
          `emitted`,
          `emitted code exceeds the deterministic size bound`,
          `source growth`,
        )
  },
  calibrations: [
    {
      name: `nested variants multiply`,
      history: { constructed: `nested and` },
      law: `source growth`,
      corrupt: (trace) =>
        trace.map((r) => ({ ...r, value: { length: 1e9, sites: 16 } })),
    },
  ],
})
