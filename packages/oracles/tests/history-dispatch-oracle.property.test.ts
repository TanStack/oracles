/**
 * This oracle owns ordinary-history dispatch in oracleProperty. It checks
 * source, unit, draw and replay coordinates at the history hook, while
 * calibration, determinism, shrinking and path replays supply no histories.
 *
 * ```ts
 * oracleProperty(generated) // → one capture for each ordinary draw
 * oracleProperty(withDrawnBases) // → later bases carry the run's random seed
 * oracleProperty(replayed) // → no ordinary-history evidence
 * ```
 *
 * A constructed fixed-seed unit can draw later bases from the random
 * stream. Its first later draw already belongs to that stream. For every
 * ordinary history the hook receives its own property, source, unit, index,
 * signal and replay coordinates. The History coverage contract in
 * docs/reference/gap-check-and-replay.md and the per-history decision by
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-21, supply this promise.
 *
 * A controlled registrar collects the real property constructor's tests
 * as callbacks, then executes them without starting another Vitest. The
 * model counts the histories from the source specification. Its subject
 * name abstracts the generated unique property id, checked for equality
 * at the hook. Control captures are recorded separately and must be empty.
 * A constructed history that misses reach closes generation too. A shrink
 * that changes a law failure into missed reach must keep the first failure,
 * as the framework self-oracle's adopted shrink law requires.
 * The built framework judges the source framework, so a broken source
 * constructor becomes an observation instead of breaking its own judge.
 * Real Vitest collection and worker delivery need the integration witness.
 */
import fc from 'fast-check'
import { vi } from 'vitest'
import {
  differs,
  oracleProperty,
  pass,
  violation,
} from '../dist/esm/oracle-property.js'
import { oracleProperty as subjectProperty } from '../src/oracle-property'
import {
  installOracleSettings,
  oracleSettings,
  replayConfig,
} from '../src/oracle-environment'
import type { HistoryLocation } from '../src/oracle-history'
import type * as Vitest from 'vitest'

type Registered = {
  name: string
  skipped: boolean
  run: (context: unknown) => Promise<void>
}
const registrar = vi.hoisted(() => ({
  active: false,
  serial: 0,
  tests: [] as Array<Registered>,
}))
vi.mock('vitest', async (load) => {
  const actual = await load<typeof Vitest>()
  const registration = (skipped: boolean) =>
    new Proxy(actual.it, {
      apply(target, self, args) {
        if (!registrar.active) return Reflect.apply(target, self, args)
        registrar.tests.push({ name: args[0], run: args[1], skipped })
      },
      get(target, key, receiver) {
        return key === 'skip'
          ? registration(true)
          : Reflect.get(target, key, receiver)
      },
    })
  return {
    ...actual,
    getCurrentSuite: undefined,
    it: registration(false),
    describe: new Proxy(actual.describe, {
      apply(target, self, args) {
        return registrar.active ? args[1]() : Reflect.apply(target, self, args)
      },
    }),
  }
})

const arbitrary = fc.record({
  enumerated: fc.boolean(),
  runs: fc.integer({ min: 1, max: 3 }),
  bases: fc.integer({ min: 1, max: 2 }),
  drawn: fc.integer({ min: 0, max: 2 }),
  seed: fc.integer({ min: 100, max: 200 }),
  failing: fc.boolean(),
  missing: fc.boolean(),
  switching: fc.boolean(),
  replay: fc.boolean(),
})
type Plan = typeof arbitrary extends fc.Arbitrary<infer T> ? T : never
type Capture = {
  property: boolean
  signal: boolean
  source: string
  unit: string
  index: number
  seed: number | null
  replayUnit: string | null
}

function model(p: Plan) {
  const records: Array<Capture> = []
  const append = (
    source: string,
    unit: string,
    index: number,
    seed: number | null = null,
    replayUnit: string | null = null,
  ) =>
    records.push({
      property: true,
      signal: true,
      source,
      unit,
      index,
      seed,
      replayUnit,
    })
  if (!p.replay) {
    if (p.enumerated) {
      for (let i = 0; i < p.runs; i++) append('enumerated', `case ${i}`, i)
    } else {
      for (const random of [false, true])
        for (const built of [true, false]) {
          const unit = `${random ? 'random seed' : 'fixed seed 11'}: ${built ? 'built' : 'generated'}`
          const count =
            p.failing || (built && p.missing)
              ? 1
              : built
                ? p.bases + p.drawn
                : p.runs
          for (let i = 0; i < count; i++)
            append(
              built ? 'constructed' : 'generated',
              unit,
              i,
              random || (built && i >= p.bases) ? p.seed : 11,
              `random seed: ${built ? 'built' : 'generated'}`,
            )
        }
      append('fixed', 'fixed history: kept', 0)
    }
  }
  return {
    records,
    controlCaptures: [],
    unexpected: [],
    outcomes: [...new Set(records.map((r) => r.unit))].map((unit) => ({
      unit,
      failed: p.failing || (p.missing && unit.endsWith(': built')),
      kind: p.failing
        ? 'OracleViolation'
        : p.missing && unit.endsWith(': built')
          ? 'Error'
          : null,
    })),
  }
}

