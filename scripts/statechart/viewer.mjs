const el = (id) => document.getElementById(id)
const { graph: g, report, svg, mmd, error } = JSON.parse(el('data').textContent)
const states = new Map(
  g.states.map((s) => [s.id, { ...s, nodes: [], out: [] }]),
)
const nodes = new Map(g.nodes.map((n) => [n.id, n]))
for (const n of g.nodes) for (const id of n.states) states.get(id).nodes.push(n)
for (const [id, edge] of g.steps.entries()) {
  edge.id = id
  states.get(edge.from).out.push(edge)
}
const name = (id) =>
  states
    .get(id)
    .nodes.map((n) => n.path.join(' / '))
    .join(' · ') || id
const line = (parent, tag, text, cls = '') => {
  const item = document.createElement(tag)
  item.textContent = text
  item.className = cls
  parent.append(item)
  return item
}
document.title = el('model').textContent = g.model + ' / ' + g.config
el('scope').textContent =
  (g.scope === 'paths'
    ? (g.checked.complete && !g.checked.cut
        ? g.checked.distinct + ' states checked'
        : 'Chart budget exceeded') +
      (g.states.length ? ' · Paths only · ' : ' · No chart')
    : g.scope === 'partial'
      ? 'Partial graph · '
      : '') +
  (g.scope === 'paths' && !g.states.length
    ? ''
    : g.states.length +
      ' concrete states in view  ·  ' +
      g.nodes.length +
      ' chart states  ·  ' +
      g.steps.length +
      ' steps')
el('report').textContent = report
el('source').textContent = mmd || 'No chart for this run.'
const canvas = el('canvas')

