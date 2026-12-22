/**
 * The planner gives a forced-condition mutant an early turn on the tests
 * whose recorded inputs change that condition. This oracle owns
 * oracle-gaps/plan.mjs#judgeSequence, including its baseline preference,
 * on the returned sequence of test batches.
 *
 * ```js
 * judgeSequence(namedUnaffectedThenAffected) // → an affected batch, then the fallback batch
 * judgeSequence(effectOnlyInSecondPass) // → the affected test still runs first
 * judgeSequence(namedFallbackAndGeneratedAffected) // → named histories still precede generated units
 * judgeSequence(nonConditionMutant) // → the existing order
 * judgeSequence(moduleLoadReached) // → null: the whole file
 * ```
 *
 * An early test can execute the changed line while taking the same branch
 * under the mutant. A later test can take the opposite branch and expose
 * the defect. Coarse times can put both tests into one batch; Vitest then
 * runs them in file order, undoing a preference that changed sorting alone.
 *
 * Three parts matter. Baseline evidence records a changed condition in
 * either unmutated pass. A preferred test is a reaching, deterministic
 * test with that evidence for this forced-condition mutant. A fallback
 * test is every other reaching test. Fallbacks stay eligible because they
 * can observe state changed by an earlier test.
 *
 * For every owner file and forced-condition mutant, within each existing
 * test kind, preferred tests run in batches before fallback tests and no
 * batch mixes them; each phase keeps the existing coarse-time order,
 * file-order ties and cumulative chunk thresholds; every reaching test
 * except calibrations remains eligible exactly once. Other mutation kinds
 * and calls without mutant evidence keep the existing sequence, and
 * module-load reach still runs the whole file. Decision by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-22: affected subset first, fallback afterward,
 * within the existing named/generated ordering. The ten-second limit and
 * confirmation of a batch's kill are unchanged.
 *
 * The model uses ordered prefixes and their sums to find batch boundaries.
 * The driver renders first/second-pass capture rows and calls the real
 * planner. Histories distinguish the passes, another mutant's evidence,
 * missing rows, nondeterministic tests, test kinds, coarse-time ties and
 * chunk boundaries. A second law bounds a planning feedback pass by the
 * existing ten-second mutant budget; the planner must not spend that budget.
 *
 * Limits: capture fidelity is owned by the capture oracles. Shared-state
 * assertions are preserved as eligible fallbacks; the real runner owns
 * their confirmation and its legacy whole-file retry. Cross-file order
 * and wall-clock cut accounting are owned by their existing oracles.
 */
import { performance } from 'node:perf_hooks'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { judgeSequence } from './plan.mjs'

const LAW = 'affected first'
const BUDGET = 'planning feedback budget'
const AUTHORITY =
  'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: try the affected subset first, keep the other reaching tests as fallback, within the existing named/generated ordering and ten-second mutant limit.'
const NUMBER = 25
const FILE = 'tests/owner.test.ts'
const KINDS = ['named', 'generated', 'determinism', 'calibration']
const TIMES = [0, 1, 99, 100, 199, 200, 400, 800, 1000, 2500]
const row = fc.constantFrom(
  'missing',
  'unrecorded',
  'unchanged',
  'other mutant',
  'changed',
)
const testArbitrary = fc.record({
  kind: fc.constantFrom(...KINDS),
  ms: fc.constantFrom(...TIMES),
  reaches: fc.boolean(),
  first: row,
  second: row,
  flaky: fc.boolean(),
})
const arbitrary = fc.record({
  number: fc.integer({ min: 1, max: 500 }),
  operator: fc.constantFrom(
    'if-true',
    'if-false',
    'delete-call',
    'binary-swap',
    'absent',
  ),
  background: fc.boolean(),
  tests: fc.array(testArbitrary, { maxLength: 32 }),
})
const keyOf = (t, i) =>
  FILE +
  ' > p > ' +
  {
    named: 'fixed seed 1: history ' + i,
    generated: 'fixed seed ' + i + ': generated',
    determinism: 'determinism: history ' + i,
    calibration: 'calibration: history ' + i,
  }[t.kind]
const testsOf = (h) =>
  h.tests.map((t, i) => ({ ...t, key: keyOf(t, i), index: i }))