async function driver(
  p: Plan,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const settings = oracleSettings(),
    replay = replayConfig()
  const hooks = {
    history: globalThis.__oracleHistory,
    phase: globalThis.__oraclePhase,
    route: globalThis.__oracleRoute,
    verdict: globalThis.__oracleVerdict,
    observe: globalThis.__oracleObserve,
    firstFailure: globalThis.__oracleFirstFailure,
  }
  p = {
    ...p,
    switching: p.switching && p.failing && p.missing && !p.enumerated,
  }
  const id = `dispatch-subject-${registrar.serial++}`
  const records: Array<Capture> = [],
    controlCaptures: Array<Capture> = []
  const unexpected: Array<string> = [],
    outcomes: Array<{ unit: string; failed: boolean; kind: string | null }> = []
  let signal: AbortSignal
  let ordinary = false
  let current: Array<Capture> = records
  try {
    // The subject exercises ordinary campaigns, including shrinking. Keep
    // the enclosing mutant copy's first-failure policy out of that premise.
    globalThis.__oracleFirstFailure = false
    installOracleSettings(
      { ...settings, registry: undefined },
      {
        ...replay,
        campaignSeed: p.seed,
        replayPath: p.replay ? '0' : undefined,
        replayProperty: p.replay ? id : undefined,
        replayUnit:
          p.replay && !p.enumerated ? 'random seed: generated' : undefined,
        calibration: undefined,
        witness: undefined,
        witnessMode: undefined,
        multiplier: 1,
      },
    )
    globalThis.__oracleHistory = async (
      meta: HistoryLocation,
      run,
      supplied,
    ) => {
      current.push({
        property: meta.property === id,
        signal: supplied === signal,
        source: meta.source,
        unit: meta.unit,
        index: meta.index,
        seed: meta.seed ?? null,
        replayUnit: meta.replayUnit ?? null,
      })
      ordinary = true
      try {
        return await run()
      } finally {
        ordinary = false
      }
    }
    globalThis.__oraclePhase = (_phase, run) => run()
    globalThis.__oracleRoute = undefined
    globalThis.__oracleVerdict = undefined
    globalThis.__oracleObserve = undefined
    registrar.tests = []
    registrar.active = true
    subjectProperty({
      id,
      owns: ['src/oracle-property.ts#ordinaryHistory'],
      law: {
        statement: 'The subject returns its input.',
        authority: 'The controlled dispatch fixture.',
        limits: 'Integers zero to five.',
      },
      histories: p.enumerated
        ? {
            enumerated: Array.from({ length: p.runs }, (_, i) => i),
            states: [],
          }
        : {
            arbitrary: fc.integer({ min: 0, max: 5 }),
            runs: p.runs,
            fixedSeeds: [11],
            bases: p.switching ? 2 : p.bases,
            drawnBases: p.drawn,
            states: ['entered'],
            constructed: [
              {
                name: 'built',
                build: (h) => (p.switching ? (h === 0 ? 0 : 5) : h),
                enters: ['entered'],
              },
            ],
            fixed: [{ name: 'kept', history: 0 }],
          },
      label: (h) => `case ${h}`,
      reached: () => (p.enumerated || p.missing ? [] : ['entered']),
      model: (h) => h,
      driver: (h, record) => {
        record('value', h)
      },
      check: (h, trace, expected) =>
        p.failing && (!p.switching || ordinary || h > 0)
          ? violation('value', 'synthetic failure', 'identity')
          : (differs('value', 'identity', trace[0]?.value, expected) ?? pass),
      calibrations: [
        {
          name: 'wrong value',
          law: 'identity',
          history: p.enumerated ? { enumerated: 0 } : { fixed: 'kept' },
          corrupt: () => [{ checkpoint: 'value', value: 99 }],
        },
      ],
    })
    registrar.active = false
    for (const test of registrar.tests) {
      if (test.skipped) continue
      current = /^(?:case \d|fixed seed |random seed: |fixed history: )/.test(
        test.name,
      )
        ? records
        : controlCaptures
      signal = new AbortController().signal
      let failed = false
      let kind: string | null = null
      try {
        await test.run({
          task: { name: test.name, suite: { name: id } },
          signal,
        })
      } catch (error) {
        failed = true
        kind =
          error instanceof Error
            ? error.cause instanceof Error
              ? error.cause.name
              : error.name
            : typeof error
        if (
          current === records &&
          !p.replay &&
          !p.failing &&
          !(
            p.missing &&
            test.name.endsWith(': built') &&
            String(error instanceof Error ? error.cause : error).includes(
              'did not enter entered',
            )
          )
        )
          unexpected.push(String(error))
      }
      if (current === records && !p.replay)
        outcomes.push({ unit: test.name, failed, kind })
    }
  } catch (error) {
    observe('dispatch', { error: String(error) })
    return
  } finally {
    registrar.active = false
    installOracleSettings(settings, replay)
    globalThis.__oracleHistory = hooks.history
    globalThis.__oraclePhase = hooks.phase
    globalThis.__oracleRoute = hooks.route
    globalThis.__oracleVerdict = hooks.verdict
    globalThis.__oracleObserve = hooks.observe
    globalThis.__oracleFirstFailure = hooks.firstFailure
  }
  observe('dispatch', { records, controlCaptures, unexpected, outcomes })
}

