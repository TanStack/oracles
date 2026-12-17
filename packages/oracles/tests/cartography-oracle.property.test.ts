/**
 * This oracle owns `validateCartographyPackage` in `src/cartography.ts`,
 * checked on the `{ ok, failures, receipt }` verdict it returns for a candidate
 * Surface & Input-Space Cartography package before handoff to a coordinator.
 *
 * ```ts
 * validateCartographyPackage(cleanPkg) // → { ok: true, failures: [], receipt }
 * validateCartographyPackage(crashingPkg) // → { ok: false, failures: [{ gate: `crash-probe`, ... }] }
 * validateCartographyPackage(missingMovePkg) // → { ok: false, failures: [{ gate: `metamorphic-coverage`, ... }] }
 * validateCartographyPackage(silentProbePkg) // → { ok: false, failures: [{ gate: `probe-calibration`, ... }] }
 * ```
 *
 * A cartography swarm that skips mechanical probing hands the coordinator
 * arbitraries that hit undocumented internal validation, skip 90% of generated
 * actions, leave declared states or metamorphic families uncovered, or rely on
 * input probes silently bypassed by V8 C++ fast paths.
 *
 * Eight independent gates carry the verdict: **round-trip** checks
 * `canShrinkWithoutContext` on every `constructed` and `fixed` history;
 * **crash-probe** samples `runsPerGenerator` values and requires zero uncaught
 * throws; **action-ratio** requires `executedActions / attemptedActions >=
 * minActionRatio`; **state-reach** requires every declared state to be entered
 * by a constructed history whose `reached` predicate confirms it; **exclusion**
 * requires grammar exclusions to fail `canShrinkWithoutContext` and runtime
 * exclusions to return `accepted: false` or throw the error they declare
 * (`expectedError`), so an unrelated crash is not taken for a rejection; **surface-coverage** and
 * **metamorphic-coverage** require every declared API, mode flag, and
 * metamorphic family to be covered by at least one generator; and
 * **probe-calibration** requires every probe's positive control to fire (`> 0`).
 *
 * - For every candidate cartography package and valid validation options,
 *   `validateCartographyPackage` returns `{ ok: true, failures: [] }` with
 *   exact generator and reached-state receipts if and only if all eight gates
 *   pass, and otherwise returns `{ ok: false }` with a non-empty detail string
 *   and exact `(gate, target)` for every violated gate, while rejecting invalid
 *   options with `RangeError`
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * The model reads only the generated fault-injection plan and predicts the
 * exact sorted `(gate, target)` list and receipt counts independently of
 * production.
 *
 * Limits: probes are synchronous in v1; async drivers are wrapped before
 * calling `validateCartographyPackage`.
 */
import { runInNewContext } from 'node:vm'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { validateCartographyPackage } from '../src/cartography.js'
import type { Observation } from '../src/index.js'
import type {
  CartographyFailureGate,
  CartographyPackage,
  CartographyValidationOptions,
  CartographyValidationResult,
} from '../src/cartography.js'

/**
 * The synthetic target's public API, as V8 coverage names it: a generator
 * that claims `move` must run `move` (decision 2026-12-17, R1-13).
 */
function update(n: number): number {
  return n + 1
}
function move(n: number): number {
  return n - 1
}

type OptionsMode =
  | `defaults`
  | `custom-valid`
  | `min-ratio-zero`
  | `min-ratio-one`
  | `min-exclusions-zero`
  | `bad-runs-zero`
  | `bad-runs-float`
  | `bad-ratio-neg`
  | `bad-ratio-over`
  | `bad-ratio-nan`
  | `bad-min-exclusions-neg`
  | `bad-seed-float`
  | `bad-attest-empty`
  | `bad-attest-number`

