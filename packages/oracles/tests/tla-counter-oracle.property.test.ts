/**
 * The counter example owes the value specified by Counter.tla after every
 * operation. It owns createCounter, and its only expected-answer model is
 * the prepared TLA graph; no TypeScript reference counter computes answers.
 *
 * ```ts
 * counter.increment() // → 1 from the initial state
 * counter.increment() // → 2 after one increment
 * counter.increment() // → 0 after two increments
 * counter.reset() // → 0, including when already zero
 * ```
 *
 * For every sequence of increment and reset operations, the returned value
 * follows one path of Counter.tla. The authority is that independent finite
 * specification's Init and Next definitions, adopted for the native-model
 * prototype by Kyle Mathews (GitHub KyleAMathews), 2026-12-23.
 *
 * Histories vary operations and lengths. A constructed history wraps around
 * and resets zero. The driver records each production return value; the
 * TLA adapter projects count from specification states, predicts from the
 * plan alone, and compares the values at the same numbered checkpoints.
 * A calibration changes a returned count to a value the model never permits.
 *
 * Limits: up to twelve operations; a finite model of three counter states.
 * Preparation has a five-second budget and happens once per file load.
 */
import fc from 'fast-check'
import { oracleProperty } from '../src/index.js'
import { tlaModel } from '../src/tla.js'
import { createCounter } from './fixtures/tla-model/counter-under-test.js'

type Action = `Increment` | `Reset`

const counterModel = await tlaModel({
  file: new URL(`./fixtures/tla-model/Counter.tla`, import.meta.url),
  limits: { timeoutMs: 5000, maxStates: 3, maxTransitions: 6 },
  actions: (history: ReadonlyArray<Action>) => history,
  checkpoint: (_action, index) => `counter ${index}`,
  project: (state) => Number(state.count),
  law: `counter follows TLA`,
})

oracleProperty({
  id: `tla-counter.follows-model`,
  owns: [`tests/fixtures/tla-model/counter-under-test.ts#createCounter`],
  law: {
    statement: `For every increment/reset history, createCounter returns the count specified by a path of Counter.tla after each operation.`,
    authority: `tests/fixtures/tla-model/Counter.tla Init/Next; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: use a native TLA model for the prototype.`,
    limits: `At most twelve operations; three model states.`,
  },
  histories: {
    arbitrary: fc.array(fc.constantFrom<Action>(`Increment`, `Reset`), {
      maxLength: 12,
    }),
    runs: 100,
    fixedSeeds: [20261223],
    states: [`wrap and reset`],
    constructed: [
      {
        name: `wrap and reset`,
        enters: [`wrap and reset`],
        build: (): Array<Action> => [
          `Increment`,
          `Increment`,
          `Increment`,
          `Reset`,
        ],
      },
    ],
  },
  model: counterModel.predict,
  reached: (history) =>
    history.join(`,`).includes(`Increment,Increment,Increment,Reset`)
      ? [`wrap and reset`]
      : [],
  driver: (history, observe) => {
    const counter = createCounter()
    history.forEach((action, index) => {
      let value: unknown
      try {
        value = action === `Increment` ? counter.increment() : counter.reset()
      } catch (error) {
        value = error
      }
      observe(`counter ${index}`, value)
    })
  },
  check: counterModel.check,
  calibrations: [
    {
      name: `an impossible counter value`,
      law: `counter follows TLA`,
      history: { constructed: `wrap and reset` },
      corrupt: (trace) =>
        trace.map((entry, at) => (at === 0 ? { ...entry, value: 99 } : entry)),
    },
  ],
})
