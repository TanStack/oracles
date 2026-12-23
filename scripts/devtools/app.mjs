import { experiments } from './experiments.mjs'
import { caseChart } from './coverage.mjs'
import { traceChart } from './trace-chart.mjs'
import {
  difference,
  esc,
  json,
  uniq,
  action,
  commands,
  frames,
  overview,
  distributions,
  problem,
} from './charts.mjs'

const $ = (s) => document.querySelector(s)
const page = $('#page')
const form = $('#run')
let chart,
  views = [],
  projectionErrors = [],
  timer,
  jump,
  hit,
  fieldSettings = {}
let catalog,
  file,
  selected,
  meta,
  data,
  previous,
  tab = 'Overview',
  group,
  row,
  step = 0,
  links = []
const name = (path) =>
  path
    .split(/[\\/]/)
    .at(-1)
    .replace(/(?:[.-]oracle)?(?:\.property)?\.(?:test|spec)\.[^.]+$/, '')
const short = (path) => {
  const parts = path.split(/[\\/]/)
  return esc(parts.slice(parts.at(-2) === 'packages' ? -3 : -2).join('/'))
}
const time = (t) => new Date(t).toLocaleTimeString()
const code = (value) => `<pre>${json(value)}</pre>`
const btn = (label, k, active) =>
  `<button data-tab="${k}" class="${active ? 'selected' : ''}">${label}</button>`
const link = (html, rows, label, cls) =>
  `<button class="${cls}" data-group="${links.push({ rows, label }) - 1}" title="Inspect ${rows.length} histories · ${esc(label)}">${html}</button>`

function sidebar() {
  const query = $('#find').value.trim().toLowerCase()
  const files = catalog.files.filter((f) =>
    [f.file, f.cwd, ...f.properties.map((p) => p.id)]
      .join(' ')
      .toLowerCase()
      .includes(query),
  )
  $('#sidebar').innerHTML =
    uniq(files.map((f) => f.cwd))
      .map((cwd) => {
        const list = files.filter((f) => f.cwd === cwd)
        return `<h4 title="${esc(cwd)}">${short(cwd)} <span>${list.length}</span></h4>${list
          .map(
            (
              f,
            ) => `<button class="file ${f.key === file?.key ? 'active' : ''}" data-file="${f.key}" title="${esc(f.file)}"><i class="dot ${f.status}"></i><span>${esc(name(f.file))}</span><b>${f.properties.length || ''}</b></button>
   ${f.key === file?.key || query ? f.properties.map((p) => `<button class="sub ${p.key === meta?.key ? 'active' : ''}" data-file="${f.key}" data-id="${esc(p.id)}">${p.issues || p.error ? '! ' : ''}${esc(p.id)}</button>`).join('') : ''}`,
          )
          .join('')}`
      })
      .join('') || '<p>No matching files</p>'
}
$('#find').oninput = sidebar
$('#sidebar').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) choose(+b.dataset.file, b.dataset.id)
}
$('#dice').onclick = () => {
  form.elements.seed.value = Math.floor(Math.random() * 2147483647)
}
form.onsubmit = async (e) => {
  e.preventDefault()
  const q = new URLSearchParams(new FormData(form))
  q.set('file', file.key)
  const res = await fetch('/run?' + q, {
    method: 'POST',
    headers: { 'X-Oracle-Preview': '1' },
  })
  if (!res.ok)
    $('#status').textContent =
      'Could not queue the preview. Check the settings and connection.'
}

