/**
 * This oracle owns parseArgs' effective settings and argument refusals. An
 * explicit option reaches the runner unchanged in meaning; omitted settings
 * use the documented defaults. Invalid arguments produce a Refusal carrying
 * a recovery action; malformed commands do not recover a report directory.
 *
 * --contexts 3 --pool forks // → contexts 3, pool forks
 * --seed 0 --ordinary // → seed '0', ordinary true
 * --contexts 0 // → refusal, not a runner invocation
 * --help // → help without a package
 *
 * Source collection and --only membership have their own oracles. This file
 * strengthens the other existing argument laws from the static CLI oracle,
 * args.mjs' option documentation, and the maintainer's report-shaped-ending
 * decision of 2026-11-10. Settings are compared at the parser return; refusals
 * are compared where they leave the parser. Each is a pure input rule.
 *
 * The grammar varies presence and values independently. Constructions force
 * omitted/explicit settings, both value spellings and refusal categories.
 * The driver creates a package with valid config/authored inputs, records all
 * effective settings or structured errors, and releases the fixture. The
 * model uses the declared option table, not parser output. Calibrations omit
 * an effective setting or accept invalid input. Campaigns have two seconds.
 *
 * Limits: bounded integer values, three valid environment prefixes and one
 * invalid argument at a time. Native-addon discovery has its own oracle.
 * Default output spelling is not prescribed; namespace/uniqueness have a
 * separate existing law. Repeated non-source options are not changed.
 * --no-store with --daemon is refused (D2, 2026-12-04), so it is not a valid
 * invocation for the settings law; the refusal law judges it.
 */
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import fc from 'fast-check'
import { vi } from 'vitest'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { isOutside, parseArgs } from './args.mjs'
import { Refusal } from './ending.mjs'

// The host's available-core count is controlled, including below the cap.
// The real-host probe is retained separately; no scheduler or timers are mocked.
const host = vi.hoisted(() => ({ cores: 2, commit: '1'.repeat(40) }))
vi.mock('node:os', async (load) => ({
  ...(await load()),
  availableParallelism: () => host.cores,
}))

const numeric = [
  ['contexts', 'contexts', 2],
  ['sample', 'sample', undefined],
  ['test-timeout', 'testTimeout', 65000],
  ['hang-limit', 'hangLimit', 60000],
  ['first-limit', 'retiredFirstLimit', false],
  ['mutant-limit', 'retiredMutantLimit', false],
]

// Git supplies the resolved commit. Control that collaborator in this option
// law so generated settings do not launch a process for every history. The
// static CLI oracle and the integration receipt exercise real Git resolution.
vi.mock('node:child_process', async (load) => ({
  ...(await load()),
  spawnSync: () => ({ status: 0, stdout: `${host.commit}\n` }),
}))

const optional = (arbitrary) => fc.option(arbitrary, { nil: undefined })
// --audit-reuse spellings and the fraction each one names (args.mjs usage).
const fractions = {
  0.5: 0.5,
  '.25': 0.25,
  '0.10': 0.1,
  0.001: 0.001,
  1: 1,
  '1.0': 1,
}
const settings = fc
  .record({
    commit: fc.constant(host.commit),
    cores: fc.integer({ min: 1, max: 20 }),
    values: fc.tuple(
      ...numeric.map(() => optional(fc.integer({ min: 1, max: 40 }))),
    ),
    prefix: optional(fc.constantFrom('ORACLE', 'APP_2', '_ZERO')),
    seedValue: optional(fc.integer({ min: -20, max: 20 })),
    pool: optional(fc.constantFrom('threads', 'forks')),
    audit: optional(fc.constantFrom(...Object.keys(fractions))),
    diff: fc.boolean(),
    config: fc.boolean(),
    mutants: fc.boolean(),
    out: fc.boolean(),
    inline: fc.boolean(),
    defaultCwd: fc.boolean(),
    daemon: fc.boolean(),
    noStore: fc.boolean(),
    tsconfig: fc.boolean(),
    ordinary: fc.boolean(),
  })
  // --no-store with --daemon is refused, not a valid invocation (D2, 2026-12-04).
  .filter((h) => !(h.daemon && h.noStore))
