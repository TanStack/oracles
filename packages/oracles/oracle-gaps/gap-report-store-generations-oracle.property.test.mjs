/**
 * Budget: every campaign of this file ends within 10 s (`timeout`), and the
 * file within seconds (AGENTS.md: every feedback loop has a time budget).
 *
 * This oracle owns how one evidence store survives damaged files when many
 * checkouts and daemons share it, and how idle stores leave the cache,
 * checked on the store's files, on what a later run reads, and on the lines
 * a run prints. It owns `oracle-gaps/evidence.mjs#currentGeneration`,
 * `#retireGeneration`, `#pruneGenerations`, `#openCurrent`,
 * `#generationFile`, `#damagedLine`, `#openDaemonStore`, `#pruneIdleStores`,
 * `#newestIn` and `#removeLegacyStore`.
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
 * for 0 and `evidence-<n>.sqlite` after: the first one, at or after the
 * number `current` names, that is not marked. Retirement: a process that
 * finds a file is no database marks it (`evidence-<n>.corrupt`), and no
 * process takes it as current again, also one that names an older number. Staleness: a file older than the current one,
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
 * without reuse, with a note. Unusable store: a cold run and a daemon that
 * cannot use the store go on without reuse and hold no file of it open. Idle
 * stores: the sweep removes exactly the stores whose newest file is older
 * than the keep window.
 *
 * How it knows. The model replays the plan's actions on a state of
 * generations (their units, their last write, whether damaged, marked, or
 * blocked by a directory) and the current number, and gives what each read
 * finds, which generations have a file, a damaged file or a mark, and the
 * lines. The driver runs the actions with the real `coldStore`, the daemon's
 * `openDaemonStore` (`diskStore`)
 * and `retireGeneration` in a scratch directory, with the store's clock
 * frozen at a whole second (no test reads the clock, so the gap check counts
 * each test's work), and makes time pass by making the files older.
 *
 * Limits. One process at a time: the actions do not overlap. A daemon that
 * holds a file open while another process damages or retires it is judged
 * by its read or flush; a late retirement stands in for a process that found
 * a file damaged before another moved on, and a stale `current` for one that
 * read the number before another retired a file. A change that never marks
 * a damaged file makes an open retry it forever; the gap check cuts it by
 * time, a timeout gap, which may stay (decision by Kyle Mathews, 2026-12-22:
 * "if it's easy to catch sure but also fine leaving it as a gap"). Without
 * `node:sqlite` the store is one file per unit and has no generations: the
 * oracle then judges that no generation file, mark or damaged file's line
 * appears, and leaves out the actions that make one by hand.
 */