async function choose(key, id, refresh = false) {
  const f = catalog.files.find((x) => x.key === key) ?? catalog.files[0]
  if (!f) {
    clearInterval(timer)
    file = null
    meta = null
    data = null
    $('#path').textContent = ''
    $('#status').textContent = ''
    form.hidden = true
    sidebar()
    page.innerHTML =
      '<h1>No oracles found</h1><p>Check your roots, test names and path filter. The scanner will pick up new files while watching.</p>'
    return
  }
  form.hidden = false
  const viewsChanged = f.viewTime !== file?.viewTime
  const changed = f.key !== file?.key
  file = f
  const m = f.properties.find((p) => p.id === id) ?? f.properties[0]
  const settings = f.settings ?? catalog.defaults
  if (changed) {
    form.elements.seed.value = settings.seed
    form.elements.samples.value = settings.samples
    form.elements.mode.value = settings.inputs ? 'inputs' : 'run'
  }
  const busy = ['queued', 'running'].includes(f.status)
  $('#submit').disabled = busy
  $('#submit').textContent = busy
    ? f.status === 'queued'
      ? 'Queued'
      : 'Sampling…'
    : 'Sample file'
  $('#path').innerHTML = `<b>${short(f.cwd)}</b> / ${esc(f.file)}`
  $('#status').innerHTML =
    (busy
      ? `<p class="activeRun">${f.status === 'queued' ? 'Queued' : 'Sampling ' + esc(f.current ?? f.file)} ${m ? '· Showing latest available sample' : ''}</p>`
      : '') +
    (f.error
      ? `<details class="alert" open><summary>Preview incomplete ${m ? '· results below may be stale' : ''}</summary><pre>${esc(f.error)}</pre></details>`
      : '')
  if (refresh && m?.key === meta?.key && !changed) {
    sidebar()
    if (viewsChanged && data) render()
    return
  }
  const sameProperty = !changed && selected === m?.id
  const priorRow = sameProperty ? row : null
  const priorSource = sameProperty ? group?.source : null
  if (!sameProperty) fieldSettings = {}
  hit = null
  clearInterval(timer)
  selected = m?.id
  meta = m
  data = null
  previous = null
  group = null
  row = null
  if (!sameProperty) step = 0
  if (!sameProperty) tab = 'Overview'
  sidebar()
  if (!refresh) window.scrollTo(0, 0)
  if (!m) {
    page.innerHTML = `<div class="empty"><small>${busy ? 'Waiting for first sample' : 'Discovered file'}</small><h1>${esc(name(f.file))}</h1>
   <p>Sample this file to discover its properties and inspect real histories. Inputs only skips the driver, model and check. Both modes load the project’s test modules and hooks.</p>
   ${busy ? '' : '<button class="primary" id="start">Sample file →</button>'}
   <h2>Owned sources</h2>${f.owns.map((s) => '<code>' + esc(s) + '</code>').join(' ')}<p>${esc(f.problem ?? '')}</p></div>`
    return
  }
  page.innerHTML = '<p>Loading sample…</p>'
  const read = async (n) => {
    const res = await fetch('/data?file=' + f.key + '&id=' + n)
    if (!res.ok) throw new Error('Sample expired. Select the file again.')
    return res.json()
  }
  try {
    const [current, last] = await Promise.all([
      read(m.key),
      m.previous ? read(m.previous) : null,
    ])
    if (meta?.key !== m.key) return
    data = current
    if (priorSource) group = sourceGroup(priorSource)
    previous = last
    if (priorRow)
      row = current.rows.find(
        (r) =>
          r.source === priorRow.source &&
          r.name === priorRow.name &&
          JSON.stringify(r.history) === JSON.stringify(priorRow.history),
      )
    render()
  } catch (e) {
    if (meta?.key === m.key) page.textContent = e.message
  }
}

function sourceGroup(source) {
  if (source === 'compare') {
    const generated = data.rows.filter((r) => r.source === 'generated')
    const constructed = data.rows.filter((r) => r.source === 'constructed')
    if (!generated.length || !constructed.length)
      return sourceGroup('generated')
    const count = Math.min(
      fieldSettings.limit ?? generated.length,
      generated.length,
    )
    return {
      source,
      total: generated.length,
      count,
      rows: [...generated.slice(0, count), ...constructed],
    }
  }
  const rows = data.rows.filter((r) => r.source === source)
  return rows.length ? { source, label: source, rows } : null
}
const matrixView = () =>
  views.find((v) => v.kind === 'matrix' && v.property === data.id)
