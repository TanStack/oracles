/**
 * The real CLI carries both baseline captures and each selected mutant to
 * the affected-first planner. This oracle owns that wiring through
 * oracle-gaps/check.mjs#openSession, checked on selected and executed keys
 * and the first batch that rejects each mutant.
 *
 * ```sh
 * oracle-gaps --package fixture --only source.mjs:M2 // → the affected named history runs first, using second-pass evidence
 * ```
 *
 * Both clean branches normalize to one, so changing a baseline flag can
 * change infection without changing the observed answer. One mutant has
 * first-pass-only evidence; another has second-pass-only evidence. They
 * run in one group, so mixing up their identities changes a first batch.
 * Earlier affected but nondeterministic histories receive no preference.
 * An intentional failing law remains eligible but cannot judge a mutant.
 * A third mutant is detected only by ordinary tests in their separate tier.
 * A fourth finishes five histories before its next history waits past the
 * limit; its progress must include those five inside the interrupted copy.
 * The fixture runs both as a batch and after an unattributed batch error
 * forces standalone recovery, where successive copies reuse a file path.
 *
 * For every selected forced-false mutant in this fixture, the first batch
 * of its oracle or ordinary tier selects exactly its preferred tests. Completed
 * batches execute them all; the interrupted batch records its completed prefix.
 * Judging histories reject the first two mutants there; ordinary assertions
 * detect the third without registering a kill. The fourth reports five
 * completed histories inside its interrupted copy. The only baseline failure
 * is the one declared by the fixture. Decision by Kyle
 * Mathews (GitHub KyleAMathews), 2026-12-22: affected subset first, fallback
 * afterward, within the existing named/generated ordering and ten-second
 * limit.
 *
 * The model derives expected labels and pass provenance from the fixture
 * plan. The driver observes the real Vitest-provided copy selection and
 * records its executed labels and values. Capture and copy-state fidelity
 * remain under their own oracles; the model never reads those values.
 *
 * Calibrations change selection size, substitute a same-size wrong batch,
 * or move the rejection to a later batch. One immutable CLI result per
 * transport mode is shared within each file evaluation. A fresh evaluation
 * runs fresh fixtures. Each child has a 30-second backstop; afterAll removes
 * both fixtures. Execution records distinguish copies by file and module
 * evaluation, so standalone retries cannot merge separate selections.
 *
 * Limits: two files and four forced-false mutants. The pure planner oracle
 * owns both forcing directions, arbitrary infection membership, missing
 * evidence, eligibility, test kinds and chunk boundaries.
 */
// @ts-check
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
const fixturePlan = {
  batchFailure: false,
  histories: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  flaky: 5,
  cases: [
    {
      name: 'first',
      parameter: 'firstFlag',
      affected: 7,
      proofPass: 2,
      failing: null,
      ordinary: false,
    },
    {
      name: 'second',
      parameter: 'secondFlag',
      affected: 3,
      proofPass: 1,
      failing: 1,
      ordinary: false,
    },
    {
      name: 'ordinary',
      parameter: 'ordinaryFlag',
      affected: 7,
      proofPass: 0,
      failing: null,
      ordinary: true,
    },
    {
      name: 'progress',
      parameter: 'progressFlag',
      affected: 7,
      proofPass: 0,
      failing: null,
      ordinary: false,
      progress: true,
      hold: 5,
    },
  ],
}
let fixture
const fixtures = []
const pending = new Map()
const labelOf = (c, index) =>
  c.ordinary
    ? 'ordinary ' + (index === c.affected ? 'affected' : 'unaffected ' + index)
    : 'priority ' +
      c.name +
      ' > ' +
      (index === c.affected
        ? 'affected'
        : index === c.failing
          ? 'known failing history'
          : 'unaffected ' + index)
const affectedLabel = (c) => labelOf(c, c.affected)

