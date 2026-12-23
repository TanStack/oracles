import type { Matrix } from '../projection.ts'

export default {
  kind: 'matrix',
  property: 'cursor.sent-boundary',
  title: 'Does the cursor see both a tie and a later row?',
  rows: ['Ranked boundary', 'Nullish boundary'],
  columns: ['Neither', 'Tie only', 'After only', 'Both'],
  cell({ trace }) {
    const sent = trace?.find((t) => t.checkpoint === 'sent')?.value as
      { boundary?: unknown; current?: unknown; from?: unknown } | undefined
    if (!Array.isArray(sent?.current) || !Array.isArray(sent.from)) return
    // The driver records an undefined boundary by name, separately from null.
    const nullish = sent.boundary === null || sent.boundary === 'undefined'
    if (!nullish && typeof sent.boundary !== 'number') return
    const column =
      Number(sent.current.includes(true)) + 2 * Number(sent.from.includes(true))
    return [nullish ? 1 : 0, column]
  },
  note: 'Each case tests all candidates against the sent cursor. “Both” means a tie and a later candidate in the requested order.',
} satisfies Matrix
