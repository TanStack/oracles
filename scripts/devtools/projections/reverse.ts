import type { Matrix } from '../projection.ts'

const paths = [
  'start read',
  'null cursor',
  'undefined cursor',
  'numeric cursor',
  'zero read',
  'rejected ties',
]

export default {
  kind: 'matrix',
  property: 'reverse-index.requested-null-placement',
  title: 'Which reads exercise reversed null placement?',
  rows: [
    'Asc · first → last',
    'Asc · last → first',
    'Desc · first → last',
    'Desc · last → first',
  ],
  columns: [
    'Start',
    'Null cursor',
    'Undefined cursor',
    'Numeric cursor',
    'Zero read',
    'Rejected ties',
  ],
  cell({ reached }) {
    for (const state of reached) {
      const match =
        /^(asc|desc) physical nulls (first|last), requested nulls (first|last), (.+)$/.exec(
          state,
        )
      if (!match || match[2] === match[3]) continue
      const column = paths.indexOf(match[4])
      const row = (match[1] === 'desc' ? 2 : 0) + (match[2] === 'last' ? 1 : 0)
      if (column >= 0) return [row, column]
    }
  },
  note: 'Rows show index direction and physical → requested null placement. Reads that keep the same placement are excluded.',
} satisfies Matrix
