// Run after building @tanstack/oracles. Exercise the local server in a
// disposable project using an actual consumer from this checkout.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  symlinkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { difference, frames } from './charts.mjs'
import { charts } from './browse.mjs'
import { review } from './review.mjs'
import { sourceDiff } from './source-diff.mjs'
import { inferExperiments } from './infer.mjs'
import { measure } from './experiments.mjs'
import { matrix } from './coverage.mjs'
import {
  project as projectStates,
  projections,
  traffic,
} from './trace-chart.mjs'

// A generator can lose a path while every sample still passes.
const recording = (xs, source = 'generated') => ({
  source,
  name: 'case',
  history: xs,
  verdict: { kind: 'pass' },
  reached: xs.map(String),
  trace: xs.map((size, i) => ({ checkpoint: String(i), value: { size } })),
})
const prior = {
  id: 'timeline',
  rows: [recording([0, 1, 2]), recording([0, 1, 2], 'constructed')],
}
const current = {
  id: 'timeline',
  rows: [recording([0, 1, 1]), recording([0, 1, 2], 'constructed')],
}
const delta = review(prior, current)
assert.equal(delta.matched, 1)
assert.equal(delta.changed.length, 0)
assert.deepEqual(delta.lost, ['2'])
const maps = charts(current, prior, [])
assert.equal(maps.lost.length, 1)
assert.equal(maps.gained.length, 1)
assert.equal(maps.after.arrows.find((e) => e.lost).first.size, 1)
assert.equal(
  charts({ id: 'pair', rows: [recording([0, 1])] }, undefined, []),
  undefined,
)
const bad = structuredClone(current)
bad.rows[0].verdict = { kind: 'violation', checkpoint: '2' }
assert.equal(
  charts(bad, current, [])
    .after.arrows.find((e) => e.failed)
    .failed.get(bad.rows[0]),
  2,
)
assert.equal(review(current, bad).changed.length, 1)
const clippedRow = { ...current.rows[0], history: ['… (clipped)'] }
assert.equal(
  review(current, { ...current, rows: [clippedRow] }).skippedAfter.length,
  1,
)
assert.equal(
  review(current, { ...current, rows: [current.rows[0], current.rows[0]] })
    .matched,
  0,
)
assert.deepEqual(
  sourceDiff('a\nb\nc', 'a\nx\nc').map((l) => l.kind),
  ['same', 'remove', 'add', 'same'],
)

// Pair by checkpoint within a single recording. Extra sources must not
// influence suggestions. A clipped string cannot establish equality.
const draws = Array.from({ length: 18 }, (_, i) => ({
  source: 'generated',
  history: { n: i % 6, seed: i },
  trace: [
    { checkpoint: 'batch', value: [{ calls: 0, sign: -1 }] },
    { checkpoint: 'reach', value: 'first' },
    { checkpoint: 'batch', value: [{ calls: i % 6, sign: -1 }] },
  ],
}))
const [calls, sign] = inferExperiments([...draws, { source: 'sweep' }])
assert.equal(calls.title, 'batch[0].calls')
assert.equal(calls.changed, 15)
assert.equal(sign.changed, 0)
assert.equal(measure(calls, draws).points[5].y, 5)
assert.deepEqual(inferExperiments(draws.slice(0, 11)), [])
for (const trace of [
  draws[0].trace.slice(0, 1),
  [draws[0].trace[0], { checkpoint: 'other', value: [{ calls: 1 }] }],
  [draws[0].trace[0], { checkpoint: 'batch', value: [] }],
])
  assert.deepEqual(
    inferExperiments([...draws, { source: 'generated', trace }]),
    [],
  )
const singles = draws.map((r) => ({
  ...r,
  trace: [
    {
      checkpoint: 'response',
      value: { echo: r.history.n, cost: 10 - 2 * r.history.n },
    },
  ],
}))
const [cost, ...others] = inferExperiments(singles)
assert.equal(others.length, 0)
assert.ok(Math.abs(cost.rho + 1) < 1e-10)
assert.equal(
  measure(cost, [...singles, { history: { n: 4 } }]).omitted.length,
  1,
)
const clipped = draws.map(() => ({
  ...draws[0],
  trace: ['a', 'b… (clipped)'].map((value) => ({ checkpoint: 'text', value })),
}))
assert.deepEqual(inferExperiments(clipped), [])

// One path crosses twice. A missing observation must not create a third crossing.
const paths = [
  [0, 1, 0, 1],
  [0, undefined, 1],
  [0, 1],
].map((steps) => ({
  trace: steps.map((size) => ({ checkpoint: 'cut', value: { size } })),
}))
const [size] = projections(paths)
const counts = traffic(size, [0, 1])
assert.equal(counts.included.size, 2)
assert.equal(counts.edges[0][1].visits, 3)
assert.equal(counts.edges[0][1].first.size, 2)
assert.equal(counts.edges[0][1].first.get(paths[0]), 1)
assert.equal(counts.edges[1][0].first.get(paths[0]), 2)

