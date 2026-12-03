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

// `histories` maps the drawn record forward (`mapper`) and a history back
// (`unmapper`), as fast-check's map arbitrary keeps them. A history taken back
// must be the filed one: mapped forward again, it equals the copy. An
// unmapper that sent every copy to some other drawable history would pass
// `canShrinkWithoutContext` and shrink from a history that was never filed.
const map = histories as unknown as {
  mapper?: (record: unknown) => unknown
  unmapper?: (history: unknown) => unknown
}

describe(`a filed gap history is taken back`, () => {
  for (const [how, copy] of Object.entries(copies)) {
    const drawn = fc.sample(histories, { numRuns: 200, seed: 20261202 })
    test(`a drawn history, copied through ${how}, is taken back`, () => {
      const refused = drawn.filter(
        (history) => !histories.canShrinkWithoutContext(copy(history)),
      )
      expect(refused).toEqual([])
    })
    test(`a drawn history, copied through ${how}, comes back as itself`, () => {
      if (
        typeof map.mapper !== `function` ||
        typeof map.unmapper !== `function`
      )
        throw new Error(
          `fast-check's map arbitrary no longer keeps its mapper and unmapper, so this test cannot take a history back`,
        )
      for (const history of drawn) {
        const filed = copy(history)
        expect(map.mapper(map.unmapper(filed))).toEqual(filed)
      }
    })
  }
})
