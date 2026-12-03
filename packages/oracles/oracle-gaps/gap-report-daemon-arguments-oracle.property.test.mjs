/**
 * This oracle owns argument meaning across CLI processes. A valid command keeps
 * its sources and report destination when a supervisor or daemon reparses it,
 * including Node's end-of-options marker.
 *
 * oracle-gaps --daemon --package pkg --source source.mjs -- // → completed check
 *
 * Authority: the existing incremental-equals-cold law and the standard Node
 * parsing decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01. A client
 * may add its resolved report destination without turning it into a positional
 * argument after `--`.
 *
 * Histories cross cold and daemon commands with the terminator. The driver creates
 * one package with a correct oracle, invokes the real CLI and daemon, records
 * their report and completion, then stops a daemon it started. The fixture root
 * is setup; the driver records the destination relative to that root, and the
 * model predicts the declared report directory. The check judges participation and the
 * final completion. A calibration substitutes a refused run.
 *
 * Limits: one explicit output path, one source and the installed Node/Vitest
 * versions. Other options are judged by the argument oracles. Each history has
 * a twelve-second budget, including its two determinism runs. Each command
 * shape registers separately so that the framework does not run all eight
 * CLI invocations inside one test. This is the process-wiring witness; the
 * pure property above it judges the argument-composition decision.
 */
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs as parseNodeArgs } from 'node:util'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { resolvedOutputArgs } from './args.mjs'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const cli = join(packageRoot, 'oracle-gaps/index.mjs')
const transportHistories = fc.record({
  sources: fc.array(
    fc.constantFrom('source.mjs', '--out', 'space name.mjs', 'eq=ual.mjs'),
    { minLength: 1, maxLength: 4 },
  ),
  seed: fc.integer({ min: -20, max: 20 }),
  out: fc.constantFrom('report', 'report with spaces', '--report'),
  declaredOut: fc.boolean(),
  terminator: fc.boolean(),
})

// Node is the receiving parser, not the expected-result computation. The model
// predicts the declared values directly from the history. No process is needed
// to judge the argument-composition decision; the property below checks wiring.
oracleProperty({
  id: 'oracle-gaps.daemon-argument-composition',
  owns: ['oracle-gaps/args.mjs#resolvedOutputArgs'],
  law: {
    statement:
      'For every supported Node option list, carrying its resolved report destination to the daemon preserves its source values, seed and flags, with or without an end-of-options marker.',
    authority:
      'Existing incremental-equals-cold law; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: standard Node option syntax.',
    limits:
      'The bounded source/seed/output grammar here; filesystem validation belongs to parseArgs. Node util.parseArgs is the real receiving parser.',
  },
  histories: {
    arbitrary: transportHistories,
    runs: 100,
    bases: 1,
    fixedSeeds: [20261201],
    states: [
      'terminator',
      'no terminator',
      'declared output',
      'implicit output',
    ],
    constructed: [
      {
        name: 'terminator',
        enters: ['terminator'],
        build: (h) => ({ ...h, terminator: true }),
      },
      {
        name: 'no terminator',
        enters: ['no terminator'],
        build: (h) => ({ ...h, terminator: false }),
      },
      {
        name: 'declared output',
        enters: ['declared output'],
        build: (h) => ({ ...h, declaredOut: true }),
      },
      {
        name: 'implicit output',
        enters: ['implicit output'],
        build: (h) => ({ ...h, declaredOut: false }),
      },
    ],
  },
  timeout: 1000,
  model: (h) => ({
    sources: h.sources,
    seed: String(h.seed),
    daemon: true,
    out: join(packageRoot, h.out),
  }),
  reached: (h) => [
    h.terminator ? 'terminator' : 'no terminator',
    h.declaredOut ? 'declared output' : 'implicit output',
  ],
  driver: (h, observe) => {
    const argv = [
      '--daemon',
      ...h.sources.map((source) => '--source=' + source),
      '--seed=' + h.seed,
      ...(h.declaredOut ? ['--out=' + join(packageRoot, h.out)] : []),
      ...(h.terminator ? ['--'] : []),
    ]
    try {
      const { values } = parseNodeArgs({
        args: resolvedOutputArgs(argv, join(packageRoot, h.out)),
        options: {
          daemon: { type: 'boolean' },
          source: { type: 'string', multiple: true },
          seed: { type: 'string' },
          out: { type: 'string' },
        },
      })
      observe('arguments', {
        sources: values.source,
        seed: values.seed,
        daemon: values.daemon,
        out: values.out,
      })
    } catch (error) {
      observe('arguments', { error: error.code, message: error.message })
    }
  },
  check: (_h, trace, expected) =>
    differs('arguments', 'daemon argument composition', trace, [
      { checkpoint: 'arguments', value: expected },
    ]) ?? pass,
  calibrations: [
    {
      name: 'transport output became positional',
      history: { constructed: 'terminator' },
      law: 'daemon argument composition',
      corrupt: () => [
        {
          checkpoint: 'arguments',
          value: { error: 'unexpected positional output' },
        },
      ],
    },
  ],
})

