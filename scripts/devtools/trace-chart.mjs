import { esc, frames } from './charts.mjs'

// A chart is a projection of pairs of adjacent observations in the same run.
// No transition across missing data, no assumed one-command-per-frame mapping.
function projections(rows) {
  const fields = new Map()
  function values(frame) {
    const out = new Map()
    function collect(value, path, depth) {
      if (Array.isArray(value)) {
        if (!value.includes('… (clipped)'))
          out.set(path + ' · length', value.length)
      } else if (value !== null && typeof value === 'object') {
        if (depth < 2) {
          for (const [key, item] of Object.entries(value)) {
            const suffix = /^\w+$/.test(key)
              ? '.' + key
              : '[' + JSON.stringify(key) + ']'
            collect(item, path + suffix, depth + 1)
          }
        }
      } else if (
        value !== undefined &&
        !String(value).endsWith('… (clipped)')
      ) {
        out.set(path, value)
      }
    }
    collect(frame.value, 'Production', 0)
    // Otherwise the model result applies to the entire history.
    if (frame.inferred) collect(frame.model, 'Model', 0)
    return out
  }
  for (const row of rows) {
    const cuts = frames(row)
    if (cuts.length < 2) continue
    let before = values(cuts[0])
    for (const frame of cuts.slice(1)) {
      const after = values(frame)
      for (const [name, to] of after) {
        if (!before.has(name)) continue
        const from = before.get(name)
        if (!fields.has(name))
          fields.set(name, { name, values: new Set(), pairs: [], changes: 0 })
        const field = fields.get(name)
        field.pairs.push({ row, from, to })
        field.values.add(from).add(to)
        if (from !== to) field.changes++
      }
      before = after
    }
  }
  // Start on a changing two-valued field when one is available.
  const rank = (f) => (!f.changes ? 2 : f.values.size === 2 ? 0 : 1)
  return [...fields.values()].sort((a, b) => rank(a) - rank(b))
}

function diagram(root, field, labels, state, onWitnesses) {
  const nodes = labels.map(() => new Set())
  const edges = labels.map(() => labels.map(() => new Set()))
  const included = new Set()
  for (const { from, to, row } of field.pairs) {
    const a = state(from),
      b = state(to)
    nodes[a].add(row)
    nodes[b].add(row)
    edges[a][b].add(row)
    included.add(row)
  }
  const targets = []
  function button(rows, label, svg) {
    const id = targets.push({ rows, label }) - 1
    const hint = esc(
      label +
        ' · ' +
        rows.size +
        ' ' +
        (rows.size === 1 ? 'history' : 'histories'),
    )
    return `<g role="button" tabindex="0" aria-label="${hint}" data-witness="${id}"><title>${hint}</title>${svg}</g>`
  }
  function node(i, x) {
    const label = labels[i]
    const text = label.length > 14 ? label.slice(0, 13) + '…' : label
    const ink = i === 0 ? '#83eadd' : '#ffd68d'
    return button(
      nodes[i],
      field.name + ' · ' + label,
      `
      <g transform="translate(${x} 125)">
        <rect x="-82" y="-44" width="164" height="88" rx="9" fill="#113659" stroke="${ink}" stroke-width="2"/>
        <text fill="${ink}" y="-4" font-size="18" font-weight="600">${esc(text)}</text>
        <text y="21" fill="#dfecfb" font-size="13">${nodes[i].size} ${nodes[i].size === 1 ? 'history' : 'histories'}</text>
      </g>`,
    )
  }
  function arrow(i, j, path, x, y) {
    const set = edges[i][j]
    if (!set.size) return ''
    return button(
      set,
      field.name + ' · ' + labels[i] + ' → ' + labels[j],
      `
      <path d="${path}" fill="transparent" stroke="transparent" stroke-width="20"/>
      <path d="${path}" fill="none" stroke="#c8e4fa" stroke-width="2" marker-end="url(#observed-tip)"/>
      <rect x="${x - 24}" y="${y - 15}" width="48" height="30" rx="7" fill="#123e65" stroke="#7295b8"/>
      <text x="${x}" y="${y + 5}" fill="white" font-size="15" font-weight="600">${set.size}</text>`,
    )
  }
  const single = labels.length === 1
  root.innerHTML = `
    <div style="overflow:auto;border-radius:10px;background:#0b2c4a">
    <svg role="group" aria-label="Sampled transitions" viewBox="0 0 760 250" style="display:block;width:100%;min-width:540px;max-height:320px;font-family:var(--mono);text-anchor:middle">
      <style>
        [data-witness]{cursor:pointer}
        [data-witness]:is(:hover,:focus-visible) rect {stroke:white;stroke-width:3;fill:#185076}
      </style>
      <defs>
        <pattern id="observed-grid" width="22" height="22" patternUnits="userSpaceOnUse">
          <path d="M22 0H0V22" fill="none" stroke="#284968"/>
        </pattern>
        <marker id="observed-tip" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M0 0 L10 5 L0 10Z" fill="#c8e4fa"/>
        </marker>
      </defs>
      <rect width="760" height="250" fill="url(#observed-grid)"/>
      <g transform="translate(${single ? 180 : 0} 0)">
        ${node(0, 200)}
        ${arrow(0, 0, 'M116 147 C24 210 24 40 116 103', 47, 125)}
      </g>
      ${
        single
          ? ''
          : node(1, 560) +
            arrow(0, 1, 'M284 106 Q380 -14 476 106', 380, 46) +
            arrow(1, 0, 'M476 144 Q380 264 284 144', 380, 204) +
            arrow(1, 1, 'M644 103 C736 40 736 210 644 147', 713, 125)
      }
    </svg></div>
    <p>${included.size} ${included.size === 1 ? 'history' : 'histories'} contributed ${field.pairs.length} adjacent ${field.pairs.length === 1 ? 'pair' : 'pairs'}. Each count gives distinct histories. A loop means the displayed group stayed the same.</p>`
  for (const el of root.querySelectorAll('[data-witness]')) {
    const { rows, label } = targets[+el.dataset.witness]
    el.onclick = () => onWitnesses([...rows], label)
    el.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        el.onclick()
      }
    }
  }
}

