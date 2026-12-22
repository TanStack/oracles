/**
 * This oracle owns the package routes in the static inventory, before any
 * oracle exists in the target. It checks manifestEntries and the entries
 * mapPackage resolves from them, without evaluating the package.
 *
 * ```ts
 * mapPackage(dual) // → both imports and declarations for each public subpath
 * mapPackage(blocked) // → no exports through a null subpath
 * mapPackage(unbuilt) // → the missing build named in diagnostics
 * mapPackage(unbuilt, { entry: "src/api.ts" }) // → the requested source alone
 * ```
 *
 * One method can have two public names. A wildcard can also appear to
 * expose a private file until a narrower export blocks that route. Only
 * the public name, its condition path and its file together identify one
 * target. The inventory preserves alternatives without choosing which
 * environment will run them.
 *
 * For every generated finite package, each public route is listed separately
 * or identified as unresolved. For every mapped fixture, the operation points
 * back to its declaration even through an alias or a config path mapping,
 * and a new scan reflects changed inputs. The source for both promises is
 * the inventory decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21.
 *
 * The first model names the public rows from the original list of names.
 * Only the driver writes those names into overlapping manifest patterns.
 * The second model knows the names of the selected source functions. Its
 * driver reads actual temporary packages whose entry points would throw on
 * import. It observes route identity, operation location and diagnostics.
 * A final fixture checks unresolved entries, including a re-export with
 * no matching declaration, against the package's missing file list.
 * Signature details belong to the separate type inventory oracle.
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-21, also approved
 * "no extra counted mapper work (`work.ratio: 1`)". The gap check compares
 * instrumented work with the unchanged implementation on the same test.
 *
 * Limits include finite file trees without symlinks, one star per subpath
 * and no claim that Node can load the listed build in a particular runtime.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { manifestEntries, mapPackage } from './map.mjs'

const authority =
  'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: the public inventory preserves separate entry routes and conditions, including unresolved targets, without importing production; no extra counted mapper work (`work.ratio: 1`).'

// Generate the table itself, including invalid export targets beside a
// legacy main path. Export targets require ./; main paths do not. Conditions
// and array alternatives are independent axes of the route identity.
const targetRows = fc.array(
  fc.record({
    valid: fc.boolean(),
    file: fc.integer({ min: 0, max: 2 }),
    nested: fc.boolean(),
    condition: fc.constantFrom('import', 'require', 'types'),
  }),
  { minLength: 1, maxLength: 4 },
)
oracleProperty({
  id: 'oracle-gaps.map.target-syntax',
  owns: ['oracle-gaps/map.mjs#manifestEntries'],
  work: { ratio: 1 },
  law: {
    statement:
      'For every finite export table with nested conditions and overlapping wildcards, the inventory lists every distinct public target and identifies unresolved targets.',
    authority,
    limits:
      'Finite export alternatives with valid relative targets or missing ./ prefixes, and bare legacy main paths.',
  },
  histories: {
    arbitrary: targetRows,
    runs: 50,
    fixedSeeds: [20261221],
    bases: 1,
    states: ['invalid target', 'legacy main', 'shared invalid target'],
    constructed: [
      {
        name: 'shared invalid target',
        enters: ['shared invalid target'],
        build: () => [
          { valid: true, file: 0, nested: false, condition: 'import' },
          { valid: false, file: 0, nested: true, condition: 'require' },
        ],
      },
      {
        name: 'invalid target',
        enters: ['invalid target', 'legacy main'],
        build: () => [
          { valid: false, file: 0, nested: true, condition: 'import' },
        ],
      },
    ],
  },
  reached: (rows) => [
    'legacy main',
    ...(rows.some(
      (r) => !r.valid && rows.some((v) => v.valid && v.file === r.file),
    )
      ? ['shared invalid target']
      : []),
    ...(rows.some((r) => !r.valid) ? ['invalid target'] : []),
  ],
  model: (rows) => ({
    entries: rows
      .map((r, i) =>
        JSON.stringify([
          `./p${i}`,
          r.nested ? [r.condition, '0'] : [],
          `src/f${r.file}.js`,
        ]),
      )
      .sort(),
    callables: rows.flatMap((r) => (r.valid ? [`read${r.file}`] : [])).sort(),
    unresolved: rows.flatMap((r, i) => (r.valid ? [] : [`./p${i}`])),
    legacy: [JSON.stringify(['.', ['main'], 'src/legacy.js'])],
  }),
  driver(rows, observe) {
    const exports = Object.fromEntries(
      rows.map((r, i) => {
        const target = `${r.valid ? './' : ''}src/f${r.file}.js`
        return [`./p${i}`, r.nested ? { [r.condition]: [target] } : target]
      }),
    )
    try {
      const result = manifestEntries({ exports }, () => [])
      const legacy = manifestEntries({ main: 'src/legacy.js' }, () => [])
      const pkg = mkdtempSync(join(tmpdir(), 'oracle-target-syntax-'))
      let callables
      try {
        mkdirSync(join(pkg, 'src'))
        writeFileSync(join(pkg, 'package.json'), JSON.stringify({ exports }))
        writeFileSync(
          join(pkg, 'tsconfig.json'),
          '{"compilerOptions":{"noLib":true}}',
        )
        rows.forEach((r) =>
          writeFileSync(
            join(pkg, `src/f${r.file}.js`),
            `export const read${r.file}=()=>true`,
          ),
        )
        callables = mapPackage(pkg)
          .entries.flatMap((entry) => entry.operations.map((op) => op.name))
          .sort()
      } finally {
        rmSync(pkg, { recursive: true, force: true })
      }

      observe('targets', {
        callables,
        entries: result.entries
          .map((r) => JSON.stringify([r.subpath, r.conditions, r.file]))
          .sort(),
        unresolved: rows.flatMap((r, i) =>
          result.diagnostics.some(
            (d) => d.includes(`./p${i}`) && d.includes(`src/f${r.file}.js`),
          )
            ? [`./p${i}`]
            : [],
        ),
        legacy: legacy.entries.map((r) =>
          JSON.stringify([r.subpath, r.conditions, r.file]),
        ),
      })
    } catch (error) {
      observe('targets', {
        callables,
        error: error.name,
      })
    }
  },
  check: (_, trace, expected) =>
    differs('targets', 'public targets', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'accept invalid route',
      law: 'public targets',
      history: { constructed: 'invalid target' },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, unresolved: [] } }],
    },
  ],
})

// A public name can contain slashes and regular expression punctuation.
const names = ['aa', 'a.b', 'x/y', 'plus+', 'x/y/z', 'zip']
const route = (subpath, conditions, file) => ({ subpath, conditions, file })
const sorted = (rows) =>
  rows
    .map((row) => JSON.stringify([row.subpath, row.conditions, row.file]))
    .sort()
const compare = (_plan, trace, expected) =>
  differs('inventory', 'package routes', trace[0]?.value, expected) ?? pass
const calibration = (history) => ({
  name: 'erase a public route',
  history,
  law: 'package routes',
  corrupt: ([row]) => [
    { ...row, value: { ...row.value, entries: row.value.entries.slice(1) } },
  ],
})

oracleProperty({
  id: 'oracle-gaps.map.routes',
  owns: ['oracle-gaps/map.mjs#manifestEntries'],
  work: { ratio: 1 },
  law: {
    statement:
      'For every finite export table with nested conditions and overlapping wildcards, the inventory lists every distinct public target and omits blocked subpaths.',
    authority,
    limits:
      'Finite nested names, exact overrides, one-star subpaths, mixed import and type targets and excluded routes.',
  },
  histories: {
    arbitrary: fc.record({
      names: fc.subarray(names, { minLength: 1 }),
      reverse: fc.boolean(),
    }),
    runs: 100,
    fixedSeeds: [20261221],
    states: ['nested name', 'reordered exports'],
    constructed: [
      {
        name: 'nested name',
        enters: ['nested name'],
        build: (h) => ({ ...h, names: [...names] }),
      },
      {
        name: 'reordered exports',
        enters: ['reordered exports'],
        build: (h) => ({ ...h, reverse: true }),
      },
    ],
  },
  reached: (h) => [
    ...(h.names.some((n) => n.includes('/')) ? ['nested name'] : []),
    ...(h.reverse ? ['reordered exports'] : []),
  ],
  model: (h) => ({
    entries: sorted([
      route('.', ['import', 'types'], 'index.d.ts'),
      route('.', ['import', 'default'], 'index.js'),
      route('.', ['require'], 'index.cjs'),
      route('./alias', [], 'index.js'),
      route('./api/custom', [], 'alternate.ts'),
      ...h.names.flatMap((name) => [
        route('./api/' + name, ['types'], 'types/' + name + '.d.ts'),
        route('./api/' + name, ['default'], 'src/' + name + '.js'),
        route('./copy/' + name, [], 'src/' + name + '.js'),
        route('./api/internal/' + name, [], 'stable/' + name + '.js'),
      ]),
      route('./copy/private', [], 'src/private.js'),
      route('./copy/custom', [], 'src/custom.js'),
      route('./copy/hidden/item', [], 'src/hidden/item.js'),
      route('./copy/internal/aa', [], 'src/internal/aa.js'),
      route('./copy/x-tail', [], 'src/x-tail.js'),
      route(
        './api/internal/z/extra-long-suffix',
        [],
        'stable/z/extra-long-suffix.js',
      ),
      route('./alt', ['0'], 'first.js'),
      route('./alt', ['1', 'default'], 'second.js'),
    ]),
    diagnostics: [
      './other/*: no matching package files',
      './fixed/*: fixed.js does not enumerate subpaths',
    ].sort(),
  }),
  driver(h, observe) {
    const fields = [
      [
        '.',
        {
          import: { types: './index.d.ts', default: './index.js' },
          require: './index.cjs',
        },
      ],
      ['./alias', './index.js'],
      ['./alt', ['./first.js', { default: './second.js' }]],
      ['./api/*-tail', null],
      ['./api/*/z/extra-long-suffix', null],
      ['./other/*', './empty/*.ts'],
      ['./api/*', { types: './types/*.d.ts', default: './src/*.js' }],
      ['./api/custom', './alternate.ts'],
      ['./api/internal/*', './stable/*.js'],
      ['./api/private', null],
      ['./api/hidden/*', null],
      ['./copy/*', './src/*.js'],
      ['./fixed/*', './fixed.js'],
    ]
    const exports = Object.fromEntries(h.reverse ? fields.reverse() : fields)
    const files = [
      'src/private.js',
      'src/custom.js',
      'src/hidden/item.js',
      'src/internal/aa.js',
      'src/x-tail.js',
      'stable/z/extra-long-suffix.js',
      'src/no.jsx',
      'other.js',
      'fixed.js',
      ...h.names.flatMap((n) => [
        'src/' + n + '.js',
        'types/' + n + '.d.ts',
        'stable/' + n + '.js',
      ]),
    ]
    try {
      const { entries, diagnostics } = manifestEntries({ exports }, () => files)
      observe('inventory', {
        entries: sorted(entries),
        diagnostics: diagnostics.sort(),
      })
    } catch (error) {
      observe('inventory', { error: error.name })
    }
  },
  check: compare,
  calibrations: [calibration({ constructed: 'nested name' })],
})

