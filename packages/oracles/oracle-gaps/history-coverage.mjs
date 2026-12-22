// Runs only in the first, clean pass. Never retain a caller's arguments,
// including unrecognized string values. Walking a getter or a proxy to
// explain the check could itself change the behavior being checked.
import { AsyncLocalStorage } from 'node:async_hooks'
import { types } from 'node:util'

// Capture inspection primitives before a user's driver installs spies. These
// lookups explain a call; they must not themselves become user-observed work.
const descriptorOf = Object.getOwnPropertyDescriptor
const hasOwn = Object.hasOwn
const stringify = JSON.stringify
const stringOf = String
const isProxy = types.isProxy
const includes = Function.call.bind(Array.prototype.includes)

function valueOf(value, { path, values }) {
  for (const part of path) {
    if (value === null || typeof value !== 'object' || isProxy(value))
      return 'unknown'
    const descriptor = descriptorOf(value, part)
    if (!descriptor) return 'absent'
    if (!hasOwn(descriptor, 'value')) return 'unknown'
    value = descriptor.value
  }
  if (
    value !== null &&
    !includes(['string', 'boolean', 'number', 'undefined'], typeof value)
  )
    return 'unknown'
  const literal = typeof value === 'string' ? stringify(value) : stringOf(value)
  return includes(values, literal) ? literal : 'other'
}

export function createCoverage(fields) {
  const scope = new AsyncLocalStorage()
  const loaded = new Set()
  const tests = new Map()
  const state = () => ({
    histories: 0,
    events: new Map(),
  })
  const closed = new Set()
  const keyOf = ({ property, unit }) => stringify([property, unit])

  // Sum repeats within a draw but count that draw just once. A test row
  // represents a single registered unit. Keep one witness per distinct fact.
  function add(key, fact) {
    const ctx = scope.getStore()
    if (
      !ctx?.phase ||
      !ctx.frame.live ||
      ctx.frame.signal?.aborted ||
      ctx.frame.owner.closed
    )
      return
    const { phase, frame } = ctx
    const { events } = frame.owner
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
      const key = keyOf(meta)
      if (signal?.aborted || closed.has(key)) return scope.run(undefined, run)
      const owner = tests.get(key) ?? state()
      tests.set(key, owner)
      const { index, ...location } = meta
      owner.unit ??= location
      owner.histories++
      const frame = {
        owner,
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
      return current && (phase === 'driver' || current.phase)
        ? scope.run({ frame: current.frame, phase }, run)
        : run()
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
    finish(location) {
      const key = keyOf(location)
      const owner = tests.get(key) ?? state()
      const row = {
        ...owner.unit,
        histories: owner.histories,
        loaded: [...loaded],
        events: [...owner.events.values()],
      }
      owner.closed = true
      closed.add(key)
      tests.delete(key)
      return row
    },
  }
}