const condition = (h) => h.operator === 'if-true' || h.operator === 'if-false'
const preferred = (h, t) =>
  condition(h) && !t.flaky && (t.first === 'changed' || t.second === 'changed')

// A closed expression for the documented coarse powers of two, separate
// from production's loop. Prefix sums make each boundary a shortest prefix.
const coarse = (ms) =>
  ms < 100 ? 0 : 100 * 2 ** Math.floor(Math.log2(ms / 100))
function model(h) {
  if (h.background) return null
  const tests = testsOf(h).filter((t) => t.reaches && t.kind !== 'calibration')
  const phases = KINDS.slice(0, 3).flatMap((kind) =>
    [true, false].map((early) =>
      tests
        .filter((t) => t.kind === kind && preferred(h, t) === early)
        .sort((a, b) => coarse(a.ms) - coarse(b.ms) || a.index - b.index),
    ),
  )
  const result = []
  let before = 0
  for (const phase of phases) {
    const prefix = phase.map((_, i) =>
      phase.slice(0, i + 1).reduce((sum, t) => sum + coarse(t.ms), 0),
    )
    let start = 0
    while (start < phase.length) {
      const earlier = start === 0 ? 0 : prefix[start - 1]
      const threshold = earlier + Math.max(1000, before)
      const last = prefix.findIndex((sum, i) => i >= start && sum >= threshold)
      const end = last < 0 ? phase.length : last + 1
      result.push(
        phase
          .slice(start, end)
          .sort((a, b) => a.index - b.index)
          .map((t) => t.key),
      )
      before += prefix[end - 1] - earlier
      start = end
    }
  }
  return result
}
const capturesOf = (tests, pass, number) =>
  new Map(
    tests.flatMap((t) =>
      t[pass] === 'missing'
        ? []
        : [
            [
              t.key,
              t[pass] === 'unrecorded'
                ? {}
                : {
                    infected:
                      t[pass] === 'changed'
                        ? [number]
                        : t[pass] === 'other mutant'
                          ? [number + 1]
                          : [],
                  },
            ],
          ],
    ),
  )
