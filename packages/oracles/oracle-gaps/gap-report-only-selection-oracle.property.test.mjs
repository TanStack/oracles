/**
 * This oracle owns resolution of --only at parseArgs and keyAndSelect: every
 * requested ID must exist before a check can run its baseline. Known IDs name
 * generated mutants or explicitly loaded authored mutants, regardless of
 * ownership or whether an authored patch still applies.
 *
 * --only source.mjs:M1 // → that generated mutant
 * --only source.mjs:M1,typo // → actionable refusal naming typo
 * --only= // → actionable refusal, never a full check
 * --only authored:stale // → recognized when loaded with --mutants
 * --only 'src/source.mjs#candidate0:+:return add(a, b)' // → that mutant, by key
 *
 * Dropping an unknown ID can claim zero gaps without judging the requested
 * target. For every request containing an unknown or empty selector, resolution
 * refuses the entire request and identifies every unmatched selector. For every
 * request containing only known selectors, resolution retains the requested
 * generated mutants in their original order; loaded authored IDs are recognized
 * without adding generated mutants. An absent --only keeps the full selection.
 * Authority: Kyle Mathews' 2026-12-01 decision, docs/decisions/only-selection.md.
 *
 * Histories describe the sizes of two candidate catalogs and requested logical
 * identities. The model decides membership from those sizes, independently of
 * production's lookup. The driver writes a valid parser fixture, spells one
 * comma-list option, and records the real parser/selector result or refusal.
 * Constructed requests force unknown-only, mixed, empty, absent, generated,
 * authored-only and mixed-catalog states. Both properties calibrate wrong
 * observations. Each campaign has a two-second budget.
 *
 * --gaps-of carries the gap keys of an earlier check. A carried key that names
 * a generated mutant selects it; a carried key that names no mutant (its code
 * was removed) selects nothing and never refuses, while a typed selector that
 * names no mutant still refuses (Kyle Mathews, 2026-12-10). A typed key that
 * --gaps-of also carries came from a report, so the carried rule decides it
 * (Kyle Mathews, 2026-12-10).
 *
 * A selector is typed by its ID or by its key (README and usage, #421; Kyle
 * Mathews, 2026-12-10). IDs share one comma list; each key is an --only of
 * its own, since a key's statement text can hold a comma, as the candidates'
 * anchor here does.
 *
 * Limits: six generated and four authored IDs; twelve selectors per request;
 * one comma list of IDs in separate or inline form, beside one --only per
 * key; up to four carried keys.
 * Sampling, key assignment, ambiguous display IDs and repeated --only are
 * separate contracts. The CLI integration controls check baseline ordering,
 * unowned and stale outcomes.
 */
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { parseArgs } from './args.mjs'
import { Refusal } from './ending.mjs'
import { keyAndSelect } from './report.mjs'

// 0..5 name generated candidates; 6..9 name authored candidates. -1 is an
// empty selector and 10 is a typo. Counts decide whether a name exists.
const histories = fc.record({
  operators: fc.integer({ min: 0, max: 6 }),
  authored: fc.integer({ min: 0, max: 4 }),
  requested: fc.array(fc.integer({ min: -1, max: 10 }), {
    minLength: 1,
    maxLength: 12,
  }),
  // Selector i is typed by its key when keyed[i] (an empty one has none).
  keyed: fc.array(fc.boolean(), { maxLength: 12 }),
  explicit: fc.boolean(),
  inline: fc.boolean(),
  // Logical IDs whose gap keys an earlier check reported (--gaps-of); 6 and 7,
  // and any ID past the generated count, name no mutant of this run.
  carried: fc.option(
    fc.array(fc.integer({ min: 0, max: 7 }), { minLength: 1, maxLength: 4 }),
    { nil: undefined },
  ),
})
const nameOf = (id) =>
  id < 0 ? `` : id < 6 ? `source.mjs:M${id + 1}` : `authored:patch-${id - 6}`
// The statement every candidate mutates; its comma keeps a key one selector.
const anchor = `return add(a, b)`
// The key a report gives logical ID `id`: a candidate's statement key, or
// an authored mutant's source and id.
const keyOf = (id) =>
  id < 6
    ? `src/source.mjs#candidate${id}:+:${anchor}`
    : `src/source.mjs#authored:patch-${id - 6}`
// The key an earlier check reported for a gap of candidate `id` (--gaps-of);
// candidates 6 and 7 never exist, so their keys name no mutant.
const carriedKey = (id) => `src/source.mjs#candidate${id}:+:${anchor}`
const keyedAt = (h, i) => h.requested[i] >= 0 && (h.keyed[i] ?? false)
// Selector i is a key that --gaps-of also carries: the carried rule decides it.
const carriedAt = (h, i) =>
  keyedAt(h, i) &&
  h.requested[i] < 6 &&
  (h.carried?.includes(h.requested[i]) ?? false)
