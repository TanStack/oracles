/**
 * Timeout progress includes completed tests inside the interrupted copy.
 * This oracle owns oracle-gaps/plan.mjs#cutProgress and #completedKeys,
 * checked on their returned completion keys and reaching-test counts.
 *
 * ```js
 * cutProgress(['A', 'B'], [{ keys: ['A', 'B'], completed: ['A'] }]) // → { ran: 1, of: 2 }
 * completedKeys([{ key: 'copy > A', state: 'pass' }], k => k.replace('copy', 'owner')) // → ['owner > A']
 * ```
 * A copy can finish five tests before the sixth waits past its limit.
 * Counting only earlier copies then reports zero. Capture rows are emitted
 * after a test finishes, including a failing test, so the cut copy already
 * carries the missing evidence. Background, skipped and lifecycle records
 * are not completed tests. Copy keys must be mapped back before matching
 * reaching keys.
 *
 * For every sequence ending in an interrupted copy, the report counts each
 * reaching test once when an earlier copy ran it or a complete, non-skipped
 * test row of the interrupted copy records it, and includes no other keys.
 * Authority: README.md, Time limits, says the directive tells how many of
 * the mutant's reaching tests ran. Capture-setup.mjs documents that each
 * test row is written once the test finishes. The first-test replay target
 * and the ten-second limit are unchanged.
 *
 * The model asks, for each reaching test, whether an earlier selection or
 * its completed row witnesses it. The driver renders copy-prefixed rows
 * and calls both production functions. Histories vary partial completion,
 * earlier copies, non-reaching keys, duplicate records, background rows,
 * skipped and failing rows, lifecycle signals, and original-key mapping.
 * Calibrations drop partial progress or count the entire interrupted selection.
 *
 * Limits: up to twelve test identities and four earlier copies. Earlier
 * copies are complete; the final copy is interrupted. Capture transport
 * and the real watchdog are checked by the CLI receiving probe; this pure
 * oracle judges the projection and count without waiting on a clock.
 */
// @ts-check
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { completedKeys, cutProgress } from './plan.mjs'

const LAW = 'completed reaching tests'
const SIGNALS = ['started', 'closed', 'idle', 'spin', 'early']
const rowArbitrary = fc.record({
  reaches: fc.boolean(),
  selected: fc.boolean(),
  finished: fc.boolean(),
  background: fc.boolean(),
  state: fc.constantFrom('pass', 'fail', 'skip'),
  duplicate: fc.boolean(),
})
const arbitrary = fc.record({
  copy: fc.integer({ min: 0, max: 99 }),
  repeatReaching: fc.boolean(),
  signals: fc.array(
    fc.record({
      kind: fc.constantFrom(...SIGNALS),
      index: fc.integer({ min: 0, max: 11 }),
    }),
    { maxLength: 8 },
  ),
  rows: fc.array(rowArbitrary, { maxLength: 12 }),
  before: fc.array(fc.array(fc.boolean(), { maxLength: 12 }), {
    maxLength: 4,
  }),
})
const row = (overrides = {}) => ({
  reaches: true,
  selected: true,
  finished: false,
  background: false,
  state: 'pass',
  duplicate: false,
  ...overrides,
})
const history = (rows, before = []) => ({
  copy: 17,
  repeatReaching: false,
  signals: /** @type {Array<{kind: string, index: number}>} */ ([]),
  rows,
  before,
})
const key = (index) => 'owner.mjs > history ' + index
const finished = (r) =>
  r.selected && r.finished && !r.background && r.state !== 'skip'
/** @type {Array<[string, ReturnType<typeof history>]>} */
const witnesses = [
  ...SIGNALS.map(
    (kind) =>
      /** @type {[string, ReturnType<typeof history>]} */ ([
        kind + ' is not a completion',
        {
          ...history([row(), row({ finished: true })]),
          signals: [{ kind, index: 0 }],
        },
      ]),
  ),
  [
    'repeated reaching keys',
    { ...history([row({ finished: true }), row()]), repeatReaching: true },
  ],
  ['partial first copy', history([row({ finished: true }), row()])],
  ['earlier copies', history([row(), row({ finished: true })], [[true]])],
  [
    'non-reaching selections',
    history([row({ reaches: false }), row()], [[true]]),
  ],
  [
    'duplicate completions',
    history([row({ finished: true, duplicate: true }), row()], [[true]]),
  ],
  ['skipped row', history([row({ finished: true, state: 'skip' }), row()])],
  [
    'background row',
    history([row({ finished: true, background: true }), row()]),
  ],
  [
    'failed completed test',
    history([row({ finished: true, state: 'fail' }), row()]),
  ],
  ['no tests completed', history([row(), row()])],
  ['empty selection', history([])],
]
const reached = (h) => {
  const selected = h.rows.filter((r) => r.selected)
  return [
    ...SIGNALS.map((kind) => [
      kind + ' is not a completion',
      h.signals.some((s) => s.kind === kind),
    ]),
    [
      'repeated reaching keys',
      h.repeatReaching && h.rows.some((r) => r.reaches),
    ],
    [
      'partial first copy',
      h.before.length === 0 &&
        selected.some(finished) &&
        selected.some((r) => !r.finished),
    ],
    [
      'earlier copies',
      h.before.some((copy) => copy.some(Boolean)) && selected.some(finished),
    ],
    [
      'non-reaching selections',
      h.rows.some((r, i) => !r.reaches && h.before.some((copy) => copy[i])),
    ],
    ['duplicate completions', selected.some((r) => finished(r) && r.duplicate)],
    ['skipped row', selected.some((r) => r.finished && r.state === 'skip')],
    ['background row', selected.some((r) => r.finished && r.background)],
    [
      'failed completed test',
      selected.some((r) => finished(r) && r.state === 'fail'),
    ],
    [
      'no tests completed',
      selected.length > 0 && !selected.some(finished) && h.before.length === 0,
    ],
    ['empty selection', h.rows.length === 0 && h.before.length === 0],
  ]
    .filter(([, entered]) => entered)
    .map(([name]) => name)
}

