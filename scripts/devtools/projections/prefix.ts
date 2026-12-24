import type { Pair } from '../projection.ts'

export default {
  kind: 'pair',
  property: 'comparison.array-first-difference',
  title: 'Collation calls with and without a shared prefix',
  axes: ['No prefix', 'With prefix'],
  note: 'Compare the first array pair in each batch. Each line joins two callback counts for the same draw. Number comparisons bypass the custom callback.',
  measure({ history, trace }) {
    const h = history as { mode?: string; prefix?: Array<unknown> } | undefined
    const batches = trace?.filter((t) => t.checkpoint === 'array returns')
    if (!Array.isArray(h?.prefix) || !h.mode || batches?.length !== 2) return
    const [x, y] = batches.map((t) =>
      Array.isArray(t.value)
        ? (t.value[0] as { calls?: number } | undefined)?.calls
        : undefined,
    )
    if (typeof x !== 'number' || typeof y !== 'number') return
    return {
      x,
      y,
      series: h.mode === 'number' ? 'Numbers' : 'Custom strings',
      context: ['0 shared', h.prefix.length + 1 + ' shared'],
    }
  },
} satisfies Pair
