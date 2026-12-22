/**
 * A driver may label a callback so the gap report attributes work to the
 * correct history and phase. The label cannot change how often the callback
 * runs, the answer it returns or the error that escapes.
 *
 * ```ts
 * oraclePhase('action', () => item) // → the same item
 * oraclePhase('cleanup', () => undefined) // → undefined, after one call
 * oraclePhase('observation', () => pending) // → the same promise
 * ```
 *
 * Falling back to the callback when a hook returns undefined would run
 * setup or cleanup twice. For every history and phase the callback runs
 * once, preserving the result or throw. When enabled, the history hook
 * receives the history's own location and abort signal. Only the driver
 * runs in the driver phase. Decision by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-21, per-history coverage and phase attribution.
 *
 * The model predicts the events from the selected labels. The driver runs
 * the same history boundary the framework uses with an identity-preserving
 * receiver, observing call order, hook arguments and object identity.
 * The runner owns attribution of hits and selection of ordinary histories.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { oraclePhase, runHistory } from '../src/oracle-history'

const phases = [
  `setup`,
  `action`,
  `observation`,
  `continuation`,
  `cleanup`,
] as const
const outcomes = [`value`, `undefined`, `throw`, `promise`] as const
const cases = phases.flatMap((phase) =>
  outcomes.flatMap((outcome) =>
    [true, false].map((enabled) => ({ phase, outcome, enabled })),
  ),
)
const location = (index: number) => ({
  property: `read`,
  source: `enumerated` as const,
  unit: `case ${index}`,
  index,
})

oracleProperty({
  id: `self-oracle.history-coverage`,
  owns: [`src/oracle-history.ts`],
  law: {
    statement: `Every history keeps its location and signal. A phase runs the callback once inside the driver and preserves its answer or throw with or without a coverage hook.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, per-history coverage and phase attribution.`,
    limits: `The history boundary, all explicit phases and an identity-preserving hook. The runner owns attribution of hits.`,
  },
  histories: {
    arbitrary: fc.integer({ min: 0, max: cases.length - 1 }),
    runs: 100,
    fixedSeeds: [20261221],
    bases: 1,
    constructed: cases.map(({ phase, outcome, enabled }, index) => ({
      name: `${phase} ${outcome} ${enabled ? 'on' : 'off'}`,
      build: () => index,
      enters: [],
    })),
  },
  model(index) {
    const { phase, enabled, outcome } = cases[index]!
    return {
      events: enabled
        ? [
            location(index),
            true,
            `start`,
            `driver`,
            `input`,
            phase,
            `call`,
            `end`,
          ]
        : [`start`, `input`, `call`, `end`],
      threw: outcome === `throw`,
      same: true,
      passed: true,
    }
  },
  async driver(index, observe) {
    const { phase, enabled, outcome } = cases[index]!
    const historyHook = globalThis.__oracleHistory
    const phaseHook = globalThis.__oraclePhase
    const events: Array<unknown> = []
    const signal = new AbortController().signal
    const item = {}
    const result =
      outcome === `promise`
        ? Promise.resolve(item)
        : outcome === `undefined`
          ? undefined
          : item
    const run = () => {
      events.push(`call`)
      if (outcome === `throw`) throw item
      return result
    }
    globalThis.__oracleHistory = enabled
      ? (meta, execute, supplied) => {
          events.push(meta, signal === supplied)
          return execute()
        }
      : undefined
    globalThis.__oraclePhase = enabled
      ? (name, execute) => {
          events.push(name)
          return execute()
        }
      : undefined
    let threw = false
    let same = false
    let passed = false
    const answer = { verdict: pass, reached: new Set<string>() }
    try {
      const value = await runHistory(
        location(index),
        signal,
        async (input: string) => {
          events.push(input)
          try {
            const actual = oraclePhase(phase, run)
            same = actual === result
            await actual
          } catch (error) {
            threw = true
            same = error === item
          }
        },
        async (drive) => {
          events.push(`start`)
          await drive(`input`)
          events.push(`end`)
          return answer
        },
      )
      passed = value === answer
    } catch {
      events.push(`unexpected error`)
    } finally {
      globalThis.__oraclePhase = phaseHook
      globalThis.__oracleHistory = historyHook
    }
    observe(`execution`, { events, threw, same, passed })
  },
  check(_plan, trace, expected) {
    return (
      differs(`execution`, `attribution`, trace[0]?.value, expected) ?? pass
    )
  },
  calibrations: [
    {
      name: `a phase ran the callback twice`,
      law: `attribution`,
      history: { constructed: `setup value on` },
      corrupt: ([result]) => [
        {
          ...result!,
          value: {
            ...(result!.value as object),
            events: [`setup`, `call`, `call`],
          },
        },
      ],
    },
  ],
})