function render() {
  clearInterval(timer)
  chart = null
  links = []
  if (tab === 'Cases' || tab === 'Statechart')
    tab = matrixView() ? 'Cases' : 'Statechart'
  const tabs = [
    'Overview',
    'Distributions',
    matrixView() ? 'Cases' : 'Statechart',
    'Experiments',
    'Histories',
    'Changes',
    'Definition',
  ]
  if (file.views.length) tabs.push('Views')
  if (!tabs.includes(tab)) tab = 'Overview'
  page.innerHTML = `<div class="between"><small>${meta.settings.inputs ? 'Inputs only' : 'Driver preview'} · seed ${meta.settings.seed} · ${time(meta.time)}</small><small>${meta.issues ? meta.issues + ' to inspect' : 'Sample · no campaign verdict'}</small></div>
 <h1>${esc(data.id)}</h1><p class="law">${esc(data.law?.statement ?? '')}</p>
 <nav>${tabs.map((t) => btn(t + (t === 'Histories' ? ' · ' + data.rows.length : ''), t, tab === t)).join('')}</nav>
 ${data.error ? '<pre class="alert">' + esc(data.error) + '</pre>' : ''}${data.limit ? '<p class="note">' + esc(data.limit) + '</p>' : ''}
 <section id="body"></section>`
  const body = $('#body')
  if (tab === 'Views')
    body.innerHTML = file.views
      .map(
        (view) =>
          `<details><summary>${esc(view)}</summary><iframe loading="lazy" sandbox="allow-scripts" title="${esc(view)}" src="/view?file=${file.key}&amp;name=${encodeURIComponent(view)}&amp;t=${file.viewTime ?? 0}"></iframe></details>`,
      )
      .join('')
  else if (tab === 'Definition') body.innerHTML = definition()
  else if (tab === 'Changes') body.innerHTML = changes()
  else if (!data.rows.length) body.textContent = 'No histories recorded.'
  else if (tab === 'Overview') body.innerHTML = overview(data, link)
  else if (tab === 'Distributions') body.innerHTML = distributions(data, link)
  else if (tab === 'Experiments') {
    try {
      experiments(
        body,
        data,
        views,
        fieldSettings,
        link,
        render,
        projectionErrors,
      )
    } catch (e) {
      body.textContent = 'Could not render experiment. ' + String(e)
    }
  } else histories(body)
}

function definition() {
  return `<h2>Authority</h2><p>${esc(data.law?.authority)}</p><h2>Limits</h2><p>${esc(data.law?.limits)}</p>
 <h2>Owns</h2>${data.owns?.map((s) => '<code>' + esc(s) + '</code>').join(' ')}
 <h2>Functions <span>Loaded by Vitest · transformed source</span></h2>
 ${Object.entries(data.code)
   .map(
     ([k, v]) =>
       `<details ${k === 'model' ? 'open' : ''}><summary>${esc(k)}</summary><pre>${esc(v)}</pre></details>`,
   )
   .join('')}
 <h2>Declared calibrations <span>${data.calibrations.length} · excluded from preview</span></h2>
 ${data.calibrations.map((c) => `<p>${esc(c.name)} · ${esc(c.law)}</p>`).join('')}`
}

