import { esc } from './charts.mjs'

export function sourceCounts(t) {
  return (
    t.generated +
    ' generated · ' +
    (t.first.size - t.generated) +
    ' constructed'
  )
}

// The reference set stays fixed while the user samples a prefix of the draws.
export function comparisonHeader(root, compare, limit) {
  if (!compare) return
  root.innerHTML = `<div class="map-summary">
    <div class="sample-size">First <input aria-label="Generated sample size" type="number" min="1" max="${compare.total}" value="${compare.count}"> of ${compare.total} draws<input type="range" aria-label="Generated prefix" min="1" max="${compare.total}" value="${compare.count}"></div>
    <div class="coverage-count"></div></div>`
  const size = root.querySelector('[type=number]')
  const prefix = root.querySelector('[type=range]')
  prefix.oninput = () => {
    size.value = prefix.value
  }
  prefix.onchange = () => limit(+prefix.value)
  size.onchange = () => {
    if (size.checkValidity() && size.value) limit(+size.value)
    else size.value = compare.count
  }
}

export function showCoverage(root, points, noun, choose) {
  const gaps = points.filter((t) => !t.generated)
  root.innerHTML = `<strong>${points.length - gaps.length} / ${points.length}</strong> ${noun} generated ${gaps.length ? `<button class="next-gap" title="Jump to a constructed example missed by these draws">${gaps.length} constructed only →</button>` : ''}`
  if (gaps.length)
    root.querySelector('.next-gap').onclick = () => {
      const i = gaps.findIndex((t) => t.element?.classList.contains('taken'))
      choose(gaps[(i + 1) % gaps.length])
    }
}

export function matrix(view, rows) {
  const cells = view.rows.map((label) =>
    view.columns.map((column) => ({
      label: label + ' · ' + column,
      first: new Map(),
      generated: 0,
    })),
  )
  const byRow = new Map()
  for (const row of rows) {
    const at = view.cell(row)
    if (at === undefined) continue
    const t = cells[at[0]]?.[at[1]]
    if (!t) throw Error('Invalid cell for ' + row.name)
    t.first.set(row, 0)
    if (row.source === 'generated') t.generated++
    byRow.set(row, t)
  }
  return { cells, byRow }
}

export function caseChart(
  container,
  rows,
  view,
  { compare, pick, limit, compact },
) {
  let grid
  try {
    grid = matrix(view, rows)
  } catch (error) {
    container.innerHTML = '<p class="note">' + esc(error.message) + '</p>'
    return null
  }
  const { cells, byRow } = grid
  const count = (t) => (compare ? t.generated : t.first.size)
  const all = cells.flat()
  const points = all.filter((t) => t.first.size)
  const max = Math.max(1, ...points.map(count))
  const choose = (t) =>
    pick({ label: t.label, first: t.first, rows: [...t.first.keys()] })
  const active = [...byRow.keys()].filter(
    (r) => r.source === 'generated',
  ).length
  const included = compare
    ? active +
      '/' +
      compare.count +
      ' generated · ' +
      (byRow.size - active) +
      '/' +
      (rows.length - compare.count) +
      ' constructed in scope'
    : byRow.size + ' / ' + rows.length + ' inputs in scope'
  const button = (t) => {
    const gap = t.first.size && !count(t)
    const hint =
      t.label + ' · ' + (compare ? sourceCounts(t) : t.first.size + ' cases')
    return `<td><button class="${gap ? 'missed' : ''}" aria-label="${esc(hint)}" title="${esc(hint)}" ${!t.first.size ? 'disabled' : ''} style="--ink:${Math.round(65 * Math.sqrt(count(t) / max))}%">
      <strong>${t.first.size ? count(t) : '–'}</strong>
      ${compare && t.first.size ? `<small>${t.first.size - t.generated} constructed</small>` : ''}
    </button></td>`
  }
  container.innerHTML = `<div class="case-title"><span class="ts-tag">TS</span> ${esc(view.title)}</div>
  <div class="blueprint">
    <div class="summary-slot"></div>
    <div class="case-scroll"><table class="case-matrix"><thead><tr><th>${compare ? 'Generated draws' : 'Cases'}</th>${view.columns.map((label) => '<th scope="col">' + esc(label) + '</th>').join('')}</tr></thead>
    <tbody>${cells.map((row, i) => `<tr><th scope="row">${esc(view.rows[i])}</th>${row.map(button).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="map-key"><span>${included}${points.length !== all.length ? ' · – means no examples' : ''}</span>${compare && points.some((t) => !t.generated) ? '<span class="key-gap">Constructed only</span>' : ''}</div>
  </div>
  <div class="trail-label"></div><p>${esc(view.note)}</p>`
  if (!compact)
    comparisonHeader(container.querySelector('.summary-slot'), compare, limit)
  container.querySelectorAll('td button').forEach((b, i) => {
    const t = all[i]
    t.element = b
    b.onclick = () => choose(t)
  })
  if (compare && !compact)
    showCoverage(
      container.querySelector('.coverage-count'),
      points,
      'cells',
      choose,
    )
  return {
    show(row) {
      for (const t of points)
        t.element.classList.toggle('taken', t === byRow.get(row))
      const t = byRow.get(row)
      container.querySelector('.trail-label').innerHTML =
        `<span><b>${esc(row.name)}</b> · ${esc(t?.label ?? 'Outside this grid')}</span>${t && compare ? '<span>' + sourceCounts(t) + '</span>' : ''}`
    },
  }
}
