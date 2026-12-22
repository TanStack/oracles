/**
 * This oracle owns the history recorder's attribution of real entries, finite
 * input cases and branch outcomes to a test, its histories and driver phases.
 * The checkpoint is the captured row after the last history has closed.
 *
 * ```js
 * capture.entry('a.ts', 7, []) // → no credit outside a history
 * capture.phase('action', run) // → only entries during this action
 * capture.finish(meta) // → counts and first reaching draw, split by phase
 * ```
 *
 * Two methods can share a name. An observation can read one method after an
 * action calls the other three times. Neither those reads nor a task that
 * outlived its history supplies an action witness.
 *
 * For every sequence of scoped calls, the count, number of distinct histories
 * and first draw of each fact belong to its exact site and phase. Input
 * evidence reads only data properties. See the history coverage contract in
 * docs/reference/gap-check-and-replay.md.
 *
 * The model enumerates the events owed by each planned call, then groups
 * equal facts after the run. The driver interleaves phases across an await,
 * keeps a late task and offers objects that would throw on inspection.
 * Labeled resolver and check calls remain outside the driver. An aborted
 * draw cannot initialize the following test's row. Each supported phase is
 * required by construction. Replaced inspection builtins must not observe
 * coverage calls or change the user result. Child processes and source transforms have
 * separate boundaries.
 */
import fc from 'fast-check'
import { types } from 'node:util'
import { differs, oracleProperty, pass } from '../src/index.js'
import { createCoverage } from './history-coverage.mjs'

const phases = [
  `driver`,
  `action`,
  `observation`,
  `setup`,
  `cleanup`,
  `continuation`,
]
const values = [
  `true`,
  `false`,
  `absent`,
  `undefined`,
  `accessor`,
  `proxy`,
  `other`,
  `literal`,
  `null`,
  `object`,
  `missing`,
  `scalar`,
]
const call = fc.record({
  start: fc.constantFrom(7, 71),
  phase: fc.constantFrom(...phases),
  value: fc.constantFrom(...values),
  repeats: fc.integer({ min: 1, max: 3 }),
})

// Two tests can await one another in a worker. A test's row belongs to its
// async scope, rather than whichever test happened to finish first. A
// controlled barrier makes every history live before either one finishes.
const overlapping = fc.array(
  fc.record({
    phase: fc.constantFrom(...phases),
    repeats: fc.integer({ min: 1, max: 3 }),
  }),
  { minLength: 2, maxLength: 4 },
)
const unitOf = (index) => ({
  property: `p${index % 2}`,
  source: 'generated',
  unit: `unit ${Math.floor(index / 2)}`,
  seed: 300 + index,
})
const overlapModel = (plan) =>
  plan.map(({ phase, repeats }, index) => ({
    ...unitOf(index),
    histories: 1,
    loaded: [],
    events: [
      {
        kind: 'entry',
        body: `a.ts:${index}`,
        phase,
        hits: repeats,
        histories: 1,
        witness: index,
        witnessSeed: 300 + index,
      },
    ],
  }))

