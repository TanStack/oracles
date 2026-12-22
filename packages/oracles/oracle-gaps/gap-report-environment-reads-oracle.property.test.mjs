/**
 * This oracle owns which reads of `process.env` are a run's inputs, checked on
 * what the watched environment records as code reads it. It owns
 * `oracle-gaps/inputs.mjs#environmentReader`.
 *
 * ```js
 * process.env.GATE                       // → records env:GATE
 * 'GATE' in process.env                  // → records env:GATE
 * ({ ...process.env })                   // → records only its VITE_ and VITEST_ variables
 * spawnSync(cmd, { env: process.env })   // → records only its VITE_ and VITEST_ variables
 * Object.keys(process.env)               // → records nothing
 * ```
 *
 * Why do two agent sessions share no stored run? Each session sets its own
 * variables (CLAUDE_CODE_SESSION_ID, a terminal's session id, OLDPWD), and a
 * run that copies the environment reads every one: Node copies it for each
 * child it starts, and Vite's `loadEnv` spreads it to expand `.env` files and
 * to pick out the `VITE_` variables it shows to tests. If each copied read
 * counted, every session's runs would differ.
 *
 * The parts. A read by name: a property read or an `in` test. A listing: the
 * names, in the environment's order. A copy: reads of every listed variable,
 * in that order, in the turn of the event loop that listed them, as a spread,
 * `Object.entries`, a launch's copy and `loadEnv` make. A copy's prefixed
 * variables, the ones Vite shows to tests: `VITE_` and `VITEST_`.
 *
 * The law (decision by Kyle Mathews, GitHub KyleAMathews, 2026-12-22: only a
 * variable read by name is an input, and "shared sessions have to work"):
 * every read by name records that variable; a copy records only its prefixed
 * variables; a listing alone records nothing; reads in a listing's order that
 * do not complete it in its turn are reads by name; a write records the
 * variable as the reader's own output. A caller who breaks it sees two
 * sessions that share nothing, or a stale run after a change to a variable a
 * test reads.
 *
 * How it knows. The model reads the plan's actions, each a read by name, an
 * `in` test, a listing, a copy of one form, a prefix scan (Vite's `for ... in`
 * over the names, reading the prefixed ones), reads in listing order that
 * stop early, a write, or the end of a turn, and gives the variables recorded
 * and written. The driver runs those actions on a real Proxy over a fixed
 * environment with `environmentReader`'s handler, a launch through Node's own
 * `spawnSync`, and records each `record` call.
 *
 * Limits. A copy's variables under a custom `envPrefix` are not recorded; a
 * new prefixed variable that no read names is not seen; a child that is not
 * a Node process logs none of its reads (child-writes.mjs logs a Node
 * child's). One fixed environment of six variables.
 */
import { spawnSync } from 'node:child_process'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { environmentReader } from './inputs.mjs'

const READS = `environment reads`
const seenOf = (trace) => (checkpoint) =>
  trace.find((row) => row.checkpoint === checkpoint)?.value

// The environment, in its own order: a session's variables beside the ones
// tests read and the ones Vite shows to tests.
/** @type {Array<[string, string]>} */
const ENV = [
  [`HOME`, `/home/u`],
  [`CLAUDE_CODE_SESSION_ID`, `session-1`],
  [`VITE_API`, `https://api`],
  [`GATE`, `open`],
  [`VITEST_POOL`, `threads`],
  [`OLDPWD`, `/tmp`],
]
const NAMES = ENV.map(([name]) => name)
const PREFIXED = NAMES.filter((name) => /^(VITE_|VITEST_)/.test(name))

const ACTIONS = [
  `read`,
  `in`,
  `list`,
  `spread`,
  `entries`,
  `launch`,
  `prefix scan`,
  `stop early`,
  `write`,
  `symbol read`,
  `symbol in`,
  `symbol write`,
  `turn`,
]
const SYMBOL = Symbol.for(`nodejs.util.inspect.custom`)
const actionArbitrary = fc.record({
  kind: fc.constantFrom(...ACTIONS),
  name: fc.constantFrom(...NAMES),
  count: fc.integer({ min: 1, max: NAMES.length - 1 }),
})
const historyArbitrary = fc.array(actionArbitrary, {
  minLength: 1,
  maxLength: 10,
})

