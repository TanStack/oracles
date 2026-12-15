/**
 * Inactive instrumentation preserves the value and lexical bindings of a
 * JavaScript program. Generated optional-call tokens must not collide with
 * decoded source identifiers or move a direct eval into another scope.
 *
 * ```ts
 * instrument(source); run(inactive) // → the source's original value and scope
 * ```
 *
 * The input grammar supplies an integer payload, strict/sloppy execution and
 * plain/escaped token-like parameters or a direct eval in a parameter default.
 * The model predicts the returned payload and whether that eval declares its
 * name for a later parameter. Node evaluates the real instrumented source with
 * the production mutation switch; syntax and runtime errors reach the check.
 * This strengthens schemata's existing source-noninterference contract.
 * Functions are synchronous, with one optional call and integer payloads.
 * Arbitrary dynamic eval text, async/generators and module loaders are outside
 * this component; this file does not claim complete scope noninterference.
 */
import { runInNewContext } from 'node:vm'
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import mutationSwitch from './mutation-switch.cjs'
import { instrument } from './schemata.mjs'
import { differs, oracleProperty, pass } from '../src/index.js'

const arbitrary = fc.record({
  kind: fc.constantFrom(`binding`, `eval default`),
  escaped: fc.boolean(),
  escapeAt: fc.constantFrom(0, 8, 12),
  strict: fc.boolean(),
  value: fc.integer({ min: -8, max: 8 }),
})
const sourceOf = (h) => {
  const name = `__oracleOptionalCall0`
  const binding = h.escaped
    ? name.slice(0, h.escapeAt) +
      `\\u${name.charCodeAt(h.escapeAt).toString(16).padStart(4, `0`)}` +
      name.slice(h.escapeAt + 1)
    : name
  const prefix = h.strict ? `'use strict';\n` : ``
  return (
    prefix +
    (h.kind === `binding`
      ? `function run(${binding}, f) { return [f?.()?.x, ${binding}] } run(${h.value}, () => ({x:${h.value + 1}}));`
      : `function run(a = (eval('var exposed = ${h.value}'), (() => ({x:${h.value}})))?.()?.x, b = typeof exposed) { return [a, b] } run();`)
  )
}
oracleProperty({
  id: `oracle-gaps.optional-call-scope`,
  owns: [`oracle-gaps/schemata.mjs#instrument`],
  law: {
    statement: `For every generated program, inactive instrumentation preserves its returned values and the lexical scope of direct eval declarations, without colliding with decoded source bindings.`,
    authority: `schemata.mjs switch contract: each call evaluates the original expression unless its mutant is active; its direct-eval contract preserves sloppy eval declarations. Existing issue #387 source-delivery and source-noninterference laws.`,
    limits: `Synchronous ordinary functions, one optional call, plain/escaped token-like parameters, strict/sloppy scripts, integer eval declarations read by a later default parameter. No arbitrary eval text, async/generators or modules.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261210],
    states: [`plain binding`, `escaped binding`, `sloppy eval`, `strict eval`],
    constructed: [
      {
        name: `plain binding`,
        enters: [`plain binding`],
        build: (h) => ({ ...h, kind: `binding`, escaped: false }),
      },
      {
        name: `escaped binding`,
        enters: [`escaped binding`],
        build: (h) => ({ ...h, kind: `binding`, escaped: true }),
      },
      {
        name: `sloppy eval`,
        enters: [`sloppy eval`],
        build: (h) => ({ ...h, kind: `eval default`, strict: false }),
      },
      {
        name: `strict eval`,
        enters: [`strict eval`],
        build: (h) => ({ ...h, kind: `eval default`, strict: true }),
      },
    ],
  },
  model: (h) => ({
    value:
      h.kind === `binding`
        ? [h.value + 1, h.value]
        : [h.value, h.strict ? `undefined` : `number`],
  }),
  driver: (h, observe) => {
    try {
      const generated = instrument(ts, `fixture.js`, sourceOf(h), `fixture.js`)
      const runtime = mutationSwitch({
        active: null,
        hit() {},
        infect() {},
        outcome() {},
      })
      observe(`completed`, {
        value: runInNewContext(
          generated.code,
          { globalThis: { __oracleGaps: runtime } },
          { timeout: 1000 },
        ),
      })
    } catch (error) {
      observe(`completed`, { error: error.name, message: error.message })
    }
  },
  reached: (h) => [
    h.kind === `binding`
      ? h.escaped
        ? `escaped binding`
        : `plain binding`
      : h.strict
        ? `strict eval`
        : `sloppy eval`,
  ],
  check: (_h, trace, expected) =>
    differs(
      `completed`,
      `source scope fidelity`,
      trace.find((r) => r.checkpoint === `completed`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `changed original value`,
      history: { constructed: `plain binding` },
      law: `source scope fidelity`,
      corrupt: (trace) => trace.map((r) => ({ ...r, value: { value: [] } })),
    },
  ],
})