import { createRequire } from 'node:module'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  coldStore,
  openDaemonStore,
  pruneIdleStores,
  quietly,
  removeLegacyStore,
  retireGeneration,
  stateDirOf,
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
  `damage under a read`,
  `damage under a cold flush`,
  `damage under a daemon flush`,
  `a stale current`,
  `a current past the safe range`,
  `a current at the last number`,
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
  // What `current` names: where a run starts looking.
  let hint = 0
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
  // The current generation: the first one at or after what `current` names
  // that is not marked. A marked generation is never current.
  // Past the last safe number there is no generation: the store fails.
  const current = () => {
    let n = hint
    while (generations.get(n)?.marked) n += 1
    return Number.isSafeInteger(n) ? n : undefined
  }
  // A retirement marks the file.
  const retire = (n) => {
    const generation = at(n)
    generation.marked = true
    generation.last = now
  }
  const damage = (generation) => {
    corrupted = true
    generation.units.clear()
    generation.corrupt = true
    generation.file = true
    generation.last = now
  }
  // Opening: the current generation, named again in `current`; a file older
  // than it, unwritten for an hour, is removed; each damaged current file is
  // set aside, with no limit; the current one's file is made, or a directory
  // in its place fails the open; and a run that set one aside (`aside`, also
  // one before this open) prints how many the store holds.
  const open = (aside = 0) => {
    // The damaged files the store still holds: a mark whose file is there.
    const counted = () => {
      const count = [...generations.values()].filter(
        (g) => g.marked && g.file,
      ).length
      if (count > 3) reach.add(`past 3 damaged files`)
      if (count === 3) reach.add(`exactly 3 damaged files`)
      notes.push(damagedLine(count))
    }
    if (anHour) reach.add(`an exact hour`)
    anHour = false
    if (touchedOld) reach.add(`an old writer's generation judged`)
    touchedOld = false
    for (;;) {
      const next = current()
      if (next === undefined) return false
      if (hint < next) reach.add(`a marked generation skipped`)
      hint = next
      // A stale generation's files go, its mark stays (no process takes it
      // as current again); a directory is no file the store removes.
      for (const [n, old] of generations)
        if (n < hint && old.last <= now - 1 && old.file) {
          if (old.blocked) generations.set(n, { ...old, units: new Set() })
          else
            generations.set(n, {
              ...old,
              units: new Set(),
              corrupt: false,
              file: false,
            })
        }
      const generation = at(hint)
      if (generation.corrupt) {
        retire(hint)
        aside += 1
        continue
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
  }
  const write = (unit) => {
    at(hint).units.add(unit)
    at(hint).last = now
  }
  // Actions on the current generation, which do nothing when the store has
  // none left (past the last safe number).
  const ON_CURRENT = [
    `corrupt`,
    `damaged ahead`,
    `retire elsewhere`,
    `late retirement`,
    `a stale current`,
    `old writer`,
    `a directory in the file's place`,
  ]
  for (const action of plan.actions) {
    reach.add(`action: ${action.kind}`)
    if (ON_CURRENT.includes(action.kind) && current() === undefined) continue
    if (action.kind === `cold write` || action.kind === `daemon write`) {
      if (open()) write(action.unit)
      else {
        notes.push(FAILED)
        if (action.kind === `daemon write`)
          reach.add(`a daemon over a store it cannot open`)
      }
    } else if (action.kind === `daemon write across a retirement`) {
      // The daemon flushes one unit, another run retires its file, and the
      // daemon's next flush moves to the next one. A daemon whose store
      // cannot open runs without reuse, and the other run still retires.
      if (!open()) {
        notes.push(FAILED)
        retire(hint)
        reach.add(`a daemon over a store it cannot open`)
      } else {
        write(`a`)
        retire(hint)
        if (open()) write(action.unit)
        else notes.push(FAILED)
      }
    } else if (action.kind.startsWith(`damage under`)) {
      // A store opens, its file is damaged while it holds it, and its read
      // or flush sets the file aside and goes on in the next one.
      if (!open()) {
        notes.push(FAILED)
        if (action.kind === `damage under a read`) reads.push([])
      } else {
        damage(at(hint))
        retire(hint)
        if (!open(1)) notes.push(FAILED)
        else if (action.kind === `damage under a read`) reads.push([])
        else write(action.unit)
      }
    } else if (action.kind === `corrupt`) {
      const generation = at(current())
      if (!generation.blocked) damage(generation)
    } else if (action.kind === `damaged ahead`) {
      const from = current()
      for (let n = from + 1; n <= from + AHEAD[action.unit]; n += 1) {
        const generation = at(n)
        if (!generation.blocked) damage(generation)
      }
    } else if (action.kind === `retire elsewhere`) retire(current())
    else if (action.kind === `late retirement`) {
      // A process that found an older file damaged, two back when there is
      // one.
      const n = current()
      if (n > 0) {
        reach.add(`a late retirement`)
        retire(n - (n > 1 ? 2 : 1))
      }
    } else if (action.kind === `a stale current`) {
      // A writer that read an older number names it current.
      if (current() > 0) {
        reach.add(`a stale current named`)
        hint = current() - 1
      }
    } else if (action.kind === `old writer`) {
      const old = generations.get(current() - 1)
      if (old?.file && !old.blocked) {
        old.last = now
        touchedOld = true
      }
    } else if (action.kind === `broken current`) hint = 0
    // A number past the safe range names no generation: 0.
    else if (action.kind === `a current past the safe range`) hint = 0
    else if (action.kind === `a current at the last number`) {
      hint = Number.MAX_SAFE_INTEGER
      retire(Number.MAX_SAFE_INTEGER)
      reach.add(`the last generation number`)
    } else if (action.kind === `a directory in the file's place`) {
      const generation = at(current())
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
        reads.push([...at(hint).units].sort())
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
// The current generation as the law reads it: the first one at or after
// what `current` names (a whole number, else 0: decision of 2026-12-22) that
// is not marked.
const currentIn = (dir) => {
  let n
  try {
    const named = Number(readFileSync(join(dir, `current`), `utf8`).trim())
    n = Number.isSafeInteger(named) && named >= 0 ? named : 0
  } catch {
    n = 0
  }
  while (existsSync(join(dir, `evidence-${n}.corrupt`))) n += 1
  return Number.isSafeInteger(n) ? n : undefined
}
const variant = (unit) => ({ inputs: [[`/k`, unit]], unit: { unit } })
const HOUR_S = HOUR / 1000
// The store's clock, frozen at a whole second (no test reads the clock, so
// the check can count a test's work); the files' times follow it.
const CLOCK = Math.floor(Date.now() / 1000) * 1000
const now = () => CLOCK
// Bytes `from` to `to` of the open file `fd` overwritten with 0xff, every one
// that another process may write: win32 refuses a write over a range that a
// holder locked (EBUSY; SQLite locks bytes of its `-shm` while it has the
// store open), so a refused range is split until only its locked bytes are
// left. POSIX locks no byte against a write.
function overwrite(fd, from, to) {
  try {
    writeSync(fd, Buffer.alloc(to - from, 0xff), 0, to - from, from)
  } catch (error) {
    if (error?.code !== `EBUSY`) throw error
    if (to - from === 1) return
    const middle = Math.floor((from + to) / 2)
    overwrite(fd, from, middle)
    overwrite(fd, middle, to)
  }
}
// Generation n's files damaged, the database and its log, whoever holds
// them, as another process damages them: in place, since win32 cannot
// truncate a file that a holder maps (the `-shm`); a directory in the file's
// place stays.
function damageAt(dir, n) {
  const file = fileOf(dir, n)
  if (existsSync(file) && statSync(file).isDirectory()) return
  for (const suffix of [``, `-wal`, `-shm`]) {
    const at = `${file}${suffix}`
    const there = existsSync(at)
    if (!there && suffix !== ``) continue
    const fd = openSync(at, there ? `r+` : `w`)
    try {
      overwrite(fd, 0, there ? Math.max(4096, statSync(at).size) : 4096)
    } finally {
      closeSync(fd)
    }
  }
}
// A damaged file; a directory in its place stays.
const garbage = (file) => {
  if (!(existsSync(file) && statSync(file).isDirectory()))
    writeFileSync(file, Buffer.alloc(4096, 0xff))
}
function setTimes(dir, at) {
  for (const name of readdirSync(dir))
    utimesSync(join(dir, name), at(name), at(name))
}

// What a history does to the store's files by hand (it damages, marks, or
// names a file). Without node:sqlite the store has no generation files, so
// these change nothing that the law speaks of, and are not made.
const BY_HAND = [
  `daemon write across a retirement`,
  `corrupt`,
  `damage under a read`,
  `damage under a cold flush`,
  `damage under a daemon flush`,
  `a stale current`,
  `a current past the safe range`,
  `a current at the last number`,
  `damaged ahead`,
  `retire elsewhere`,
  `late retirement`,
  `old writer`,
  `broken current`,
  `a directory in the file's place`,
]

async function generationsDriver(plan, observe) {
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
  // A daemon opens its store as daemon.mjs does: a store it cannot open is
  // the daemon's to judge, so its error reaches the trace. An error at a
  // flush is the check's, which the session reports.
  const daemon = async (body) => {
    const store = await openDaemonStore(dir, { now, note })
    try {
      await body(store)
      await store.close()
    } catch {
      notes.push(FAILED)
    }
  }
  try {
    for (const action of plan.actions) {
      if (!hasSqlite && BY_HAND.includes(action.kind)) continue
      // No current generation left: an action on it does nothing.
      if (
        currentIn(dir) === undefined &&
        [
          `corrupt`,
          `damaged ahead`,
          `retire elsewhere`,
          `late retirement`,
          `a stale current`,
          `old writer`,
          `a directory in the file's place`,
        ].includes(action.kind)
      )
        continue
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
          retireGeneration(dir, currentIn(dir))
          store.put(action.unit, variant(action.unit))
        })
      else if (action.kind === `damage under a read`) {
        const store = await coldStore(dir, { now, note })
        damageAt(dir, currentIn(dir))
        reads.push(UNITS.filter((unit) => store.get(unit) !== undefined))
        await store.close()
      } else if (action.kind === `damage under a cold flush`) {
        const store = await coldStore(dir, { now, note })
        store.put(action.unit, variant(action.unit))
        damageAt(dir, currentIn(dir))
        await store.close()
      } else if (action.kind === `damage under a daemon flush`)
        await daemon((store) => {
          store.put(action.unit, variant(action.unit))
          damageAt(dir, currentIn(dir))
        })
      else if (action.kind === `corrupt`) damageAt(dir, currentIn(dir))
      else if (action.kind === `damaged ahead`)
        for (let k = 1; k <= AHEAD[action.unit]; k += 1)
          garbage(fileOf(dir, currentIn(dir) + k))
      else if (action.kind === `retire elsewhere`)
        retireGeneration(dir, currentIn(dir))
      else if (action.kind === `a current past the safe range`)
        writeFileSync(join(dir, `current`), `${2 ** 53}\n`)
      else if (action.kind === `a current at the last number`) {
        writeFileSync(join(dir, `current`), `${Number.MAX_SAFE_INTEGER}\n`)
        retireGeneration(dir, Number.MAX_SAFE_INTEGER)
      } else if (action.kind === `a stale current`) {
        if (currentIn(dir) > 0)
          writeFileSync(join(dir, `current`), `${currentIn(dir) - 1}\n`)
      } else if (action.kind === `late retirement`) {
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
  `a stale current named`,
  `a marked generation skipped`,
  `the last generation number`,
  `a daemon over a store it cannot open`,
]

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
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
    `oracle-gaps/evidence.mjs#openDaemonStore`,
  ],
  law: {
    statement: `For every sequence of cold runs, daemon flushes, damaged files, retirements by other processes, old writers and passing time on one store, a run reads exactly the units written to the current generation, never a retired one's; each damaged current file is marked and the next one named current, with no limit, and a run that set one aside prints one line with how many damaged files the store holds, adding past 3 that you should investigate what's wrong; a retirement never names an earlier file current; a current file that names no whole number reads as generation 0; each open and each flush moves to the current generation; a file older than the current one is removed once nothing of its generation was written for an hour, never before; and an error other than a damaged file leaves the run without reuse, with a note, also a daemon's whose store cannot open.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22, approving the store law's design: a corrupt store file is marked and the next one named current, it is never removed under its writer, and an old generation goes after an hour unwritten. Decisions by Kyle Mathews, 2026-12-22: keep trying with no limit, "but list how many damaged files have accumulated so I'll know to investigate — after 3 say 'you should investigate what's wrong'" (the line prints only when the run set one aside, and counts the damaged files still in the store); a current file that names no whole number reads as generation 0 ("same"). The point of D-B (2026-12-04): a store is never removed under a live daemon. The cold store's contract: a store error other than a corrupt file leaves the run without reuse, told once through a note; decision by Kyle Mathews, 2026-12-23 (review R3-A3): a daemon whose store cannot open, such as a cache directory it cannot write, runs without reuse too.`,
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
        // A daemon whose store cannot open runs without reuse, as a cold
        // run does (decision by Kyle Mathews, 2026-12-23, review R3-A3).
        name: `a daemon over a store it cannot open`,
        enters: [
          `a daemon over a store it cannot open`,
          `action: a directory in the file's place`,
          `action: daemon write`,
          `action: read`,
        ],
        build: only(
          step(`a directory in the file's place`),
          step(`daemon write`, `b`),
          step(`read`),
        ),
      },
      {
        // Another run retires the file of a daemon that runs without a
        // store; a cold run then writes to the next one (the random
        // campaign's counterexample).
        name: `a retirement under a daemon without a store`,
        enters: [
          `a daemon over a store it cannot open`,
          `action: a directory in the file's place`,
          `action: daemon write across a retirement`,
          `action: cold write`,
        ],
        build: only(
          step(`a directory in the file's place`),
          step(`daemon write across a retirement`),
          step(`cold write`),
        ),
      },
      {
        // A retired file that a directory holds the place of: the prune
        // cannot remove it, and its mark stays.
        name: `a retired directory left an hour`,
        enters: [
          `action: a directory in the file's place`,
          `action: retire elsewhere`,
          `action: an hour`,
          `action: read`,
        ],
        build: only(
          step(`a directory in the file's place`),
          step(`retire elsewhere`),
          step(`an hour`),
          step(`read`),
        ),
      },
      {
        // The same, with a unit written first and a read between.
        name: `a retired directory over a unit, left an hour`,
        enters: [
          `action: cold write`,
          `action: a directory in the file's place`,
          `action: retire elsewhere`,
          `action: an hour`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`a directory in the file's place`),
          step(`read`),
          step(`retire elsewhere`),
          step(`an hour`),
          step(`cold write`, `b`),
          step(`read`),
        ),
      },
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
        // A writer that read an older number, while every later one is
        // marked: no marked generation is current.
        name: `a stale current named`,
        enters: [
          `a stale current named`,
          `a marked generation skipped`,
          `action: retire elsewhere`,
          `action: a stale current`,
          `action: read`,
        ],
        build: only(
          step(`cold write`),
          step(`retire elsewhere`),
          step(`retire elsewhere`),
          step(`cold write`, `b`),
          step(`a stale current`),
          step(`read`),
        ),
      },
      {
        name: `the last generation number`,
        enters: [
          `the last generation number`,
          `action: a current at the last number`,
          `action: read`,
        ],
        build: only(step(`a current at the last number`), step(`read`)),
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
  // Without node:sqlite the store keeps one file per unit: no generation
  // file, no mark, and no damaged file's line.
  // A cold run's store is then in memory only (D-A, 2026-12-04): each read
  // finds nothing, whatever a daemon's file store holds.
  model: (plan) =>
    hasSqlite
      ? generationsModel(plan)
      : {
          reads: generationsModel({
            actions: plan.actions.filter(
              (action) => !BY_HAND.includes(action.kind),
            ),
          }).reads.map(() => []),
          files: [],
          damaged: [],
          marks: [],
          notes: [],
        },
  driver: generationsDriver,
  check: (_plan, trace, expected) =>
    threw(GENERATIONS, trace) ??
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
    pass,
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
// A store a run cannot use.

const UNUSABLE = `unusable store`
// What keeps a run from its store: a directory in its file's place, or a
// file whose units table has another shape (another CLI's).
const FAULTS = [
  `a directory in the file's place`,
  `a units table of another shape`,
]
const unusableArbitrary = fc.record({
  opener: fc.constantFrom(`cold`, `daemon`),
  fault: fc.constantFrom(...FAULTS),
})
// The model: the run goes on without reuse, told once, and holds no file of
// the store open (no write-ahead log or shared memory beside it). Without
// node:sqlite there is no database to fail.
const unusableModel = () => ({
  notes: hasSqlite ? [FAILED] : [],
  open: [],
})

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-generations.unusable-store`,
  owns: [`oracle-gaps/evidence.mjs#openDaemonStore`],
  law: {
    statement: `For every store a run cannot use (a directory in its file's place, or a file whose units table has another shape), a cold run and a daemon each go on without reuse, told once through a note, and hold no file of the store open.`,
    authority: `The cold store's contract: a store error other than a corrupt file leaves the run without reuse, told once, and the handle is released whatever the failure, so a failed store leaves no file open. Decision by Kyle Mathews, 2026-12-23 (review R3-A3): a daemon whose store cannot open runs without reuse too. The review of #489 (CodeRabbit): the daemon kept the database open.`,
    limits: `A file held open is seen by the write-ahead log and shared-memory files SQLite keeps beside it while it is open.`,
  },
  histories: {
    arbitrary: unusableArbitrary,
    fixedSeeds: [20261222],
    runs: 8,
    states: [`a cold run`, `a daemon`, ...FAULTS],
    measured: [],
    constructed: [`cold`, `daemon`].flatMap((opener) =>
      FAULTS.map((fault) => ({
        name: `a ${opener} store over ${fault}`,
        enters: [opener === `cold` ? `a cold run` : `a daemon`, fault],
        build: () => ({ opener, fault }),
      })),
    ),
  },
  model: unusableModel,
  driver: async (plan, observe) => {
    const scratch = mkdtempSync(join(tmpdir(), `gap-unusable-`))
    const dir = join(scratch, `store`)
    mkdirSync(dir, { recursive: true })
    const notes = []
    const note = (text) =>
      notes.push(
        text.startsWith(`the evidence store is not used by this check`)
          ? FAILED
          : text,
      )
    try {
      const file = join(dir, `evidence.sqlite`)
      if (plan.fault === FAULTS[0]) mkdirSync(file)
      else if (hasSqlite) {
        const { DatabaseSync } = createRequire(import.meta.url)(`node:sqlite`)
        const db = new DatabaseSync(file)
        db.exec(`CREATE TABLE units (id TEXT PRIMARY KEY, used_at INTEGER)`)
        db.close()
      }
      const store = await (
        plan.opener === `cold` ? coldStore : openDaemonStore
      )(dir, { now, note })
      store.put(`a`, variant(`a`))
      await store.close()
      observe(`notes`, notes)
      observe(
        `open`,
        readdirSync(dir)
          .filter((name) => /-(?:wal|shm)$/.test(name))
          .sort(),
      )
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
    observe(`reach`, plan.opener === `cold` ? `a cold run` : `a daemon`)
    observe(`reach`, plan.fault)
  },
  check: (_plan, trace, expected) =>
    threw(UNUSABLE, trace) ??
    differs(`notes`, UNUSABLE, seenOf(trace)(`notes`), expected.notes) ??
    differs(`open`, UNUSABLE, seenOf(trace)(`open`), expected.open) ??
    pass,
  calibrations: [
    {
      // The daemon keeps the database open after it gave up on it.
      name: `a handle left open`,
      history: {
        constructed: `a daemon store over a units table of another shape`,
      },
      law: UNUSABLE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `open`
            ? { ...row, value: [`evidence.sqlite-shm`, `evidence.sqlite-wal`] }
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
      // The store's newest file: its database, its log beside it, or a unit
      // file of the store without node:sqlite (`evidence/<id>.json`).
      newest: fc.constantFrom(`database`, `log`, `unit file`),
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
  ...(plan.stores.some((store) => store.newest === `unit file`)
    ? [`a newer unit file`]
    : []),
  ...(plan.stores.some((store) => store.age === KEEP_DAYS)
    ? [`a store exactly the window old`]
    : []),
  ...(plan.defaults ? [`the CLI's own call`] : []),
]

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-generations.idle-stores`,
  owns: [
    `oracle-gaps/evidence.mjs#pruneIdleStores`,
    `oracle-gaps/evidence.mjs#newestIn`,
  ],
  law: {
    statement: `For every set of stores in the cache, the sweep removes exactly the stores whose newest file is older than the keep window (two weeks), and keeps the rest, also a store exactly the window old; the CLI's own sweep reads the clock and the user's cache directory.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: the store is in the user's cache, which the OS does not clean, and a store nobody wrote for two weeks is swept, as each store prunes its units after two weeks.`,
    limits: `Up to three stores of one or two files; ages in whole days; the CLI's own call on this machine's platform. The sweep judges a store, then removes it: a store written in that instant may go, which costs its reuse only, never a result (decision by Kyle Mathews, 2026-12-23, review R4-A1: accepted).`,
  },
  histories: {
    arbitrary: sweepArbitrary,
    fixedSeeds: [20261222],
    runs: 40,
    states: [
      `an idle store`,
      `a fresh store`,
      `a newer log`,
      `a newer unit file`,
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
          `a newer unit file`,
          `a store exactly the window old`,
        ],
        build: () => ({
          stores: [
            { name: `s1`, age: 30, newest: `database` },
            { name: `s2`, age: 13, newest: `log` },
            { name: `s3`, age: 14, newest: `unit file` },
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
    // A whole second, so a store exactly the window old is exactly that. The
    // CLI's own call reads the clock later, by however long a loaded machine
    // takes to make the stores, so its stores are made an hour ahead: every
    // age is a whole number of days, so each verdict is the same, and the
    // exact edge is judged on the given clock.
    const now =
      Math.floor(Date.now() / 1000) * 1000 + (plan.defaults ? HOUR : 0)
    try {
      for (const store of plan.stores) {
        const dir = join(root, store.name)
        mkdirSync(dir)
        const old = new Date(now - 40 * DAY)
        const newest = new Date(now - store.age * DAY)
        mkdirSync(join(dir, `evidence`))
        const files = {
          database: join(dir, `evidence.sqlite`),
          log: join(dir, `evidence.sqlite-wal`),
          'unit file': join(dir, `evidence`, `a.json`),
        }
        for (const [kind, file] of Object.entries(files)) {
          writeFileSync(file, ``)
          const at = store.newest === kind ? newest : old
          utimesSync(file, at, at)
        }
        utimesSync(join(dir, `evidence`), old, old)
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

// ---------------------------------------------------------------------------
// The legacy store.

// The store a CLI before the store law kept in a package's state directory,
// which a run of that CLI may still hold: which of its names exist (the
// database and its log, the JSON store, or one file per unit under
// `evidence/`), which one was written last, how long ago, and whether the
// call reads the clock itself. A check of that CLI that reuses a unit
// touches the unit's file, which leaves its directory's time as it was.
const LEGACY_FILES = [
  `evidence.json`,
  `evidence.sqlite`,
  `evidence.sqlite-wal`,
  `evidence.sqlite-shm`,
  `evidence`,
]
// The names present are the drawn ones and the newest.
const legacyArbitrary = fc.record({
  files: fc.subarray(LEGACY_FILES),
  newest: fc.constantFrom(...LEGACY_FILES),
  minutes: fc.constantFrom(5, 59, 60, 61, 600),
  clock: fc.constantFrom(`given`, `real`),
})
const legacyPresent = (plan) => [...new Set([...plan.files, plan.newest])]
// The model: the files go once nothing wrote any of them for an hour; a
// writer may still hold a fresher store.
const legacyModel = (plan) => ({
  left: plan.minutes >= 60 ? [] : legacyPresent(plan).sort(),
})
const LEGACY = `legacy store`
const legacyReach = (plan) => [
  plan.minutes >= 60 ? `an idle legacy store` : `a fresh legacy store`,
  ...(plan.newest === `evidence`
    ? [`a unit file newer than its directory`]
    : []),
  ...(plan.clock === `real` ? [`the CLI's own clock`] : []),
]

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-generations.legacy-store`,
  owns: [
    `oracle-gaps/evidence.mjs#removeLegacyStore`,
    `oracle-gaps/evidence.mjs#newestIn`,
  ],
  law: {
    statement: `For every store that a CLI before the store law left in a package's state directory, the upgrade removes its files once nothing wrote any of them for an hour, and leaves a fresher one, which a running check of the earlier CLI may still hold.`,
    authority: `D-B (2026-12-04): a store is never removed under a live writer; the review of #489 (CodeRabbit): the upgrade's cleanup must not remove a store a running earlier check holds.`,
    limits: `The names the earlier CLI wrote, one unit file under \`evidence/\`; ages in minutes on the real clock.`,
  },
  histories: {
    arbitrary: legacyArbitrary,
    fixedSeeds: [20261222],
    runs: 40,
    states: [
      `a fresh legacy store`,
      `an idle legacy store`,
      `a unit file newer than its directory`,
      `the CLI's own clock`,
    ],
    measured: [],
    constructed: [
      {
        name: `a fresh legacy store`,
        enters: [`a fresh legacy store`],
        build: () => ({
          files: [`evidence.sqlite`],
          newest: `evidence.sqlite`,
          minutes: 5,
          clock: `given`,
        }),
      },
      {
        name: `an idle legacy store`,
        enters: [`an idle legacy store`, `the CLI's own clock`],
        build: () => ({
          files: [...LEGACY_FILES],
          newest: `evidence`,
          minutes: 600,
          clock: `real`,
        }),
      },
      {
        // A check of the earlier CLI that reused a unit a minute ago.
        name: `a unit file newer than its directory`,
        enters: [
          `a fresh legacy store`,
          `a unit file newer than its directory`,
        ],
        build: () => ({
          files: [`evidence`],
          newest: `evidence`,
          minutes: 5,
          clock: `given`,
        }),
      },
    ],
  },
  model: legacyModel,
  driver: (plan, observe) => {
    const scratch = mkdtempSync(join(tmpdir(), `gap-legacy-`))
    const pkg = join(scratch, `pkg`)
    mkdirSync(pkg)
    const state = stateDirOf(pkg)
    try {
      mkdirSync(state, { recursive: true })
      const now = Date.now()
      const old = new Date(now - 600 * 60_000)
      const at = new Date(now - plan.minutes * 60_000)
      for (const name of legacyPresent(plan)) {
        const time = name === plan.newest ? at : old
        if (name === `evidence`) {
          mkdirSync(join(state, name))
          writeFileSync(join(state, name, `a.json`), `{}`)
          utimesSync(join(state, name, `a.json`), time, time)
          utimesSync(join(state, name), old, old)
        } else {
          writeFileSync(join(state, name), ``)
          utimesSync(join(state, name), time, time)
        }
      }
      if (plan.clock === `real`) removeLegacyStore(pkg)
      else removeLegacyStore(pkg, { now })
      observe(
        `left`,
        readdirSync(state)
          .filter((name) => LEGACY_FILES.includes(name))
          .sort(),
      )
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      rmSync(state, { recursive: true, force: true })
      rmSync(scratch, { recursive: true, force: true })
    }
    for (const state of legacyReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(LEGACY, trace) ??
    differs(`left`, LEGACY, seenOf(trace)(`left`), expected.left) ??
    pass,
  calibrations: [
    {
      // The legacy store removed under a running earlier check.
      name: `removed while fresh`,
      history: { constructed: `a fresh legacy store` },
      law: LEGACY,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `left` ? { ...row, value: [] } : row,
        ),
    },
  ],
})