oracleProperty({
  id: 'oracle-gaps.history-coverage-overlap',
  owns: ['oracle-gaps/history-coverage.mjs#createCoverage'],
  law: {
    statement:
      'For every sequence of scoped calls, only events in the active driver contribute to that test and history, even when tests overlap.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage: a history belongs to one property, source, unit and draw.',
    limits:
      'Two to four in-process test scopes with a controlled barrier and one ordinary history each.',
  },
  histories: {
    arbitrary: overlapping,
    runs: 25,
    fixedSeeds: [20261221],
    bases: 1,
    states: ['overlap', 'shared property'],
    constructed: [
      {
        name: 'shared property',
        enters: ['overlap', 'shared property'],
        build: () =>
          Array.from({ length: 4 }, () => ({ phase: 'action', repeats: 1 })),
      },
      {
        name: 'overlap',
        enters: ['overlap'],
        build: () => [
          { phase: 'action', repeats: 2 },
          { phase: 'observation', repeats: 1 },
        ],
      },
    ],
  },
  reached: (plan) => [
    'overlap',
    ...(plan.length >= 3 ? ['shared property'] : []),
  ],
  model: overlapModel,
  async driver(plan, observe) {
    const capture = createCoverage({})
    let arrived = 0
    let release
    const barrier = new Promise((resolve) => {
      release = resolve
    })
    try {
      const rows = await Promise.all(
        plan.map(({ phase, repeats }, index) => {
          const run = async () => {
            await capture.history({ ...unitOf(index), index }, async () => {
              await capture.phase('driver', async () => {
                if (++arrived === plan.length) release()
                await barrier
                capture.phase(phase, () => {
                  for (let n = 0; n < repeats; n++)
                    capture.entry('a.ts', index, [])
                })
              })
            })
            return capture.finish(unitOf(index))
          }
          return run()
        }),
      )
      observe('overlap', rows)
    } catch (error) {
      observe('overlap', { error: error.name, message: error.message })
    }
  },
  check: (_, trace, expected) =>
    differs('overlap', 'test attribution', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'exchange test rows',
      law: 'test attribution',
      history: { constructed: 'overlap' },
      corrupt: ([row]) => [{ ...row, value: [...row.value].reverse() }],
    },
  ],
})
const arbitrary = fc.array(fc.array(call, { maxLength: 5 }), {
  minLength: 1,
  maxLength: 5,
})
const fields = [
  {
    index: 0,
    path: [`enabled`],
    values: [`true`, `false`, `undefined`, 'null', '"label"'],
  },
]
const meta = {
  property: `reads`,
  source: `generated`,
  unit: `random`,
  seed: 329,
}
const settings = {
  true: { enabled: true },
  false: { enabled: false },
  absent: {},
  undefined: { enabled: undefined },
  accessor: {
    get enabled() {
      throw Error(`read a getter`)
    },
  },
  proxy: new Proxy(
    {},
    {
      getOwnPropertyDescriptor() {
        throw Error(`inspected a proxy`)
      },
    },
  ),
  literal: { enabled: 'label' },
  null: { enabled: null },
  object: { enabled: {} },
  missing: null,
  scalar: 0,
  other: { enabled: `private data` },
}

async function driver(plan, observe) {
  try {
    observe('capture', await collect(plan))
  } catch (error) {
    observe('capture', { error: error.name })
  }
}

async function collect(plan) {
  const capture = createCoverage({ 'a.ts:7': fields, 'a.ts:71': fields })
  capture.entry(`a.ts`, -1, [])
  capture.entry(`a.ts`, 7, [])
  // Unscoped sites are still part of the mutation check, never part
  // of a history. A phase outside the driver must preserve the call.
  capture.site(17)
  const outside = capture.phase('setup', () => 17)
  const outcomes = []
  const late = []
  for (const [index, calls] of plan.entries()) {
    const control = new AbortController()
    const result = await capture.history(
      { ...meta, index, seed: meta.seed + index },
      async () => {
        capture.entry(`a.ts`, 7, []) // resolver
        capture.phase('action', () => capture.entry('outside.ts', 1, []))
        await capture.phase(`driver`, async () => {
          for (const release of late.splice(0)) release()
          for (const { start, phase, value, repeats } of calls) {
            await capture.phase(phase, async () => {
              await Promise.resolve()
              for (let i = 0; i < repeats; i++) {
                capture.entry(`a.ts`, start, [settings[value]])
                capture.site(start)
                capture.outcome(start, value === `true`)
              }
              late.push(await defer(capture))
            })
          }
          capture.checkpoint(`end`)
          if (index === 0) {
            control.abort()
            capture.phase('action', () => capture.site(17))
          }
        })
        capture.entry(`a.ts`, 71, []) // judge
        capture.phase('action', () => capture.entry('outside.ts', 2, []))
        return { verdict: pass }
      },
      index === 0 ? control.signal : undefined,
    )
    outcomes.push(result.verdict.kind)
  }
  for (const release of late) release()
  await Promise.resolve()
  const recorded = capture.finish(meta)
  const aborted = new AbortController()
  aborted.abort()
  const refusedResults = []
  refusedResults.push(
    await capture.history(
      { ...meta, property: 'late', index: 99 },
      async () => {
        capture.phase('driver', () => capture.site(17))
        return 99
      },
      aborted.signal,
    ),
  )
  refusedResults.push(
    await capture.history({ ...meta, index: 100 }, async () => {
      capture.phase('driver', () => capture.site(17))
      return 100
    }),
  )
  const following = { ...meta, property: 'following' }
  await capture.history({ ...following, index: 0 }, async () => {
    await capture.phase('driver', async () => {
      capture.site(1)
      // Refused scopes must not borrow the caller's live driver frame.
      for (const [location, signal] of [
        [{ ...meta, index: 101 }, undefined],
        [{ ...meta, property: 'late', index: 99 }, aborted.signal],
      ])
        refusedResults.push(
          await capture.history(
            location,
            () => {
              capture.phase('action', () => capture.site(17))
              return location.index
            },
            signal,
          ),
        )
    })
  })
  const closing = { ...meta, property: 'closing' }
  let closedRow
  await capture.history({ ...closing, index: 0 }, () => {
    capture.phase('driver', () => {
      capture.site(2)
      closedRow = capture.finish(closing)
      capture.site(2)
    })
  })
  return {
    outside,
    outcomes,
    ...recorded,
    next: capture.finish(meta),
    aborted: capture.finish({ ...meta, property: 'late' }),
    following: capture.finish(following),
    refusedResults,
    closedRow,
  }
}

