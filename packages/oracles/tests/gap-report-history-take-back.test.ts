// A failing history is filed whole and replayed by its history (register M
// 2026-11-16, "Replay by history"). Filing writes it as text, so the history
// that comes back is a copy: every array and object is a new one. The gap
// oracle's arbitrary must take such a copy back (`canShrinkWithoutContext`),
// or the framework refuses it as a fixed or constructed history (#185). A
// drawn constant that `fc.constant` holds by reference, such as an empty
// `faults` or `laterSteps`, came back as a new `[]` and was refused, which is
// why the captured history of seed -880625410 could not be kept (2e739873).
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { histories } from '../oracle-gaps/gap-report-model-oracle.mjs'

const copies = {
  json: (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown,
  structuredClone: (value: unknown) => structuredClone(value),
}

describe(`a filed gap history is taken back`, () => {
  for (const [how, copy] of Object.entries(copies))
    test(`a drawn history, copied through ${how}, is taken back`, () => {
      const drawn = fc.sample(histories, { numRuns: 200, seed: 20261202 })
      const refused = drawn.filter(
        (history) => !histories.canShrinkWithoutContext(copy(history)),
      )
      expect(refused.length).toBe(0)
    })
})