function model(h) {
  return {
    exit: 0,
    standaloneRecovery: h.batchFailure,
    baselineFiles: h.cases.some((c) => c.ordinary) ? 2 : 1,
    baselineFailures: h.cases
      .filter((c) => Number.isInteger(c.failing))
      .map((c) => labelOf(c, c.failing))
      .sort(),
    results: h.cases.map((c) => ({
      name: c.name,
      registeredKill: !c.ordinary && !c.progress,
      ordinaryTier: c.ordinary,
      firstSelected: (c.progress ? h.histories : [c.failing, c.affected])
        .filter(Number.isInteger)
        .sort((a, b) => a - b)
        .map((index) => labelOf(c, index)),
      firstExecuted: (c.progress
        ? h.histories.slice(0, c.hold)
        : [c.failing, c.affected]
      )
        .filter(Number.isInteger)
        .sort((a, b) => a - b)
        .map((index) => labelOf(c, index)),
      killingBatch: c.progress ? -1 : 0,
      by: c.ordinary || c.progress ? [] : [affectedLabel(c)],
      cut: c.progress
        ? {
            ran: c.hold,
            of: h.histories.length + 1,
            next: 'owner.test.mjs > ' + labelOf(c, h.histories[0]),
          }
        : null,
      baselineFlags: [1, 2].map(
        (pass) => c.proofPass === 0 || pass === c.proofPass,
      ),
      flakyDetected: !c.ordinary && !c.progress,
      affectedStable: true,
    })),
  }
}

