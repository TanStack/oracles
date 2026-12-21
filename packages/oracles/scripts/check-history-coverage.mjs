// Smoke test the installed API, scanner, test worker and report together.
// Run after building @tanstack/oracles. All tests go through the gap CLI.
// Pass --full to compare regular checks, including their mutant verdicts.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const full = process.argv.includes('--full')
const pkg = mkdtempSync(join(tmpdir(), 'history-coverage-'))
const cli = (...args) =>
  execFileSync(
    process.execPath,
    [join(root, 'oracle-gaps/index.mjs'), ...args],
    {
      cwd: pkg,
      encoding: 'utf8',
      timeout: 90000,
      env: { ...process.env, ORACLE_RUNS_MULTIPLIER: '1' },
    },
  )
const write = (name, text) => writeFileSync(join(pkg, name), text)
const read = (dir, name) =>
  JSON.parse(readFileSync(join(pkg, dir, name), 'utf8'))

const subject = `
type Options = { enabled?: boolean, onRead?: () => void }
export class A {
  get(o: Options) { if (o.enabled) return 1; return 0 }
}
export { A as Alias }
export class B {
  get(o: Options) { return o.enabled ? 2 : 0 }
}
export function unusedCallback() { throw new Error('unexpected delivery') }
export function initial() { return 7 }
export const epoch = initial()
`

const consumer = `
import fc from 'fast-check'
import { oraclePhase, oracleProperty, differs, pass } from '@tanstack/oracles'
import { A, B, unusedCallback, epoch } from './index.ts'

const read = {
  law: {
    statement: 'For every flag, A and B return their value when enabled and zero otherwise, at epoch 7.',
    authority: 'The public read contract of the coverage fixture.',
    limits: 'Boolean flags and the two fresh receivers.',
  },
  model: enabled => enabled ? [1, 2, 7] : [0, 0, 7],
  check: (_, trace, expected) => differs('read', 'flags', trace[0].value, expected) ?? pass,
}
const control = history => [{
  history, name: 'wrong values', law: 'flags',
  corrupt: () => [{ checkpoint: 'read', value: [3, 4, 7] }],
}]
oracleProperty({
  ...read, id: 'annotated', owns: ['index.ts'],
  histories: {
    arbitrary: fc.boolean(), runs: 3, fixedSeeds: [17], bases: 1,
    states: ['enabled'], constructed: [{ name: 'on', enters: ['enabled'], build: () => true }],
    fixed: [{ name: 'off', history: false }],
  },
  async driver(enabled, observe) {
    const a = await oraclePhase('action', async () => {
      await Promise.resolve()
      return new A().get({ enabled, onRead: unusedCallback })
    })
    const b = oraclePhase('observation', () => new B().get({ enabled }))
    observe('read', [a, b, epoch])
    if (a === 1) observe('reach', 'enabled')
  },
  calibrations: control({ constructed: 'on' }),
})
oracleProperty({
  ...read, id: 'plain', owns: ['index.ts'],
  histories: [false, true],
  driver(enabled, observe) {
    observe('read', [new A().get({ enabled }), new B().get({ enabled }), epoch])
  },
  calibrations: control({ enumerated: 0 }),
})
`

try {
  const modules = join(pkg, 'node_modules')
  mkdirSync(join(modules, '@tanstack'), { recursive: true })
  symlinkSync(root, join(modules, '@tanstack/oracles'), 'junction')
  for (const dep of ['fast-check', 'vitest'])
    symlinkSync(join(root, 'node_modules', dep), join(modules, dep), 'junction')

  write(
    'package.json',
    JSON.stringify({
      name: 'coverage-fixture',
      type: 'module',
      exports: './index.ts',
    }),
  )
  write(
    'index.ts',
    subject +
      `
      import { writeFileSync } from 'node:fs'
      writeFileSync(new URL('./executed', import.meta.url), 'loaded')
      throw new Error('map must not import this file')
    `,
  )
  // No test, ownership or runnable entry point is required to inventory a package.
  const map = JSON.parse(cli('map', '--package', pkg, '--json'))
  assert.ok(!existsSync(join(pkg, 'executed')))
  const operations = map.entries.flatMap((entry) => entry.operations)
  for (const name of ['A.get', 'B.get', 'Alias.get']) {
    const param = operations.find((op) => op.name === name).parameters[0]
    assert.ok(param.cases.some((c) => c.path.join('.') === 'enabled'))
  }

  write('index.ts', subject)
  write('read-oracle.property.test.mjs', consumer)
  const run = (out, ...args) => {
    cli(
      '--package',
      pkg,
      '--seed',
      '23',
      ...(full ? [] : ['--no-mutants']),
      '--contexts',
      '1',
      '--out',
      join(pkg, out),
      ...args,
    )
    const report = read(out, 'results.json')
    assert.equal(report.provisional, false, JSON.stringify(report.baseline))
    assert.ok(report.baseline[0].passed > 0)
    const mutants = report.results.map(({ key, outcome }) => [key, outcome])
    if (full)
      assert.ok(
        mutants.length && mutants.every(([, outcome]) => outcome === 'killed'),
      )
    return { baseline: report.baseline, mutants }
  }
  const off = run('off')
  assert.ok(!existsSync(join(pkg, 'off', 'coverage.json')))
  assert.deepEqual(run('on', '--explain-coverage'), off)
  const result = read('on', 'coverage.json')
  assert.equal(result.provisional, !full)
  const body = (name) => {
    const op = result.entries
      .flatMap((entry) => entry.operations)
      .find((row) => row.name === name)
    return result.bodies.find((row) => row.id === op.body)
  }
  assert.equal(body('A.get').id, body('Alias.get').id)
  assert.deepEqual(body('A.get').phases, { action: 9, driver: 2 })
  assert.deepEqual(body('B.get').phases, { observation: 9, driver: 2 })
  const unseen = (name) =>
    body(name)
      .fields.find((f) => f.path[0] === 'enabled')
      .unseenInActions.sort()
  assert.deepEqual(unseen('A.get'), ['absent', 'undefined'])
  assert.deepEqual(unseen('B.get'), ['absent', 'false', 'true', 'undefined'])
  assert.deepEqual(body('unusedCallback').phases, {})
  assert.equal(body('initial').loaded, true)
  assert.deepEqual(body('initial').phases, {})
  const count = (source) =>
    result.tests
      .filter((row) => row.source === source)
      .reduce((n, row) => n + row.histories, 0)
  assert.deepEqual(
    ['generated', 'constructed', 'fixed', 'enumerated'].map(count),
    [6, 2, 1, 2],
  )
  const actions = (source) =>
    result.tests
      .filter((row) => row.source === source)
      .flatMap((row) => row.events)
      .filter((e) => e.phase === 'action')
  for (const [source, expected] of [
    ['constructed', [true, true]],
    ['fixed', [false]],
  ]) {
    const events = actions(source)
    assert.deepEqual(
      events.filter((e) => e.kind === 'branch').map((e) => e.value),
      expected,
    )
    assert.deepEqual(
      events
        .filter((e) => e.kind === 'argument' && e.path.join('.') === 'enabled')
        .map((e) => e.value),
      expected.map(String),
    )
  }
  assert.deepEqual(
    result.tests
      .filter((row) => row.source === 'generated')
      .map((row) => row.seed)
      .sort(),
    [17, 23],
  )
  console.log(
    'Coverage matches the 11 ordinary histories, including receiver, phase and input.',
  )
} finally {
  rmSync(pkg, { recursive: true, force: true })
}
