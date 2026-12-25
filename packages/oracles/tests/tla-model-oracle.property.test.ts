/**
 * The TLA adapter owes an observation only when one complete model path
 * permits it. This oracle owns the prepared graph's prediction and check,
 * independently enumerating whole paths instead of following a frontier.
 *
 * ```ts
 * model.predict(['choose', 'finish']) // → predictions from the specification
 * model.check(plan, legalTrace, expected) // → pass for any allowed path
 * model.check(plan, mixedPaths, expected) // → violation at the first impossible observation
 * model.predict(['disabled']) // → throws: the history has no model path
 * ```
 *
 * Two paths can show the same value and still owe different later values.
 * Keeping only the visible value would let a trace switch paths halfway
 * through. The state identity preserves the allowed continuations.
 *
 * For every graph and action history, prediction uses only the graph and
 * history, and fails when an action has no possible successor. For every
 * recorded trace, the check accepts exactly the complete traces admitted
 * by at least one path, reporting an earlier wrong observation before a
 * missing suffix. It compares checkpoint names as well as values. These
 * are the native-model contract approved by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-23, and oracleProperty's prefix contract.
 *
 * The grammar varies three-state transition relations, visible values,
 * initial states, action sequences, and trace corruptions. Every relation
 * is reconstructed from a bit mask; zero admits no successor. The model
 * expands complete paths and compares their observation prefixes. The
 * driver calls the adapter and records predictions or verdicts as data.
 * Calibrations plant an accepted wrong trace and a rejected legal trace.
 *
 * Limits: three states, two action signatures, at most four actions; the
 * separate preparation oracle judges the model checker's wiring and bounds.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { modelFromTlaGraph } from '../src/oracle-tla.js'
import type { Observation } from '../src/index.js'
import type { TlaGraph } from '../src/oracle-tla.js'

type History = {
  initial: number
  rows: Array<{ a: number; b: number }>
  values: Array<number>
  actions: Array<`a` | `b`>
}

const grammar: fc.Arbitrary<History> = fc.record({
  initial: fc.integer({ min: 1, max: 7 }),
  rows: fc.array(
    fc.record({
      a: fc.integer({ min: 0, max: 7 }),
      b: fc.integer({ min: 0, max: 7 }),
    }),
    { minLength: 3, maxLength: 3 },
  ),
  values: fc.array(fc.integer({ min: -1, max: 1 }), {
    minLength: 3,
    maxLength: 3,
  }),
  actions: fc.array(fc.constantFrom(`a` as const, `b` as const), {
    maxLength: 4,
  }),
})

// Full paths retain the state identities, including states with equal values.
function allowedPaths(history: History): Array<Array<number>> | undefined {
  let paths = [0, 1, 2]
    .filter((state) => (history.initial & (1 << state)) !== 0)
    .map((state) => [state])
  for (const action of history.actions) {
    const extended: Array<Array<number>> = []
    for (const path of paths)
      for (let to = 0; to < 3; to++)
        if ((history.rows[path[path.length - 1]!]![action] & (1 << to)) !== 0)
          extended.push([...path, to])
    if (extended.length === 0) return undefined
    paths = extended
  }
  return paths.map((path) =>
    path.slice(1).map((state) => history.values[state]!),
  )
}

const checkpoint = (_action: string, index: number) => `step ${index}`
const traceOf = (values: ReadonlyArray<number>): Array<Observation> =>
  values.map((value, index) => ({ checkpoint: `step ${index}`, value }))

// Every legal trace, plus each value/checkpoint corruption and missing suffix.
function candidateTraces(
  paths: Array<Array<number>>,
): Array<Array<Observation>> {
  const traces = paths.map(traceOf)
  const base = traces[0]!
  for (let at = 0; at < base.length; at++) {
    for (const value of [-1, 0, 1, 2])
      traces.push(
        base.map((entry, i) => (i === at ? { ...entry, value } : entry)),
      )
    traces.push(
      base.map((entry, i) =>
        i === at ? { ...entry, checkpoint: `wrong checkpoint` } : entry,
      ),
      base.slice(0, at),
    )
  }
  traces.push([...base, { checkpoint: `extra`, value: 0 }])
  return traces
}

function expectedVerdicts(history: History) {
  const paths = allowedPaths(history)
  if (paths === undefined) {
    const at = history.actions.findIndex(
      (_action, index) =>
        allowedPaths({
          ...history,
          actions: history.actions.slice(0, index + 1),
        }) === undefined,
    )
    return `TLA model: action ${JSON.stringify(history.actions[at])} has no successor at step ${at}; the history is outside the model`
  }
  return candidateTraces(paths).map((trace) => {
    // A prefix that no complete path admits decides before completeness does.
    for (
      let at = 0;
      at < Math.min(trace.length, history.actions.length);
      at++
    ) {
      const seen = trace[at]!
      if (seen.checkpoint !== `step ${at}`)
        return {
          kind: `violation`,
          checkpoint: seen.checkpoint,
          law: `TLA trace`,
          actual: seen.checkpoint,
          expected: `step ${at}`,
        }
      const allowed = allowedPaths({
        ...history,
        actions: history.actions.slice(0, at + 1),
      })!
        .filter((path) =>
          trace.slice(0, at).every((entry, i) => entry.value === path[i]),
        )
        .map((path) => path[at]!)
      if (!allowed.includes(seen.value as number))
        return {
          kind: `violation`,
          checkpoint: seen.checkpoint,
          law: `TLA trace`,
          actual: seen.value,
          expected: [...new Set(allowed)].sort(),
        }
    }
    return trace.length === history.actions.length
      ? { kind: `pass` }
      : {
          kind: `violation`,
          checkpoint: `trace length`,
          law: `TLA trace`,
          actual: trace.length,
          expected: history.actions.length,
        }
  })
}

function graphOf(history: History): TlaGraph {
  return {
    initial: [0, 1, 2]
      .filter((state) => (history.initial & (1 << state)) !== 0)
      .map(String),
    states: history.values.map((value, state) => ({
      id: String(state),
      value: { visible: String(value) },
    })),
    transitions: history.rows.flatMap((row, from) =>
      ([`a`, `b`] as const).flatMap((action) =>
        [0, 1, 2]
          .filter((to) => (row[action] & (1 << to)) !== 0)
          .map((to) => ({ from: String(from), to: String(to), action })),
      ),
    ),
  }
}

function driveAdapter(
  history: History,
  observe: (name: string, value: unknown) => void,
) {
  try {
    const model = modelFromTlaGraph(graphOf(history), {
      actions: (plan: Array<string>) => plan,
      checkpoint,
      project: (state) => Number(state.visible),
      law: `TLA trace`,
    })
    let expected: ReturnType<typeof model.predict>
    try {
      expected = model.predict(history.actions)
    } catch (error) {
      observe(`verdicts`, (error as Error).message)
      return
    }
    const paths = allowedPaths(history)
    if (paths === undefined) {
      observe(`verdicts`, `predicted an invalid history`)
      return
    }
    observe(
      `verdicts`,
      candidateTraces(paths).map((trace) => {
        const verdict = model.check(history.actions, trace, expected)
        return verdict.kind === `pass`
          ? { kind: `pass` }
          : {
              kind: `violation`,
              checkpoint: verdict.checkpoint,
              law: verdict.law,
              actual: verdict.values?.actual,
              expected: Array.isArray(verdict.values?.expected)
                ? [...new Set(verdict.values.expected)].sort()
                : verdict.values?.expected,
            }
      }),
    )
  } catch {
    observe(`verdicts`, `adapter threw`)
  }
}

const correlated: History = {
  initial: 1,
  rows: [
    { a: 6, b: 1 },
    { a: 2, b: 2 },
    { a: 4, b: 4 },
  ],
  values: [0, -1, 1],
  actions: [`a`, `b`],
}

oracleProperty({
  id: `tla-model.paths`,
  owns: [`src/oracle-tla.ts`],
  law: {
    statement: `For every prepared TLA graph and history, prediction follows only named model actions; its check accepts exactly complete observations belonging to one allowed path and reports the first impossible checkpoint before trace completeness.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: adopt the proposed native TLA model adapter; oracleProperty's prefix contract in src/oracle-property.ts.`,
    limits: `Three states, two actions, at most four actions, integer projections; preparation is judged separately.`,
  },
  histories: {
    arbitrary: grammar,
    runs: 100,
    fixedSeeds: [20261223],
    states: [`correlated paths`, `empty history`, `disabled action`],
    constructed: [
      {
        name: `correlated paths`,
        enters: [`correlated paths`],
        build: (): History => correlated,
      },
      {
        name: `empty history`,
        enters: [`empty history`],
        build: (base): History => ({ ...base, actions: [] }),
      },
      {
        name: `disabled action`,
        enters: [`disabled action`],
        build: (base): History => ({
          ...base,
          rows: [
            { a: 0, b: 0 },
            { a: 0, b: 0 },
            { a: 0, b: 0 },
          ],
          actions: [`a`],
        }),
      },
    ],
  },
  model: expectedVerdicts,
  reached: (history) => [
    ...(JSON.stringify(history) === JSON.stringify(correlated)
      ? [`correlated paths`]
      : []),
    ...(history.actions.length === 0 ? [`empty history`] : []),
    ...(allowedPaths(history) === undefined ? [`disabled action`] : []),
  ],
  driver: driveAdapter,
  check: (_plan, trace, expected) =>
    differs(`verdicts`, `TLA paths`, trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: `an impossible observation accepted`,
      law: `TLA paths`,
      history: { constructed: `correlated paths` },
      corrupt: () => [{ checkpoint: `verdicts`, value: [{ kind: `pass` }] }],
    },
  ],
})
