import { action, commands, esc, frames } from './charts.mjs'

// A projection preserves gaps. Joining across a missing value would invent
// evidence for a transition that the driver never observed.
function fieldsOf(frame) {
  const out = new Map()
  function collect(value, path, depth) {
    if (Array.isArray(value)) {
      if (!value.includes('… (clipped)'))
        out.set(path + ' · length', value.length)
    } else if (value !== null && typeof value === 'object') {
      if (depth < 2)
        for (const [k, v] of Object.entries(value))
          collect(
            v,
            path + (/^\w+$/.test(k) ? '.' + k : '[' + JSON.stringify(k) + ']'),
            depth + 1,
          )
    } else if (value !== undefined && !String(value).endsWith('… (clipped)'))
      out.set(path, value)
  }
  collect(frame.value, 'Production', 0)
  if (frame.inferred) collect(frame.model, 'Model', 0)
  return out
}

export function projections(rows) {
  const fields = new Map()
  for (const row of rows) {
    const cuts = frames(row)
    if (cuts.length < 2) continue
    let before = fieldsOf(cuts[0])
    for (let i = 1; i < cuts.length; i++) {
      const after = fieldsOf(cuts[i])
      for (const [key, to] of after) {
        if (!before.has(key)) continue
        const from = before.get(key)
        if (!fields.has(key))
          fields.set(key, {
            name: key,
            values: new Set(),
            pairs: [],
            changes: 0,
          })
        const f = fields.get(key)
        f.values.add(from).add(to)
        f.pairs.push({ from, to, row, i })
        if (from !== to) f.changes++
      }
      before = after
    }
  }
  // Prefer fields with several visible states and actual movement.
  const rank = (f) =>
    !f.changes
      ? 3
      : f.values.size <= 4
        ? 1
        : [...f.values].every(Number.isFinite)
          ? 0
          : 2
  return [...fields.values()].sort((a, b) => rank(a) - rank(b))
}

function partition(values, mode, cut) {
  const numeric = values.every(Number.isFinite)
  if (mode === 'split')
    return numeric
      ? { labels: ['≤ ' + cut, '> ' + cut], state: (v) => Number(v > cut) }
      : {
          labels: [JSON.stringify(cut), 'Other'],
          state: (v) => Number(v !== cut),
        }
  if (values.length <= 4)
    return {
      labels: values.map((v) => JSON.stringify(v)),
      state: (v) => values.indexOf(v),
    }
  if (!numeric) {
    const first = values.slice(0, 3)
    const keys = new Map(first.map((v, i) => [v, i]))
    return {
      labels: [...first.map((v) => JSON.stringify(v)), 'Other'],
      state: (v) => keys.get(v) ?? 3,
    }
  }
  // The low end of a nonnegative count often has distinct empty / singleton behavior.
  const boundaries =
    values[0] === 0 && values[1] === 1 && values.every(Number.isInteger)
      ? [0, 1, values[Math.floor(values.length / 2)]]
      : [1, 2, 3].map((i) => values[Math.floor((values.length * i) / 4) - 1])
  const labels = boundaries.map((n, i) => {
    const lo = values[i ? values.indexOf(boundaries[i - 1]) + 1 : 0]
    return lo === n ? String(lo) : lo + '–' + n
  })
  labels.push('> ' + boundaries[2])
  return { labels, state: (v) => boundaries.filter((b) => v > b).length }
}

export function traffic(field, values, mode = 'auto', cut) {
  const { labels, state } = partition(values, mode, cut)
  const target = (label) => ({ label, first: new Map(), visits: 0 })
  const nodes = labels.map(target)
  const edges = nodes.map((a) =>
    nodes.map((b) => target(a.label + ' → ' + b.label)),
  )
  const included = new Set()
  function hit(t, row, i) {
    t.visits++
    if (!t.first.has(row)) t.first.set(row, i)
  }
  for (const { from, to, row, i } of field.pairs) {
    const a = state(from),
      b = state(to)
    included.add(row)
    hit(nodes[a], row, i - 1)
    hit(nodes[b], row, i)
    hit(edges[a][b], row, i)
  }
  return { nodes, edges, state, included }
}

const ink = ['#7be4d3', '#94caff', '#d1b5ff', '#ffcf8a']
const shorten = (text, n) =>
  text.length > n ? text.slice(0, n - 1) + '…' : text
