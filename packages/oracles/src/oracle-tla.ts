import { differs, pass, violation } from './oracle-property.js'
import type { Observation, Verdict } from './oracle-property.js'

/** TLA+ text for each public state variable (the ALIAS record for .tla.ts). */
export type TlaState = Readonly<Record<string, string>>

/** A complete, unreduced graph, prepared independently of production. */
export interface TlaGraph {
  initial: ReadonlyArray<string>
  states: ReadonlyArray<{ id: string; value: TlaState }>
  transitions: ReadonlyArray<{ from: string; to: string; action: string }>
}

export interface TlaModelOptions<TPlan, TValue> {
  /** Exact action signatures, such as Increment or Put(1), in execution order. */
  actions: (plan: TPlan) => ReadonlyArray<string>
  /** One production checkpoint after each action. */
  checkpoint: (action: string, index: number) => string
  /** Convert the specification's state to the public observation being judged. */
  project: (state: TlaState) => TValue
  /** The name used by violations and the oracle's calibrations. */
  law: string
}

interface PredictedStep<TValue> {
  checkpoint: string
  transitions: ReadonlyArray<{ from: string; to: string; value: TValue }>
}

export interface TlaPrediction<TValue> {
  initial: ReadonlyArray<string>
  steps: ReadonlyArray<PredictedStep<TValue>>
}

export interface TlaModel<TPlan, TValue> {
  predict: (plan: TPlan) => TlaPrediction<TValue>
  check: (
    plan: TPlan,
    trace: ReadonlyArray<Observation>,
    expected: TlaPrediction<TValue>,
  ) => Verdict
}

/**
 * Preparation supplies a private graph. Prediction never reads production;
 * only the check intersects allowed paths with recorded observations.
 */
export function modelFromTlaGraph<TPlan, TValue>(
  graph: TlaGraph,
  options: TlaModelOptions<TPlan, TValue>,
): TlaModel<TPlan, TValue> {
  const states = new Map(graph.states.map(({ id, value }) => [id, value]))
  const outgoing = new Map<string, Map<string, Array<{ to: string }>>>()
  for (const { from, to, action } of graph.transitions) {
    const actions = outgoing.get(from) ?? new Map()
    const transitions = actions.get(action) ?? []
    transitions.push({ to })
    actions.set(action, transitions)
    outgoing.set(from, actions)
  }
  return {
    predict(plan) {
      let frontier = new Set(graph.initial)
      const steps = options.actions(plan).map((action, index) => {
        const transitions = [...frontier].flatMap((from) =>
          (outgoing.get(from)?.get(action) ?? []).map(({ to }) => ({
            from,
            to,
            value: options.project(states.get(to)!),
          })),
        )
        if (transitions.length === 0)
          throw new Error(
            `TLA model: action ${JSON.stringify(action)} has no successor at step ${index}; the history is outside the model`,
          )
        frontier = new Set(transitions.map(({ to }) => to))
        return { checkpoint: options.checkpoint(action, index), transitions }
      })
      return { initial: graph.initial, steps }
    },
    check(_plan, trace, expected) {
      let frontier = new Set(expected.initial)
      for (
        let at = 0;
        at < Math.min(trace.length, expected.steps.length);
        at++
      ) {
        const seen = trace[at]!
        const step = expected.steps[at]!
        const wrongCheckpoint = differs(
          seen.checkpoint,
          options.law,
          seen.checkpoint,
          step.checkpoint,
        )
        if (wrongCheckpoint) return wrongCheckpoint
        const possible = step.transitions.filter(({ from }) =>
          frontier.has(from),
        )
        const matching = possible.filter(
          ({ value }) =>
            !differs(seen.checkpoint, options.law, seen.value, value),
        )
        if (matching.length === 0)
          return violation(
            seen.checkpoint,
            `no allowed TLA model path permits this observation`,
            options.law,
            {
              actual: seen.value,
              expected: possible.map(({ value }) => value),
            },
          )
        frontier = new Set(matching.map(({ to }) => to))
      }
      return (
        differs(
          `trace length`,
          options.law,
          trace.length,
          expected.steps.length,
        ) ?? pass
      )
    },
  }
}