// A field can borrow a unit only from an unambiguous, matching list.
// Keep both aligned commands for the same effect, including in model-free views.
const series = (steps, acts, read) => ({
  plan: acts.map((type) => ({ type })),
  trace: steps.map((n) => ({ checkpoint: 'cut', value: read(n) })),
})
const tree = series(
  [0, 1, 0, 1, 0],
  ['put', 'clear', 'put', 'delete'],
  (n) => ({ size: n, entries: Array(n) }),
)
const [occupancy] = projections([tree])
const overlay = traffic(occupancy, [0, 1])
assert.deepEqual(
  overlay.nodes.map((n) => n.label),
  ['No entries', '1 entry'],
)
assert.equal(overlay.edges[1][0].commands, 'clear / delete')
assert.equal(overlay.edges[1][0].effect, 'Entry removed')
assert.equal(overlay.edges[1][0].visits, 2)
assert.equal(overlay.edges[1][0].first.size, 1)
const ambiguous = series([0, 1], ['put'], (n) => ({
  size: n,
  entries: Array(n),
  keys: Array(n),
}))
assert.equal(projections([ambiguous])[0].unit, undefined)
const mismatched = series([0, 1], ['put'], (n) => ({ size: n, entries: [] }))
assert.equal(projections([mismatched])[0].unit, undefined)

// Extra cuts can be observations during one command. Use only the observed effect.
const cleanup = series([0, 0, 1, 0], ['schedule', 'advance'], (timers) => ({
  timers,
}))
const timers = traffic(projections([cleanup])[0], [0, 1])
assert.equal(timers.edges[0][1].effect, 'Timer added')
assert.equal(timers.edges[0][1].commands, '')
assert.equal(timers.edges[0][0].effect, 'Unchanged')
const split = traffic(occupancy, [0, 1], 'split', 1)
assert.equal(split.edges[0][0].effect, 'Within range')

// Compare the union of observed transitions. Repeated constructions and
// fixed witnesses must not contribute to the generated weight.
const sample = (source, steps) => ({
  source,
  trace: steps.map((phase) => ({ checkpoint: 'cut', value: { phase } })),
})
const drew = sample('generated', ['A', 'B', 'A', 'B', null, 'C'])
const built = sample('constructed', ['A', 'B', 'C', 'C'])
const fixed = sample('fixed', ['C', 'A'])
const view = {
  title: 'Phase',
  states: ['A', 'B', 'C'],
  state: ({ value }) => value.phase ?? undefined,
  step: (from, to) => (from.value.phase === to.value.phase ? 'Wait' : 'Move'),
}
const field = projectStates([drew, built], view)
const union = traffic(field, [...field.values], 'auto', undefined, true)
assert.equal(union.arrows.length, 4)
assert.equal(union.edges[0][1].generated, 1)
assert.equal(union.edges[0][1].traversals, 2)
assert.equal(union.edges[0][1].first.size, 2)
assert.equal(union.edges[1][2].generated, 0)
assert.equal(union.edges[1][2].first.get(built), 2)
assert.equal(union.nodes[2].generated, 0)
assert.equal(union.edges[2][2].effect, 'Wait')
assert.equal(union.paths.find((t) => t.label === 'A → B → C').generated, 0)
assert.equal(
  union.paths.find((t) => t.label === 'A → B → C').first.get(built),
  2,
)
assert.throws(
  () => projectStates([drew], { ...view, states: ['A'] }),
  /Undeclared/,
)
assert.throws(
  () => projectStates([drew], { ...view, states: ['A', 'A'] }),
  /distinct/,
)
const noDraw = projectStates([fixed, built], view)
const gaps = traffic(noDraw, [...noDraw.values], 'auto', undefined, true)
assert.equal(gaps.arrows.length, 3)
assert.ok(gaps.arrows.every((e) => !e.generated))
assert.equal(gaps.paths.length, 2)
const grid = matrix(
  {
    rows: ['prefix'],
    columns: ['short', 'long'],
    cell: (r) => (r === fixed ? undefined : [0, r === drew ? 0 : 1]),
  },
  [drew, built, fixed],
)
assert.equal(grid.byRow.size, 2)
assert.equal(grid.cells[0][0].generated, 1)
assert.equal(grid.cells[0][1].generated, 0)
assert.equal(grid.cells[0][1].first.get(built), 0)

