/**
 * This oracle owns source selection at parseArgs: every supplied source is
 * validated, and accepted invocations select each canonical file once. It
 * owns args.mjs#parseArgs and its call tree.
 *
 * --source src/a.ts --source src/b.ts // → both files
 * --source src/a.ts,src/b.ts --source ./src/a.ts // → both files, once each
 * --source src/missing.ts --source src/b.ts // → refusal
 *
 * Keeping only the final occurrence can report a clean check for code the
 * caller never asked to omit. Occurrences and comma lists are spellings of
 * one selection; redundant path segments are spellings of one file.
 * For every valid source invocation, its selected sources are exactly the
 * canonical files named across all occurrences, without duplicates. For
 * every invocation containing an invalid source, parsing refuses it even
 * when another occurrence names a valid file. The authority is Kyle Mathews'
 * 2026-12-01 decision, recorded in docs/decisions/source-arguments.md.
 *
 * Histories describe logical file identities and their argument spellings.
 * The model takes the identity set; it never parses argv or reads production.
 * The driver creates the corresponding files, calls the real parser, records
 * its result or refusal, and removes the fixture. Constructions force every
 * source spelling and each invalid-path category; calibrations lose a source,
 * repeat a source, and accept an invalid source.
 *
 * Limits: one to four groups of one to four names, four files, POSIX/native
 * path spellings, redundant segments and directory-link aliases. Case aliases
 * and filenames containing commas are not generated. Non-source option contracts
 * remain the existing static oracle's; this oracle supplies valid explicit
 * runner options. Every campaign has a two-second timeout.
 */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { parseArgs } from './args.mjs'
import { Refusal } from './ending.mjs'

const files = [`a.ts`, `b.ts`, `with space.ts`, `eq=ual.ts`]
const group = fc.record({
  ids: fc.array(fc.integer({ min: 0, max: files.length - 1 }), {
    minLength: 1,
    maxLength: 4,
  }),
  inline: fc.boolean(),
  spelling: fc.integer({ min: 0, max: 4 }),
})
const histories = fc.record({
  groups: fc.array(group, { minLength: 1, maxLength: 4 }),
  daemon: fc.boolean(),
})
const invalidKinds = [
  `missing`,
  `directory`,
  `outside`,
  `empty`,
  `no value`,
  `missing final value`,
  `empty inline value`,
  `empty trailing element`,
  `empty middle element`,
  `absolute outside`,
  `outside directory link`,
]
const invalidHistories = fc.record({
  groups: fc.array(group, { minLength: 1, maxLength: 4 }),
  daemon: fc.boolean(),
  fault: fc.constantFrom(...invalidKinds),
  position: fc.nat({ max: 4 }),
})

// These are logical file names created by the fixture, not normalized argv.
const selectionModel = ({ groups }) => ({
  kind: `accepted`,
  sources: [...new Set(groups.flatMap(({ ids }) => ids))]
    .map((id) => `src/${files[id]}`)
    .sort(),
})
const refusalModel = () => ({
  kind: `refused`,
  hasFix: true,
  identifiesEmpty: true,
})

const spell = (id, spelling, pkg) =>
  [
    `src/${files[id]}`,
    `./src/${files[id]}`,
    `src/../src/${files[id]}`,
    join(pkg, `src`, files[id]),
    `alias/${files[id]}`,
  ][spelling]

// All non-source options are valid. Interleaving --seed checks that collecting
// source occurrences does not consume or lose the neighboring option.
function argvOf(history, pkg) {
  const occurrences = history.groups.map(({ ids, inline, spelling }) => {
    const value = ids.map((id) => spell(id, spelling, pkg)).join(`,`)
    return inline ? [`--source=${value}`] : [`--source`, value]
  })
  if (history.fault !== undefined && history.fault !== `missing final value`) {
    const value = {
      missing: `src/missing.ts`,
      directory: `src`,
      outside: `../outside.ts`,
      empty: ``,
      'empty inline value': ``,
      'empty trailing element': `${spell(history.groups[0].ids[0], 0, pkg)},`,
      'empty middle element': `${spell(history.groups[0].ids[0], 0, pkg)},,${spell(history.groups[0].ids[0], 0, pkg)}`,
      'absolute outside': join(pkg, `../outside.ts`),
      'outside directory link': `outside-alias/outside.ts`,
    }[history.fault]
    occurrences.splice(
      history.position % (occurrences.length + 1),
      0,
      history.fault === `no value`
        ? [`--source`]
        : history.fault === `empty inline value`
          ? [`--source=`]
          : [`--source`, value],
    )
  }
  return [
    `--package`,
    pkg,
    `--out`,
    join(pkg, `out`),
    `--pool`,
    `threads`,
    `--contexts`,
    `1`,
    ...(history.daemon ? [`--daemon`] : []),
    ...occurrences.flatMap((args) => [...args, `--seed`, `42`]),
    ...(history.fault === `missing final value` ? [`--source`] : []),
  ]
}