const allDefaults = (h) => ({
  ...h,
  values: numeric.map(() => undefined),
  prefix: undefined,
  seedValue: undefined,
  pool: undefined,
  audit: undefined,
  diff: false,
  config: false,
  mutants: false,
  out: false,
  daemon: false,
  noStore: false,
  tsconfig: false,
  ordinary: false,
})
const allExplicit = (h) => ({
  ...h,
  values: numeric.map((_, i) => i + 3),
  prefix: 'APP_2',
  seedValue: 0,
  pool: 'forks',
  audit: '0.10',
  diff: true,
  config: true,
  mutants: true,
  out: true,
  daemon: true,
  noStore: false,
  tsconfig: true,
  ordinary: true,
})
const faults = [
  'package absent',
  'package missing',
  'manifest absent',
  'source absent',
  'prefix',
  'seed',
  ...numeric.map(([name]) => name),
  'pool',
  'config absent',
  'config directory',
  'mutants absent',
  'mutants file',
  'tsconfig absent',
  'tsconfig directory',
  'audit-reuse',
  'authored JSON',
  'authored fields',
  'authored duplicate',
  'authored null',
  'unknown option',
  'missing value',
  'no-store with daemon',
]
const invalids = fc.record({
  fault: fc.constantFrom(...faults),
  bad: fc.constantFrom('', ' ', '0', '-1', '1.5', 'nope'),
  inline: fc.boolean(),
  out: fc.boolean(),
  catalog: fc.constantFrom('single', 'array', 'before valid', 'after valid'),
})

function expectedSettings(h) {
  return {
    envPrefix: h.prefix ?? 'ORACLE',
    daemon: h.daemon,
    noStore: h.noStore,
    ordinary: h.ordinary,
    ...Object.fromEntries(
      numeric.map(([, field, fallback], i) => [
        field,
        field === 'retiredFirstLimit' || field === 'retiredMutantLimit'
          ? h.values[i] !== undefined
          : (h.values[i] ??
            (field === 'contexts'
              ? Math.min(16, Math.max(2, h.cores - 2))
              : fallback)),
      ]),
    ),
    seed: h.seedValue === undefined ? undefined : String(h.seedValue),
    diffBase: h.diff ? { rev: 'HEAD', commit: h.commit } : undefined,
    pool: h.pool ?? 'threads',
    auditReuse: h.audit === undefined ? undefined : fractions[h.audit],
    hasConfig: h.config,
    hasMutants: h.mutants,
    hasTsconfig: h.tsconfig,
  }
}
const option = (inline, name, value) =>
  inline || String(value).startsWith('-')
    ? [`--${name}=${value}`]
    : [`--${name}`, String(value)]
