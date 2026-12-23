import type { Matrix } from '../projection.ts'

export default {
  kind: 'matrix',
  property: 'evaluators.in',
  title: 'Which IN results occur for each list source?',
  rows: ['Constant list', 'List from row'],
  columns: ['False', 'True', 'Unknown'],
  cell({ history, trace }) {
    const source = (history as { listFromRow?: unknown } | null)?.listFromRow
    const result = trace?.find(
      (t) => t.checkpoint === 'evaluation returned',
    )?.value
    if (
      typeof source !== 'boolean' ||
      (typeof result !== 'boolean' && result !== null)
    )
      return
    return [Number(source), result === null ? 2 : Number(result)]
  },
  note: 'Each case records the requested row after a warm-up. A null or undefined operand gives an unknown result.',
} satisfies Matrix