// Use only inert shapes and text. Never insert generated SVG as live markup.
function shape(element) {
  if (
    ![
      'svg',
      'g',
      'text',
      'tspan',
      'path',
      'circle',
      'rect',
      'line',
      'polygon',
      'ellipse',
    ].includes(element.localName)
  )
    return null
  const child = document.createElementNS(
    'http://www.w3.org/2000/svg',
    element.localName,
  )
  for (const attr of element.attributes) {
    if (
      /^(viewBox|class|data-id|transform|d|points|stroke(-width|-dasharray|-linecap)?|fill(-opacity)?|font-(weight|size)|text-anchor|x[12]?|y[12]?|cx|cy|rx|ry|r|height|width)$/.test(
        attr.name,
      ) &&
      !/url\s*\(/i.test(attr.value)
    )
      child.setAttribute(attr.name, attr.value)
  }
  for (const n of element.childNodes) {
    const part =
      n.nodeType === Node.TEXT_NODE
        ? n.cloneNode()
        : n.nodeType === Node.ELEMENT_NODE
          ? shape(n)
          : null
    if (part) child.append(part)
  }
  return child
}

// Start from concrete initial states. A shortest path through the simplified
// drawing can splice two incompatible members of the same box together.
const queue = g.states.filter((s) => s.start).map((s) => s.id)
const incoming = new Map(queue.map((id) => [id, null]))
for (const id of queue)
  for (const edge of states.get(id).out) {
    if (incoming.has(edge.to)) continue
    incoming.set(edge.to, edge)
    queue.push(edge.to)
  }
function pathTo(id) {
  const frames = []
  while (incoming.get(id)) {
    const edge = incoming.get(id)
    frames.push({ state: id, action: edge.action })
    id = edge.from
  }
  frames.push({ state: id, action: incoming.has(id) ? 'Init' : 'State' })
  return frames.reverse()
}
function toState(id) {
  choose(pathTo(id))
}

let route, index, witness, pathLabel
function choose(frames, bug, at = frames.length - 1, label) {
  pathLabel = label
  route = frames
  witness = bug
  step(at)
}
function step(i) {
  index = i
  const s = states.get(route[i].state)
  const prior = i ? states.get(route[i - 1].state) : null
  el('path').textContent =
    (pathLabel ?? (witness ? 'Witness' : 'Path')) +
    ' · Step ' +
    i +
    ' of ' +
    (route.length - 1)
  el('prev').disabled = !i
  el('next').disabled = i === route.length - 1
  el('where').textContent = name(s.id)
  el('loop').textContent =
    witness?.loop == null
      ? ''
      : witness.stutters
        ? 'Stays here forever at step ' + witness.loop
        : 'Loops back to step ' + witness.loop
  el('verdict').textContent = s.past
    ? 'Outside the exploration constraints'
    : s.breaks.length
      ? 'Breaks ' + s.breaks.map((r) => r.name).join(', ')
      : ''
  el('verdict').className = 'bad'
  for (const n of canvas.querySelectorAll('.selectable'))
    n.classList.toggle('active', s.nodes.includes(nodes.get(n.dataset.id)))
  highlight(prior, route[i])
  el('track').replaceChildren()
  for (const [j, frame] of route.entries()) {
    const button = line(el('track'), 'button', j + ' ' + frame.action)
    button.title = name(frame.state)
    button.setAttribute('aria-pressed', String(i === j))
    button.onclick = () => step(j)
  }
  const active = el('track').children[i]
  el('track').scrollTop =
    active.offsetTop - el('track').clientHeight / 2 + active.offsetHeight / 2
  const member = el('member')
  member.replaceChildren()
  // Each region can hide several concrete states.
  for (const node of s.nodes) {
    if (node.states.length < 2) continue
    const group = line(member, 'optgroup', '')
    group.label = node.path.join(' / ')
    for (const [j, id] of node.states.entries()) {
      const option = line(
        group,
        'option',
        'Concrete state ' +
          (j + 1) +
          ' of ' +
          node.states.length +
          ' · ' +
          name(id),
      )
      option.value = id
      option.selected = s.id === id
    }
  }
  member.hidden = !member.children.length
  member.onchange = () => toState(member.value)
  el('values').replaceChildren()
  const changed = (k) => prior && prior.vars[k] !== s.vars[k]
  for (const k of Object.keys(s.vars).sort(
    (a, b) => Number(changed(b)) - Number(changed(a)),
  )) {
    line(el('values'), 'div', k, 'key')
    const val = line(el('values'), 'div', '')
    if (changed(k)) {
      line(val, 'del', prior.vars[k])
      val.append(' → ')
      line(val, 'ins', s.vars[k])
    } else val.textContent = s.vars[k]
  }
  const history = route.slice(0, i + 1)
  el('history').textContent = JSON.stringify(
    history.map(({ state, action }) => ({
      action,
      vars: states.get(state).vars,
    })),
    null,
    2,
  )
  el('actions').replaceChildren()
  const branches = new Map()
  for (const edge of s.out) {
    const next = states.get(edge.to)
    const label =
      edge.action + ' → ' + name(edge.to) + (next.past ? ' (excluded)' : '')
    if (!branches.has(label)) branches.set(label, [])
    branches.get(label).push(edge)
  }
  for (const [label, edges] of branches) {
    let select
    if (edges.length > 1) {
      select = line(el('actions'), 'select', '')
      select.setAttribute('aria-label', label + ' destinations')
      for (const [j, edge] of edges.entries()) {
        const vars = states.get(edge.to).vars
        const delta = Object.keys(vars)
          .filter((k) => vars[k] !== s.vars[k])
          .map((k) => k + '=' + vars[k])
          .join(', ')
        line(
          select,
          'option',
          j + 1 + ' / ' + edges.length + ' · ' + (delta || 'Unchanged'),
        )
      }
    }
    const b = line(el('actions'), 'button', label)
    b.onclick = () => {
      const edge = edges[select?.selectedIndex ?? 0]
      choose([...history, { state: edge.to, action: edge.action }])
    }
  }
  if (!s.out.length)
    line(el('actions'), 'p', 'No outgoing steps in this recording.')
}
el('prev').onclick = () => step(index - 1)
el('next').onclick = () => step(index + 1)
document.addEventListener('keydown', (e) => {
  if (['SELECT', 'INPUT'].includes(e.target.tagName) || !route) return
  if (e.key === 'ArrowRight') el('next').click()
  if (e.key === 'ArrowLeft') el('prev').click()
})

const rules = el('rules')
if (g.representatives)
  line(
    rules,
    'p',
    'The checker merged states. A destination can be a representative. See the report.',
  )
if (g.scope === 'partial')
  line(
    rules,
    'p',
    'The graph is incomplete. Check the report before drawing conclusions.',
  )

for (const rule of g.rules.filter((r) => r.outcome !== 'holds')) {
  const bug = g.witnesses.find(
    (w) => w.rule.name === rule.name && w.rule.kind === rule.kind,
  )
  const label = rule.name + ' · ' + rule.outcome
  if (bug)
    line(rules, 'button', label + ' ↗', 'bad').onclick = () =>
      choose(bug.frames, bug)
  else line(rules, 'p', label + ' · see report', 'bad')
}
const held = g.rules.filter((r) => r.outcome === 'holds')
if (held.length) {
  const d = line(rules, 'details', '')
  line(d, 'summary', held.length + ' held within these bounds', 'good')
  for (const rule of held) line(d, 'p', rule.name)
}
if (!g.rules.length) line(rules, 'p', 'No rules selected.')

// Match concrete graph step indices to drawn arrows. One transition can
// update several regions; it still counts only once in concrete coverage.
const edgeViews = []
function highlight(prior, active) {
  const transition =
    prior &&
    prior.out.find((e) => e.to === active.state && e.action === active.action)
  for (const item of edgeViews) {
    const selected = transition && item.steps.has(transition.id)
    item.group.classList.toggle('on-route', !!selected)
    item.label?.classList.toggle('on-route', !!selected)
  }
}
function linkArrows() {
  for (const [key, indices] of Object.entries(g.edges)) {
    const group = drawing.querySelector(
      '.pele-transition[data-id="' + key + '"]',
    )
    const path = group?.querySelector('path:not(.pele-marker)')
    if (!path) continue
    const label = drawing.querySelector(
      '.pele-edge-label[data-id="' + key + '"]',
    )
    path.classList.add('route')
    const item = { group, path, label, steps: new Set(indices) }
    edgeViews.push(item)
    if (!g.histories) continue
    const target = path.cloneNode()
    target.setAttribute('class', 'hit')
    group.prepend(target)
    group.classList.add('link')
    group.setAttribute('role', 'button')
    group.setAttribute('tabindex', '0')
    if (label) {
      // Place the count on a separate line so it doesn't change edge layout.
      const rect = label.querySelector('rect')
      const badge = document.createElementNS(drawing.namespaceURI, 'text')
      badge.setAttribute(
        'x',
        +rect.getAttribute('x') + Number(rect.getAttribute('width')) / 2,
      )
      badge.setAttribute('y', +rect.getAttribute('y') - 3)
      badge.setAttribute('text-anchor', 'middle')
      badge.setAttribute('class', 'frequency')
      label.append(badge)
      label.classList.add('label-hit')
      item.badge = badge
      label.onclick = () => group.onclick()
    }
    group.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        group.onclick()
      }
    }
  }
}
function overlay() {
  const runs = g.histories
  const select = el('sample')
  const prefix = el('prefix')
  const weight = el('weight')
  const hint = el('instruction')
  el('total').textContent = 'of ' + runs.length
  const all = el('all')
  const number = el('sampled')
  el('coverage').hidden = false
  prefix.value = prefix.max = number.value = number.max = runs.length
  let filter
  const eligible = g.steps.filter((e) => !states.get(e.to).past)
  const visible = Object.values(g.edges).filter((steps) =>
    steps.some((id) => !states.get(g.steps[id].to).past),
  )
  const meter = (n, total, text) => {
    const card = line(el('meters'), 'div', '')
    line(card, 'b', n + ' / ' + total)
    card.append(text)
    line(line(card, 'i', ''), 'em', '').style.width =
      (total ? (100 * n) / total : 0) + '%'
  }
  function load() {
    const run = runs[+select.value]
    const start = filter ? filter.hits.get(run) : Math.min(1, run.steps.length)
    const frames = run.states.map((state, i) => ({
      state,
      action: i ? g.steps[run.steps[i - 1]].action : 'Init',
    }))
    choose(frames, undefined, start, run.name)
  }
  function focus(item) {
    filter = item
    all.hidden = !item
    select.replaceChildren()
    const limit = +prefix.value
    for (let j = 0; j < limit; j++) {
      const run = runs[j]
      if (!item || item.hits.has(run))
        line(select, 'option', run.name).value = j
    }
    select.hidden = !select.options.length
    if (!item)
      hint.textContent =
        'Click an arrow to follow its histories. Dashed arrows have no matches.'
    else if (item.hits.size)
      hint.textContent =
        item.hits.size +
        ' of ' +
        limit +
        ' histories · ' +
        item.count +
        (item.count === 1 ? ' traversal. ' : ' traversals. ') +
        'Showing the first match in each history.'
    else {
      // Provide a model-only path to a missed arrow for targeted experiments.
      const target = eligible.find(
        (e) => item.steps.has(e.id) && incoming.has(e.from),
      )
      hint.textContent = target
        ? 'No matching history. Showing a path allowed by the model.'
        : 'This arrow ends outside the exploration bounds.'
      if (target)
        choose(
          [...pathTo(target.from), { action: target.action, state: target.to }],
          undefined,
          undefined,
          'Model only',
        )
    }
    if (!select.hidden) load()
  }
  function recalculate() {
    const limit = +prefix.value
    const counts = new Map()
    const histories = new Map()
    for (const run of runs.slice(0, limit)) {
      for (const [i, id] of run.steps.entries()) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
        if (!histories.has(id)) histories.set(id, new Map())
        const first = histories.get(id)
        if (!first.has(run)) first.set(run, i + 1)
      }
    }
    el('meters').replaceChildren()
    meter(
      visible.filter((ids) => ids.some((id) => counts.has(id))).length,
      visible.length,
      'Drawn arrows',
    )
    meter(counts.size, eligible.length, 'Concrete transitions')
    for (const item of edgeViews) {
      item.hits = new Map()
      item.count = 0
      for (const id of item.steps) {
        item.count += counts.get(id) ?? 0
        for (const [run, step] of histories.get(id) ?? [])
          item.hits.set(run, Math.min(item.hits.get(run) ?? Infinity, step))
      }
      item.value = weight.selectedIndex ? item.count : item.hits.size
    }
    const max = Math.max(1, ...edgeViews.map((item) => item.value))
    for (const item of edgeViews) {
      const { group, path, value, badge } = item
      path.style.strokeWidth = 1.5 + 8 * Math.sqrt(value / max)
      path.style.strokeDasharray = value ? 'none' : '5 5'
      group.classList.toggle('missing', !value)
      if (badge) badge.textContent = value
      const label =
        item.label?.querySelector('text')?.textContent ?? 'Transition'
      const text =
        label +
        ' · ' +
        item.hits.size +
        ' histories · ' +
        item.count +
        ' traversals'
      group.setAttribute('aria-label', text)
      group.onclick = () => focus(item)
    }
    focus(filter)
  }
  prefix.oninput = () => {
    number.value = prefix.value
    recalculate()
  }
  number.onchange = () => {
    prefix.value = number.value
    prefix.oninput()
  }
  select.onchange = load
  weight.onchange = recalculate
  all.onclick = () => focus()
  recalculate()
}