// Selector i names no mutant, and no carried key spares it.
const unmatchedAt = (h, i) => !known(h, h.requested[i]) && !carriedAt(h, i)
// The name selector i is typed as, and the one a refusal must name.
const typedAt = (h, i) =>
  keyedAt(h, i) ? keyOf(h.requested[i]) : nameOf(h.requested[i])
const known = (h, id) =>
  (id >= 0 && id < h.operators) || (id >= 6 && id < 6 + h.authored)

// Membership is a range rule over logical identities. No production catalog,
// parser result, assigned key or selected output contributes to this model.
function model(h) {
  const missing = h.explicit
    ? [
        ...new Set(
          h.requested.flatMap((_, i) =>
            unmatchedAt(h, i) ? [typedAt(h, i)] : [],
          ),
        ),
      ]
    : []
  return missing.length
    ? { kind: `refused`, missing }
    : {
        kind: `accepted`,
        ids: Array.from({ length: h.operators }, (_, id) => id)
          .filter((id) =>
            !h.explicit && h.carried === undefined
              ? true
              : (h.explicit && h.requested.includes(id)) ||
                (h.carried?.includes(id) ?? false),
          )
          .map(nameOf),
      }
}

function driver(h, observe) {
  const pkg = mkdtempSync(join(tmpdir(), `only-selection-`))
  try {
    mkdirSync(join(pkg, `src`))
    writeFileSync(join(pkg, `package.json`), `{}`)
    writeFileSync(join(pkg, `src/source.mjs`), `export const value = 1\n`)
    const ids = h.requested.flatMap((_, i) =>
      keyedAt(h, i) ? [] : [nameOf(h.requested[i])],
    )
    const keys = h.requested.flatMap((_, i) =>
      keyedAt(h, i) ? [typedAt(h, i)] : [],
    )
    const only = (text) => (h.inline ? [`--only=${text}`] : [`--only`, text])
    const earlier = join(pkg, `earlier`)
    if (h.carried !== undefined) {
      mkdirSync(earlier)
      writeFileSync(
        join(earlier, `results.json`),
        JSON.stringify({
          options: { pkg: realpathSync.native(pkg) },
          results: h.carried.map((id) => ({
            key: carriedKey(id),
            outcome: `survived`,
          })),
        }),
      )
    }
    const options = parseArgs([
      `--package`,
      pkg,
      `--source`,
      `src/source.mjs`,
      `--out`,
      join(pkg, `out`),
      `--pool`,
      `threads`,
      `--contexts`,
      `1`,
      ...(h.explicit
        ? [...(ids.length ? only(ids.join(`,`)) : []), ...keys.flatMap(only)]
        : []),
      ...(h.carried === undefined ? [] : [`--gaps-of`, earlier]),
    ])
    const candidates = Array.from({ length: h.operators }, (_, id) => ({
      id: nameOf(id),
      source: `src/source.mjs`,
      function: `candidate${id}`,
      operator: `+`,
      anchor,
    }))
    const authored = Array.from({ length: h.authored }, (_, id) => ({
      id: `patch-${id}`,
      source: `src/source.mjs`,
      find: `stale ${id}`,
    }))
    const selected = keyAndSelect(candidates, options, authored)
    observe(`selection`, { kind: `accepted`, ids: selected.map((m) => m.id) })
  } catch (error) {
    observe(`selection`, {
      kind: error instanceof Refusal ? `refused` : `error`,
      message: String(error.message),
      fix: error.fix,
    })
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
}

const constructed = [
  {
    name: `carried keys`,
    enters: [`carried keys`],
    build: (h) => ({ ...h, explicit: false, operators: 3, carried: [0, 2] }),
  },
  {
    name: `carried key gone`,
    enters: [`carried key gone`],
    build: (h) => ({ ...h, explicit: false, operators: 1, carried: [0, 7] }),
  },
  {
    name: `typed keys`,
    enters: [`typed keys`],
    build: (h) => ({
      ...h,
      explicit: true,
      operators: 2,
      authored: 1,
      requested: [1, 6, 0],
      keyed: [true, true, false],
      carried: undefined,
    }),
  },
  {
    name: `typed unknown key`,
    enters: [`typed unknown key`],
    build: (h) => ({
      ...h,
      explicit: true,
      operators: 1,
      authored: 0,
      requested: [0, 6],
      keyed: [true, true],
      carried: undefined,
    }),
  },
  {
    // The counterexample that raised the question (2026-12-10): no generated
    // mutant, and the key typed is also carried.
    name: `typed key also carried`,
    enters: [`typed key also carried`],
    build: (h) => ({
      ...h,
      explicit: true,
      operators: 0,
      authored: 0,
      requested: [0],
      keyed: [true],
      carried: [0],
    }),
  },
  {
    name: `typed unknown beside carried keys`,
    enters: [`typed unknown beside carried keys`],
    build: (h) => ({ ...h, explicit: true, requested: [10], carried: [0] }),
  },
].concat(
  [
    {
      name: `unknown only`,
      enters: [`unknown only`],
      build: (h) => ({ ...h, explicit: true, requested: [10] }),
    },
    {
      name: `mixed unknown`,
      enters: [`mixed unknown`],
      build: (h) => ({
        ...h,
        explicit: true,
        operators: 1,
        requested: [0, 10],
      }),
    },
    {
      name: `several unknowns`,
      enters: [`several unknowns`],
      build: (h) => ({ ...h, explicit: true, requested: [-1, 10] }),
    },
    {
      name: `empty`,
      enters: [`empty`],
      build: (h) => ({ ...h, explicit: true, inline: true, requested: [-1] }),
    },
    {
      name: `absent`,
      enters: [`absent`],
      build: (h) => ({ ...h, explicit: false }),
    },
    {
      name: `generated targets`,
      enters: [`generated`],
      build: (h) => ({ ...h, explicit: true, operators: 1, requested: [0, 0] }),
    },
    {
      name: `authored`,
      enters: [`authored`],
      build: (h) => ({ ...h, authored: 1, explicit: true, requested: [6] }),
    },
    {
      name: `authored without generated candidates`,
      enters: [`no generated candidates`],
      build: (h) => ({
        ...h,
        operators: 0,
        authored: 1,
        explicit: true,
        requested: [6],
      }),
    },
    {
      name: `authored not loaded`,
      enters: [`authored ID not loaded`],
      build: (h) => ({ ...h, authored: 0, explicit: true, requested: [6] }),
    },
    {
      name: `both catalogs`,
      enters: [`both catalogs`],
      build: (h) => ({
        ...h,
        operators: 1,
        authored: 1,
        explicit: true,
        requested: [6, 0],
      }),
    },
  ].map((c) => ({
    ...c,
    build: (h) => c.build({ ...h, carried: undefined, keyed: [] }),
  })),
)
const reached = (h) => {
  const missing = h.requested.filter((_, i) => unmatchedAt(h, i))
  const found = h.requested.filter((id) => known(h, id))
  const carried = [
    ...(h.carried === undefined ? [] : [`carried keys`]),
    ...(h.carried?.some((id) => id >= h.operators) ? [`carried key gone`] : []),
    ...(h.carried !== undefined && h.explicit && missing.length
      ? [`typed unknown beside carried keys`]
      : []),
  ]
  const keyed = h.requested.flatMap((id, i) => (keyedAt(h, i) ? [id] : []))
  return !h.explicit
    ? [...(h.carried === undefined ? [`absent`] : []), ...carried]
    : [
        ...carried,
        ...(keyed.some((id) => known(h, id)) && !missing.length
          ? [`typed keys`]
          : []),
        ...(keyed.some((id) => !known(h, id)) ? [`typed unknown key`] : []),
        ...(h.requested.some((id, i) => !known(h, id) && carriedAt(h, i))
          ? [`typed key also carried`]
          : []),
        ...(h.operators === 0 ? [`no generated candidates`] : []),
        ...(h.authored === 0 && h.requested.some((id) => id >= 6 && id < 10)
          ? [`authored ID not loaded`]
          : []),
        ...(missing.length && !found.length ? [`unknown only`] : []),
        ...(missing.length && found.length ? [`mixed unknown`] : []),
        ...(new Set(missing).size > 1 ? [`several unknowns`] : []),
        ...(h.requested.length === 1 && h.requested[0] === -1 ? [`empty`] : []),
        ...(!missing.length && found.every((id) => id < 6)
          ? [`generated`]
          : []),
        ...(!missing.length && found.every((id) => id >= 6)
          ? [`authored`]
          : []),
        ...(!missing.length &&
        found.some((id) => id < 6) &&
        found.some((id) => id >= 6)
          ? [`both catalogs`]
          : []),
      ]
}
const campaign = {
  arbitrary: histories,
  runs: 100,
  bases: 1,
  fixedSeeds: [20261201],
  states: constructed.flatMap((h) => h.enters),
  constructed,
}

oracleProperty({
  id: `oracle-gaps.only-refusal`,
  law: {
    statement: `For every explicit --only request containing empty selectors, or typed selectors that name no mutant and that --gaps-of does not carry, resolution refuses the whole request, names every unmatched selector and gives a recovery action.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: refuse unknown, mixed-known/unknown and empty selectors before baseline tests; docs/decisions/only-selection.md. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: a typed name that --gaps-of also carries follows the carried rule, so it is noted, not refused.`,
    limits: `The bounded candidate/request grammar above; baseline ordering and exit 2 are checked through the real CLI.`,
  },
  owns: [
    `oracle-gaps/args.mjs#parseArgs`,
    `oracle-gaps/report.mjs#keyAndSelect`,
  ],
  histories: campaign,
  timeout: 2000,
  model,
  reached,
  driver,
  check: (_h, trace, expected) => {
    if (expected.kind !== `refused`) return pass
    const result = trace[0]?.value
    return (
      differs(
        `selection`,
        `every selector resolves`,
        {
          kind: result?.kind,
          namesMissing: expected.missing.every((id) =>
            id === ``
              ? /["'`]{2}|\bempty\b/i.test(result?.message ?? ``)
              : result?.message?.includes(id),
          ),
          hasFix: typeof result?.fix === `string` && result.fix.length > 0,
        },
        { kind: `refused`, namesMissing: true, hasFix: true },
      ) ?? pass
    )
  },
  calibrations: [
    {
      name: `unknown silently dropped`,
      history: { constructed: `mixed unknown` },
      law: `every selector resolves`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: { kind: `accepted`, ids: [nameOf(0)] },
        },
      ],
    },
    {
      name: `unknown not identified`,
      history: { constructed: `several unknowns` },
      law: `every selector resolves`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: {
            kind: `refused`,
            message: `bad request`,
            fix: `Use valid IDs.`,
          },
        },
      ],
    },
  ],
})

