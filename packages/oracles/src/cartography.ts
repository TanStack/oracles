import { Session } from 'node:inspector'
import fc from 'fast-check'

export type CartographyFailureGate =
  | `round-trip`
  | `crash-probe`
  | `action-ratio`
  | `state-reach`
  | `exclusion`
  | `surface-coverage`
  | `metamorphic-coverage`
  | `probe-calibration`
  | `coverage-attestation`

export interface CartographyFailure {
  readonly gate: CartographyFailureGate
  readonly target: string
  readonly detail: string
}

export interface ProbeOutcome {
  readonly attemptedActions: number
  readonly executedActions: number
  readonly accepted?: boolean
}

export interface ConstructedCartographyHistory<T> {
  readonly name: string
  readonly history: T
  readonly enters: ReadonlyArray<string>
}

export interface CartographyGeneratorSpec<T = unknown> {
  readonly name: string
  readonly arbitrary: fc.Arbitrary<T>
  readonly probe: (value: T) => ProbeOutcome
  readonly reached?: (value: T) => ReadonlyArray<string>
  readonly constructed?: ReadonlyArray<ConstructedCartographyHistory<T>>
  readonly fixed?: ReadonlyArray<{ readonly name: string; readonly history: T }>
  readonly covers?: {
    readonly apis?: ReadonlyArray<string>
    readonly modeFlags?: ReadonlyArray<string>
    readonly metamorphicFamilies?: ReadonlyArray<string>
  }
}

export interface CartographyExclusion {
  readonly name: string
  readonly generatorName: string
  readonly kind: `grammar` | `runtime`
  readonly value: unknown
  /**
   * For a runtime exclusion the probe rejects by throwing: the error name it
   * throws (`RangeError`). Any other throw is a crash, not a rejection.
   */
  readonly expectedError?: string
}

export interface CartographyProbeCalibration {
  readonly name: string
  readonly runPositiveControl: () => number
}

export interface CartographySurface {
  readonly apis: ReadonlyArray<string>
  readonly modeFlags: ReadonlyArray<string>
  readonly metamorphicFamilies: ReadonlyArray<string>
}

export interface CartographyPackage {
  readonly surface: CartographySurface
  readonly declaredStates: ReadonlyArray<string>
  readonly generators: ReadonlyArray<CartographyGeneratorSpec<any>>
  readonly exclusions: ReadonlyArray<CartographyExclusion>
  readonly probes: ReadonlyArray<CartographyProbeCalibration>
}

export interface CartographyValidationOptions {
  readonly runsPerGenerator?: number
  readonly minActionRatio?: number
  readonly minExclusions?: number
  readonly seed?: number
  /**
   * Attest each generator's claimed APIs with V8 coverage: a claimed API
   * counts as covered only when a function of its name (`Class.method` →
   * `method`), in a script whose URL contains this string, ran during the
   * generator's probes. Without it, `covers` is taken as declared.
   */
  readonly attestCoverageUrl?: string
}

/** A reported action count: one that is not a finite number counts as 0, as does a negative one. */
const countOf = (n: number): number => (Number.isFinite(n) ? Math.max(0, n) : 0)

/** One inspector call on this thread: in-thread sessions answer synchronously. */
function postSync(
  session: Session,
  method: string,
  params?: object,
): Record<string, unknown> {
  let reply: { err: Error | null; result?: object } | undefined
  session.post(method, params, (err, result) => {
    reply = { err, result }
  })
  if (reply === undefined) {
    throw new Error(`inspector ${method} did not answer synchronously`)
  }
  if (reply.err) throw reply.err
  return (reply.result ?? {}) as Record<string, unknown>
}

interface CoverageScript {
  readonly url: string
  readonly functions: ReadonlyArray<{
    readonly functionName: string
    readonly ranges: ReadonlyArray<{ readonly count: number }>
  }>
}

/** Names of functions that ran since the last take, in scripts whose URL contains `url`. */
function takeRanFunctions(session: Session, url: string): Set<string> {
  const { result } = postSync(session, `Profiler.takePreciseCoverage`) as {
    result: ReadonlyArray<CoverageScript>
  }
  const ran = new Set<string>()
  for (const script of result) {
    if (!script.url.includes(url)) continue
    for (const fn of script.functions) {
      if ((fn.ranges[0]?.count ?? 0) > 0) ran.add(fn.functionName)
    }
  }
  return ran
}

