/**
 * Valid dependency-free analysis returns its declared ownership whether a
 * lockfile exists or is absent from the complete ancestor chain. Lockfile
 * presence changes dependency identity, not the meaning of a local function.
 *
 * ```ts
 * analyze(ts, pkg, ['src/sut.ts'], [owner]) // → declared function owned
 * analyze(ts, pkgWithoutLockfile, ['src/sut.ts'], [owner]) // → same ownership
 * ```
 *
 * The model uses the explicit entry declaration, not the analyzer's graph.
 * Histories generate two exported independent constant-return functions, one
 * owns declaration, package depth 0..3, absent lockfiles or one supported
 * lockfile format per history, placement at the package or an ancestor, and source return data. Each fixture
 * has no imports: lockfile contents cannot change its declaration graph.
 * The driver calls the complete production analyze entry point, records its
 * ownership and result shape or structured error, and releases its tree and
 * filesystem wrapper. Source-result observation checks presence and type;
 * existing validity oracles judge instrumentation semantics. It applies no IO or wall-time cap. Framework spin
 * handling is separate from this semantic check. Stable controlled lockfile
 * membership isolates ancestors outside the owned temporary tree; native path
 * operations, source reads, compiler and fixture filesystem are real.
 * Limits: two exported independent constant-return functions, one owns
 * declaration, package depth 0..3 and one supported lockfile format per history;
 * no dependencies, format conflicts, symlinks or concurrent host edits;
 * this checks analysis totality/ownership, not lockfile precedence or IO cost.
 */
import fs from 'node:fs'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { analyze } from './analysis.mjs'
import { posix } from './paths.mjs'
const ts = createRequire(
  join(dirname(fileURLToPath(import.meta.url)), '../package.json'),
)('typescript-for-tanstack-oracles')
const formats = ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock']
const arbitrary = fc.record({
  depth: fc.integer({ min: 0, max: 3 }),
  present: fc.boolean(),
  up: fc.integer({ min: 0, max: 3 }),
  format: fc.integer({ min: 0, max: 2 }),
  value: fc.integer({ min: -3, max: 3 }),
})
const states = [
  'no lockfile',
  'lockfile at package',
  'lockfile at ancestor',
  'zero depth',
  'nested package',
]
const reached = (h) => [
  h.present
    ? Math.min(h.up, h.depth) === 0
      ? 'lockfile at package'
      : 'lockfile at ancestor'
    : 'no lockfile',
  h.depth === 0 ? 'zero depth' : 'nested package',
]
const histories = {
  arbitrary,
  runs: 100,
  fixedSeeds: [20261208],
  states,
  measured: [],
  constructed: [
    {
      name: 'no lockfile',
      enters: ['no lockfile'],
      build: (h) => ({ ...h, present: false }),
    },
    {
      name: 'lockfile at package',
      enters: ['lockfile at package'],
      build: (h) => ({ ...h, present: true, up: 0 }),
    },
    {
      name: 'lockfile at ancestor',
      enters: ['lockfile at ancestor'],
      build: (h) => ({ ...h, present: true, depth: 3, up: 1 }),
    },
    {
      name: 'zero depth',
      enters: ['zero depth'],
      build: (h) => ({ ...h, depth: 0 }),
    },
    {
      name: 'nested package',
      enters: ['nested package'],
      build: (h) => ({ ...h, depth: 3 }),
    },
  ],
}
oracleProperty({
  id: 'oracle-gaps.analysis-termination',
  owns: ['oracle-gaps/analysis.mjs#analyze'],
  law: {
    statement:
      'Valid dependency-free source analysis returns its declared function ownership and an instrumented source result whether any supported lockfile exists among the package ancestors or none does.',
    authority:
      'analysis.mjs analyze static-ownership contract and lockfileOf: "The lockfile that pins the package\'s dependencies, if any"; existing static oracle ownership law (maintainer decisions v11, v14, v19, 2026-11-04 and 2026-11-05).',
    limits:
      'Two exported independent constant-return functions, one owns declaration, package depth 0..3, one supported lockfile format per history or none, chosen return integers -3..3 and spare returns chosen + 1; stable controlled lockfile membership; no assertion on precedence, traversal order or numeric IO cost.',
  },
  histories,
  reached,
  model: () => ({
    error: null,
    chosen: ['tests/owner.test.ts'],
    spare: [],
    instrumented: true,
    declared: true,
  }),
  driver: (h, observe) => {
    const tree = fs.mkdtempSync(join(tmpdir(), 'gap-analysis-termination-'))
    const exists = fs.existsSync
    try {
      // analyze receives the CLI's canonical package spelling. Native realpath
      // expands Windows 8.3 temp names; keep all map keys in CLI spelling too.
      const pkg = posix(
        join(
          fs.realpathSync.native(tree),
          ...Array.from({ length: h.depth }, (_, i) => `d${i}`),
          'package',
        ),
      )
      fs.mkdirSync(join(pkg, 'src'), { recursive: true })
      fs.mkdirSync(join(pkg, 'tests'))
      fs.writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({
          name: 'analysis-fixture',
          private: true,
          type: 'module',
        }),
      )
      const source = posix(join(pkg, 'src/sut.ts')),
        owner = posix(join(pkg, 'tests/owner.test.ts'))
      fs.writeFileSync(
        source,
        `export function chosen(){return ${h.value}}\nexport function spare(){return ${h.value + 1}}\n`,
      )
      fs.writeFileSync(
        owner,
        "oracleProperty({ owns: ['src/sut.ts#chosen'] })\n",
      )
      let directory = pkg
      for (let i = 0; i < Math.min(h.up, h.depth); i++)
        directory = dirname(directory)
      const lockfile = h.present ? join(directory, formats[h.format]) : null
      if (lockfile) fs.writeFileSync(lockfile, '{}\n')
      // No bound: this wrapper controls stable membership only; it never cuts work.
      fs.existsSync = (path) =>
        formats.includes(basename(String(path)))
          ? String(path) === lockfile
          : exists(path)
      syncBuiltinESMExports()
      let result
      try {
        const actual = analyze(ts, pkg, ['src/sut.ts'], [owner])
        const ownersAt = (position) =>
          [...actual.owned.at('src/sut.ts', position).owners]
            .map((file) => relative(pkg, file).replaceAll('\\', '/'))
            .sort()
        result = {
          error: null,
          chosen: ownersAt(fs.readFileSync(source, 'utf8').indexOf('return')),
          spare: ownersAt(
            fs.readFileSync(source, 'utf8').lastIndexOf('return'),
          ),
          // analyze keys delivered code by Node's native filesystem spelling.
          instrumented:
            typeof actual.instrumented.get(fs.realpathSync(source)) ===
            'string',
          declared: actual.declarations.has(owner),
        }
      } catch (error) {
        result = {
          error: {
            name: error.name,
            message: error.message,
            code: error.code ?? null,
          },
          chosen: null,
          spare: null,
          instrumented: false,
          declared: false,
        }
      } finally {
        fs.existsSync = exists
        syncBuiltinESMExports()
      }
      observe('analysis', result)
    } finally {
      fs.existsSync = exists
      syncBuiltinESMExports()
      fs.rmSync(tree, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) =>
    differs(
      'analysis',
      'analysis result',
      trace.find((x) => x.checkpoint === 'analysis')?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: 'missing ownership result',
      history: { constructed: 'no lockfile' },
      law: 'analysis result',
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'analysis'
            ? { ...row, value: { ...row.value, chosen: [] } }
            : row,
        ),
    },
  ],
})
