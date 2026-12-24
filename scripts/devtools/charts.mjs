export const esc = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export const uniq = (xs) => [...new Set(xs)]
export const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 + '%' : '—')
export const json = (x) => esc(JSON.stringify(x, null, 2) ?? 'unavailable')
export const problem = (r) =>
  r.verdict.kind === 'error' ||
  r.verdict.kind === 'violation' ||
  r.missed?.length
export const action = (x) =>
  [x?.type, x?.kind, x?.op, x?.command].find((v) => typeof v === 'string')
export function commands(row) {
  for (const v of [row.plan, row.history]) {
    const candidates = Array.isArray(v)
      ? [v, ...v.filter(Array.isArray)]
      : Object.values(v ?? {})
    const list = candidates.find(
      (xs) => Array.isArray(xs) && xs.length && xs.every((x) => action(x)),
    )
    if (list) return list
  }
  return []
}

// A checkpoint need not correspond to a command. When a trace contains a
// single nested sequence, offer that sequence separately from the raw trace.
export function frames(row) {
  const trace =
    row.trace?.filter(
      (t) => typeof t === 'object' && t?.checkpoint !== 'reach',
    ) ?? []
  const model = row.expected
  if (trace.length === 1) {
    const { checkpoint, value } = trace[0]
    for (const [key, xs] of Array.isArray(value)
      ? [['', value]]
      : Object.entries(value ?? {})) {
      const ys = Array.isArray(model) ? model : model?.[key]
      if (
        Array.isArray(xs) &&
        Array.isArray(ys) &&
        xs.length > 1 &&
        xs.length === ys.length &&
        xs.every((x) => x && typeof x === 'object')
      ) {
        return xs.map((v, i) => ({
          label: (key || checkpoint) + '[' + i + ']',
          value: v,
          model: ys[i],
          inferred: true,
        }))
      }
    }
  }
  const inferred =
    trace.length > 1 && Array.isArray(model) && model.length === trace.length
  return trace.map(({ checkpoint, value }, i) => ({
    label: checkpoint,
    value,
    model: inferred ? model[i] : model,
    inferred,
  }))
}

function discovery(rows, denom) {
  const seen = new Set()
  const points = rows.map((r, i) => {
    r.reached.forEach((s) => seen.add(s))
    return [
      (100 * (i + 1)) / rows.length,
      38 - (36 * seen.size) / Math.max(denom, 1),
    ]
  })
  const path = 'M0 38' + points.map(([x, y]) => ' H' + x + ' V' + y).join('')
  return `<svg class="curve" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Cumulative distinct states over generated histories">
  <path d="M0 2H100 M0 20H100 M0 38H100" stroke="#e8edf0" vector-effect="non-scaling-stroke"/>
  <path d="${path} V38 Z" fill="#d8f3ee"/><path d="${path}" stroke="#078477" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"/></svg>
  <div class="between subtle"><span>0</span><span>${rows.length} draws</span></div>`
}

