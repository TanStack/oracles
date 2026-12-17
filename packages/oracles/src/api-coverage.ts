import { reconcileBenchmarkCoverage } from './benchmark-harvest'
import type { CoverageLedgerResult, DeferredItem } from './benchmark-harvest'

/** One public API and the functions whose running counts as it running. */
export interface ApiSurfaceEntry {
  readonly name: string
  /** `function`: a callable export; `object`: an object or class whose methods are the API; `value`: a symbol, string or number. */
  readonly kind: `function` | `object` | `value`
  /** V8 function names: the function's own, or the methods of an object or class. Empty for a value. */
  readonly runNames: ReadonlyArray<string>
}

export interface ApiCoverageInput {
  readonly apis: ReadonlyArray<ApiSurfaceEntry>
  /** Function names V8 coverage shows ran in the target's scripts. */
  readonly ranFunctions: ReadonlySet<string>
  /** Names the harness source references. */
  readonly referencedNames: ReadonlySet<string>
  /** The agent's deferrals, `api:<name>` with a reason. */
  readonly deferred: ReadonlyArray<DeferredItem>
}

/**
 * The public-API coverage ledger, swept by measurement only: a callable API
 * when one of its functions ran, a value export when the harness names it.
 * Everything else must be deferred with a reason (the fail-closed ledger).
 */
export function attestApiCoverage(
  input: ApiCoverageInput,
): CoverageLedgerResult {
  const measured = input.apis
    .filter((api) =>
      api.kind === `value`
        ? input.referencedNames.has(api.name)
        : api.runNames.some((n) => input.ranFunctions.has(n)),
    )
    .map((api) => `api:${api.name}`)
  return reconcileBenchmarkCoverage(
    input.apis.map((api) => `api:${api.name}`),
    { swept: measured, deferred: input.deferred },
  )
}
