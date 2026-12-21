/**
 * This oracle owns delivery of history evidence by the real capture worker.
 * It checks the captured row after Vitest finishes a test, including entry,
 * argument, site, branch and checkpoint facts.
 *
 * ```js
 * captureWorker(labeledCalls) // → facts in that test's selected phase
 * captureWorker(repeatedDraws) // → occurrence and distinct-history counts
 * captureWorker(coverageOff) // → no history evidence field
 * ```
 *
 * For every test's ordinary histories, its worker retains all recorded facts
 * with their phase and first witness. Calls in controls supply no ordinary
 * evidence. The History coverage reference states this promise. The worker's
 * mutation switch supplies site and branch callbacks, and its observe hook
 * supplies checkpoints; the oracle checks those real receiving paths.
 *
 * The model is a finite table of facts owed by the fixture's requested calls.
 * One warm Vitest context executes the small fixture across histories; no gap
 * command or complete project runs inside this driver. Direct hook calls
 * control ordinary-history premises. The framework dispatch oracle checks
 * that oracleProperty supplies them, and the consumer witness connects both.
 * Native child processes and concurrent matcher hashing are separate boundaries.
 */
import { createRequire } from 'node:module'
import { afterAll } from 'vitest'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import delivery from './runtime-sources.cjs'

const here = dirname(fileURLToPath(import.meta.url)),
  root = dirname(here)
