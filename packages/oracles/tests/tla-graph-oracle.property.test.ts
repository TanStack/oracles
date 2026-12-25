/**
 * A prepared graph preserves the model checker's states and action signatures,
 * and publishes nothing after an incomplete or failed search. This oracle
 * owns createTlaGraphCollector, the pure boundary between the checker and model.
 *
 * ```ts
 * collector.finish(success) // → all visited states and labeled transitions
 * collector.finish(violation) // → throws, naming the failed obligation
 * collector.stateGraph.addStep(from, to, undefined) // → throws: no action mapping
 * ```
 *
 * For every sequence of checker callbacks, collection keeps state identities,
 * their readable ALIAS (or raw record), and every labeled transition; an
 * exceeded bound, unlabeled step, failed check, or empty initial set rejects
 * preparation. This is the native-model contract adopted by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-23. Error messages identify the failed bound
 * or checker obligation so a setup error is distinguishable from a law failure.
 *
 * The histories enumerate callback boundaries and failure results. Their
 * expected graph is a direct declaration of the complete relation, rather
 * than the collector's evolving maps. The driver invokes the actual callbacks
 * and records the returned graph or error message. A calibration drops a
 * complete graph. A separate oracle exercises compilation and file loading.
 *
 * Limits: three integer states and a finite callback protocol; checks are
 * synchronous and finish within the runner's five-second feedback budget.
 */
import { differs, oracleProperty, pass } from '../src/index.js'
import { createTlaGraphCollector } from '../src/oracle-tla-prepare.js'

type History = {
  stateBudget: number
  stepBudget: number
  alias: boolean
  empty: boolean
  labeled: boolean
  result: {
    status: string
    queuedStates?: number
    violation?: { name: string }
    failure?: { message: string }
  }
}
const base: History = {
  stateBudget: 3,
  stepBudget: 3,
  alias: false,
  empty: false,
  labeled: true,
  result: { status: `success`, queuedStates: 0 },
}
const histories: Array<History> = [
  base,
  { ...base, alias: true },
  { ...base, stateBudget: 2 },
  { ...base, stepBudget: 2 },
  { ...base, empty: true },
  { ...base, labeled: false },
  {
    ...base,
    result: { status: `invariant-violation`, violation: { name: `Bounded` } },
  },
  {
    ...base,
    result: { status: `error`, failure: { message: `division by zero` } },
  },
  { ...base, result: { status: `deadlock` } },
  { ...base, result: { status: `success`, queuedStates: 1 } },
]

function expectedGraph(history: History) {
  if (history.empty) return `TLA model: the specification has no initial states`
  if (!history.labeled)
    return `TLA model: an unlabeled transition cannot be mapped to a history action`
  if (history.stateBudget < 3)
    return `TLA model: exceeded maxStates (${history.stateBudget})`
  if (history.stepBudget < 3)
    return `TLA model: exceeded maxTransitions (${history.stepBudget})`
  if (history.result.status !== `success`) {
    const detail =
      history.result.violation === undefined
        ? history.result.failure === undefined
          ? `model evaluation failed`
          : history.result.failure.message
        : history.result.violation.name
    return `TLA model: preparation failed (${history.result.status}): ${detail}`
  }
  if (history.result.queuedStates !== 0)
    return `TLA model: preparation stopped with unexplored states (${history.result.queuedStates})`
  const states = [0, 1, 2].map((id) => ({
    id: String(id),
    value: { count: String(id + (history.alias ? 10 : 0)) },
  }))
  return {
    graph: {
      initial: [`0`],
      states,
      transitions: [
        { from: `0`, to: `1`, action: `Put(1)` },
        { from: `1`, to: `2`, action: `Put(2)` },
        { from: `2`, to: `0`, action: `Reset` },
      ],
    },
    statistics: { states: 3, transitions: 3 },
  }
}

oracleProperty({
  id: `tla-model.graph-collection`,
  owns: [`src/oracle-tla-prepare.js#createTlaGraphCollector`],
  law: {
    statement: `For every finite checker callback history, graph collection preserves state identities, readable values and action signatures, and rejects incomplete or failed preparation with its cause.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: adopt the native TLA model adapter with explicit mappings and completed bounded searches.`,
    limits: `Three states, three transitions; checker callbacks are a trusted input protocol.`,
  },
  histories,
  timeout: 5000,
  model: expectedGraph,
  driver: (history, observe) => {
    try {
      const collector = createTlaGraphCollector({
        maxStates: history.stateBudget,
        maxTransitions: history.stepBudget,
      })
      const state = (id: number) => ({
        fingerprint: BigInt(id),
        getRecord: () => ({ count: id }),
        getAlias: () => (history.alias ? { count: id + 10 } : undefined),
      })
      if (!history.empty) {
        collector.stateGraph.addInitialState(state(0))
        for (const [from, to, signature] of [
          [0, 1, `Put(1)`],
          [1, 2, `Put(2)`],
          [2, 0, `Reset`],
        ] as const)
          collector.stateGraph.addStep(
            state(from),
            state(to),
            history.labeled ? { signature } : undefined,
          )
      }
      observe(`graph`, collector.finish(history.result))
    } catch (error) {
      observe(`graph`, (error as Error).message)
    }
  },
  check: (_history, trace, expected) =>
    differs(`graph`, `TLA graph`, trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: `a complete graph dropped`,
      law: `TLA graph`,
      history: { enumerated: 0 },
      corrupt: () => [{ checkpoint: `graph`, value: undefined }],
    },
  ],
})
