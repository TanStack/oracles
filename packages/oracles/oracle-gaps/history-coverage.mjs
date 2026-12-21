// Runs only in the first, clean pass. Never retain a caller's arguments,
// including unrecognized string values. Walking a getter or a proxy to
// explain the check could itself change the behavior being checked.
import { AsyncLocalStorage } from 'node:async_hooks'
import { types } from 'node:util'

function valueOf(value, { path, values }) {
  for (const part of path) {
    if (value === null || typeof value !== 'object' || types.isProxy(value))
      return 'unknown'
    const descriptor = Object.getOwnPropertyDescriptor(value, part)
    if (!descriptor) return 'absent'
    if (!Object.hasOwn(descriptor, 'value')) return 'unknown'
    value = descriptor.value
  }
  if (
    value !== null &&
    !['string', 'boolean', 'number', 'undefined'].includes(typeof value)
  )
    return 'unknown'
  const literal =
    typeof value === 'string' ? JSON.stringify(value) : String(value)
  return values.includes(literal) ? literal : 'other'
}

export function createCoverage(fields) {
  const scope = new AsyncLocalStorage()
  const loaded = new Set()
  const events = new Map()
  let unit
  let histories = 0

  // Sum repeats within a draw but count that draw just once. A test row
  // represents a single registered unit. Keep one witness per distinct fact.
  function add(key, fact) {
    const ctx = scope.getStore()
    if (!ctx?.phase || !ctx.frame.live || ctx.frame.signal?.aborted) return
    const { phase, frame } = ctx
    const id = phase + ':' + key
    let event = events.get(id)
    if (!event) {
      event = {
        ...fact,
        phase,
        hits: 0,
        histories: 0,
        witness: frame.index,
        witnessSeed: frame.seed,
      }
      events.set(id, event)
    }
    event.hits++
    if (!frame.seen.has(id)) {
      frame.seen.add(id)
      event.histories++
    }
  }

  return {
    async history(meta, run, signal) {
      const { index, ...location } = meta
      unit ??= location
      histories++
      const frame = {
        index,
        seed: meta.seed,
        signal,
        seen: new Set(),
        live: true,
      }
      try {
        return await scope.run({ frame }, run)
      } finally {
        frame.live = false
      }
    },
    phase(phase, run) {
      const current = scope.getStore()
      return current ? scope.run({ frame: current.frame, phase }, run) : run()
    },
    entry(file, start, args) {
      if (start === -1) {
        loaded.add(file)
        return
      }
      if (!scope.getStore()?.phase) return
      const body = file + ':' + start
      add('e:' + body, { kind: 'entry', body })
      for (const [slot, field] of (fields[body] ?? []).entries()) {
        const { index, path } = field
        const value = valueOf(args[index], field)
        add(`v:${body}:${slot}:${value}`, {
          kind: 'argument',
          body,
          index,
          path,
          value,
        })
      }
    },
    site(site) {
      add('s:' + site, { kind: 'site', site })
    },
    outcome(site, value) {
      add(`b:${site}:${value}`, { kind: 'branch', site, value })
    },
    checkpoint(checkpoint) {
      add('c:' + checkpoint, { kind: 'checkpoint', checkpoint })
    },
    finish() {
      const row = {
        ...unit,
        histories,
        loaded: [...loaded],
        events: [...events.values()],
      }
      unit = undefined
      histories = 0
      events.clear()
      return row
    },
  }
}
