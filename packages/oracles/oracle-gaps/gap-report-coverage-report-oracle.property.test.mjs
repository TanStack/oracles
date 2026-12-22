/**
 * The history coverage report joins export paths to executed bodies by
 * file and offset. Only direct evidence from a passing baseline contributes
 * to a body's phase counts.
 *
 * ```js
 * coverageReport(twoGetters) // → A.get ran, B.get is still unseen
 * coverageReport(twoAliases) // → both reference one body, counted once
 * coverageReport(onlyObservers) // → no action witnesses
 * coverageForPass(2, fields) // → no history recorder
 * coverageProvisional(singlePass) // → provisional evidence
 * ```
 *
 * For every combination of export aliases, observation and action traffic,
 * and excluded baseline rows, each implementation receives exactly its own
 * direct hits, as promised in docs/reference/gap-check-and-replay.md.
 * Only the first ordinary pass supplies history evidence. A single-pass,
 * failing or nondeterministic baseline is provisional, as that reference
 * states. These decisions have their own finite models below.
 * File-level failures exclude completed rows from that owner too.
 * The envelope preserves version, scoped/provisional status, sources, build
 * identity and site coordinates for the same run.
 * The model describes two receivers and independent call counts before
 * rendering the routes and capture records. It knows which label aliases
 * the first, which receiver shares its name and which has only a declaration.
 * Alias and test counts vary independently. The report retains each test's
 * complete original evidence, including witness coordinates. The comparison
 * projects away only file presentation and diagnostic wording.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  coverageDocument,
  coverageFields,
  coverageReport,
  coverageForPass,
  coverageProvisional,
} from './coverage-report.mjs'

const arbitrary = fc.record({
  start: fc.integer({ min: 0, max: 50 }),
  aliases: fc.integer({ min: 0, max: 3 }),
  copies: fc.integer({ min: 1, max: 3 }),
  n: fc.integer({ min: 1, max: 20 }),
  loaded: fc.boolean(),
  excluded: fc.boolean(),
  phase: fc.constantFrom('action', 'driver', 'observation'),
})

// Counts of independent reasons are enough; their order has no meaning.
// In particular one failure, rather than two, already prevents final evidence.
oracleProperty({
  id: 'oracle-gaps.coverage-provisional',
  owns: ['oracle-gaps/coverage-report.mjs#coverageProvisional'],
  law: {
    statement:
      'For every baseline, single-pass evidence and evidence with a failed or nondeterministic test is provisional.',
    authority: 'docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Single-pass mode and zero to two failed files or nondeterministic tests.',
  },
  histories: {
    enumerated: [false, true].flatMap((noMutants) =>
      [0, 1, 2].flatMap((failed) =>
        [0, 1, 2].map((nondeterministic) => ({
          noMutants,
          failed,
          nondeterministic,
        })),
      ),
    ),
  },
  model: (p) => Number(p.noMutants) + p.failed + p.nondeterministic !== 0,
  driver: (p, observe) => observe('status', coverageProvisional(p)),
  check: (_, trace, expected) =>
    differs('status', 'provisional evidence', trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: 'final single pass',
      history: { enumerated: 9 },
      law: 'provisional evidence',
      corrupt: () => [{ checkpoint: 'status', value: false }],
    },
  ],
})

// The schedule supplies the capture table only at its first clean pass.
// Retain the original input table, rather than reconstructing a new one.
const passes = [1, 2].flatMap((pass) =>
  [false, true].map((present) => ({ pass, present })),
)
oracleProperty({
  id: 'oracle-gaps.coverage-pass',
  owns: ['oracle-gaps/coverage-report.mjs#coverageForPass'],
  law: {
    statement:
      'For every ordinary pass, only the first receives history fields when coverage was requested.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage: the first unmutated pass supplies the evidence.',
    limits:
      'The first and second ordinary passes, with and without a requested field table.',
  },
  histories: { enumerated: passes },
  model: ({ pass, present }) =>
    [
      [null, ['fields']],
      [null, null],
    ][pass - 1][Number(present)],
  driver: ({ pass, present }, observe) =>
    observe(
      'fields',
      coverageForPass(pass, present ? ['fields'] : undefined) ?? null,
    ),
  check: (_, trace, expected) =>
    differs('fields', 'first-pass evidence', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'record second pass',
      history: { enumerated: 3 },
      law: 'first-pass evidence',
      corrupt: () => [{ checkpoint: 'fields', value: ['fields'] }],
    },
  ],
})
// The envelope describes the run, independently of the body reduction above.
// Exhaust every scope flag combination and each reason evidence is provisional.
const envelopes = Array.from({ length: 32 }, (_, flags) =>
  [0, 1, 2, 3].map((reason) => ({ flags, reason })),
).flat()
oracleProperty({
  id: 'oracle-gaps.coverage-document',
  owns: ['oracle-gaps/coverage-report.mjs#coverageDocument'],
  law: {
    statement:
      'For every history coverage report, the version, run scope, provisional status, source/build identity and mutation-site coordinates describe the same run as its retained evidence.',
    authority: 'docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'All scope flag combinations and each provisional reason; body and test reduction are judged by coverage-report.',
  },
  histories: { enumerated: envelopes },
  model: ({ flags, reason }) => ({
    version: 1,
    provisional: !!(flags & 1) || reason !== 0,
    partial: flags >= 2,
    sources: [`source-${flags}.ts`],
    build: { token: flags },
    sites: [
      {
        number: flags,
        source: 'source.ts',
        line: reason + 1,
        operator: 'delete',
      },
    ],
    entries: [],
    diagnostics: [],
    bodies: [],
    tests: [],
  }),
  driver: ({ flags, reason }, observe) => {
    try {
      const options = {
        noMutants: !!(flags & 1),
        ...(flags & 4 ? { sources: [] } : {}),
        ...(flags & 8 ? { only: [] } : {}),
        ...(flags & 16 ? { sample: 0 } : {}),
      }
      observe(
        'document',
        coverageDocument(
          {
            inventory: { entries: [], diagnostics: [] },
            sites: [],
            fields: {},
            rows: new Map(),
            leftOut: new Set(),
          },
          {
            options,
            judgedOnly: flags & 2 ? [] : undefined,
            failed: reason === 1 ? 1 : 0,
            ...(reason === 3
              ? { failing: new Map([['owner.mjs', ['owner.mjs']]]) }
              : {}),
            nondeterministic: reason === 2 ? 1 : 0,
            sources: [`source-${flags}.ts`],
            build: { token: flags },
            mutants: [
              {
                number: flags,
                source: 'source.ts',
                line: reason + 1,
                operator: 'delete',
                privateField: 'omit',
              },
            ],
          },
        ),
      )
    } catch (error) {
      observe('document', { error: error.name, message: error.message })
    }
  },
  check: (_, trace, expected) =>
    differs('document', 'run identity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose version',
      law: 'run identity',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        { ...row, value: { ...row.value, version: undefined } },
      ],
    },
    {
      name: 'shift site',
      law: 'run identity',
      history: { enumerated: 1 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, sites: [] } }],
    },
  ],
})

const id = (file, start) => file + ':' + start
const field = {
  index: 0,
  path: ['enabled'],
  values: ['true', 'false', 'absent'],
}
const direct = { index: 1, path: [], values: ['1'] }
const sibling = { index: 0, path: ['mode'], values: ['"cold"'] }
const same = { index: 1, path: ['enabled'], values: ['false'] }
const model = (plan) => {
  const { start, n, excluded, phase, loaded, aliases, copies } = plan
  const a = id('one.ts', start)
  const b = id('two.ts', start)
  return {
    links: [a, ...Array.from({ length: aliases }, () => a), b, null, null],
    fields: {
      [a]: [field, sibling, direct, same],
      [b]: [field, sibling, direct, same],
    },
    bodies: [
      [
        a,
        true,
        excluded ? {} : { [phase]: n * copies },
        !excluded && phase === 'action' ? ['false', 'absent'] : field.values,
        !excluded && phase === 'action' ? [] : same.values,
        excluded ? field.values : ['false', 'absent'],
      ],
      [b, loaded, {}, field.values, same.values, field.values],
    ],
    tests: Array.from({ length: copies }, (_, i) => ({
      key: `p${i}`,
      ...inputEvidence(plan),
      excluded,
    })),
  }
}

function driver(plan, observe) {
  try {
    observe('coverage', run(plan))
  } catch (error) {
    observe('coverage', { error: error.name })
  }
}
function run(plan) {
  const { start, excluded, phase, loaded, aliases, copies } = plan
  const parameters = [
    {
      cases: [
        { path: ['enabled'], values: ['true', 'false'], optional: true },
        { ...sibling, optional: false },
        { path: ['ignored'], values: [] },
      ],
    },
    { cases: [{ ...direct, optional: true }, same] },
    { cases: [direct] },
  ]
  const op = {
    name: 'A.get',
    file: 'one.ts',
    start,
    parameters,
    implementation: true,
  }
  const operations = [
    op,
    ...Array.from({ length: aliases }, (_, i) => ({
      ...op,
      name: `Alias${i}.get`,
    })),
    { ...op, file: 'two.ts' },
    {
      ...op,
      implementation: false,
      parameters: [{ cases: [{ path: ['typeOnly'], values: ['true'] }] }],
    },
    { ...op, file: 'absent.ts' },
  ]
  const inventory = { entries: [{ operations }], diagnostics: [] }
  const sites = ['one.ts', 'two.ts'].map((file) => ({
    file,
    start,
    parameters: ['o', 'second', null],
  }))
  const fields = coverageFields(inventory, sites)
  const coverage = inputEvidence(plan)
  const rows = new Map([
    ...Array.from({ length: copies }, (_, i) => [`p${i}`, { coverage }]),
    ['setup', {}],
    ['control', { coverage: { ...coverage, histories: 0 } }],
  ])
  const leftOut = new Set(
    excluded ? Array.from({ length: copies }, (_, i) => `p${i}`) : [],
  )
  const report = coverageReport({ inventory, sites, fields, rows, leftOut })
  return {
    links: report.entries[0].operations.map((x) => x.body ?? null),
    fields,
    bodies: report.bodies.map((x) => [
      x.id,
      x.loaded,
      x.phases,
      x.fields[0].unseenInActions,
      x.fields[3].unseenInActions,
      x.fields[0].unseen,
    ]),
    tests: report.tests,
  }
}

// A report retains its input evidence verbatim. Sharing this data renderer
// supplies the original input; it does not compute body credit or exclusions.
function inputEvidence({ start, n, phase, loaded }) {
  const body = id('one.ts', start)
  return {
    property: 'p',
    source: 'generated',
    unit: 'random',
    seed: 41,
    replayUnit: 'random',
    loaded: loaded ? ['one.ts', 'two.ts'] : ['one.ts'],
    histories: 1,
    events: [
      {
        kind: 'site',
        site: 17,
        phase,
        hits: 1,
        histories: 1,
        witness: 0,
        witnessSeed: 41,
      },
      { kind: 'entry', phase, body, hits: n },
      {
        kind: 'argument',
        phase,
        body,
        index: 1,
        path: ['enabled'],
        value: 'false',
        hits: n,
      },
      {
        kind: 'argument',
        phase,
        body,
        index: 0,
        path: ['enabled'],
        value: 'true',
        hits: n,
      },
    ],
  }
}

oracleProperty({
  id: 'oracle-gaps.coverage-report',
  owns: ['oracle-gaps/coverage-report.mjs'],
  // Checkpoint and branch records require no field lookup.
  work: { ratio: 1.01 },
  law: {
    statement:
      'For every set of export aliases and captured calls, only matching, included bodies and phases receive credit.',
    authority: 'docs/reference/gap-check-and-replay.md, History coverage',
    limits:
      'One Boolean option per implementation. Calls into native children have no in-process entry record.',
  },
  histories: {
    arbitrary,
    runs: 60,
    fixedSeeds: [315],
    bases: 1,
    states: ['excluded', 'observation', 'action'],
    constructed: ['excluded', 'observation', 'action'].map((name) => ({
      name,
      enters: [name],
      build: (base) => ({
        ...base,
        excluded: name === 'excluded',
        phase: name === 'excluded' ? 'action' : name,
      }),
    })),
  },
  reached: (plan) =>
    [plan.excluded ? 'excluded' : plan.phase].filter((x) => x !== 'driver'),
  driver,
  model,
  check: (_, trace, expected) =>
    differs('coverage', 'identity', trace[0].value, expected) ?? pass,
  calibrations: [
    {
      name: 'erase test evidence',
      history: { constructed: 'action' },
      law: 'identity',
      corrupt: ([row]) => [
        {
          ...row,
          value: {
            ...row.value,
            tests: row.value.tests.map(({ key, excluded }) => ({
              key,
              excluded,
            })),
          },
        },
      ],
    },
    {
      name: 'erase receivers',
      history: { constructed: 'action' },
      law: 'identity',
      corrupt: () => [{ checkpoint: 'coverage', value: null }],
    },
  ],
})

// A broken owner can still leave completed, agreeing rows. Its file-level
// exclusion suppresses those rows without suppressing a similarly named file.
const fileFailures = [1, 2].flatMap((pass) =>
  [false, true].flatMap((file) =>
    [false, true].flatMap((row) =>
      [1, 2].map((hits) => ({ file, row, hits, pass })),
    ),
  ),
)
oracleProperty({
  id: 'oracle-gaps.coverage-file-exclusions',
  owns: [
    'oracle-gaps/coverage-report.mjs#coverageReport',
    'oracle-gaps/coverage-report.mjs#coverageDocument',
  ],
  law: {
    statement:
      'For every baseline row excluded by its test or broken owner file, the row remains marked excluded and contributes no body or finite-choice hits, while another owner file keeps its evidence.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage: excluded rows contribute no hits; check.mjs broken-owner baseline contract.',
    limits:
      'Two similarly named owner files, one row per file, Boolean fields, and independent test/file exclusions in either baseline pass.',
  },
  histories: { enumerated: fileFailures },
  model: ({ file, row, hits }) => ({
    excluded: [file || row, false],
    phases: [file || row ? {} : { action: hits }, { action: hits }],
    unseen: [file || row ? ['true'] : [], []],
  }),
  driver({ file, row, hits, pass: baselinePass }, observe) {
    try {
      const keys = ['owner.mjs > p > case', 'owner.mjs-neighbor > p > case']
      const sites = ['a.ts', 'b.ts'].map((file) => ({
        file,
        start: 0,
        parameters: ['o'],
      }))
      const fields = Object.fromEntries(
        sites.map((site) => [
          site.file + ':0',
          [{ index: 0, path: ['enabled'], values: ['true'] }],
        ]),
      )
      const rows = new Map(
        keys.map((key, i) => [
          key,
          {
            coverage: {
              histories: 1,
              loaded: ['a.ts', 'b.ts'],
              events: [
                {
                  kind: 'entry',
                  phase: 'action',
                  body: sites[i].file + ':0',
                  hits,
                },
                {
                  kind: 'argument',
                  phase: 'action',
                  body: sites[i].file + ':0',
                  index: 0,
                  path: ['enabled'],
                  value: 'true',
                  hits,
                },
              ],
            },
          },
        ]),
      )
      const excludedKeys = [
        ...(file ? ['owner.mjs'] : []),
        ...(row ? [keys[0]] : []),
      ]
      const report = {
        inventory: { entries: [] },
        sites,
        fields,
        rows,
        leftOut: new Set(baselinePass === 1 ? excludedKeys : []),
      }
      const result =
        baselinePass === 1
          ? coverageReport(report)
          : coverageDocument(report, {
              options: { noMutants: false },
              failed: 0,
              nondeterministic: 0,
              sources: [],
              build: 'build',
              mutants: [],
              failing: new Map(
                excludedKeys.length ? [['owner.mjs', excludedKeys]] : [],
              ),
            })
      observe('exclusions', {
        excluded: result.tests.map((test) => test.excluded),
        phases: result.bodies.map((body) => body.phases),
        unseen: result.bodies.map((body) => body.fields[0].unseen),
      })
    } catch (error) {
      observe('exclusions', { error: error.name, message: error.message })
    }
  },
  check: (_, trace, expected) =>
    differs('exclusions', 'owner exclusion', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'failed file earns credit',
      law: 'owner exclusion',
      history: { enumerated: 4 },
      corrupt: ([record]) => [
        { ...record, value: { ...record.value, excluded: [false, false] } },
      ],
    },
  ],
})
