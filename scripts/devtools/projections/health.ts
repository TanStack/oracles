import type { Projection } from '../projection.ts'

// A reload can report a single peer. Find peer 0 by identity and leave a
// gap when it is absent, already cleaned up, or the observation is incomplete.
function visible(value: unknown) {
  if (!Array.isArray(value)) return
  const view = value.find((entry) => entry?.peer === 0)?.pooled
  if (!Array.isArray(view?.rows)) return
  switch (view.status) {
    case 'loading':
      return 'Loading'
    case 'error':
      return view.rows.length ? 'Error with rows' : 'Error without rows'
    case 'ready':
      return 'Ready'
    default:
      return undefined
  }
}

export default {
  property: 'pooled-live-query.failure',
  title: 'Does pooled peer 0 keep rows on failure?',
  states: ['Loading', 'Error without rows', 'Error with rows', 'Ready'],
  state: ({ value }) => visible(value),
  step(from, to) {
    const next = visible(to.value)
    if (!next) return
    if (next === visible(from.value)) return 'Same group'
    if (next === 'Error without rows') return 'Fail empty'
    if (next === 'Error with rows') return 'Fail with rows'
    if (next === 'Ready')
      return to.label.endsWith(' pooled') ? 'Reload' : 'Show ready'
    return 'Start loading'
  },
} satisfies Projection
