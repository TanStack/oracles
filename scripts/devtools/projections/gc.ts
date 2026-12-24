import type { Projection } from '../projection.ts'

// This fixture starts two empty collections. Track public rows in A and
// retirement in B. Empty A can itself be live or retired.
function snapshot(value: unknown) {
  const cut = value as {
    a?: { keys?: unknown }
    b?: { cleanedUp?: unknown }
  } | null
  if (!Array.isArray(cut?.a?.keys) || typeof cut.b?.cleanedUp !== 'boolean')
    return
  return { rows: cut.a.keys.length > 0, retired: cut.b.cleanedUp }
}

export default {
  property: 'collection-lifecycle.gc-persisting-transaction',
  title: 'Can A keep its rows when B retires?',
  states: [
    'A empty, B live',
    'A rows, B live',
    'A rows, B retired',
    'A empty, B retired',
  ],
  state({ value }) {
    const s = snapshot(value)
    if (!s) return
    return `${s.rows ? 'A rows' : 'A empty'}, B ${s.retired ? 'retired' : 'live'}`
  },
  step(from, to) {
    const a = snapshot(from.value)
    const b = snapshot(to.value)
    if (!a || !b) return
    if (a.retired !== b.retired && a.rows !== b.rows) return 'Both change'
    if (a.retired !== b.retired) return b.retired ? 'B retires' : 'B restarts'
    if (a.rows !== b.rows) return b.rows ? 'A shows rows' : 'A loses rows'
    return 'Same group'
  },
} satisfies Projection
