/**
 * # The model runs a fixture property in the wrapper's order
 *
 * The gap report's model (`gap-report-model-oracle.mjs`) owes each mutant an
 * outcome from the work its owners' tests do, and a test that the campaign
 * emitter writes as a property (`asProp`, registered with `propertyCall`)
 * does its work once per run of that property. So the model's outcome rests on
 * one claim, which `runProperty` states: the property runs the `n` of
 * fast-check's sample under the emitter's seed until one fails, and then
 * shrinks that counterexample, trying the arbitrary's shrink candidates in
 * order and taking the first that fails, until none does. Seed 1707861369
 * showed what a wrong order costs: a model that stopped at the first failure
 * missed the shrink runs that took a copy past its call budget.
 *
 * The law (the model's rule that "an `asProp` test's runs are fast-check's
 * run sequence under the same seed", gap-report-model-oracle.mjs; register C
 * 2026-11-24, "A verdict before a cut still kills", which counts "fast-check
 * shrinking after the failure" as work the copy does): for every set of `n`
 * on which the property fails, the `n` that `runProperty` runs, in order, are
 * the `n` that @fast-check/vitest's `test.prop`, registered by the emitter's
 * own `propertyCall`, calls its predicate with.
 *
 * History: the set of failing `n`, a subset of the arbitrary's 0 to 10. The
 * source enumerates all 2,048, so the law is checked exhaustively; the empty
 * set is the property that passes, whose runs are the sample alone.
 *
 * Model: `runProperty` itself, with a run that fails exactly on the set.
 *
 * Driver: writes one Vitest spec that registers each history's property with
 * `propertyCall`, under the emitter's import of @fast-check/vitest, and whose
 * predicate records its `n` and throws on the history's set, as an emitted
 * test fails by throwing. It runs the spec once in a child Vitest and reads
 * each history's runs from the child's log. One child serves every history:
 * each property is its own test, whose `fc.assert` takes the emitter's
 * parameters, seed included, so no history's runs depend on another's; one
 * child per history would cost about 2,048 Vitest starts.
 *
 * Limits: the arbitrary and parameters are the emitter's only, and
 * `propertyCall` is the only registration checked. A failure here is a throw
 * from an async predicate, which is how an emitted test fails; a predicate
 * that returns `false` is not generated. The emitted tests' hooks (the capture
 * setup's `beforeEach`) run between runs and do not change their order, which
 * this oracle does not show. A hang or a cut during a run, which ends a
 * property's runs early in the model, is the end-to-end property's to judge.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { differs, oracleProperty, pass } from '../src/oracle-property.ts'
import { propertyCall, runProperty } from './gap-report-model-oracle.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const packageDirectory = dirname(here)
const vitest = join(
  dirname(createRequire(import.meta.url).resolve(`vitest/package.json`)),
  `vitest.mjs`,
)

// Every subset of the arbitrary's 0 to 10, by bit mask.
const N = 11
const histories = Array.from({ length: 2 ** N }, (_, mask) => ({
  fails: Array.from({ length: N }, (_, n) => n).filter((n) => (mask >> n) & 1),
}))
const maskOf = ({ fails }) => fails.reduce((mask, n) => mask | (1 << n), 0)

function model({ fails }) {
  const runs = []
  runProperty((n) => {
    runs.push(n)
    return fails.includes(n)
  })
  return runs
}

const passes = `a property that passes`
const shrinks = `a failure that shrinks to a smaller counterexample`
const keeps = `a failure that keeps its first counterexample`
const late = `a failure after the property's first run`

function reached({ fails }, _trace, owed) {
  const failing = owed.filter((n) => fails.includes(n))
  if (failing.length === 0) return [passes]
  const first = owed.findIndex((n) => fails.includes(n))
  return [
    failing.at(-1) === failing[0] ? keeps : shrinks,
    ...(first > 0 ? [late] : []),
  ]
}

// The child's log of every history's runs, written by one child run.
let logged
function childRuns() {
  if (logged !== undefined) return logged
  const directory = mkdtempSync(join(here, `.scratch-property-runs-`))
  try {
    const log = join(directory, `runs.json`)
    writeFileSync(
      join(directory, `vitest.config.mjs`),
      [
        `import { defineConfig } from 'vitest/config'`,
        `export default defineConfig({ test: { root: ${JSON.stringify(directory)}, include: ['runs.spec.mjs'], environment: 'node' } })`,
        ``,
      ].join(`\n`),
    )
    writeFileSync(
      join(directory, `runs.spec.mjs`),
      [
        `import { writeFileSync } from 'node:fs'`,
        `import { afterAll } from 'vitest'`,
        `import { fc as fcv, test as fcTest } from '@fast-check/vitest'`,
        `const runs = {}`,
        `afterAll(() => writeFileSync(${JSON.stringify(log)}, JSON.stringify(runs)))`,
        ...histories.flatMap((history) => [
          propertyCall(`h${maskOf(history)}`),
          `  ;(runs[${maskOf(history)}] ??= []).push(n)`,
          `  if (${JSON.stringify(history.fails)}.includes(n)) throw new Error('the history fails at ' + n)`,
          `})`,
        ]),
        ``,
      ].join(`\n`),
    )
    const run = spawnSync(
      process.execPath,
      [
        vitest,
        `run`,
        `--config=${join(directory, `vitest.config.mjs`)}`,
        `--coverage.enabled=false`,
        `--reporter=dot`,
      ],
      {
        cwd: packageDirectory,
        env: Object.fromEntries(
          Object.entries(process.env).filter(
            ([key]) => !key.startsWith(`ORACLE_`) && !key.startsWith(`VITEST`),
          ),
        ),
        encoding: `utf8`,
        timeout: 100_000,
        maxBuffer: 64 * 1024 * 1024,
      },
    )
    if (run.error) throw run.error
    let text
    try {
      text = readFileSync(log, `utf8`)
    } catch {
      throw new Error(
        `the child Vitest run wrote no log:\n${run.stdout.slice(-2000)}\n${run.stderr.slice(-2000)}`,
      )
    }
    logged = JSON.parse(text)
    return logged
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

function driver(history, observe) {
  observe(`runs`, childRuns()[maskOf(history)] ?? null)
}

function check(_history, trace, owed) {
  const seen = trace.find(({ checkpoint }) => checkpoint === `runs`)?.value
  return differs(`runs`, `run order`, seen, owed) ?? pass
}

// The runs cut at the first failure, the order the model kept before
// seed 1707861369's fix.
const calibrations = [
  {
    name: `the wrapper's runs stop at the first failure`,
    law: `run order`,
    // Seed 1707861369's shape: a failure at every positive n, whose shrinks
    // run 0 4 2 1 0 after the first failure at 8.
    history: { enumerated: `fails at 1 2 3 4 5 6 7 8 9 10` },
    corrupt: (trace, { fails }) => {
      const at = trace.findIndex(({ checkpoint }) => checkpoint === `runs`)
      const runs = trace[at]?.value
      if (!Array.isArray(runs)) return undefined
      const first = runs.findIndex((n) => fails.includes(n))
      if (first < 0 || first === runs.length - 1) return undefined
      return trace.map((entry, i) =>
        i === at ? { ...entry, value: runs.slice(0, first + 1) } : entry,
      )
    },
  },
]

oracleProperty({
  id: `oracle-gaps.property-runs`,
  law: {
    statement: `For every set of n in 0 to 10 on which an emitted property fails, the n that the model's runProperty runs, in order, are the n that @fast-check/vitest's test.prop, registered by the emitter's propertyCall, calls its predicate with: the sample's runs up to the first failure, then that counterexample's shrinks.`,
    authority: `the model's rule that an asProp test's runs are fast-check's run sequence under the same seed (gap-report-model-oracle.mjs), and register C 2026-11-24, "A verdict before a cut still kills", which counts fast-check's shrinking after the failure as work a copy does`,
    limits: `Only the emitter's arbitrary, parameters and registration are checked. A failure is a throw from an async predicate; a predicate that returns false is not generated. Whether the emitted tests' hooks change the order between runs is not shown, and a hang or a cut during a run is the end-to-end property's to judge.`,
  },
  histories: {
    enumerated: histories,
    states: [passes, shrinks, keeps, late],
  },
  label: ({ fails }) =>
    fails.length === 0 ? `fails at no n` : `fails at ${fails.join(` `)}`,
  model,
  reached,
  driver,
  check,
  calibrations,
  timeout: 120_000,
})
