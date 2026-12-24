// Shared authored input data for the model and its source fixture. Importing
// this module configures no oracle, installs no hook, and imports no subject.
import fc from 'fast-check'

export const syntheticIds = [
  `self-oracle.synthetic-0`,
  `self-oracle.synthetic-1`,
  `self-oracle.synthetic-2`,
  `self-oracle.synthetic-3`,
] as const

/**
 * A required difference: text that a violation's difference must contain, or
 * a pattern that it must match.
 */
export type CalibrationDifference =
  | `text match`
  | `text mismatch`
  | `pattern match`
  | `pattern mismatch`
  | `later text`
  | `later pattern`
  | `empty text`
  | `empty pattern`
export type SyntheticHistory = ReadonlyArray<number>

/** The kinds an `odd` spec records: in the data domain, or one outside it. */
export const oddKinds = [
  `domain`,
  `cycle`,
  `sparse`,
  `accessor`,
  `symbol-key`,
  `class`,
  `function`,
  `symbol`,
  `dom-exception`,
  `typed-array`,
  `date`,
  `array-holes-and-key`,
  `array-key`,
  `array-accessor`,
  `array-hidden`,
  `map-key`,
  `set-key`,
  `error-name-getter`,
  `error-message-getter`,
  `proxy`,
  `custom-prototype`,
  `anonymous-class`,
  `dotted-key`,
  `shared`,
  `deep`,
  `proxy-prototype-error`,
  `proxy-object-prototype`,
  `old-error`,
  `proxy-constructor`,
] as const
export type OddKind = (typeof oddKinds)[number]

/** The suite a `nested` spec registers its property in. */
export const outerSuite = `outer (nested)`
/** The ratio of a `bound` spec's work bound. */
export const WORK_RATIO = 1.25

/** The extra text a `shell` label carries: a shell expands or ends at each. */
export const shellText = `$HOME \`true\` 'q' "q" \\`