function fixture() {
  const root = realpathSync.native(
    mkdtempSync(join(tmpdir(), 'effective-options-')),
  )
  const pkg = join(root, 'pkg')
  mkdirSync(join(pkg, 'authored'), { recursive: true })
  writeFileSync(join(pkg, 'package.json'), '{}')
  writeFileSync(join(pkg, 'source.mjs'), 'export const value = 1\n')
  writeFileSync(join(pkg, 'vitest.config.mjs'), 'export default {}\n')
  writeFileSync(join(pkg, 'tsconfig.json'), '{}\n')
  return { root, pkg }
}
function settingsDriver(h, observe) {
  const { root, pkg } = fixture()
  const add = (name, value) => option(h.inline, name, value)
  try {
    host.cores = h.cores
    const argv = [
      '--package',
      h.defaultCwd ? relative(process.cwd(), pkg) : pkg,
      '--source',
      'source.mjs',
      ...numeric.flatMap(([name], i) =>
        h.values[i] === undefined ? [] : add(name, h.values[i]),
      ),
      ...(h.prefix === undefined ? [] : add('env-prefix', h.prefix)),
      ...(h.seedValue === undefined ? [] : add('seed', h.seedValue)),
      ...(h.pool === undefined ? [] : add('pool', h.pool)),
      ...(h.audit === undefined ? [] : add('audit-reuse', h.audit)),
      ...(h.diff ? add('diff-base', 'HEAD') : []),
      ...(h.config ? add('config', './vitest.config.mjs') : []),
      ...(h.mutants ? add('mutants', join(pkg, 'authored')) : []),
      ...(h.out ? add('out', join(root, 'chosen')) : []),
      ...(h.daemon ? ['--daemon'] : []),
      ...(h.noStore ? ['--no-store'] : []),
      ...(h.tsconfig ? add('tsconfig', './tsconfig.json') : []),
      ...(h.ordinary ? ['--ordinary'] : []),
    ]
    const result = h.defaultCwd ? parseArgs(argv) : parseArgs(argv, root)
    const {
      config,
      mutants,
      out,
      pkg: actualPkg,
      sources,
      only,
      gapsOf,
      tsconfig,
      ...rest
    } = result
    observe('settings', {
      ...rest,
      hasConfig: config === 'vitest.config.mjs',
      hasMutants: mutants === join(pkg, 'authored'),
      hasTsconfig: tsconfig === 'tsconfig.json',
    })
    observe('paths', {
      pkg: typeof actualPkg === 'string' && relative(actualPkg, pkg) === '',
      sources,
      explicitOut: h.out
        ? out === join(root, 'chosen')
        : typeof out === 'string',
      onlyAbsent: only === undefined,
      gapsOfAbsent: gapsOf === undefined,
    })
  } catch (error) {
    observe('settings', { error: String(error) })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
function refusalDriver(h, observe) {
  const { root, pkg } = fixture()
  let args = ['--package', pkg, '--source', 'source.mjs', '--pool', 'threads']
  const add = (name, value) => {
    args.push(...option(h.inline, name, value))
  }
  try {
    switch (h.fault) {
      case 'package absent':
        args = args.slice(2)
        break
      case 'package missing':
        args[1] = join(root, 'missing')
        break
      case 'manifest absent':
        rmSync(join(pkg, 'package.json'))
        break
      case 'source absent':
        args.splice(2, 2)
        break
      case 'prefix':
        add('env-prefix', '1' + h.bad)
        break
      case 'seed':
        add('seed', h.bad === '0' || h.bad === '-1' ? '1.5' : h.bad)
        break
      case 'pool':
        add('pool', 'not-a-pool')
        break
      case 'config absent':
        add('config', 'missing.mjs')
        break
      case 'config directory':
        add('config', 'authored')
        break
      case 'mutants absent':
        add('mutants', join(root, 'missing'))
        break
      case 'mutants file':
        add('mutants', join(pkg, 'source.mjs'))
        break
      case 'tsconfig absent':
        add('tsconfig', 'missing.json')
        break
      case 'tsconfig directory':
        add('tsconfig', 'authored')
        break
      case 'audit-reuse':
        // A zero written as a fraction, and a fraction just above 1.
        add('audit-reuse', { 0: '0.0', 1.5: '1.01' }[h.bad] ?? h.bad)
        break
      case 'authored JSON':
        writeFileSync(join(pkg, 'authored/bad.json'), '{')
        add('mutants', join(pkg, 'authored'))
        break
      case 'authored fields':
        writeFileSync(join(pkg, 'authored/bad.json'), '{}')
        add('mutants', join(pkg, 'authored'))
        break
      case 'authored duplicate': {
        const mutant = {
          id: 'same',
          source: 'source.mjs',
          find: 'value',
          replace: 'other',
          author: 'fixture',
          intent: 'duplicate IDs',
        }
        writeFileSync(
          join(pkg, 'authored/bad.json'),
          JSON.stringify([mutant, mutant]),
        )
        add('mutants', join(pkg, 'authored'))
        break
      }
      case 'authored null': {
        const valid = {
          id: 'valid',
          source: 'source.mjs',
          find: 'value',
          replace: 'other',
          author: 'fixture',
          intent: 'valid entry beside an invalid entry',
        }
        const catalogs = {
          single: null,
          array: [null],
          'before valid': [null, valid],
          'after valid': [valid, null],
        }
        writeFileSync(
          join(pkg, 'authored/bad.json'),
          JSON.stringify(catalogs[h.catalog]),
        )
        add('mutants', join(pkg, 'authored'))
        break
      }
      case 'unknown option':
        add('typo', 'x')
        break
      case 'missing value':
        args.push('--seed')
        break
      case 'no-store with daemon':
        args.push('--daemon', '--no-store')
        break
      default:
        add(h.fault, h.bad)
        break
    }
    if (h.out) add('out', join(root, 'chosen'))
    try {
      parseArgs(args, root)
      observe('refusal', { kind: 'accepted' })
    } catch (error) {
      observe('refusal', {
        kind: error instanceof Refusal ? 'refused' : 'error',
        hasFix: typeof error.fix === 'string' && error.fix.length > 0,
        hasCause: typeof error.message === 'string' && error.message.length > 0,
        out: error.out === undefined,
      })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
const historyOptions = {
  arbitrary: settings,
  runs: 100,
  bases: 1,
  fixedSeeds: [20261201],
  states: [
    'defaults',
    'explicit settings',
    'inline settings',
    'implicit cwd',
    'no store',
  ],
  constructed: [
    { name: 'defaults', enters: ['defaults'], build: allDefaults },
    {
      name: 'explicit settings',
      enters: ['explicit settings'],
      build: allExplicit,
    },
    {
      name: 'inline settings',
      enters: ['inline settings'],
      build: (h) => ({ ...allExplicit(h), inline: true }),
    },
    {
      name: 'implicit cwd',
      enters: ['implicit cwd'],
      build: (h) => ({ ...allExplicit(h), defaultCwd: true }),
    },
    {
      name: 'no store',
      enters: ['no store'],
      build: (h) => ({ ...allExplicit(h), daemon: false, noStore: true }),
    },
  ],
}
oracleProperty({
  id: 'oracle-gaps.effective-options',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every valid invocation, each supplied setting reaches the returned options unchanged in meaning and each omitted setting uses its documented default.',
    authority:
      'Existing CLI argument contract in args.mjs usage and option documentation, and oracle-gaps.report-static; strengthening requested by Kyle Mathews, 2026-12-01.',
    limits:
      'The bounded setting grammar above; source collection and selector membership have separate laws; native discovery is supplied an empty dependency tree here. Git supplies a controlled successful resolution here; the static CLI oracle and the integration receipt cover real Git resolution.',
  },
  histories: historyOptions,
  timeout: 2000,
  reached: (h) => [
    ...(h.values.every((v) => v === undefined) &&
    h.prefix === undefined &&
    h.seedValue === undefined &&
    h.pool === undefined &&
    h.audit === undefined &&
    !h.diff &&
    !h.config &&
    !h.mutants &&
    !h.out &&
    !h.daemon &&
    !h.noStore &&
    !h.tsconfig &&
    !h.ordinary
      ? ['defaults']
      : []),
    ...(h.values.every((v) => v !== undefined) &&
    h.prefix !== undefined &&
    h.seedValue !== undefined &&
    h.pool !== undefined &&
    h.audit !== undefined &&
    h.diff &&
    h.config &&
    h.mutants &&
    h.out &&
    h.daemon &&
    h.tsconfig &&
    h.ordinary
      ? ['explicit settings']
      : []),
    ...(h.inline ? ['inline settings'] : []),
    ...(h.defaultCwd ? ['implicit cwd'] : []),
    ...(h.noStore ? ['no store'] : []),
  ],
  model: expectedSettings,
  driver: settingsDriver,
  check: (_h, trace, expected) =>
    differs('settings', 'effective settings', trace, [
      { checkpoint: 'settings', value: expected },
      {
        checkpoint: 'paths',
        value: {
          pkg: true,
          sources: ['source.mjs'],
          explicitOut: true,
          onlyAbsent: true,
          gapsOfAbsent: true,
        },
      },
    ]) ?? pass,
  calibrations: [
    {
      name: 'explicit context count lost',
      history: { constructed: 'explicit settings' },
      law: 'effective settings',
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'settings'
            ? { ...row, value: { ...row.value, contexts: undefined } }
            : row,
        ),
    },
    {
      name: 'audit-reuse fraction lost',
      history: { constructed: 'explicit settings' },
      law: 'effective settings',
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'settings'
            ? { ...row, value: { ...row.value, auditReuse: undefined } }
            : row,
        ),
    },
    {
      name: 'no-store setting lost',
      history: { constructed: 'no store' },
      law: 'effective settings',
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === 'settings'
            ? { ...row, value: { ...row.value, noStore: false } }
            : row,
        ),
    },
  ],
})
oracleProperty({
  id: 'oracle-gaps.option-refusals',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every invocation with one malformed required argument, option value or authored input, or with --no-store together with --daemon, parsing refuses with a cause and recovery action, and leaves report output unresolved.',
    authority:
      'Existing argument validation contract; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: malformed commands need a clear error, without report-file recovery. D2 (2026-12-04): --no-store with --daemon is refused. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-09: this law owns that refusal.',
    limits:
      'One fault at a time; bounded invalid strings. Process exit and printed refusal blocks remain CLI wiring controls.',
  },
  histories: {
    arbitrary: invalids,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: [
      ...faults,
      ...['single', 'array', 'before valid', 'after valid'].map(
        (shape) => 'null catalog ' + shape,
      ),
    ],
    constructed: [
      ...faults.map((fault) => ({
        name: 'invalid ' + fault,
        enters: [fault],
        build: (h) => ({ ...h, fault, bad: 'nope', out: true }),
      })),
      ...['single', 'array', 'before valid', 'after valid'].map((catalog) => ({
        name: 'null catalog ' + catalog,
        enters: ['null catalog ' + catalog],
        build: (h) => ({ ...h, fault: 'authored null', catalog }),
      })),
      {
        name: 'blank seed',
        enters: ['seed'],
        build: (h) => ({ ...h, fault: 'seed', bad: '', inline: true }),
      },
      {
        name: 'whitespace seed',
        enters: ['seed'],
        build: (h) => ({ ...h, fault: 'seed', bad: ' ', inline: true }),
      },
    ],
  },
  timeout: 2000,
  model: () => ({ kind: 'refused', hasFix: true, hasCause: true, out: true }),
  reached: (h) => [
    h.fault,
    ...(h.fault === 'authored null' ? ['null catalog ' + h.catalog] : []),
  ],
  driver: refusalDriver,
  check: (_h, trace, expected) =>
    differs('refusal', 'invalid options refuse', trace, [
      { checkpoint: 'refusal', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'invalid count accepted',
      history: { constructed: 'invalid contexts' },
      law: 'invalid options refuse',
      corrupt: () => [{ checkpoint: 'refusal', value: { kind: 'accepted' } }],
    },
  ],
})

// Commands resolve before a check's source/configuration requirements. This is
// the existing documented command grammar, not an alternate check invocation.
oracleProperty({
  id: 'oracle-gaps.argument-commands',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every help request or stop-daemon request naming an existing package directory, parsing returns the corresponding command without requiring sources or a manifest for that command.',
    authority:
      'Existing args.mjs usage and Help law in oracle-gaps.report-static; documented --stop-daemon command.',
    limits:
      'Help and stop parsing only; printed help and daemon termination remain integration contracts.',
  },
  histories: ['help', 'stop'],
  timeout: 1000,
  model: (command) =>
    command === 'help' ? { help: true } : { stop: true, correctPackage: true },
  driver: (command, observe) => {
    const { root, pkg } = fixture()
    try {
      rmSync(join(pkg, 'package.json'))
      const parsed = parseArgs(
        command === 'help' ? ['--help'] : ['--stop-daemon', '--package', pkg],
        root,
      )
      observe(
        'command',
        command === 'help'
          ? parsed
          : {
              stop: parsed?.stop,
              correctPackage: realpathSync.native(parsed?.pkg) === pkg,
            },
      )
    } catch (error) {
      observe('command', { error: String(error) })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) =>
    differs('command', 'command resolution', trace, [
      { checkpoint: 'command', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'help command lost',
      history: { enumerated: 0 },
      law: 'command resolution',
      corrupt: () => [{ checkpoint: 'command', value: {} }],
    },
  ],
})

// Output names are opaque. Freeze Date so uniqueness cannot accidentally be
// supplied by the clock, and judge namespace relations rather than a spelling.
oracleProperty({
  id: 'oracle-gaps.output-namespace',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      'For every successfully resolved check whose --out is absent, outputs are distinct per run, share a state namespace only within one package, and lie in the OS temporary directory outside the package.',
    authority:
      'Existing output namespace law in oracle-gaps.report-static; maintainer namespacing decisions 2026-11-10 and 2026-11-11.',
    limits:
      'Two package directories, three runs at a controlled date; spelling and embedded timestamp text are unconstrained.',
  },
  histories: {
    arbitrary: fc.record({ day: fc.integer({ min: 1, max: 28 }) }),
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: ['accepted output'],
    constructed: [
      {
        name: 'accepted output',
        enters: ['accepted output'],
        build: (h) => h,
      },
    ],
  },
  timeout: 2000,
  model: () => ({
    contained: true,
    outsidePackages: true,
    samePackage: true,
    differentPackages: true,
    unique: true,
  }),
  reached: () => ['accepted output'],
  driver: (h, observe) => {
    const first = fixture(),
      other = fixture()
    try {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(Date.UTC(2000, 0, h.day)))
      const run = (pkg) => {
        try {
          return parseArgs(
            ['--package', pkg, '--source', 'source.mjs', '--pool', 'threads'],
            first.root,
          ).out
        } catch (error) {
          throw error
        }
      }
      const paths = [run(first.pkg), run(first.pkg), run(other.pkg)]
      const temp = realpathSync.native(tmpdir())
      const inside = (parent, path) => {
        const rel = relative(parent, path)
        return (
          rel !== '..' &&
          !rel.startsWith('../') &&
          !rel.startsWith('..\\') &&
          !isAbsolute(rel)
        )
      }
      observe('namespace', {
        contained: paths.every((p) => inside(temp, p)),
        outsidePackages: paths.every(
          (p, i) => !inside(i < 2 ? first.pkg : other.pkg, p),
        ),
        samePackage: dirname(dirname(paths[0])) === dirname(dirname(paths[1])),
        differentPackages:
          dirname(dirname(paths[0])) !== dirname(dirname(paths[2])),
        unique: new Set(paths).size === paths.length,
      })
    } catch (error) {
      observe('namespace', { error: String(error) })
    } finally {
      vi.useRealTimers()
      rmSync(first.root, { recursive: true, force: true })
      rmSync(other.root, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) =>
    differs('namespace', 'output identity', trace, [
      { checkpoint: 'namespace', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'clock-only output name collides',
      history: { constructed: 'accepted output' },
      law: 'output identity',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, unique: false },
        })),
    },
  ],
})

