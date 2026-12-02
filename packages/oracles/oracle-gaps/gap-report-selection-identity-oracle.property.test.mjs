/**
 * This oracle owns keyAndSelect's existing key and sampling promises. Every
 * candidate's key records its source, function, operator and anchor occurrence
 * in the whole catalog; selection cannot renumber it. A per-source sample
 * contains the requested number available and is repeatable on equal inputs.
 *
 * --only a.mjs:M2 // → M2 keeps the key assigned in a full run
 * --sample 2 // → up to two candidates from each source, repeatably
 *
 * Repeated anchors need an occurrence suffix even if the earlier candidate is
 * not selected. The model computes each occurrence's ordinal by its preceding
 * matching identities. It never calls production. The driver supplies real
 * candidate catalogs and calls the selector twice on independent copies.
 * Calibrations corrupt a key or omit a sampled source. Campaigns have one second.
 *
 * Authority: the existing static oracle's Keys and Selected keys laws, the
 * report key protocol in report.mjs, and --sample's per-source fixed-seed
 * contract in args.mjs. Limits: one to eight generated candidates, three sources,
 * two operators and anchors, optional function names. The sample may choose
 * any repeatable subset; no new shuffle sequence is prescribed. Authored IDs
 * and refusal policy are covered by oracle-gaps.only-refusal and
 * oracle-gaps.only-known in gap-report-only-selection-oracle.property.test.mjs.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { keyAndSelect } from './report.mjs'

const sources = ['a.mjs', 'b.mjs', 'c.mjs']
const entry = fc.record({
  source: fc.constantFrom(...sources),
  function: fc.option(fc.constantFrom('read', 'write'), { nil: undefined }),
  operator: fc.constantFrom('binary-swap', 'delete-call'),
  anchor: fc.constantFrom('return x + y', 'notify ( x )'),
})
const histories = fc.record({
  entries: fc.array(entry, { minLength: 1, maxLength: 8 }),
  limited: fc.boolean(),
  selected: fc.array(fc.nat({ max: 7 }), { minLength: 1, maxLength: 8 }),
  sample: fc.option(fc.integer({ min: 1, max: 4 }), { nil: undefined }),
})
const identity = (e) =>
  `${e.source}#${e.function ?? '<module>'}:${e.operator}:${e.anchor}`
function model(h) {
  const requested = new Set(h.selected.map((n) => n % h.entries.length))
  const full = h.entries.map((e, i) => {
    const anchor = identity(e)
    const ordinal = h.entries
      .slice(0, i + 1)
      .filter((prior) => identity(prior) === anchor).length
    return {
      id: `${e.source}:M${i + 1}`,
      source: e.source,
      key: ordinal === 1 ? anchor : `${anchor}~${ordinal}`,
    }
  })
  const eligible = full.filter((_, i) => !h.limited || requested.has(i))
  return {
    full,
    eligible,
    sizes: sources.map((source) =>
      Math.min(
        h.sample ?? Infinity,
        eligible.filter((e) => e.source === source).length,
      ),
    ),
  }
}
function driver(h, observe) {
  try {
    const mutants = h.entries.map((e, i) => ({
      ...e,
      id: `${e.source}:M${i + 1}`,
    }))
    const only = h.limited
      ? new Set(h.selected.map((n) => mutants[n % mutants.length].id))
      : undefined
    const options = { only, sample: h.sample, sources }
    const first = structuredClone(mutants)
    const picked = keyAndSelect(first, options)
    const again = keyAndSelect(structuredClone(mutants), options)
    const record = (m) => ({ id: m.id, source: m.source, key: m.key })
    observe('selection', {
      full: first.map(record),
      picked: picked.map(record),
      again: again.map(record),
    })
  } catch (error) {
    observe('selection', { error: String(error) })
  }
}
const repeated = {
  source: 'a.mjs',
  function: undefined,
  operator: 'binary-swap',
  anchor: 'return x + y',
}
const constructed = [
  {
    name: 'repeated anchors after filtering',
    enters: ['repeated anchor', 'filtered catalog', 'module anchor'],
    build: (h) => ({
      ...h,
      entries: [repeated, { ...repeated }],
      limited: true,
      selected: [1],
      sample: undefined,
    }),
  },
  {
    name: 'sample both sources',
    enters: ['sampled catalog', 'two sources'],
    build: (h) => ({
      ...h,
      entries: [
        repeated,
        { ...repeated },
        { ...repeated, source: 'b.mjs' },
        { ...repeated, source: 'b.mjs' },
      ],
      limited: false,
      sample: 1,
    }),
  },
  {
    name: 'sample three sources',
    enters: ['three sources'],
    build: (h) => ({
      ...h,
      entries: sources.flatMap((source) => [
        { ...repeated, source },
        { ...repeated, source },
      ]),
      limited: false,
      sample: 2,
    }),
  },
  {
    name: 'sample above availability',
    enters: ['sample above availability'],
    build: (h) => ({ ...h, entries: [repeated], limited: false, sample: 4 }),
  },
]
const reached = (h) => [
  ...(new Set(h.entries.map(identity)).size < h.entries.length
    ? ['repeated anchor']
    : []),
  ...(h.limited ? ['filtered catalog'] : []),
  ...(h.entries.some((e) => e.function === undefined) ? ['module anchor'] : []),
  ...(h.sample === undefined ? [] : ['sampled catalog']),
  ...(new Set(h.entries.map((e) => e.source)).size === 2
    ? ['two sources']
    : []),
  ...(new Set(h.entries.map((e) => e.source)).size === 3
    ? ['three sources']
    : []),
  ...(h.sample !== undefined && h.sample > h.entries.length
    ? ['sample above availability']
    : []),
]
const campaign = {
  arbitrary: histories,
  runs: 100,
  bases: 1,
  fixedSeeds: [20261201],
  states: constructed.flatMap((c) => c.enters),
  constructed,
}
oracleProperty({
  id: 'oracle-gaps.selection-keys',
  owns: ['oracle-gaps/report.mjs#keyAndSelect'],
  law: {
    statement:
      'For every candidate catalog and ID selection, all keys encode their full-catalog anchor occurrence before filtering or sampling.',
    authority:
      'Existing Keys and Selected keys laws in oracle-gaps.report-static; report.mjs key protocol.',
    limits:
      'The bounded catalog grammar above; no stable-key selector syntax is adopted.',
  },
  histories: campaign,
  timeout: 1000,
  model,
  reached,
  driver,
  check: (_h, trace, expected) =>
    differs(
      'selection',
      'full-catalog keys',
      trace[0]?.value?.full,
      expected.full,
    ) ?? pass,
  calibrations: [
    {
      name: 'selection renumbers an anchor',
      history: { constructed: 'repeated anchors after filtering' },
      law: 'full-catalog keys',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            full: row.value.full.map((m, i) =>
              i === 1 ? { ...m, key: m.key.replace('~2', '') } : m,
            ),
          },
        })),
    },
  ],
})
oracleProperty({
  id: 'oracle-gaps.selection-sample',
  owns: ['oracle-gaps/report.mjs#keyAndSelect'],
  law: {
    statement:
      'For every candidate catalog, a selection retains exactly its eligible candidates without sampling, and a sample retains the available requested count per source with stable keys and repeatable membership.',
    authority:
      'Existing Selected keys law and args.mjs --sample per-source fixed-seed contract.',
    limits:
      'The bounded catalog grammar above. The law does not choose one particular repeatable subset.',
  },
  histories: campaign,
  timeout: 1000,
  model,
  reached,
  driver,
  check: (h, trace, expected) => {
    const got = trace[0]?.value
    const picked = got?.picked
    const valid =
      Array.isArray(picked) &&
      picked.every((m) =>
        expected.eligible.some(
          (e) => e.id === m.id && e.source === m.source && e.key === m.key,
        ),
      ) &&
      new Set(picked.map((m) => m.id)).size === picked.length
    return (
      differs(
        'selection',
        'repeatable per-source selection',
        {
          valid,
          sizes: Array.isArray(picked)
            ? sources.map(
                (source) => picked.filter((m) => m.source === source).length,
              )
            : [],
          repeated: JSON.stringify(picked) === JSON.stringify(got?.again),
          unsampled: h.sample === undefined ? picked : undefined,
        },
        {
          valid: true,
          sizes: expected.sizes,
          repeated: true,
          unsampled: h.sample === undefined ? expected.eligible : undefined,
        },
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: 'a sampled source is omitted',
      history: { constructed: 'sample both sources' },
      law: 'repeatable per-source selection',
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            picked: row.value.picked.filter((m) => m.source === 'a.mjs'),
          },
        })),
    },
  ],
})
