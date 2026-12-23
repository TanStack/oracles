// Values are the same bounded, serializable observations shown in the inspector.
export type Frame = {
  value: unknown
  model: unknown
  label: string
  i: number
  command?: string
}

export type Projection = {
  property: string
  title: string
  // Display order only. Unobserved states do not imply reachability.
  states: ReadonlyArray<string>
  // Return undefined to leave a gap in this recording.
  state: (frame: Frame) => string | undefined
  step?: (from: Frame, to: Frame) => string | undefined
}

export type Matrix = {
  kind: 'matrix'
  property: string
  title: string
  rows: ReadonlyArray<string>
  columns: ReadonlyArray<string>
  note: string
  // One case per input. Leave irrelevant inputs outside this particular grid.
  cell: (row: {
    history: unknown
    trace?: ReadonlyArray<{ checkpoint: string; value: unknown }>
    reached: ReadonlyArray<string>
    expected: unknown
  }) => readonly [number, number] | undefined
}
