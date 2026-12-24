import { commands, esc, frames, problem, uniq, json } from './charts.mjs'
import { caseChart } from './coverage.mjs'
import { diagram, project, projections, traffic } from './trace-chart.mjs'
import { sourceDiff } from './source-diff.mjs'

const generated = (p) => p.rows.filter((r) => r.source === 'generated')
function cohort(p) {
  const compare = generated(p).length > 0
  return {
    compare,
    rows: compare
      ? p.rows.filter((r) => ['generated', 'constructed'].includes(r.source))
      : p.rows,
  }
}
// An assertion, a pair of measurements or a batch of independent results
// doesn't by itself tell us the order of states. Still allow manual exploration.
function infer(rows) {
  const sequential = rows.some((r) => {
    const cuts = frames(r)
    if (cuts.length < 3) return false
    return (
      commands(r).length === cuts.length - 1 ||
      r.trace?.filter((t) => t.checkpoint !== 'reach').length >= 3
    )
  })
  if (!sequential) return
  const fields = projections(rows).filter(
    (f) =>
      f.changes &&
      f.name.startsWith('Production') &&
      !/\.(sequence|at|time|requestAt|timestamp|index|id|cut|step|action|command|input)(\.| |$)/i.test(
        f.name,
      ) &&
      [...f.values].every(
        (v) =>
          Number.isFinite(v) ||
          typeof v === 'boolean' ||
          (typeof v === 'string' && v.length <= 18 && f.values.size <= 4),
      ),
  )
  return (
    fields.find((f) => /\.(status|state|phase|size|mode)$/i.test(f.name)) ??
    fields[0]
  )
}

// Use one set of names and one numeric partition on both sides. Keep row
// identity separate even when the same draw number occurs in each sample.
export function charts(current, previous, views) {
  const specs = views.filter((v) => v.property === current.id)
  if (specs.some((v) => v.kind === 'matrix')) return
  const spec = specs.find((v) => typeof v.state === 'function')
  const now = cohort(current),
    old = previous && cohort(previous)
  const both = old && old.compare === now.compare
  const rows = both ? [...now.rows, ...old.rows] : now.rows
  let field
  try {
    if (spec) field = project(rows, spec)
    else if (!specs.some((v) => v.kind === 'pair' || v.kind === 'curve'))
      field = infer(rows)
  } catch (error) {
    return { warning: String(error) }
  }
  if (!field?.pairs.length) return
  const values = [...field.values]
  if (!spec && values.every(Number.isFinite)) values.sort((a, b) => a - b)
  function build(side) {
    const members = new Set(side.rows)
    const pairs = field.pairs.filter((p) => members.has(p.row))
    const graph = traffic(
      { ...field, pairs },
      values,
      'auto',
      undefined,
      side.compare,
    )
    // Mark only a uniquely identified failing destination. A bad history
    // doesn't make every arrow it traversed a failure.
    const failed = new Map()
    for (const row of side.rows) {
      if (row.verdict.kind !== 'violation' || !row.verdict.checkpoint) continue
      const cuts = frames(row)
      const at = cuts.findIndex((c) => c.label === row.verdict.checkpoint)
      if (
        at > 0 &&
        at === cuts.findLastIndex((c) => c.label === row.verdict.checkpoint)
      )
        failed.set(row, at)
    }
    for (const { row, i, from, to } of pairs)
      if (failed.get(row) === i) {
        const edge = graph.edges[graph.state(from)][graph.state(to)]
        edge.failed ??= new Map()
        edge.failed.set(row, i)
      }
    return graph
  }
  const after = build(now)
  const before = both ? build(old) : undefined
  const lost = [],
    gained = []
  if (before && both && now.compare) {
    for (const [i, row] of after.edges.entries())
      for (const [j, e] of row.entries()) {
        const prior = before.edges[i][j]
        if (prior.generated && !e.generated) {
          lost.push(prior)
          e.lost = prior.generated
        }
        if (!prior.generated && e.generated) {
          gained.push(e)
          e.gained = true
        }
      }
  }
  return { title: field.name, inferred: !spec, before, after, lost, gained }
}

