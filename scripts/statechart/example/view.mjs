export const title = 'What happens after you cancel a search?'

export function state({ phase, cancelled, visible }) {
  if (phase === 'idle') return 'Search ready'
  if (phase === 'pending') return cancelled ? 'Search cancelled' : 'Searching'
  if (!cancelled) return 'Result shown'
  return visible ? 'Stale result shown' : 'Late reply ignored'
}

export function step(action, from) {
  if (action === 'Send') return 'Submit search'
  if (action === 'Cancel') return 'Press cancel'
  if (action === 'Reply')
    return from.cancelled ? 'Late reply arrives' : 'Reply arrives'
  return 'Stay on page'
}

export function group({ phase, cancelled }) {
  if (cancelled) return 'Cancelled'
  return phase === 'done' ? 'Complete' : 'Search'
}

export const colors = {
  Search: 'blue',
  Complete: 'teal',
  Cancelled: 'orange',
}
