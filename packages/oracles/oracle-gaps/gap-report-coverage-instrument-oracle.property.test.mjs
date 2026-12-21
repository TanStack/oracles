/**
 * This oracle owns body-entry evidence from instrument in schemata.mjs. The
 * source declaration identifies an entry, even when it has no mutation site.
 *
 * ```ts
 * new A().get(true) // → A.get enters once with true, B.get stays quiet
 * const read = value => value // → loading the module leaves read unentered
 * read(false) // → the arrow enters once and still returns false
 * ```
 *
 * Two empty methods with the same name admit no distinguishing mutant.
 * Their positions still differ. For every program and sequence of calls
 * below, the instrumented body must report exactly the entered declaration
 * and its simple bindings at entry, preserving observations and mutant work.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, coverage
 * attribution and clean-pass parity.
 *
 * A finite grammar chooses calls by index into the declarations, including
 * no calls, repeated calls, and both receivers in either order. The model
 * reads the spans and parameter roles supplied by the renderer. It never
 * parses or executes the program. The driver executes both instrumentations
 * and records their results, work and attribution. A different method with
 * the same name is the calibration.
 *
 * Limits are synchronous calls. Destructuring exposes no original argument.
 * Probe timing is entry to a body, after parameters have been bound.
 */
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import mutationSwitch from './mutation-switch.cjs'
import { instrument } from './schemata.mjs'

const file = 'src/space and "quote".ts'
// Each declaration has a separate line. Surrounding class and variable syntax
// stays outside the span. TypeScript's erased this parameter takes no slot.
const declarations = [
  ['class A { ', 'get(x) {}', ' }', 'new A().get(v)', ['x'], ['v']],
  ['class B { ', 'get(x) {}', ' }', 'new B().get(v)', ['x'], ['v']],
  ['const read = ', 'x => x', '', 'read(v)', ['x'], ['v']],
  ['', 'function fail(x) { throw x }', '', 'fail(v)', ['x'], ['v']],
  [
    '',
    'function strict() { "use strict"\n"other"\nreturn typeof this }',
    '',
    'strict()',
    [],
    [],
  ],
  [
    'const pair = ',
    '({x}, y) => [x, y]',
    '',
    'pair({x: v}, v)',
    [null, 'y'],
    [undefined, 'v'],
  ],
  [
    'class C { ',
    'constructor(x) { this.x = x }',
    ' }',
    'new C(v).x',
    ['x'],
    ['v'],
  ],
  [
    '',
    'function typed(this: void, x: boolean) { return x }',
    '',
    'typed(v)',
    ['x'],
    ['v'],
  ],
  [
    'const shadow = ',
    'globalThis => globalThis',
    '',
    'shadow(v)',
    ['globalThis'],
    ['v'],
  ],
]
// The renderer records span boundaries as it concatenates the program.
// Even identical declarations receive distinct positions.
const sites = []
const prologue = '"use client"'
let source = prologue + '\n'
for (const [prefix, body, suffix, , parameters] of declarations) {
  source += prefix
  const start = source.length
  const line = source.split('\n').length
  source += body
  sites.push({ file, start, end: source.length, line, parameters })
  source += suffix + '\n'
}
const sequences = [[], [0, 0], [0, 1], [1, 0], declarations.map((_, i) => i)]
const enumerated = sequences.flatMap((calls) =>
  [true, false].map((v) => ({ calls, v })),
)

function model({ calls, v }) {
  return {
    entries: [
      [file, -1, []],
      ...calls.map((i) => [
        file,
        sites[i].start,
        declarations[i][5].map((x) => (x === 'v' ? v : x)),
      ]),
    ],
    sites,
    original: [],
    prologue,
    childPrologue: prologue,
  }
}

// Use an isolated global for the instrumented source. A diagnostic must
// not add switch hits or change an existing child's rewritten source.
function execute({ calls, v }, observe) {
  const plain = instrument(ts, file, source, file, 17)
  const recorded = []
  const active = instrument(ts, file, source, file, 17, recorded)
  const run = (result, entries) => {
    const hits = []
    const hooks = {
      __oracleGaps: mutationSwitch({
        active: null,
        hit: (id) => hits.push(id),
        infect() {},
      }),
      __oracleEntry: (...args) => entries.push(args),
    }
    const js = ts.transpileModule(result.code, {
      compilerOptions: { target: ts.ScriptTarget.ESNext },
    }).outputText
    const invoke = new Function(
      'globalThis',
      js + '\nreturn [' + declarations.map((d) => 'v=>' + d[3]).join(',') + ']',
    )(hooks)
    const outcomes = calls.map((i) => {
      try {
        return { returned: invoke[i](v) }
      } catch (error) {
        return { threw: error }
      }
    })
    return {
      outcomes,
      hits,
      mutants: result.mutants,
      child: result.childSource,
      native: result.childCode,
    }
  }
  const entries = []
  const original = []
  const before = run(plain, original)
  const after = run(active, entries)
  observe('entries', {
    entries,
    sites: recorded,
    original,
    prologue: active.code.slice(0, prologue.length),
    childPrologue: active.childSource?.code.slice(0, prologue.length),
  })
  observe('plain', before)
  observe('instrumented', after)
}

oracleProperty({
  id: 'oracle-gaps.coverage-instrument',
  owns: ['oracle-gaps/schemata.mjs#instrument'],
  law: {
    statement:
      'For every sequence of calls, probes report only entered declarations and their simple parameter bindings, preserving call outcomes, work and native child code.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, coverage attribution and clean-pass parity.',
    limits:
      'Synchronous programs from the declared grammar. Destructured arguments are unsupported.',
  },
  histories: { enumerated },
  model,
  driver(plan, observe) {
    try {
      execute(plan, observe)
    } catch (error) {
      observe('error', String(error))
    }
  },
  check: (_plan, trace, expected) =>
    differs('entries', 'body entries', trace[0].value, expected) ??
    differs('instrumented', 'body entries', trace[2]?.value, trace[1]?.value) ??
    pass,
  calibrations: [
    {
      name: 'same name on the other receiver',
      history: { enumerated: 2 },
      law: 'body entries',
      corrupt: (trace) => {
        const entry = trace[0].value.entries[1]
        if (!entry) return undefined
        entry[1] = sites[1].start
        return trace
      },
    },
  ],
})