// One temporary package per scenario. Neither the generated code nor its
// manifest imports an oracle. A changed barrel and an additional source are
// distinguishable even when they expose the same function name.
const alias = { subpath: '.', conditions: [], file: 'src/api.ts' }
const at = (file, name) => ({ file, name, start: 0 })
const source = (file) => route('./' + file, ['source'], file)
const config = {
  compilerOptions: {
    noLib: true,
    baseUrl: '.',
    paths: { '@impl': ['src/one.ts'] },
  },
}
const compiler = {
  target: 'Latest',
  module: 'ESNext',
  moduleResolution: 'Bundler',
  strict: true,
  types: [],
  allowJs: true,
}
const variants = [
  { manifest: { exports: './src/api.ts' }, options: {}, target: alias },
  {
    manifest: { exports: { import: './src/api.ts' } },
    options: {},
    target: { ...alias, conditions: ['import'] },
  },
  {
    manifest: { main: 'src/api.ts' },
    options: {},
    target: { ...alias, conditions: ['main'] },
  },
  {
    manifest: { exports: './missing.js' },
    options: { entry: './src/api.ts', tsconfig: 'project.json' },
    target: route('./src/api.ts', [], 'src/api.ts'),
  },
]
oracleProperty({
  id: 'oracle-gaps.map.package',
  owns: [
    'oracle-gaps/map.mjs#mapPackage',
    'oracle-gaps/map.mjs#mapPackageSteps',
  ],
  work: { ratio: 1 },
  law: {
    statement:
      'For every finite fixture, scanning the chosen package entries reports source locations under the current project configuration and preserves missing targets as diagnostics without executing the package.',
    authority,
    limits:
      'One barrel with a path alias and two source files. This includes explicit entries and a changed tsconfig. Signature details are separate.',
  },
  histories: { enumerated: variants },
  label: (h) => JSON.stringify(h.manifest),
  model: (h) => ({
    entries: [
      { ...h.target, operations: [at('src/one.ts', 'run')] },
      { ...h.target, operations: [at('src/two.ts', 'run')] },
      { ...source('src/one.ts'), operations: [at('src/one.ts', 'original')] },
      { ...route('./missing', [], 'absent.js'), operations: [] },
    ],
    diagnostics: [
      './missing: missing absent.js. Select its source with --entry.',
    ],
    compilers: [compiler, compiler, null],
  }),
  driver(h, observe) {
    const pkg = mkdtempSync(join(tmpdir(), 'gap-map-'))
    const write = (file, data) =>
      writeFileSync(
        join(pkg, file),
        typeof data === 'string' ? data : JSON.stringify(data),
      )
    const entries = []
    const diagnostics = []
    const compilers = []
    function scan(options) {
      const result = mapPackage(pkg, options)
      for (const { subpath, conditions, file, operations } of result.entries)
        entries.push({
          subpath,
          conditions,
          file,
          operations: operations.map(({ file, name, start }) => ({
            file,
            name,
            start,
          })),
        })
      diagnostics.push(...result.diagnostics)
      compilers.push(result.compiler ?? null)
    }
    try {
      mkdirSync(join(pkg, 'src'))
      write('package.json', h.manifest)
      write(
        'src/api.ts',
        "export { original as run } from '@impl'\nthrow new Error('never import')",
      )
      for (const file of ['one', 'two'])
        write(
          'src/' + file + '.ts',
          'export function original(){ return true }',
        )
      const configPath = h.options.tsconfig ?? 'tsconfig.json'
      write(configPath, config)
      scan(h.options)
      write(configPath, {
        compilerOptions: {
          ...config.compilerOptions,
          paths: { '@impl': ['src/two.ts'] },
        },
      })
      scan({ ...h.options, sources: ['src/api.ts', 'src/one.ts'] })
      write('package.json', { exports: { './missing': './absent.js' } })
      scan({})
      observe('inventory', { entries, diagnostics, compilers })
    } catch (error) {
      observe('inventory', { error: error.name })
    } finally {
      rmSync(pkg, { recursive: true, force: true })
    }
  },
  check: compare,
  calibrations: [calibration({ enumerated: 0 })],
})