// Node owns token boundaries. The wrapper still owes the CLI's Refusal type,
// an actionable diagnostic and no artifact destination for malformed commands.
// Adding a value cannot repair an unknown option, positional argument or a
// value attached to a Boolean flag. Check that the advice fits that distinction.
const syntaxKinds = [
  'missing value',
  'ambiguous value',
  'unknown option',
  'positional',
  'boolean value',
  'inline filename',
]
oracleProperty({
  id: 'oracle-gaps.standard-argument-syntax',
  owns: ['oracle-gaps/args.mjs#parseArgs'],
  law: {
    statement:
      "For every malformed option sequence, standard parsing refuses with a named cause and recovery action and no report destination, and an unknown option's cause is `unknown option <its name as typed>`; inline values preserve literal filenames beginning with dashes.",
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: use Node built-in parsing; malformed commands need a clear exit-2 error, and --out applies after successful parsing. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: an unknown option keeps the CLI\'s own wording, which oracle-gaps.report-typecheck owes through the CLI ("refused: unknown option --typecheck").',
    limits:
      'The six syntax categories below; Node is the trusted tokenizer. Existing source collection and semantic validation laws remain separate.',
  },
  histories: {
    arbitrary: fc.record({
      kind: fc.constantFrom(...syntaxKinds),
      outFirst: fc.boolean(),
      flag: fc.constantFrom('ordinary', 'daemon', 'help', 'stop-daemon'),
    }),
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: syntaxKinds,
    constructed: syntaxKinds.map((kind) => ({
      name: kind,
      enters: [kind],
      build: (h) => ({ ...h, kind }),
    })),
  },
  timeout: 2000,
  model: (h) =>
    h.kind === 'inline filename'
      ? { kind: 'accepted', sources: ['--out'] }
      : {
          kind: 'refused',
          namesCause: true,
          // The CLI's own words for an unknown option, not Node's.
          cause:
            h.kind === 'unknown option' ? 'unknown option --typo' : undefined,
          hasFix: true,
          noReport: true,
          applicableFix: true,
        },
  reached: (h) => [h.kind],
  driver: (h, observe) => {
    const { root, pkg } = fixture()
    try {
      writeFileSync(join(pkg, '--out'), 'export const value = 1\n')
      const tail = {
        'missing value': ['--seed'],
        'ambiguous value': ['--seed', '--ordinary'],
        'unknown option': ['--typo'],
        positional: ['extra-argument'],
        'boolean value': [`--${h.flag}=yes`],
        'inline filename': ['--source=--out'],
      }[h.kind]
      const out = ['--out', join(root, 'chosen')]
      const args = [
        '--package',
        pkg,
        ...(h.kind === 'inline filename' ? [] : ['--source', 'source.mjs']),
        '--pool',
        'threads',
        ...(h.outFirst ? out : []),
        ...tail,
        ...(h.outFirst ? [] : out),
      ]
      try {
        const result = parseArgs(args, root)
        observe('syntax', { kind: 'accepted', sources: result.sources })
      } catch (error) {
        const named = {
          'missing value': '--seed',
          'ambiguous value': '--seed',
          'unknown option': '--typo',
          positional: 'extra-argument',
          'boolean value': '--' + h.flag,
        }[h.kind]
        observe('syntax', {
          kind: error instanceof Refusal ? 'refused' : 'error',
          namesCause:
            typeof named === 'string' && error.message.includes(named),
          cause: h.kind === 'unknown option' ? error.message : undefined,
          hasFix: typeof error.fix === 'string' && error.fix.length > 0,
          noReport: error.out === undefined,
          fix: error.fix,
        })
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  check: (h, trace, expected) => {
    const requiresValue = ['missing value', 'ambiguous value'].includes(h.kind)
    const facts = trace.map((row) => {
      if (row.value.kind !== 'refused') return row
      const { fix, ...value } = row.value
      return {
        ...row,
        value: {
          ...value,
          applicableFix:
            requiresValue ||
            !/\b(?:give|supply|provide|add)\b[^.]*\bvalue\b/i.test(fix ?? ''),
        },
      }
    })
    return (
      differs('syntax', 'standard option syntax', facts, [
        { checkpoint: 'syntax', value: expected },
      ]) ?? pass
    )
  },
  calibrations: [
    {
      name: 'unknown option advised to add a value',
      history: { constructed: 'unknown option' },
      law: 'standard option syntax',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, fix: 'Give each value option a value.' },
        })),
    },
    {
      name: "unknown option in Node's words",
      history: { constructed: 'unknown option' },
      law: 'standard option syntax',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, cause: "Unknown option '--typo'" },
        })),
    },
    {
      name: 'boolean value silently accepted',
      history: { constructed: 'boolean value' },
      law: 'standard option syntax',
      corrupt: () => [
        {
          checkpoint: 'syntax',
          value: { kind: 'accepted', sources: ['source.mjs'] },
        },
      ],
    },
  ],
})

