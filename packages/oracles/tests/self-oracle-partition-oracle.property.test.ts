/**
 * Framework feedback files share one grammar, model and check. This oracle
 * owns selectFrameworkPartition: the split preserves every authored history,
 * its bound calibrations and required states, while assigning the existing
 * generated run budget to exactly one share.
 *
 * ```ts
 * selectFrameworkPartition(source, 0, 2) // → one bounded share of the histories and their calibrations
 * selectFrameworkPartition(source, 1, 2) // → the rest, with no loss or duplication
 * selectFrameworkPartition(source, 0, 0) // → rejects an invalid split
 * ```
 * For every valid split, every history and calibration belongs to exactly
 * one file, each bound calibration shares its selected history's file,
 * every formerly required state stays required somewhere, and the original
 * generated run budget occurs once across the suite. Required and
 * measured states remain declared in every file. Invalid indices, orphaned
 * required states, undeclared construction states and missing calibration
 * targets reject the split. Decision by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-22: Run every authored history and calibration exactly once,
 * preserve required-state coverage and bound calibration selection, run the
 * existing generated seeds/runs/base budgets once across the whole suite,
 * and compile unchanged source once per real Vitest session.
 *
 * The grammar varies empty and populated lists, overlapping states,
 * selected and unbound calibrations, split sizes and malformed neighbors.
 * The driver records every partition or thrown error. The check judges the
 * union, total budget and co-location relations without predicting the allocation
 * algorithm. A missing history is the calibration's named wrong answer.
 * Limits: up to six constructions and fixed histories, three state names,
 * eight calibrations and one to five files. Nonfinite and fractional indices
 * and counts are rejection witnesses. Runtime durations are measured on the
 * real receiving files; this law enforces the deterministic work allocation.
 */