export interface GeneratorValidationReceipt {
  readonly name: string
  readonly runs: number
  readonly crashes: number
  readonly attemptedActions: number
  readonly executedActions: number
  readonly actionRatio: number
}

export interface CartographyValidationReceipt {
  readonly generators: ReadonlyArray<GeneratorValidationReceipt>
  readonly reachedStates: ReadonlyArray<string>
}

export interface CartographyValidationResult {
  readonly ok: boolean
  readonly failures: ReadonlyArray<CartographyFailure>
  readonly receipt: CartographyValidationReceipt
}

export function validateCartographyPackage(
  pkg: CartographyPackage,
  options?: CartographyValidationOptions,
): CartographyValidationResult {
  const runsPerGenerator = options?.runsPerGenerator ?? 25
  const minActionRatio = options?.minActionRatio ?? 0.5
  const minExclusions = options?.minExclusions ?? 1
  const seed = options?.seed ?? 20261216
  const attestUrl = options?.attestCoverageUrl
  if (
    !Number.isInteger(runsPerGenerator) ||
    runsPerGenerator < 1 ||
    !Number.isFinite(minActionRatio) ||
    minActionRatio < 0 ||
    minActionRatio > 1 ||
    !Number.isInteger(minExclusions) ||
    minExclusions < 0 ||
    !Number.isInteger(seed) ||
    (attestUrl !== undefined &&
      (typeof attestUrl !== `string` || attestUrl === ``))
  ) {
    throw new RangeError(
      `validateCartographyPackage requires integer runsPerGenerator >= 1, minActionRatio in [0, 1], integer minExclusions >= 0, integer seed, and a non-empty attestCoverageUrl when given`,
    )
  }
  const attest =
    attestUrl === undefined ? null : { session: new Session(), url: attestUrl }
  if (attest) {
    attest.session.connect()
    postSync(attest.session, `Profiler.enable`)
    // Function-level counts (detailed is off by default).
    postSync(attest.session, `Profiler.startPreciseCoverage`, {
      callCount: true,
    })
  }

  const failures: Array<CartographyFailure> = []
  const generatorReceipts: Array<GeneratorValidationReceipt> = []
  const reachedStates = new Set<string>()
  const coveredApis = new Set<string>()
  const coveredFlags = new Set<string>()
  const coveredFamilies = new Set<string>()
  const byName = new Map<string, CartographyGeneratorSpec<any>>()

  try {
    for (const gen of pkg.generators) {
      byName.set(gen.name, gen)
      for (const flag of gen.covers?.modeFlags ?? []) coveredFlags.add(flag)
      for (const fam of gen.covers?.metamorphicFamilies ?? []) {
        coveredFamilies.add(fam)
      }

      for (const fixed of gen.fixed ?? []) {
        if (!gen.arbitrary.canShrinkWithoutContext(fixed.history)) {
          failures.push({
            gate: `round-trip`,
            target: `${gen.name}/${fixed.name}`,
            detail: `fixed history cannot be taken back by arbitrary`,
          })
        }
      }

      for (const entry of gen.constructed ?? []) {
        if (!gen.arbitrary.canShrinkWithoutContext(entry.history)) {
          failures.push({
            gate: `round-trip`,
            target: `${gen.name}/${entry.name}`,
            detail: `constructed history cannot be taken back by arbitrary`,
          })
        }
        const actualStates = new Set(gen.reached?.(entry.history) ?? [])
        const missed = entry.enters.filter((s) => !actualStates.has(s))
        if (missed.length > 0) {
          failures.push({
            gate: `state-reach`,
            target: `${gen.name}/${entry.name}`,
            detail: `constructed history missed claimed states: ${missed.join(`, `)}`,
          })
        }
        for (const s of actualStates) reachedStates.add(s)
      }

      const samples = fc.sample(gen.arbitrary, {
        seed,
        numRuns: runsPerGenerator,
      })
      // Counts reset on each take: what runs from here on is this generator's.
      if (attest) takeRanFunctions(attest.session, attest.url)
      let crashes = 0
      let attemptedActions = 0
      let executedActions = 0
      for (const value of samples) {
        try {
          const out = gen.probe(value)
          attemptedActions += countOf(out.attemptedActions)
          executedActions += countOf(out.executedActions)
        } catch {
          crashes++
        }
      }
      const ran = attest ? takeRanFunctions(attest.session, attest.url) : null
      for (const api of gen.covers?.apis ?? []) {
        const fnName = api.split(`.`).at(-1)!
        if (ran === null || ran.has(fnName)) {
          coveredApis.add(api)
        } else {
          failures.push({
            gate: `coverage-attestation`,
            target: `${gen.name}/api:${api}`,
            detail: `claims ${api}, but no function named ${fnName} ran during its probes`,
          })
        }
      }
      const actionRatio =
        attemptedActions > 0 ? executedActions / attemptedActions : 0
      generatorReceipts.push({
        name: gen.name,
        runs: samples.length,
        crashes,
        attemptedActions,
        executedActions,
        actionRatio,
      })
      if (crashes > 0) {
        failures.push({
          gate: `crash-probe`,
          target: gen.name,
          detail: `${crashes} of ${samples.length} probed histories threw`,
        })
      }
      if (!Number.isFinite(actionRatio) || actionRatio < minActionRatio) {
        failures.push({
          gate: `action-ratio`,
          target: gen.name,
          detail: `executed action ratio ${actionRatio.toFixed(2)} below ${minActionRatio}`,
        })
      }
    }
  } finally {
    if (attest) {
      postSync(attest.session, `Profiler.stopPreciseCoverage`)
      attest.session.disconnect()
    }
  }

  for (const state of pkg.declaredStates) {
    if (!reachedStates.has(state)) {
      failures.push({
        gate: `state-reach`,
        target: state,
        detail: `declared state not entered by any constructed history`,
      })
    }
  }

  if (pkg.exclusions.length < minExclusions) {
    failures.push({
      gate: `exclusion`,
      target: `min-exclusions`,
      detail: `expected at least ${minExclusions} exclusion(s), got ${pkg.exclusions.length}`,
    })
  }

  for (const ex of pkg.exclusions) {
    const gen = byName.get(ex.generatorName)
    if (!gen) {
      failures.push({
        gate: `exclusion`,
        target: ex.name,
        detail: `unknown generator ${ex.generatorName}`,
      })
      continue
    }
    if (ex.kind === `grammar`) {
      if (gen.arbitrary.canShrinkWithoutContext(ex.value)) {
        failures.push({
          gate: `exclusion`,
          target: ex.name,
          detail: `grammar exclusion was accepted by arbitrary`,
        })
      }
    } else {
      let failure: string | null = null
      try {
        if (gen.probe(ex.value).accepted !== false) {
          failure = `runtime exclusion was accepted by probe`
        }
      } catch (error) {
        const name = error instanceof Error ? error.name : typeof error
        if (name !== ex.expectedError) {
          failure = `runtime exclusion threw ${name}, expected ${ex.expectedError ?? `a declared expectedError`}`
        }
      }
      if (failure !== null) {
        failures.push({ gate: `exclusion`, target: ex.name, detail: failure })
      }
    }
  }

  for (const api of pkg.surface.apis) {
    if (!coveredApis.has(api)) {
      failures.push({
        gate: `surface-coverage`,
        target: `api:${api}`,
        detail: `public API has no covering generator`,
      })
    }
  }
  for (const flag of pkg.surface.modeFlags) {
    if (!coveredFlags.has(flag)) {
      failures.push({
        gate: `surface-coverage`,
        target: `modeFlag:${flag}`,
        detail: `mode flag has no covering generator`,
      })
    }
  }
  for (const family of pkg.surface.metamorphicFamilies) {
    if (!coveredFamilies.has(family)) {
      failures.push({
        gate: `metamorphic-coverage`,
        target: family,
        detail: `metamorphic relation family has no covering generator`,
      })
    }
  }

  for (const probe of pkg.probes) {
    let hits: number
    let threwMsg: string | null = null
    try {
      hits = probe.runPositiveControl()
    } catch (err) {
      hits = 0
      threwMsg = err instanceof Error ? err.message : String(err)
    }
    if (threwMsg !== null || !Number.isFinite(hits) || hits <= 0) {
      failures.push({
        gate: `probe-calibration`,
        target: probe.name,
        detail:
          threwMsg !== null
            ? `positive control threw: ${threwMsg}`
            : `positive control reported ${hits} hits (expected > 0)`,
      })
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    receipt: {
      generators: generatorReceipts,
      reachedStates: [...reachedStates].sort(),
    },
  }
}