// The model: what each action records. A listing opens; reads in its order
// that complete it in its turn are a copy, any other read, or a turn's end,
// turns the reads it held into reads by name.
function model(actions) {
  const reads = new Set()
  const writes = new Set()
  // What each action returns, from the environment as the writes left it.
  const env = new Map(ENV)
  const values = actions.map((action) => resultOf(env, action))
  let held
  const byName = (name) => reads.add(`env:${name}`)
  const close = () => {
    for (const name of held ?? []) byName(name)
    held = undefined
  }
  const copied = () => {
    close()
    for (const name of PREFIXED) byName(name)
  }
  for (const action of actions) {
    if (action.kind === `read` || action.kind === `in`) {
      // A read of the next listed name continues the listing's reads.
      const next =
        held !== undefined &&
        action.kind === `read` &&
        NAMES[held.length] === action.name
      if (next) {
        held.push(action.name)
        if (held.length === NAMES.length) {
          held = undefined
          for (const name of PREFIXED) byName(name)
        }
      } else {
        close()
        byName(action.name)
      }
    } else if (action.kind === `list`) {
      close()
      held = []
    } else if ([`spread`, `entries`, `launch`].includes(action.kind)) copied()
    else if (action.kind === `prefix scan`) {
      // The scan lists, then reads only the prefixed variables, by name.
      close()
      for (const name of PREFIXED) byName(name)
    } else if (action.kind === `stop early`) {
      // A listing and its first reads, in its order: the turn decides.
      close()
      held = NAMES.slice(0, action.count)
    } else if (action.kind === `write`) writes.add(`env:${action.name}`)
    else if (!action.kind.startsWith(`symbol`)) close()
  }
  close()
  return { reads: [...reads].sort(), writes: [...writes].sort(), values }
}
// An action's result as the driver records it, applying a write.
function resultOf(env, action) {
  // The variables, without the symbol key a write may have set.
  const variables = () => [...env].filter(([key]) => typeof key === `string`)
  switch (action.kind) {
    case `read`:
      return env.get(action.name)
    case `in`:
      return env.has(action.name)
    case `list`:
      return variables().map(([name]) => name)
    case `spread`:
      return Object.fromEntries(variables())
    case `entries`:
      return variables()
    case `launch`:
      return 0
    case `prefix scan`:
      return Object.fromEntries(
        variables().filter(([name]) => PREFIXED.includes(name)),
      )
    case `stop early`:
      return variables()
        .slice(0, action.count)
        .map(([, value]) => value)
    case `write`:
      env.set(action.name, `changed`)
      return null
    case `symbol read`:
      return env.has(SYMBOL) ? `function` : `undefined`
    case `symbol in`:
      return env.has(SYMBOL)
    case `symbol write`:
      env.set(SYMBOL, `set`)
      return null
    default:
      return null
  }
}

// Runs one action on the watched environment, in the current turn of the
// event loop; only a turn's end returns a promise, which the driver awaits.
function act(env, action) {
  switch (action.kind) {
    case `read`:
      return env[action.name]
    case `in`:
      return action.name in env
    case `list`:
      return Object.keys(env)
    case `spread`:
      // Its variables (a symbol key it copies is no variable).
      return Object.fromEntries(Object.entries({ ...env }))
    case `entries`:
      return Object.entries(env)
    case `launch`:
      return spawnSync(process.execPath, [`-e`, ``], { env, stdio: `ignore` })
        .status
    case `prefix scan`: {
      // Vite's loadEnv: `for (const key in process.env)` and the prefixed ones.
      const found = {}
      for (const key in env)
        if (/^(VITE_|VITEST_)/.test(key)) found[key] = env[key]
      return found
    }
    case `stop early`: {
      const keys = Object.keys(env)
      return keys.slice(0, action.count).map((key) => env[key])
    }
    case `write`:
      env[action.name] = `changed`
      return null
    case `symbol read`:
      return typeof env[SYMBOL]
    case `symbol in`:
      return SYMBOL in env
    case `symbol write`:
      env[SYMBOL] = () => `inspected`
      return null
    default:
      // The end of a turn of the event loop.
      return new Promise((resolve) => setTimeout(() => resolve(null), 0))
  }
}
// Whether some listing is followed by a read of its first name and then
// `then`, before the turn ends.
const heldThen = (actions, then) =>
  actions.some(
    (action, index) =>
      action.kind === `list` &&
      actions[index + 1]?.kind === `read` &&
      actions[index + 1].name === NAMES[0] &&
      then(actions[index + 2]),
  )
