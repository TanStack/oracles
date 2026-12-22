/**
 * This oracle owns how one evidence store survives damaged files when many
 * checkouts and daemons share it, and how idle stores leave the cache,
 * checked on the store's files, on what a later run reads, and on the lines
 * a run prints. It owns `oracle-gaps/evidence.mjs#currentGeneration`,
 * `#retireGeneration`, `#pruneGenerations`, `#openCurrent`,
 * `#generationFile`, `#damagedLine` and `#pruneIdleStores`.
 *
 * ```js
 * coldStore(dir)                       // → a damaged current file is marked, never removed, and the next one is current
 * coldStore(dir, { note })             // → note(`the evidence store holds damaged files set aside: 1`)
 * diskStore(dir).flush()               // → after another run named the next file current, the flush goes there
 * coldStore(dir) two hours later       // → a retired file no one wrote for an hour is gone
 * pruneIdleStores({ root, now })       // → a store no one wrote for two weeks is gone; a fresh one stays
 * ```
 *
 * Why not delete a damaged store and start again? Another worktree's daemon
 * may have the file open: on POSIX its writes would go to a file no one can
 * read again, and on win32 the delete fails. So the file is left as it is,
 * and every process moves to the next one when it opens the store or flushes.
 *
 * The parts. The generation: the store's current file, `evidence.sqlite`
 * for 0 and `evidence-<n>.sqlite` after, named in `current`. Retirement: a
 * process that finds the current file is no database marks it
 * (`evidence-<n>.corrupt`) and names the next one current, unless another
 * process named a later one. Staleness: a file older than the current one,
 * with nothing of its generation written for an hour or more. The clock: the
 * store's `now`, frozen here, which the files' times follow.
 *
 * The laws (decision by Kyle Mathews, GitHub KyleAMathews, 2026-12-22,
 * approving the store law's design: a damaged file is marked and the next one
 * named current, a file is never removed under its writer, an old generation
 * goes after an hour unwritten, and a store nobody wrote for two weeks is
 * swept; his decisions of 2026-12-22: keep trying with no limit, and a run
 * that set a damaged file aside prints how many the store holds, past 3 with
 * "you should investigate what's wrong"; a `current` that names no whole
 * number is generation 0; this keeps the point of D-B, 2026-12-04: a store is
 * never removed under a live daemon). Generations: a run reads the units
 * written to the current generation, never a retired one's; a damaged file
 * keeps its bytes until it is stale; each open and each flush moves to the
 * current generation; an error other than a damaged file leaves the run
 * without reuse, with a note. Idle stores: the sweep removes exactly the
 * stores whose newest file is older than the keep window.
 *
 * How it knows. The model replays the plan's actions on a state of
 * generations (their units, their last write, whether damaged, marked, or
 * blocked by a directory) and the current number, and gives what each read
 * finds, which generations have a file, a damaged file or a mark, and the
 * lines. The driver runs the actions with the real `coldStore`, `diskStore`
 * and `retireGeneration` in a scratch directory, with the store's clock
 * frozen at a whole second (no test reads the clock, so the gap check counts
 * each test's work), and makes time pass by making the files older.
 *
 * Limits. One process at a time: the actions do not overlap, so a daemon
 * that holds a file open while another process retires it is judged by its
 * next flush, and a late retirement stands in for a process that found the
 * file damaged before another moved on. A file damaged under an open handle
 * (a read's or a flush's retirement) is not generated. A change that names
 * the wrong next file current makes an open retry one damaged file forever;
 * the gap check cuts it by time, a timeout gap, which may stay (decision by
 * Kyle Mathews, 2026-12-22: "if it's easy to catch sure but also fine
 * leaving it as a gap"). Without `node:sqlite`
 * the store is one file per unit and has no generations: this oracle then
 * judges nothing.
 */
import { createRequire } from 'node:module'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  coldStore,
  diskStore,
  pruneIdleStores,
  quietly,
  retireGeneration,
} from './evidence.mjs'

const GENERATIONS = `generations`
const IDLE = `idle stores`
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const seenOf = (trace) => (checkpoint) =>
  trace.find((row) => row.checkpoint === checkpoint)?.value
