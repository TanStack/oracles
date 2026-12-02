/**
 * This oracle owns the parser's existing automatic worker-pool rule: reachable
 * native dependencies use child processes; ordinary dependency trees use threads.
 * Root dependencies, devDependencies and peers are followed; below the root,
 * dependencies and peers are followed. Optional dependencies are not followed.
 *
 * package → dependency with binding.gyp // → pool forks
 * package → ordinary dependency // → pool threads
 * install native dependency; parse again // → pool forks
 * parse twice with unchanged metadata // → same pool, no manifest rereads
 *
 * Authority: oracle-gaps.report's Native-addon pool law and args.mjs' documented
 * dependency-tree and invalidation rules. The independent model asks whether
 * the fixture's one native package is reachable through the declared edge kind.
 * It never walks files or uses the parser's cache. The driver creates real
 * manifests and addon markers, parses twice, then changes the tree and parses
 * again. Histories both advance mtimes and restore them after installation;
 * restoring an mtime must not conceal a changed native dependency.
 *
 * Constructions force all edge/marker kinds and installation/removal. The check
 * compares the returned pool. A separate cache law requires zero manifest
 * rereads on the unchanged second parse (Kyle Mathews, 2026-12-01). Its driver
 * counts real readFileSync calls through a scoped forwarding mock; stat calls
 * remain free. Calibrations choose threads with a reachable native addon or
 * insert a warm manifest read. Two seconds per
 * campaign. Limits: one native leaf and at most two intermediate packages;
 * marker files are not loaded as real binaries. Native-process wiring remains
 * an integration responsibility of oracle-gaps.report.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import fc from 'fast-check'
import { vi } from 'vitest'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { parseArgs } from './args.mjs'

// Observe filesystem reads without replacing their contents or errors. The
// counter is active only around parsing, and only within the current fixture.
const manifestReads = vi.hoisted(() => ({
  root: undefined,
  count: 0,
  coarseMetadata: false,
}))
vi.mock('node:fs', async (load) => {
  const actual = await load()
  return {
    ...actual,
    statSync: (path, ...args) => {
      const stat = actual.statSync(path, ...args)
      // A real Linux receiving run gave consecutive changes the same ctime.
      // Keep that premise deterministic without waiting for a filesystem tick.
      if (
        manifestReads.coarseMetadata &&
        typeof path === 'string' &&
        path.startsWith(manifestReads.root)
      )
        stat.ctimeMs = 1
      return stat
    },
    readFileSync: (path, ...args) => {
      if (
        manifestReads.root !== undefined &&
        typeof path === 'string' &&
        path.startsWith(manifestReads.root) &&
        path.endsWith('package.json')
      )
        manifestReads.count += 1
      return actual.readFileSync(path, ...args)
    },
  }
})

const edges = [
  'direct',
  'dev',
  'peer',
  'deep',
  'transitive peer',
  'transitive dev',
  'optional',
  'missing',
  'missing scoped',
  'missing hoisted',
  'scoped',
  'hoisted',
  'linked',
  'cycle',
]
const markers = [
  'none',
  'gyp',
  'root binary',
  'build binary',
  'prebuilt binary',
]
const histories = fc.record({
  edge: fc.constantFrom(...edges),
  marker: fc.constantFrom(...markers),
  change: fc.constantFrom('none', 'install', 'remove', 'declare'),
  allMetadata: fc.boolean(),
  preserveMtime: fc.boolean(),
  modulesInitiallyAbsent: fc.boolean(),
  coarseMetadata: fc.boolean(),
})
const reachable = (h) => !['optional', 'transitive dev'].includes(h.edge)
function model(h) {
  const present = h.marker !== 'none'
  const installed = !h.edge.startsWith('missing')
  const before =
    reachable(h) &&
    installed &&
    present &&
    !['install', 'declare'].includes(h.change)
  const after =
    h.change === 'none'
      ? before
      : h.change === 'remove'
        ? false
        : reachable(h) && present && (h.change === 'install' || installed)
  return [before, before, after].map((native) => (native ? 'forks' : 'threads'))
}
function driver(h, observe, cacheEvidence = false) {
  const root = realpathSync.native(
    mkdtempSync(join(tmpdir(), 'native-pool-law-')),
  )
  const pkg = join(root, 'project')
  const manifest = (path, value) => {
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'package.json'), JSON.stringify(value))
  }
  try {
    let target = join(pkg, 'node_modules/native-leaf')
    const absentModules =
      h.modulesInitiallyAbsent &&
      h.change === 'install' &&
      ['missing', 'deep'].includes(h.edge)
    const missing = h.edge.startsWith('missing') || absentModules
    const name = h.edge.includes('scoped')
      ? '@scope/native-leaf'
      : 'native-leaf'
    let rootManifest = { dependencies: { [name]: '*' } }
    if (h.edge === 'dev') rootManifest = { devDependencies: { [name]: '*' } }
    if (h.edge === 'peer') rootManifest = { peerDependencies: { [name]: '*' } }
    if (h.edge === 'optional')
      rootManifest = { optionalDependencies: { [name]: '*' } }
    if (h.edge.includes('scoped')) target = join(pkg, 'node_modules', name)
    if (h.edge.includes('hoisted')) target = join(root, 'node_modules', name)
    if (h.edge === 'linked') target = join(root, 'actual-leaf')
    if (
      ['deep', 'transitive peer', 'transitive dev', 'cycle'].includes(h.edge)
    ) {
      rootManifest = { dependencies: { bridge: '*' } }
      const field = {
        deep: 'dependencies',
        'transitive peer': 'peerDependencies',
        'transitive dev': 'devDependencies',
        cycle: 'dependencies',
      }[h.edge]
      manifest(join(pkg, 'node_modules/bridge'), {
        [field]: { 'native-leaf': '*' },
      })
      if (absentModules)
        target = join(pkg, 'node_modules/bridge/node_modules/native-leaf')
    }
    manifest(pkg, h.change === 'declare' ? {} : rootManifest)
    if (!(absentModules && h.edge === 'missing'))
      mkdirSync(join(pkg, 'node_modules'), { recursive: true })
    if (!absentModules) mkdirSync(dirname(target), { recursive: true })
    writeFileSync(join(pkg, 'source.mjs'), 'export const value = 1\n')
    const leafManifest =
      h.edge === 'cycle' ? { dependencies: { bridge: '*' } } : {}
    if (!missing) {
      manifest(target, leafManifest)
      mkdirSync(join(target, 'build/Release'), { recursive: true })
      mkdirSync(join(target, 'prebuilds/test-platform'), { recursive: true })
    }
    if (h.edge === 'linked')
      symlinkSync(target, join(pkg, 'node_modules/native-leaf'), 'junction')
    const marker = {
      none: undefined,
      gyp: 'binding.gyp',
      'root binary': 'addon.node',
      'build binary': 'build/Release/addon.node',
      'prebuilt binary': 'prebuilds/test-platform/addon.node',
    }[h.marker]
    const put = () => {
      if (!existsSync(join(target, 'package.json')))
        manifest(target, leafManifest)
      if (marker) {
        mkdirSync(dirname(join(target, marker)), { recursive: true })
        writeFileSync(join(target, marker), '')
      }
    }
    if (!missing && h.change !== 'install') put()
    // Normalize before the first parse, then restore exactly representable
    // mtimes. This avoids rounding noise masquerading as invalidation evidence.
    const retainedTimes = [
      join(pkg, 'package.json'),
      join(pkg, 'node_modules'),
      dirname(target),
      target,
      join(target, 'package.json'),
      join(target, 'build/Release'),
      join(target, 'prebuilds'),
      join(target, 'prebuilds/test-platform'),
    ].filter(existsSync)
    if (h.preserveMtime)
      for (const path of retainedTimes) utimesSync(path, 123456780, 123456780)
    const run = () =>
      parseArgs(
        [
          '--package',
          pkg,
          '--source',
          'source.mjs',
          '--out',
          join(root, 'out'),
        ],
        root,
      ).pool
    manifestReads.root = root + sep
    manifestReads.coarseMetadata = h.coarseMetadata
    manifestReads.count = 0
    const first = run()
    const coldReads = manifestReads.count
    manifestReads.count = 0
    const second = run()
    const warmReads = manifestReads.count
    const pools = [first, second]
    if (cacheEvidence)
      observe('cache', { coldReads, warmReads, samePool: first === second })
    if (h.change === 'install') put()
    if (h.change === 'declare') {
      manifest(pkg, rootManifest)
      utimesSync(join(pkg, 'package.json'), 123456789, 123456789)
    }
    if (h.change === 'remove' && marker)
      rmSync(join(target, marker), { force: true })
    // Change only the directory that the filesystem operation affected. Moving
    // every stamp would hide a missing invalidation edge behind another stamp.
    if (['install', 'remove'].includes(h.change) && marker) {
      const affected =
        missing && h.change === 'install'
          ? dirname(target)
          : dirname(join(target, marker))
      if (existsSync(affected)) utimesSync(affected, 123456789, 123456789)
    }
    // A package-manager replacement may change every watched metadata entry.
    // It must invalidate the cache as well as a single-file installation.
    if (h.change === 'install' && h.allMetadata) {
      mkdirSync(join(target, 'node_modules'), { recursive: true })
      for (const path of [
        join(pkg, 'package.json'),
        join(pkg, 'node_modules'),
        dirname(target),
        target,
        join(target, 'package.json'),
        join(target, 'node_modules'),
        join(target, 'build/Release'),
        join(target, 'prebuilds'),
        join(target, 'prebuilds/test-platform'),
      ])
        if (existsSync(path)) utimesSync(path, 123456789, 123456789)
    }
    if (h.preserveMtime)
      for (const path of retainedTimes)
        if (existsSync(path)) utimesSync(path, 123456780, 123456780)
    pools.push(run())
    observe('pool', pools)
  } catch (error) {
    observe('pool', { error: String(error) })
  } finally {
    manifestReads.root = undefined
    manifestReads.coarseMetadata = false
    rmSync(root, { recursive: true, force: true })
  }
}
const constructed = [
  {
    name: 'installation within one metadata tick',
    enters: ['installation within one metadata tick'],
    build: (h) => ({
      ...h,
      edge: 'direct',
      marker: 'gyp',
      change: 'install',
      preserveMtime: true,
      coarseMetadata: true,
    }),
  },
  ...edges.map((edge) => ({
    name: 'edge ' + edge,
    enters: ['edge ' + edge],
    build: (h) => ({ ...h, edge, marker: 'gyp', change: 'none' }),
  })),
  ...markers.map((marker) => ({
    name: 'marker ' + marker,
    enters: ['marker ' + marker],
    build: (h) => ({ ...h, edge: 'direct', marker, change: 'none' }),
  })),
  {
    name: 'install previously absent package',
    enters: ['install missing package'],
    build: (h) => ({
      ...h,
      edge: 'missing',
      marker: 'gyp',
      change: 'install',
      allMetadata: false,
    }),
  },
  {
    name: 'remove native marker',
    enters: ['remove marker'],
    build: (h) => ({ ...h, edge: 'scoped', marker: 'gyp', change: 'remove' }),
  },
  ...markers
    .filter((m) => m !== 'none')
    .map((marker) => ({
      name: 'install ' + marker,
      enters: ['install marker ' + marker],
      build: (h) => ({ ...h, edge: 'direct', marker, change: 'install' }),
    })),
  ...['missing scoped', 'missing hoisted'].map((edge) => ({
    name: 'install ' + edge,
    enters: ['install ' + edge],
    build: (h) => ({
      ...h,
      edge,
      marker: 'gyp',
      change: 'install',
      allMetadata: false,
    }),
  })),
  {
    name: 'add a manifest edge',
    enters: ['manifest edge added'],
    build: (h) => ({
      ...h,
      edge: 'direct',
      marker: 'gyp',
      change: 'declare',
      allMetadata: false,
    }),
  },
  {
    name: 'replace all metadata',
    enters: ['all metadata replaced'],
    build: (h) => ({
      ...h,
      edge: 'direct',
      marker: 'gyp',
      change: 'install',
      allMetadata: true,
    }),
  },
  {
    name: 'install while retaining mtimes',
    enters: ['installation with unchanged mtimes'],
    build: (h) => ({
      ...h,
      edge: 'direct',
      marker: 'gyp',
      change: 'install',
      preserveMtime: true,
      allMetadata: false,
      modulesInitiallyAbsent: false,
    }),
  },
  ...['missing', 'deep'].map((edge) => ({
    name: 'create node_modules ' + edge,
    enters: ['initially absent node_modules ' + edge],
    build: (h) => ({
      ...h,
      edge,
      marker: 'gyp',
      change: 'install',
      modulesInitiallyAbsent: true,
      allMetadata: false,
    }),
  })),
]
oracleProperty({
  id: 'oracle-gaps.native-pool',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every package dependency fixture, automatic pool selection uses forks exactly when an allowed dependency edge reaches a native addon marker, and reflects installation/removal on the next parse.',
    authority:
      'Existing Native-addon pool law in oracle-gaps.report and dependency/cache documentation in args.mjs.',
    limits:
      'The bounded edge/marker grammar above. Cache reuse has its own property; marker files are not loaded as binaries.',
  },
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: constructed.flatMap((c) => c.enters),
    constructed,
  },
  timeout: 2000,
  model,
  driver,
  reached: (h) => [
    'edge ' + h.edge,
    'marker ' + h.marker,
    ...(h.change === 'declare' ? ['manifest edge added'] : []),
    ...(h.change === 'install' && h.allMetadata
      ? ['all metadata replaced']
      : []),
    ...(['missing scoped', 'missing hoisted'].includes(h.edge) &&
    h.change === 'install'
      ? ['install ' + h.edge]
      : []),
    ...(h.change === 'install' && h.edge !== 'missing' && h.marker !== 'none'
      ? ['install marker ' + h.marker]
      : []),
    ...(h.edge === 'missing' && h.change === 'install'
      ? ['install missing package']
      : []),
    ...(h.change === 'remove' && h.marker !== 'none' ? ['remove marker'] : []),
    ...(h.change === 'install' && h.preserveMtime && h.marker !== 'none'
      ? ['installation with unchanged mtimes']
      : []),
    ...(h.change === 'install' && h.preserveMtime && h.coarseMetadata
      ? ['installation within one metadata tick']
      : []),
    ...(h.modulesInitiallyAbsent &&
    h.change === 'install' &&
    ['missing', 'deep'].includes(h.edge)
      ? ['initially absent node_modules ' + h.edge]
      : []),
  ],
  check: (_h, trace, expected) =>
    differs('pool', 'native dependency pool', trace, [
      { checkpoint: 'pool', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'native addon put in worker threads',
      history: { constructed: 'marker gyp' },
      law: 'native dependency pool',
      corrupt: () => [
        { checkpoint: 'pool', value: ['threads', 'threads', 'threads'] },
      ],
    },
  ],
})

// Cache reuse has a fixed input rule: unchanged metadata means zero manifest
// rereads. The model does not predict the number of cold reads or mirror the
// cache's dependency traversal. The existing pool property judges invalidation.
oracleProperty({
  id: 'oracle-gaps.native-pool-cache',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every repeated parse with unchanged dependency metadata, automatic worker-pool selection reuses its decision without rereading package manifests.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: protect cache reuse with this focused law.',
    limits:
      'The bounded filesystem edge/marker fixtures above; readFileSync calls on fixture package.json files are counted. Metadata stat calls and the number of cold reads are unconstrained. No wall-clock or instrumentation-site bound is promised.',
  },
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: [
      ...edges.map((edge) => 'edge ' + edge),
      ...markers.map((marker) => 'marker ' + marker),
    ],
    constructed: constructed.filter(
      (c) => c.name.startsWith('edge ') || c.name.startsWith('marker '),
    ),
  },
  timeout: 2000,
  model: () => ({ warmReads: 0, samePool: true }),
  driver: (h, observe) => driver(h, observe, true),
  reached: (h) => ['edge ' + h.edge, 'marker ' + h.marker],
  check: (_h, trace, expected) => {
    const cache = trace.find((row) => row.checkpoint === 'cache')?.value
    return (
      differs(
        'cache',
        'reuse native pool decision',
        {
          warmReads: cache?.warmReads,
          samePool: cache?.samePool,
        },
        expected,
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: 'warm parse rereads a manifest',
      history: { constructed: 'edge direct' },
      law: 'reuse native pool decision',
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'cache'
            ? { ...row, value: { ...row.value, warmReads: 1 } }
            : row,
        ),
    },
  ],
})
