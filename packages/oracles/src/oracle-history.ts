import type { Verdict } from './oracle-property.js'

/** A driver's optional labels for the calls it makes during a history. */
export type OraclePhase =
  `setup` | `action` | `observation` | `continuation` | `cleanup`

export interface HistoryLocation {
  property: string
  source: `generated` | `constructed` | `fixed` | `enumerated`
  unit: string
  /** Zero-based draw in a campaign, or position in the fixed or enumerated list. */
  index: number
  /** A campaign draw replays in this random unit with this seed and path `index`. */
  replayUnit?: string
  seed?: number
}

type HistoryRun = () => Promise<{ verdict: Verdict; reached: Set<string> }>

declare global {
  // The gap report can scope a history across awaits, up to its test's abort.
  var __oracleHistory:
    | ((
        meta: HistoryLocation,
        run: HistoryRun,
        signal: AbortSignal,
      ) => ReturnType<HistoryRun>)
    | undefined
  var __oraclePhase:
    (<T>(phase: OraclePhase | `driver`, run: () => T) => T) | undefined
}

function withPhase<T>(phase: OraclePhase | `driver`, run: () => T): T {
  const hook = globalThis.__oraclePhase
  // A callback returning undefined still ran.
  return hook ? hook(phase, run) : run()
}

/**
 * Label the work a driver does for `oracle-gaps --explain-coverage`.
 * Returns the callback's own result, including a promise or undefined.
 * Bracket the read itself, e.g. `observe('size', oraclePhase('observation', () => cache.size))`.
 */
export function oraclePhase<T>(phase: OraclePhase, run: () => T): T {
  return withPhase(phase, run)
}

// Execute the whole history in one async scope. Only the driver
// belongs to the driver phase. Resolving and judging are outside it.
export function runHistory<TArgs extends Array<unknown>, TResult>(
  location: HistoryLocation,
  signal: AbortSignal,
  driver: (...args: TArgs) => TResult,
  evaluate: (drive: (...args: TArgs) => TResult) => ReturnType<HistoryRun>,
): ReturnType<HistoryRun> {
  const capture = globalThis.__oracleHistory
  if (!capture) return evaluate(driver)
  return capture(
    location,
    () => evaluate((...args) => withPhase(`driver`, () => driver(...args))),
    signal,
  )
}