const threw = (law, trace) =>
  differs(`error`, law, seenOf(trace)(`error`) ?? null, null)
const hasSqlite = quietly(() => {
  try {
    createRequire(import.meta.url)(`node:sqlite`)
    return true
  } catch {
    return false
  }
})

// ---------------------------------------------------------------------------
// Generations.

const ACTIONS = [
  `cold write`,
  `daemon write`,
  `daemon write across a retirement`,
  `corrupt`,
  `damaged ahead`,
  `retire elsewhere`,
  `late retirement`,
  `old writer`,
  `broken current`,
  `a directory in the file's place`,
  `later`,
  `an hour`,
  `read`,
]
const BROKEN = [`x`, `-1`, `1.5`]
const actionArbitrary = fc.record({
  kind: fc.constantFrom(...ACTIONS),
  unit: fc.constantFrom(`a`, `b`, `c`),
  text: fc.constantFrom(...BROKEN),
})
const generationsArbitrary = fc.record({
  actions: fc.array(actionArbitrary, { minLength: 1, maxLength: 8 }),
})
const UNITS = [`a`, `b`, `c`]
// How many damaged files wait ahead of the current one, by the action's unit.
const AHEAD = { a: 1, b: 2, c: 3 }
// The line a run prints when it set a damaged file aside (decision by Kyle
// Mathews, 2026-12-22): how many the store holds, and past 3 a warning.
const damagedLine = (count) =>
  `the evidence store holds damaged files set aside: ${count}${count > 3 ? `; you should investigate what's wrong` : ``}`
const FAILED = `the store failed`

