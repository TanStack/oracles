// Exercise the public CLI from a disposable project, using the installed TLC.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const cwd = mkdtempSync(join(tmpdir(), 'statechart-smoke-'))
const cli = join(import.meta.dirname, 'statechart.ts')
const read = (out, file) => readFileSync(join(cwd, out, file), 'utf8')

function run(config, out, expected, view = 'view.mjs', extra = []) {
  const result = spawnSync(
    process.execPath,
    [
      cli,
      'Request.tla',
      '--config',
      config,
      '--view',
      view,
      '--out',
      out,
      ...extra,
    ],
    { cwd, encoding: 'utf8', timeout: 30000 },
  )
  if (result.error) throw result.error
  assert.equal(result.status, expected, result.stderr || result.stdout)
  return result.stderr
}

try {
  cpSync(join(import.meta.dirname, 'example'), cwd, { recursive: true })
  run('Request.cfg', 'broken', 1)
  const recording = join(cwd, 'sample.json')
  const overlay = ['--histories', recording]
  const path = {
    name: 'A',
    frames: [
      { action: 'Init' },
      { action: 'Send' },
      { action: 'Cancel' },
      { action: 'Reply', vars: { visible: 'FALSE' } },
    ],
  }
  writeFileSync(recording, JSON.stringify([path, { ...path, name: 'B' }]))
  run('safe.cfg', 'safe', 0, 'view.mjs', overlay)
  const graph = JSON.parse(read('safe', 'graph.json'))
  assert.equal(graph.histories.length, 2)
  const [first, second] = graph.histories
  assert.deepEqual(first.steps, second.steps)
  assert.deepEqual(
    first.steps.map((id) => graph.steps[id].action),
    ['Send', 'Cancel', 'Reply'],
  )
  assert.equal(Object.keys(graph.edges).length, 4)
  assert.ok(
    first.steps.every((id) => Object.values(graph.edges).flat().includes(id)),
  )
  assert.match(
    run('Request.cfg', 'mismatch', 2, 'view.mjs', overlay),
    /frame 3 has no in-bounds match/,
  )
  assert.equal(existsSync(join(cwd, 'mismatch')), false)
  for (const out of ['broken', 'safe']) {
    assert.match(read(out, 'chart.mmd'), /stateDiagram-v2/)
    assert.match(read(out, 'chart.svg'), /<svg\b/)
    assert.match(read(out, 'index.html'), /<html\b/i)
    const graph = JSON.parse(read(out, 'graph.json'))
    const ids = new Set(graph.states.map((s) => s.id))
    assert.equal(ids.size, 5)
    assert.deepEqual(new Set(graph.nodes.flatMap((n) => n.states)), ids)
    assert.ok(graph.steps.every((e) => ids.has(e.from) && ids.has(e.to)))
    if (out === 'broken') {
      const frames = graph.witnesses[0].frames
      assert.deepEqual(
        frames.map((f) => f.action),
        ['Init', 'Send', 'Cancel', 'Reply'],
      )
      for (const [i, frame] of frames.entries())
        if (i)
          assert.ok(
            graph.steps.some(
              (e) =>
                e.from === frames[i - 1].state &&
                e.to === frame.state &&
                e.action === frame.action,
            ),
          )
    } else assert.equal(graph.witnesses.length, 0)
    const html = read(out, 'index.html')
    assert.doesNotMatch(html, /<!-- data -->|\/\* viewer \*\//)
    assert.match(html, /class="pele"/)

    assert.match(read(out, 'tlc.out'), /TLC2/)
  }

  const broken = read('broken', 'report.md')
  assert.match(broken, /CancelHidesResult breaks/)
  assert.match(
    broken,
    /1\. Submit search.*\n2\. Press cancel.*\n3\. Late reply arrives: Stale result shown/,
  )
  assert.match(read('broken', 'chart.mmd'), /Stale result shown/)
  assert.match(read('safe', 'report.md'), /Rules that hold\s+CancelHidesResult/)
  assert.match(read('safe', 'chart.mmd'), /Late reply ignored/)

  assert.match(run('safe.cfg', 'broken', 2), /not empty/)
  assert.equal(read('broken', 'report.md'), broken)
  writeFileSync(join(cwd, 'invalid.mjs'), 'export const state = 42')
  assert.match(
    run('safe.cfg', 'invalid', 2, 'invalid.mjs'),
    /state must be a function/,
  )
  assert.equal(existsSync(join(cwd, 'invalid')), false)
  console.log('Statechart smoke passed')
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