function changes() {
  if (!previous)
    return '<h2>Compare two samples</h2><p>Sample the file again, or save an edit while watching. Reuse the same seed to compare draws.</p>'
  const a = previous.rows,
    b = data.rows
  const key = (r) => JSON.stringify([r.source, r.name, r.history])
  const old = new Map(a.map((r) => [key(r), r]))
  const matched = b.filter((r) => old.has(key(r)))
  const differences = new Map()
  for (const r of matched) {
    const change = difference(old.get(key(r)), r)
    if (change) differences.set(r, change)
  }
  const changed = [...differences.keys()]
  const fields = uniq(changed.map((r) => differences.get(r).path))
  const fresh = b.filter((r) => !old.has(key(r)))
  const diff = uniq([
    ...previous.states,
    ...data.states,
    ...a.concat(b).flatMap((r) => r.reached),
  ])
    .map((s) => [
      s,
      ...[a, b].map((rs) => rs.filter((r) => r.reached.includes(s))),
    ])
    .filter(([, x, y]) => x.length !== y.length)
  return `<h2>Previous sample → current sample</h2><p>${a.length} → ${b.length} histories. ${matched.length} share the same source, name and displayed input. Values can be clipped. This compares recordings, without replaying old inputs.</p>
 ${changed.length ? link(changed.length + ' matching inputs with changed records →', changed, 'Changed records', 'insight') : '<p class="note">No differences among matched records.</p>'}
 ${fresh.length ? link(fresh.length + ' unmatched current inputs →', fresh, 'New inputs', 'insight') : ''}
 ${
   fields.length
     ? `<h2>First changed field <span>Open a row to compare both recordings</span></h2><div class="scroll"><table><thead><tr><th>Field</th><th>First example</th><th>Histories</th></tr></thead><tbody>${fields
         .slice(0, 32)
         .map((path) => {
           const rows = changed.filter((r) => differences.get(r).path === path)
           const { before, after } = differences.get(rows[0])
           return `<tr><td><code>${esc(path)}</code></td><td>${json(before).slice(0, 100)} → ${json(after).slice(0, 100)}</td><td>${link(rows.length + ' →', rows, 'Changed records', 'text')}</td></tr>`
         })
         .join('')}</tbody></table></div>`
     : ''
 }
 <h2>Reach changes <span>All sources · counts</span></h2>${diff.length ? `<table><thead><tr><th>State</th><th>Previous</th><th>Current</th></tr></thead><tbody>${diff.map(([s, x, y]) => `<tr><td>${esc(s)}</td><td>${x.length}</td><td>${y.length ? link(y.length + ' →', y, s, 'text') : 0}</td></tr>`).join('')}</tbody></table>` : '<p>No changes in state counts.</p>'}`
}

