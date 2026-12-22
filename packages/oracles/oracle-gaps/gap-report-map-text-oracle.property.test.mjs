/**
 * The default map command displays the public inventory without importing
 * the package. This oracle owns runMap's text path at command completion.
 *
 * ```js
 * runMap(['--package', pkg]) // → routes, callable signatures and input choices
 * runMap(['--package', pkg]) // → callback parameters and union-arm fields
 * runMap(['--package', pkg]) // → diagnostics beside unresolved target routes
 * ```
 *
 * For every finite source surface, default output retains the route,
 * signature, declaration identity and shallow input choices that the Map a
 * package reference describes. A declaration-only value cannot claim a body,
 * and a union's fields cannot lose the arm that admits them.
 *
 * The model reads the source specification, never the mapper's inventory.
 * It predicts the displayed facts directly. The driver captures real runMap
 * output. Whitespace and independent line order are presentation; the check
 * compares their tokens. Existing child drivers judge arguments and dispatch.
 *
 * Names, union/plain options, optional fields, callbacks, body presence,
 * conditions and missing targets vary independently. Each binary axis has a
 * constructed history for both ends. Recursive types and arbitrary text
 * formatting changes are outside this finite renderer grammar.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { runMap } from './map-cli.mjs'

const axes = ['union', 'optional', 'callback', 'body', 'conditions', 'missing']
const arbitrary = fc.record({
  name: fc.constantFrom('read', 'open'),
  flag: fc.constantFrom('enabled', 'active'),
  prefix: fc.integer({ min: 0, max: 3 }),
  ...Object.fromEntries(axes.map((axis) => [axis, fc.boolean()])),
})
const compact = (text) => text.replace(/\s+/gu, '')

// The declared interface supplies both source syntax and an independent
// expectation. No production inventory, signature or output is an input.
function surface(h) {
  const field = `${h.flag}${h.optional ? '?' : ''}: boolean;`
  const first = `${h.union ? 'kind: "a";' : ''}${field}${h.callback ? 'ready: () => void;' : ''}`
  return `{${first}}${h.union ? '|{kind:"b"; value:1|2;}' : ''}`
}
function model(h) {
  const paths = h.conditions ? ['import', 'default'] : ['']
  const rows = paths.flatMap((condition) => [
    `. [${condition}] entry.ts (1 signatures)`,
    `function ${h.name}(options:${surface(h)}${h.callback ? ',done:()=>void' : ''}):void — entry.ts @${h.prefix}${h.body ? '' : '(declaration)'}`,
    ...(h.union ? ['[arm 0] options.kind = "a"'] : []),
    `${h.union ? '[arm 0]' : ''} options.${h.flag}${h.optional ? '?' : ''} = false | true`,
    ...(h.callback
      ? [
          `${h.union ? '[arm 0]' : ''} options.ready = ():void`,
          'done callback ():void',
        ]
      : []),
    ...(h.union
      ? ['[arm 1] options.kind = "b"', '[arm 1] options.value = 1 | 2']
      : []),
  ])
  if (h.missing)
    rows.push(
      './missing [] missing.ts (0 signatures)',
      '! ./missing: missing missing.ts. Select its source with --entry.',
    )
  return rows.map(compact).sort()
}

oracleProperty({
  id: 'oracle-gaps.map.text',
  owns: ['oracle-gaps/map-cli.mjs#runMap'],
  law: {
    statement:
      'For every finite public source surface, the default map output retains its routes, conditions, signatures, body identity, callbacks, shallow finite choices and unresolved-target diagnostics.',
    authority:
      'docs/reference/gap-check-and-replay.md, Map a package; the adopted map-command requested-inventory promise.',
    limits:
      'One void-returning function with Boolean options, optional discriminator arms and callbacks, up to two conditions and one missing target. Whitespace and independent output-line order are ignored.',
  },
  histories: {
    arbitrary,
    runs: 25,
    bases: 1,
    fixedSeeds: [20261221],
    states: axes.flatMap((axis) => [axis, 'no ' + axis]),
    constructed: axes.flatMap((axis) =>
      [false, true].map((value) => ({
        name: (value ? '' : 'no ') + axis,
        enters: [(value ? '' : 'no ') + axis],
        build: (h) => ({ ...h, [axis]: value }),
      })),
    ),
  },
  reached: (h) => axes.map((axis) => (h[axis] ? '' : 'no ') + axis),
  model,
  async driver(h, observe) {
    const pkg = mkdtempSync(join(tmpdir(), 'oracle-map-text-'))
    const log = console.log
    const lines = []
    try {
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({
          exports: {
            '.': h.conditions
              ? { import: './entry.ts', default: './entry.ts' }
              : './entry.ts',
            ...(h.missing ? { './missing': './missing.ts' } : {}),
          },
        }),
      )
      writeFileSync(
        join(pkg, 'tsconfig.json'),
        '{"compilerOptions":{"noLib":true,"strict":true,"exactOptionalPropertyTypes":true}}',
      )
      writeFileSync(
        join(pkg, 'entry.ts'),
        '\n'.repeat(h.prefix) +
          `export ${h.body ? '' : 'declare '}function ${h.name}(options:${surface(h)}${h.callback ? ',done:()=>void' : ''}):void ${h.body ? '{}' : ';'}\nthrow Error('never import')`,
      )
      console.log = (...args) => lines.push(args.join(' '))
      await runMap(['--package', pkg])
      observe('text', lines.map(compact).sort())
    } catch (error) {
      observe('text', { error: error.name, message: error.message })
    } finally {
      console.log = log
      rmSync(pkg, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('text', 'displayed inventory', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'omit a callback',
      history: { constructed: 'callback' },
      law: 'displayed inventory',
      corrupt: ([row]) => [
        {
          ...row,
          value: row.value.filter((line) => !line.includes('donecallback')),
        },
      ],
    },
  ],
})
