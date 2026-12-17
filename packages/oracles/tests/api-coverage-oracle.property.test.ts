/**
 * Literate oracle for `src/api-coverage.ts`: which public APIs a harness
 * actually exercised.
 *
 * ```ts
 * attestApiCoverage({ apis, ranFunctions, referencedNames, deferred })
 * // → { ok, swept, deferred, silentlyDropped, invalidDeferred }
 * ```
 *
 * The law: a performance run covers the target's public surface, and an
 * agent's word does not count as coverage. An API is swept only by
 * measurement: a callable API (a function, or an object or class whose
 * methods are the API) is swept when V8 coverage shows one of the functions
 * that are that API ran; a value export (a symbol such as `Suspense`, a
 * string, a number) cannot run, so it is swept when the harness references
 * it by name. Every other API must be deferred with a reason. A callable API
 * that is only referenced is not swept. The result is the fail-closed
 * coverage ledger (`reconcileBenchmarkCoverage`, law L-B4): ok exactly when
 * nothing is silently dropped and no deferral has a blank reason.
 *
 * The model restates the rule over generated surfaces; the driver calls the
 * module. Limits: which functions ran, and which names the harness
 * references, are inputs here; the runner measures them (judged end to end
 * by the perf-run oracle).
 */
import fc from 'fast-check'
import { attestApiCoverage } from '../src/api-coverage'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import type { ApiSurfaceEntry } from '../src/api-coverage'
import type { Observation } from '../src/oracle-property'

const AUTHORITY = `Kyle Mathews, 2026-12-17: "We can't let an agent cheat as they're very prone to" and "always validate at the start of a run" (API coverage attested by measurement, not declared); "the general idea is to test public interfaces and what happens when you call them" (2026-12-17); fail-closed coverage ledger law L-B4 approved 2026-12-16T22:18Z`

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// History grammar: a public surface, what ran, what the harness names, and
// what the agent deferred
// ============================================================================

type Kind = ApiSurfaceEntry[`kind`]

interface ApiPlan {
  readonly kind: Kind
  /** How many functions are this API (an object or class: its methods). */
  readonly runNames: 1 | 3
  /** Which of them ran: none, the first, or the last. */
  readonly ran: `none` | `first` | `last`
  readonly referenced: boolean
  readonly deferral: `none` | `reasoned` | `blank`
}

interface SurfacePlan {
  readonly apis: ReadonlyArray<ApiPlan>
  /** A deferral naming no public API (a typo, or a stale id). */
  readonly strayDeferral: boolean
}

const apiArb: fc.Arbitrary<ApiPlan> = fc.record({
  kind: fc.constantFrom<Kind>(`function`, `object`, `value`),
  runNames: fc.constantFrom<1 | 3>(1, 3),
  ran: fc.constantFrom<ApiPlan[`ran`]>(`none`, `first`, `last`),
  referenced: fc.boolean(),
  deferral: fc.constantFrom<ApiPlan[`deferral`]>(
    `none`,
    `none`,
    `reasoned`,
    `blank`,
  ),
})

const surfaceArb: fc.Arbitrary<SurfacePlan> = fc.record({
  apis: fc.array(apiArb, { minLength: 1, maxLength: 8 }),
  strayDeferral: fc.boolean(),
})

/** The functions of API i: a value export has none. */
const runNamesOf = (p: ApiPlan, i: number): Array<string> =>
  p.kind === `value`
    ? []
    : Array.from({ length: p.runNames }, (_, k) => `api${i}fn${k}`)

function inputsOf(plan: SurfacePlan) {
  const apis: Array<ApiSurfaceEntry> = plan.apis.map((p, i) => ({
    name: `api${i}`,
    kind: p.kind,
    runNames: runNamesOf(p, i),
  }))
  const ranFunctions = new Set<string>([`helperThatRan`])
  const referencedNames = new Set<string>([`unrelatedName`])
  const deferred: Array<{ id: string; reason: string }> = []
  plan.apis.forEach((p, i) => {
    const names = runNamesOf(p, i)
    if (p.ran === `first` && names[0]) ranFunctions.add(names[0])
    if (p.ran === `last` && names.at(-1)) ranFunctions.add(names.at(-1)!)
    if (p.referenced) referencedNames.add(`api${i}`)
    if (p.deferral === `reasoned`) {
      deferred.push({ id: `api:api${i}`, reason: `covered by the browser run` })
    }
    if (p.deferral === `blank`)
      deferred.push({ id: `api:api${i}`, reason: ` ` })
  })
  if (plan.strayDeferral) {
    deferred.push({ id: `api:noSuchApi`, reason: `renamed upstream` })
  }
  return { apis, ranFunctions, referencedNames, deferred }
}

// ============================================================================
// Model: the rule restated
// ============================================================================