function histories(body) {
  const full = tab === 'Statechart' || tab === 'Cases'
  const compare = group?.source === 'compare' ? group : null
  const sources = uniq(data.rows.map((r) => r.source))
  const cohort = group?.rows ?? data.rows
  const rows = hit?.rows ?? cohort
  if (!rows.includes(row)) {
    row = rows.find(problem) ?? rows[0]
    step = hit?.first.get(row) ?? 0
  }
  body.innerHTML = `<div class="filters">
 <button class="filter ${!group ? 'chosen' : ''}" id="all">All sources</button>
 ${sources.includes('generated') && sources.includes('constructed') ? `<button data-source="compare" class="filter ${compare ? 'chosen' : ''}">Generated + constructed</button>` : ''}
 ${sources
   .map(
     (s) =>
       `<button data-source="${esc(s)}" class="filter ${group?.source === s ? 'chosen' : ''}">${esc(s)}</button>`,
   )
   .join('')}
 ${group && !group.source ? `<button id="clear">${esc(group.label)} ×</button>` : ''}
 <span>${compare ? compare.count + ' draws + ' + (cohort.length - compare.count) + ' constructions' : cohort.length + ' histories'}</span>
 ${hit ? `<button id="unpick" title="Clear selection">${esc(hit.label)} · ${rows.length} ×</button>` : ''}
 </div>
 <div class="explore ${full ? 'wide' : ''}"><div class="list">${rows
   .map(
     (
       r,
       i,
     ) => `<button data-row="${i}" class="${row === r ? 'selected' : ''}"><small>${problem(r) ? '! ' : ''}${esc(r.source)} · ${r.trace?.length ?? 0} observations</small>${esc(r.name)}
 <div class="tape">${commands(r)
   .slice(0, 32)
   .map(
     (x) =>
       `<i style="background:hsl(${hue(action(x))} 52% 53%)" title="${esc(action(x))}"></i>`,
   )
   .join('')}</div></button>`,
   )
   .join('')}</div>
 <div class="inspect">
   <div class="between"><select id="historyChoice" aria-label="Choose a history">${rows.map((r, i) => `<option value="${i}" ${row === r ? 'selected' : ''}>${esc(r.name)} · ${esc(r.source)}</option>`).join('')}</select>
   <button class="text" data-tab="${full ? 'Histories' : matrixView() ? 'Cases' : 'Statechart'}">${full ? 'Show history list' : matrixView() ? 'Expand cases' : 'Expand chart'} →</button></div>
   <div id="motion"></div><div id="detail"></div>
 </div></div>`
  $('#historyChoice').onchange = (e) => selectRow(e.target.selectedIndex)
  const controls = {
    compare,
    selected: hit?.label,
    views: views.filter(
      (view) => view.property === data.id && typeof view.state === 'function',
    ),
    errors: projectionErrors,
    limit: (n) => {
      fieldSettings.limit = n
      group = sourceGroup('compare')
      hit = null
      render()
    },
    pick: (filter) => {
      hit = filter
      row = filter.rows.includes(row) ? row : filter.rows[0]
      step = filter.first.get(row)
      render()
    },
    seek: (i) => jump(i),
    reset: (threshold) => {
      if (threshold && !hit) return
      hit = null
      render()
    },
  }
  chart = matrixView()
    ? caseChart($('#motion'), cohort, matrixView(), controls)
    : traceChart($('#motion'), cohort, fieldSettings, controls)
  if (!chart && full && !$('#motion').textContent)
    $('#motion').innerHTML =
      '<p class="note">' +
      (cohort.every((r) => r.verdict.kind === 'input')
        ? 'Sample with the driver to record observations.'
        : 'No adjacent observations share a field. A final result alone cannot show a path.') +
      '</p>'
  draw()
}
function hue(s) {
  return [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 182)
}
function selectRow(i) {
  links = []
  row = (hit?.rows ?? group?.rows ?? data.rows)[i]
  step = hit?.first.get(row) ?? 0
  $('#historyChoice').selectedIndex = i
  $('.list .selected')?.classList.remove('selected')
  $('.list').children[i].classList.add('selected')
  draw()
}
function draw() {
  clearInterval(timer)
  const cuts = frames(row)
  step = Math.max(0, Math.min(step, cuts.length - 1))
  const old = previous?.rows.find(
    (r) =>
      r.name === row.name &&
      r.source === row.source &&
      JSON.stringify(r.history) === JSON.stringify(row.history),
  )
  const change = old && difference(old, row)
  const acts = commands(row)
  $('#detail').innerHTML =
    `${cuts.length > 1 ? `<div class="slider"><button id="play">Play</button><button id="prev" aria-label="Previous checkpoint">←</button><input aria-label="Checkpoint" id="step" type="range" min="0" max="${cuts.length - 1}" value="${step}"><button id="next" aria-label="Next checkpoint">→</button><code id="counter"></code></div>` : ''}
 <div id="frame"></div>
 <div class="between"><h3>History details</h3><code>${esc(row.verdict.kind)}</code></div>
 ${problem(row) ? `<pre class="alert">${json(row.verdict)} ${row.missed?.length ? 'Missed ' + esc(row.missed) : ''}</pre>` : ''}
 ${change ? `<details open><summary>First change · ${esc(change.path)}</summary><div class="pairing"><div><h4>Previous</h4>${code(change.before)}</div><div><h4>Current</h4>${code(change.after)}</div></div></details>` : ''}
 <div class="tags">${row.reached
   .map((s) =>
     link(
       esc(s),
       data.rows.filter((r) => r.reached.includes(s)),
       s,
       'filter',
     ),
   )
   .join('')}</div>
 ${acts.length ? `<h4>Recognized actions · ${acts.length}</h4><div class="actions">${acts.map((x, i) => `<code style="border-bottom:3px solid hsl(${hue(action(x))} 52% 53%)" title="${esc(JSON.stringify(x))}">${i + 1} ${esc(action(x))}</code>`).join('')}</div>` : ''}
 <details ${cuts.length ? '' : 'open'}><summary>Generated input</summary>${code(row.history)}</details>
 ${row.plan === undefined ? '' : `<details><summary>Resolved plan</summary>${code(row.plan)}</details>`}
 ${row.trace ? `<details><summary>Full observation trace</summary>${code(row.trace)}</details><details><summary>Full model result</summary>${code(row.expected)}</details>` : ''}
 ${change ? `<details><summary>Previous recording</summary>${code(old)}</details>` : ''}`
  const set = (i) => {
    step = Math.max(0, Math.min(i, cuts.length - 1))
    chart?.show(row, step)
    if (!cuts.length) return
    const frame = cuts[step]
    if ($('#step')) {
      $('#step').value = step
      $('#counter').textContent = step + 1 + ' / ' + cuts.length
      if (step === cuts.length - 1) stop()
      $('#prev').disabled = step === 0
      $('#next').disabled = step === cuts.length - 1
    }
    $('#frame').innerHTML =
      `<div class="between"><b>${esc(frame.label)}</b><small>${step + 1} / ${cuts.length}</small></div>
   <p>${frame.inferred ? 'Paired by index from equal-length sequences. Alignment is inferred.' : frame.model?.kind === 'pass' ? 'Only an assertion result is available here.' : 'Model result applies to the whole history.'}</p>
   <div class="pairing"><div><h4>Production observation</h4>${code(frame.value)}</div><div><h4>Model ${frame.inferred ? 'at index' : 'result'}</h4>${code(frame.model)}</div></div>`
  }
  const stop = () => {
    clearInterval(timer)
    if ($('#play')) $('#play').textContent = 'Play'
  }
  jump = (i) => {
    stop()
    set(i)
  }
  set(step)
  if ($('#step')) {
    $('#step').oninput = (e) => jump(+e.target.value)
    $('#prev').onclick = () => jump(step - 1)
    $('#next').onclick = () => jump(step + 1)
    $('#play').onclick = () => {
      if ($('#play').textContent === 'Pause') return stop()
      if (step === cuts.length - 1) set(0)
      $('#play').textContent = 'Pause'
      timer = setInterval(() => set(step + 1), 800)
    }
  }
}
page.onclick = (e) => {
  const b = e.target.closest('button')
  if (!b) return
  const d = b.dataset
  if (b.id === 'start') {
    form.requestSubmit()
    return
  }
  if (d.row !== undefined) return selectRow(+d.row)
  if (d.group !== undefined) {
    hit = null
    group = links[+d.group]
    tab = 'Histories'
  } else if (d.tab) {
    const viewing = (t) => ['Statechart', 'Cases', 'Histories'].includes(t)
    if (!viewing(tab) || !viewing(d.tab)) {
      hit = null
      group = ['Statechart', 'Cases'].includes(d.tab)
        ? sourceGroup('compare')
        : null
    }
    tab = d.tab
  } else if (b.id === 'unpick') hit = null
  else if (d.source !== undefined || b.id === 'all' || b.id === 'clear') {
    hit = null
    group = d.source ? sourceGroup(d.source) : null
  } else return
  render()
  if ($('nav').getBoundingClientRect().top < 0) $('nav').scrollIntoView()
}
const events = new EventSource('/events')
let refreshId = 0
events.onmessage = async () => {
  const id = ++refreshId
  const next = await fetch('/catalog').then((r) => r.json())
  if (id !== refreshId) return
  const edited =
    JSON.stringify(next.projections) !== JSON.stringify(catalog?.projections)
  if (edited) {
    const modules = await Promise.allSettled(
      next.projections.map(async (url) => {
        const spec = (await import(url)).default
        if (
          typeof spec?.property !== 'string' ||
          !spec.title ||
          (['pair', 'curve'].includes(spec.kind) &&
            (!Array.isArray(spec.axes) || spec.axes.length !== 2)) ||
          typeof (spec.kind === 'matrix'
            ? spec.cell
            : ['pair', 'curve'].includes(spec.kind)
              ? spec.measure
              : spec.state) !== 'function'
        )
          throw Error(
            'Expected a default export with property, title and state, cell or measure',
          )
        return spec
      }),
    )
    if (id !== refreshId) return
    views = modules.filter((r) => r.status === 'fulfilled').map((r) => r.value)
    projectionErrors = modules
      .filter((r) => r.status === 'rejected')
      .map((r) => String(r.reason))
    hit = null
  }
  catalog = next
  $('#connection').textContent =
    (catalog.watch ? '● Watching' : 'Manual') +
    ' · ' +
    catalog.files.length +
    (catalog.files.length === 1 ? ' file' : ' files') +
    ' · local'
  if (edited && data) render()
  choose(file?.key, selected, true)
}
events.onerror = () => {
  $('#connection').textContent = 'Disconnected · reconnecting…'
}