// The callback runs with the async context where it was created, even
// if another draw is the one that releases it.
function defer(capture) {
  let release
  const trigger = new Promise((resolve) => {
    release = resolve
  })
  trigger.then(() => capture.entry(`a.ts`, 7, [settings.true]))
  return release
}

function model(plan) {
  const expected = []
  const record = (event, index, n) => {
    const key = JSON.stringify(event)
    expected.push({ key, index, n, event })
  }
  for (const [index, calls] of plan.entries()) {
    for (const { start, phase, value, repeats } of calls) {
      const body = `a.ts:${start}`
      const arg =
        {
          accessor: 'unknown',
          proxy: 'unknown',
          object: 'unknown',
          missing: 'unknown',
          scalar: 'unknown',
          literal: '"label"',
        }[value] ?? value
      record({ kind: `entry`, body, phase }, index, repeats)
      record(
        {
          kind: `argument`,
          body,
          index: 0,
          path: [`enabled`],
          value: arg,
          phase,
        },
        index,
        repeats,
      )
      record({ kind: `site`, site: start, phase }, index, repeats)
      record(
        { kind: `branch`, site: start, value: value === `true`, phase },
        index,
        repeats,
      )
    }
    record({ kind: `checkpoint`, checkpoint: `end`, phase: `driver` }, index, 1)
  }
  const events = [...new Set(expected.map((e) => e.key))].map((key) => {
    const rows = expected.filter((e) => e.key === key)
    return {
      ...rows[0].event,
      hits: rows.reduce((s, r) => s + r.n, 0),
      histories: new Set(rows.map((r) => r.index)).size,
      witness: rows[0].index,
      witnessSeed: meta.seed + rows[0].index,
    }
  })
  return {
    outside: 17,
    outcomes: plan.map(() => 'pass'),
    ...meta,
    histories: plan.length,
    loaded: [`a.ts`],
    events,
    next: { histories: 0, loaded: ['a.ts'], events: [] },
    aborted: { histories: 0, loaded: ['a.ts'], events: [] },
    following: {
      ...meta,
      property: 'following',
      histories: 1,
      loaded: ['a.ts'],
      events: [
        {
          kind: 'site',
          site: 1,
          phase: 'driver',
          hits: 1,
          histories: 1,
          witness: 0,
          witnessSeed: meta.seed,
        },
      ],
    },
    refusedResults: [99, 100, 101, 99],
    closedRow: {
      ...meta,
      property: 'closing',
      histories: 1,
      loaded: ['a.ts'],
      events: [
        {
          kind: 'site',
          site: 2,
          phase: 'driver',
          hits: 1,
          histories: 1,
          witness: 0,
          witnessSeed: meta.seed,
        },
      ],
    },
  }
}