export function overview(p, link) {
  const rows = p.rows
  const groups = uniq(rows.map((r) => r.source)).map((s) => [
    s,
    rows.filter((r) => r.source === s),
  ])
  const generated = rows.filter((r) => r.source === 'generated')
  const states = uniq([
    ...p.states,
    ...p.measured,
    ...rows.flatMap((r) => r.reached),
  ])
  const seen = new Set(generated.flatMap((r) => r.reached))
  const witnessed = new Set(
    rows.filter((r) => r.source === 'constructed').flatMap((r) => r.reached),
  )
  const absent = p.states.filter((s) => !seen.has(s) && witnessed.has(s))
  const issues = rows.filter(problem)
  const count = (group) => new Set(group.flatMap((r) => r.reached)).size
  const metric = (caption, n) =>
    `<div><b>${n}</b><small>${caption}</small></div>`
  const inputs = rows.every((r) => r.verdict.kind === 'input')
  const reach = !!states.length && !inputs
  const cards = `<div class="metrics">${metric('Histories', rows.length)}
    ${metric('Distinct displayed inputs', new Set(rows.map((r) => JSON.stringify(r.history))).size)}
    ${
      inputs
        ? metric('Mode', 'Inputs')
        : metric(
            'Observations',
            rows.reduce((n, r) => n + (r.trace?.length ?? 0), 0),
          )
    }
    ${reach ? metric('States seen', count(rows) + ' / ' + states.length) : metric('Declared states', states.length)}</div>`
  const sources = `<div class="panel"><h3>Sample composition</h3>
  ${groups.map(([s, g]) => link(`<span>${s}</span><i><em class="${s}" style="width:${(g.length * 100) / rows.length}%"></em></i><b>${g.length}</b>`, g, s, 'bar')).join('')}
  <p>${p.total !== undefined ? 'First ' + rows.length + ' of ' + p.total + ' enumerated histories.' : 'One witness per construction, alongside the generator sample and any fixed inputs.'}</p></div>`
  const chart =
    reach && generated.length
      ? `<div class="panel"><h3>State discovery <span>${seen.size} / ${states.length} in draws</span></h3>${discovery(generated, states.length)}</div>`
      : ''
  const banner = issues.length
    ? link(
        esc(
          issues.length +
            ' histories with a violation, error or missed state →',
        ),
        issues,
        'Issues',
        'alert',
      )
    : generated.length && absent.length
      ? link(
          `<b>${absent.length} required ${absent.length === 1 ? 'state' : 'states'} reached by construction but absent from ${generated.length} draws.</b> See witnesses →`,
          rows.filter(
            (r) =>
              r.source === 'constructed' &&
              absent.some((s) => r.reached.includes(s)),
          ),
          'Construction witnesses',
          'insight',
        )
      : ''
  const tr = states.map((state) => ({
    state,
    sets: groups.map(([, g]) => g.filter((r) => r.reached.includes(state))),
  }))
  tr.sort(
    (a, b) =>
      Number(p.states.includes(b.state)) - Number(p.states.includes(a.state)) ||
      a.sets[0].length - b.sets[0].length,
  )
  const table = reach
    ? `<h2>State reach <span>Share of histories in each source</span></h2>
    <div class="scroll"><table><thead><tr><th>State</th>${groups.map(([s, g]) => `<th>${s} · ${g.length}</th>`).join('')}</tr></thead>
    <tbody>${tr
      .map(
        ({
          state,
          sets,
        }) => `<tr><td>${esc(state)} <small>${p.states.includes(state) ? 'required' : p.measured.includes(state) ? 'measured' : 'reported'} ${Object.hasOwn(p.probes, state) ? ' · probe' : ''}</small></td>
    ${sets
      .map((set, i) => {
        const share = pct(set.length, groups[i][1].length)
        return `<td>${set.length ? link(`<i><em class="${groups[i][0]}" style="width:${share}"></em></i><b>${set.length}</b><span>${share}</span>`, set, state + ' · ' + groups[i][0], 'cell') : '<span class="zero">0</span>'}</td>`
      })
      .join('')}</tr>`,
      )
      .join('')}</tbody></table></div>`
    : `<p class="note">${inputs ? 'Inputs only. Run with driver to inspect observations and state reach.' : 'This property reported no named states. Explore its inputs and recorded checkpoints below.'}</p>`
  return (
    cards +
    banner +
    `<div class="grid">${sources}${chart}</div>` +
    table +
    (!reach ? distributions(p, link) : '')
  )
}