function runFixture(h) {
  fixture = mkdtempSync(join(here, '.scratch-priority-cli-'))
  fixtures.push(fixture)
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
    "export default { test: { include: ['*.test.mjs'], testTimeout: 30_000 } }",
  )
  // Both clean branches return one. Only the chosen if-false mutant with a
  // truthy flag returns zero. Changing a baseline flag therefore changes
  // infection while keeping the oracle's observed values deterministic.
  const source = h.cases
    .map((c) =>
      c.progress
        ? `export function ${c.name}(${c.parameter}, hold) { if (${c.parameter}) return 1; if (!hold) return 1; return new Promise(resolve => { let ticks = 0; const timer = setInterval(() => { if (++ticks === 20) { clearInterval(timer); resolve(1) } }, 1000) }) }`
        : `export function ${c.name}(${c.parameter}) { let value = 0; if (${c.parameter}) value = 1; return ${c.parameter} ? value : 1 }`,
    )
    .join('\n')
  const sourceFile = join(fixture, 'source.mjs')
  writeFileSync(sourceFile, source)
  const schema = instrument(ts, sourceFile, source, 'source.mjs')
  const selected = h.cases.map((c) => {
    const mutant = schema.mutants.find(
      (m) => m.operator === 'if-false' && m.original === c.parameter,
    )
    if (!mutant)
      throw new Error('fixture has no forced-false mutant for ' + c.name)
    return { ...c, mutant }
  })
  const events = join(fixture, 'executions.jsonl')
  // A controlled error outside every test makes the real runner discard
  // the batch and retry its requests through runAlone. Clean baselines and
  // standalone retries never emit it.
  const failBatch = [
    'beforeAll(async () => {',
    ' if (' +
      JSON.stringify(h.batchFailure) +
      ' && run.units && Object.values(run.units).some(u => u.mutant != null)) {',
    '  process.emit("uncaughtException", new Error("fixture unattributed batch failure"))',
    '  await new Promise(resolve => setImmediate(resolve))',
    ' }',
    '})',
  ]
  writeFileSync(
    join(fixture, 'owner.test.mjs'),
    [
      'import { oracleProperty, differs, pass } from ' +
        JSON.stringify(join(root, 'src/index.ts')),
      "import * as source from './source.mjs'",
      "import { beforeAll, expect, inject } from 'vitest'",
      "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'",
      'const plan = ' + JSON.stringify(h),
      'const counter = ' + JSON.stringify(join(fixture, 'evaluations')),
      "const token = existsSync(counter) ? Number(readFileSync(counter,'utf8')) + 1 : 1",
      'writeFileSync(counter,String(token))',
      "const run = inject('oracleGaps')",
      ...failBatch,
      'for (const c of plan.cases.filter(c => !c.ordinary)) {',
      "const label = h => h === c.affected ? 'affected' : h === c.failing ? 'known failing history' : h === plan.flaky && !c.progress ? 'flaky affected' : 'unaffected ' + h",
      'oracleProperty({',
      "id: 'priority ' + c.name, owns: ['source.mjs'],",
      "law: {statement:'Normalization returns one for every Boolean flag.',authority:'fixture contract',limits:'The declared histories.'},",
      // An odd affected index avoids the enumerated determinism sample.
      'histories: {enumerated:plan.histories,states:[]}, label,',
      'model: h => h === c.failing ? 2 : 1,',
      'driver: async (h,observe) => {',
      ' const file = expect.getState().testPath.replaceAll(String.fromCharCode(92),"/")',
      ' const unit = run.units ? run.units[file] : run',
      ' if (!unit) throw new Error("Unmapped fixture copy: " + file)',
      ' const flag = c.progress || h === plan.flaky || h === c.failing || h === c.affected && (token > 2 || token === c.proofPass)',
      ' const value = await source[c.name](flag, h === c.hold && !(plan.batchFailure && run.units))',
      ' source.ordinary(false)',
      ' appendFileSync(' +
        JSON.stringify(events) +
        ',JSON.stringify({file,batch:Boolean(run.units),mutant:unit.mutant ?? null,selected:unit.select?.map(k => k.split(" > ").slice(1).join(" > ")) ?? null,name:c.name,h,label:"priority "+c.name+" > "+label(h),value,flag,token})+"\\n")',
      " observe('value',value); if (h === plan.flaky && !c.progress) observe('token',token)",
      '},',
      "check: (_h,trace,expected) => differs('value','condition result',trace[0]?.value,expected) ?? pass,",
      '})',
      '}',
    ].join('\n'),
  )
  writeFileSync(
    join(fixture, 'ordinary.test.mjs'),
    [
      "import { beforeAll, expect, inject, test } from 'vitest'",
      "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'",
      "import { ordinary } from './source.mjs'",
      'const counter = ' +
        JSON.stringify(join(fixture, 'ordinary-evaluations')),
      "const token = existsSync(counter) ? Number(readFileSync(counter,'utf8')) + 1 : 1",
      'writeFileSync(counter,String(token))',
      "const run = inject('oracleGaps')",
      ...failBatch,
      'const c = ' + JSON.stringify(h.cases.find((c) => c.ordinary)),
      'for (const h of ' + JSON.stringify(h.histories) + ') {',
      'const label = "ordinary " + (h === c.affected ? "affected" : "unaffected " + h)',
      'test(label, () => {',
      ' const file = expect.getState().testPath.replaceAll(String.fromCharCode(92),"/")',
      ' const unit = run.units ? run.units[file] : run',
      ' if (!unit) throw new Error("Unmapped ordinary copy: " + file)',
      ' const flag = h === c.affected',
      ' const value = ordinary(flag)',
      ' appendFileSync(' +
        JSON.stringify(events) +
        ',JSON.stringify({file,batch:Boolean(run.units),mutant:unit.mutant ?? null,selected:unit.select?.map(k => k.split(" > ").slice(1).join(" > ")) ?? null,name:c.name,h,label,value,flag,token})+"\\n")',
      ' expect(value).toBe(1)',
      '})',
      '}',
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
      selected.map((c) => c.mutant.id).join(','),
      '--contexts',
      '1',
      '--no-store',
      '--ordinary',
      '--out',
      out,
    ],
    { encoding: 'utf8', timeout: 30_000, env: { ...process.env } },
  )
  if (child.status !== 0)
    throw new Error(
      'CLI ' +
        child.status +
        ': ' +
        (child.stderr + child.stdout).slice(-3000).replaceAll('\n', ' | '),
    )
  const report = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'))
  const recorded = readFileSync(events, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  return {
    exit: child.status,
    standaloneRecovery: recorded.some((r) => r.mutant !== null && !r.batch),
    baselineFiles: report.baseline.length,
    baselineFailures: report.baseline
      .flatMap((f) => f.laws ?? [])
      .map((key) => key.split(' > ').slice(1).join(' > '))
      .sort(),
    results: selected.map((c) => {
      const actual = report.results.find((r) => r.id === c.mutant.id)
      const groups = new Map()
      for (const row of recorded.filter(
        (r) =>
          r.mutant === c.mutant.number &&
          r.name === c.name &&
          (!h.batchFailure || !r.batch),
      )) {
        const copy = row.file + '\0' + row.token
        if (!groups.has(copy)) groups.set(copy, [])
        groups.get(copy).push(row)
      }
      const copies = [...groups.values()]
      return {
        name: c.name,
        registeredKill: actual?.outcome === 'killed',
        ordinaryTier: actual?.testOutcome !== undefined,
        firstSelected: copies[0]?.[0]?.selected ?? null,
        firstExecuted: copies[0]?.map((r) => r.label) ?? null,
        killingBatch: copies.findIndex((copy) =>
          copy.some(
            (r) =>
              r.h !== c.failing &&
              (c.ordinary || r.h !== h.flaky) &&
              r.value !== 1,
          ),
        ),
        by: actual?.by ?? [],
        cut: actual?.cut
          ? { ran: actual.cut.ran, of: actual.cut.of, next: actual.cut.next }
          : null,
        baselineFlags: recorded
          .filter(
            (r) =>
              r.mutant === null &&
              r.token <= 2 &&
              r.name === c.name &&
              r.h === c.affected,
          )
          .map((r) => r.flag),
        flakyDetected: report.nondeterministic.some((key) =>
          key.endsWith(' > priority ' + c.name + ' > flaky affected'),
        ),
        affectedStable: !report.nondeterministic.some((key) =>
          key.endsWith(' > ' + affectedLabel(c)),
        ),
      }
    }),
  }
}
afterAll(() => {
  for (const file of fixtures) rmSync(file, { recursive: true, force: true })
})