function driver(history, observe) {
  const root = mkdtempSync(join(tmpdir(), `source-arguments-`))
  try {
    const pkg = join(root, `pkg`)
    mkdirSync(join(pkg, `src`), { recursive: true })
    writeFileSync(join(pkg, `package.json`), `{}`)
    writeFileSync(join(root, `outside.ts`), `export const value = 0\n`)
    for (const name of files)
      writeFileSync(join(pkg, `src`, name), `export const value = 1\n`)
    symlinkSync(join(pkg, `src`), join(pkg, `alias`), `junction`)
    symlinkSync(root, join(pkg, `outside-alias`), `junction`)
    try {
      const result = parseArgs(argvOf(history, pkg), root)
      observe(`selection`, {
        kind: `accepted`,
        sources: result.sources.toSorted(),
      })
    } catch (error) {
      observe(`selection`, {
        kind: error instanceof Refusal ? `refused` : `error`,
        hasFix: typeof error.fix === `string` && error.fix.length > 0,
        message: String(error.message ?? error).replaceAll(root, `<fixture>`),
      })
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const shape = (ids, inline = false, spelling = 0) => ({ ids, inline, spelling })
const selectionStates = [
  `repeated source flags`,
  `comma list`,
  `mixed forms`,
  `duplicate files`,
  `path aliases`,
  `directory-link aliases`,
  `inline values`,
  `equals in a filename`,
  `spaces in a filename`,
  `dot-relative path`,
  `absolute path`,
]
const reached = ({ groups }) => {
  const ids = groups.flatMap((entry) => entry.ids)
  return [
    ...(groups.length > 1 ? [`repeated source flags`] : []),
    ...(groups.some((entry) => entry.ids.length > 1) ? [`comma list`] : []),
    ...(groups.some((entry) => entry.ids.length > 1) &&
    groups.some((entry) => entry.ids.length === 1)
      ? [`mixed forms`]
      : []),
    ...(new Set(ids).size < ids.length ? [`duplicate files`] : []),
    ...(groups.some((entry) => entry.spelling !== 0) ? [`path aliases`] : []),
    ...(groups.some((entry) => entry.spelling === 4)
      ? [`directory-link aliases`]
      : []),
    ...(groups.some((entry) => entry.inline) ? [`inline values`] : []),
    ...(ids.includes(3) ? [`equals in a filename`] : []),
    ...(ids.includes(2) ? [`spaces in a filename`] : []),
    ...(groups.some((entry) => entry.spelling === 1)
      ? [`dot-relative path`]
      : []),
    ...(groups.some((entry) => entry.spelling === 3) ? [`absolute path`] : []),
  ]
}

const selectionCheck = (_plan, trace, expected) =>
  differs(`selection`, `all source files once`, trace, [
    { checkpoint: `selection`, value: expected },
  ]) ?? pass

oracleProperty({
  id: `oracle-gaps.source-selection`,
  law: {
    statement: `For every invocation whose source paths are valid, parsing selects exactly the canonical files named across every --source occurrence and comma list, each once.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: approved repeated flags, comma and mixed forms, validation of every supplied path, and checking each duplicate file once; docs/decisions/source-arguments.md.`,
    limits: `The bounded file/argument grammar in this file; source ordering is unconstrained. Case aliases and comma-bearing filenames are not generated. Other options are valid explicit inputs, not judged here.`,
  },
  owns: [`oracle-gaps/args.mjs#parseArgs`],
  histories: {
    arbitrary: histories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: selectionStates,
    constructed: [
      {
        name: `repeated`,
        enters: [`repeated source flags`],
        build: (base) => ({ ...base, groups: [shape([0]), shape([1])] }),
      },
      {
        name: `comma`,
        enters: [`comma list`],
        build: (base) => ({ ...base, groups: [shape([0, 1])] }),
      },
      {
        name: `mixed`,
        enters: [`mixed forms`],
        build: (base) => ({ ...base, groups: [shape([0, 1]), shape([2])] }),
      },
      {
        name: `duplicates`,
        enters: [`duplicate files`],
        build: (base) => ({ ...base, groups: [shape([0, 0])] }),
      },
      {
        name: `aliases`,
        enters: [`path aliases`],
        build: (base) => ({
          ...base,
          groups: [shape([0, 1]), shape([0], false, 2)],
        }),
      },
      {
        name: `directory link`,
        enters: [`directory-link aliases`],
        build: (base) => ({
          ...base,
          groups: [shape([0, 1]), shape([0], false, 4)],
        }),
      },
      {
        name: `inline`,
        enters: [`inline values`],
        build: (base) => ({ ...base, groups: [shape([0, 1], true)] }),
      },
      {
        name: `equals`,
        enters: [`equals in a filename`],
        build: (base) => ({ ...base, groups: [shape([3], true)] }),
      },
      {
        name: `spaces`,
        enters: [`spaces in a filename`],
        build: (base) => ({ ...base, groups: [shape([2])] }),
      },
      ...[
        [1, `dot-relative path`],
        [3, `absolute path`],
      ].map(([spelling, state]) => ({
        name: state,
        enters: [state],
        build: (base) => ({ ...base, groups: [shape([0], false, spelling)] }),
      })),
    ],
  },
  timeout: 2000,
  model: selectionModel,
  reached,
  driver,
  check: selectionCheck,
  calibrations: [
    {
      name: `last source only`,
      history: { constructed: `comma` },
      law: `all source files once`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...row.value, sources: row.value.sources.slice(-1) },
        })),
    },
    {
      name: `duplicate source`,
      history: { constructed: `comma` },
      law: `all source files once`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            sources: [...row.value.sources, row.value.sources[0]],
          },
        })),
    },
  ],
})

