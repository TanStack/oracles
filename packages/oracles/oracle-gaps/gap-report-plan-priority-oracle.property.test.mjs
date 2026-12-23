/**
 * The planner gives a forced-condition mutant an early turn on the tests
 * whose recorded inputs change that condition. This oracle owns
 * oracle-gaps/plan.mjs#judgeSequence, including its baseline preference,
 * on the returned sequence of test batches.
 *
 * ```js
 * judgeSequence({
 *   tests: [{ key: 'f.test.mjs > A', ms: 1 }, { key: 'f.test.mjs > B', ms: 1 }],
 *   reaching: ['f.test.mjs > A', 'f.test.mjs > B'], background: false,
 *   mutant: { number: 25, operator: 'if-false' },
 *   passes: [new Map([['f.test.mjs > B', { infected: [3, 25, 9] }]])],
 * }) // → [['f.test.mjs > B'], ['f.test.mjs > A']]
 * judgeSequence({ tests: [], reaching: [], background: true }) // → null: the whole file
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
 * test is every other reaching test. Remaining eligible does not preserve
 * module state between separate copies.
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
 * chunk boundaries. Feedback-loop cost is separate from the mutant-execution
 * budget and is not established by this property.
 *
 * Limits: capture fidelity is owned by the capture oracles. Eligibility
 * does not preserve shared module state across batches. The runner's legacy
 * whole-file retry follows an unconfirmed kill, not surviving batches.
 * Cross-file order and wall-clock cut accounting have their own oracles.
 */
// @ts-check
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { judgeSequence } from './plan.mjs'

const LAW = 'affected first'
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
  firstNoise: fc.uniqueArray(fc.integer({ min: 1, max: 32 }), {
    maxLength: 8,
  }),
  secondNoise: fc.uniqueArray(fc.integer({ min: 1, max: 32 }), {
    maxLength: 8,
  }),
  firstPosition: fc.integer({ min: 0, max: 8 }),
  secondPosition: fc.integer({ min: 0, max: 8 }),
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
    determinism:
      i % 2 === 1
        ? 'enumerated property ' + i + ' > determinism'
        : 'determinism: history ' + i,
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
// Capture lists are sets of all changed sites, not a single selected site.
// Noise offsets cannot equal the selected number, and insertion position
// makes membership distinguishable from reading only the first/last item.
const infectionsOf = (test, pass, number) => {
  const others = test[pass + 'Noise'].map((offset) => number + offset)
  if (test[pass] === 'other mutant')
    return others.length ? others : [number + 1]
  if (test[pass] !== 'changed') return []
  const position = Math.min(test[pass + 'Position'], others.length)
  return [...others.slice(0, position), number, ...others.slice(position)]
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
                    infected: infectionsOf(t, pass, number),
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
  firstNoise: [],
  secondNoise: [],
  firstPosition: 0,
  secondPosition: 0,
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
/** @type {Array<[string, ReturnType<typeof history>]>} */
const witnesses = [
  [
    'an enumerated determinism unit stays last',
    history([
      named(),
      named({ kind: 'determinism', first: 'changed' }),
      named({ first: 'changed' }),
    ]),
  ],
  [
    'the selected mutant precedes other infections',
    history([
      named(),
      named({ first: 'changed', firstNoise: [1], firstPosition: 0 }),
    ]),
  ],
  [
    'the selected mutant follows other infections',
    history([
      named(),
      named({ second: 'changed', secondNoise: [1], secondPosition: 1 }),
    ]),
  ],
  [
    'the selected mutant is between other infections',
    history([
      named(),
      named({ first: 'changed', firstNoise: [1, 2], firstPosition: 1 }),
    ]),
  ],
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
      eligible.some((t) => t.kind === 'determinism' && t.index % 2 === 1),
      'an enumerated determinism unit stays last',
    ],
    .../** @type {Array<[string, (position: number, length: number) => boolean]>} */ ([
      ['precedes', (position, length) => position === 0 && length > 0],
      ['follows', (position, length) => position >= length && length > 0],
      ['is between', (position, length) => position > 0 && position < length],
    ]).map(([relation, matches]) => [
      eligible.some((t) =>
        ['first', 'second'].some(
          (pass) =>
            t[pass] === 'changed' &&
            preferred(h, t) &&
            matches(t[pass + 'Position'], t[pass + 'Noise'].length),
        ),
      ),
      'the selected mutant ' + relation + ' other infections',
    ]),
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
          r.checkpoint === 'chunks'
            ? { ...r, value: /** @type {string[][]} */ (r.value).slice(0, 1) }
            : r,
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