// Calibrations consume only the run checkpoint emitted by this driver.
const runOf = (row) => /** @type {ReturnType<typeof runFixture>} */ (row.value)

oracleProperty({
  id: 'oracle-gaps.plan.affected-first.cli',
  owns: ['oracle-gaps/check.mjs#openSession'],
  law: {
    statement:
      'For the complete CLI fixture, each selected forced-false mutant first selects exactly its preferred tests in the relevant oracle or ordinary tier, using either baseline pass; judging histories kill the first two in that batch, ordinary assertions detect the third without registering a kill, the fourth reports all five completed histories inside its interrupted copy, and the baseline has only its declared failing history.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: affected subset first, fallback afterward, within the existing named/generated ordering and ten-second limit. README.md, Time limits: the directive tells how many reaching tests ran.',
    limits:
      'The receiving fixture checks four mutants in batch and standalone-recovery modes, both tiers, a known failing law, first-pass-only and second-pass-only evidence, nondeterministic fallback, and five completed tasks before a watchdog cut. Classification and capture fidelity have their own oracles. One run per mode is shared per evaluation, each with a 30-second process backstop.',
  },
  histories: {
    enumerated: [fixturePlan, { ...fixturePlan, batchFailure: true }],
    states: [],
  },
  label: (h) =>
    h.batchFailure
      ? 'standalone recovery after an unattributed batch failure'
      : 'two baseline passes and four mutants',
  model,
  driver: async (h, observe) => {
    try {
      if (!pending.has(h.batchFailure))
        pending.set(
          h.batchFailure,
          Promise.resolve().then(() => runFixture(h)),
        )
      observe('run', await pending.get(h.batchFailure))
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
      String(trace.find((r) => r.checkpoint === 'error')?.value ?? ''),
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
            ? {
                ...r,
                value: {
                  ...runOf(r),
                  results: runOf(r).results.map((x, i) =>
                    i === 0
                      ? {
                          ...x,
                          firstSelected: [...x.firstSelected, 'extra test'],
                        }
                      : x,
                  ),
                },
              }
            : r,
        ),
    },
    {
      name: 'a different singleton ran first',
      history: { enumerated: 0 },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'run'
            ? {
                ...r,
                value: {
                  ...runOf(r),
                  results: runOf(r).results.map((x, i) =>
                    i === 0
                      ? {
                          ...x,
                          firstSelected: ['priority first > unaffected 0'],
                        }
                      : x,
                  ),
                },
              }
            : r,
        ),
    },
    {
      name: 'only a later batch killed',
      history: { enumerated: 0 },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'run'
            ? {
                ...r,
                value: {
                  ...runOf(r),
                  results: runOf(r).results.map((x, i) =>
                    i === 0 ? { ...x, killingBatch: 1 } : x,
                  ),
                },
              }
            : r,
        ),
    },
  ],
})
