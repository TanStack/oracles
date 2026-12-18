/** What the runner records, raw and never reduced (design grammar v2 FP10). */

/** One arm of a measurement. */
export interface RawArm {
  /** Wall ms of each timed batch, in the order taken. */
  readonly batchMs: ReadonlyArray<number>
  /** Runs per batch. */
  readonly inner: number
  /** When each batch began, in ms from the stage's start. */
  readonly startMs: ReadonlyArray<number>
  /** Sampled heap bytes of single runs, one per allocation sample. */
  readonly allocBytes: ReadonlyArray<number>
  /** Whether any run returned a promise. */
  readonly awaited: boolean
}

/** A ladder point: the workload's arm at one size and how long the point took. */
export interface RawLadderPoint {
  readonly n: number
  readonly arm: RawArm
  /** Wall ms the point took: warm-up excluded, allocation sampling included. */
  readonly elapsedMs: number
}

/** The workload's one warm-up (Kyle's prototype: warm until block medians agree). */
export interface RawWarmup {
  readonly ms: number
  readonly calls: number
  /** Whether two consecutive block medians agreed within 15% before the cap. */
  readonly converged: boolean
}

export interface RawLadder {
  readonly desc: string
  readonly cold: boolean
  readonly warmup: RawWarmup
  readonly points: ReadonlyArray<RawLadderPoint>
}

/** Two of the target's own workloads whose costs the spec relates (a against b). */
export interface RawRelation {
  readonly id: string
  /** `variant` for an implicit `x@v` against `x`; otherwise the spec's kind. */
  readonly kind: string
  readonly a: string
  readonly b: string
  readonly expect: `a-slower` | `a-faster` | `no-difference` | null
}
