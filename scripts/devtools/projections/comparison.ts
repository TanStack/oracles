import type { Matrix } from '../projection.ts'

const modes = [
  'number asc',
  'number desc',
  'custom string asc',
  'custom string desc',
]

function calls(batch: unknown) {
  const pair = Array.isArray(batch)
    ? (batch[0] as { calls?: unknown } | undefined)
    : undefined
  if (typeof pair?.calls === 'number' && Number.isSafeInteger(pair.calls))
    return pair.calls
}

export default {
  kind: 'matrix',
  property: 'comparison.array-first-difference',
  title: 'How many extra collation calls does a shared prefix cost?',
  rows: modes,
  columns: ['No change', '+1', '+2', '+3', '+4', '+5', 'Other'],
  cell({ reached, trace }) {
    const row = modes.findIndex((mode) => reached.includes(mode))
    const batches = trace?.filter((t) => t.checkpoint === 'array returns')
    if (row < 0 || batches?.length !== 2) return
    const before = calls(batches[0]?.value)
    const after = calls(batches[1]?.value)
    if (before === undefined || after === undefined) return
    const extra = after - before
    return [row, extra >= 0 && extra <= 5 ? extra : 6]
  },
  note: 'First pair in each batch, with and without a shared prefix of 1–5 elements. Number comparisons bypass the custom callback.',
} satisfies Matrix