const posix = (s) => s.replaceAll('\\', '/')
const runtime = [
  'capture-setup.mjs',
  'history-coverage.mjs',
  'inputs.mjs',
  'paths.mjs',
  'child-writes.mjs',
  'child-schemata.cjs',
  'child-schemata-loader.mjs',
  'mutation-switch.cjs',
  'runtime-sources.cjs',
  'native-runtime.cjs',
]
let lab
async function close() {
  const current = lab
  lab = undefined
  try {
    await current?.context.close()
  } finally {
    if (current) rmSync(current.dir, { recursive: true, force: true })
  }
}
afterAll(close)
async function fixture() {
  if (lab) return lab
  const dir = realpathSync(
    mkdtempSync(join(tmpdir(), 'oracle-coverage-worker-')),
  )
  let context
  try {
    mkdirSync(join(dir, 'harness'))
    symlinkSync(
      join(root, '..', '..', 'node_modules'),
      join(dir, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    )
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    writeFileSync(
      join(dir, 'vitest.config.mjs'),
      "export default {test:{include:['fixture.test.mjs'],setupFiles:['./harness/capture-setup.mjs'],maxWorkers:1,isolate:false,reporters:[{}],cache:false}}",
    )
    writeFileSync(
      join(dir, 'fixture.test.mjs'),
      "import {test} from 'vitest';test('record',()=>{})",
    )
    for (const name of runtime)
      delivery.copyRuntimeSource(join(here, name), join(dir, 'harness', name))
    const { createVitest } = await import(
      pathToFileURL(createRequire(import.meta.url).resolve('vitest/node')).href
    )
    context = await createVitest('test', {
      root: dir,
      config: join(dir, 'vitest.config.mjs'),
      watch: false,
      maxWorkers: 1,
      isolate: false,
      reporters: [{}],
      cache: false,
    })
    await (context.standalone ? context.standalone() : context.init())
    const specs = await context.globTestSpecifications()
    lab = { dir, context, specs }
    return lab
  } catch (error) {
    try {
      await context?.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    throw error
  }
}

const phases = ['driver', 'action', 'observation']
const arbitrary = fc.record({
  enabled: fc.boolean(),
  named: fc.boolean(),
  coverage: fc.boolean(),
  phase: fc.constantFrom(...phases),
  draws: fc.integer({ min: 1, max: 3 }),
  repeats: fc.integer({ min: 1, max: 3 }),
  site: fc.integer({ min: 10, max: 20 }),
})
function model({ coverage, enabled, named, phase, draws, repeats, site }) {
  if (!coverage) return { state: 'pass', coverage: null }
  const fact = (kind, details, hits) => ({
    kind,
    ...details,
    phase,
    hits,
    histories: draws,
    witness: 0,
    witnessSeed: 100,
  })
  return {
    state: 'pass',
    coverage: {
      property: named ? 'subject' : undefined,
      unit: 'record',
      source: 'generated',
      histories: draws,
      events: [
        fact('entry', { body: 'subject.ts:1' }, draws),
        fact(
          'argument',
          {
            body: 'subject.ts:1',
            index: 0,
            path: ['enabled'],
            value: String(enabled),
          },
          draws,
        ),
        ...[site, site + 1, site + 2].map((site) =>
          fact('site', { site }, draws * repeats),
        ),
        fact('branch', { site: site + 1, value: enabled }, draws * repeats),
        fact('checkpoint', { checkpoint: 'point' }, draws),
      ],
    },
  }
}
async function driver(p, observe) {
  try {
    const { dir, context, specs } = await fixture()
    const capture = join(dir, 'capture.jsonl'),
      file = join(dir, 'fixture.test.mjs')
    rmSync(capture, { force: true })
    for (const name of runtime) {
      const target = join(dir, 'harness', name)
      delivery.copyRuntimeSource(join(here, name), target)
      context.invalidateFile(posix(target))
    }
    context.getRootProject().provide('oracleGaps', {
      mutant: null,
      select: null,
      capture,
      seed: null,
      seedVariable: 'ORACLE_SEED',
      stopOnKill: false,
      historyFields: p.coverage
        ? {
            'subject.ts:1': [
              { index: 0, path: ['enabled'], values: ['true', 'false'] },
            ],
          }
        : undefined,
    })
    writeFileSync(
      file,
      `import {describe,test} from 'vitest';${p.named ? "describe('subject',()=>{" : ''}test('record',async({task,signal})=>{for(let index=0;index<${p.draws};index++){const run=()=>{globalThis.__oracleEntry?.('subject.ts',1,[{enabled:${p.enabled}}]);for(let n=0;n<${p.repeats};n++){globalThis.__oracleGaps.m(${p.site});globalThis.__oracleGaps.cond(${p.site + 1},${p.site + 2},${p.enabled})}globalThis.__oracleObserve('point',index)};const drive=()=>globalThis.__oraclePhase?.('driver',()=>globalThis.__oraclePhase(${JSON.stringify(p.phase)},run));if(globalThis.__oracleHistory)await globalThis.__oracleHistory({property:task.suite?.name,source:'generated',unit:task.name,index,seed:100+index},drive,signal);else run()}});${p.named ? '});' : ''}`,
    )
    context.invalidateFile(posix(file))
    await context.runTestSpecifications(specs, false)
    const rows = readFileSync(capture, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse)
    const row = rows.find((row) => row.state)?.coverage
    observe('worker', {
      state: rows.find((row) => row.state)?.state ?? null,
      coverage: row
        ? {
            property: row.property,
            unit: row.unit,
            source: row.source,
            histories: row.histories,
            events: row.events,
          }
        : null,
    })
  } catch (error) {
    await close()
    observe('worker', { error: error.name, message: error.message })
  }
}

oracleProperty({
  id: 'oracle-gaps.coverage-worker',
  owns: [
    'oracle-gaps/capture-setup.mjs#coverage',
    'oracle-gaps/capture-setup.mjs#hit',
    'oracle-gaps/capture-setup.mjs#outcome',
    'oracle-gaps/capture-setup.mjs#finishTest',
  ],
  law: {
    statement:
      "For every ordinary test history, the real worker retains its entry, argument, site, branch and checkpoint evidence in that test's phase with the first witness.",
    authority: 'docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'One real warm Vitest worker, one test, one Boolean own field and one to three manually scoped ordinary histories. Native children and concurrent matcher hashing are not judged.',
  },
  histories: {
    arbitrary,
    runs: 5,
    fixedSeeds: [20261221],
    bases: 1,
    states: ['off', 'root test', ...phases],
    constructed: [
      {
        name: 'root test',
        enters: ['root test'],
        build: (h) => ({ ...h, named: false, coverage: true }),
      },
      {
        name: 'off',
        enters: ['off'],
        build: (h) => ({ ...h, coverage: false }),
      },
      ...phases.map((phase) => ({
        name: phase,
        enters: [phase],
        build: (h) => ({ ...h, phase, coverage: true }),
      })),
    ],
  },
  reached: (p) => [
    p.coverage ? p.phase : 'off',
    ...(!p.named && p.coverage ? ['root test'] : []),
  ],
  model,
  driver,
  check: (_, trace, expected) =>
    differs('worker', 'worker evidence', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose site callbacks',
      history: { constructed: 'action' },
      law: 'worker evidence',
      corrupt: ([row]) => [
        {
          ...row,
          value: {
            ...row.value,
            coverage: {
              ...row.value.coverage,
              events: row.value.coverage.events.filter(
                (e) => e.kind !== 'site',
              ),
            },
          },
        },
      ],
    },
  ],
})