type FaultFlags = {
  readonly badConstructedRoundTrip: boolean
  readonly badFixedRoundTrip: boolean
  readonly crashOnProbe: boolean
  readonly actionMode:
    | `exact-boundary`
    | `above`
    | `low`
    | `zero-attempted`
    | `nan-executed`
    | `nan-attempted`
    | `negative-attempted`
    | `negative-executed`
  readonly missingStateReach: boolean
  readonly constructedMissesClaimedState: boolean
  readonly omitOptionalGenFields: boolean
  readonly emptyExclusions: boolean
  readonly grammarExclusionAccepted: boolean
  readonly runtimeExclusionAccepted: boolean
  /**
   * How the probe rejects a runtime exclusion: by returning accepted: false
   * (`none`), by throwing the error the exclusion declares (`declared`), by
   * throwing some other error (`other`, a bug, not a rejection), or by
   * throwing when the exclusion declares no error (`undeclared`).
   */
  readonly runtimeExclusionThrow: `none` | `declared` | `other` | `undeclared`
  readonly missingExclusionGenerator: boolean
  readonly uncoveredApi: boolean
  readonly uncoveredModeFlag: boolean
  readonly uncoveredMetamorphicFamily: boolean
  readonly probeHits: `positive` | `zero` | `nan` | `throws` | `foreign-throw`
  readonly optionsMode: OptionsMode
  /**
   * Coverage attestation: off, or on with a probe that calls every API it
   * claims, or one that claims `move` but never calls it.
   */
  readonly apiAttestation:
    `off` | `all-called` | `move-never-called` | `move-only-outside-probe`
}

const faultHistoryArb: fc.Arbitrary<FaultFlags> = fc.record({
  badConstructedRoundTrip: fc.boolean(),
  badFixedRoundTrip: fc.boolean(),
  crashOnProbe: fc.boolean(),
  actionMode: fc.constantFrom(
    `exact-boundary` as const,
    `above` as const,
    `low` as const,
    `zero-attempted` as const,
    `nan-executed` as const,
    `nan-attempted` as const,
    `negative-attempted` as const,
    `negative-executed` as const,
  ),
  missingStateReach: fc.boolean(),
  constructedMissesClaimedState: fc.boolean(),
  omitOptionalGenFields: fc.boolean(),
  emptyExclusions: fc.boolean(),
  grammarExclusionAccepted: fc.boolean(),
  runtimeExclusionAccepted: fc.boolean(),
  runtimeExclusionThrow: fc.constantFrom(
    `none` as const,
    `declared` as const,
    `other` as const,
    `undeclared` as const,
  ),
  missingExclusionGenerator: fc.boolean(),
  uncoveredApi: fc.boolean(),
  uncoveredModeFlag: fc.boolean(),
  uncoveredMetamorphicFamily: fc.boolean(),
  probeHits: fc.constantFrom(
    `positive` as const,
    `zero` as const,
    `nan` as const,
    `throws` as const,
    `foreign-throw` as const,
  ),
  optionsMode: fc.constantFrom(
    `defaults` as const,
    `custom-valid` as const,
    `min-ratio-zero` as const,
    `min-ratio-one` as const,
    `min-exclusions-zero` as const,
    `bad-runs-zero` as const,
    `bad-runs-float` as const,
    `bad-ratio-neg` as const,
    `bad-ratio-over` as const,
    `bad-ratio-nan` as const,
    `bad-min-exclusions-neg` as const,
    `bad-seed-float` as const,
    `bad-attest-empty` as const,
    `bad-attest-number` as const,
  ),
  apiAttestation: fc.constantFrom(
    `off` as const,
    `off` as const,
    `all-called` as const,
    `move-never-called` as const,
    `move-only-outside-probe` as const,
  ),
})

const ALL_CLEAN: FaultFlags = {
  badConstructedRoundTrip: false,
  badFixedRoundTrip: false,
  crashOnProbe: false,
  actionMode: `above`,
  missingStateReach: false,
  constructedMissesClaimedState: false,
  omitOptionalGenFields: false,
  emptyExclusions: false,
  grammarExclusionAccepted: false,
  runtimeExclusionAccepted: false,
  runtimeExclusionThrow: `none`,
  missingExclusionGenerator: false,
  uncoveredApi: false,
  uncoveredModeFlag: false,
  uncoveredMetamorphicFamily: false,
  probeHits: `positive`,
  optionsMode: `custom-valid`,
  apiAttestation: `off`,
}