export function distributions(p, link) {
  const generated = p.rows.filter((r) => r.source === 'generated')
  const rows = generated.length ? generated : p.rows
  const series = rows.map((r) => commands(r).map(action))
  const ops = uniq(series.flat()).slice(0, 14)
  const panel = (title, bins) =>
    `<div class="panel"><h3>${esc(title)}</h3>${bins.map(([k, g]) => link(`<span>${esc(k)}</span><i><em style="width:${(g.length * 100) / rows.length}%"></em></i><b>${g.length}</b>`, g, title + ' · ' + k, 'bar')).join('')}</div>`
  function field(title, values) {
    const numeric = values.every((v) => Number.isFinite(v))
    let bins = uniq(values)
    if (numeric) bins.sort((a, b) => a - b)
    if (numeric && bins.length > 7) {
      const min = bins[0],
        max = bins.at(-1)
      const integer = values.every(Number.isSafeInteger)
      const width = integer ? Math.ceil((max - min + 1) / 6) : (max - min) / 6
      if (!Number.isFinite(width) || width <= 0) return ''
      const index = (v) => Math.min(5, Math.floor((v - min) / width))
      return panel(
        title,
        Array.from({ length: 6 }, (_, i) => {
          const from = min + i * width
          const to = Math.min(max, from + width - (integer ? 1 : 0))
          const label = integer
            ? from + '–' + to
            : Number(from.toPrecision(4)) + '…' + Number(to.toPrecision(4))
          return [label, rows.filter((_, j) => index(values[j]) === i)]
        }).filter(([, g]) => g.length),
      )
    }
    if (bins.length > 12) return ''
    return panel(
      title,
      bins.map((k) => [String(k), rows.filter((_, i) => values[i] === k)]),
    )
  }
  const panels = []
  let matrix = ''
  if (ops.length) {
    panels.push(
      panel(
        'Histories containing',
        ops.map((k) => [k, rows.filter((_, i) => series[i].includes(k))]),
      ),
    )
    panels.push(
      field(
        'Recognized actions',
        series.map((xs) => xs.length),
      ),
    )
    matrix = `<h2>Adjacent actions <span>Row followed by column · histories containing the pair</span></h2><div class="scroll"><table class="matrix"><thead><tr><th>From ↓</th>${ops.map((op) => '<th>' + esc(op) + '</th>').join('')}</tr></thead><tbody>${ops
      .map(
        (a) =>
          `<tr><td>${esc(a)}</td>${ops
            .map((b) => {
              const set = rows.filter((_, i) =>
                series[i].some((x, j) => x === a && series[i][j + 1] === b),
              )
              return `<td>${set.length ? link(`<span style="background:rgba(17,164,146,${0.12 + (0.7 * set.length) / rows.length})">${set.length}</span>`, set, a + ' → ' + b, 'pair') : '·'}</td>`
            })
            .join('')}</tr>`,
      )
      .join(
        '',
      )}</tbody></table></div><p>Inferred from type, kind, op or command on array elements. A blank pair may be illegal. Up to 14 labels shown.</p>`
  }
  if (rows[0]?.trace)
    panels.push(
      field(
        'Recorded checkpoints',
        rows.map((r) => r.trace?.length ?? 0),
      ),
    )
  for (const k of uniq(rows.flatMap((r) => Object.keys(r.history ?? {}))).slice(
    0,
    60,
  )) {
    if (
      rows.some(
        (r) => Array.isArray(r.history) || typeof r.history !== 'object',
      )
    )
      break
    const values = rows.map((r) => r.history?.[k])
    if (values.every((v) => Array.isArray(v)))
      panels.push(
        field(
          k + ' · length',
          values.map((v) => v.length),
        ),
      )
    else if (
      values.every((v) => ['number', 'string', 'boolean'].includes(typeof v))
    )
      panels.push(field(k, values))
  }
  if (
    rows.every((r) =>
      ['number', 'string', 'boolean'].includes(typeof r.history),
    )
  )
    panels.push(
      field(
        'Value',
        rows.map((r) => r.history),
      ),
    )
  return `<h2>Input distributions <span>${rows.length} ${generated.length ? 'generated histories' : 'histories across all sources'}</span></h2>
  <div class="grid">${panels.filter(Boolean).slice(0, 16).join('') || '<p>No low-cardinality fields detected. Open Histories to inspect individual inputs.</p>'}</div>${matrix}`
}

// Locate the first changed leaf even if the property still passes.
export function difference(before, after, path = '') {
  if (Object.is(before, after)) return
  if (
    before &&
    after &&
    typeof before === 'object' &&
    typeof after === 'object' &&
    Array.isArray(before) === Array.isArray(after)
  ) {
    for (const key of uniq([...Object.keys(before), ...Object.keys(after)])) {
      const label = Array.isArray(before)
        ? '[' + key + ']'
        : (path ? '.' : '') + key
      const value = difference(
        Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined,
        path + label,
      )
      if (value) return value
    }
    return
  }
  return { path, before, after }
}
