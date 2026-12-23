import type { Curve } from '../projection.ts'

export default {
  kind: 'curve',
  property: 'cursor.filtered-bounded-scan',
  title: 'How much work does arrival order add?',
  axes: ['Matching rows (m)', 'Collation calls'],
  note: 'The sweep holds the query and ranks fixed at each size. For ordinary draws, m is the observed unbounded result size and nulls can bypass the counter.',
  ceilingSlope: (facet) =>
    1 + 2 * Math.ceil(Math.log2(2 * Number(facet.split(' = ')[1]))),
  measure({ history, trace, source, name }) {
    const h = history as
      | {
          limit?: number
          rows?: Array<unknown>
          filter?: string
          changes?: Array<unknown>
        }
      | undefined
    const limit = h?.limit
    const value = trace?.find((t) => t.checkpoint === 'snapshots returned')
      ?.value as
      { unbounded?: Array<unknown>; boundedComparisons?: number } | undefined
    if (
      !limit ||
      !Array.isArray(value?.unbounded) ||
      value.unbounded.includes('… (clipped)') ||
      typeof value.boundedComparisons !== 'number'
    )
      return
    const controlled =
      source === 'sweep' &&
      h.filter === 'none' &&
      h.changes?.length === 0 &&
      Array.isArray(h.rows) &&
      !h.rows.includes('… (clipped)') &&
      /^(Ascending|Descending|Bit-reversed|Shuffle [1-5]) · m=\d+ · k=\d+$/.test(
        name,
      )
    const order = controlled ? name.split(' · ')[0] : source
    const shuffled = order.startsWith('Shuffle ')
    return {
      x: controlled ? h.rows!.length : value.unbounded.length,
      y: value.boundedComparisons,
      facet: 'k = ' + limit,
      series: shuffled ? 'Shuffled' : order,
      connect: controlled && !shuffled,
    }
  },
} satisfies Curve
