/**
 * A history records only its bound probes while open. A bound call after
 * settlement owes one late report; outside-history and unbound calls owe
 * nothing. This oracle owns createProbeWindow's initially open, empty record
 * and recordProbe's record update and late signal.
 *
 * ```ts
 * recordProbe(openWindow, 'bound', true) // → reached and entered, no late report
 * recordProbe(closedWindow, 'bound', true) // → one late report, unchanged record
 * recordProbe(closedWindow, 'unbound', true) // → no effect or report
 * ```
 * For every call, an open bound probe joins the reached set and a truthy
 * condition joins the entered set. Every closed bound call signals a late
 * report without changing either set. Calls outside a history or outside
 * its bound set have no effect. Authority: Decisions by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-18 and 2026-12-22: judge bound probes only,
 * compare records as sets, and report every late bound call outside production.
 *
 * The model selects the prefix's bound calls before its first close, then
 * predicts set membership and each call's late obligation from that prefix.
 * The driver calls the actual helper and observes both sets after every call.
 * Histories vary repeated calls, name order and settlement between calls.
 * Suppressing the late signal calibrates the check. Limits: eight calls,
 * three names and eight condition witnesses. AsyncLocalStorage and the native
 * Promise reporting adapter retain their separate real Vitest witnesses.
 */
import fc from 'fast-check'
import { pass, violation } from '../dist/esm/index.js'
import { oracleProperty } from '../dist/esm/oracle-property.js'
import { createProbeWindow, recordProbe } from '../src/probe-window.js'

type Call = { name: string; condition: unknown; close: boolean }
type History = {
  present: boolean
  open: boolean
  bound: Array<string> | undefined
  calls: Array<Call>
}
type Frame = { late: boolean; reached: Array<string>; entered: Array<string> }
const names = fc.constantFrom(`a`, `b`, `other`)
const arbitrary = fc.record({
  present: fc.boolean(),
  open: fc.boolean(),
  bound: fc.option(fc.array(names, { maxLength: 3 }), { nil: undefined }),
  calls: fc.array(
    fc.record({
      name: names,
      condition: fc.constantFrom(
        undefined,
        null,
        false,
        true,
        0,
        1,
        ``,
        `entered`,
      ),
      close: fc.boolean(),
    }),
    { maxLength: 8 },
  ),
})
const openAt = (history: History, index: number) =>
  history.open && !history.calls.slice(0, index + 1).some((call) => call.close)
const selected = (history: History, index: number) =>
  history.present && (history.bound ?? []).includes(history.calls[index]!.name)
const example = (changes: Partial<History>): History => ({
  present: true,
  open: true,
  bound: [`a`],
  calls: [{ name: `a`, condition: true, close: false }],
  ...changes,
})
const frames = (history: History): Array<Frame> =>
  history.calls.map((_call, index) => {
    const records = history.calls
      .slice(0, index + 1)
      .filter((_value, at) => selected(history, at) && openAt(history, at))
    return {
      late: selected(history, index) && !openAt(history, index),
      reached: [...new Set(records.map((call) => call.name))].sort(),
      entered: [
        ...new Set(
          records
            .filter((call) => Boolean(call.condition))
            .map((call) => call.name),
        ),
      ].sort(),
    }
  })
const model = (history: History) => [
  history.present
    ? {
        bound: [...new Set(history.bound ?? [])].sort(),
        open: true,
        reached: [],
        entered: [],
      }
    : null,
  ...frames(history),
]
oracleProperty({
  id: `self-oracle.probe-window`,
  law: {
    statement: `For every probe call, each new window is open with empty records and the supplied bindings, only open bound calls update reached/entered sets, only closed bound calls signal a late report, and other calls have no effect.`,
    authority: `Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-18 and 2026-12-22: judge bound probes only, compare records as sets and report every late bound call outside production.`,
    limits: `Eight calls, three names and eight condition witnesses; the framework receiving oracle judges AsyncLocalStorage and native Promise reporting.`,
  },
  histories: {
    arbitrary,
    runs: 100,
    fixedSeeds: [20261222],
    states: [`outside`, `unbound`, `recorded`, `late`, `settled`],
    constructed: [
      {
        name: `outside`,
        enters: [`outside`],
        build: () => example({ present: false }),
      },
      {
        name: `unbound`,
        enters: [`unbound`],
        build: () => example({ bound: [] }),
      },
      { name: `recorded`, enters: [`recorded`], build: () => example({}) },
      { name: `late`, enters: [`late`], build: () => example({ open: false }) },
      {
        name: `settled`,
        enters: [`settled`, `recorded`, `late`],
        build: () =>
          example({
            calls: [
              { name: `a`, condition: false, close: false },
              { name: `a`, condition: true, close: true },
            ],
          }),
      },
    ],
  },
  model,
  reached: (history) => [
    ...(!history.present ? [`outside`] : []),
    ...(history.present &&
    history.calls.some((_call, at) => !selected(history, at))
      ? [`unbound`]
      : []),
    ...(history.calls.some(
      (_call, at) => selected(history, at) && openAt(history, at),
    )
      ? [`recorded`]
      : []),
    ...(history.calls.some(
      (_call, at) => selected(history, at) && !openAt(history, at),
    )
      ? [`late`]
      : []),
    ...(history.open &&
    history.calls.some(
      (call, at) => at > 0 && call.close && openAt(history, at - 1),
    )
      ? [`settled`]
      : []),
  ],
  driver: (history, observe) => {
    try {
      const window = history.present
        ? createProbeWindow(history.bound)
        : undefined
      observe(
        `created`,
        window
          ? {
              bound: [...window.bound].sort(),
              open: window.open,
              reached: [...window.reached].sort(),
              entered: [...window.entered].sort(),
            }
          : null,
      )
      if (window) window.open = history.open
      for (const call of history.calls) {
        if (window && call.close) window.open = false
        const late = recordProbe(window, call.name, call.condition)
        observe(`call`, {
          late,
          reached: [...(window?.reached ?? [])].sort(),
          entered: [...(window?.entered ?? [])].sort(),
        })
      }
    } catch (error) {
      observe(`error`, String(error))
    }
  },
  check: (_history, trace, expected) =>
    JSON.stringify(trace.map(({ value }) => value)) === JSON.stringify(expected)
      ? pass
      : violation(
          `call`,
          `probe record or late obligation differed`,
          `probe scope`,
          { actual: trace, expected },
        ),
  calibrations: [
    {
      name: `reject a missing late obligation`,
      history: { constructed: `late` },
      law: `probe scope`,
      corrupt: (trace) => {
        const altered = structuredClone([...trace])
        ;(altered[1]!.value as Frame).late = false
        return altered
      },
    },
  ],
  owns: [`src/probe-window.ts`],
})