oracleProperty({
  id: `oracle-gaps.source-validation`,
  law: {
    statement: `For every invocation with a missing source value or a source that is absent, a directory, outside the package or empty, parsing refuses it even when a later occurrence supplies valid files. Its cause explicitly identifies an empty source value.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: every supplied path is validated and a later valid path cannot hide an earlier invalid one; docs/decisions/source-arguments.md. The standard-argument-parser decision requires clear errors for malformed commands. Existing args.mjs usage requires source files inside the package and a value for valued options.`,
    limits: `One invalid occurrence among one to four valid groups; the same bounded source-name grammar as source-selection. Refusal formatting and exit 2 remain covered by the existing static CLI oracle.`,
  },
  owns: [`oracle-gaps/args.mjs#parseArgs`],
  histories: {
    arbitrary: invalidHistories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: invalidKinds,
    constructed: invalidKinds.map((fault) => ({
      name:
        fault === `missing final value`
          ? `missing final source value`
          : `invalid ${fault} before a valid source`,
      enters: [fault],
      build: (base) => ({ ...base, fault, position: 0, groups: [shape([1])] }),
    })),
  },
  timeout: 2000,
  model: refusalModel,
  reached: ({ fault }) => [fault],
  driver,
  check: (plan, trace, expected) => {
    const empty = plan.fault === `empty` || plan.fault.startsWith(`empty `)
    const facts = trace.map((row) => {
      const { message, ...value } = row.value
      return {
        ...row,
        value: {
          ...value,
          identifiesEmpty:
            !empty || /\bempty\b|--source\s+["']{2}/i.test(message ?? ``),
        },
      }
    })
    return (
      differs(`selection`, `every source is valid`, facts, [
        { checkpoint: `selection`, value: expected },
      ]) ?? pass
    )
  },
  calibrations: [
    {
      name: `empty source has no name`,
      history: { constructed: `invalid empty before a valid source` },
      law: `every source is valid`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: {
            ...row.value,
            message: `--source  is not a file of the package`,
          },
        })),
    },
    {
      name: `invalid source accepted`,
      history: { constructed: `invalid missing before a valid source` },
      law: `every source is valid`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { kind: `accepted`, sources: [`src/b.ts`] },
        })),
    },
  ],
})