const drawing =
  svg &&
  shape(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement)
if (drawing) {
  canvas.append(drawing)
  drawing.removeAttribute('width')
  drawing.removeAttribute('height')
  // Let the legend wrap independently so its width doesn't shrink the model.
  if (g.title) el('hint').textContent = g.title
  drawing.querySelector('.pele-title')?.remove()
  drawing.querySelector('[data-id="legend"]')?.remove()
  for (const item of drawing.querySelectorAll('.pele-node[data-id^="lg"]')) {
    const rows = [...item.querySelectorAll('tspan')].map((t) => t.textContent)
    const key = line(
      el('legend'),
      'span',
      rows.length ? rows.join(' ') : item.textContent,
    )
    key.style.setProperty(
      '--key',
      getComputedStyle(item.querySelector('rect')).stroke,
    )
    item.remove()
  }
  linkArrows()
  const box = drawing.getBBox()
  drawing.setAttribute(
    'viewBox',
    [box.x - 10, box.y - 10, box.width + 20, box.height + 20].join(' '),
  )

  for (const item of drawing.querySelectorAll('.pele-node')) {
    const node = nodes.get(item.dataset.id)
    if (!node) continue
    item.classList.add('selectable')
    item.setAttribute('tabindex', '0')
    item.setAttribute('role', 'button')
    item.setAttribute(
      'aria-label',
      node.path.join(' / ') + ', ' + node.states.length + ' concrete states',
    )
    const select = () =>
      toState(queue.find((id) => node.states.includes(id)) ?? node.states[0])
    item.onclick = select
    item.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        select()
      }
    }
  }
  let scale = 1
  function zoom(factor) {
    const { width, height } = drawing.viewBox.baseVal
    const fit = Math.min(
      (canvas.clientWidth - 30) / width,
      (canvas.clientHeight - 30) / height,
    )
    scale = factor ? Math.max(0.5, Math.min(50, scale * factor)) : 1
    drawing.style.width = Math.max(1, Math.min(1.5, fit) * width * scale) + 'px'
  }
  el('fit').onclick = () => zoom(0)
  el('in').onclick = () => zoom(1.3)
  el('out').onclick = () => zoom(1 / 1.3)
  new ResizeObserver(() => zoom(1)).observe(canvas)
} else {
  el('hint').textContent = error || 'No rendered chart'
  for (const id of ['fit', 'in', 'out']) el(id).hidden = true
  line(canvas, 'pre', mmd || report)
}
const first = g.witnesses[0]
if (g.histories) overlay()
if (first) choose(first.frames, first)
else if (queue.length) {
  if (!g.histories) toState(queue[0])
} else el('inspector').hidden = true
if (!drawing || g.scope !== 'graph') el('details').open = true