export type SyntheticSpec = {
  id: (typeof syntheticIds)[number]
  source:
    | { kind: `generated`; runs: number; seed: number }
    | { kind: `enumerated`; histories: ReadonlyArray<SyntheticHistory> }
  /** A second fixed seed, ten times the first, whose text the first's extends. */
  secondSeed?: boolean
  /**
   * The bases each constructed history runs (the property's `bases`); absent
   * leaves the framework's default. 0 and 1.5 are not whole numbers of at
   * least 1, so they fail the load.
   */
  bases?: number
  /**
   * The bases each constructed history draws from the run's random seed,
   * after its fixed ones (the property's `drawnBases`); absent leaves none.
   * -1 and 0.5 are not whole numbers of at least 0, so they fail the load.
   */
  drawnBases?: number
  /** Required states; each must be entered by a constructed history. */
  states: ReadonlyArray<string>
  constructed: ReadonlyArray<{
    name: string
    prefix: SyntheticHistory
    enters: ReadonlyArray<string>
    /** This history's own `drawnBases`; absent takes the property's. */
    drawnBases?: number
  }>
  fixed: ReadonlyArray<{
    name: string
    history: SyntheticHistory
    enters?: ReadonlyArray<string>
    /** Unrelated declaration metadata, not a construction. */
    buildMetadata?: `own` | `inherited`
  }>
  /**
   * A `.map` the arbitrary applies, with or without an unmapper, to the whole
   * history or to each item; absent, only a form maps, with an unmapper.
   */
  arbitraryMap?: { unmapper: boolean; at: `history` | `item` }
  /** An enumerated source's required and measured states; absent, a plain list. */
  enumeratedStates?: {
    states: ReadonlyArray<string>
    measured: ReadonlyArray<string>
    /** Adds a generated source's `constructed`, or binds the first declared state to a probe. */
    enumeratedShape?: `extra key` | `probe state`
  }
  /** The first constructed history's build throws `synthetic build failed`. */
  throwingBuild?: boolean
  nondeterministic: boolean
  calibrations: ReadonlyArray<{
    name: string
    kind:
      | `right`
      | `wrong-law`
      | `no-op`
      | `driver`
      | `driver-last`
      | `driver-spin`
      | `driver-spin-throws`
      | `inapplicable`
      | `throws`
      | `clock`
      | `corrupt-throws`
      | `judge-throws`
      | `judge-driver-throws`
    /** The difference the calibration requires, as text or a pattern, matching or not; absent, none. */
    difference?: CalibrationDifference
    /** The wrong answer applies only to histories containing this item. */
    appliesTo?: 0 | 1
    /** Absent inherits the property default; null explicitly stays unbound. */
    history?: SyntheticSpec[`calibrationHistory`] | null
  }>
  /** The proposed binding, passed structurally so the unchanged framework can be judged. */
  calibrationHistory?:
    | { constructed: string }
    | { fixed: string }
    | { enumerated: number | string }
  /** Harmless inherited selector keys do not change the one authored own key. */
  selectorPrototype?: `plain` | `fixed` | `constructed` | `enumerated`
  /** Preserve generated variation while testing builder identity and consumed plans. */
  isolatedPlans?: boolean
  identityHistories?: boolean
  /** Public alpha-renaming of logical saw-0; the production probe id stays fixed. */
  probeName?: string
  probeBinding?:
    | `empty`
    | `inferred`
    | `explicit`
    | `no-absence`
    | `null-entered`
    | `null-binding`
    | `false-binding`
    | `zero-binding`
  /** Independent public selectors for the two clean opposite premises. */
  probeEntered?: { fixed: string } | { constructed: string }
  probeNotEntered?: { fixed: string } | { constructed: string }
  duplicateHistoryNames?: boolean
  /** `observe`: the driver reports reach itself, the framework's default. */
  reachVia: `reached` | `observe`
  /** Each history takes about 300 ms; with `timeout`, tests outlive it. */
  slow?: boolean
  timeout?: number
  /** The check reports the item's value, a number, as its difference. */
  numberDifference?: boolean
  /** In a campaign, a history that holds a 4 takes about 2 s; elsewhere, no time. */
  slowShrink?: boolean
  /** Registers under an id no oracle configuration knows. */
  unregistered?: boolean
  /** How the driver calls the probe bound to `saw-0`; absent, no probe. */
  probe?: `agree` | `always` | `never` | `unreached` | `late`
  /** Reports `saw-0` as reached in every history. */
  overReport?: boolean
  /** Reports a state outside the declaration, without changing the item language. */
  extraReach?: boolean | `calibration`
  /** Registers the same property repeatedly in named enclosing suites. */
  warningProbe?: boolean
  calibrationNames?: `indexed` | `varied` | `astral`
  /** Calls a probe no state binds on every run, entering it on every other one, and once more after its history ended, and a second one on every other run only. */
  noisyProbe?: boolean
  /** In a determinism test, calls the probe bound to `saw-0` once more: `entry` on every run, entering it on every other one; `presence` on every other run, not entering it. */
  boundNoise?: `entry` | `presence`
  /** A `late` spec's late probe call is made by work that catches what the call throws. */
  lateCaught?: boolean
  /** A `late` spec's late probe call is made while `queueMicrotask` is faked, and the real one is restored before the fake queue runs. */
  lateFaked?: boolean
  /** Fakes queueMicrotask before the child first imports the package. */
  preloadFake?: boolean
  /** Also binds `saw-1` to `synthetic#saw-1`, called with whether the history holds a 1, before the `saw-0` probe's call on every other run. */
  pairedProbe?: boolean
  pairedMode?: `agree` | `always` | `never` | `unreached`
  pairedSelected?: boolean
  /** `missing` omits `predict` for a bound probe; `extra` passes it unbound. */
  predictMode?: `missing` | `extra`
  /** The `owns` option as the gap report reads it: a list, an empty list, a string, or a list with a non-string entry. */
  ownsMode?: `list` | `empty` | `string` | `bad entry`
  /** The `work` option: a bound of `WORK_RATIO`, a ratio below 1, one that is not finite, or `null`, which plain JavaScript can pass. */
  workMode?: `bound` | `below one` | `not finite` | `null`
  /** Runs every history on a controlled clock, where a 7 spins it. */
  clock?: boolean
  /** How the property holds a history's items; the array itself when absent. */
  form?: `bigint` | `map` | `lossy` | `error` | `errors` | `boxed` | `trap`
  /** An enumerated label with shell characters, no label at all, or one that names a framework test for the first history. */
  labelStyle?: `shell` | `default` | `reserved-reach` | `reserved-determinism`
  /** Registers the property inside `describe(outerSuite)`. */
  nested?: boolean
  /** Records -0 and 0 on alternate runs, last. */
  zeroNoise?: boolean
  /** Records an object whose key order alternates between runs, last. */
  orderNoise?: boolean
  /** Records a fresh function named `tool` on every run, last. */
  /** What the driver records first, at checkpoint `odd`, as `{ reason }`. */
  odd?: OddKind
  /** A model that throws on a trace with fewer items than the history. */
  strictModel?: boolean
  /** A model that throws on any trace holding an item 7. */
  sevenModel?: boolean
  /** Records an Error whose requestId alternates between runs, last. */
  errorNoise?: boolean
  /** Records, last, an Error with no message and one with '' on alternate runs: the same data. */
  emptyMessage?: boolean
  /** On a controlled clock, throws right after a 7 spins it. */
  throwOnSpin?: boolean
  /** A 6 throws a null-prototype object instead of an Error. */
  oddThrow?: boolean
  /** A 6 throws a DOMException instead of an Error. */
  domThrow?: boolean
  /** Observes a live array and Map at two checkpoints, changing them between. */
  liveNoise?: boolean
  /** Observes a live array, then puts a Date in it. */
  liveDate?: boolean
  /** Observes a list from another realm, which the check compares with differs. */
  realmCheck?: boolean
  /** Observes an object, then changes it; the check compares what was observed. */
  snapshotCheck?: boolean
  /** The check compares two equal lists 20,000 links deep with differs. */
  deepCheck?: boolean
  /**
   * Its file runs as a gap-report mutant copy runs: the switch
   * `globalThis.__oracleFirstFailure` is on, so a failing unit stops at its
   * first failure.
   */
  firstFailure?: boolean
}

/** One item of the synthetic language, mostly an ordinary one. */
export const syntheticItem: fc.Arbitrary<number> = fc.oneof(
  { arbitrary: fc.integer({ min: 0, max: 2 }), weight: 6 },
  { arbitrary: fc.constantFrom(3, 4, 6, 7), weight: 1 },
)
export const historyOf = (item: fc.Arbitrary<number>) =>
  fc.array(item, { minLength: 1, maxLength: 3 })
/** The synthetic language: one to three items, mostly ordinary ones. */
export const syntheticArbitrary: fc.Arbitrary<SyntheticHistory> =
  historyOf(syntheticItem)
