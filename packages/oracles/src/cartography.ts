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
  if (
    !Number.isInteger(runsPerGenerator) ||
    runsPerGenerator < 1 ||
    !Number.isFinite(minActionRatio) ||
    minActionRatio < 0 ||
    minActionRatio > 1 ||
    !Number.isInteger(minExclusions) ||
    minExclusions < 0 ||
    !Number.isInteger(seed)
  ) {
    throw new RangeError(
      `validateCartographyPackage requires integer runsPerGenerator >= 1, minActionRatio in [0, 1], integer minExclusions >= 0, and integer seed`,
    )
  }

  const failures: Array<CartographyFailure> = []
  const generatorReceipts: Array<GeneratorValidationReceipt> = []
  const reachedStates = new Set<string>()
  const coveredApis = new Set<string>()
  const coveredFlags = new Set<string>()
  const coveredFamilies = new Set<string>()
  const byName = new Map<string, CartographyGeneratorSpec<any>>()

  for (const gen of pkg.generators) {
    byName.set(gen.name, gen)
    for (const api of gen.covers?.apis ?? []) coveredApis.add(api)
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
    let crashes = 0
    let attemptedActions = 0
    let executedActions = 0
    for (const value of samples) {
      try {
        const out = gen.probe(value)
        if (Number.isFinite(out.attemptedActions) && out.attemptedActions > 0) {
          attemptedActions += out.attemptedActions
        }
        if (Number.isFinite(out.executedActions) && out.executedActions > 0) {
          executedActions += out.executedActions
        }
      } catch {
        crashes++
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