// The model: the generations by number, each with its units, its last write,
// whether its file is damaged, whether it has a file and a mark, and whether
// a directory blocks its file; the current number; and what each read and
// note shows. Time is the store's clock, in hours.
function generationsModel(plan) {
  let now = 0
  let current = 0
  const generations = new Map()
  const reads = []
  const notes = []
  const reach = new Set()
  let staleOpened = false
  let corrupted = false
  let touchedOld = false
  let anHour = false
  const at = (n) => {
    if (!generations.has(n))
      generations.set(n, {
        units: new Set(),
        last: now,
        corrupt: false,
        file: false,
        marked: false,
        blocked: false,
      })
    return generations.get(n)
  }
  // A retirement marks the file, and names the next one current unless
  // another process named a later one.
  const retire = (n) => {
    const generation = at(n)
    generation.marked = true
    generation.last = now
    if (current <= n) current = n + 1
  }
  // Opening: each damaged current file is set aside, with no limit; the
  // current one's file is made, or a directory in its place fails the open;
  // a file older than the current one, unwritten for an hour, is removed; and
  // a run that set one aside prints how many the store holds.
  const open = () => {
    let aside = 0
    while (generations.get(current)?.corrupt) {
      retire(current)
      aside += 1
    }
    const generation = at(current)
    const counted = () => {
      const count = [...generations.values()].filter((g) => g.marked).length
      if (count > 3) reach.add(`past 3 damaged files`)
      if (count === 3) reach.add(`exactly 3 damaged files`)
      notes.push(damagedLine(count))
    }
    if (anHour) reach.add(`an exact hour`)
    anHour = false
    if (touchedOld) reach.add(`an old writer's generation judged`)
    touchedOld = false
    for (const [n, old] of generations)
      if (n < current && old.last <= now - 1) {
        // A directory is no file the store removes.
        if (old.blocked)
          generations.set(n, { ...at(n), units: new Set(), marked: false })
        else generations.delete(n)
      }
    if (generation.blocked) {
      if (aside > 0) counted()
      return false
    }
    if (generation.file && generation.last <= now - 1) staleOpened = true
    generation.file = true
    generation.last = now
    if (aside > 0) counted()
    return true
  }
  const write = (unit) => {
    at(current).units.add(unit)
    at(current).last = now
  }
  for (const action of plan.actions) {
    reach.add(`action: ${action.kind}`)
    if (action.kind === `cold write`) {
      if (open()) write(action.unit)
      else notes.push(FAILED)
    } else if (action.kind === `daemon write`) {
      if (open()) write(action.unit)
      else notes.push(FAILED)
    } else if (action.kind === `daemon write across a retirement`) {
      // The daemon flushes one unit, another run names the next file
      // current, and the daemon's next flush moves there.
      if (!open()) notes.push(FAILED)
      else {
        write(`a`)
        current += 1
        if (open()) write(action.unit)
        else notes.push(FAILED)
      }
    } else if (action.kind === `corrupt`) {
      const generation = at(current)
      if (!generation.blocked) {
        corrupted = true
        generation.units.clear()
        generation.corrupt = true
        generation.file = true
        generation.last = now
      }
    } else if (action.kind === `damaged ahead`)
      for (let n = current + 1; n <= current + AHEAD[action.unit]; n += 1) {
        const generation = at(n)
        if (generation.blocked) continue
        generation.units.clear()
        generation.corrupt = true
        generation.file = true
        generation.last = now
      }
    else if (action.kind === `retire elsewhere`) current += 1
    else if (action.kind === `late retirement`) {
      // A process that found an older file damaged, two back when there is
      // one.
      if (current > 0) {
        reach.add(`a late retirement`)
        retire(current - (current > 1 ? 2 : 1))
      }
    } else if (action.kind === `old writer`) {
      const old = generations.get(current - 1)
      if (old?.file && !old.blocked) {
        old.last = now
        touchedOld = true
      }
    } else if (action.kind === `broken current`) current = 0
    else if (action.kind === `a directory in the file's place`) {
      const generation = at(current)
      generation.units.clear()
      generation.corrupt = false
      generation.file = true
      generation.blocked = true
      generation.last = now
    } else if (action.kind === `later`) {
      if (corrupted) reach.add(`a corrupt file left an hour`)
      now += 2
    } else if (action.kind === `an hour`) {
      for (const generation of generations.values()) generation.last = now - 1
      anHour = true
    } else {
      if (corrupted) reach.add(`a read after a corruption`)
      if (open()) {
        if (staleOpened) reach.add(`a stale current generation read`)
        reads.push([...at(current).units].sort())
      } else {
        notes.push(FAILED)
        reads.push([])
      }
      staleOpened = false
    }
  }
  const numbers = (keep) =>
    [...generations]
      .filter(([, generation]) => keep(generation))
      .map(([n]) => n)
      .sort((x, y) => x - y)
  return {
    reads,
    files: numbers((generation) => generation.file),
    // A damaged file keeps its bytes while it is there.
    damaged: numbers((generation) => generation.corrupt && generation.file),
    marks: numbers((generation) => generation.marked),
    notes,
    reach: [...reach],
  }
}
const generationsReach = (plan) => generationsModel(plan).reach

// The store's files: generation n's database, `evidence.sqlite` for 0.
const fileOf = (dir, n) =>
  join(dir, n === 0 ? `evidence.sqlite` : `evidence-${n}.sqlite`)
const numbersIn = (dir, pattern) =>
  readdirSync(dir)
    .map((name) => pattern.exec(name))
    .filter(Boolean)
    .map((match) => Number(match[1] ?? 0))
    .sort((x, y) => x - y)
// The current generation as the decision of 2026-12-22 reads it: a whole
// number, else 0.
const currentIn = (dir) => {
  try {
    const n = Number(readFileSync(join(dir, `current`), `utf8`).trim())
    return Number.isInteger(n) && n >= 0 ? n : 0
  } catch {
    return 0
  }
}
const variant = (unit) => ({ inputs: [[`/k`, unit]], unit: { unit } })
const HOUR_S = HOUR / 1000
// The store's clock, frozen at a whole second (no test reads the clock, so
// the check can count a test's work); the files' times follow it.
const CLOCK = Math.floor(Date.now() / 1000) * 1000
const now = () => CLOCK
// A damaged file; a directory in its place stays.
const garbage = (file) => {
  if (!(existsSync(file) && statSync(file).isDirectory()))
    writeFileSync(file, Buffer.alloc(4096, 0xff))
}
function setTimes(dir, at) {
  for (const name of readdirSync(dir))
    utimesSync(join(dir, name), at(name), at(name))
}

