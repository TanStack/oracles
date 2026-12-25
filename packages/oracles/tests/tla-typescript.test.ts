import { expect, it } from 'vitest'
import { tlaModel } from '../src/tla.js'

// One integration check exercises the real compiler and worker. Graph decisions
// are owned by the preparation/path oracles, which run without recompiling TS.
it(`uses a .tla.ts specification as the expected-answer model`, async () => {
  const model = await tlaModel({
    file: new URL(`./fixtures/tla-model/counter.tla.ts`, import.meta.url),
    limits: { timeoutMs: 5000, maxStates: 3, maxTransitions: 6 },
    actions: (plan: ReadonlyArray<string>) => plan,
    checkpoint: (_action, at) => `step ${at}`,
    project: (state) => Number(state.count),
    law: `counter`,
  })
  const plan = [`increment`, `increment`, `increment`]
  const expected = model.predict(plan)
  const trace = [1, 2, 0].map((value, at) => ({
    checkpoint: `step ${at}`,
    value,
  }))
  expect(model.check(plan, trace, expected)).toEqual({ kind: `pass` })
  expect(
    model.check(plan, [{ checkpoint: `step 0`, value: 2 }], expected),
  ).toMatchObject({ kind: `violation`, checkpoint: `step 0`, law: `counter` })
  expect(model.statistics.states).toBe(3)
}, 10_000)