oracleProperty({
  id: `oracle-gaps.only-known`,
  law: {
    statement: `For every absent --only or request containing only known generated and loaded authored IDs or keys, with or without keys that --gaps-of carries, resolution accepts and selects exactly the requested generated mutants and those the carried keys name, in their original order, or all generated mutants when both are absent; a carried key that names no mutant selects nothing, and so does a typed key that names no mutant and that --gaps-of also carries.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: preserve known target outcomes; README targeted-selection contract; docs/decisions/only-selection.md. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: a typed --only name that is no mutant refuses; a key that --gaps-of carries and that is no mutant is not judged and does not refuse. The usage text and README (#421): --only names mutants by a comma list of IDs or by one key; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: this law covers keys, and a typed name that --gaps-of also carries follows the carried rule.`,
    limits: `Sampling and key assignment are separate existing contracts; authored execution, ownership and patch applicability are checked by CLI controls.`,
  },
  owns: [
    `oracle-gaps/args.mjs#parseArgs`,
    `oracle-gaps/report.mjs#keyAndSelect`,
  ],
  histories: campaign,
  timeout: 2000,
  model,
  reached,
  driver,
  check: (_h, trace, expected) =>
    expected.kind !== `accepted`
      ? pass
      : (differs(`selection`, `known selection preserved`, trace, [
          { checkpoint: `selection`, value: expected },
        ]) ?? pass),
  calibrations: [
    {
      name: `loaded authored ID refused`,
      history: { constructed: `authored` },
      law: `known selection preserved`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: {
            kind: `refused`,
            message: `unknown authored ID`,
            fix: `Use valid IDs.`,
          },
        },
      ],
    },
    {
      name: `known generated ID lost`,
      history: { constructed: `generated targets` },
      law: `known selection preserved`,
      corrupt: () => [
        { checkpoint: `selection`, value: { kind: `accepted`, ids: [] } },
      ],
    },
    {
      name: `typed key refused`,
      history: { constructed: `typed keys` },
      law: `known selection preserved`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: {
            kind: `refused`,
            message: `--only selectors do not name known mutants`,
            fix: `Use valid IDs.`,
          },
        },
      ],
    },
    {
      name: `typed carried key refused`,
      history: { constructed: `typed key also carried` },
      law: `known selection preserved`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: {
            kind: `refused`,
            message: `--only selectors do not name known mutants`,
            fix: `Use valid IDs.`,
          },
        },
      ],
    },
    {
      name: `gone carried key refused`,
      history: { constructed: `carried key gone` },
      law: `known selection preserved`,
      corrupt: () => [
        {
          checkpoint: `selection`,
          value: {
            kind: `refused`,
            message: `--only selectors do not name known mutants`,
            fix: `Use valid IDs.`,
          },
        },
      ],
    },
  ],
})
