/**
 * The history coverage report joins export paths to executed bodies by
 * file and offset. Only direct evidence from a passing baseline contributes
 * to a body's phase counts.
 *
 * ```js
 * coverageReport(twoGetters) // → A.get ran, B.get is still unseen
 * coverageReport(twoAliases) // → both reference one body, counted once
 * coverageReport(onlyObservers) // → no action witnesses
 * ```
 *
 * For every combination of export aliases, observation and action traffic,
 * and excluded baseline rows, each implementation receives exactly its own
 * direct hits, as promised in docs/reference/gap-check-and-replay.md.
 * The model describes two receivers and independent call counts before
 * rendering the routes and capture records. It knows which label aliases
 * the first, which receiver shares its name and which has only a declaration.
 * It projects away file presentation, diagnostic wording and run identity.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { coverageFields, coverageReport } from './coverage-report.mjs'

const arbitrary = fc.record({
  start: fc.integer({ min: 0, max: 50 }),
  n: fc.integer({ min: 1, max: 20 }),
  loaded: fc.boolean(),
  excluded: fc.boolean(),
  phase: fc.constantFrom('action', 'driver', 'observation'),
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
const model = ({ start, n, excluded, phase, loaded }) => {
  const a = id('one.ts', start)
  const b = id('two.ts', start)
  return {
    links: [a, a, b, null, null],
    fields: {
      [a]: [field, sibling, direct, same],
      [b]: [field, sibling, direct, same],
    },
    bodies: [
      [
        a,
        true,
        excluded ? {} : { [phase]: n },
        !excluded && phase === 'action' ? ['false', 'absent'] : field.values,
        !excluded && phase === 'action' ? [] : same.values,
        excluded ? field.values : ['false', 'absent'],
      ],
      [b, loaded, {}, field.values, same.values, field.values],
    ],
    tests: [['p', excluded]],
  }
}

function driver(plan, observe) {
  try {
    observe('coverage', run(plan))
  } catch (error) {
    observe('coverage', { error: error.name })
  }
}
function run({ start, n, excluded, phase, loaded }) {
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
    { ...op, name: 'Alias.get' },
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
  const body = id('one.ts', start)
  const coverage = {
    property: 'p',
    loaded: loaded ? ['one.ts', 'two.ts'] : ['one.ts'],
    histories: 1,
    events: [
      { kind: 'site', site: 17, phase, hits: 1 },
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
  const rows = new Map([
    ['p', { coverage }],
    ['setup', {}],
    ['control', { coverage: { ...coverage, histories: 0 } }],
  ])
  const leftOut = new Set(excluded ? ['p'] : [])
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
    tests: report.tests.map((t) => [t.key, t.excluded]),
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
      name: 'erase receivers',
      history: { constructed: 'action' },
      law: 'identity',
      corrupt: () => [{ checkpoint: 'coverage', value: null }],
    },
  ],
})