// Canonical relative paths and absolute paths cover the path predicate's own
// documented domain, including a POSIX backslash that is a filename character.
const names = [
  'x',
  '..gen',
  'a b',
  ...(process.platform === 'win32' ? [] : ['..\\x']),
]
const pathPlans = fc.record({
  parents: fc.integer({ min: 0, max: 3 }),
  absolute: fc.boolean(),
  names: fc.array(fc.constantFrom(...names), { maxLength: 3 }),
})
const pathConstructions = [
  {
    name: 'parent itself',
    enters: ['parent path'],
    build: (h) => ({ ...h, parents: 1, absolute: false, names: [] }),
  },
  {
    name: 'absolute path',
    enters: ['absolute path'],
    build: (h) => ({ ...h, absolute: true }),
  },
  {
    name: 'ordinary path',
    enters: ['ordinary path'],
    build: (h) => ({ ...h, parents: 0, absolute: false, names: ['x'] }),
  },
  {
    name: 'dot-prefixed filename',
    enters: ['dot-prefixed filename'],
    build: (h) => ({ ...h, parents: 0, absolute: false, names: ['..gen'] }),
  },
  ...(process.platform === 'win32'
    ? []
    : [
        {
          name: 'POSIX backslash filename',
          enters: ['backslash filename'],
          build: (h) => ({
            ...h,
            parents: 0,
            absolute: false,
            names: ['..\\x'],
          }),
        },
      ]),
]
oracleProperty({
  id: 'oracle-gaps.package-path-boundary',
  owns: ['oracle-gaps/args.mjs#isOutside'],
  law: {
    statement:
      'For every canonical relative path or absolute path, the package-path predicate rejects an absolute path or leading parent segment, while ordinary dot-prefixed names and POSIX backslashes remain names.',
    authority:
      'Existing args.mjs path predicate documentation and review F5 platform separator rule; existing source containment law.',
    limits:
      'Up to three parents and three names; canonical inputs only. The host platform supplies actual separator semantics.',
  },
  histories: {
    arbitrary: pathPlans,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: pathConstructions.flatMap((c) => c.enters),
    constructed: pathConstructions,
  },
  timeout: 1000,
  model: (h) => h.absolute || h.parents > 0,
  reached: (h) => [
    ...(h.absolute
      ? ['absolute path']
      : h.parents
        ? ['parent path']
        : ['ordinary path']),
    ...(h.names.includes('..gen') ? ['dot-prefixed filename'] : []),
    ...(h.names.includes('..\\x') ? ['backslash filename'] : []),
  ],
  driver: (h, observe) => {
    const local = join(
      ...Array.from({ length: h.parents }, () => '..'),
      ...h.names,
    )
    try {
      observe('outside', isOutside(h.absolute ? resolve(local) : local))
    } catch (error) {
      observe('outside', { error: String(error) })
    }
  },
  check: (_h, trace, expected) =>
    differs('outside', 'package path boundary', trace, [
      { checkpoint: 'outside', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'absolute path treated as package-relative',
      history: { constructed: 'absolute path' },
      law: 'package path boundary',
      corrupt: () => [{ checkpoint: 'outside', value: false }],
    },
  ],
})
