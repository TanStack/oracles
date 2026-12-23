// Only work with displayed values. Repetition is evidence for a possible
// pairing, never for a particular intervention or for a temporal order.
const observations = (r) =>
  Array.isArray(r.trace) ? r.trace.filter((t) => t?.checkpoint !== 'reach') : []
const clipped = (v) =>
  typeof v === 'string' && (v.includes('… (clipped)') || /^⟨.*⟩$/.test(v))
function* fields(v, pair, label = '', path = []) {
  if (path.length > 3 || clipped(v)) return
  if (Array.isArray(v)) {
    if (v.some(clipped)) return
    if (!pair) yield { label: label + '.length', path, kind: 'length' }
    // Only expand small, fixed-width batches of records. Preserve ordered
    // lists as a single field for equality (including empty lists).
    else if (
      !path.length &&
      v.length > 0 &&
      v.length <= 8 &&
      v.every((e) => e && typeof e === 'object' && !Array.isArray(e))
    ) {
      for (const [i, e] of v.entries())
        for (const f of fields(e, true, label + '[' + i + ']', [i]))
          yield { ...f, width: v.length }
    } else yield { label, path, kind: 'list' }
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v).slice(0, 24)) {
      if (!pair && /^(id|key|seed|timestamp)$/i.test(k)) continue
      yield* fields(v[k], pair, label + '.' + k, [...path, k])
    }
  } else if (
    Number.isFinite(v) ||
    (pair && ['string', 'boolean'].includes(typeof v))
  )
    yield { label, path, kind: typeof v }
}
function read(value, field) {
  if (field.width && (!Array.isArray(value) || value.length !== field.width))
    return
  for (const k of field.path) {
    if (value == null || !Object.hasOwn(value, k)) return
    value = value[k]
  }
  switch (field.kind) {
    case 'length':
      return Array.isArray(value) && !value.some(clipped)
        ? value.length
        : undefined
    case 'list': {
      if (!Array.isArray(value)) return
      const s = JSON.stringify(value)
      if (!s.includes('… (clipped)') && !s.includes('⟨')) return s
      return
    }
    case 'number':
      return Number.isFinite(value) ? value : undefined
    default:
      return typeof value === field.kind && !clipped(value) ? value : undefined
  }
}
// Center tied ranks so the dot product of two unit vectors is Spearman's rho.
function ranks(xs) {
  const sorted = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b])
  const r = []
  for (let i = 0; i < xs.length;) {
    let j = i + 1
    while (j < xs.length && xs[sorted[j]] === xs[sorted[i]]) j++
    const rank = (i + j - xs.length) / 2
    while (i < j) r[sorted[i++]] = rank
  }
  const norm = Math.hypot(...r)
  return norm ? r.map((x) => x / norm) : undefined
}
const distinct = (xs) => new Set(xs).size
function limited(iterator) {
  const out = []
  for (const v of iterator) {
    out.push(v)
    if (out.length === 24) break
  }
  return out
}
export function inferExperiments(rows) {
  const draws = rows.filter((r) => r.source === 'generated')
  if (draws.length < 12) return []
  const batch = observations(draws[0])
  const name = batch[0]?.checkpoint
  const pair = batch.length === 2
  if (!name || (!pair && batch.length !== 1)) return []
  const match = (r) => {
    const ts = observations(r)
    return ts.length === batch.length && ts.every((t) => t?.checkpoint === name)
      ? ts
      : undefined
  }
  const traces = draws.map(match)
  if (traces.some((ts) => !ts)) return []
  const pairs = [],
    outputs = []
  for (const field of limited(fields(batch[0].value, pair, name))) {
    const values = (ts) => ts?.map((t) => read(t.value, field))
    const samples = traces.map(values)
    if (samples.some((v) => v.includes(undefined))) continue
    if (pair) {
      const changed = samples.filter(([x, y]) => x !== y).length
      pairs.push({
        kind: 'pair',
        title: field.label,
        axes: ['First observation', 'Second observation'],
        changed,
        note:
          'Two “' +
          name +
          '” checkpoints in each of ' +
          draws.length +
          ' draws. Compare displayed values within each history. The reason for repeating the checkpoint is unknown.',
        measure(r) {
          const v = values(match(r))
          if (v && !v.includes(undefined)) return { x: v[0], y: v[1] }
        },
      })
    }
    if (!['number', 'length'].includes(field.kind)) continue
    const response = (ts) => {
      const v = values(ts)
      if (v && !v.includes(undefined)) return pair ? v[1] - v[0] : v[0]
    }
    const ys = traces.map(response)
    if (!ys.every(Number.isFinite)) continue
    const rank = ranks(ys)
    if (rank)
      outputs.push({
        label: (pair ? 'Δ ' : '') + field.label,
        rank,
        response,
        ys,
        derived: field.kind === 'length',
      })
  }
  const curves = []
  if (outputs.length)
    for (const field of limited(fields(draws[0].history, false, 'input'))) {
      const input = (r) => read(r.history, field)
      const xs = draws.map(input)
      if (!xs.every(Number.isFinite) || distinct(xs) < 3) continue
      const rank = ranks(xs)
      for (const { label, rank: other, response, ys, derived } of outputs) {
        if (xs.every((x, i) => x === ys[i])) continue
        const rho = rank.reduce((sum, x, i) => sum + x * other[i], 0)
        if (Math.abs(rho) < 0.35) continue
        curves.push({
          kind: 'curve',
          title: field.label + ' × ' + label,
          axes: [field.label, label],
          rho,
          derived,
          note:
            'Spearman ρ = ' +
            rho.toFixed(2) +
            ' across ' +
            draws.length +
            ' generated draws. Ranked among candidate fields. Other inputs vary too. This association may be incidental.',
          measure(r) {
            return { x: input(r), y: response(match(r)) }
          },
        })
      }
    }
  return [
    ...pairs.sort((a, b) => b.changed - a.changed),
    ...curves
      .sort(
        (a, b) =>
          Number(a.derived) - Number(b.derived) ||
          Math.abs(b.rho) - Math.abs(a.rho),
      )
      .slice(0, 4),
  ]
}