function invoke(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) =>
            !name.startsWith('VITEST') &&
            !name.startsWith('ORACLE_') &&
            name !== 'TEST' &&
            name !== 'NODE_ENV',
        ),
      ),
    })
    let stdout = '',
      stderr = '',
      timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGINT')
    }, 8000)
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (timedOut)
        reject(new Error('daemon argument fixture exceeded its process budget'))
      else resolve({ code, stdout, stderr })
    })
  })
}
async function driver({ terminator, daemon }, observe) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'daemon-args-')))
  const out = join(root, 'report')
  let failure
  try {
    writeFileSync(join(root, 'package.json'), '{"type":"module"}')
    writeFileSync(
      join(root, 'source.mjs'),
      // This fixture witnesses CLI wiring. Argument composition is mutated by
      // the pure property above; an inner mutant campaign adds no transport
      // observation and would multiply the receiving witness's process budget.
      'export function bit() { return undefined }\n',
    )
    writeFileSync(
      join(root, 'vitest.config.mjs'),
      "export default { test: { include: ['oracle.property.test.mjs'], maxWorkers: 1 } }\n",
    )
    mkdirSync(join(root, 'node_modules/@tanstack'), { recursive: true })
    symlinkSync(
      packageRoot,
      join(root, 'node_modules/@tanstack/oracles'),
      'junction',
    )
    for (const name of ['vitest', 'fast-check'])
      symlinkSync(
        join(packageRoot, 'node_modules', name),
        join(root, 'node_modules', name),
        'junction',
      )
    writeFileSync(
      join(root, 'oracle.property.test.mjs'),
      `
import { oracleProperty, differs, pass } from '@tanstack/oracles'
import { bit } from './source.mjs'
oracleProperty({ id: 'fixture.bit', owns: ['source.mjs#bit'],
  law: { statement: 'For every Boolean x, bit returns undefined.', authority: 'Synthetic receiving fixture for the existing argument-transport law.', limits: 'Booleans only.' },
  histories: [false, true], model: () => undefined,
  driver: (x, observe) => observe('bit', bit(x)),
  check: (_x, trace, expected) => differs('bit', 'numeric Boolean', trace, [{ checkpoint: 'bit', value: expected }]) ?? pass,
  calibrations: [{ name: 'wrong bit', history: { enumerated: 0 }, law: 'numeric Boolean', corrupt: () => [{ checkpoint: 'bit', value: 9 }] }],
})
`,
    )
    const run = await invoke([
      ...(daemon ? ['--daemon'] : []),
      '--package',
      root,
      '--source',
      'source.mjs',
      '--contexts',
      '1',
      '--seed',
      '1',
      '--pool',
      'threads',
      '--out',
      out,
      ...(terminator ? ['--'] : []),
    ])
    const reportPath = join(out, 'results.json')
    const report = existsSync(reportPath)
      ? JSON.parse(readFileSync(reportPath, 'utf8'))
      : undefined
    observe('daemon', {
      code: run.code,
      // The directory is generated fixture setup. Its relative destination,
      // participation and ending are the public facts the law compares. Raw
      // progress logs contain durations and temporary paths, so are not traces.
      reportOut:
        report?.options?.out === undefined
          ? undefined
          : relative(root, report.options.out),
      sources: report?.options?.sources,
      baseline: report?.baseline,
      done: [...run.stdout.matchAll(/^oracle-gaps: done (completed)/gm)].map(
        (match) => match[1],
      ),
      ...(run.code === 0
        ? {}
        : {
            failure: (run.stderr + run.stdout).replaceAll(root, '<fixture>'),
          }),
    })
  } catch (error) {
    failure = error
  } finally {
    try {
      if (daemon && existsSync(join(root, 'package.json')))
        await invoke(['--stop-daemon', '--package', root])
    } catch (cleanup) {
      if (failure)
        failure = new AggregateError(
          [failure, cleanup],
          'argument witness and cleanup failed',
          { cause: failure },
        )
      else failure = cleanup
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
  if (failure) throw failure
}
// Keep the four command shapes and both determinism runs per shape. An
// enumerated property has one aggregate determinism test, so each shape gets
// its own registration and its own unchanged twelve-second test budget.
for (const daemon of [false, true])
  for (const terminator of [false, true])
    oracleProperty({
      id: `oracle-gaps.daemon-arguments.${daemon ? 'daemon' : 'cold'}.${terminator ? 'terminated' : 'ordinary'}`,
      owns: [
        'oracle-gaps/index.mjs#checkThroughDaemon',
        'oracle-gaps/index.mjs#superviseRun',
      ],
      law: {
        statement:
          'For every valid fixture command, cold and daemon runs preserve the selected source, resolved report destination and completed baseline when Node end-of-options syntax is present or absent.',
        authority:
          'Existing incremental-equals-cold law; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: use the standard Node argument parser.',
        limits:
          'This registration covers one of the four process-wiring command shapes, crossed over cold/daemon and ordinary/end-of-options syntax. The argument oracles judge other syntax and semantic validation.',
      },
      histories: {
        enumerated: [{ daemon, terminator }],
        states: [
          terminator ? 'end of options' : 'ordinary options',
          daemon ? 'daemon' : 'cold',
        ],
      },
      timeout: 12000,
      model: () => ({
        code: 0,
        reportOut: 'report',
        sources: ['source.mjs'],
        baseline: [{ file: 'oracle.property.test.mjs', valid: true }],
        done: ['completed'],
      }),
      driver,
      reached: ({ terminator, daemon }) => [
        terminator ? 'end of options' : 'ordinary options',
        daemon ? 'daemon' : 'cold',
      ],
      check: (_h, trace, expected) => {
        const run = trace.find((row) => row.checkpoint === 'daemon')?.value
        return (
          differs(
            'daemon',
            'daemon argument meaning',
            {
              code: run?.code,
              reportOut: run?.reportOut,
              sources: run?.sources,
              baseline: run?.baseline?.map((row) => ({
                file: row.file,
                valid: row.passed > 0 && row.failed === 0,
              })),
              done: run?.done,
            },
            expected,
          ) ?? pass
        )
      },
      calibrations: [
        {
          name: 'valid arguments refused at the receiver',
          history: { enumerated: 0 },
          law: 'daemon argument meaning',
          corrupt: (trace) =>
            trace.map((row) =>
              row.checkpoint === 'daemon'
                ? { ...row, value: { ...row.value, code: 2 } }
                : row,
            ),
        },
      ],
    })