const root = mkdtempSync(join(tmpdir(), 'oracle-preview-test-'))
const project = fileURLToPath(
  new URL('../../packages/eslint-plugin-oracles', import.meta.url),
)
const test = 'tests/owns-oracle.property.test.js'
let child
try {
  for (const f of [
    'package.json',
    test,
    'tests/lint-observation.js',
    'src/rules/owns.js',
  ]) {
    mkdirSync(dirname(join(root, f)), { recursive: true })
    copyFileSync(join(project, f), join(root, f))
  }
  symlinkSync(
    join(project, 'node_modules'),
    join(root, 'node_modules'),
    'junction',
  )
  const views = join(root, test + '.views')
  mkdirSync(views)
  writeFileSync(join(views, 'extra.html'), '<b>fixture</b>')
  const projection = join(root, 'test-view.ts')
  const code = (name) =>
    `export default {title:'${name}',property:'lint.owns',state:({value}: {value: string})=>value}`
  writeFileSync(projection, code('First'))
  const sweep = join(root, 'sweep.mjs')
  writeFileSync(
    sweep,
    "export default function* (id){if(id==='lint.owns')yield {name:'manual',history:0,source:'generated'}}",
  )
  child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('./index.mjs', import.meta.url)),
      '--sweep',
      sweep,
      '--projection',
      projection,
      '--port',
      '0',
      '--samples',
      '3',
      '--inputs',
      '--match',
      'owns-oracle',
      '--property',
      'lint.owns',
      root,
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const url = String(
    (
      await once(child.stdout, 'data', { signal: AbortSignal.timeout(15000) })
    )[0],
  )
    .trim()
    .split(' ')
    .at(-1)
  async function ready(after) {
    for (let i = 0; i < 180; i++) {
      const { files } = await fetch(url + '/catalog').then((r) => r.json())
      const [f] = files
      if (f?.error) throw Error(f.error)
      if (f?.status === 'ready' && f.properties[0].key !== after) return f
      await delay(250)
    }
    throw Error('Timed out waiting for a sample')
  }
  const f = await ready()
  const catalog = () => fetch(url + '/catalog').then((r) => r.json())
  const initialView = (await catalog()).projections[0]
  const firstModule = await fetch(url + initialView).then((r) => r.text())
  assert.match(firstModule, /First/)
  assert.doesNotMatch(firstModule, /value: string/)
  assert.equal((await fetch(url + '/projections/999.mjs')).status, 404)
  writeFileSync(projection, code('Second'))
  await delay(2300)
  const edited = await catalog()
  assert.notEqual(edited.projections[0], initialView)
  assert.match(
    await fetch(url + edited.projections[0]).then((r) => r.text()),
    /Second/,
  )
  assert.equal(edited.files[0].properties[0].key, f.properties[0].key)
  assert.equal(edited.files[0].status, 'ready')
  const load = async (key) =>
    fetch(url + '/data?file=' + f.key + '&id=' + key).then((r) => r.json())
  const [initial] = f.properties
  assert.equal(initial.draws, 3)
  assert.equal(initial.sweeps, 1)
  assert.equal((await load(initial.key)).rows.at(-1).source, 'sweep')
  assert.ok(
    (await load(initial.key)).rows.every(
      (r) => r.verdict.kind === 'input' && !r.trace,
    ),
  )
  writeFileSync(sweep, 'export default function* (){}')
  const [editedSweep] = (await ready(initial.key)).properties
  assert.equal(editedSweep.sweeps, 0)
  assert.equal(editedSweep.draws, 3)
  const view = await fetch(url + '/view?file=' + f.key + '&name=extra.html')
  assert.match(
    view.headers.get('content-security-policy'),
    /sandbox allow-scripts/,
  )
  assert.equal(await view.text(), '<b>fixture</b>')
  const request = url + '/run?file=' + f.key + '&seed=42&samples=3&mode=run'
  assert.equal((await fetch(request, { method: 'POST' })).status, 403)
  const headers = { 'X-Oracle-Preview': '1' }
  assert.equal((await fetch(request, { method: 'POST', headers })).status, 200)
  const [run] = (await ready(editedSweep.key)).properties
  const before = await load(run.key)
  assert.equal(before.id, 'lint.owns')
  assert.equal(run.issues, 0)
  assert.ok(
    before.rows.some((r) => r.source === 'constructed' && r.reached.length),
  )
  assert.ok(frames(before.rows[0]).length)
  writeFileSync(join(root, 'helper.js'), '// simulate an edit in this worktree')
  const [next] = (await ready(run.key)).properties
  assert.equal(next.previous, run.key)
  const after = await load(next.key)
  assert.deepEqual(before.rows, after.rows)
  assert.equal(next.updated, false)
  const withSource = (key) =>
    fetch(url + '/data?file=' + f.key + '&id=' + key + '&source=1').then((r) =>
      r.json(),
    )
  const snapshot = (await withSource(next.key)).sourceText
  assert.ok(snapshot && !before.sourceText)
  writeFileSync(join(root, test), snapshot + '\n// review edit\n')
  const [revision] = (await ready(next.key)).properties
  assert.equal(revision.sourceChanged, true)
  assert.equal((await withSource(next.key)).sourceText, snapshot)
  assert.match((await withSource(revision.key)).sourceText, /review edit/)
  assert.ok(!JSON.stringify(await catalog()).includes('review edit'))
  after.rows[0].trace[0].checkpoint = 'edited'
  assert.equal(
    difference(before.rows[0], after.rows[0]).path,
    'trace[0].checkpoint',
  )
  console.log(
    'OK · paired fields, curve ranking, sweep reload, discovery, inputs, sampling, live edit, comparison, HTML view and request guard',
  )
} finally {
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  rmSync(root, { recursive: true, force: true })
}