function resolveOptions(mode: OptionsMode): {
  opts: CartographyValidationOptions | undefined
  invalid: boolean
  runs: number
  minRatio: number
  minExclusions: number
} {
  switch (mode) {
    case `defaults`:
      return {
        opts: undefined,
        invalid: false,
        runs: 25,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `custom-valid`:
      return {
        opts: { runsPerGenerator: 10, minActionRatio: 0.5, seed: 42 },
        invalid: false,
        runs: 10,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `min-ratio-zero`:
      return {
        opts: { runsPerGenerator: 4, minActionRatio: 0, seed: 7 },
        invalid: false,
        runs: 4,
        minRatio: 0,
        minExclusions: 1,
      }
    case `min-ratio-one`:
      return {
        opts: { runsPerGenerator: 1, minActionRatio: 1, seed: 7 },
        invalid: false,
        runs: 1,
        minRatio: 1,
        minExclusions: 1,
      }
    case `min-exclusions-zero`:
      return {
        opts: {
          runsPerGenerator: 4,
          minActionRatio: 0.5,
          minExclusions: 0,
          seed: 7,
        },
        invalid: false,
        runs: 4,
        minRatio: 0.5,
        minExclusions: 0,
      }
    case `bad-runs-zero`:
      return {
        opts: { runsPerGenerator: 0, minActionRatio: 0.5, seed: 1 },
        invalid: true,
        runs: 0,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `bad-runs-float`:
      return {
        opts: { runsPerGenerator: 2.5, minActionRatio: 0.5, seed: 1 },
        invalid: true,
        runs: 0,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `bad-ratio-neg`:
      return {
        opts: { runsPerGenerator: 4, minActionRatio: -0.1, seed: 1 },
        invalid: true,
        runs: 4,
        minRatio: -0.1,
        minExclusions: 1,
      }
    case `bad-ratio-over`:
      return {
        opts: { runsPerGenerator: 4, minActionRatio: 1.1, seed: 1 },
        invalid: true,
        runs: 4,
        minRatio: 1.1,
        minExclusions: 1,
      }
    case `bad-ratio-nan`:
      return {
        opts: { runsPerGenerator: 4, minActionRatio: Number.NaN, seed: 1 },
        invalid: true,
        runs: 4,
        minRatio: Number.NaN,
        minExclusions: 1,
      }
    case `bad-min-exclusions-neg`:
      return {
        opts: {
          runsPerGenerator: 4,
          minActionRatio: 0.5,
          minExclusions: -1,
          seed: 1,
        },
        invalid: true,
        runs: 4,
        minRatio: 0.5,
        minExclusions: -1,
      }
    case `bad-seed-float`:
      return {
        opts: { runsPerGenerator: 4, minActionRatio: 0.5, seed: 1.5 },
        invalid: true,
        runs: 4,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `bad-attest-empty`:
      return {
        opts: { attestCoverageUrl: `` },
        invalid: true,
        runs: 25,
        minRatio: 0.5,
        minExclusions: 1,
      }
    case `bad-attest-number`:
      return {
        opts: {
          attestCoverageUrl: 42 as unknown as string,
        },
        invalid: true,
        runs: 25,
        minRatio: 0.5,
        minExclusions: 1,
      }
  }
}

function buildSyntheticPackage(f: FaultFlags): CartographyPackage {
  const arb = fc.integer({ min: 1, max: 10 })
  const mainGen = f.omitOptionalGenFields
    ? {
        name: `gen-main`,
        arbitrary: arb,
        probe: (value: number) => {
          if (value < 1) {
            if (
              f.runtimeExclusionThrow === `declared` ||
              f.runtimeExclusionThrow === `undeclared`
            ) {
              throw new RangeError(`rejected`)
            }
            if (f.runtimeExclusionThrow === `other`) {
              throw new TypeError(`x is not a function`)
            }
            return {
              attemptedActions: 1,
              executedActions: 0,
              accepted: f.runtimeExclusionAccepted,
            }
          }
          if (f.crashOnProbe) throw new Error(`boom`)
          return { attemptedActions: 10, executedActions: 10 }
        },
      }
    : {
        name: `gen-main`,
        arbitrary: arb,
        probe: (value: number) => {
          if (value < 1) {
            if (
              f.runtimeExclusionThrow === `declared` ||
              f.runtimeExclusionThrow === `undeclared`
            ) {
              throw new RangeError(`rejected`)
            }
            if (f.runtimeExclusionThrow === `other`) {
              throw new TypeError(`x is not a function`)
            }
            return {
              attemptedActions: 1,
              executedActions: 0,
              accepted: f.runtimeExclusionAccepted,
            }
          }
          if (f.apiAttestation !== `off`) {
            update(value)
            if (f.apiAttestation === `all-called`) move(value)
          }
          if (f.crashOnProbe) throw new Error(`internal validation boom`)
          if (f.actionMode === `zero-attempted`) {
            return { attemptedActions: 0, executedActions: 0 }
          }
          if (f.actionMode === `nan-executed`) {
            return { attemptedActions: 10, executedActions: Number.NaN }
          }
          // A count that is not a finite non-negative number counts as 0.
          if (f.actionMode === `nan-attempted`) {
            return { attemptedActions: Number.NaN, executedActions: 10 }
          }
          if (f.actionMode === `negative-attempted`) {
            return { attemptedActions: -10, executedActions: 10 }
          }
          if (f.actionMode === `negative-executed`) {
            return { attemptedActions: 10, executedActions: -3 }
          }
          const executedActions =
            f.actionMode === `above`
              ? 10
              : f.actionMode === `exact-boundary`
                ? 5
                : 2
          return { attemptedActions: 10, executedActions }
        },
        // Reach is judged outside the probes: a call to move here does not
        // attest that the generator's probes exercise move.
        reached: (value: number) => {
          if (f.apiAttestation === `move-only-outside-probe`) move(value)
          return !f.constructedMissesClaimedState && value === 10
            ? [`edge-hit`]
            : []
        },
        constructed: f.missingStateReach
          ? []
          : [
              {
                name: `hit-ten`,
                history: f.badConstructedRoundTrip ? 999 : 10,
                enters: [`edge-hit`],
              },
            ],
        fixed: [
          {
            name: `fixed-one`,
            history: f.badFixedRoundTrip ? -5 : 1,
          },
        ],
        covers: {
          apis: f.uncoveredApi ? [`update`] : [`update`, `move`],
          modeFlags: f.uncoveredModeFlag ? [`strict`] : [`strict`, `freeze`],
          metamorphicFamilies: f.uncoveredMetamorphicFamily
            ? [`delta-proportionality`]
            : [`delta-proportionality`, `order-independence`],
        },
      }

  return {
    surface: {
      apis: [`update`, `move`],
      modeFlags: [`strict`, `freeze`],
      metamorphicFamilies: [`delta-proportionality`, `order-independence`],
    },
    declaredStates: [`edge-hit`],
    generators: [mainGen],
    exclusions: f.emptyExclusions
      ? []
      : [
          {
            name: `ex-grammar`,
            generatorName: f.missingExclusionGenerator
              ? `no-such-gen`
              : `gen-main`,
            kind: `grammar`,
            value: f.grammarExclusionAccepted ? 5 : 999,
          },
          {
            name: `ex-runtime`,
            generatorName: `gen-main`,
            kind: `runtime`,
            value: 0,
            ...(f.runtimeExclusionThrow === `undeclared`
              ? {}
              : { expectedError: `RangeError` }),
          },
        ],
    probes: [
      {
        name: `proxy-elem-probe`,
        runPositiveControl: () => {
          if (f.probeHits === `throws`) throw new Error(`probe crashed`)
          // An Error from another realm (vm, jsdom, a worker) is not an
          // instanceof this realm's Error: it is reported by its string form.
          if (f.probeHits === `foreign-throw`) {
            runInNewContext(`throw new Error('no hits')`)
          }
          return f.probeHits === `positive`
            ? 12
            : f.probeHits === `zero`
              ? 0
              : Number.NaN
        },
      },
    ],
  }
}

function predictFaults(f: FaultFlags) {
  const { invalid, runs, minRatio, minExclusions } = resolveOptions(
    f.optionsMode,
  )
  if (invalid) {
    return {
      threwRangeError: true,
      ok: false,
      failureKeys: [] as Array<string>,
      allDetailsNonEmpty: true,
      probeDetail: null,
      receipt: {
        generators: [] as Array<{
          name: string
          runs: number
          crashes: number
          attemptedActions: number
          executedActions: number
          actionRatio: number
        }>,
        reachedStates: [] as Array<string>,
      },
    }
  }

  const keys: Array<string> = []
  let reachedEdge = false

  if (f.omitOptionalGenFields) {
    keys.push(`state-reach:edge-hit`)
    keys.push(`surface-coverage:api:update`)
    keys.push(`surface-coverage:api:move`)
    keys.push(`surface-coverage:modeFlag:strict`)
    keys.push(`surface-coverage:modeFlag:freeze`)
    keys.push(`metamorphic-coverage:delta-proportionality`)
    keys.push(`metamorphic-coverage:order-independence`)
  } else {
    if (f.badFixedRoundTrip) keys.push(`round-trip:gen-main/fixed-one`)
    if (!f.missingStateReach) {
      if (f.badConstructedRoundTrip) keys.push(`round-trip:gen-main/hit-ten`)
      if (f.constructedMissesClaimedState || f.badConstructedRoundTrip) {
        keys.push(`state-reach:gen-main/hit-ten`)
      } else {
        reachedEdge = true
      }
    }
    if (!reachedEdge) keys.push(`state-reach:edge-hit`)
    if (f.uncoveredApi) keys.push(`surface-coverage:api:move`)
    // A claimed API whose function never ran is not covered.
    if (
      (f.apiAttestation === `move-never-called` ||
        f.apiAttestation === `move-only-outside-probe`) &&
      !f.uncoveredApi
    ) {
      keys.push(`coverage-attestation:gen-main/api:move`)
      keys.push(`surface-coverage:api:move`)
    }
    if (f.uncoveredModeFlag) keys.push(`surface-coverage:modeFlag:freeze`)
    if (f.uncoveredMetamorphicFamily) {
      keys.push(`metamorphic-coverage:order-independence`)
    }
  }

  const crashes = f.crashOnProbe ? runs : 0
  const perRunAttempted = f.crashOnProbe
    ? 0
    : f.omitOptionalGenFields
      ? 10
      : f.actionMode === `zero-attempted` ||
          f.actionMode === `nan-attempted` ||
          f.actionMode === `negative-attempted`
        ? 0
        : 10
  const perRunExecuted = f.crashOnProbe
    ? 0
    : f.omitOptionalGenFields
      ? 10
      : f.actionMode === `zero-attempted`
        ? 0
        : f.actionMode === `nan-executed` ||
            f.actionMode === `negative-executed`
          ? 0
          : f.actionMode === `nan-attempted` ||
              f.actionMode === `negative-attempted`
            ? 10
            : f.actionMode === `above`
              ? 10
              : f.actionMode === `exact-boundary`
                ? 5
                : 2
  const attemptedActions = runs * perRunAttempted
  const executedActions = runs * perRunExecuted
  const actionRatio =
    attemptedActions > 0 ? executedActions / attemptedActions : 0

  if (crashes > 0) {
    keys.push(`crash-probe:gen-main`)
  }
  if (!Number.isFinite(actionRatio) || actionRatio < minRatio) {
    keys.push(`action-ratio:gen-main`)
  }

  if (f.emptyExclusions) {
    if (minExclusions > 0) keys.push(`exclusion:min-exclusions`)
  } else {
    if (f.missingExclusionGenerator || f.grammarExclusionAccepted) {
      keys.push(`exclusion:ex-grammar`)
    }
    // A throw rejects only as the declared error; anything else is a bug.
    if (
      f.runtimeExclusionThrow === `other` ||
      f.runtimeExclusionThrow === `undeclared` ||
      (f.runtimeExclusionThrow === `none` && f.runtimeExclusionAccepted)
    ) {
      keys.push(`exclusion:ex-runtime`)
    }
  }
  if (f.probeHits !== `positive`) {
    keys.push(`probe-calibration:proxy-elem-probe`)
  }
  keys.sort()

  // A throw is reported with its message (a foreign Error by its string
  // form); a count that is not positive, with the count.
  const PROBE_DETAIL: Record<FaultFlags[`probeHits`], string | null> = {
    positive: null,
    throws: `positive control threw: probe crashed`,
    'foreign-throw': `positive control threw: Error: no hits`,
    zero: `positive control reported 0 hits (expected > 0)`,
    nan: `positive control reported NaN hits (expected > 0)`,
  }
  return {
    threwRangeError: false,
    ok: keys.length === 0,
    failureKeys: keys,
    allDetailsNonEmpty: true,
    probeDetail: PROBE_DETAIL[f.probeHits],
    receipt: {
      generators: [
        {
          name: `gen-main`,
          runs,
          crashes,
          attemptedActions,
          executedActions,
          actionRatio,
        },
      ],
      reachedStates: reachedEdge ? [`edge-hit`] : [],
    },
  }
}

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

oracleProperty({
  id: `cartography.validate-package`,
  owns: [`src/cartography.ts#validateCartographyPackage`],
  law: {
    statement: `For every candidate cartography package and options, validateCartographyPackage returns ok: true with exact receipts iff all gates pass (with attestCoverageUrl, a generator's claimed API counts as covered only when V8 coverage shows a function of that name, in a script whose URL contains it, ran during the generator's probes; otherwise a coverage-attestation failure names it), reports the exact (gate, target) and non-empty detail for every violation, and throws RangeError on invalid options.`,
    authority: `Kyle Mathews, 2026-12-16T15:23Z (cartography swarm with an agent "testing fast-check configurations to ensure they work and don't hit internal validation"), 16:05Z ("yeah let's do similar validation as sort of a temporary port") and 19:29Z approval of the minimum-exclusion gate (L7, "You're suggestions look great"); gates listed in oracles-cartography SKILL.md (8-gate validateCartographyPackage); RangeError per decision 2026-12-17T14:59Z`,
    limits: `Synchronous probe callbacks; async probes must be wrapped by the caller.`,
  },
  model: (f) => predictFaults(f),
  histories: {
    arbitrary: faultHistoryArb,
    runs: 140,
    fixedSeeds: [20261216],
    states: [
      `all-gates-pass-custom`,
      `all-gates-pass-defaults`,
      `exact-action-ratio-boundary`,
      `min-ratio-zero-and-one`,
      `empty-exclusions-rejected`,
      `empty-exclusions-opted-out`,
      `invalid-options`,
      `omit-optional-gen-fields`,
      `single-metamorphic-gap`,
      `single-probe-bypass`,
      `exclusion-throws-declared-error`,
      `exclusion-throws-other-error`,
      `exclusion-throws-undeclared`,
      `api-attested`,
      `api-claimed-never-called`,
      `api-called-outside-probe`,
      `invalid-attest-url`,
      `foreign-realm-throw`,
      `non-finite-action-counts`,
    ],
    constructed: [
      {
        name: `api-attested`,
        enters: [`api-attested`, `all-gates-pass-custom`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          apiAttestation: `all-called`,
        }),
      },
      {
        name: `api-called-outside-probe`,
        enters: [`api-called-outside-probe`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          apiAttestation: `move-only-outside-probe`,
        }),
      },
      {
        name: `invalid-attest-url`,
        enters: [`invalid-attest-url`, `invalid-options`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          optionsMode: `bad-attest-number`,
          apiAttestation: `all-called`,
        }),
      },
      {
        name: `foreign-realm-throw`,
        enters: [`foreign-realm-throw`],
        build: (): FaultFlags => ({ ...ALL_CLEAN, probeHits: `foreign-throw` }),
      },
      {
        name: `non-finite-action-counts`,
        enters: [`non-finite-action-counts`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          actionMode: `nan-attempted`,
        }),
      },
      {
        name: `api-claimed-never-called`,
        enters: [`api-claimed-never-called`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          apiAttestation: `move-never-called`,
        }),
      },
      ...([`declared`, `other`, `undeclared`] as const).map((mode) => ({
        name: `exclusion-throws-${mode === `declared` ? `declared-error` : mode === `other` ? `other-error` : `undeclared`}`,
        enters: [
          `exclusion-throws-${mode === `declared` ? `declared-error` : mode === `other` ? `other-error` : `undeclared`}`,
        ],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          runtimeExclusionThrow: mode,
        }),
      })),
      {
        name: `all-gates-pass-custom`,
        enters: [`all-gates-pass-custom`],
        build: (): FaultFlags => ({ ...ALL_CLEAN }),
      },
      {
        name: `all-gates-pass-defaults`,
        enters: [`all-gates-pass-defaults`],
        build: (): FaultFlags => ({ ...ALL_CLEAN, optionsMode: `defaults` }),
      },
      {
        name: `exact-action-ratio-boundary`,
        enters: [`exact-action-ratio-boundary`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          actionMode: `exact-boundary`,
        }),
      },
      {
        name: `min-ratio-zero-and-one`,
        enters: [`min-ratio-zero-and-one`],
        build: (base): FaultFlags => ({
          ...ALL_CLEAN,
          optionsMode: base.crashOnProbe ? `min-ratio-zero` : `min-ratio-one`,
        }),
      },
      {
        name: `empty-exclusions-rejected`,
        enters: [`empty-exclusions-rejected`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          emptyExclusions: true,
        }),
      },
      {
        name: `empty-exclusions-opted-out`,
        enters: [`empty-exclusions-opted-out`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          emptyExclusions: true,
          optionsMode: `min-exclusions-zero`,
        }),
      },
      {
        name: `invalid-options`,
        enters: [`invalid-options`],
        build: (base): FaultFlags => {
          const modes: ReadonlyArray<OptionsMode> = [
            `bad-runs-zero`,
            `bad-runs-float`,
            `bad-ratio-neg`,
            `bad-ratio-over`,
            `bad-ratio-nan`,
            `bad-min-exclusions-neg`,
            `bad-seed-float`,
          ]
          const pick =
            ((base.crashOnProbe ? 1 : 0) +
              (base.uncoveredApi ? 2 : 0) +
              (base.uncoveredModeFlag ? 4 : 0)) %
            modes.length
          return { ...ALL_CLEAN, optionsMode: modes[pick]! }
        },
      },
      {
        name: `omit-optional-gen-fields`,
        enters: [`omit-optional-gen-fields`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          omitOptionalGenFields: true,
        }),
      },
      {
        name: `single-metamorphic-gap`,
        enters: [`single-metamorphic-gap`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          uncoveredMetamorphicFamily: true,
        }),
      },
      {
        name: `single-probe-bypass`,
        enters: [`single-probe-bypass`],
        build: (): FaultFlags => ({
          ...ALL_CLEAN,
          probeHits: `zero`,
        }),
      },
    ],
  },
  reached: (f) => {
    const predicted = predictFaults(f)
    const states: Array<string> = []
    if (!f.emptyExclusions) {
      if (f.runtimeExclusionThrow === `declared`) {
        states.push(`exclusion-throws-declared-error`)
      }
      if (f.runtimeExclusionThrow === `other`)
        states.push(`exclusion-throws-other-error`)
      if (f.runtimeExclusionThrow === `undeclared`) {
        states.push(`exclusion-throws-undeclared`)
      }
    }
    if (predicted.threwRangeError) states.push(`invalid-options`)
    if (f.omitOptionalGenFields) states.push(`omit-optional-gen-fields`)
    if (!predicted.threwRangeError && predicted.ok) {
      if (f.optionsMode === `defaults`) states.push(`all-gates-pass-defaults`)
      if (f.optionsMode === `custom-valid`) states.push(`all-gates-pass-custom`)
      if (
        f.actionMode === `exact-boundary` &&
        f.optionsMode === `custom-valid`
      ) {
        states.push(`exact-action-ratio-boundary`)
      }
      if (
        f.optionsMode === `min-ratio-zero` ||
        f.optionsMode === `min-ratio-one`
      ) {
        states.push(`min-ratio-zero-and-one`)
      }
    }
    if (
      !predicted.threwRangeError &&
      predicted.ok &&
      f.emptyExclusions &&
      f.optionsMode === `min-exclusions-zero`
    ) {
      states.push(`empty-exclusions-opted-out`)
    }
    if (
      !predicted.threwRangeError &&
      predicted.failureKeys.length === 1 &&
      predicted.failureKeys[0] === `exclusion:min-exclusions`
    ) {
      states.push(`empty-exclusions-rejected`)
    }
    if (
      !predicted.threwRangeError &&
      predicted.failureKeys.length === 1 &&
      predicted.failureKeys[0] === `metamorphic-coverage:order-independence`
    ) {
      states.push(`single-metamorphic-gap`)
    }
    if (
      !predicted.threwRangeError &&
      predicted.failureKeys.length === 1 &&
      predicted.failureKeys[0] === `probe-calibration:proxy-elem-probe`
    ) {
      states.push(`single-probe-bypass`)
    }
    if (
      f.optionsMode === `bad-attest-empty` ||
      f.optionsMode === `bad-attest-number`
    ) {
      states.push(`invalid-attest-url`)
    }
    if (f.probeHits === `foreign-throw`) states.push(`foreign-realm-throw`)
    if (
      !f.crashOnProbe &&
      !f.omitOptionalGenFields &&
      [`nan-attempted`, `negative-attempted`, `negative-executed`].includes(
        f.actionMode,
      )
    ) {
      states.push(`non-finite-action-counts`)
    }
    const validRun = !resolveOptions(f.optionsMode).invalid
    if (validRun && !f.omitOptionalGenFields && !f.uncoveredApi) {
      if (f.apiAttestation === `all-called`) states.push(`api-attested`)
      if (f.apiAttestation === `move-never-called`) {
        states.push(`api-claimed-never-called`)
      }
      if (
        f.apiAttestation === `move-only-outside-probe` &&
        !f.missingStateReach
      ) {
        states.push(`api-called-outside-probe`)
      }
    }
    return states
  },
  driver: (f, observe) => {
    const seenValues: Array<number> = []
    const base = buildSyntheticPackage(f)
    const g = base.generators[0]!
    const pkg: CartographyPackage = {
      ...base,
      generators: [
        {
          ...g,
          probe: (v: number) => {
            if (v >= 1) seenValues.push(v)
            return g.probe(v)
          },
        },
      ],
    }
    const { opts, runs } = resolveOptions(f.optionsMode)
    const effectiveSeed = opts?.seed ?? 20261216
    // Attestation reads coverage of this file's update and move.
    const attest =
      f.apiAttestation === `off`
        ? undefined
        : { attestCoverageUrl: `cartography-oracle` }
    try {
      const res: CartographyValidationResult =
        opts === undefined && attest === undefined
          ? validateCartographyPackage(pkg)
          : validateCartographyPackage(pkg, { ...attest, ...opts })
      const expectedSamples = fc.sample(fc.integer({ min: 1, max: 10 }), {
        seed: effectiveSeed,
        numRuns: runs,
      })
      const seededDeterministic =
        seenValues.length === expectedSamples.length &&
        seenValues.every((v, i) => v === expectedSamples[i])
      const failureKeys = res.failures
        .map((entry) => `${entry.gate}:${entry.target}`)
        .sort()
      const allDetailsNonEmpty = res.failures.every(
        (entry) =>
          typeof entry.detail === `string` &&
          entry.detail.length > 0 &&
          !entry.detail.includes(`undefined`),
      )
      observe(`result`, {
        threwRangeError: false,
        ok: res.ok,
        failureKeys,
        allDetailsNonEmpty: allDetailsNonEmpty && seededDeterministic,
        probeDetail:
          res.failures.find((entry) => entry.gate === `probe-calibration`)
            ?.detail ?? null,
        receipt: res.receipt,
      })
    } catch (err) {
      observe(`result`, {
        threwRangeError: err instanceof RangeError,
        ok: false,
        failureKeys: [],
        allDetailsNonEmpty: true,
        probeDetail: null,
        receipt: { generators: [], reachedStates: [] },
      })
    }
  },
  check: (_f, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `cartography-gate-verdict`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `silent-metamorphic-blind-spot-rejected`,
      history: { constructed: `single-metamorphic-gap` },
      law: `cartography-gate-verdict`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          ok: true,
          failureKeys: [],
          allDetailsNonEmpty: true,
          receipt: { generators: [], reachedStates: [] },
        }),
    },
    {
      name: `silent-probe-bypass-rejected`,
      history: { constructed: `single-probe-bypass` },
      law: `cartography-gate-verdict`,
      corrupt: () =>
        replaceResult({
          threwRangeError: false,
          ok: true,
          failureKeys: [],
          allDetailsNonEmpty: true,
          receipt: { generators: [], reachedStates: [] },
        }),
    },
  ],
})

export type _CartographyGateRef = CartographyFailureGate