import fc from 'fast-check'
import { differs, pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { partitionFrameworkOptions } from './oracle-property-self-oracle-partition.mjs'

type History = {
  built: Array<Array<number>>
  fixed: number
  bindings: Array<{ kind: `unbound` | `constructed` | `fixed`; at: number }>
  parts: number
  runs: number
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
  runs: fc.integer({ min: 0, max: 6 }),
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
  const calibrations = h.bindings.map(({ kind, at }, index) => {
    const selected = kind === `constructed` ? constructed : fixed
    return kind === `unbound` || selected.length === 0
      ? { name: `calibration-${index}` }
      : {
          name: `calibration-${index}`,
          history: { [kind]: selected[at % selected.length]!.name },
        }
  })
  if (h.bad === `orphan`) states.push(`orphan`)
  if (h.bad === `undeclared`)
    constructed.push({ name: `undeclared`, enters: [`undeclared`] })
  if (h.bad === `binding`)
    calibrations.push({ name: `absent`, history: { fixed: `absent` } })
  return { constructed, fixed, states, measured, calibrations, runs: h.runs }
}
type Source = ReturnType<typeof sourceOf>
type Part = {
  constructed: Array<number>
  fixed: Array<number>
  calibrations: Array<number>
  states: Array<string>
  measured: Array<string>
  runs: number
}
type Seen = {
  parts: Array<Part>
  forwarded: Array<unknown>
  definitions: Array<unknown>
  error?: string
}
const clean: History = {
  built: [[0], [1], [0, 2]],
  fixed: 3,
  bindings: [
    { kind: `constructed`, at: 0 },
    { kind: `fixed`, at: 1 },
    { kind: `unbound`, at: 0 },
  ],
  parts: 2,
  runs: 3,
  bad: `none`,
  invalid: -1,
}
oracleProperty({
  id: `self-oracle.partition`,
  law: {
    statement: `For every framework split, histories, calibrations and required states are preserved, bound selectors stay co-located, and the original generated run budget occurs once across the whole suite; invalid splits reject.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: Run every authored history and calibration exactly once, preserve required-state coverage and bound calibration selection, run the existing generated seeds/runs/base budgets once across the whole suite, and compile unchanged source once per real Vitest session.`,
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
    const forwarded: Array<unknown> = []
    const definitions: Array<unknown> = []
    try {
      const source = sourceOf(history)
      const count = history.bad === `count` ? history.invalid : history.parts
      for (let part = 0; part < history.parts; part++) {
        const options = {
          id: `example`,
          law: `law`,
          model: `model`,
          driver: `driver`,
          check: `check`,
          opaque: `configuration`,
          histories: {
            ...source,
            arbitrary: `arbitrary`,
            fixedSeeds: [1],
            bases: 1,
            drawnBases: 1,
            states: source.states.map((name) =>
              history.parts % 2 ? { name } : name,
            ),
            measured: source.measured.map((name) =>
              history.parts % 2 ? { name } : name,
            ),
          },
          calibrations: source.calibrations,
        }
        const selected = partitionFrameworkOptions(
          options,
          history.bad === `index`
            ? history.invalid
            : history.bad === `end`
              ? history.parts
              : part,
          count,
        )
        parts.push({
          constructed: selected.histories.constructed.map(
            (item: Source['constructed'][number]) =>
              source.constructed.findIndex(({ name }) => name === item.name),
          ),
          fixed: selected.histories.fixed.map((item: Source['fixed'][number]) =>
            source.fixed.findIndex(({ name }) => name === item.name),
          ),
          calibrations: selected.calibrations.map(
            (item: Source['calibrations'][number]) =>
              source.calibrations.findIndex(({ name }) => name === item.name),
          ),
          states: selected.histories.states,
          measured: selected.histories.measured,
          runs: selected.histories.runs,
        })
        const {
          histories: projected,
          calibrations: _calibrations,
          ...rest
        } = selected
        const {
          constructed: _constructed,
          fixed: _fixed,
          states: _states,
          measured: _measured,
          runs: _runs,
          calibrations: _historyCalibrations,
          ...budget
        } = projected
        forwarded.push({ rest, budget })
        definitions.push({
          constructed: selected.histories.constructed,
          fixed: selected.histories.fixed,
          calibrations: selected.calibrations,
        })
      }
      observe(`partitioned`, { parts, forwarded, definitions } satisfies Seen)
    } catch (error) {
      observe(`partitioned`, {
        parts,
        forwarded,
        definitions,
        error: String(error),
      } satisfies Seen)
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
    const expectedForwarded = {
      rest: {
        id: `example`,
        law: `law`,
        model: `model`,
        driver: `driver`,
        check: `check`,
        opaque: `configuration`,
      },
      budget: {
        arbitrary: `arbitrary`,
        fixedSeeds: [1],
        bases: 1,
        drawnBases: 1,
      },
    }
    if (
      seen.forwarded.length !== history.parts ||
      seen.forwarded.some(
        (value) =>
          differs(
            `partitioned`,
            `feedback partition`,
            value,
            expectedForwarded,
          ) !== undefined,
      )
    )
      return fail(`registration options or authored seed/base budgets changed`)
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
    if (seen.parts.reduce((sum, part) => sum + part.runs, 0) !== source.runs)
      return fail(`generated run budget lost or repeated`)
    for (const [partIndex, part] of seen.parts.entries()) {
      const definitions = {
        constructed: part.constructed.map((index) => source.constructed[index]),
        fixed: part.fixed.map((index) => source.fixed[index]),
        calibrations: part.calibrations.map(
          (index) => source.calibrations[index],
        ),
      }
      if (
        differs(
          `partitioned`,
          `feedback partition`,
          seen.definitions[partIndex],
          definitions,
        )
      )
        return fail(`authored input definitions changed`)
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
      name: `reject repeated generated budget`,
      history: { constructed: `valid selected` },
      law: `feedback partition`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        const seen = altered.find(
          ({ checkpoint }) => checkpoint === `partitioned`,
        )!.value as Seen
        seen.parts[1]!.runs = 3
        return altered
      },
    },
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
    `tests/oracle-property-self-oracle-partition.mjs#partitionFrameworkOptions`,
  ],
})
