/**
 * Framework feedback files share one grammar, model and check. This oracle
 * owns selectFrameworkPartition: the split preserves every authored history,
 * its bound calibrations and required states, while bounding each file's
 * authored history count by its share of the complete suite.
 *
 * ```ts
 * selectFrameworkPartition(source, 0, 2) // → one bounded share of the histories and their calibrations
 * selectFrameworkPartition(source, 1, 2) // → the rest, with no loss or duplication
 * selectFrameworkPartition(source, 0, 0) // → rejects an invalid split
 * ```
 * For every valid split, every history and calibration belongs to exactly
 * one file, each bound calibration shares its selected history's file,
 * every formerly required state stays required somewhere, and no file
 * holds more than ceil(total/parts) histories of either kind. Required and
 * measured states remain declared in every file. Invalid indices, orphaned
 * required states, undeclared construction states and missing calibration
 * targets reject the split. Authority: AGENTS.md's fast feedback requirement
 * and Kyle Mathews (GitHub KyleAMathews), 2026-12-22: repair the framework
 * without dropping histories or narrowing ownership.
 *
 * The grammar varies empty and populated lists, overlapping states,
 * selected and unbound calibrations, split sizes and malformed neighbors.
 * The driver records every partition or thrown error. The check judges the
 * union, bounds and co-location relations without predicting the allocation
 * algorithm. A missing history is the calibration's named wrong answer.
 * Limits: up to six constructions and fixed histories, three state names,
 * eight calibrations and one to five files. Nonfinite and fractional indices
 * and counts are rejection witnesses. Runtime durations are measured on the
 * real receiving files; this law enforces the deterministic work allocation.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { selectFrameworkPartition } from './oracle-property-self-oracle-partition.mjs'

type History = {
  built: Array<Array<number>>
  fixed: number
  bindings: Array<{ kind: `unbound` | `constructed` | `fixed`; at: number }>
  parts: number
  bad: `none` | `index` | `end` | `count` | `orphan` | `undeclared` | `binding`
  invalid: number
}
const arbitrary = fc.record({
  built: fc.array(fc.uniqueArray(fc.integer({ min: 0, max: 2 })), {
    maxLength: 6,
  }),
  fixed: fc.integer({ min: 0, max: 6 }),
  bindings: fc.array(
    fc.record({
      kind: fc.constantFrom(
        `unbound` as const,
        `constructed` as const,
        `fixed` as const,
      ),
      at: fc.integer({ min: 0, max: 7 }),
    }),
    { maxLength: 8 },
  ),
  parts: fc.integer({ min: 1, max: 5 }),
  bad: fc.constantFrom(
    `none` as const,
    `index` as const,
    `end` as const,
    `count` as const,
    `orphan` as const,
    `undeclared` as const,
    `binding` as const,
  ),
  invalid: fc.constantFrom(-1, NaN, Infinity, -Infinity, 0.5),
})
const sourceOf = (h: History) => {
  const constructed = h.built.map((enters, at) => ({
    name: `c${at}`,
    enters: enters.map(String),
  }))
  const fixed = Array.from({ length: h.fixed }, (_, at) => ({ name: `f${at}` }))
  const states = [...new Set(constructed.flatMap(({ enters }) => enters))]
  const measured = [`0`, `1`, `2`].filter((state) => !states.includes(state))
  const calibrations = h.bindings.map(({ kind, at }) => {
    const selected = kind === `constructed` ? constructed : fixed
    return kind === `unbound` || selected.length === 0
      ? {}
      : { history: { [kind]: selected[at % selected.length]!.name } }
  })
  if (h.bad === `orphan`) states.push(`orphan`)
  if (h.bad === `undeclared`)
    constructed.push({ name: `undeclared`, enters: [`undeclared`] })
  if (h.bad === `binding`) calibrations.push({ history: { fixed: `absent` } })
  return { constructed, fixed, states, measured, calibrations }
}
type Source = ReturnType<typeof sourceOf>
type Part = ReturnType<typeof selectFrameworkPartition>
type Seen = { parts: Array<Part>; error?: string }
const clean: History = {
  built: [[0], [1], [0, 2]],
  fixed: 3,
  bindings: [
    { kind: `constructed`, at: 0 },
    { kind: `fixed`, at: 1 },
    { kind: `unbound`, at: 0 },
  ],
  parts: 2,
  bad: `none`,
  invalid: -1,
}
oracleProperty({
  id: `self-oracle.partition`,
  law: {
    statement: `For every framework split, histories, calibrations and required states are preserved, bound selectors stay co-located, and each file holds at most ceil(total/parts) histories of each kind; invalid splits reject.`,
    authority: `AGENTS.md fast feedback and no-weakened-oracle requirements; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: repair the self-oracle framework.`,
    limits: `Up to six constructions/fixed histories, three state names, eight calibrations and five partitions; finite malformed and nonfinite/fractional index/count witnesses. This is a work allocation bound, not an elapsed-time assertion.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261222],
    states: [`valid`, `invalid`, `selected`, `empty`],
    constructed: [
      {
        name: `valid selected`,
        enters: [`valid`, `selected`],
        build: (): History => clean,
      },
      {
        name: `empty`,
        enters: [`valid`, `empty`],
        build: (base: History): History => ({
          ...base,
          built: [],
          fixed: 0,
          bindings: [],
          bad: `none`,
        }),
      },
      {
        name: `invalid`,
        enters: [`invalid`],
        build: (base: History): History => ({ ...base, bad: `index` }),
      },
    ],
    fixed: ([`end`, `count`, `orphan`, `undeclared`, `binding`] as const).map(
      (bad) => ({ name: `reject ${bad}`, history: { ...clean, bad } }),
    ),
  },
  model: (history): { source: Source; valid: boolean } => ({
    source: sourceOf(history),
    valid: history.bad === `none`,
  }),
  reached: (h) => [
    h.bad === `none` ? `valid` : `invalid`,
    ...(h.bad === `none` && h.bindings.length ? [`selected`] : []),
    ...(h.bad === `none` && h.built.length === 0 && h.fixed === 0
      ? [`empty`]
      : []),
  ],
  driver: (history, observe) => {
    const parts: Array<Part> = []
    try {
      const source = sourceOf(history)
      const count = history.bad === `count` ? history.invalid : history.parts
      for (let part = 0; part < history.parts; part++)
        parts.push(
          selectFrameworkPartition(
            source,
            history.bad === `index`
              ? history.invalid
              : history.bad === `end`
                ? history.parts
                : part,
            count,
          ),
        )
      observe(`partitioned`, { parts } satisfies Seen)
    } catch (error) {
      observe(`partitioned`, { parts, error: String(error) } satisfies Seen)
    }
  },
  check: (history, trace, { source, valid }) => {
    const seen = trace.find(({ checkpoint }) => checkpoint === `partitioned`)
      ?.value as Seen | undefined
    const fail = (text: string) =>
      violation(`partitioned`, text, `feedback partition`)
    if (!seen) return fail(`no allocation observation`)
    if (!valid)
      return seen.error === undefined ? fail(`invalid split accepted`) : pass
    if (seen.error || seen.parts.length !== history.parts)
      return fail(`valid split did not complete`)
    if (
      seen.parts.some((value) => {
        const part = value as Partial<Part> | undefined
        return (
          part === undefined ||
          !(
            [
              `constructed`,
              `fixed`,
              `calibrations`,
              `states`,
              `measured`,
            ] as const
          ).every((field) => Array.isArray(part[field]))
        )
      })
    )
      return fail(`malformed partition result`)
    for (const field of [`constructed`, `fixed`, `calibrations`] as const) {
      const indices = seen.parts
        .flatMap((part) => part[field])
        .sort((a, b) => a - b)
      if (
        JSON.stringify(indices) !==
        JSON.stringify(source[field].map((_, index) => index))
      )
        return fail(`${field} lost or duplicated`)
    }
    for (const part of seen.parts) {
      if (
        part.constructed.length >
          Math.ceil(source.constructed.length / history.parts) ||
        part.fixed.length > Math.ceil(source.fixed.length / history.parts)
      )
        return fail(`file exceeds its history budget`)
      for (const index of part.calibrations) {
        const binding = source.calibrations[index]!.history
        if (
          binding &&
          ![
            ...part.constructed.map(
              (at: number) => source.constructed[at]!.name,
            ),
            ...part.fixed.map((at: number) => source.fixed[at]!.name),
          ].some((name) => Object.values(binding).includes(name))
        )
          return fail(`calibration separated from its selected history`)
      }
      const declared = [...part.states, ...part.measured].sort()
      if (
        JSON.stringify(declared) !==
        JSON.stringify([...source.states, ...source.measured].sort())
      )
        return fail(`declaration lost or duplicated`)
      const required = new Set(
        part.constructed.flatMap(
          (at: number) => source.constructed[at]!.enters,
        ),
      )
      if (
        part.states.some((state: string) => !required.has(state)) ||
        [...required].some((state) => !part.states.includes(state))
      )
        return fail(`required state separated from its construction`)
    }
    if (
      source.states.some(
        (state) => !seen.parts.some((part) => part.states.includes(state)),
      )
    )
      return fail(`required state no longer required`)
    return pass
  },
  calibrations: [
    {
      name: `reject lost history`,
      history: { constructed: `valid selected` },
      law: `feedback partition`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        const seen = altered.find(
          ({ checkpoint }) => checkpoint === `partitioned`,
        )!.value as Seen
        seen.parts[0]!.constructed.pop()
        return altered
      },
    },
  ],
  owns: [
    `tests/oracle-property-self-oracle-partition.mjs#selectFrameworkPartition`,
  ],
})