function diagram(root, graph, visits, onPick) {
  const { nodes, edges } = graph
  const n = nodes.length
  const count = (e) => (visits ? e.visits : e.first.size)
  const max = Math.max(...edges.flat().map(count))
  const width = (e) => 1 + 10 * Math.sqrt(count(e) / max)
  const targets = []
  const hit = (target, cls, contents, description) => {
    const id = targets.push(target) - 1
    const hint = esc(target.label + ' · ' + description)
    return `<g class="${cls}" role="button" tabindex="0" aria-label="${hint}" data-witness="${id}"><title>${hint}</title>${contents}</g>`
  }
  const mid = n < 3 ? 113 : 148
  const x = (i) => (n === 1 ? 420 : 90 + (i * 660) / (n - 1))
  function arrow(e, a, b) {
    if (!e.visits) return ''
    const forward = b > a
    const sign = forward ? -1 : 1
    const dist = Math.abs(b - a)
    const start = x(a) - sign * (52 - (dist - 1) * 20)
    const end = x(b) + sign * (52 - (dist - 1) * 20)
    const y = mid + sign * 40
    const h = dist === 0 ? 0 : n === 2 ? 52 : dist * 30
    const cx = (start + end) / 2,
      cy = y + sign * h
    // Self transitions sit inside the box, where a large loop can't obscure other edges.
    const loop = a === b
    const d = loop
      ? `M${x(a) - 58} ${mid + 20} h116`
      : `M${start} ${y} Q${cx} ${y + sign * 2 * h} ${end} ${y}`
    const px = loop ? x(a) : cx,
      py = loop ? mid + 20 : cy
    const size = width(e)
    const badge = loop ? '↻ ' + count(e) : String(count(e))
    const w = Math.max(36, badge.length * 8 + 10)
    return hit(
      e,
      'edge',
      `<path d="${d}" fill="none" stroke="transparent" stroke-width="22"/>
      <path class="flow" d="${d}" fill="none" stroke-width="${size}" stroke-linecap="butt" ${loop ? '' : 'marker-end="url(#tip)"'}/>
      <rect x="${px - w / 2}" y="${py - 11}" width="${w}" height="22" rx="6"/>
      <text x="${px}" y="${py + 4.5}">${badge}</text>`,
      e.first.size + ' histories · ' + e.visits + ' traversals',
    )
  }
  const boxes = nodes
    .map((node, i) => {
      const label = esc(shorten(node.label, 15))
      return hit(
        node,
        'box',
        `<rect x="${x(i) - 74}" y="${mid - 37}" width="148" height="74" rx="9" style="stroke:${ink[i]}"/>
      <text x="${x(i)}" y="${mid - 15}" fill="${ink[i]}" font-size="16">${label}</text>
      <text x="${x(i)}" y="${mid + 2}" fill="#c1d9e8" font-weight="400" font-size="12">${node.first.size} histories</text>`,
        node.first.size + ' histories',
      )
    })
    .join('')
  root.innerHTML = `<svg viewBox="0 0 840 ${mid * 2}" role="group" aria-label="Transitions in this sample">
    <defs>${['tip', 'lit'].map((id, i) => `<marker id="${id}" markerUnits="userSpaceOnUse" viewBox="0 0 14 14" refX="12" refY="7" markerWidth="17" markerHeight="17" orient="auto"><path d="M0 0 L14 7 L0 14Z" fill="${i ? '#ffcf71' : '#98c4e2'}"/></marker>`).join('')}</defs>
    ${boxes}${edges.map((out, a) => out.map((e, b) => arrow(e, a, b)).join('')).join('')}
    </svg>`
  for (const item of root.querySelectorAll('[data-witness]')) {
    const t = targets[+item.dataset.witness]
    t.element = item
    item.onclick = () => onPick(t)
    item.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        item.onclick()
      }
    }
  }
  return () => {
    for (const t of targets) t.element.classList.remove('here', 'taken')
  }
}