const inputOf = (h) => {
  const tests = testsOf(h)
  return {
    tests: tests.map(({ key, ms }) => ({ key, ms })),
    reaching: tests.filter((t) => t.reaches).map((t) => t.key),
    background: h.background,
    mutant:
      h.operator === 'absent'
        ? undefined
        : { number: h.number, operator: h.operator },
    passes: [
      capturesOf(tests, 'first', h.number),
      capturesOf(tests, 'second', h.number),
    ],
    nondeterministic: new Set(tests.filter((t) => t.flaky).map((t) => t.key)),
  }
}
const named = (overrides = {}) => ({
  kind: 'named',
  ms: 1,
  reaches: true,
  first: 'unchanged',
  second: 'unchanged',
  flaky: false,
  ...overrides,
})
const history = (tests, overrides = {}) => ({
  number: NUMBER,
  operator: 'if-false',
  background: false,
  tests,
  ...overrides,
})
const witnesses = [
  [
    'a different mutant number uses its own evidence',
    history([named(), named({ first: 'changed' })], { number: 421 }),
  ],
  [
    'an unrecorded infection stays eligible',
    history([
      named({ first: 'unrecorded', second: 'unrecorded' }),
      named({ first: 'unrecorded', second: 'changed' }),
    ]),
  ],
  [
    'a later affected test gets its own batch',
    history([named(), named({ first: 'changed' })]),
  ],
  [
    'only the second pass changed the condition',
    history([named(), named({ second: 'changed' })]),
  ],
  [
    'another mutant changes no preference',
    history([named({ first: 'other mutant' }), named()]),
  ],
  [
    'a nondeterministic changed test stays in fallback',
    history([
      named({ first: 'changed', flaky: true }),
      named({ second: 'changed' }),
    ]),
  ],
  [
    'missing captures stay eligible',
    history([
      named({ first: 'missing', second: 'missing' }),
      named({ first: 'changed' }),
    ]),
  ],
  [
    'fallback remains when no test is preferred',
    history([named(), named({ first: 'other mutant' })]),
  ],
  [
    'all reaching tests are preferred',
    history([named({ first: 'changed' }), named({ second: 'changed' })]),
  ],
  [
    'named fallback precedes generated preference',
    history([named({ kind: 'generated', first: 'changed' }), named()]),
  ],
  [
    'determinism stays last and calibration stays out',
    history([
      named({ kind: 'determinism', first: 'changed' }),
      named({ kind: 'calibration', first: 'changed' }),
      named({ kind: 'generated' }),
      named(),
    ]),
  ],
  [
    'coarse ties keep file order inside a phase',
    history([
      named({ ms: 99, first: 'changed' }),
      named({ ms: 1, first: 'changed' }),
      named({ ms: 100 }),
    ]),
  ],
  [
    'chunk thresholds carry across preference phases',
    history([
      named({ ms: 2500, first: 'changed' }),
      named({ ms: 1000 }),
      named({ ms: 1000 }),
      named({ ms: 1000 }),
      named({ kind: 'generated', ms: 2500, first: 'changed' }),
    ]),
  ],
  [
    'a non-reaching changed test never runs',
    history([named({ reaches: false, first: 'changed' }), named()]),
  ],
  [
    'module-load reach runs the file whole',
    history([named(), named({ first: 'changed' })], { background: true }),
  ],
  [
    'without a mutant the old sequence remains',
    history([named(), named({ first: 'changed' })], { operator: 'absent' }),
  ],
  [
    'unmeasured mutations retain the old sequence',
    history([named(), named({ first: 'changed' })], {
      operator: 'delete-call',
    }),
  ],
  [
    'the true-forcing mutant uses the same evidence',
    history([named(), named({ second: 'changed' })], { operator: 'if-true' }),
  ],
  ['no reaching tests', history([named({ reaches: false, first: 'changed' })])],
]
const reached = (h) => {
  if (h.background) return ['module-load reach runs the file whole']
  const tests = testsOf(h)
  const eligible = tests.filter((t) => t.reaches && t.kind !== 'calibration')
  const changed = (t) => t.first === 'changed' || t.second === 'changed'
  const namedFallback = eligible.filter(
    (t) => t.kind === 'named' && !preferred(h, t),
  )
  const namedPreferred = eligible.filter(
    (t) => t.kind === 'named' && preferred(h, t),
  )
  const states = [
    [
      h.number !== NUMBER && eligible.some((t) => preferred(h, t)),
      'a different mutant number uses its own evidence',
    ],
    [
      eligible.some(
        (t) => t.first === 'unrecorded' || t.second === 'unrecorded',
      ),
      'an unrecorded infection stays eligible',
    ],
    [
      namedFallback.some((a) => namedPreferred.some((b) => a.index < b.index)),
      'a later affected test gets its own batch',
    ],
    [
      eligible.some(
        (t) =>
          t.first !== 'changed' && t.second === 'changed' && preferred(h, t),
      ),
      'only the second pass changed the condition',
    ],
    [
      eligible.some(
        (t) =>
          !changed(t) &&
          (t.first === 'other mutant' || t.second === 'other mutant'),
      ),
      'another mutant changes no preference',
    ],
    [
      eligible.some((t) => t.flaky && changed(t)),
      'a nondeterministic changed test stays in fallback',
    ],
    [
      eligible.some((t) => t.first === 'missing' && t.second === 'missing'),
      'missing captures stay eligible',
    ],
    [
      eligible.length > 0 && eligible.every((t) => !preferred(h, t)),
      'fallback remains when no test is preferred',
    ],
    [
      eligible.length > 0 && eligible.every((t) => preferred(h, t)),
      'all reaching tests are preferred',
    ],
    [
      namedFallback.length > 0 &&
        eligible.some((t) => t.kind === 'generated' && preferred(h, t)),
      'named fallback precedes generated preference',
    ],
    [
      tests.some((t) => t.reaches && t.kind === 'calibration') &&
        eligible.some((t) => t.kind === 'determinism') &&
        eligible.some((t) => t.kind === 'named' || t.kind === 'generated'),
      'determinism stays last and calibration stays out',
    ],
    [
      eligible.some((a) =>
        eligible.some(
          (b) =>
            a.index < b.index &&
            a.kind === b.kind &&
            preferred(h, a) === preferred(h, b) &&
            a.ms > b.ms &&
            coarse(a.ms) === coarse(b.ms),
        ),
      ),
      'coarse ties keep file order inside a phase',
    ],
    [
      namedPreferred.reduce((sum, t) => sum + coarse(t.ms), 0) >= 1000 &&
        namedFallback.length > 0,
      'chunk thresholds carry across preference phases',
    ],
    [
      tests.some((t) => !t.reaches && changed(t)),
      'a non-reaching changed test never runs',
    ],
    [h.operator === 'absent', 'without a mutant the old sequence remains'],
    [
      h.operator === 'delete-call' || h.operator === 'binary-swap',
      'unmeasured mutations retain the old sequence',
    ],
    [
      h.operator === 'if-true',
      'the true-forcing mutant uses the same evidence',
    ],
    [tests.every((t) => !t.reaches), 'no reaching tests'],
  ]
  return states.filter(([entered]) => entered).map(([, name]) => name)
}
const seen = (trace, key) => trace.find((r) => r.checkpoint === key)?.value

