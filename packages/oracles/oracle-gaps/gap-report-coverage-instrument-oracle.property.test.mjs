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
 * Nested callbacks and a function inside a logical operand retain their
 * own entries. Module-scope bindings are varied without calling a body,
 * because the module-load probe must work before lexical initialization.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { analyze } from './analysis.mjs'
import { parseArgs } from './args.mjs'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import mutationSwitch from './mutation-switch.cjs'
import { instrument } from './schemata.mjs'
import { realPathOf } from './paths.mjs'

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
  ['const plus = ', 'x => x + 1', '', 'plus(v)', ['x'], ['v']],
  [
    '',
    'function outer(x) { return () => x }',
    '',
    'outer(v)()',
    ['x'],
    ['v'],
    '() => x',
  ],
  [
    'const logical = ',
    'x => x && (() => x)()',
    '',
    'logical(v)',
    ['x'],
    ['v'],
    '() => x',
    true,
  ],
]
// The renderer records span boundaries as it concatenates the program.
// Even identical declarations receive distinct positions.
const sites = []
const declarationSites = []
const nestedSites = new Map()
const prologue = '"use client"'
let source = prologue + '\n'
for (const [prefix, body, suffix, , parameters, , nested] of declarations) {
  source += prefix
  const start = source.length
  const line = source.split('\n').length
  source += body
  const site = { file, start, end: source.length, line, parameters }
  declarationSites.push(site)
  sites.push(site)
  if (nested) {
    const at = start + body.indexOf(nested)
    const child = {
      file,
      start: at,
      end: at + nested.length,
      line,
      parameters: [],
    }
    nestedSites.set(declarationSites.length - 1, child)
    sites.push(child)
  }
  source += suffix + '\n'
}
const sequences = [[], [0, 0], [0, 1], [1, 0], declarations.map((_, i) => i)]
const enumerated = sequences.flatMap((calls) =>
  [true, false].map((v) => ({ calls, v, shadow: 'none' })),
)

enumerated.push(
  ...['const', 'let', 'function'].map((shadow) => ({
    calls: [],
    v: true,
    shadow,
  })),
)

function model({ calls, v, shadow }) {
  return {
    entries: [
      [file, -1, []],
      ...calls.flatMap((i) => [
        [
          file,
          declarationSites[i].start,
          declarations[i][5].map((x) => (x === 'v' ? v : x)),
        ],
        ...(nestedSites.has(i) && (!declarations[i][7] || v)
          ? [[file, nestedSites.get(i).start, []]]
          : []),
      ]),
    ],
    sites: [
      ...sites,
      ...(shadow === 'function'
        ? [
            {
              file,
              start: source.length,
              end: source.length + 'function globalThis() {}'.length,
              line: source.split('\n').length,
              parameters: [],
            },
          ]
        : []),
    ].sort((a, b) => a.start - b.start),
    original: [],
    prologue,
    childPrologue: prologue,
  }
}

// Use an isolated global for the instrumented source. A diagnostic must
// not add switch hits or change an existing child's rewritten source.
function execute({ calls, v, shadow }, observe) {
  const program =
    source +
    (shadow === 'none'
      ? ''
      : shadow === 'function'
        ? 'function globalThis() {}'
        : `${shadow} globalThis = {}`)
  const plain = instrument(ts, file, program, file, 17)
  const recorded = []
  const active = instrument(ts, file, program, file, 17, recorded)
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
    const invoke = runInNewContext(
      '(function(){' +
        js +
        '\n;return [' +
        declarations.map((d) => 'v=>' + d[3]).join(',') +
        ']})()',
      hooks,
    )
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
    sites: recorded.sort((a, b) => a.start - b.start),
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
        entry[1] = declarationSites[1].start
        return trace
      },
    },
  ],
})

// Exercise the public switch with and without --no-mutants. A direct
// analysis never enters the daemon's hold, even with its test hook armed.
// Its release file exists throughout, so a wrong turn is visible without
// waiting on a timer. No daemon or package code runs in this fixture.
oracleProperty({
  id: 'oracle-gaps.coverage-mode',
  owns: ['oracle-gaps/analysis.mjs#analyze', 'oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every combination of coverage and a single pass, only an explicit coverage request produces the entry table and direct analysis stays local.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage. The direct analysis boundary is documented in analysis.mjs.',
    limits:
      'One package with one named function and an owner. The hold is armed and already released.',
  },
  histories: {
    enumerated: [false, true].flatMap((explain) =>
      [false, true].map((single) => ({ explain, single })),
    ),
  },
  model: ({ explain, single }) => ({
    explain,
    single,
    paused: false,
    sites: explain ? [['file.ts', 0, ['value']]] : null,
  }),
  driver({ explain, single }, observe) {
    const pkg = realPathOf(mkdtempSync(join(tmpdir(), 'oracle-entry-mode-')))
    const owner = join(pkg, 'read.test.ts')
    const hook = {
      ORACLE_GAPS_TEST_PAUSE_AT: 'daemon-analysis',
      ORACLE_GAPS_TEST_PAUSE_MARK: join(pkg, 'mark'),
      ORACLE_GAPS_TEST_PAUSE_RELEASE: owner,
      ORACLE_GAPS_TEST_PAUSE_ARM: owner,
    }
    const previous = Object.keys(hook).map((key) => [key, process.env[key]])
    try {
      writeFileSync(join(pkg, 'package.json'), '{}')
      writeFileSync(
        join(pkg, 'file.ts'),
        'export function read(value: boolean) { return value }',
      )
      writeFileSync(owner, "oracleProperty({ owns: ['file.ts#read'] })")
      const args = parseArgs(
        [
          '--package',
          pkg,
          ...(explain ? ['--explain-coverage'] : []),
          ...(single ? ['--no-mutants'] : []),
        ],
        pkg,
      )
      Object.assign(process.env, hook)
      const { coverageSites } = analyze(
        ts,
        pkg,
        args.sources,
        [owner],
        undefined,
        args.explainCoverage ? { explainCoverage: true } : undefined,
      )
      observe('mode', {
        explain: args.explainCoverage,
        single: args.noMutants,
        paused: existsSync(hook.ORACLE_GAPS_TEST_PAUSE_MARK),
        sites:
          coverageSites?.map((s) => [s.file, s.start, s.parameters]) ?? null,
      })
    } catch (error) {
      observe('mode', { error: error.name })
    } finally {
      for (const [key, value] of previous) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(pkg, { recursive: true, force: true })
    }
  },
  check: (_history, trace, expected) =>
    differs('mode', 'coverage mode', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'missing entry table',
      law: 'coverage mode',
      history: { enumerated: 2 },
      corrupt(trace) {
        trace[0].value.sites = null
        return trace
      },
    },
  ],
})
