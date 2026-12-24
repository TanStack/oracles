import { comparisonHeader, showCoverage, sourceCounts } from './coverage.mjs'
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
    const acts = commands(row)
    const aligned = acts.length === cuts.length - 1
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
        f.pairs.push({
          from,
          to,
          row,
          i,
          command: aligned ? action(acts[i - 1]) : undefined,
        })
        if (from !== to) f.changes++
      }
      before = after
    }
  }
  // Prefer changing production fields to inferred model fields such as clocks.
  const rank = (f) =>
    (f.changes ? 0 : 4) +
    (f.name.startsWith('Model.') ? 2 : 0) +
    Number(f.values.size > 4 && ![...f.values].every(Number.isFinite))
  const ordered = [...fields.values()].sort(
    (a, b) => rank(a) - rank(b) || b.changes - a.changes,
  )
  // Give a generic size field a unit only when exactly one sibling array
  // agrees on every recorded pair. Never guess the unit from an oracle ID.
  for (const f of ordered) {
    if (!/\.(size|count|length)$/.test(f.name)) continue
    const parent = f.name.slice(0, f.name.lastIndexOf('.') + 1)
    const matches = ordered.filter(
      (other) =>
        other.name.startsWith(parent) &&
        /^\w+ · length$/.test(other.name.slice(parent.length)) &&
        f.pairs.length === other.pairs.length &&
        f.pairs.every(({ row, i, from, to }, j) => {
          const p = other.pairs[j]
          return p.row === row && p.i === i && p.from === from && p.to === to
        }),
    )
    if (matches.length === 1)
      f.unit = matches[0].name.slice(parent.length).split(' · ')[0]
  }
  return ordered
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

const human = (name) =>
  name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replaceAll('_', ' ')
    .toLowerCase()
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1)

function captions(field, values) {
  const key = field.name
    .split('.')
    .at(-1)
    .replace(/ · length$/, '')
  const noun = human(field.unit ?? key)
  const counts = values.every((v) => Number.isSafeInteger(v) && v >= 0)
  const plural =
    counts &&
    /[^sui]s$/.test(noun) &&
    !/(^| )(series|species|news|ms)$/.test(noun)
  const one = plural ? noun.replace(/ies$/, 'y').replace(/s$/, '') : ''
  function state(label) {
    if (plural) {
      if (label === '0') return 'No ' + noun
      if (label === '1') return '1 ' + one
      if (label.startsWith('> '))
        return Number(label.slice(2)) + 1 + '+ ' + noun
      return label + ' ' + noun
    }
    const title =
      capital(noun) + (field.name.endsWith(' · length') ? ' length' : '')
    if (label === 'Other') return 'Other ' + noun
    return title + (/^[>≤]/.test(label) ? ' ' : ' = ') + label
  }
  function effect(edge, same, destination) {
    if (same) {
      if (!edge.changed) return 'Unchanged'
      return counts ? 'Within range' : 'Same group'
    }
    if (edge.zero && counts && edge.delta !== -1) return 'Drop to zero'
    if (edge.delta === 1) return one ? capital(one) + ' added' : 'Increase by 1'
    if (edge.delta === -1)
      return one ? capital(one) + ' removed' : 'Decrease by 1'
    if (edge.up) return 'Increase'
    if (edge.down) return 'Decrease'
    return 'To ' + destination
  }
  return { state, effect }
}

// A named view is another field on the original timeline. Preserve missing
// frames as holes so navigation and counts refer to the same checkpoint.
export function project(rows, view) {
  const { states, title } = view
  if (
    !Array.isArray(states) ||
    states.length < 1 ||
    states.length > 4 ||
    new Set(states).size !== states.length ||
    states.some((s) => typeof s !== 'string' || !s)
  )
    throw new Error('Declare one to four distinct state names.')
  const tracks = new Map()
  const pairs = []
  const seen = new Set()
  for (const row of rows) {
    const cuts = frames(row)
    const acts = commands(row)
    const timeline = cuts.map((cut, i) => ({
      ...cut,
      i,
      command:
        i && acts.length === cuts.length - 1 ? action(acts[i - 1]) : undefined,
    }))
    const track = timeline.map((cut) => view.state(cut))
    tracks.set(row, track)
    for (let i = 1; i < timeline.length; i++) {
      const from = track[i - 1],
        to = track[i]
      if (from === undefined || to === undefined) continue
      if (!states.includes(from) || !states.includes(to))
        throw new Error('Undeclared state at ' + row.name + ' step ' + i)
      const effect = view.step?.(timeline[i - 1], timeline[i])
      if (effect !== undefined && typeof effect !== 'string')
        throw new Error('Step labels must be strings.')
      seen.add(from).add(to)
      pairs.push({ from, to, row, i, effect, command: timeline[i].command })
    }
  }
  return {
    name: title,
    tracks,
    pairs,
    values: new Set(states.filter((s) => seen.has(s))),
  }
}