// Completion is a witness for each reaching identity, not a sum of rows.
// Duplicate rows and a previously run identity supply no extra progress.
function model(h) {
  const completed = h.rows.flatMap((r, i) =>
    finished(r) ? Array(r.duplicate ? 2 : 1).fill(key(i)) : [],
  )
  const reaching = h.rows.map((r, i) => ({ ...r, key: key(i), index: i }))
  return {
    completed,
    progress: {
      ran: reaching.filter(
        (r) =>
          r.reaches && (h.before.some((copy) => copy[r.index]) || finished(r)),
      ).length,
      of: reaching.filter((r) => r.reaches).length,
    },
  }
}

oracleProperty({
  id: 'oracle-gaps.plan.cut-progress',
  owns: [
    'oracle-gaps/plan.mjs#cutProgress',
    'oracle-gaps/plan.mjs#completedKeys',
  ],
  law: {
    statement:
      'For every completed-copy sequence followed by an interrupted copy, progress counts each reaching test witnessed by an earlier selection or a completed non-background, non-skipped row of the interrupted copy exactly once, after mapping copy keys to original identities.',
    authority:
      'README.md, Time limits: the timeout directive tells how many of its reaching tests ran. Capture-setup.mjs: a test row is written once the test has finished.',
    limits:
      'Up to twelve identities, four earlier copies, and complete cut-copy capture rows. The real CLI receiving probe checks transport; this property does not run or time the watchdog.',
  },
  histories: {
    arbitrary,
    fixedSeeds: [20261223],
    runs: 100,
    states: witnesses.map(([name]) => name),
    constructed: witnesses.map(([name, h]) => ({
      name,
      enters: [name],
      build: () => h,
    })),
  },
  model,
  driver: (h, observe) => {
    const prefix = 'copy-' + h.copy + '.mjs'
    const rows = [
      ...h.signals.map((s) => ({
        key: prefix + ' > history ' + s.index,
        [s.kind]: true,
      })),
      ...h.rows.flatMap((r, i) =>
        r.selected && r.finished
          ? Array.from({ length: r.duplicate ? 2 : 1 }, () => ({
              key: prefix + ' > history ' + i,
              state: r.state,
              background: r.background,
            }))
          : [],
      ),
    ]
    const completed = completedKeys(rows, (k) => k.replace(prefix, 'owner.mjs'))
    observe('result', {
      completed,
      progress: cutProgress(
        h.rows.flatMap((r, i) =>
          r.reaches ? Array(h.repeatReaching ? 2 : 1).fill(key(i)) : [],
        ),
        [
          ...h.before.map((copy) => ({
            keys: copy.flatMap((selected, i) => (selected ? [key(i)] : [])),
            completed: [],
          })),
          {
            keys: h.rows.flatMap((r, i) => (r.selected ? [key(i)] : [])),
            completed,
          },
        ],
      ),
    })
    for (const name of reached(h)) observe('reach', name)
  },
  check: (_h, trace, expected) =>
    differs(
      'result',
      LAW,
      trace.find((r) => r.checkpoint === 'result')?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: 'partial progress was dropped',
      history: { constructed: 'partial first copy' },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'result'
            ? {
                ...r,
                value: {
                  .../** @type {ReturnType<typeof model>} */ (r.value),
                  progress: { ran: 0, of: 2 },
                },
              }
            : r,
        ),
    },
    {
      name: 'unfinished tests were counted',
      history: { constructed: 'partial first copy' },
      law: LAW,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'result'
            ? {
                ...r,
                value: {
                  .../** @type {ReturnType<typeof model>} */ (r.value),
                  progress: { ran: 2, of: 2 },
                },
              }
            : r,
        ),
    },
  ],
})