export function traceChart(container, property, onWitnesses) {
  const fields = projections(property.rows)
  if (!fields.length) {
    container.innerHTML =
      '<h2>Observed transitions</h2><p class="note">' +
      (property.rows.every((r) => r.verdict.kind === 'input')
        ? 'Sample with the driver to record observations.'
        : 'No two adjacent frames share a scalar field or array length. A final judgment or a set of reached states cannot tell us the order of events. Inspect individual histories instead.') +
      '</p>'
    return
  }
  container.innerHTML = `<h2>Observed transitions <span>Sampled histories · all sources</span></h2>
    <div class="filters">
      <select aria-label="State field" style="max-width:100%">${fields.map((f) => '<option>' + esc(f.name) + '</option>').join('')}</select>
      <div style="display:flex;align-items:center;gap:10px;max-width:100%"></div>
    </div>
    <p>Choose a state or arrow to inspect its histories. Alignment of equal-length sequences is inferred by index. Missing arrows are unobserved in this sample.</p>
    <div data-diagram></div>`
  const picker = container.querySelector('select')
  const controls = container.querySelector('.filters div')
  const root = container.querySelector('[data-diagram]')
  function select() {
    const field = fields[picker.selectedIndex]
    const values = [...field.values]
    const numeric = values.every(Number.isFinite)
    if (numeric) values.sort((a, b) => a - b)
    const draw = (labels, state) =>
      diagram(root, field, labels, state, onWitnesses)
    controls.replaceChildren()
    if (values.length <= 2) {
      draw(
        values.map((x) => JSON.stringify(x)),
        (v) => Number(v !== values[0]),
      )
    } else if (numeric) {
      controls.innerHTML = `<label>Split at <b></b></label><input style="width:145px" aria-label="Threshold" type="range" min="0" max="${values.length - 2}" value="0">`
      const slider = controls.querySelector('input')
      slider.oninput = () => {
        const cut = values[+slider.value]
        controls.querySelector('b').textContent = cut
        slider.setAttribute('aria-valuetext', String(cut))
        draw(['≤ ' + cut, '> ' + cut], (v) => Number(v > cut))
      }
      slider.oninput()
    } else {
      controls.innerHTML = `<select aria-label="Isolate a value" style="max-width:100%">${values.map((v) => '<option>' + esc(JSON.stringify(v)) + '</option>').join('')}</select>`
      const choice = controls.querySelector('select')
      choice.onchange = () => {
        const focus = values[choice.selectedIndex]
        draw([JSON.stringify(focus), 'Other values'], (v) =>
          Number(v !== focus),
        )
      }
      choice.onchange()
    }
  }
  picker.onchange = select
  select()
}