export function traffic(field, values, mode = 'auto', cut, compare = false) {
  const { labels, state } = field.tracks
    ? { labels: values, state: (v) => values.indexOf(v) }
    : partition(values, mode, cut)
  const names = captions(field, values)
  const target = (label) => ({
    label,
    first: new Map(),
    visits: 0,
    generated: 0,
    traversals: 0,
  })
  const nodes = labels.map((label) =>
    target(field.tracks ? label : names.state(label)),
  )
  const edges = nodes.map((a) =>
    nodes.map((b) => ({
      ...target(a.label + ' → ' + b.label),
      actions: new Set(),
      effects: new Set(),
      zero: true,
      up: true,
      down: true,
      changed: false,
    })),
  )
  const included = new Set()
  const paths = new Map()
  let prior
  function hit(t, row, i) {
    t.visits++
    const fresh = !t.first.has(row)
    if (fresh) t.first.set(row, i)
    if (row.source === 'generated') {
      if (fresh) t.generated++
      t.traversals++
    }
  }
  for (const { from, to, row, i, command, effect } of field.pairs) {
    if (compare && row.source !== 'generated' && row.source !== 'constructed')
      continue
    const a = state(from),
      b = state(to)
    included.add(row)
    hit(nodes[a], row, i - 1)
    hit(nodes[b], row, i)
    const edge = edges[a][b]
    const numeric = Number.isFinite(from) && Number.isFinite(to)
    const delta = numeric ? to - from : null
    if (!edge.visits) edge.delta = delta
    else if (edge.delta !== delta) edge.delta = null
    edge.changed ||= from !== to
    edge.zero &&= to === 0
    edge.up &&= numeric && to > from
    edge.down &&= numeric && to < from
    edge.actions.add(command)
    edge.effects.add(effect)
    hit(edge, row, i)
    // Both arrows must occur consecutively in the same history. Neither
    // sharing a box nor seeing both actions in different runs is enough.
    if (compare && prior?.row === row && prior.i === i - 1 && prior.b === a) {
      const path = [prior.a, a, b]
      const key = path.join(',')
      if (!paths.has(key))
        paths.set(key, target(path.map((k) => nodes[k].label).join(' → ')))
      hit(paths.get(key), row, i)
    }
    prior = { row, i, a, b }
  }
  edges.forEach((row, a) =>
    row.forEach((edge, b) => {
      if (!edge.visits) return
      edge.effect =
        (edge.effects.size === 1 && [...edge.effects][0]) ||
        (field.tracks && a === b
          ? 'Same group'
          : names.effect(edge, a === b, labels[b]))
      edge.commands = edge.actions.has(undefined)
        ? ''
        : [...edge.actions].sort().join(' / ')
    }),
  )
  const arrows = edges.flat().filter((e) => e.visits)
  return {
    nodes,
    edges,
    state,
    included,
    compare,
    arrows,
    paths: [...paths.values()].sort(
      (a, b) => a.generated - b.generated || b.first.size - a.first.size,
    ),
  }
}
const histories = (n) => n + (n === 1 ? ' history' : ' histories')
const ink = ['#7be4d3', '#94caff', '#d1b5ff', '#ffcf8a']
const shorten = (text, n) =>
  text.length > n ? text.slice(0, n - 1) + '…' : text