oracleProperty({
  id: `oracle-gaps.history-coverage`,
  owns: [`oracle-gaps/history-coverage.mjs`],
  // Never inspect inputs for work that cannot give the driver a witness.
  work: { ratio: 1 },
  law: {
    statement: `For every sequence of scoped calls, only events in the active driver's phase contribute to that history's counts and witnesses.`,
    authority: `docs/reference/gap-check-and-replay.md, History coverage`,
    limits: `In-process histories, one unit per test, Boolean options held in own data fields. The caller supplies case paths and declaration offsets.`,
  },
  histories: {
    arbitrary,
    runs: 50,
    fixedSeeds: [7342],
    bases: 1,
    states: [...values, ...phases.map((p) => `phase ${p}`)],
    constructed: [
      ...values.map((value) => ({
        name: value,
        enters: [value],
        build: () => [
          [{ phase: `action`, start: 7, value, repeats: 2 }],
          [{ phase: `observation`, start: 71, value, repeats: 1 }],
        ],
      })),
      ...phases.map((phase) => ({
        name: `phase ${phase}`,
        enters: [`phase ${phase}`],
        build: () => [[{ phase, start: 7, value: 'true', repeats: 2 }]],
      })),
    ],
  },
  reached: (plan) => plan.flat().flatMap((c) => [c.value, `phase ${c.phase}`]),
  model,
  driver,
  check: (_, trace, expected) =>
    differs(`capture`, `attribution`, trace[0].value, expected) ?? pass,
  calibrations: [
    {
      name: `lose the action`,
      history: { constructed: `true` },
      law: `attribution`,
      corrupt: (trace) =>
        trace.map(({ checkpoint, value }) => ({
          checkpoint,
          value: {
            ...value,
            events: value.events.filter((e) => e.phase !== `action`),
          },
        })),
    },
  ],
})

// Builtin spies around the user's call must see only the user's work. Each
// replacement is restored before observations or framework cleanup execute.
const builtinTargets = [
  [Object, 'getOwnPropertyDescriptor'],
  [Object, 'hasOwn'],
  [JSON, 'stringify'],
  [globalThis, 'String'],
  [types, 'isProxy'],
  [Array.prototype, 'includes'],
]
const builtinHistories = builtinTargets.flatMap((_, target) =>
  [false, true].flatMap((throws) =>
    [true, 'label'].map((value) => ({ target, throws, value })),
  ),
)
oracleProperty({
  id: 'oracle-gaps.history-coverage-builtins',
  owns: ['oracle-gaps/history-coverage.mjs#createCoverage'],
  law: {
    statement:
      'For every recorded finite field, coverage capture preserves the user call and does not invoke replacements of the builtins used to inspect or classify its value.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage clean-pass evidence; capture-setup.mjs documented builtin-spy isolation contract.',
    limits:
      'Descriptor, own-field, JSON, String, proxy and array-membership builtins replaced only around a Boolean or string field call; user getters/proxies are judged by the main recorder law.',
  },
  histories: { enumerated: builtinHistories },
  model: ({ value }) => ({
    calls: 0,
    returned: 'ok',
    values: [value === true ? 'true' : '"label"'],
  }),
  async driver({ target, throws, value }, observe) {
    const capture = createCoverage({
      'a.ts:0': [{ index: 0, path: ['enabled'], values: ['true', '"label"'] }],
    })
    const [owner, key] = builtinTargets[target]
    const original = owner[key]
    let calls = 0,
      returned
    const location = { property: 'builtins', unit: 'case', seed: 17 }
    await capture.history({ ...location, index: 0 }, () =>
      capture.phase('driver', () => {
        const replacement = function (...args) {
          calls++
          if (throws) throw new Error('user builtin replacement')
          return Reflect.apply(original, this, args)
        }
        // The outer gap harness formats comparison operands with String.
        // Isolate that observer's conversions, preserving the subject's real
        // comparison, hits and mutation choice. Argument evaluation and the
        // recorder's own String call remain under the replacement.
        const runtime = globalThis.__oracleGaps
        const compare = key === 'String' ? runtime?.cmp : undefined
        if (compare)
          runtime.cmp = function (...args) {
            owner[key] = original
            try {
              return Reflect.apply(compare, this, args)
            } finally {
              owner[key] = replacement
            }
          }
        owner[key] = replacement
        try {
          capture.entry('a.ts', 0, [{ enabled: value }])
          returned = 'ok'
        } catch (error) {
          returned = error.message
        } finally {
          owner[key] = original
          if (compare) runtime.cmp = compare
        }
      }),
    )
    observe('builtins', {
      calls,
      returned,
      values: capture
        .finish(location)
        .events.filter((event) => event.kind === 'argument')
        .map((event) => event.value),
    })
  },
  check: (_, trace, expected) =>
    differs('builtins', 'call parity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'one capture call reaches a spy',
      law: 'call parity',
      history: { enumerated: 0 },
      corrupt: ([row]) => [{ ...row, value: { ...row.value, calls: 1 } }],
    },
  ],
})