// The fixtures have no tsconfig so their own source files opt out of
// loading the standard library. Invalid JSON and an absent file are
// different evidence, as are a missing entry and a missing re-export.
const withoutBody = (subpath, file) => ({
  ...route(subpath, [], file),
  operations: [],
})
oracleProperty({
  id: 'oracle-gaps.map.omissions',
  owns: [
    'oracle-gaps/map.mjs#mapPackage',
    'oracle-gaps/map.mjs#mapPackageSteps',
  ],
  work: { ratio: 1 },
  law: {
    statement:
      'For every scanned fixture, missing, invalid and unsupported package entries or re-exports remain visible without fabricating callable operations.',
    authority,
    limits:
      'Filesystem omissions, syntax and unresolved ES exports in files with no ambient dependencies. No runtime-loader inference.',
  },
  histories: { enumerated: ['mjs', 'js'] },
  label: (ext) => 'missing exports in ' + ext,
  model: (ext) => ({
    entries: [
      withoutBody('./invalid', '../outside.ts'),
      withoutBody('./escape', '../outside.ts'),
      withoutBody('./empty', ''),
      withoutBody('./noncode', 'data.json'),
      withoutBody('./unknown', 'unloadable.mjsx'),
      withoutBody('./alias', 'api.' + ext),
      withoutBody('./broken', 'bad.ts'),
      withoutBody('./files/plain', 'part/plain.ts'),
    ],
    diagnostics: [
      'No package.json. Select a source file with --entry.',
      ...Array(4).fill(
        'Invalid package.json. Select a source file with --entry.',
      ),
      './invalid: invalid package target ../outside.ts',
      './escape: invalid package target ../outside.ts',
      './empty: invalid package target ',
      './noncode: unsupported data.json',
      'Cannot resolve unloadable.mjsx',
      'api.' + ext + ': unresolved export ./absent.js',
      'bad.ts: Expression expected.',
      'part/plain.ts: No static module exports',
      "Unknown compiler option 'invalidChoice'.",
      'missing config',
    ],
  }),
  driver(ext, observe) {
    const pkg = mkdtempSync(join(tmpdir(), 'gap-map-missing-'))
    const file = (name) => join(pkg, name)
    try {
      const diagnostics = mapPackage(pkg).diagnostics
      for (const invalid of ['{', '[]', 'null', '"name"']) {
        writeFileSync(file('package.json'), invalid)
        diagnostics.push(...mapPackage(pkg).diagnostics)
      }
      mkdirSync(file('part'))
      writeFileSync(file('part/plain.ts'), 'const x=42')
      writeFileSync(
        file('api.' + ext),
        '/// <reference no-default-lib="true"/>\nexport * from \'./absent.js\'',
      )
      writeFileSync(file('bad.ts'), 'export const broken: number = ;')
      writeFileSync(file('data.json'), '{}')
      writeFileSync(file('unloadable.mjsx'), 'export const value=12')
      writeFileSync(
        file('package.json'),
        JSON.stringify({
          exports: {
            './invalid': '../outside.ts',
            './escape': './../outside.ts',
            './empty': './',
            './noncode': './data.json',
            './unknown': './unloadable.mjsx',
            './alias': './api.' + ext,
            './broken': './bad.ts',
            './files/*': './part/*.ts',
          },
        }),
      )
      const result = mapPackage(pkg)
      diagnostics.push(...result.diagnostics)
      writeFileSync(
        file('tsconfig.json'),
        '{"compilerOptions":{"invalidChoice":true,"noLib":true}}',
      )
      writeFileSync(
        file('entry.ts'),
        '/// <reference no-default-lib="true"/>\nconst x = 1; export { x }',
      )
      diagnostics.push(...mapPackage(pkg, { entry: 'entry.ts' }).diagnostics)
      for (const message of mapPackage(pkg, {
        entry: 'entry.ts',
        tsconfig: 'missing.json',
      }).diagnostics)
        diagnostics.push(
          message.includes('missing.json') ? 'missing config' : message,
        )
      observe('inventory', { entries: result.entries, diagnostics })
    } catch (error) {
      observe('inventory', { error: error.name })
    } finally {
      rmSync(pkg, { recursive: true, force: true })
    }
  },
  check: compare,
  calibrations: [calibration({ enumerated: 0 })],
})