export function diagram(root, graph, visits, onPick) {
  const { nodes, edges } = graph
  const n = nodes.length
  const count = (e) =>
    graph.compare
      ? visits
        ? e.traversals
        : e.generated
      : visits
        ? e.visits
        : e.first.size
  const max = Math.max(1, ...graph.arrows.map(count))
  const width = (e) => (count(e) ? 1 + 10 * Math.sqrt(count(e) / max) : 2.5)
  const targets = []
  const hit = (target, cls, contents, description) => {
    if (!target.first.size)
      return `<g class="${cls}" opacity=".48">${contents}</g>`
    const id = targets.push(target) - 1
    if (graph.compare && !target.generated) cls += ' gap'
    const hint = esc(target.label + ' · ' + description)
    return `<g class="${cls}" role="button" tabindex="0" aria-label="${hint}" data-witness="${id}"><title>${hint}</title>${contents}</g>`
  }
  // Give each span its own lane. The two overlapping two-state skips need
  // separate lanes when both are present on the same side of the drawing.
  const lanes = (sign) => {
    const spans = new Set()
    for (let dist = 1; dist < n; dist++)
      for (let i = 0; i < n; i++)
        if (edges[i][i + sign * dist]?.visits)
          spans.add(dist === 1 ? 'adjacent' : i + '-' + dist)
    return [...spans]
  }
  const above = lanes(1),
    below = lanes(-1)
  const extent = (side) => (side.length ? 90 + 54 * (side.length - 1) : 22)
  const mid = 55 + extent(above)
  const height = mid + 55 + extent(below)
  const gap = n === 2 ? 390 : 250
  const span = 240 + (n - 1) * gap
  const x = (i) => 120 + i * gap
  function arrow(e, a, b) {
    if (!e.visits) return ''
    const sign = b > a ? 1 : -1
    const dist = Math.abs(b - a)
    const loop = a === b
    const lane = (sign > 0 ? above : below).indexOf(
      dist === 1 ? 'adjacent' : a + '-' + dist,
    )
    const port = sign * (2 - dist) * 28
    const start = x(a) + port
    const end = x(b) - port
    const y = mid - sign * 55
    const py = loop ? mid + 28 : y - sign * (55 + lane * 54)
    // Keep a crossing between two long arrows away from the label.
    const crossing = dist === 2 && edges[a + 1]?.[b + 1]?.visits
    const px = (x(a) + x(b)) / 2 - (crossing ? 108 : 0)
    const bend = sign * 22
    const d = loop
      ? `M${x(a) - 88} ${py} h176`
      : `M${start} ${y} V${py + bend} Q${start} ${py} ${start + bend} ${py} H${end - bend} Q${end} ${py} ${end} ${py + bend} V${y - sign * 11}`
    const sub =
      !loop && e.failed
        ? e.failed.size + ' of ' + e.first.size + ' failed'
        : !loop &&
          (e.lost
            ? 'Previously ' + e.lost
            : e.gained
              ? 'New in draws'
              : !count(e)
                ? e.first.size + ' constructed'
                : e.commands)
    const main = (loop ? '↻ ' : '') + shorten(e.effect, 15)
    const h = sub ? 43 : 26
    const w = Math.max(
      main.length * 8 + String(count(e)).length * 9 + 36,
      sub ? Math.min(18, sub.length) * 7.5 + 12 : 0,
    )
    const title =
      e.effect +
      (e.commands ? ' · inferred ' + e.commands : '') +
      (e.failed ? ' · ' + e.failed.size + ' violations' : '')
    return hit(
      e,
      'edge' +
        (e.failed
          ? ' violation'
          : e.lost
            ? ' lost'
            : e.gained
              ? ' gained'
              : ''),
      `<path d="${d}" fill="none" stroke="transparent" stroke-width="22"/>
      <path d="${d}" fill="none" stroke="#0c304e" stroke-width="${width(e) + 5}" pointer-events="none"/>
      <path class="flow" d="${d}" fill="none" stroke-width="${width(e)}" ${loop ? '' : 'marker-end="url(#tip)"'}/>
      <rect x="${px - w / 2}" y="${py - h / 2}" width="${w}" height="${h}" rx="6"/>
      <text x="${px}" y="${py + (sub ? -3 : 4.5)}">${esc(main)} · <tspan>${count(e)}</tspan></text>
      ${sub ? `<text class="command" x="${px}" y="${py + 13}">${esc(shorten(sub, 18))}</text>` : ''}`,
      title +
        ' · ' +
        (graph.compare
          ? sourceCounts(e) + ' · ' + e.traversals + ' generated traversals'
          : histories(e.first.size) +
            ' · ' +
            e.visits +
            (e.visits === 1 ? ' traversal' : ' traversals')),
    )
  }
  const boxes = nodes
    .map((node, i) => {
      const label = esc(
        node.label.length > 19
          ? node.label.slice(0, 8) + '…' + node.label.slice(-10)
          : node.label,
      )
      return hit(
        node,
        'box',
        `<rect x="${x(i) - 98}" y="${mid - 52}" width="196" height="104" rx="9" style="stroke:${ink[i]}"/>
      <text x="${x(i)}" y="${mid - 23}" fill="${ink[i]}" font-size="15">${label}</text>
      <text x="${x(i)}" y="${mid - 3}" fill="#c1d9e8" font-weight="400" font-size="13">${!node.first.size ? 'Not seen' : graph.compare ? (node.generated ? node.generated + ' generated' : node.first.size + ' constructed only') : histories(node.first.size)}</text>`,
        graph.compare ? sourceCounts(node) : histories(node.first.size),
      )
    })
    .join('')
  root.innerHTML = `<svg viewBox="0 0 ${span} ${height}" style="min-width:${span * 0.81}px;max-width:${span * 1.12}px" role="group" aria-label="Transitions in this sample">
    <defs>${['tip', 'lit', 'gap'].map((id, i) => `<marker id="${id}" markerUnits="userSpaceOnUse" viewBox="0 0 14 14" refX="3" refY="7" markerWidth="17" markerHeight="17" orient="auto"><path d="M0 0 L14 7 L0 14Z" fill="${['#98c4e2', '#ffcf71', '#d5abff'][i]}"/></marker>`).join('')}</defs>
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

export function traceChart(
  container,
  rows,
  settings,
  { pick, seek, reset, views = [], errors = [], compare, limit, selected },
) {
  const fields = []
  const warnings = [...errors]
  for (const view of views) {
    try {
      const projected = project(rows, view)
      if (projected.pairs.length) fields.push(projected)
      else warnings.push(view.title + ' — no adjacent checkpoints mapped.')
    } catch (e) {
      warnings.push(view.title + ' — ' + e.message)
    }
  }
  fields.push(...projections(rows))
  const notes = warnings
    .map((w) => '<p class="note">' + esc(w) + '</p>')
    .join('')
  if (!fields.length) {
    container.innerHTML = notes
    return null
  }
  const field = fields.find((f) => f.name === settings.field) ?? fields[0]
  settings.field = field.name
  const values = [...field.values]
  const numeric = values.every(Number.isFinite)
  if (numeric) values.sort((a, b) => a - b)
  const canGroup = !field.tracks && values.length > 2
  const split = canGroup && settings.split
  let at = Math.max(
    0,
    Math.min(settings.at ?? 0, values.length - (numeric ? 2 : 1)),
  )
  container.innerHTML = `${notes}<div class="map-tools">${field.tracks ? '<span class="ts-tag">TS</span>' : ''}<select aria-label="State field">${fields.map((f) => `<option ${f === field ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
    ${canGroup ? `<select aria-label="Group states"><option>Overview</option><option ${split ? 'selected' : ''}>${numeric ? 'Split at' : 'Isolate'}</option></select>` : ''}
    ${split ? (numeric ? `<input aria-label="Threshold" type="range" min="0" max="${values.length - 2}" value="${at}"><b></b>` : `<select aria-label="Isolate a value">${values.map((v, i) => `<option ${i === at ? 'selected' : ''}>${esc(JSON.stringify(v))}</option>`).join('')}</select>`) : ''}
    <label>${compare ? 'Width by generated' : 'Width'} <select aria-label="Width by"><option>Histories</option><option ${settings.visits ? 'selected' : ''}>Traversals</option></select></label></div>
    <div class="blueprint"><div class="summary-slot"></div><div class="map-scroll"></div><div class="map-key"></div></div>
    <div class="trail-label"></div><div class="trail" aria-label="Checkpoint sequence"></div><div class="path-picker"></div>`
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
  comparisonHeader(find('.summary-slot'), compare, limit)
  const tape = find('.trail')
  let current, index, graph, clear, track
  function draw(cut) {
    graph = traffic(field, values, split ? 'split' : 'auto', cut, !!compare)
    if (split && numeric) find('b').textContent = cut
    const choose = (t) =>
      pick({
        label: field.name + ' · ' + t.label,
        rows: [...t.first.keys()],
        first: t.first,
      })
    clear = diagram(find('.map-scroll'), graph, settings.visits, choose)
    if (compare) {
      showCoverage(find('.coverage-count'), graph.arrows, 'arrows', choose)
      const picker = find('.path-picker')
      const missing = graph.paths.filter((t) => t.generated === 0)
      picker.innerHTML = graph.paths.length
        ? `<label>Two-step paths <select aria-label="Two-step paths"><option value="">${graph.paths.length} observed · ${missing.length} constructed only</option>${graph.paths.map((path, i) => `<option value="${i}" ${selected === field.name + ' · ' + path.label ? 'selected' : ''}>${esc(path.label)} · ${sourceCounts(path)}</option>`).join('')}</select></label>`
        : ''
      if (graph.paths.length)
        picker.querySelector('select').onchange = (e) => {
          if (e.target.value !== '') choose(graph.paths[+e.target.value])
          else reset()
        }
      const draws = [...graph.included].filter(
        (r) => r.source === 'generated',
      ).length
      find('.map-key').innerHTML =
        `<span>${draws}/${compare.count} generated · ${graph.included.size - draws}/${rows.length - compare.count} constructed with adjacent observations</span>${graph.arrows.some((t) => !t.generated) ? '<span class="key-gap">Constructed only</span>' : ''}`
    } else
      find('.map-key').innerHTML =
        `<span>${graph.included.size} of ${histories(rows.length)} · ${field.pairs.length} ${field.pairs.length === 1 ? 'transition' : 'transitions'}</span><span>${field.unit ? 'Unit inferred from ' + esc(field.unit) + ' · ' : ''}${field.pairs.some((p) => p.command) ? 'Commands inferred by position · ' : ''}Click an arrow to follow a history</span>`
    if (current) show(current, index)
  }
  draw(values[at])
  const slider = find('.map-tools input')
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
        values:
          field.tracks?.get(row) ??
          cuts.map((c) => fieldsOf(c).get(field.name)),
      }
      tape.innerHTML = track.values
        .map((v, k) => {
          const label =
            v === undefined ? '—' : field.tracks ? v : JSON.stringify(v)
          const text = k && aligned ? action(acts[k - 1]) : cuts[k].label
          return `<button data-cut="${k}" style="--state:${field.values.has(v) ? ink[graph.state(v)] : '#b9c5ce'}" title="${esc(text + ' · ' + label)}"><small>${k}</small> ${esc(shorten(label, field.tracks ? 19 : 11))}</button>`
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
    const a = field.values.has(from) ? graph.state(from) : null
    const b = field.values.has(to) ? graph.state(to) : null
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
      ? compare
        ? sourceCounts(edge)
        : edge.first.size +
          ' / ' +
          histories(graph.included.size) +
          ' · ' +
          edge.visits +
          (edge.visits === 1 ? ' traversal' : ' traversals')
      : i
        ? 'No adjacent pair'
        : 'First checkpoint'
    const value = (v) =>
      v === undefined ? '—' : field.tracks ? v : shorten(JSON.stringify(v), 38)
    find('.trail-label').innerHTML =
      `<span>${compare ? '<em class="source-badge">' + esc(row.source) + '</em> ' : ''}Step ${i} &nbsp; <b>${esc(edge?.effect ?? label ?? 'No checkpoint')}</b> &nbsp; ${esc((i ? value(from) + ' → ' : '') + value(to))}${edge && track.aligned ? ' · ' + esc(label) : ''}</span><span>${summary}</span>`
  }
  return { show }
}
