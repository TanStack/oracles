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

/** A ladder point: the subject arm, and the twin arm sampled in alternation with it. */
export interface RawLadderPoint {
  readonly n: number
  readonly arms: { readonly subject: RawArm; readonly twin?: RawArm }
}

export interface RawLadder {
  readonly desc: string
  readonly cold: boolean
  readonly points: ReadonlyArray<RawLadderPoint>
}