const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
const flag = (n, word) => (n ? plural(n, word) : '')
export function reviewLine(delta, charts, sourceEdited, settingsChanged) {
  if (!delta) return ''
  const details = [
    settingsChanged ? 'Sampling settings changed' : '',
    ...delta.edited.map((v) => v + ' edited'),
    charts?.lost?.length
      ? plural(charts.lost.length, 'transition') + ' no longer generated'
      : '',
    charts?.gained?.length
      ? plural(charts.gained.length, 'new generated transition')
      : '',
    delta.lost.length
      ? plural(delta.lost.length, 'state') + ' no longer reached by draws'
      : '',
    delta.gained.length
      ? plural(delta.gained.length, 'new state') + ' reached by draws'
      : '',
    delta.changed.length
      ? plural(delta.changed.length, 'matching input') + ' with changed results'
      : '',
    flag(delta.added.length, 'unmatched current input'),
    flag(delta.removed.length, 'unmatched prior input'),
    sourceEdited ? 'Test file edited' : '',
  ].filter(Boolean)
  return details.slice(0, 2).join(' · ')
}

function coverage(p, link) {
  const states = uniq([
    ...p.states,
    ...p.measured,
    ...p.rows.flatMap((r) => r.reached),
  ])
  const sources = uniq(p.rows.map((r) => r.source))
  if (!states.length || p.rows.every((r) => r.verdict.kind === 'input')) {
    const groups = new Map()
    for (const row of p.rows) {
      const observations =
        row.trace?.filter((t) => t?.checkpoint && t.checkpoint !== 'reach') ??
        []
      const key =
        uniq(observations.map((t) => t.checkpoint)).join(' · ') ||
        'Inputs without observations'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(row)
    }
    const distinct = new Map()
    for (const r of p.rows) distinct.set(JSON.stringify(r.history), r)
    const examples = [...distinct.values()].slice(0, 6)
    const onlyInputs = p.rows.every((r) => r.verdict.kind === 'input')
    return (
      `<h2>Sample inputs <span>${distinct.size} distinct displayed inputs</span></h2>
   <p>${onlyInputs ? 'Inputs only. Sample with the driver to see the results.' : 'No named states in this sample. Select an input to see exactly what was checked.'}</p>
   <div class="scroll"><table><thead><tr><th>History</th><th>Input</th><th>Preview</th></tr></thead><tbody>${examples
     .map((r) => {
       const input = JSON.stringify(r.history) ?? 'unavailable'
       return `<tr><td>${link(esc(r.name) + ' →', [r], r.name, 'text')}</td><td><code>${esc(input.slice(0, 112))}${input.length > 112 ? '…' : ''}</code></td><td>${esc(r.verdict.kind)}</td></tr>`
     })
     .join('')}</tbody></table></div>` +
      (onlyInputs
        ? ''
        : '<h2>Recorded checkpoints</h2>' +
          [...groups]
            .map(([name, rows]) =>
              link(
                esc(name) + ' · ' + rows.length + ' →',
                rows,
                name,
                'record-link',
              ),
            )
            .join(''))
    )
  }
  const draws = generated(p)
  const groups = sources.map((s) => p.rows.filter((r) => r.source === s))
  const scope = draws.length ? draws : p.rows
  const entries = states
    .map((name) => ({
      name,
      required: p.states.includes(name),
      hits: scope.filter((r) => r.reached.includes(name)).length,
      cells: groups.map((g) => g.filter((r) => r.reached.includes(name))),
    }))
    .sort((a, b) => Number(b.required) - Number(a.required) || a.hits - b.hits)
  const required = entries.filter((s) => s.required)
  const label = required.length
    ? required.filter((s) => s.hits).length +
      ' of ' +
      required.length +
      ' required states reached'
    : 'Reported states'
  const count = (s, i) => {
    const rows = s.cells[i]
    if (!rows.length) return '<td><b class="reach-zero">0</b></td>'
    const share = (100 * rows.length) / groups[i].length
    return (
      '<td>' +
      link(
        `<i><em style="width:${share}%"></em></i><b>${rows.length}</b>`,
        rows,
        s.name + ' · ' + sources[i],
        'reach-cell ' + sources[i],
      ) +
      '</td>'
    )
  }
  return `<div class="reach-title"><h2>${label} <span>${draws.length ? 'by generated draws' : 'in this sample'}</span></h2></div>
 <div class="scroll"><table class="reach-table"><thead><tr><th>State</th>${sources.map((s, i) => '<th>' + esc(s) + ' · ' + groups[i].length + '</th>').join('')}</tr></thead>
 <tbody>${entries.map((s) => `<tr><td>${esc(s.name)}${s.required ? '' : ` <small>${p.measured.includes(s.name) ? 'measured' : 'reported'}</small>`}</td>${sources.map((_, i) => count(s, i)).join('')}</tr>`).join('')}</tbody></table></div>`
}