export function traceChart(container, rows, settings, { pick, seek, reset }) {
  const fields = projections(rows)
  if (!fields.length) return null
  const field = fields.find((f) => f.name === settings.field) ?? fields[0]
  settings.field = field.name
  const values = [...field.values]
  const numeric = values.every(Number.isFinite)
  if (numeric) values.sort((a, b) => a - b)
  const split = values.length > 2 && settings.split
  let at = Math.max(
    0,
    Math.min(settings.at ?? 0, values.length - (numeric ? 2 : 1)),
  )
  container.innerHTML = `<div class="map-tools"><select aria-label="State field">${fields.map((f) => `<option ${f === field ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
    ${values.length > 2 ? `<select aria-label="Group states"><option>Overview</option><option ${split ? 'selected' : ''}>${numeric ? 'Split at' : 'Isolate'}</option></select>` : ''}
    ${split ? (numeric ? `<input aria-label="Threshold" type="range" min="0" max="${values.length - 2}" value="${at}"><b></b>` : `<select aria-label="Isolate a value">${values.map((v, i) => `<option ${i === at ? 'selected' : ''}>${esc(JSON.stringify(v))}</option>`).join('')}</select>`) : ''}
    <label>Width <select aria-label="Width by"><option>Histories</option><option ${settings.visits ? 'selected' : ''}>Traversals</option></select></label></div>
    <div class="blueprint"><div class="map-scroll"></div><div class="map-key"></div></div>
    <div class="trail-label"></div><div class="trail" aria-label="Checkpoint sequence"></div>`
  const find = (q) => container.querySelector(q)
  const update = (values) => {
    Object.assign(settings, values)
    reset()
  }
  find('select').onchange = (e) =>
    update({ field: fields[e.target.selectedIndex].name, at: 0, split: false })
  const grouping = find('[aria-label="Group states"]')
  if (grouping)
    grouping.onchange = (e) => update({ split: !!e.target.selectedIndex })
  const choice = find('[aria-label="Isolate a value"]')
  if (choice) choice.onchange = (e) => update({ at: e.target.selectedIndex })
  find('[aria-label="Width by"]').onchange = (e) => {
    settings.visits = !!e.target.selectedIndex
    draw(values[at])
  }
  const tape = find('.trail')
  let current, index, graph, clear, track
  function draw(cut) {
    graph = traffic(field, values, split ? 'split' : 'auto', cut)
    if (split && numeric) find('b').textContent = cut
    clear = diagram(find('.map-scroll'), graph, settings.visits, (t) =>
      pick({
        label: field.name + ' · ' + t.label,
        rows: [...t.first.keys()],
        first: t.first,
      }),
    )
    find('.map-key').innerHTML =
      `<span>${graph.included.size} of ${rows.length} histories · ${field.pairs.length} transitions</span><span>↻ Same group · Click an arrow to follow a history</span>`
    if (current) show(current, index)
  }
  draw(values[at])
  const slider = find('input')
  if (slider) {
    slider.oninput = () => {
      at = settings.at = +slider.value
      draw(values[at])
    }
    slider.onchange = () => reset(true)
  }
  function show(row, i) {
    if (current !== row || !track || track.graph !== graph) {
      const cuts = frames(row)
      const acts = commands(row)
      const aligned = acts.length && acts.length === cuts.length - 1
      track = {
        graph,
        cuts,
        acts,
        aligned,
        values: cuts.map((c) => fieldsOf(c).get(field.name)),
      }
      tape.innerHTML = track.values
        .map((v, k) => {
          const label = v === undefined ? '—' : JSON.stringify(v)
          const text = k && aligned ? action(acts[k - 1]) : cuts[k].label
          return `<button data-cut="${k}" style="--state:${v === undefined ? '#b9c5ce' : ink[graph.state(v)]}" title="${esc(text + ' · ' + label)}"><small>${k}</small> ${esc(shorten(label, 11))}</button>`
        })
        .join('')
      tape.onclick = (e) => {
        const b = e.target.closest('button')
        if (b) seek(+b.dataset.cut)
      }
    }
    current = row
    index = i
    clear()
    const from = track.values[i - 1],
      to = track.values[i]
    const a = from === undefined ? null : graph.state(from)
    const b = to === undefined ? null : graph.state(to)
    if (b !== null) {
      graph.nodes[b]?.element.classList.add('here')
      const box = graph.nodes[b]?.element
      const scroll = find('.map-scroll')
      if (box && scroll.scrollWidth > scroll.clientWidth) {
        const bounds = box.getBoundingClientRect(),
          viewport = scroll.getBoundingClientRect()
        if (bounds.left < viewport.left || bounds.right > viewport.right)
          scroll.scrollLeft +=
            bounds.left - viewport.left + (bounds.width - viewport.width) / 2
      }
    }
    const edge = a === null || b === null ? null : graph.edges[a][b]
    edge?.element?.classList.add('taken')
    const button = tape.children[i]
    tape.querySelector('.current')?.classList.remove('current')
    if (button) {
      button.classList.add('current')
      tape.scrollLeft =
        button.offsetLeft - tape.clientWidth / 2 + button.offsetWidth / 2
    }
    const label =
      i && track.aligned
        ? action(track.acts[i - 1]) + ' · inferred'
        : track.cuts[i]?.label
    const summary = edge
      ? edge.first.size +
        ' / ' +
        graph.included.size +
        ' histories · ' +
        edge.visits +
        (edge.visits === 1 ? ' traversal' : ' traversals')
      : i
        ? 'No adjacent pair'
        : 'First checkpoint'
    const value = (v) =>
      v === undefined ? '—' : shorten(JSON.stringify(v), 38)
    find('.trail-label').innerHTML =
      `<span>${esc(label ?? 'No checkpoint')} &nbsp; <b>${esc((i ? value(from) + ' → ' : '') + value(to))}</b></span><span>${summary}</span>`
  }
  return { show }
}