const reachOf = (actions) => [
  ...new Set(actions.map((action) => `action: ${action.kind}`)),
  ...(heldThen(
    actions,
    (next) => next?.kind === `read` && next.name !== NAMES[1],
  )
    ? [`a listing broken, then read in order`]
    : []),
  ...(heldThen(actions, (next) =>
    [
      `list`,
      `spread`,
      `entries`,
      `launch`,
      `prefix scan`,
      `stop early`,
    ].includes(next?.kind),
  )
    ? [`a listing over held reads`]
    : []),
  ...(heldThen(actions, (next) => next?.kind === `in`)
    ? [`an in test over held reads`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `list` &&
      actions[index + 1]?.kind === `read` &&
      actions[index + 1].name === NAMES[0],
  )
    ? [`a read of the first listed name after a listing`]
    : []),
]
const only =
  (...actions) =>
  (base) => ({ ...base, actions })

oracleProperty({
  id: `oracle-gaps.environment-reads`,
  owns: [`oracle-gaps/inputs.mjs#environmentReader`],
  law: {
    statement: `For every sequence of reads of the watched environment, each read by name (a property read or an in test) records that variable; a copy of the whole environment (every listed variable read in the listing's order, in its turn of the event loop: a spread, Object.entries, a launch's copy, Vite's loadEnv) records only its VITE_ and VITEST_ variables; a listing alone records nothing; reads in a listing's order that do not complete it in its turn are reads by name; a write records the variable as the reader's own.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: a variable is an input only where code reads it by name, a launch's copy is no read, and "shared sessions have to work", which a copy of every session variable prevents.`,
    limits: `One environment of six variables; a custom envPrefix is not generated; launches through spawnSync only.`,
  },
  histories: {
    arbitrary: fc.record({ actions: historyArbitrary }),
    fixedSeeds: [20261222],
    runs: 60,
    states: [
      ...ACTIONS.map((kind) => `action: ${kind}`),
      `a read of the first listed name after a listing`,
      `a listing broken, then read in order`,
      `a listing over held reads`,
      `an in test over held reads`,
    ],
    measured: [],
    constructed: [
      ...ACTIONS.map((kind) => ({
        name: `action: ${kind}`,
        enters: [`action: ${kind}`],
        build: only({ kind, name: `GATE`, count: 2 }),
      })),
      {
        name: `a listing broken, then read in order`,
        enters: [
          `a listing broken, then read in order`,
          `action: list`,
          `action: read`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `HOME`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
          ...NAMES.slice(1).map((name) => ({ kind: `read`, name, count: 1 })),
        ),
      },
      {
        name: `a listing over held reads`,
        enters: [`a listing over held reads`, `action: list`, `action: read`],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `HOME`, count: 1 },
          { kind: `spread`, name: `HOME`, count: 1 },
        ),
      },
      {
        name: `an in test over held reads`,
        enters: [
          `an in test over held reads`,
          `action: list`,
          `action: read`,
          `action: in`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `HOME`, count: 1 },
          { kind: `in`, name: `GATE`, count: 1 },
          ...NAMES.slice(1).map((name) => ({ kind: `read`, name, count: 1 })),
        ),
      },
      {
        name: `a read of the first listed name after a listing`,
        enters: [
          `a read of the first listed name after a listing`,
          `action: list`,
          `action: read`,
          `action: turn`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `HOME`, count: 1 },
          { kind: `turn`, name: `HOME`, count: 1 },
        ),
      },
    ],
  },
  model: (plan) => model(plan.actions),
  driver: async (plan, observe) => {
    const reads = new Set()
    const writes = new Set()
    const values = []
    try {
      const env = new Proxy(
        Object.fromEntries(ENV),
        environmentReader({
          record: (key, write) => (write === true ? writes : reads).add(key),
        }),
      )
      for (const action of plan.actions)
        values.push(
          action.kind === `turn` ? await act(env, action) : act(env, action),
        )
      // The turn ends.
      await new Promise((resolve) => setTimeout(resolve, 0))
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    }
    observe(`reads`, [...reads].sort())
    observe(`writes`, [...writes].sort())
    observe(`values`, values)
    for (const state of reachOf(plan.actions)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    differs(`error`, READS, seenOf(trace)(`error`) ?? null, null) ??
    differs(`reads`, READS, seenOf(trace)(`reads`), expected.reads) ??
    differs(`writes`, READS, seenOf(trace)(`writes`), expected.writes) ??
    differs(`values`, READS, seenOf(trace)(`values`), expected.values) ??
    pass,
  calibrations: [
    {
      // Every copied variable recorded: no session shares a run.
      name: `a copy records every variable`,
      history: { constructed: `action: spread` },
      law: READS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reads`
            ? { ...row, value: NAMES.map((name) => `env:${name}`).sort() }
            : row,
        ),
    },
  ],
})
