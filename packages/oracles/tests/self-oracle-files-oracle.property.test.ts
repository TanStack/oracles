/**
 * Framework files derive their share from the actual file inventory. This
 * oracle owns frameworkFilePartition: every listed file gets one distinct
 * share, independent of inventory order. There is no authored numeric part
 * that can accidentally select another file's histories.
 *
 * ```ts
 * frameworkFilePartition(['b', 'a'], 'a') // → a share in a two-file inventory
 * frameworkFilePartition(['a', 'b'], 'a') // → the same share
 * frameworkFilePartition(['a', 'a'], 'a') // → rejects duplicate files
 * frameworkFilePartition(['a'], 'absent') // → rejects an unlisted file
 * ```
 * For every unique inventory, the assignments form a bijection with its
 * share indices and survive permutation; duplicates and unlisted callers
 * reject. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: run
 * every authored history and calibration exactly once, preserve required
 * state coverage and bound calibration selection, and leave file count as
 * an implementation choice. A duplicate share would silently lose a group.
 *
 * The model knows only the inventory and its size. The driver calls every
 * listed file in both input orders. The check compares the complete index
 * set, sizes and per-file assignments, without choosing a sorting order.
 * Duplicating an assignment calibrates the check. Limits: six file names
 * of at most 80 UTF-16 units; file identities are opaque strings, and this
 * helper performs no filesystem access.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { frameworkFilePartition } from './oracle-property-self-oracle-partition.mjs'

const text = fc
  .array(fc.integer({ min: 0, max: 65535 }), { maxLength: 80 })
  .map(
    (units) => String.fromCharCode(...units),
    (value) => {
      if (typeof value !== `string`) throw new Error(`not a file identity`)
      return value.split(``).map((unit) => unit.charCodeAt(0))
    },
  )
type History = {
  files: Array<string>
  bad: `none` | `unknown` | `duplicate` | `copy`
}
const arbitrary = fc.record({
  files: fc.uniqueArray(text, { maxLength: 6 }),
  bad: fc.constantFrom(`none`, `unknown`, `duplicate`, `copy`),
})
type Row = ReturnType<typeof frameworkFilePartition> & { file: string }
type Seen = { assignments: Array<Array<Row>>; error?: boolean }
oracleProperty({
  id: `self-oracle.files`,
  law: {
    statement: `For every unique framework file inventory, assignments are distinct, complete and independent of inventory order; duplicate files or an unlisted caller reject.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: run every authored history and calibration exactly once, preserve required-state coverage and bound calibration selection; file count is an implementation choice.`,
    limits: `Up to six file identities of at most 80 UTF-16 units; file identities are opaque and this function performs no filesystem access.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261222],
    states: [`valid`, `invalid`],
    constructed: [
      {
        name: `complete inventory`,
        enters: [`valid`],
        build: (): History => ({ files: [`__proto__`, ``, `a`], bad: `none` }),
      },
      {
        name: `empty inventory`,
        enters: [`invalid`],
        build: (): History => ({ files: [], bad: `none` }),
      },
      {
        name: `unknown file`,
        enters: [`invalid`],
        build: (): History => ({ files: [`a`], bad: `unknown` }),
      },
      {
        name: `receiving copy`,
        enters: [`valid`],
        build: (): History => ({ files: [``, `a`], bad: `copy` }),
      },
      {
        name: `literal receiving-shaped name`,
        enters: [`valid`],
        build: (): History => ({
          files: [`.oracle-gaps-4-7-real`, `real`],
          bad: `none`,
        }),
      },
      {
        name: `duplicate files`,
        enters: [`invalid`],
        build: (): History => ({ files: [`a`], bad: `duplicate` }),
      },
    ],
  },
  model: (history) => ({
    valid: [`none`, `copy`].includes(history.bad) && history.files.length > 0,
    count: history.files.length,
  }),
  reached: (history) => [
    [`none`, `copy`].includes(history.bad) && history.files.length > 0
      ? `valid`
      : `invalid`,
  ],
  driver: (history, observe) => {
    const files =
      history.bad === `duplicate`
        ? [history.files[0] ?? ``, history.files[0] ?? ``]
        : history.files
    const targets =
      history.bad === `unknown` || files.length === 0 ? [`!`.repeat(81)] : files
    const assignments: Array<Array<Row>> = []
    try {
      for (const ordered of [files, [...files].reverse()])
        assignments.push(
          targets.map((file) => ({
            file,
            ...frameworkFilePartition(
              ordered,
              history.bad === `copy` ? `.oracle-gaps-42-7-${file}` : file,
            ),
          })),
        )
      observe(`files`, { assignments } satisfies Seen)
    } catch {
      observe(`files`, { assignments, error: true } satisfies Seen)
    }
  },
  check: (_history, trace, expected) => {
    const seen = trace.find(({ checkpoint }) => checkpoint === `files`)
      ?.value as Seen | undefined
    const fail = () =>
      violation(
        `files`,
        `file inventory lost or duplicated an assignment`,
        `file allocation`,
      )
    if (!seen) return fail()
    if (!expected.valid) return seen.error ? pass : fail()
    if (seen.error || seen.assignments.length !== 2) return fail()
    const indices = Array.from({ length: expected.count }, (_, index) => index)
    for (const rows of seen.assignments) {
      if (
        rows.length !== expected.count ||
        rows.some(({ parts }) => parts !== expected.count) ||
        JSON.stringify(rows.map(({ part }) => part).sort((a, b) => a - b)) !==
          JSON.stringify(indices)
      )
        return fail()
    }
    for (const first of seen.assignments[0]!)
      if (
        first.part !==
        seen.assignments[1]!.find(({ file }) => file === first.file)?.part
      )
        return fail()
    return pass
  },
  calibrations: [
    {
      name: `reject duplicate shares`,
      history: { constructed: `complete inventory` },
      law: `file allocation`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        const seen = altered[0]!.value as Seen
        seen.assignments[0]![0]!.part = seen.assignments[0]![1]!.part
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-partition.mjs#frameworkFilePartition`,
  ],
})
