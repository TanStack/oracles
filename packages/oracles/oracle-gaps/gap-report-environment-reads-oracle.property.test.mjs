/**
 * Budget: every campaign of this file ends within 10 s (`timeout`), and the
 * file within seconds (AGENTS.md: every feedback loop has a time budget).
 *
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
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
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
  `has own`,
  `descriptor`,
  `list`,
  `spread`,
  `entries`,
  `launch`,
  `sorted launch`,
  `prefix scan`,
  `stop early`,
  `write`,
  `failed write`,
  `delete`,
  `symbol read`,
  `symbol in`,
  `symbol write`,
  `symbol delete`,
  `a child exits`,
  `turn`,
  `exit`,
]
const SYMBOL = Symbol.for(`nodejs.util.inspect.custom`)
// A child process that watches its environment with the reader as the CLI's
// preload does (its own exit hook), lists the names, reads the first by name
// and exits in that turn, printing what the reader recorded.
const CHILD = join(
  mkdtempSync(join(tmpdir(), `gap-environment-child-`)),
  `child.mjs`,
)
writeFileSync(
  CHILD,
  [
    `import { writeSync } from 'node:fs'`,
    `import { environmentReader } from ${JSON.stringify(pathToFileURL(fileURLToPath(new URL(`./inputs.mjs`, import.meta.url))).href)}`,
    `const env = new Proxy({ ...process.env }, environmentReader({ record: (key, write) => writeSync(1, (write ? 'W ' : 'R ') + key + '\\n') }))`,
    `const names = Object.keys(env)`,
    `env[${JSON.stringify(NAMES[0])}]`,
    `process.exit(names.length > 0 ? 0 : 1)`,
  ].join(`\n`),
)
process.on(`exit`, () =>
  rmSync(dirname(CHILD), { recursive: true, force: true }),
)
// A name the environment may not hold: a read of it is no listed name's.
const UNSET = `GAP_UNSET`
const actionArbitrary = fc.record({
  kind: fc.constantFrom(...ACTIONS),
  name: fc.constantFrom(...NAMES, UNSET),
  count: fc.integer({ min: 1, max: NAMES.length - 1 }),
})
const historyArbitrary = fc.array(actionArbitrary, {
  minLength: 1,
  maxLength: 10,
})

// The model: what each action records. A listing opens; property reads of
// its names that cover every listed name in its turn, in any order, are a
// copy, and a descriptor read of a listed name in that turn is the listing's.
// Any other read, a write of a name it read, the end of the turn, or the
// process's exit turns the reads it held into reads by name.
function model(actions) {
  const reads = new Set()
  const writes = new Set()
  // What each action returns, from the environment as the writes left it.
  const env = new Map(ENV)
  const done = actions.slice(
    0,
    actions.findIndex((action) => action.kind === `exit`) + 1 || actions.length,
  )
  const values = done.map((action) => resultOf(env, action))
  const names = new Map(ENV)
  let held
  // A variable the reader wrote is its own output: no read of it after the
  // write is an input.
  const byName = (name) => {
    if (!writes.has(`env:${name}`)) reads.add(`env:${name}`)
  }
  // A held read counts by name at the turn's end, unless it came after the
  // reader's own write of that variable.
  const close = () => {
    for (const name of held?.touched ?? [])
      if (!held.own.has(name)) reads.add(`env:${name}`)
    held = undefined
  }
  // A copy: only its prefixed variables among the names it listed (`seen`),
  // less those it read only after the reader's own write (`own`).
  const prefixed = (seen, own) => {
    for (const name of PREFIXED)
      if (seen.has(name) && !own(name)) reads.add(`env:${name}`)
  }
  const copied = () => {
    close()
    prefixed(listed(), (name) => writes.has(`env:${name}`))
  }
  // A held read is the reader's own only when it came after the write and
  // no read of that name came before it in the listing.
  const touch = (name) => {
    if (held?.names.has(name)) {
      if (writes.has(`env:${name}`) && !held.touched.has(name))
        held.own.add(name)
      held.touched.add(name)
      if (held.touched.size === held.names.size) {
        const { names: seen, own } = held
        held = undefined
        prefixed(seen, (name) => own.has(name))
      }
      return
    }
    close()
    byName(name)
  }
  // A listing also records which names it saw under each prefix (decision
  // by Kyle Mathews, 2026-12-22), so a new VITE_ variable is seen.
  const listed = () => {
    for (const prefix of [`VITE_`, `VITEST_`]) reads.add(`env:${prefix}*`)
    return new Set(names.keys())
  }
  for (const action of done) {
    if (action.kind === `read`) touch(action.name)
    // A descriptor read of a listed name is the listing's own (Object.keys
    // makes one for each name).
    else if ([`has own`, `descriptor`].includes(action.kind)) {
      if (!held?.names.has(action.name)) touch(action.name)
    } else if (action.kind === `in`) {
      close()
      byName(action.name)
    } else if (action.kind === `list`) {
      close()
      held = { names: listed(), touched: new Set(), own: new Set() }
    } else if (
      [`spread`, `entries`, `launch`, `sorted launch`].includes(action.kind)
    )
      copied()
    else if (action.kind === `prefix scan`) {
      // A listing, and reads of its prefixed names only: the turn decides.
      close()
      held = {
        names: listed(),
        touched: new Set(PREFIXED.filter((name) => names.has(name))),
        own: new Set(
          PREFIXED.filter(
            (name) => names.has(name) && writes.has(`env:${name}`),
          ),
        ),
      }
    } else if (action.kind === `stop early`) {
      // A listing and its first reads, in its order: the turn decides.
      close()
      held = { names: listed(), touched: new Set(), own: new Set() }
      for (const name of [...names.keys()].slice(0, action.count)) touch(name)
    } else if ([`write`, `delete`].includes(action.kind)) {
      // A write of a variable the listing read ends the listing first, so
      // its held reads count while the variable holds the value they read
      // (decision by Kyle Mathews, 2026-12-23, review R4-2).
      if (held?.touched.has(action.name)) close()
      writes.add(`env:${action.name}`)
      if (action.kind === `write`) names.set(action.name, `changed`)
      else names.delete(action.name)
    } else if ([`turn`, `exit`].includes(action.kind)) close()
    // A symbol key is no variable, a failed write changes nothing, and a
    // child runs in its own process, within this turn.
  }
  close()
  return {
    reads: [...reads].sort(),
    writes: [...writes].sort(),
    values,
    // A child that lists its environment, reads one variable by name and
    // exits in that turn records the variable.
    child: done.some((action) => action.kind === `a child exits`)
      ? [`env:${NAMES[0]}`, `env:VITEST_*`, `env:VITE_*`].sort()
      : [],
  }
}
// An action's result as the driver records it, applying a write.
function resultOf(env, action) {
  // The variables, without the symbol key a write may have set.
  const variables = () => [...env].filter(([key]) => typeof key === `string`)
  switch (action.kind) {
    case `read`:
    case `descriptor`:
      return env.get(action.name)
    case `in`:
    case `has own`:
      return env.has(action.name)
    case `list`:
      return variables().map(([name]) => name)
    case `spread`:
      return Object.fromEntries(variables())
    case `entries`:
      return variables()
    case `launch`:
      return 0
    case `sorted launch`:
      return variables().length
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
    // A value with no string form: the write throws and changes nothing.
    case `failed write`:
      return `threw`
    case `delete`:
      env.delete(action.name)
      return true
    case `symbol read`:
      return env.has(SYMBOL) ? `function` : `undefined`
    case `symbol in`:
      return env.has(SYMBOL)
    case `symbol write`:
      env.set(SYMBOL, `set`)
      return null
    case `symbol delete`:
      env.delete(SYMBOL)
      return true
    case `a child exits`:
      return 0
    default:
      return null
  }
}

// An object that keeps its variables as process.env does: a value is set as
// its string form, and one with no string form throws and changes nothing.
const environmentLike = (variables) =>
  new Proxy(variables, {
    set: (target, name, value) =>
      Reflect.set(
        target,
        name,
        typeof name === `string` ? String(value) : value,
      ),
  })
// The environment's values as the code reads them: the first of each since
// the reader recorded it.
const valuesRead = (target, read) =>
  new Proxy(target, {
    get(env, name, receiver) {
      const value = Reflect.get(env, name, receiver)
      if (typeof name === `string` && !read.has(name)) read.set(name, value)
      return value
    },
    getOwnPropertyDescriptor(env, name) {
      const found = Reflect.getOwnPropertyDescriptor(env, name)
      if (typeof name === `string` && found && !read.has(name))
        read.set(name, found.value)
      return found
    },
  })
// Runs one action on the watched environment, in the current turn of the
// event loop; only a turn's end returns a promise, which the driver awaits.
function act(env, action) {
  switch (action.kind) {
    case `read`:
      return env[action.name]
    case `descriptor`:
      return Object.getOwnPropertyDescriptor(env, action.name)?.value
    case `in`:
      return action.name in env
    case `has own`:
      return Object.hasOwn(env, action.name)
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
    case `sorted launch`: {
      // Node's launch on win32: the names by `for...in`, then each value in
      // sorted order (child_process normalizeSpawnArguments).
      const keys = []
      for (const key in env) keys.push(key)
      for (const key of keys.sort()) env[key]
      return keys.length
    }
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
    case `failed write`:
      try {
        env[action.name] = {
          toString() {
            throw new Error(`no string form`)
          },
        }
        return `wrote`
      } catch {
        return `threw`
      }
    case `delete`:
      return delete env[action.name]
    case `symbol read`:
      return typeof env[SYMBOL]
    case `symbol in`:
      return SYMBOL in env
    case `symbol write`:
      env[SYMBOL] = () => `inspected`
      return null
    case `symbol delete`:
      return delete env[SYMBOL]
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
    ? [`a listing read out of order`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `exit` &&
      actions
        .slice(0, index)
        .some((before) => [`list`, `stop early`].includes(before.kind)),
  )
    ? [`an exit after a listing`]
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
  ...(actions.some(
    (action, index) =>
      action.kind === `write` &&
      actions.some(
        (later, at) =>
          at > index &&
          later.kind === `list` &&
          actions[at + 1]?.kind === `read` &&
          actions[at + 1].name === action.name,
      ),
  )
    ? [`a read of its own write in a listing`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `write` &&
      PREFIXED.includes(action.name) &&
      actions
        .slice(index + 1)
        .some((later) =>
          [`spread`, `entries`, `launch`, `sorted launch`].includes(later.kind),
        ),
  )
    ? [`a copy over its own write`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `delete` &&
      actions
        .slice(index + 1)
        .some((later) => later.kind === `read` && later.name === action.name),
  )
    ? [`a read after its own delete`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `list` &&
      actions[index + 1]?.kind === `read` &&
      actions[index + 2]?.kind === `write` &&
      actions[index + 2].name === actions[index + 1].name &&
      actions[index + 3]?.kind === `read` &&
      actions[index + 3].name === actions[index + 1].name,
  )
    ? [`a read before its own write in a listing`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `failed write` &&
      actions
        .slice(index + 1)
        .some((later) => later.kind === `read` && later.name === action.name),
  )
    ? [`a read after a failed write`]
    : []),
  ...(heldThen(
    actions,
    (next) => next?.kind === `read` && !NAMES.includes(next.name),
  )
    ? [`an unlisted read over held reads`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `list` &&
      actions[index + 1]?.kind === `read` &&
      PREFIXED.includes(actions[index + 1].name) &&
      actions[index + 2]?.kind === `write` &&
      actions[index + 2].name === actions[index + 1].name &&
      NAMES.every((name) =>
        actions
          .slice(index + 1)
          .some((later) => later.kind === `read` && later.name === name),
      ),
  )
    ? [`a completed listing over a read before its own write`]
    : []),
  ...(actions.some(
    (action, index) =>
      action.kind === `list` &&
      actions[index + 1]?.kind === `read` &&
      PREFIXED.includes(actions[index + 1].name) &&
      actions[index + 2]?.kind === `delete` &&
      actions[index + 2].name === actions[index + 1].name &&
      NAMES.every((name) =>
        actions
          .slice(index + 1)
          .some((later) => later.kind === `read` && later.name === name),
      ),
  )
    ? [`a completed listing over a read before its own delete`]
    : []),
  ...[`write`, `delete`].flatMap((kind) =>
    actions.some(
      (action, index) =>
        action.kind === `list` &&
        actions[index + 1]?.kind === kind &&
        NAMES.every((name) =>
          actions
            .slice(index + 2)
            .some((later) => later.kind === `read` && later.name === name),
        ),
    )
      ? [`a completed listing over a ${kind} before its reads`]
      : [],
  ),
]
const only =
  (...actions) =>
  (base) => ({ ...base, actions })

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.environment-reads`,
  owns: [`oracle-gaps/inputs.mjs#environmentReader`],
  law: {
    statement: `For every sequence of reads of the watched environment, each read by name (a property read, an in test, and Object.hasOwn or a descriptor read outside a listing's turn) records that variable; a copy of the whole environment (every listed variable read, in any order, in its turn of the event loop: a spread, Object.entries, a launch's copy on any platform, Vite's loadEnv) records only its VITE_ and VITEST_ variables; every listing records which names it saw under each of those prefixes (env:VITE_*, env:VITEST_*), so a new prefixed variable is seen, and nothing else; reads of a listing's names that do not complete it by the end of its turn, by the process's exit, or by a write or a delete of a name it read, are reads by name; a write or a delete records the variable as the reader's own. Each read is recorded before the reader's write of that variable, while the variable holds the value the read returned.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: a variable is an input only where code reads it by name, a launch's copy is no read, and "shared sessions have to work", which a copy of every session variable prevents. Decision of 2026-12-23 (review R4-2): a write of a variable a listing read ends the listing first.`,
    limits: `One environment of six variables; a custom envPrefix is not generated; launches through spawnSync only (win32's sorted order by its own action). A descriptor read (Object.hasOwn) of a listed variable in its listing's turn is the listing's own, as Object.keys makes one per name, so it records nothing.`,
  },
  histories: {
    arbitrary: fc.record({ actions: historyArbitrary }),
    fixedSeeds: [20261222],
    runs: 60,
    states: [
      ...ACTIONS.map((kind) => `action: ${kind}`),
      `a read of the first listed name after a listing`,
      `a listing read out of order`,
      `a listing over held reads`,
      `an in test over held reads`,
      `an exit after a listing`,
      `a read of its own write in a listing`,
      `a copy over its own write`,
      `a read after its own delete`,
      `a read before its own write in a listing`,
      `a read after a failed write`,
      `an unlisted read over held reads`,
      `a completed listing over a read before its own write`,
      `a completed listing over a read before its own delete`,
      `a completed listing over a write before its reads`,
      `a completed listing over a delete before its reads`,
    ],
    measured: [],
    constructed: [
      ...ACTIONS.map((kind) => ({
        name: `action: ${kind}`,
        enters: [`action: ${kind}`],
        build: only({ kind, name: `GATE`, count: 2 }),
      })),
      {
        name: `an exit after a listing`,
        enters: [
          `an exit after a listing`,
          `action: stop early`,
          `action: exit`,
        ],
        build: only(
          { kind: `stop early`, name: `HOME`, count: 2 },
          { kind: `exit`, name: `HOME`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
        ),
      },
      {
        name: `a listing read out of order`,
        enters: [`a listing read out of order`, `action: list`, `action: read`],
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
        // The reader's own variable, read in a listing that its turn ends
        // before it is complete.
        name: `a read of its own write in a listing`,
        enters: [
          `a read of its own write in a listing`,
          `action: write`,
          `action: list`,
          `action: read`,
          `action: turn`,
        ],
        build: only(
          { kind: `write`, name: `VITE_API`, count: 1 },
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `VITE_API`, count: 1 },
          { kind: `turn`, name: `HOME`, count: 1 },
        ),
      },
      {
        name: `a copy over its own write`,
        enters: [
          `a copy over its own write`,
          `action: write`,
          `action: spread`,
        ],
        build: only(
          { kind: `write`, name: `VITE_API`, count: 1 },
          { kind: `spread`, name: `HOME`, count: 1 },
        ),
      },
      // A write or a delete of a listed name before the listing read it
      // leaves the listing open: the reads that follow complete it, a copy,
      // and the written one is the reader's own.
      ...[`write`, `delete`].map((kind) => ({
        name: `a completed listing over a ${kind} before its reads`,
        enters: [
          `a completed listing over a ${kind} before its reads`,
          `action: list`,
          `action: ${kind}`,
          `action: read`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind, name: `VITE_API`, count: 1 },
          ...NAMES.map((name) => ({ kind: `read`, name, count: 1 })),
        ),
      })),
      {
        // A held read of the variable's first value, then the reader's own
        // write and a read of it, all in the listing's turn.
        name: `a read before its own write in a listing`,
        enters: [
          `a read before its own write in a listing`,
          `action: list`,
          `action: read`,
          `action: write`,
          `action: turn`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
          { kind: `write`, name: `GATE`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
          { kind: `turn`, name: `HOME`, count: 1 },
        ),
      },
      {
        // A read of a name the listing does not hold ends it: the listed
        // names read after it are reads by name, never a copy.
        name: `an unlisted read over held reads`,
        enters: [
          `an unlisted read over held reads`,
          `action: list`,
          `action: read`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `HOME`, count: 1 },
          { kind: `read`, name: UNSET, count: 1 },
          ...NAMES.slice(1).map((name) => ({ kind: `read`, name, count: 1 })),
        ),
      },
      {
        // A copy whose prefixed variable the reader read, then wrote, before
        // it read the rest: the first read is still the copy's.
        name: `a completed listing over a read before its own write`,
        enters: [
          `a completed listing over a read before its own write`,
          `action: list`,
          `action: read`,
          `action: write`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `VITE_API`, count: 1 },
          { kind: `write`, name: `VITE_API`, count: 1 },
          ...NAMES.filter((name) => name !== `VITE_API`).map((name) => ({
            kind: `read`,
            name,
            count: 1,
          })),
        ),
      },
      {
        // The listed variable deleted after its read: the copy still read it.
        name: `a completed listing over a read before its own delete`,
        enters: [
          `a completed listing over a read before its own delete`,
          `action: list`,
          `action: read`,
          `action: delete`,
        ],
        build: only(
          { kind: `list`, name: `HOME`, count: 1 },
          { kind: `read`, name: `VITE_API`, count: 1 },
          { kind: `delete`, name: `VITE_API`, count: 1 },
          ...NAMES.filter((name) => name !== `VITE_API`).map((name) => ({
            kind: `read`,
            name,
            count: 1,
          })),
        ),
      },
      {
        name: `a read after a failed write`,
        enters: [
          `a read after a failed write`,
          `action: failed write`,
          `action: read`,
        ],
        build: only(
          { kind: `failed write`, name: `GATE`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
        ),
      },
      {
        name: `a read after its own delete`,
        enters: [
          `a read after its own delete`,
          `action: delete`,
          `action: read`,
        ],
        build: only(
          { kind: `delete`, name: `GATE`, count: 1 },
          { kind: `read`, name: `GATE`, count: 1 },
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
    // The records in the order the consumers get them.
    const stream = []
    // A consumer hashes a variable when it gets its read: the value then,
    // against the first value the code read of it since its last record.
    const read = new Map()
    const stale = new Set()
    let variables
    const values = []
    let exited
    const child = new Set()
    try {
      // The process's exit: what the reader asks to run then, by its own
      // hook on `process` (captured, so no test ends its worker).
      const exits = []
      /** @type {any} */
      const target = process
      const once = target.once
      target.once = function (event, ...rest) {
        if (event === `exit`) {
          exits.push(rest[0])
          return target
        }
        return Reflect.apply(once, target, [event, ...rest])
      }
      let env
      try {
        variables = Object.fromEntries(ENV)
        env = new Proxy(
          valuesRead(environmentLike(variables), read),
          environmentReader({
            record: (key, write) => {
              ;(write === true ? writes : reads).add(key)
              stream.push([write === true, key])
              const name = key.slice(`env:`.length)
              if (write === true || !read.has(name)) return
              if (read.get(name) !== variables[name]) stale.add(key)
              read.delete(name)
            },
          }),
        )
      } finally {
        target.once = once
      }
      for (const action of plan.actions) {
        if (action.kind === `a child exits`) {
          const run = spawnSync(process.execPath, [CHILD], {
            encoding: `utf8`,
            env: { ...Object.fromEntries(ENV), PATH: process.env.PATH },
          })
          for (const line of run.stdout.split(`\n`))
            if (line.startsWith(`R env:`)) child.add(line.slice(2))
          values.push(run.status)
          continue
        }
        if (action.kind === `exit`) {
          // The process ends here: what the reader recorded by then, with no
          // later turn.
          for (const end of exits) end()
          values.push(null)
          exited = {
            reads: [...reads],
            writes: [...writes],
            stream: [...stream],
          }
          break
        }
        values.push(
          action.kind === `turn` ? await act(env, action) : act(env, action),
        )
      }
      // The turn ends.
      await new Promise((resolve) => setTimeout(resolve, 0))
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    }
    observe(`reads`, [...(exited?.reads ?? reads)].sort())
    observe(`writes`, [...(exited?.writes ?? writes)].sort())
    // A consumer drops a read that comes after the variable's write: each
    // read the reader records must come before it.
    const written = new Set()
    const late = new Set()
    for (const [write, key] of exited?.stream ?? stream)
      if (write) written.add(key)
      else if (written.has(key)) late.add(key)
    observe(`late`, [...late].sort())
    observe(`stale`, [...stale].sort())
    observe(`values`, values)
    observe(`child`, [...child].sort())
    for (const state of reachOf(plan.actions)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    differs(`error`, READS, seenOf(trace)(`error`) ?? null, null) ??
    differs(`reads`, READS, seenOf(trace)(`reads`), expected.reads) ??
    differs(`writes`, READS, seenOf(trace)(`writes`), expected.writes) ??
    differs(`late`, READS, seenOf(trace)(`late`), []) ??
    differs(`stale`, READS, seenOf(trace)(`stale`), []) ??
    differs(`values`, READS, seenOf(trace)(`values`), expected.values) ??
    differs(`child`, READS, seenOf(trace)(`child`), expected.child) ??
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
    {
      // A completed copy drops its prefixed read that came before the write.
      name: `a copy drops the read before its write`,
      history: {
        constructed: `a completed listing over a read before its own write`,
      },
      law: READS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reads`
            ? {
                ...row,
                value: /** @type {string[]} */ (row.value).filter(
                  (key) => key !== `env:VITE_API`,
                ),
              }
            : row,
        ),
    },
    {
      // The rule before review R4-2: the listing stays open across the
      // write, so it completes as a copy.
      name: `a write keeps the listing open`,
      history: {
        constructed: `a completed listing over a read before its own write`,
      },
      law: READS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reads`
            ? {
                ...row,
                value: [
                  `env:VITEST_*`,
                  `env:VITEST_POOL`,
                  `env:VITE_*`,
                  `env:VITE_API`,
                ].sort(),
              }
            : row,
        ),
    },
    {
      // A held read recorded after the write: its consumer hashes the
      // value the write left, not the one the read returned.
      name: `a held read recorded after the write`,
      history: { constructed: `a read before its own write in a listing` },
      law: READS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `stale` ? { ...row, value: [`env:GATE`] } : row,
        ),
    },
    {
      // The read of the variable's first value dropped by the write after it.
      name: `a write hides the read before it`,
      history: { constructed: `a read before its own write in a listing` },
      law: READS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reads`
            ? {
                ...row,
                value: /** @type {string[]} */ (row.value).filter(
                  (key) => key !== `env:GATE`,
                ),
              }
            : row,
        ),
    },
  ],
})