// Invalid wildcard targets remain one unresolved route. A valid neighboring
// target enumerates the same finite file table into concrete public routes.
oracleProperty({
  id: 'oracle-gaps.map.wildcard-target-syntax',
  owns: ['oracle-gaps/map.mjs#manifestEntries'],
  work: { ratio: 1 },
  law: {
    statement:
      'For every finite export table with nested conditions and overlapping wildcards, the inventory lists every distinct public target and identifies unresolved targets.',
    authority,
    limits:
      'One wildcard route with valid relative targets or a missing ./ prefix, and two available files.',
  },
  histories: { enumerated: [false, true] },
  model: (valid) => ({
    entries: valid
      ? ['one', 'two'].map((name) =>
          route('./public/' + name, [], 'src/' + name + '.js'),
        )
      : [route('./public/*', [], 'src/*.js')],
    diagnostics: valid ? [] : ['./public/*: invalid package target src/*.js'],
  }),
  driver(valid, observe) {
    const { entries, diagnostics } = manifestEntries(
      { exports: { './public/*': (valid ? './' : '') + 'src/*.js' } },
      () => ['src/one.js', 'src/two.js'],
    )
    observe('targets', { entries, diagnostics })
  },
  check: (_, trace, expected) =>
    differs('targets', 'public targets', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'erase unresolved wildcard',
      law: 'public targets',
      history: { enumerated: 0 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, entries: [] } }],
    },
  ],
})
