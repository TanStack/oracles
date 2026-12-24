import type { Projection } from '../projection.ts'

// Hydration can keep the observer ready after the source has cleaned up.
// Read the visible snapshot, leaving skipped commands as gaps.
function visible(value: unknown) {
  const cut = value as { output?: { view?: { status?: string } } } | null
  switch (cut?.output?.view?.status) {
    case 'loading':
      return 'Loading'
    case 'ready':
      return 'Ready'
    case 'error':
    case 'crashed':
      return 'Failed'
    case 'cleaned-up':
      return 'Cleaned up'
    default:
      return undefined
  }
}

export default {
  property: 'live-query-observer.hydration-terminal',
  title: 'What status does the observer show?',
  states: ['Loading', 'Ready', 'Failed', 'Cleaned up'],
  state: ({ value }) => visible(value),
  step(from, to) {
    const next = visible(to.value)
    if (!next) return undefined
    if (next === visible(from.value)) return 'Same group'
    return {
      Loading: 'Show loading',
      Ready: 'Show ready',
      Failed: 'Show failure',
      'Cleaned up': 'Show cleanup',
    }[next]
  },
} satisfies Projection
