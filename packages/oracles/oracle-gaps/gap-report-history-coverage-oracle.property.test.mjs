/**
 * This oracle owns the history recorder's attribution of real entries, finite
 * input cases and branch outcomes to a test, its histories and driver phases.
 * The checkpoint is the captured row after the last history has closed.
 *
 * ```js
 * capture.entry('a.ts', 7, []) // → no credit outside a history
 * capture.phase('action', run) // → only entries during this action
 * capture.finish() // → counts and first reaching draw, split by phase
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
 * Child processes and the source transform have separate boundaries.
 */
import fc from 'fast-check'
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
        })
        capture.entry(`a.ts`, 71, []) // judge
        if (index === 0) {
          control.abort()
          capture.phase('action', () => capture.site(17))
        }
        return { verdict: pass }
      },
      index === 0 ? control.signal : undefined,
    )
    outcomes.push(result.verdict.kind)
  }
  for (const release of late) release()
  await Promise.resolve()
  return { outside, outcomes, ...capture.finish(), next: capture.finish() }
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
    states: values,
    constructed: values.map((value) => ({
      name: value,
      enters: [value],
      build: () => [
        [{ phase: `action`, start: 7, value, repeats: 2 }],
        [{ phase: `observation`, start: 71, value, repeats: 1 }],
      ],
    })),
  },
  reached: (plan) => plan.flat().map((c) => c.value),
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