oracleProperty({
  id: 'oracle-gaps.plan.affected-first',
  owns: ['oracle-gaps/plan.mjs#judgeSequence'],
  law: {
    statement:
      'For every file and forced-condition mutant, within each existing test kind, reaching deterministic tests that record a condition change for this mutant in either baseline pass run in separate batches before the other reaching tests; all remaining reaching tests stay eligible, calibrations stay excluded, each phase keeps coarse-time order and file-order ties with the existing cumulative chunk thresholds, unmeasured mutations keep the old sequence, and module-load reach runs the file whole.',
    authority: AUTHORITY,
    limits:
      'One file, up to 32 tests, mutant numbers 1–500 and bounded coarse-time edges. Capture evidence is input; the real capture and cross-file scheduling have their own oracles.',
  },
  histories: {
    arbitrary,
    fixedSeeds: [20261222],
    runs: 100,
    states: witnesses.map(([name]) => name),
    measured: [],
    constructed: witnesses.map(([name, witness]) => ({
      name,
      enters: [name],
      build: () => witness,
    })),
  },
  model,
  driver: (h, observe) => {
    try {
      observe('chunks', judgeSequence(inputOf(h)))
    } catch (error) {
      observe('error', String(error))
    }
    for (const state of reached(h)) observe('reach', state)
  },
  check: (_h, trace, expected) =>
    differs('error', LAW, seen(trace, 'error') ?? null, null) ??
    differs('chunks', LAW, seen(trace, 'chunks'), expected) ??
    pass,
  calibrations: [
    {
      name: 'fallback was removed',
      history: { constructed: 'a later affected test gets its own batch' },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'chunks' ? { ...r, value: r.value.slice(0, 1) } : r,
        ),
    },
    {
      name: 'preference was lost inside a single batch',
      history: { constructed: 'a later affected test gets its own batch' },
      law: LAW,
      corrupt: (trace, h) =>
        trace.map((r) =>
          r.checkpoint === 'chunks'
            ? { ...r, value: [testsOf(h).map((t) => t.key)] }
            : r,
        ),
    },
  ],
})

oracleProperty({
  id: 'oracle-gaps.plan.affected-first.feedback',
  owns: ['oracle-gaps/plan.mjs#judgeSequence'],
  law: {
    statement:
      'For every bounded planning feedback pass below, the planner returns before the existing ten-second mutant budget is consumed.',
    authority:
      AUTHORITY +
      ' AGENTS.md: every feedback loop has a stated time budget, enforced as a law.',
    limits:
      'One feedback pass over 32 bounded tests, repeated across both forcing directions and unmeasured mutations. This is a generous regression backstop, not a benchmark.',
  },
  histories: { enumerated: [0], states: [] },
  model: () => true,
  driver: (_h, observe) => {
    const start = performance.now()
    for (const operator of ['if-true', 'if-false', 'delete-call'])
      judgeSequence(
        inputOf(
          history(
            Array.from({ length: 32 }, (_, i) =>
              named({
                first: i % 2 ? 'changed' : 'unchanged',
                ms: TIMES[i % TIMES.length],
              }),
            ),
            { operator },
          ),
        ),
      )
    observe('within budget', performance.now() - start <= 10_000)
  },
  check: (_h, trace, expected) =>
    differs('within budget', BUDGET, seen(trace, 'within budget'), expected) ??
    pass,
  calibrations: [
    {
      name: 'planning consumed the entire budget',
      history: { enumerated: 0 },
      law: BUDGET,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'within budget' ? { ...r, value: false } : r,
        ),
    },
  ],
})
