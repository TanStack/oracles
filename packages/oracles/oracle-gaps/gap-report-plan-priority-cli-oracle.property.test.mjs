/**
 * The real CLI passes both baseline captures and the selected mutant to
 * the affected-first planner. This oracle owns that wiring through
 * oracle-gaps/check.mjs#openSession, checked on one complete fixture run.
 *
 * ```sh
 * oracle-gaps --package fixture --only source.mjs:M2 // → the affected test runs in a one-test first batch and kills
 * ```
 *
 * Seven named histories execute the condition with false. Two later
 * histories execute it with true, but the earlier one's observation
 * varies between baseline passes. Only the deterministic later history
 * gets preference. It must get a separate first batch, even though every
 * test is fast enough for the old planner to combine them.
 *
 * For every run of this fixture, the clean baseline passes, the selected
 * forced-condition mutant is killed, and its first copy selects exactly
 * the one directly affected test. Decision by Kyle Mathews (GitHub
 * KyleAMathews), 2026-12-22: affected subset first, fallback afterward,
 * within the existing named/generated ordering and ten-second limit.
 *
 * The pure planner oracle owns the input space and chunk decisions.
 * This integration runs one real CLI fixture and shares its immutable
 * result across its checks, so framework calibration and determinism do
 * not repeatedly pay process startup. A fresh test-module evaluation
 * starts a fresh fixture run, including under a mutant of this wiring.
 *
 * The driver records the CLI exit, baseline, outcome and first selected
 * batch from the profiling interface. A calibration changes only the
 * observed selection count. The child has a bounded lifetime and the
 * fixture is removed at the file's end.
 *
 * Limits: one file and one forced-false mutant. The pure planner oracle
 * covers both forcing directions, the second pass, missing evidence,
 * fallbacks, kinds and ordering. Full Solid integration
 * is separate evidence, not a replacement for those fast laws.
 */
import { afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import { instrument } from './schemata.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = dirname(here)
const LAW = 'priority reaches the CLI'
let fixture
let pending

function runFixture() {
  fixture = mkdtempSync(join(here, '.scratch-priority-cli-'))
  symlinkSync(
    join(root, 'node_modules'),
    join(fixture, 'node_modules'),
    'junction',
  )
  writeFileSync(
    join(fixture, 'package.json'),
    JSON.stringify({ type: 'module' }),
  )
  writeFileSync(
    join(fixture, 'vitest.config.mjs'),
    "export default { test: { include: ['owner.test.mjs'] } }",
  )
  const source = 'export function read(flag) { if (flag) return 1; return 0 }'
  const sourceFile = join(fixture, 'source.mjs')
  writeFileSync(sourceFile, source)
  const selected = instrument(
    ts,
    sourceFile,
    source,
    'source.mjs',
  ).mutants.find((m) => m.operator === 'if-false')
  if (!selected) throw new Error('fixture has no forced-false mutant')
  const entry = JSON.stringify(join(root, 'src/index.ts'))
  writeFileSync(
    join(fixture, 'owner.test.mjs'),
    [
      'import { oracleProperty, differs, pass } from ' + entry,
      "import { read } from './source.mjs'",
      "import { existsSync, readFileSync, writeFileSync } from 'node:fs'",
      // Stable within an evaluation (including its determinism check),
      // different across fresh baseline evaluations.
      'const counter = ' + JSON.stringify(join(fixture, 'evaluations')),
      "const token = existsSync(counter) ? Number(readFileSync(counter,'utf8')) + 1 : 1",
      'writeFileSync(counter,String(token))',
      'oracleProperty({',
      "id: 'priority fixture', owns: ['source.mjs#read'],",
      "law: {statement:'The condition determines the result.',authority:'fixture contract',limits:'Boolean inputs.'},",
      // Nine histories make the framework's determinism sample every
      // second history; the affected odd history is a named test only.
      'histories: {enumerated:[0,1,2,3,4,5,6,7,8],states:[]},',
      "label: h => h === 7 ? 'affected' : h === 5 ? 'flaky affected' : 'unaffected ' + h,",
      'model: h => h === 5 || h === 7 ? 1 : 0,',
      "driver: (h,observe) => { observe('value',read(h === 5 || h === 7)); if (h === 5) observe('token',token) },",
      "check: (_h,trace,expected) => differs('value','condition result',trace[0]?.value,expected) ?? pass,",
      '})',
    ].join('\n'),
  )
  const out = join(fixture, 'report')
  const child = spawnSync(
    process.execPath,
    [
      join(here, 'index.mjs'),
      '--package',
      fixture,
      '--source',
      'source.mjs',
      '--only',
      selected.id,
      '--contexts',
      '1',
      '--no-store',
      '--out',
      out,
    ],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, ORACLE_GAPS_PROFILE: '1' },
    },
  )
  if (child.status !== 0)
    throw new Error(
      'CLI ' + child.status + ': ' + (child.stderr + child.stdout).slice(-3000),
    )
  const report = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'))
  const spans = readFileSync(join(out, 'profile.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  const copy = spans.find(
    (s) =>
      s.kind === 'copy' &&
      s.mutant === selected.number &&
      Object.hasOwn(s, 'select'),
  )
  return {
    exit: child.status,
    baseline:
      report.baseline.length === 1 &&
      report.baseline.every((f) => f.failed === 0),
    outcome: report.results[0]?.outcome ?? null,
    firstSelection: copy?.select ?? null,
    flakyDetected: report.nondeterministic.some((key) =>
      key.endsWith(' > flaky affected'),
    ),
  }
}
afterAll(() => {
  if (fixture) rmSync(fixture, { recursive: true, force: true })
})

oracleProperty({
  id: 'oracle-gaps.plan.affected-first.cli',
  owns: ['oracle-gaps/check.mjs#openSession'],
  law: {
    statement:
      'For the complete CLI fixture, the clean baseline passes and the forced-false mutant is killed by a first batch selecting exactly its one directly affected named history.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: affected subset first, fallback afterward, within the existing named/generated ordering and ten-second limit.',
    limits:
      'One fixture verifies baseline-to-planner wiring. The pure planner oracle owns the full selection domain. One immutable run is shared within each file evaluation, with a 30-second child backstop.',
  },
  histories: { enumerated: [0], states: [] },
  model: () => ({
    exit: 0,
    baseline: true,
    outcome: 'killed',
    firstSelection: 1,
    flakyDetected: true,
  }),
  driver: async (_h, observe) => {
    try {
      pending ??= Promise.resolve().then(runFixture)
      observe('run', await pending)
    } catch (error) {
      observe('error', String(error))
    }
  },
  check: (_h, trace, expected) =>
    differs(
      'error',
      LAW,
      trace.find((r) => r.checkpoint === 'error')?.value ?? null,
      null,
    ) ??
    differs(
      'run',
      LAW,
      trace.find((r) => r.checkpoint === 'run')?.value,
      expected,
      JSON.stringify({
        actual: trace.find((r) => r.checkpoint === 'run')?.value,
        expected,
      }),
    ) ??
    pass,
  calibrations: [
    {
      name: 'the CLI omitted baseline preference',
      history: { enumerated: 0 },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'run'
            ? { ...r, value: { ...r.value, firstSelection: 3 } }
            : r,
        ),
    },
  ],
})