export function browse(root, p, { summary, earlier, matrix, pick, link }) {
  const graph = earlier ? summary?.before : summary?.after
  const issues = p.rows.filter(problem)
  const failures = issues.filter((r) => r.verdict.kind === 'violation')
  const count =
    failures.length === issues.length
      ? plural(failures.length, 'violation')
      : issues.length + ' to inspect'
  const banner = issues.length
    ? link(
        count + ' · Open affected histories →',
        issues,
        'Needs attention',
        'alert',
      )
    : ''
  const hasChart = graph?.arrows.length
  root.innerHTML =
    banner +
    (summary?.warning
      ? '<p class="note">' + esc(summary.warning) + '</p>'
      : '') +
    '<div class="landing"></div>' +
    coverage(p, link)
  const area = root.querySelector('.landing')
  if (matrix) {
    const { compare, rows } = cohort(p)
    caseChart(area, rows, matrix, {
      compare: compare ? { count: generated(p).length } : null,
      pick,
      compact: true,
    })
  } else if (hasChart) {
    const n = graph.arrows.length,
      covered = graph.arrows.filter((e) => e.generated).length
    const subtitle = graph.compare
      ? covered + ' of ' + n + ' observed transitions generated'
      : plural(n, 'observed transition')
    const failKey = graph.arrows.some((e) => e.failed)
      ? '<span class="failure-key">Violations across shown sources</span>'
      : ''
    area.innerHTML = `<div class="chart-title"><h3>${esc(summary.title)}${summary.inferred ? ' <small>Inferred</small>' : ''}</h3><button data-tab="Statechart" class="text">Explore chart →</button></div>
  <div class="blueprint"><div class="map-scroll"></div>
  <div class="map-key"><span>${subtitle}</span>${graph.compare && covered < n ? '<span class="key-gap">Constructed only</span>' : ''}${failKey}<span>Width by ${graph.compare ? 'generated ' : ''}histories · select an arrow to inspect</span></div></div>`
    diagram(area.querySelector('.map-scroll'), graph, false, (t) =>
      pick({
        label: t.label,
        first: t.first,
        rows: [...t.first.keys()],
        failed: t.failed,
      }),
    )
    const mapped = graph.included.size,
      total = cohort(p).rows.length
    if (mapped < total)
      area.insertAdjacentHTML(
        'beforeend',
        `<p class="omitted">${mapped} of ${total} ${graph.compare ? 'generated and constructed ' : ''}histories have adjacent observations in this view.</p>`,
      )
  }
}

function patch(a, b) {
  if (a === undefined || b === undefined || a === b) return ''
  const lines = sourceDiff(a, b)
  return `<h2>Oracle file <span>All edits in this test file</span></h2><div class="patch">${lines.map((l) => `<div class="${l.kind}"><span>${l.before ?? ''}</span><span>${l.after ?? ''}</span><b>${l.kind === 'remove' ? '−' : l.kind === 'add' ? '+' : ''}</b><code>${esc(l.text)}</code></div>`).join('')}</div>`
}

