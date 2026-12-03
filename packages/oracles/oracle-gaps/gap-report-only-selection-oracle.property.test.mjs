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
 * Limits: six generated and four authored IDs; twelve selectors per request;
 * one --only occurrence in separate or inline form. Sampling, key assignment,
 * ambiguous display IDs and repeated --only are separate contracts. The CLI
 * integration controls check baseline ordering, unowned and stale outcomes.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
  explicit: fc.boolean(),
  inline: fc.boolean(),
})
const nameOf = (id) =>
  id < 0 ? `` : id < 6 ? `source.mjs:M${id + 1}` : `authored:patch-${id - 6}`
const known = (h, id) =>
  (id >= 0 && id < h.operators) || (id >= 6 && id < 6 + h.authored)

// Membership is a range rule over logical identities. No production catalog,
// parser result, assigned key or selected output contributes to this model.
function model(h) {
  const missing = h.explicit
    ? [...new Set(h.requested.filter((id) => !known(h, id)))].map(nameOf)
    : []
  return missing.length
    ? { kind: `refused`, missing }
    : {
        kind: `accepted`,
        ids: Array.from({ length: h.operators }, (_, id) => id)
          .filter((id) => !h.explicit || h.requested.includes(id))
          .map(nameOf),
      }
}

function driver(h, observe) {
  const pkg = mkdtempSync(join(tmpdir(), `only-selection-`))
  try {
    mkdirSync(join(pkg, `src`))
    writeFileSync(join(pkg, `package.json`), `{}`)
    writeFileSync(join(pkg, `src/source.mjs`), `export const value = 1\n`)
    const text = h.requested.map(nameOf).join(`,`)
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
      ...(h.explicit ? (h.inline ? [`--only=${text}`] : [`--only`, text]) : []),
    ])
    const candidates = Array.from({ length: h.operators }, (_, id) => ({
      id: nameOf(id),
      source: `src/source.mjs`,
      function: `candidate${id}`,
      operator: `+`,
      anchor: `return a + b`,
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
    name: `unknown only`,
    enters: [`unknown only`],
    build: (h) => ({ ...h, explicit: true, requested: [10] }),
  },
  {
    name: `mixed unknown`,
    enters: [`mixed unknown`],
    build: (h) => ({ ...h, explicit: true, operators: 1, requested: [0, 10] }),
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
]
const reached = (h) => {
  const missing = h.requested.filter((id) => !known(h, id))
  const found = h.requested.filter((id) => known(h, id))
  return !h.explicit
    ? [`absent`]
    : [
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
    statement: `For every explicit --only request containing unknown or empty selectors, resolution refuses the whole request, names every unmatched selector and gives a recovery action.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: refuse unknown, mixed-known/unknown and empty selectors before baseline tests; docs/decisions/only-selection.md.`,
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
    statement: `For every absent --only or request containing only known generated and loaded authored IDs, resolution accepts and selects exactly the requested generated mutants in their original order, or all generated mutants when absent.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: preserve known target outcomes; README targeted-selection contract; docs/decisions/only-selection.md.`,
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
  ],
})