function predict(plan: SurfacePlan) {
  const swept: Array<string> = []
  const deferred: Array<string> = []
  const silentlyDropped: Array<string> = []
  const invalidDeferred: Array<string> = []
  plan.apis.forEach((p, i) => {
    const id = `api:api${i}`
    // A callable API is measured by running; a value only by its name.
    const measured = p.kind === `value` ? p.referenced : p.ran !== `none`
    if (measured) swept.push(id)
    else if (p.deferral === `reasoned`) deferred.push(id)
    else if (p.deferral === `blank`) invalidDeferred.push(id)
    else silentlyDropped.push(id)
  })
  const sort = (xs: Array<string>) => [...xs].sort((a, z) => a.localeCompare(z))
  return {
    crashed: false,
    ok: silentlyDropped.length === 0 && invalidDeferred.length === 0,
    swept: sort(swept),
    deferred: sort(deferred),
    silentlyDropped: sort(silentlyDropped),
    invalidDeferred: sort(invalidDeferred),
  }
}

function reached(plan: SurfacePlan): Array<string> {
  const st: Array<string> = []
  const has = (f: (p: ApiPlan) => boolean) => plan.apis.some(f)
  if (has((p) => p.kind !== `value` && p.ran === `none` && p.referenced)) {
    st.push(`callable-only-referenced`)
  }
  if (has((p) => p.kind === `value` && p.referenced))
    st.push(`value-referenced`)
  if (has((p) => p.kind !== `value` && p.runNames === 3 && p.ran === `last`)) {
    st.push(`method-ran`)
  }
  if (
    has((p) => p.ran !== `none` && p.kind !== `value` && p.deferral !== `none`)
  ) {
    st.push(`swept-and-deferred`)
  }
  if (has((p) => p.deferral === `blank`)) st.push(`blank-deferral`)
  if (predict(plan).ok) st.push(`all-covered`)
  return st
}

const STATES = [
  `callable-only-referenced`,
  `value-referenced`,
  `method-ran`,
  `swept-and-deferred`,
  `blank-deferral`,
  `all-covered`,
]

oracleProperty({
  id: `api-coverage.attested-by-measurement`,
  owns: [`src/api-coverage.ts`],
  law: {
    statement: `For every public surface, attestApiCoverage counts an API as swept exactly when it was measured (a function or object API: one of the functions that are it ran; a value export: the harness references it by name; a callable API that is only referenced is not swept), defers an unmeasured API only with a non-blank reason, and reports the rest as silently dropped; ok exactly when nothing is silently dropped and no deferral is blank; a deferral naming no public API is ignored; every list is sorted.`,
    authority: AUTHORITY,
    limits: `Which functions ran and which names the harness references are inputs; the runner measures them and the perf-run oracle judges that end to end.`,
  },
  histories: {
    arbitrary: surfaceArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: STATES,
    constructed: [
      {
        name: `every-case`,
        enters: STATES.filter((s) => s !== `all-covered`),
        build: (): SurfacePlan => ({
          apis: [
            {
              kind: `function`,
              runNames: 1,
              ran: `none`,
              referenced: true,
              deferral: `none`,
            },
            {
              kind: `value`,
              runNames: 1,
              ran: `none`,
              referenced: true,
              deferral: `none`,
            },
            {
              kind: `object`,
              runNames: 3,
              ran: `last`,
              referenced: false,
              deferral: `none`,
            },
            {
              kind: `function`,
              runNames: 1,
              ran: `first`,
              referenced: false,
              deferral: `reasoned`,
            },
            {
              kind: `object`,
              runNames: 3,
              ran: `none`,
              referenced: false,
              deferral: `blank`,
            },
          ],
          strayDeferral: true,
        }),
      },
      {
        name: `all-covered`,
        enters: [`all-covered`, `value-referenced`],
        build: (): SurfacePlan => ({
          apis: [
            {
              kind: `function`,
              runNames: 1,
              ran: `first`,
              referenced: false,
              deferral: `none`,
            },
            {
              kind: `value`,
              runNames: 1,
              ran: `none`,
              referenced: true,
              deferral: `none`,
            },
            {
              kind: `object`,
              runNames: 1,
              ran: `none`,
              referenced: false,
              deferral: `reasoned`,
            },
          ],
          strayDeferral: false,
        }),
      },
    ],
  },
  reached,
  model: (plan) => predict(plan),
  driver: (plan, observe) => {
    try {
      const r = attestApiCoverage(inputsOf(plan))
      observe(`result`, {
        crashed: false,
        ok: r.ok,
        swept: r.swept,
        deferred: r.deferred.map((d) => d.id),
        silentlyDropped: r.silentlyDropped,
        invalidDeferred: r.invalidDeferred,
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `api-coverage`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `referenced-callable-counted-as-swept`,
      history: { constructed: `every-case` },
      law: `api-coverage`,
      corrupt: (trace) => {
        const cur = readResult<{
          swept: Array<string>
          silentlyDropped: Array<string>
        }>(trace)
        return replaceResult({
          ...cur,
          ok: true,
          swept: [...cur.swept, ...cur.silentlyDropped].sort(),
          silentlyDropped: [],
        })
      },
    },
  ],
})
