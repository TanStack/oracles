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

export type RecordView = {
  name: string
  source: string
  trace?: ReadonlyArray<{ checkpoint: string; value: unknown }>
  history: unknown
  plan?: unknown
  expected: unknown
}

type Experiment = {
  property: string
  title: string
  axes: readonly [string, string]
  note: string
}

export type Pair = Experiment & {
  kind: 'pair'
  measure: (row: RecordView) =>
    | {
        x: number | string
        y: number | string
        series?: string
        context?: readonly [string, string]
      }
    | undefined
}
export type Curve = Experiment & {
  kind: 'curve'
  // Optional labels in order for binary outcomes at 0 and 1.
  outcomes?: readonly [string, string]
  threshold?: number
  // A linear upper bound through the origin for a given facet.
  ceilingSlope?: (facet: string) => number
  measure: (row: RecordView) =>
    | {
        x: number
        y: number
        facet?: string
        series?: string
        // Connect only measurements from a controlled sweep with one y per x.
        connect?: boolean
      }
    | undefined
}