export function changes(previous, data, delta, summary, link, settingsChanged) {
  if (!previous)
    return '<h2>Compare samples</h2><p>Pin this sample before an edit, or sample again to compare with the last run.</p>'
  const { changed, matched, differences, added, removed, edited, notes } = delta
  const before = generated(previous),
    after = generated(data)
  const counts = (rows, name) => rows.filter((r) => r.reached.includes(name))
  const oldEdges = summary?.before?.edges.flat()
  const transitions = summary?.before?.compare
    ? summary.after.edges.flat().map((e, i) => {
        const prior = oldEdges[i]
        return {
          name: e.label,
          a: prior.generated,
          b: e.generated,
          prior: [...prior.first.keys()].filter(
            (r) => r.source === 'generated',
          ),
          witness: [...e.first.keys()].filter((r) => r.source === 'generated'),
        }
      })
    : []
  const reach = uniq([...before, ...after].flatMap((r) => r.reached)).map(
    (name) => {
      const witness = counts(after, name)
      return {
        name,
        a: counts(before, name).length,
        b: witness.length,
        witness,
        prior: counts(before, name),
      }
    },
  )
  function table(title, entries) {
    const changed = entries
      .filter((e) => e.a !== e.b)
      .sort(
        (x, y) =>
          Number(!!x.a && !!x.b) - Number(!!y.a && !!y.b) ||
          Math.abs(y.b - y.a) - Math.abs(x.b - x.a),
      )
    if (!changed.length) return ''
    return `<h2>${title} <span>Generated histories</span></h2><div class="scroll"><table class="delta-table"><thead><tr><th>${changed.length} changed</th><th>Before · ${before.length}</th><th>Now · ${after.length}</th></tr></thead><tbody>${changed.map((e) => `<tr><td>${esc(e.name)}${!e.b ? ' <small class="loss">No longer seen</small>' : !e.a ? ' <small class="gain">New</small>' : ''}</td><td>${e.a ? link(e.a + ' →', e.prior, e.name, 'text', true) : '0'}</td><td>${e.b ? link(e.b + ' →', e.witness, e.name, 'text') : '0'}</td></tr>`).join('')}</tbody></table></div>`
  }
  const length = (rs) => {
    const sizes = rs.map((r) => commands(r).length)
    if (!sizes.some(Boolean)) return
    return (sizes.reduce((a, b) => a + b, 0) / sizes.length).toFixed(2)
  }
  const l = length(before),
    r = length(after)
  const fields = uniq(changed.map((row) => differences.get(row).path))
  const results = fields
    .map((path) => {
      const rows = changed.filter((row) => differences.get(row).path === path)
      const d = differences.get(rows[0])
      return `<tr><td><code>${esc(path)}</code></td><td>${json(d.before).slice(0, 110)} → ${json(d.after).slice(0, 110)}</td><td>${link(rows.length + ' →', rows, 'Changed records', 'text')}</td></tr>`
    })
    .join('')
  return `<div class="compare-summary"><strong>${matched} matched inputs · ${changed.length} changed records</strong>
 ${l && r ? '<span>Mean commands per draw &nbsp; ' + l + ' → ' + r + '</span>' : ''}</div>
 <p>${added.length ? link(added.length + ' unmatched current inputs →', added, 'Unmatched current inputs', 'text') : ''} ${removed.length ? (added.length ? ' · ' : '') + link(removed.length + ' unmatched earlier inputs →', removed, 'Earlier inputs', 'text', true) + ' ' : ''}Matched by source, name and displayed input. Earlier cases were not rerun.</p>
 ${settingsChanged ? '<p class="note">Sampling settings differ. The samples may exercise different inputs.</p>' : ''}
 ${notes.map((note) => '<p>' + esc(note) + '</p>').join('')}
 ${edited.length ? '<p><b>Changed definitions</b> · ' + edited.map(esc).join(', ') + '</p>' : ''}
 ${previous.law?.statement !== data.law?.statement ? '<p>Earlier law · ' + esc(previous.law?.statement) + '</p>' : ''}
 ${patch(previous.sourceText, data.sourceText)}
 ${results ? '<h2>First changed field</h2><div class="scroll"><table><tbody>' + results + '</tbody></table></div>' : ''}
 ${table('Transitions', transitions)}
 ${before.length && after.length && !previous.rows.every((r) => r.verdict.kind === 'input') && !data.rows.every((r) => r.verdict.kind === 'input') ? table('State reach', reach) : ''}`
}