oracleProperty({
  id: 'self-oracle.history-dispatch',
  owns: [
    'src/oracle-property.ts#ordinaryHistory',
    'src/oracle-property.ts#generatedTests',
    'src/oracle-property.ts#enumeratedTests',
  ],
  law: {
    statement:
      'For every ordinary history, its source, unit, draw, signal and replay coordinates identify that history; controls, shrinking and path replay supply no ordinary evidence.',
    authority:
      'docs/reference/gap-check-and-replay.md, History coverage; Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, per-history coverage and phase attribution.',
    limits:
      'In-process controlled registrar with generated, constructed, fixed and enumerated sources. Real Vitest delivery belongs to the integration witness.',
  },
  histories: {
    arbitrary,
    runs: 25,
    fixedSeeds: [20261221],
    bases: 1,
    states: [
      'enumerated',
      'drawn boundary',
      'shrinking',
      'replay',
      'missed reach',
      'changing shrink failure',
    ],
    constructed: [
      {
        name: 'enumerated',
        enters: ['enumerated'],
        build: (p): Plan => ({ ...p, enumerated: true, replay: false }),
      },
      {
        name: 'drawn boundary',
        enters: ['drawn boundary'],
        build: (p): Plan => ({
          ...p,
          enumerated: false,
          drawn: 2,
          failing: false,
          missing: false,
          replay: false,
        }),
      },
      {
        name: 'shrinking',
        enters: ['shrinking'],
        build: (p): Plan => ({
          ...p,
          enumerated: false,
          failing: true,
          replay: false,
        }),
      },
      {
        name: 'changing shrink failure',
        enters: ['changing shrink failure'],
        build: (p): Plan => ({
          ...p,
          enumerated: false,
          failing: true,
          missing: true,
          switching: true,
          replay: false,
        }),
      },
      {
        name: 'missed reach',
        enters: ['missed reach'],
        build: (p): Plan => ({
          ...p,
          enumerated: false,
          failing: false,
          missing: true,
          replay: false,
        }),
      },
      {
        name: 'replay',
        enters: ['replay'],
        build: (p): Plan => ({ ...p, enumerated: false, replay: true }),
      },
    ],
  },
  reached: (p) => [
    ...(p.enumerated ? ['enumerated'] : []),
    ...(!p.enumerated && p.drawn > 0 && !p.failing && !p.replay
      ? ['drawn boundary']
      : []),
    ...(p.failing && !p.enumerated && !p.replay ? ['shrinking'] : []),
    ...(p.replay ? ['replay'] : []),
    ...(p.switching && p.failing && p.missing && !p.enumerated && !p.replay
      ? ['changing shrink failure']
      : []),
    ...(!p.enumerated && p.missing && !p.failing && !p.replay
      ? ['missed reach']
      : []),
  ],
  model,
  driver,
  check: (_, trace, expected) =>
    differs('dispatch', 'history coordinates', trace[0]?.value, expected) ??
    pass,
  calibrations: [
    {
      name: 'misidentify the first drawn base',
      history: { constructed: 'drawn boundary' },
      law: 'history coordinates',
      corrupt: ([row]) => [
        {
          ...row!,
          value: {
            ...(row!.value as { records: Array<Capture> }),
            records: [],
          },
        },
      ],
    },
  ],
})
