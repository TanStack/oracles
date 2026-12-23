// This module is loaded inside the consumer's Vitest worker. Keep all state
// local to a preview. Display values never go back into the model or driver.
import { types } from 'node:util'
import { createRequire } from 'node:module'
import { appendFileSync } from 'node:fs'

function display(value) {
  let remaining = 4000
  const stack = new Set()
  const clip = '… (clipped)'
  function visit(v, depth) {
    if (--remaining < 0 || depth > 14) return clip
    if (typeof v === 'string')
      return v.length > 4000 ? v.slice(0, 4000) + clip : v
    if (typeof v === 'number') {
      if (Object.is(v, -0)) return '⟨-0⟩'
      if (!Number.isFinite(v)) return '⟨' + String(v) + '⟩'
    }
    if (typeof v === 'bigint') return '⟨' + v + 'n⟩'
    if (v === undefined) return '⟨undefined⟩'
    if (typeof v === 'function' || typeof v === 'symbol')
      return '⟨' + typeof v + '⟩'
    if (v === null || typeof v !== 'object') return v
    if (types.isProxy(v)) return '⟨proxy⟩'
    if (stack.has(v)) return '⟨cycle⟩'
    stack.add(v)
    const next = (x) => visit(x, depth + 1)
    let out
    if (types.isMap(v) || types.isSet(v)) {
      const map = types.isMap(v)
      const list = []
      for (const item of map
        ? Map.prototype.entries.call(v)
        : Set.prototype.values.call(v)) {
        if (remaining <= 0 || list.length >= 256) {
          list.push(clip)
          break
        }
        list.push(next(item))
      }
      out = { [map ? '⟨Map⟩' : '⟨Set⟩']: list }
    } else {
      out = Array.isArray(v) ? [] : Object.create(null)
      const keys = Object.keys(v)
      if (types.isNativeError(v) && !keys.includes('message'))
        keys.unshift('message')
      let count = 0
      for (const k of keys) {
        if (remaining <= 0 || count++ >= 256) {
          out[Array.isArray(v) ? out.length : '…'] = clip
          break
        }
        const d = Object.getOwnPropertyDescriptor(v, k)
        out[k] = d && 'value' in d ? next(d.value) : '⟨accessor⟩'
      }
    }
    stack.delete(v)
    return out
  }
  try {
    return visit(value, 0)
  } catch {
    return '⟨unavailable⟩'
  }
}

function* examples(options, source, { seed, samples }, { fc, buildBases }) {
  if (source.enumerated) {
    for (const [i, history] of source.enumerated.slice(0, samples).entries())
      yield {
        source: 'enumerated',
        name: options.label?.(history) ?? 'Case ' + (i + 1),
        history,
      }
    return
  }
  const { arbitrary } = source
  for (const [i, history] of fc
    .sample(arbitrary, { seed, numRuns: samples })
    .entries())
    yield { source: 'generated', name: 'Draw ' + (i + 1), history }
  for (const [i, c] of (source.constructed ?? []).entries()) {
    const [history] = buildBases(options.id, arbitrary, c, seed + i, 1)
    yield { source: 'constructed', name: c.name, history, enters: c.enters }
  }
  for (const { history, name, enters } of source.fixed ?? [])
    yield { source: 'fixed', name, history, enters }
}

const message = (e) => String(e?.stack ?? e).slice(0, 3000)
// Only a CLI-supplied module can add histories. Keep native draws and
// constructions first, even when the sweep fails or fills the preview.
async function* previews(options, source, settings, runtime) {
  yield* examples(options, source, settings, runtime)
  if (!settings.sweep) return
  try {
    // Node loads this trusted module outside the consumer's Vite root.
    const { default: sweep } = createRequire(settings.sweep)(settings.sweep)
    if (typeof sweep !== 'function')
      throw new Error(
        'Expected a default export function taking a property ID.',
      )
    for await (const item of await sweep(options.id)) {
      if (
        typeof item?.name !== 'string' ||
        !item.name.trim() ||
        !Object.hasOwn(item, 'history')
      )
        throw new Error(
          'Expected a { name, history } entry with a nonempty name.',
        )
      yield { source: 'sweep', name: item.name, history: item.history }
    }
  } catch (e) {
    throw new Error('--sweep ' + settings.sweep + '\n' + message(e))
  }
}
export async function preview(options, settings, runtime) {
  const { id, histories, law, owns, calibrations = [] } = options
  const s = Array.isArray(histories) ? { enumerated: histories } : histories
  const { states = [], measured = [] } = s
  const probes = new Map(
    [...states, ...measured]
      .filter((x) => typeof x !== 'string')
      .map((x) => [x.name, x.probe]),
  )
  const labels = (list) => list.map((x) => (typeof x === 'string' ? x : x.name))
  const result = {
    id,
    law,
    owns,
    states: labels(states),
    measured: labels(measured),
    probes: Object.fromEntries(probes),
    calibrations: calibrations.map(({ name, law }) => ({ name, law })),
    runs: s.runs,
    total: s.enumerated?.length,
    code: Object.fromEntries(
      ['resolve', 'model', 'driver', 'check', 'reached', 'predict']
        .filter((k) => options[k])
        .map((k) => [k, String(options[k]).slice(0, 12000)]),
    ),
    rows: [],
  }
  const write = (event) =>
    appendFileSync(settings.out, JSON.stringify(event) + '\n')
  write({ begin: id })
  try {
    if (!settings.inputs && probes.size > 0 !== !!options.predict)
      throw new Error('Probe bindings and predict must be supplied together.')
    let bytes = 0
    const limit =
      'Stopped at the per-property preview limit (6 MiB or 1,000 histories).'
    for await (const { source, name, history, enters } of previews(
      options,
      s,
      settings,
      runtime,
    )) {
      if (result.rows.length >= 1000) {
        result.limit = limit
        break
      }
      const row = {
        source,
        name,
        history: display(history),
        verdict: { kind: 'input' },
        reached: [],
      }
      if (!settings.inputs) {
        try {
          const outcome = await runtime.runOne(
            {
              ...options,
              probes,
              resolve(h) {
                const plan = options.resolve ? options.resolve(h) : h
                if (plan !== h) row.plan = display(plan)
                return plan
              },
              model(plan, trace) {
                row.trace = display(trace)
                const expected = options.model(plan, trace)
                row.expected = display(expected)
                return expected
              },
            },
            history,
          )
          row.verdict = display(outcome.verdict)
          row.reached = [...outcome.reached]
          row.missed = enters?.filter((x) => !outcome.reached.has(x))
        } catch (error) {
          row.verdict = { kind: 'error', difference: message(error) }
        }
      }
      bytes += Buffer.byteLength(JSON.stringify(row))
      if (bytes > 6 * 1024 * 1024) {
        result.limit = limit
        break
      }
      result.rows.push(row)
    }
  } catch (error) {
    result.error = message(error)
  }
  write({ property: result })
}