async function generationsDriver(plan, observe) {
  if (!hasSqlite) return
  const scratch = mkdtempSync(join(tmpdir(), `gap-generations-`))
  const dir = join(scratch, `store`)
  mkdirSync(dir, { recursive: true })
  const reads = []
  const notes = []
  const note = (text) => {
    notes.push(
      text.startsWith(`the evidence store is not used by this check`)
        ? FAILED
        : text,
    )
  }
  const daemon = async (body) => {
    try {
      const store = await diskStore(dir, { now, note })
      await body(store)
      await store.close()
    } catch {
      notes.push(FAILED)
    }
  }
  try {
    for (const action of plan.actions) {
      if (action.kind === `cold write`) {
        const store = await coldStore(dir, { now, note })
        store.put(action.unit, variant(action.unit))
        await store.close()
      } else if (action.kind === `daemon write`)
        await daemon((store) => {
          store.put(action.unit, variant(action.unit))
        })
      else if (action.kind === `daemon write across a retirement`)
        await daemon(async (store) => {
          store.put(`a`, variant(`a`))
          await store.flush()
          writeFileSync(join(dir, `current`), `${currentIn(dir) + 1}\n`)
          store.put(action.unit, variant(action.unit))
        })
      else if (action.kind === `corrupt`) {
        const file = fileOf(dir, currentIn(dir))
        if (!(existsSync(file) && statSync(file).isDirectory()))
          for (const suffix of [``, `-wal`, `-shm`])
            if (existsSync(`${file}${suffix}`) || suffix === ``)
              writeFileSync(
                `${file}${suffix}`,
                Buffer.alloc(
                  existsSync(`${file}${suffix}`)
                    ? Math.max(4096, statSync(`${file}${suffix}`).size)
                    : 4096,
                  0xff,
                ),
              )
      } else if (action.kind === `damaged ahead`)
        for (let k = 1; k <= AHEAD[action.unit]; k += 1)
          garbage(fileOf(dir, currentIn(dir) + k))
      else if (action.kind === `retire elsewhere`)
        writeFileSync(join(dir, `current`), `${currentIn(dir) + 1}\n`)
      else if (action.kind === `late retirement`) {
        if (currentIn(dir) > 0)
          retireGeneration(dir, currentIn(dir) - (currentIn(dir) > 1 ? 2 : 1))
      } else if (action.kind === `old writer`) {
        const file = fileOf(dir, currentIn(dir) - 1)
        if (
          currentIn(dir) > 0 &&
          existsSync(file) &&
          !statSync(file).isDirectory()
        )
          utimesSync(file, CLOCK / 1000, CLOCK / 1000)
      } else if (action.kind === `broken current`)
        writeFileSync(join(dir, `current`), `${action.text}\n`)
      else if (action.kind === `a directory in the file's place`) {
        const file = fileOf(dir, currentIn(dir))
        for (const suffix of [``, `-wal`, `-shm`])
          rmSync(`${file}${suffix}`, { recursive: true, force: true })
        mkdirSync(file)
      } else if (action.kind === `later`)
        // Two hours pass: every file is two hours older.
        setTimes(
          dir,
          (name) => statSync(join(dir, name)).mtimeMs / 1000 - 2 * HOUR_S,
        )
      else if (action.kind === `an hour`)
        // Every file was last written exactly an hour ago.
        setTimes(dir, () => CLOCK / 1000 - HOUR_S)
      else {
        const store = await coldStore(dir, { now, note })
        reads.push(UNITS.filter((unit) => store.get(unit) !== undefined))
        await store.close()
      }
    }
    observe(`reads`, reads)
    const files = numbersIn(dir, /^evidence(?:-(\d+))?\.sqlite$/)
    observe(`files`, files)
    observe(
      `damaged`,
      files.filter((n) => {
        const file = fileOf(dir, n)
        return (
          !statSync(file).isDirectory() &&
          readFileSync(file).every((byte) => byte === 0xff)
        )
      }),
    )
    observe(`marks`, numbersIn(dir, /^evidence-(\d+)\.corrupt$/))
    observe(`notes`, notes)
  } catch (error) {
    observe(`error`, error instanceof Error ? error.message : String(error))
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  for (const state of generationsReach(plan)) observe(`reach`, state)
}
const only =
  (...actions) =>
  () => ({ actions })
const step = (kind, unit = `a`) => ({ kind, unit, text: `x` })
const GENERATION_STATES = [
  ...ACTIONS.map((kind) => `action: ${kind}`),
  `a read after a corruption`,
  `a corrupt file left an hour`,
  `a stale current generation read`,
  `past 3 damaged files`,
  `exactly 3 damaged files`,
  `a late retirement`,
  `an old writer's generation judged`,
  `an exact hour`,
]

oracleProperty({
  id: `oracle-gaps.store-generations`,
  // A store opens its database again only when the current generation moved:
  // a speed promise, owed a cost law (maintainer decision, 2026-11-12).
  work: { ratio: 1 },
  owns: [
    `oracle-gaps/evidence.mjs#currentGeneration`,
    `oracle-gaps/evidence.mjs#retireGeneration`,
    `oracle-gaps/evidence.mjs#pruneGenerations`,
    `oracle-gaps/evidence.mjs#openCurrent`,
    `oracle-gaps/evidence.mjs#generationFile`,
    `oracle-gaps/evidence.mjs#damagedLine`,
  ],
  law: {
    statement: `For every sequence of cold runs, daemon flushes, damaged files, retirements by other processes, old writers and passing time on one store, a run reads exactly the units written to the current generation, never a retired one's; each damaged current file is marked and the next one named current, with no limit, and a run that set one aside prints one line with how many damaged files the store holds, adding past 3 that you should investigate what's wrong; a retirement never names an earlier file current; a current file that names no whole number reads as generation 0; each open and each flush moves to the current generation; a file older than the current one is removed once nothing of its generation was written for an hour, never before; and an error other than a damaged file leaves the run without reuse, with a note.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22, approving the store law's design: a corrupt store file is marked and the next one named current, it is never removed under its writer, and an old generation goes after an hour unwritten. Decisions by Kyle Mathews, 2026-12-22: keep trying with no limit, "but list how many damaged files have accumulated so I'll know to investigate — after 3 say 'you should investigate what's wrong'" (the line prints only when the run set one aside, and counts the damaged files still in the store); a current file that names no whole number reads as generation 0 ("same"). The point of D-B (2026-12-04): a store is never removed under a live daemon. The cold store's contract: a store error other than a corrupt file leaves the run without reuse, told once through a note.`,
    limits: `Actions one at a time in one process; three units; the store's clock frozen, and the files aged in steps of one or two hours.`,
  },
  histories: {
    arbitrary: generationsArbitrary,
    fixedSeeds: [20261222],
    runs: 30,
    // Each constructed history fixes every action.
    bases: 1,
    states: GENERATION_STATES,
    measured: [],
    constructed: [
      ...ACTIONS.map((kind) => ({
        name: `action: ${kind}`,
        enters: [`action: ${kind}`, `action: read`],
        build: only(step(kind, `b`), step(`read`)),
      })),
      {
        name: `a read after a corruption`,
        enters: [
          `a read after a corruption`,
          `action: cold write`,
          `action: corrupt`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`cold write`, `b`),
          step(`read`),
        ),
      },
      {
        name: `a corrupt file left an hour`,
        enters: [
          `a corrupt file left an hour`,
          `action: cold write`,
          `action: corrupt`,
          `action: later`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`read`),
          step(`later`),
          step(`read`),
        ),
      },
      {
        name: `a stale current generation read`,
        enters: [
          `a stale current generation read`,
          `action: cold write`,
          `action: later`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`later`),
          step(`read`),
          step(`read`),
        ),
      },
      {
        name: `past 3 damaged files`,
        enters: [
          `past 3 damaged files`,
          `action: corrupt`,
          `action: damaged ahead`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`damaged ahead`, `c`),
          step(`read`),
        ),
      },
      {
        name: `exactly 3 damaged files`,
        enters: [
          `exactly 3 damaged files`,
          `action: corrupt`,
          `action: damaged ahead`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`damaged ahead`, `b`),
          step(`read`),
        ),
      },
      {
        name: `a late retirement`,
        enters: [
          `a late retirement`,
          `action: retire elsewhere`,
          `action: late retirement`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`retire elsewhere`),
          step(`retire elsewhere`),
          step(`cold write`, `b`),
          step(`late retirement`),
          step(`read`),
        ),
      },
      {
        name: `an old writer's generation judged`,
        enters: [
          `an old writer's generation judged`,
          `action: corrupt`,
          `action: later`,
          `action: old writer`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`read`),
          step(`later`),
          step(`old writer`),
          step(`read`),
        ),
      },
      {
        name: `an exact hour`,
        enters: [
          `an exact hour`,
          `action: corrupt`,
          `action: an hour`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`corrupt`),
          step(`read`),
          step(`an hour`),
          step(`read`),
        ),
      },
    ],
  },
  model: (plan) =>
    hasSqlite
      ? generationsModel(plan)
      : { reads: [], files: [], damaged: [], marks: [], notes: [], reach: [] },
  driver: generationsDriver,
  check: (_plan, trace, expected) =>
    !hasSqlite
      ? pass
      : (threw(GENERATIONS, trace) ??
        differs(`reads`, GENERATIONS, seenOf(trace)(`reads`), expected.reads) ??
        differs(`files`, GENERATIONS, seenOf(trace)(`files`), expected.files) ??
        differs(
          `damaged`,
          GENERATIONS,
          seenOf(trace)(`damaged`),
          expected.damaged,
        ) ??
        differs(`marks`, GENERATIONS, seenOf(trace)(`marks`), expected.marks) ??
        differs(`notes`, GENERATIONS, seenOf(trace)(`notes`), expected.notes) ??
        pass),
  calibrations: [
    {
      // A corrupt file deleted at once, under any process that holds it.
      name: `a corrupt file removed at once`,
      history: { constructed: `a read after a corruption` },
      law: GENERATIONS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `files` ? { ...row, value: [1] } : row,
        ),
    },
    {
      // Past 3 damaged files, a line without the warning.
      name: `no warning past 3`,
      history: { constructed: `past 3 damaged files` },
      law: GENERATIONS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `notes`
            ? { ...row, value: [damagedLine(1)] }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Idle stores.

const sweepArbitrary = fc.record({
  stores: fc.uniqueArray(
    fc.record({
      name: fc.constantFrom(`s1`, `s2`, `s3`),
      age: fc.constantFrom(1, 10, 13, 14, 15, 30),
      // The store's newest file: its database, or its log beside it.
      newest: fc.constantFrom(`database`, `log`),
    }),
    { minLength: 1, maxLength: 3, selector: (store) => store.name },
  ),
  // The CLI's own call: the clock and the cache directory by default.
  defaults: fc.boolean(),
})
// The model: a store stays while its newest file is within the window.
const KEEP_DAYS = 14
const sweepModel = (plan) => ({
  left: plan.stores
    .filter((store) => store.age <= KEEP_DAYS)
    .map((store) => store.name)
    .sort(),
})
const sweepReach = (plan) => [
  ...(plan.stores.some((store) => store.age > KEEP_DAYS)
    ? [`an idle store`]
    : []),
  ...(plan.stores.some((store) => store.age <= KEEP_DAYS)
    ? [`a fresh store`]
    : []),
  ...(plan.stores.some((store) => store.newest === `log`)
    ? [`a newer log`]
    : []),
  ...(plan.stores.some((store) => store.age === KEEP_DAYS)
    ? [`a store exactly the window old`]
    : []),
  ...(plan.defaults ? [`the CLI's own call`] : []),
]

oracleProperty({
  id: `oracle-gaps.store-generations.idle-stores`,
  owns: [`oracle-gaps/evidence.mjs#pruneIdleStores`],
  law: {
    statement: `For every set of stores in the cache, the sweep removes exactly the stores whose newest file is older than the keep window (two weeks), and keeps the rest, also a store exactly the window old; the CLI's own sweep reads the clock and the user's cache directory.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: the store is in the user's cache, which the OS does not clean, and a store nobody wrote for two weeks is swept, as each store prunes its units after two weeks.`,
    limits: `Up to three stores of one or two files; ages in whole days; the CLI's own call on this machine's platform.`,
  },
  histories: {
    arbitrary: sweepArbitrary,
    fixedSeeds: [20261222],
    runs: 40,
    states: [
      `an idle store`,
      `a fresh store`,
      `a newer log`,
      `a store exactly the window old`,
      `the CLI's own call`,
    ],
    measured: [],
    constructed: [
      {
        name: `an idle store beside a fresh one`,
        enters: [
          `an idle store`,
          `a fresh store`,
          `a newer log`,
          `a store exactly the window old`,
        ],
        build: () => ({
          stores: [
            { name: `s1`, age: 30, newest: `database` },
            { name: `s2`, age: 13, newest: `log` },
            { name: `s3`, age: 14, newest: `database` },
          ],
          defaults: false,
        }),
      },
      {
        name: `the CLI's own call`,
        enters: [`the CLI's own call`, `an idle store`, `a fresh store`],
        build: () => ({
          stores: [
            { name: `s1`, age: 30, newest: `database` },
            { name: `s2`, age: 1, newest: `database` },
          ],
          defaults: true,
        }),
      },
    ],
  },
  model: sweepModel,
  driver: (plan, observe) => {
    const cache = mkdtempSync(join(tmpdir(), `gap-idle-stores-`))
    // The CLI's own call finds the stores in the cache directory its
    // environment names; any other reading of it finds a decoy, never the
    // user's cache.
    const root = plan.defaults ? join(cache, `oracle-gaps`, `store`) : cache
    const decoy = join(cache, `decoy`)
    mkdirSync(root, { recursive: true })
    const saved = {
      gap: globalThis.__oracleGapsEnv,
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
    }
    // A whole second, so a store exactly the window old is exactly that; the
    // CLI's own call reads the clock a moment later, so its stores are made a
    // second ahead.
    const now =
      Math.floor(Date.now() / 1000) * 1000 + (plan.defaults ? 1000 : 0)
    try {
      for (const store of plan.stores) {
        const dir = join(root, store.name)
        mkdirSync(dir)
        const old = new Date(now - 40 * DAY)
        const newest = new Date(now - store.age * DAY)
        writeFileSync(join(dir, `evidence.sqlite`), ``)
        writeFileSync(join(dir, `evidence.sqlite-wal`), ``)
        utimesSync(
          join(dir, `evidence.sqlite`),
          store.newest === `database` ? newest : old,
          store.newest === `database` ? newest : old,
        )
        utimesSync(
          join(dir, `evidence.sqlite-wal`),
          store.newest === `log` ? newest : old,
          store.newest === `log` ? newest : old,
        )
        utimesSync(dir, old, old)
      }
      if (plan.defaults) {
        globalThis.__oracleGapsEnv = {
          XDG_CACHE_HOME: cache,
          LOCALAPPDATA: cache,
        }
        process.env.XDG_CACHE_HOME = decoy
        process.env.LOCALAPPDATA = decoy
        pruneIdleStores({ keepMs: KEEP_DAYS * DAY })
      } else pruneIdleStores({ root, keepMs: KEEP_DAYS * DAY, now })
      observe(`left`, readdirSync(root).sort())
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      globalThis.__oracleGapsEnv = saved.gap
      for (const name of [`XDG_CACHE_HOME`, `LOCALAPPDATA`])
        if (saved[name] === undefined) delete process.env[name]
        else process.env[name] = saved[name]
      rmSync(cache, { recursive: true, force: true })
    }
    for (const state of sweepReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(IDLE, trace) ??
    differs(`left`, IDLE, seenOf(trace)(`left`), expected.left) ??
    pass,
  calibrations: [
    {
      // Nothing swept: the cache grows without bound.
      name: `no sweep`,
      history: { constructed: `an idle store beside a fresh one` },
      law: IDLE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `left` ? { ...row, value: [`s1`, `s2`] } : row,
        ),
    },
  ],
})
