import { browse, charts, changes, reviewLine } from './browse.mjs'
import { review } from './review.mjs'
import { experiments } from './experiments.mjs'
import { caseChart } from './coverage.mjs'
import { traceChart } from './trace-chart.mjs'
import {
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
const pins = new Map()
let latest,
  last,
  delta,
  summary,
  settingsChanged,
  changedOnly = false
const pinId = () => JSON.stringify([file?.key, meta?.id])
const pin = () => pins.get(pinId())
const earlier = () => !!previous && data === previous && data !== latest
const baseline = () =>
  pin() ?? { data: last, time: meta?.priorTime, settings: meta?.priorSettings }
function compare() {
  const base = baseline()
  previous = base.data
  delta = review(previous, latest)
  settingsChanged =
    previous && JSON.stringify(base.settings) !== JSON.stringify(meta.settings)
  summary = charts(latest, previous, views)
}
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
const link = (html, rows, label, cls, prior = false) =>
  `<button class="${cls}" data-group="${links.push({ rows, label, prior }) - 1}" title="Inspect ${rows.length} histories · ${esc(label)}">${html}</button>`

function sidebar() {
  const query = $('#find').value.trim().toLowerCase()
  const edited = (f) =>
    f.properties.some((p) => p.updated || p.sourceChanged) || f.removed?.length
  const count = catalog.files.filter(edited).length
  $('#changedFiles').textContent = 'Changed · ' + count
  $('#changedFiles').setAttribute('aria-pressed', String(changedOnly))
  $('#allFiles').setAttribute('aria-pressed', String(!changedOnly))
  const files = catalog.files.filter(
    (f) =>
      (!changedOnly || edited(f)) &&
      [f.file, f.cwd, ...f.properties.map((p) => p.id)]
        .join(' ')
        .toLowerCase()
        .includes(query),
  )
  const prop = (f, p) => {
    const flag = p.error || p.issues ? '!' : p.updated ? 'Δ' : ''
    const n =
      p.required && p.draws && !p.settings.inputs
        ? p.drawnStates + '/' + p.required
        : ''
    return `<button class="sub ${p.key === meta?.key ? 'active' : ''}" data-file="${f.key}" data-id="${esc(p.id)}" title="${esc(p.id)} · ${p.draws} draws${n ? ' · ' + n + ' required states in draws' : ''}"><span>${flag ? '<b>' + flag + '</b> ' : ''}${esc(p.id)}</span>${n ? '<small>' + n + '</small>' : ''}</button>`
  }
  $('#sidebar').innerHTML =
    uniq(files.map((f) => f.cwd))
      .map((cwd) => {
        const list = files.filter((f) => f.cwd === cwd)
        return (
          `<h4 title="${esc(cwd)}">${short(cwd)} <span>${list.length}</span></h4>` +
          list
            .map((f) => {
              const shown = f.key === file?.key || query || changedOnly
              const matches =
                query &&
                !f.file.toLowerCase().includes(query) &&
                !f.cwd.toLowerCase().includes(query)
              const subs = shown
                ? f.properties
                    .filter(
                      (p) => !matches || p.id.toLowerCase().includes(query),
                    )
                    .map((p) => prop(f, p))
                    .join('')
                : ''
              return `<button class="file ${f.key === file?.key ? 'active' : ''}" data-file="${f.key}" title="${esc(f.file)}"><i class="dot ${f.status}"></i><span>${esc(name(f.file))}</span><b>${edited(f) ? 'Δ ' : ''}${f.properties.length || ''}</b></button>${subs}`
            })
            .join('')
        )
      })
      .join('') ||
    '<p>' +
      (changedOnly
        ? 'No changed files in the latest samples.'
        : 'No matching files.') +
      '</p>'
}
$('#allFiles').onclick = () => {
  changedOnly = false
  sidebar()
}
$('#changedFiles').onclick = () => {
  changedOnly = true
  sidebar()
}
$('#find').oninput = sidebar
$('#files-toggle').onclick = () => {
  $('#files-toggle').setAttribute(
    'aria-expanded',
    String($('aside').classList.toggle('open')),
  )
}
$('#sidebar').onclick = (e) => {
  const b = e.target.closest('button')
  if (b) {
    if ($('aside').classList.contains('open')) $('#files-toggle').click()
    choose(+b.dataset.file, b.dataset.id)
  }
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
  if (f.removed?.length)
    $('#status').innerHTML +=
      '<p class="note">Properties no longer registered · ' +
      f.removed.map(esc).join(', ') +
      '</p>'
  if (refresh && m?.key === meta?.key && !changed) {
    sidebar()
    if (viewsChanged && data) render()
    return
  }
  const sameProperty = !changed && selected === m?.id
  const priorRow = sameProperty && !earlier() ? row : null
  const priorSource = sameProperty && !earlier() ? group?.source : null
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
    const res = await fetch('/data?file=' + f.key + '&id=' + n + '&source=1')
    if (!res.ok) throw new Error('Sample expired. Select the file again.')
    return res.json()
  }
  try {
    const [current, prior] = await Promise.all([
      read(m.key),
      m.previous ? read(m.previous) : null,
    ])
    if (meta?.key !== m.key) return
    data = latest = current
    if (priorSource) group = sourceGroup(priorSource)
    last = prior
    compare()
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
  const tabs = ['Overview', 'Changes', 'Histories', 'Definition']
  const extra = [
    matrixView() ? 'Cases' : 'Statechart',
    'Distributions',
    'Experiments',
    'Statistics',
  ]
  if (file.views.length) extra.push('Views')
  if (![...tabs, ...extra].includes(tab)) tab = 'Overview'
  const prior = earlier()
  const info = prior ? baseline() : meta
  const stats = uniq(data.rows.map((r) => r.source))
    .map((s) => data.rows.filter((r) => r.source === s).length + ' ' + esc(s))
    .join(' · ')
  const issueCount = data.rows.filter(problem).length
  const subtitle = reviewLine(
    delta,
    settingsChanged ? null : summary,
    previous?.sourceText !== undefined &&
      latest.sourceText !== undefined &&
      previous.sourceText !== latest.sourceText,
    settingsChanged,
  )
  const title = data.law?.statement ?? ''
  const reviewBar =
    previous && (subtitle || prior || pin() || tab === 'Changes')
      ? `<div class="review-strip ${prior ? 'prior' : ''}">
    <div class="switch"><button data-version="before" aria-pressed="${prior}">${pin() ? 'Pinned' : 'Before'}</button><button data-version="now" aria-pressed="${!prior}">Now</button></div>
    <span>${prior ? 'Viewing the earlier sample · ' + time(info.time) : esc(subtitle || 'No detected changes in this sample')}</span>
    ${prior || tab === 'Changes' ? '' : btn('Review changes →', 'Changes', false)}</div>`
      : ''
  page.innerHTML = `<div class="between intro"><small>${info.settings.inputs ? 'Inputs only' : 'Preview'} · seed ${info.settings.seed} · ${time(info.time)}</small><span>${stats} ${issueCount ? ' · <b>' + issueCount + ' to inspect</b>' : ''}</span></div>
   <h1>${esc(data.id)}</h1><div class="law-wrap ${fieldSettings.expanded ? '' : 'folded'}"><p class="law">${esc(title)}</p>${title.length > 200 ? '<button id="readLaw" class="text">' + (fieldSettings.expanded ? 'Less' : 'Full law') + '</button>' : ''}</div>
   <nav>${tabs.map((t) => btn(t + (t === 'Changes' && subtitle ? ' •' : ''), t, t === tab)).join('')}
   <select id="more" aria-label="More views" class="${extra.includes(tab) ? 'current' : ''}"><option value="" disabled ${extra.includes(tab) ? '' : 'selected'}>More</option>${extra.map((t) => '<option ' + (t === tab ? 'selected' : '') + '>' + t + '</option>').join('')}</select>
   <button id="pin" title="Keep this sample as a reference across saves in this browser tab" ${prior && !pin() ? 'disabled' : ''}>${pin() ? 'Unpin baseline' : 'Pin baseline'}</button></nav>
   ${data.error ? '<pre class="alert">' + esc(data.error) + '</pre>' : ''}${data.limit ? '<p class="note">' + esc(data.limit) + '</p>' : ''}
   ${reviewBar}<section id="body"></section>`
  if ($('#readLaw')) {
    const law = $('.law')
    $('#readLaw').hidden =
      !fieldSettings.expanded && law.scrollHeight <= law.clientHeight
    $('#readLaw').onclick = () => {
      fieldSettings.expanded = !fieldSettings.expanded
      render()
    }
  } else $('.law-wrap').classList.remove('folded')
  $('#more').onchange = (e) => navigate(e.target.value)
  $('#pin').onclick = () => {
    if (pin()) pins.delete(pinId())
    else
      pins.set(pinId(), {
        data: latest,
        settings: meta.settings,
        time: meta.time,
      })
    version(false)
  }
  const body = $('#body')
  if (tab === 'Views')
    body.innerHTML = file.views
      .map(
        (view) =>
          `<details><summary>${esc(view)}</summary><iframe loading="lazy" sandbox="allow-scripts" title="${esc(view)}" src="/view?file=${file.key}&amp;name=${encodeURIComponent(view)}&amp;t=${file.viewTime ?? 0}"></iframe></details>`,
      )
      .join('')
  else if (tab === 'Definition') body.innerHTML = definition()
  else if (tab === 'Changes')
    body.innerHTML = changes(
      previous,
      latest,
      delta,
      summary,
      link,
      settingsChanged,
    )
  else if (!data.rows.length) body.textContent = 'No histories recorded.'
  else if (tab === 'Overview')
    browse(body, data, {
      summary,
      earlier: prior,
      matrix: matrixView(),
      link,
      pick: (filter) => {
        fieldSettings = {
          field: summary?.title,
          expanded: fieldSettings.expanded,
        }
        group = data.rows.some((r) => r.source === 'generated')
          ? sourceGroup('compare')
          : null
        hit = filter
        if (filter.failed)
          for (const [r, i] of filter.failed) filter.first.set(r, i)
        row =
          filter.failed?.keys().next().value ??
          filter.rows.find(problem) ??
          filter.rows[0]
        step = filter.failed?.get(row) ?? filter.first.get(row)
        tab = 'Histories'
        render()
        $('nav').scrollIntoView({ block: 'nearest' })
      },
    })
  else if (tab === 'Statistics') body.innerHTML = overview(data, link)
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

function version(before) {
  data = before ? previous : latest
  if (tab === 'Changes' && before) tab = 'Overview'
  group = null
  hit = null
  row = null
  step = 0
  compare()
  render()
}
function navigate(next) {
  const viewing = (t) => ['Statechart', 'Cases', 'Histories'].includes(t)
  if (next === 'Changes') data = latest
  if (!viewing(tab) || !viewing(next)) {
    hit = null
    group = ['Statechart', 'Cases'].includes(next)
      ? sourceGroup('compare')
      : null
  }
  tab = next
  render()
  if ($('nav').getBoundingClientRect().top < 0) $('nav').scrollIntoView()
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
  const old = !earlier() && delta?.matches.get(row)
  const change = old && delta.differences.get(row)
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
    if (group.prior) data = previous
    tab = 'Histories'
  } else if (d.tab) return navigate(d.tab)
  else if (d.version) return version(d.version === 'before')
  else if (b.id === 'unpick') hit = null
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
  if (edited && data) {
    compare()
    render()
  }
  choose(file?.key, selected, true)
}
events.onerror = () => {
  $('#connection').textContent = 'Disconnected · reconnecting…'
}
