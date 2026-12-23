import { esc, uniq } from './charts.mjs'
import { inferExperiments } from './infer.mjs'

const ink = '#253f50',
  teal = '#077e73',
  gold = '#bd5716'
const colors = [teal, gold, '#7154a8', '#4882b4', '#9e4c79', '#6b8031']
const number = (x) =>
  Number.isFinite(x)
    ? Number(x.toPrecision(6)).toLocaleString('en-US', {
        maximumSignificantDigits: 6,
      })
    : String(x)
const range = (xs) => {
  const lo = Math.min(...xs),
    hi = Math.max(...xs)
  return lo === hi ? number(lo) : number(lo) + ' – ' + number(hi)
}
const select = (name, labels, i) =>
  `<select aria-label="${name}" data-choice="${name}">${labels.map((s, j) => `<option value="${j}" ${j === i ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`
const grouped = (items, key) => Array.from(Map.groupBy(items, key).entries())
const text = (x, y, label, anchor = 'middle', color = ink) =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${color}">${esc(label)}</text>`
const line = (x1, y1, x2, y2, stroke, attr = '') =>
  `<line x1="${x1}" x2="${x2}" y1="${y1}" y2="${y2}" stroke="${stroke}" ${attr}/>`
const dot = (x, y, r, fill) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" />`
const svg = (title, content) =>
  `<svg viewBox="0 0 640 310" role="img" aria-label="${esc(title)}">${content}</svg>`
const count = (n, label) => `<strong>${n}</strong> ${label}`
function open(link, rows, label, html, cls = 'exp-link') {
  return rows.length
    ? link(
        html,
        rows.map((p) => p.row),
        label,
        cls,
      )
    : ''
}

export function measure(view, rows) {
  const points = [],
    omitted = []
  let error
  for (const row of rows) {
    try {
      const result = view.measure(row)
      const valid = (v) =>
        Number.isFinite(v) ||
        (view.kind === 'pair' && ['string', 'boolean'].includes(typeof v))
      if (
        result &&
        valid(result.x) &&
        valid(result.y) &&
        (!view.outcomes || [0, 1].includes(result.y))
      ) {
        points.push({
          ...result,
          row,
          series: String(result.series ?? row.source),
          facet: String(result.facet ?? ''),
        })
        continue
      }
    } catch (e) {
      error ??= String(e)
    }
    omitted.push(row)
  }
  return { points, omitted, error }
}

function slopes(view, points, link) {
  const ys = points.flatMap((p) => [p.x, p.y])
  const lo = Math.min(...ys),
    hi = Math.max(...ys)
  const pos = (v) => (hi === lo ? 159 : 258 - 198 * ((v - lo) / (hi - lo)))
  const groups = grouped(points, (p) => JSON.stringify([p.x, p.y])).sort(
    (a, b) => b[1].length - a[1].length,
  )
  const lines = groups
    .map(([, ps]) => {
      const { x, y } = ps[0],
        color = x === y ? '#8597a5' : y > x ? teal : gold
      const end = pos(y)
      return `<g><title>${esc(number(x) + ' → ' + number(y) + ' · ' + ps.length + ' pairs')}</title>${line(99, pos(x), 501, end, color, 'stroke-width="' + (1 + 7 * Math.sqrt(ps.length / points.length)) + '" opacity=".76"')}${dot(99, pos(x), 6, color)}${dot(501, end, 6, color)}</g>`
    })
    .join('')
  function ticks(key) {
    const unique = uniq(points.map((p) => p[key])).sort((a, b) => b - a)
    let prev = -Infinity
    return unique
      .map((v) => {
        const y = pos(v)
        if (y - prev < 18) return ''
        prev = y
        return key === 'x'
          ? text(81, y + 5, number(v), 'end')
          : text(521, y + 5, number(v), 'start')
      })
      .join('')
  }
  const labels =
    groups.length <= 9 &&
    uniq(points.map((p) => p.y)).length === groups.length &&
    uniq(points.map((p) => p.y))
      .sort((a, b) => a - b)
      .every((v, i, vs) => !i || Math.abs(pos(v) - pos(vs[i - 1])) >= 18)
  const counts = labels
    ? text(622, 25, 'Pairs', 'end') +
      groups
        .map(([, ps]) => text(622, pos(ps[0].y) + 5, ps.length, 'end'))
        .join('')
    : ''
  const chart = svg(
    view.title,
    text(99, 25, view.axes[0]) +
      text(501, 25, view.axes[1]) +
      lines +
      ticks('x') +
      ticks('y') +
      counts,
  )
  const rows = grouped(points, (p) => p.series)
    .map(([name, ps]) => {
      const diffs = ps.map((p) => p.y - p.x),
        change = range(diffs).replace(' – ', ' to ')
      return open(
        link,
        ps,
        name,
        `<span>${esc(name)}<small>${ps.length} pairs</small></span><b>${Math.min(...diffs) > 0 ? '+' : ''}${esc(change)}</b>`,
      )
    })
    .join('')
  const changed = points.filter((p) => p.x !== p.y)
  const same = points.filter((p) => p.x === p.y)
  return `<div class="exp-split"><div>${chart}</div><div class="exp-side"><small>Change per pair</small>${rows}
 <div class="exp-actions">${open(link, changed, 'Different values', changed.length + ' changed →', '')}${open(link, same, 'Same values', same.length + ' unchanged →', '')}</div>
 <p>Line width follows the number of matching pairs.</p></div></div>`
}

function strings(view, points, link, settings) {
  const changed = points.filter((p) => p.x !== p.y)
  const groups = grouped(points, (p) => p.series)
  const rows = groups
    .map(([name, ps]) => {
      const diff = ps.filter((p) => p.x !== p.y),
        same = ps.filter((p) => p.x === p.y)
      return `<div class="exp-bar"><b>${esc(name)}</b><div style="width:${(100 * ps.length) / points.length}%"><i style="width:${(100 * diff.length) / ps.length}%"></i></div>${open(link, diff, 'Changed · ' + name, String(diff.length), 'text') || '0'}${open(link, same, 'Unchanged · ' + name, String(same.length), 'text') || '0'}</div>`
    })
    .join('')
  const subset = changed.length ? changed : points
  const selected = subset[settings.example] ?? subset[0]
  const parts = [String(selected.x).split('\n'), String(selected.y).split('\n')]
  const idx = Math.max(
    0,
    Array.from(
      { length: Math.max(...parts.map((xs) => xs.length)) },
      (_, i) => i,
    ).findIndex((i) => parts[0][i] !== parts[1][i]),
  )
  const sides = parts
    .map((xs, i) => {
      const s = xs[idx] ?? '∅'
      return `<div><small>${esc(view.axes[i])}</small>${selected.context ? `<b>${esc(selected.context[i])}</b>` : ''}<code>${esc(s.slice(0, 160))}${s.length > 160 ? '…' : ''}</code></div>`
    })
    .join('')
  return `<div class="exp-bar"><small>Group</small><small>Count · ${points.length} pairs</small><small>Changed</small><small>Same</small></div>${rows}
 <div class="exp-example"><div class="between"><b>${changed.length ? 'First differing' : 'First'} line · ${idx + 1}</b>${select(
   'Example',
   subset.map((p) => p.row.name),
   subset.indexOf(selected),
 )}${open(link, [selected], selected.row.name, 'Open pair →', 'text')}</div>
 <div class="exp-sides">${sides}</div></div>`
}

function ticks(min, max) {
  const span = max - min
  if (!Number.isFinite(span) || span <= 0) return [min]
  const base = 10 ** Math.floor(Math.log10(span / 4))
  const step =
    base * ([1, 2, 2.5, 5, 10].find((x) => x * base >= span / 4) ?? 10)
  const first = Math.ceil(min / step)
  return Array.from({ length: 6 }, (_, i) => (i + first) * step).filter(
    (v) => v <= max,
  )
}

function curve(view, points, link, settings) {
  const xs = uniq(points.map((p) => p.x)).sort((a, b) => a - b)
  const threshold = view.threshold
  const focus = settings.focus
  const visible = (p) => !focus || (p.x >= focus[0] && p.x <= focus[1])
  const shown = points.filter(visible)
  const domain = xs.filter((x) => !focus || (x >= focus[0] && x <= focus[1]))
  const a = domain[0],
    b = domain.at(-1)
  const slope = view.ceilingSlope?.(points[0].facet)
  const ys = shown.map((p) => p.y)
  if (Number.isFinite(slope)) ys.push(a * slope, b * slope)
  const lo = Math.min(0, ...ys),
    hi = Math.max(view.outcomes ? 1 : 0, ...ys)
  const left = 85,
    right = 613
  const tx = (x) =>
    a === b ? (left + right) / 2 : left + (right - left) * ((x - a) / (b - a))
  const ty = (y) =>
    hi === lo
      ? 147
      : (view.outcomes ? 215 : 254) -
        (view.outcomes ? 132 : 206) * ((y - lo) / (hi - lo))
  if (![...ys, b - a, hi - lo].every(Number.isFinite))
    return '<p>Values exceed the supported scale.</p>'
  const selected = domain.includes(settings.x)
    ? settings.x
    : domain.includes(threshold)
      ? threshold
      : b
  const groups = grouped(points, (p) => p.series)
  const color = (i) => colors[i % colors.length]
  const guides =
    text(left, 20, view.axes[1], 'start') +
    text((left + right) / 2, 305, view.axes[0]) +
    line(left, 260, right, 260, '#bdcbd2') +
    (view.outcomes ? [0, 1] : ticks(lo, hi))
      .map(
        (y) =>
          text(left - 12, ty(y) + 5, view.outcomes?.[y] ?? number(y), 'end') +
          line(left - 5, ty(y), left, ty(y), '#879ba8'),
      )
      .join('') +
    (domain.length <= 6 ? domain : ticks(a, b))
      .map((x) => text(tx(x), 280, number(x)))
      .join('') +
    (Number.isFinite(slope)
      ? line(
          tx(a),
          ty(a * slope),
          tx(b),
          ty(b * slope),
          '#728797',
          'stroke-dasharray="6 5" stroke-width="1.7"',
        )
      : '') +
    (threshold >= a && threshold <= b
      ? line(
          tx(threshold),
          39,
          tx(threshold),
          259,
          gold,
          'stroke-dasharray="4 4" stroke-width="2"',
        ) +
        text(
          tx(threshold),
          44,
          'Limit ' + number(threshold),
          tx(threshold) > 500 ? 'end' : 'start',
          gold,
        )
      : '')
  const marks = groups
    .map(([, ps], i) => {
      const dots = ps.filter(visible).sort((p, q) => p.x - q.x)
      const path =
        dots.length > 1 &&
        dots.every((p) => p.connect && p.row.source === 'sweep') &&
        uniq(dots.map((p) => p.x)).length === dots.length
          ? `<polyline points="${dots.map((p) => tx(p.x) + ',' + ty(p.y)).join(' ')}" fill="none" stroke="${color(i)}" stroke-width="2.6" />`
          : ''
      return (
        path +
        grouped(dots, (p) => JSON.stringify([p.x, p.y]))
          .map(([, bucket]) => {
            const { x, y } = bucket[0]
            const size = path ? 2 : Math.min(9, 3 + Math.sqrt(bucket.length))
            return `<g opacity="${path ? 1 : 0.78}">${dot(tx(x), ty(y), size, color(i))}</g>`
          })
          .join('')
      )
    })
    .join('')
  const cursor =
    (selected !== threshold
      ? line(
          tx(selected),
          38,
          tx(selected),
          259,
          '#8ba4b2',
          'stroke-dasharray="2 4"',
        )
      : '') +
    groups
      .map(([, ps], i) =>
        uniq(ps.filter((p) => p.x === selected).map((p) => p.y))
          .map(
            (y) =>
              dot(tx(selected), ty(y), 6, 'white') +
              dot(tx(selected), ty(y), 4, color(i)),
          )
          .join(''),
      )
      .join('')
  const values = groups
    .map(([name, ps], i) => {
      const here = ps.filter((p) => p.x === selected)
      const label = `<span><i style="background:${color(i)}"></i>${esc(name)}</span>`
      const v = view.outcomes
        ? uniq(here.map((p) => view.outcomes[p.y])).join(' / ')
        : range(here.map((p) => p.y))
      return here.length
        ? open(link, here, name + ' · ' + selected, label + `<b>${esc(v)}</b>`)
        : `<div class="exp-link">${label} —</div>`
    })
    .join('')
  const near =
    threshold === undefined
      ? []
      : [
          xs.filter((x) => x <= threshold).at(-1),
          xs.find((x) => x > threshold),
        ].filter((x) => x !== undefined)
  const neighbors = near
    .map((x) => {
      const hits = points.filter((p) => p.x === x)
      return open(
        link,
        hits,
        'At ' + x,
        `<span>${esc(number(x))}</span><b>${esc(uniq(hits.map((p) => view.outcomes?.[p.y] ?? number(p.y))).join(' / '))}</b>`,
      )
    })
    .join('')
  const zoom =
    threshold !== undefined && xs.length > 6 && near.length === 2
      ? `<button data-zoom="${xs.indexOf(near[0])}">${focus ? 'Full range' : 'Zoom to limit'}</button>`
      : ''
  return `<div class="exp-split"><div>${svg(view.title, guides + marks + cursor + (focus ? text(right, 20, shown.length + ' of ' + points.length + ' shown', 'end', teal) : ''))}
 <div class="exp-slider"><small>Inspect x</small><input aria-label="Inspect x" type="range" min="0" max="${domain.length - 1}" value="${domain.indexOf(selected)}"><b>${esc(number(selected))}</b></div></div>
 <div class="exp-side"><small>At x = ${esc(number(selected))}</small>${values}
 ${Number.isFinite(slope) ? `<div class="exp-link"><span><i class="limit-line"></i>Law ceiling</span><b>${esc(number(slope * selected))}</b></div>` : ''}
 ${neighbors ? `<small>Closest to limit</small>${neighbors}${zoom}` : ''}
 <p>Pick a position on the plot. Open a series to inspect its histories.</p></div></div>`
}

function wireCurve(el, view, points, link, settings) {
  const xs = uniq(points.map((p) => p.x)).sort((a, b) => a - b)
  if (
    settings.focus &&
    !xs.some((x) => x >= settings.focus[0] && x <= settings.focus[1])
  )
    settings.focus = null
  const draw = () => {
    el.innerHTML = curve(view, points, link, settings)
    const slider = el.querySelector('input')
    if (!slider) return
    const focus = settings.focus
    const domain = focus ? xs.filter((x) => x >= focus[0] && x <= focus[1]) : xs
    const choose = (x) => {
      settings.x = x
      draw()
    }
    slider.onchange = () => {
      choose(domain[+slider.value])
      el.querySelector('input')?.focus({ preventScroll: true })
    }
    el.querySelector('svg').onclick = (e) => {
      const plot = e.currentTarget
      const { x } = new DOMPoint(e.clientX, e.clientY).matrixTransform(
        plot.getScreenCTM().inverse(),
      )
      const target =
        domain[0] + ((x - 85) / (613 - 85)) * (domain.at(-1) - domain[0])
      choose(
        domain.reduce((best, n) =>
          Math.abs(target - n) < Math.abs(target - best) ? n : best,
        ),
      )
    }
    const zoom = el.querySelector('[data-zoom]')
    if (zoom)
      zoom.onclick = () => {
        const i = +zoom.dataset.zoom
        settings.focus = focus
          ? null
          : [xs[Math.max(0, i - 2)], xs[Math.min(xs.length - 1, i + 2)]]
        choose(view.threshold)
      }
  }
  draw()
}

const titleCase = (s) => s[0]?.toUpperCase() + s.slice(1)
export function experiments(body, data, views, settings, link, render, errors) {
  const custom = views.filter(
    (v) => v.property === data.id && ['curve', 'pair'].includes(v.kind),
  )
  const inferred = inferExperiments(data.rows)
  const choices = [...custom, ...inferred]
  const s = (settings.experiment ??= {})
  const view = choices.find((v) => v.title === s.title) ?? choices[0]
  const alert = errors.map((e) => `<p class="alert">${esc(e)}</p>`).join('')
  if (!view) {
    body.innerHTML =
      alert +
      '<h2>No matching experiment</h2><p>Suggestions need at least 12 generated driver recordings. Look for the same checkpoint twice in each draw or a varying numeric input and response. Try a pair or curve projection for other shapes.</p>'
    return
  }
  const auto = inferred.includes(view)
  const pair = view.kind === 'pair'
  const sources = uniq(data.rows.map((r) => r.source))
  const preferred =
    auto || pair ? 'generated' : sources.includes('sweep') ? 'sweep' : 'all'
  const source =
    sources.includes(s.source) || s.source === 'all'
      ? s.source
      : sources.includes(preferred)
        ? preferred
        : 'all'
  const rows = data.rows.filter((r) => source === 'all' || r.source === source)
  const { points: all, omitted, error } = measure(view, rows)
  const facets = uniq(all.map((p) => p.facet)).sort()
  const facet = facets.includes(s.facet) ? s.facet : facets.at(-1)
  const points = all.filter((p) => p.facet === facet)
  const numeric = points.every(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
  )
  const same = points.filter((p) => p.x === p.y).length
  const passes = points.filter((p) => p.row.verdict?.kind === 'pass').length
  const labels = choices.map(
    (v) =>
      (inferred.includes(v) ? 'Suggested' : 'TypeScript') + ' · ' + v.title,
  )
  const scope = ['all', ...sources]
  const stats = pair
    ? [
        count(points.length, 'pairs'),
        count(points.length - same, 'changed'),
        count(same, 'unchanged'),
      ]
    : [
        count(points.length, 'measurements'),
        count(uniq(points.map((p) => p.x)).length, 'x values'),
        ...(view.outcomes
          ? view.outcomes.map((label, i) =>
              count(points.filter((p) => p.y === i).length, esc(label)),
            )
          : []),
      ]
  body.innerHTML =
    alert +
    `<div class="exp-tool">${select('Experiment', labels, choices.indexOf(view))}${select(
      'Source',
      scope.map((key) =>
        key === 'all'
          ? 'All sources'
          : titleCase(key) +
            ' · ' +
            data.rows.filter((r) => r.source === key).length,
      ),
      scope.indexOf(source),
    )}${facets.length > 1 ? select('Facet', facets, facets.indexOf(facet)) : ''}</div>
 <div class="panel exp-card"><small>${pair ? 'Paired observations' : auto ? 'Sample association' : 'Response curve'} · ${auto ? 'Suggested' : 'TypeScript projection'} · ${esc(source === 'all' ? 'All sources' : source)}${facet ? ' · ' + esc(facet) : ''}</small>
 <h2>${esc(view.title)}</h2><p>${esc(view.note)}</p>
 ${error ? `<p class="alert">${esc(error)}</p>` : ''}
 <div class="exp-stats">${[...stats, count(passes + ' / ' + points.length, 'passed')].map((c) => '<span>' + c + '</span>').join('')}
 ${omitted.length ? link(omitted.length + ' excluded →', omitted, 'Outside experiment', 'text') : ''}</div>
 <div class="exp-plot"></div></div>`
  if (pair && inferred.some((v) => v.kind === 'pair')) {
    const fields = inferred.filter((v) => v.kind === 'pair')
    const buttons = fields
      .map(
        (v) =>
          `<button data-field="${choices.indexOf(v)}" class="${view === v ? 'primary' : ''}">${esc(v.title)} · ${v.changed}</button>`,
      )
      .join('')
    body
      .querySelector('.exp-card')
      .insertAdjacentHTML(
        'beforeend',
        `<div class="exp-fields"><small>Pairs that differ by field · ${data.rows.filter((r) => r.source === 'generated').length} generated</small><div>${buttons}</div></div>`,
      )
    for (const b of body.querySelectorAll('[data-field]'))
      b.onclick = () => {
        settings.experiment = { title: choices[+b.dataset.field].title }
        render()
      }
  }
  const plot = body.querySelector('.exp-plot')
  if (!points.length)
    plot.innerHTML =
      '<p>No in-scope measurements. Try a different source or run the driver.</p>'
  else if (!pair) wireCurve(plot, view, points, link, s)
  else
    plot.innerHTML = numeric
      ? slopes(view, points, link)
      : strings(view, points, link, s)
  body.onchange = (e) => {
    const name = e.target.dataset.choice
    if (!name) return
    const i = +e.target.value
    if (name === 'Experiment') settings.experiment = { title: choices[i].title }
    else if (name === 'Source')
      settings.experiment = { title: view.title, source: scope[i] }
    else if (name === 'Facet')
      settings.experiment = { title: view.title, source, facet: facets[i] }
    else s.example = i
    render()
  }
}
