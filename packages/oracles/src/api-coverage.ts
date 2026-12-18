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
  // V8 names a class-field arrow `Class.field`: it ran under its last segment.
  const ran = new Set<string>()
  for (const name of input.ranFunctions) {
    ran.add(name)
    ran.add(name.slice(name.lastIndexOf(`.`) + 1))
  }
  const measured = input.apis
    .filter((api) =>
      api.kind === `value`
        ? input.referencedNames.has(api.name)
        : api.runNames.some((n) => ran.has(n)),
    )
    .map((api) => `api:${api.name}`)
  return reconcileBenchmarkCoverage(
    input.apis.map((api) => `api:${api.name}`),
    { swept: measured, deferred: input.deferred },
  )
}

const byName = (a: string, z: string): number => a.localeCompare(z)

/**
 * Each export of a module namespace as an API, by its runtime value: a
 * function runs under its own name (its export name when anonymous) and, for
 * a class, its prototype methods' names; an object with function members
 * runs under those members' names; anything else is a value.
 */
export function describeApiSurface(
  exports: Readonly<Record<string, unknown>>,
): Array<ApiSurfaceEntry> {
  const entries = Object.entries(exports).map(([name, value]) => {
    if (typeof value === `function`) {
      const methods = Object.getOwnPropertyNames(value.prototype ?? {})
        .filter(
          (m) =>
            m !== `constructor` &&
            // A name from getOwnPropertyNames always has a descriptor.
            typeof Object.getOwnPropertyDescriptor(value.prototype, m)!
              .value === `function`,
        )
        .sort(byName)
      return {
        name,
        kind: `function` as const,
        // A bound function (`f.bind(x)`) runs as its target.
        runNames: [value.name.replace(/^(?:bound )+/, ``) || name, ...methods],
      }
    }
    if (typeof value === `object` && value !== null) {
      const members = Object.entries(value)
        .filter(([, v]) => typeof v === `function`)
        .map(([k, v]) => (v as { name?: string }).name || k)
        .sort(byName)
      if (members.length > 0) {
        return { name, kind: `object` as const, runNames: members }
      }
    }
    return { name, kind: `value` as const, runNames: [] }
  })
  return entries.sort((a, z) => byName(a.name, z.name))
}
