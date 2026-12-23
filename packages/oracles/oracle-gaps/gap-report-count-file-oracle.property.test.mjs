/**
 * Budget: every campaign of this file ends within 10 s (`timeout`), and the
 * file within seconds (AGENTS.md: every feedback loop has a time budget).
 *
 * This oracle owns the files that the gap CLI's test hooks share between
 * processes: a count that one process raises while another polls it, a hold
 * that waits for a count, and a marker written whole. It owns
 * `oracle-gaps/paths.mjs#raiseCount`, `#countOf`, `#countReadOf`,
 * `#waitForCount` and `#writeWhole`, checked on the counts, identities and
 * outcomes they return and on the files they leave.
 *
 * ```js
 * raiseCount(file); raiseCount(file); countOf(file) // → 2, and 0 before the first raise
 * countReadOf(file).id                              // → the file's inode while raises append, another after a replacement
 * waitForCount(file, 2, { boundMs, stepMs })        // → `reached` once two raises land, `replaced` when the file is swapped, else `unreached` after the bound
 * writeWhole(file, text)                            // → file holds text; when it throws, its own error, and the old file and nothing beside it
 * ```
 *
 * Why does a raise append a byte instead of writing the new number? On win32
 * a rename onto a file another process holds open fails (EPERM), so a raise
 * beside a reader that polls the file would throw; the torn-row hold (#211)
 * and the sampler (#311) did, and CI left `batch-4948-1.polls.4948.tmp`
 * behind. And what does a failed marker write leave? A marker is written to
 * a temporary file and renamed over the target; when the rename failed (a
 * directory in the target's place, or a mutated path that is `undefined`),
 * the temporary file stayed, and gap runs left `undefined.<pid>.tmp` files in
 * the package they checked.
 *
 * The parts. The count: a file's size, one byte per raise. The identity: the
 * file's inode (a file id on win32), from the same stat as its size, as a
 * bigint so no 64-bit id is cut. The hold: polls of one file, from its first
 * read, until the count rises by its number, the file is replaced, or the
 * bound passes. The whole write: a temporary file renamed over the target.
 *
 * The laws (the test hooks' counts, #211 and #311; a hold released by a
 * count, v21.2 R57; the marker writes of paths.mjs). Counts: for every
 * sequence of raises, replacements and reads, a read gives the number of
 * raises since the file was made (0 before it exists) and the file's own
 * inode, the same one while raises append and another after a replacement,
 * and a handle opened on the file sees every later raise; a read that fails
 * for another reason than a missing file throws. Raises beside a reader: a
 * raise beside another process that reads the file in a loop never throws,
 * and each one counts. Waiting: for every count file and every sequence of
 * raises, replacements and removals while a hold polls it, the hold returns
 * `replaced` at the first poll that finds another file than its first (one
 * past the count, one below it, or none), else `reached` at the first poll
 * whose count rose by its number since its first read, else `unreached`
 * once it has waited its bound, on the real clock too; a hold that starts
 * before the file exists takes the first file it finds. Whole writes: for
 * every write, the target afterwards holds the new text and nothing is left
 * beside it; a write that fails throws the failing step's own error, and
 * leaves the directory as it was.
 *
 * How it knows. The counts model counts raises per file and follows which
 * file a held handle opened; the driver checks each identity against the
 * file's own stat. The hold's model reads the file's state after each poll
 * and names the first poll that decides. The whole-write model gives the
 * directory's tree after the write, and the driver takes the failing step
 * alone in a twin directory to know its own error. The drivers run the real
 * functions on files in a scratch directory; the hold's sleep seam applies
 * the next change to the file, so no test waits on the clock, except the
 * histories that judge the real sleep, which check only that the time that
 * passed is at least the bound.
 *
 * Limits. A held handle is closed before a replacement: win32 refuses a
 * rename onto a file a handle holds open, which is why counts append. Two
 * replacements with no read between are not made: a file made after its
 * predecessor is gone may take the inode that file had. The real sleep is
 * judged by the time that passed, so a scheduler pause could stand in for a
 * sleep that never ran. A failed write is made by a missing directory, a
 * directory in the target's or the temporary file's place, a read-only
 * file in the temporary file's place, a path only a template accepts, and a
 * failure while writing, through the write's seam
 * (as a full disk makes it).
 */
import { spawn } from 'node:child_process'
import {
  chmodSync,
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  countOf,
  countReadOf,
  raiseCount,
  waitForCount,
  writeWhole,
} from './paths.mjs'

const COUNTS = `counts`
const BESIDE = `raises beside a reader`
const WAITING = `waiting`
const WHOLE = `whole writes`
const seenOf = (trace) => (checkpoint) =>
  trace.find((row) => row.checkpoint === checkpoint)?.value
const threw = (law, trace) =>
  differs(`error`, law, seenOf(trace)(`error`) ?? null, null)
const scratch = (name) => mkdtempSync(join(tmpdir(), `gap-count-${name}-`))

// ---------------------------------------------------------------------------
// Counts.

const COUNT_ACTIONS = [`raise`, `read`, `replace`, `hold`, `misread`]
const countsArbitrary = fc.record({
  actions: fc.array(
    fc.record({
      kind: fc.constantFrom(...COUNT_ACTIONS),
      // A replacement's count: the text it writes, one byte each.
      size: fc.integer({ min: 0, max: 3 }),
    }),
    { minLength: 1, maxLength: 10 },
  ),
})
// No two replacements without a read between (a file made after its
// predecessor is gone may take that file's inode).
const resolveCounts = (h) => {
  let replacedSinceRead = false
  const actions = []
  for (const action of h.actions) {
    if (action.kind === `replace`) {
      if (replacedSinceRead) continue
      replacedSinceRead = true
    } else if (action.kind === `read`) replacedSinceRead = false
    actions.push(action)
  }
  return { ...h, actions }
}
// The model: the file's count, and which file (by generation) each read and
// the held handle see. A replacement is a new file, and the held handle is
// closed before it; a handle is held only on a file that exists.
function countsModel(plan) {
  let count = 0
  let generation = -1
  let held = false
  let last
  const reads = []
  const reach = new Set()
  let raisedUnderHold = false
  for (const action of plan.actions) {
    reach.add(`action: ${action.kind}`)
    if (action.kind === `raise`) {
      if (generation < 0) generation = 0
      count += 1
      if (held) raisedUnderHold = true
    } else if (action.kind === `replace`) {
      held = false
      generation += 1
      count = action.size
    } else if (action.kind === `hold`) {
      if (generation >= 0) held = true
    } else if (action.kind === `read`) {
      if (generation < 0) reach.add(`a read before the file exists`)
      if (held && raisedUnderHold) reach.add(`a held handle across raises`)
      reads.push({
        count,
        id:
          generation < 0
            ? `none`
            : last === undefined
              ? `first`
              : last === generation
                ? `same`
                : `another`,
        held: held ? count : null,
      })
      if (generation >= 0) last = generation
    } else reads.push({ misread: `throws` })
  }
  return { reads, reach: [...reach] }
}
const countsOf =
  (...actions) =>
  () => ({ actions })
const step = (kind, size = 0) => ({ kind, size })

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.counts`,
  owns: [
    `oracle-gaps/paths.mjs#raiseCount`,
    `oracle-gaps/paths.mjs#countOf`,
    `oracle-gaps/paths.mjs#countReadOf`,
  ],
  law: {
    statement: `For every sequence of raises, replacements and reads of a count file, a read gives the number of raises since the file was made (0 before it exists) and the file's own inode, the same one while raises append and another after a replacement, and a handle opened on the file sees every later raise of it; a read that fails for another reason than a missing file throws.`,
    authority: `The test hooks' counts (#211, #311): a raise appends one byte and never replaces the file, since win32 refuses a rename onto a file another process holds open; a count misread as 0 would release a hold by raises it never waited for (v21.2 R57); the identity is a bigint, since a number cannot hold every 64-bit win32 file id.`,
    limits: `A held handle is closed before a replacement (win32 refuses the rename beside it). No two replacements without a read between: a file made after its predecessor is gone may take its inode.`,
  },
  histories: {
    arbitrary: countsArbitrary,
    fixedSeeds: [20261223],
    runs: 60,
    states: [
      ...COUNT_ACTIONS.map((kind) => `action: ${kind}`),
      `a read before the file exists`,
      `a held handle across raises`,
    ],
    measured: [],
    constructed: [
      {
        name: `raises, a replacement, and a held handle`,
        enters: [
          ...COUNT_ACTIONS.map((kind) => `action: ${kind}`),
          `a read before the file exists`,
          `a held handle across raises`,
        ],
        build: countsOf(
          step(`read`),
          step(`raise`),
          step(`hold`),
          step(`raise`),
          step(`read`),
          step(`replace`, 3),
          step(`read`),
          step(`raise`),
          step(`read`),
          step(`misread`),
        ),
      },
    ],
  },
  resolve: resolveCounts,
  model: countsModel,
  driver: (plan, observe) => {
    const dir = scratch(`counts`)
    const file = join(dir, `count`)
    let held
    const release = () => {
      if (held !== undefined) closeSync(held)
      held = undefined
    }
    try {
      const reads = []
      let last
      for (const action of plan.actions) {
        if (action.kind === `raise`) raiseCount(file)
        else if (action.kind === `replace`) {
          // A replacement as a marker write makes it: a new file renamed
          // over the count, with no handle held on it.
          release()
          writeWhole(file, `.`.repeat(action.size))
        } else if (action.kind === `hold`) {
          if (held === undefined && countReadOf(file).id !== undefined)
            held = openSync(file, `r`)
        } else if (action.kind === `read`) {
          const { count, id } = countReadOf(file)
          if (countOf(file) !== count) throw new Error(`countOf disagrees`)
          // The identity is the file's own inode, from a stat of its own.
          const own =
            id === undefined ? undefined : statSync(file, { bigint: true }).ino
          if (id !== own)
            throw new Error(`an identity that is not the file's inode`)
          reads.push({
            count,
            id:
              id === undefined
                ? `none`
                : last === undefined
                  ? `first`
                  : last === id
                    ? `same`
                    : `another`,
            held:
              held === undefined
                ? null
                : Number(fstatSync(held, { bigint: true }).size),
          })
          if (id !== undefined) last = id
        } else
          try {
            countOf(`${file}\0`)
            reads.push({ misread: `a count` })
          } catch {
            reads.push({ misread: `throws` })
          }
      }
      observe(`reads`, reads)
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      release()
      rmSync(dir, { recursive: true, force: true })
    }
    for (const state of countsModel(plan).reach) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(COUNTS, trace) ??
    differs(`reads`, COUNTS, seenOf(trace)(`reads`), expected.reads) ??
    pass,
  calibrations: [
    {
      // A raise that rewrites the file: the held handle keeps its old count.
      name: `a raise that replaces the file`,
      history: { constructed: `raises, a replacement, and a held handle` },
      law: COUNTS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reads`
            ? {
                ...row,
                value: /** @type {Array<any>} */ (row.value).map((read) =>
                  read.held === 2 ? { ...read, held: 1 } : read,
                ),
              }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Raises beside a reader.

// A second process reads the count file in a loop; each read it reports is
// answered by a raise, so the raises overlap its reads, paced by a count,
// never by a timer.
const READER = `const fs = require('fs'); const read = () => { try { fs.readFileSync(process.argv[1]) } catch {} process.stdout.write('.') }; setInterval(read, 1)`

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.raises-beside-a-reader`,
  owns: [`oracle-gaps/paths.mjs#raiseCount`],
  law: {
    statement: `For every number of raises made beside another process that reads the count file in a loop, no raise throws, and the count is one more than the raises before the reader began, for each raise.`,
    authority: `The test hooks' counts (#211, #311): a raise appends and never renames, so a reader that holds the file open never blocks it; CI run 45323185381 left \`batch-4948-1.polls.4948.tmp\` when a rename met such a reader on win32.`,
    limits: `One reader process, from 10 to 60 raises.`,
  },
  histories: {
    arbitrary: fc.record({ raises: fc.integer({ min: 10, max: 60 }) }),
    fixedSeeds: [20261223],
    runs: 4,
    states: [`raises overlap a reader's reads`],
    measured: [],
    constructed: [
      {
        name: `raises overlap a reader's reads`,
        enters: [`raises overlap a reader's reads`],
        build: () => ({ raises: 40 }),
      },
    ],
  },
  model: (plan) => ({ count: plan.raises + 1 }),
  driver: async (plan, observe) => {
    const dir = scratch(`beside`)
    const file = join(dir, `count`)
    raiseCount(file)
    const reader = spawn(process.execPath, [`-e`, READER, file], {
      stdio: [`ignore`, `pipe`, `ignore`],
    })
    // The reader's end: its exit, or a launch that failed (no exit follows).
    const ended = new Promise((resolve) => {
      reader.once(`exit`, resolve)
      reader.once(`error`, resolve)
    })
    try {
      let raises = 0
      let reads = 0
      await new Promise((resolve, reject) => {
        // A reader that ends before the raises are made ends the wait too.
        reader.once(`error`, reject)
        reader.once(`exit`, (code) =>
          reject(new Error(`the reader ended (${code}) before the raises`)),
        )
        reader.stdout.on(`data`, (chunk) => {
          reads += chunk.length
          if (raises >= plan.raises) return
          try {
            raiseCount(file)
          } catch (error) {
            raises = plan.raises
            reject(error)
            return
          }
          raises += 1
          if (raises === plan.raises) resolve(undefined)
        })
      })
      observe(`count`, countOf(file))
      if (reads >= plan.raises)
        observe(`reach`, `raises overlap a reader's reads`)
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      reader.kill()
      // The reader's handle closes once it has exited, so the directory can
      // be removed on win32.
      await ended
      rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_plan, trace, expected) =>
    threw(BESIDE, trace) ??
    differs(`count`, BESIDE, seenOf(trace)(`count`), expected.count) ??
    pass,
  calibrations: [
    {
      // A raise lost to the reader.
      name: `a raise lost beside the reader`,
      history: { constructed: `raises overlap a reader's reads` },
      law: BESIDE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `count` ? { ...row, value: 40 } : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Waiting for a count.

const CHANGES = [`none`, `raise`, `replace past`, `replace below`, `remove`]
const waitArbitrary = fc.record({
  // The file before the hold's first read: none yet (-1), or with raises.
  start: fc.integer({ min: -1, max: 2 }),
  more: fc.integer({ min: 1, max: 3 }),
  // The bound and the step between polls, in ms: a bound that is no
  // multiple of the step too.
  boundMs: fc.integer({ min: 0, max: 40 }),
  stepMs: fc.integer({ min: 1, max: 12 }),
  // The change to the file before each poll after the first.
  changes: fc.array(fc.constantFrom(...CHANGES), { maxLength: 6 }),
  clock: fc.constantFrom(`seam`, `real`),
})
// On the real clock no change comes: the hold waits out its bound.
const resolveWait = (h) => (h.clock === `real` ? { ...h, changes: [] } : h)
// The model: the file's state after each change, and the first poll that
// decides. A replacement writes a count past the one the hold waits for, or
// its first count, below it.
function waitModel(plan) {
  let file = plan.start < 0 ? undefined : 0
  let count = Math.max(plan.start, 0)
  const first = count
  let id = file
  // Each poll after the first sleeps one step; the bound has passed once
  // the steps slept reach it.
  const decided = (result, polls) => ({
    result,
    slept: plan.clock === `seam` ? Array(polls).fill(plan.stepMs) : null,
    waitedTheBound: plan.clock === `real` ? true : null,
    by: polls > 0 ? plan.changes[polls - 1] : undefined,
  })
  for (let polls = 0; ; polls += 1) {
    if (id === undefined) id = file
    else if (file !== id) return decided(`replaced`, polls)
    if (count >= first + plan.more) return decided(`reached`, polls)
    if (polls * plan.stepMs >= plan.boundMs) return decided(`unreached`, polls)
    const change = plan.changes[polls] ?? `none`
    if (change === `raise`) {
      file ??= 0
      count += 1
    } else if (change.startsWith(`replace`)) {
      file = (file ?? 0) + 1
      count = change === `replace past` ? first + plan.more + 2 : first
    } else if (change === `remove`) {
      file = undefined
      count = 0
    }
  }
}
const waitReach = (plan) => {
  const { result, by } = waitModel(plan)
  return [
    `outcome: ${result}`,
    ...(plan.start < 0 ? [`a hold before the file exists`] : []),
    ...(plan.clock === `real` ? [`the real clock`] : []),
    ...(result === `replaced` ? [`replaced by: ${by}`] : []),
    ...(result === `unreached` && plan.boundMs % plan.stepMs !== 0
      ? [`a bound that is no multiple of the step`]
      : []),
  ]
}
const waitOf = (overrides) => () => ({
  start: 1,
  more: 2,
  boundMs: 40,
  stepMs: 10,
  changes: [],
  clock: `seam`,
  ...overrides,
})

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.waiting`,
  owns: [`oracle-gaps/paths.mjs#waitForCount`],
  law: {
    statement: `For every count file and every sequence of raises, replacements and removals while a hold polls it, the hold returns \`replaced\` at the first poll that finds another file than its first (one past the count, one below it, or none), else \`reached\` at the first poll whose count rose by its number since its first read, else \`unreached\` once it has waited its bound, on the real clock too; a hold that starts before the file exists takes the first file it finds.`,
    authority: `A hold released by a count (v21.2 R57): the hold waits by its reads alone, the identity is read before the count, and the bound only keeps a broken raiser from holding the reader forever.`,
    limits: `The file changes between polls, through the hold's sleep seam; the real sleep is judged by the time that passed, so a scheduler pause could stand in for a sleep that never ran. Steps of 1 to 12 ms, bounds up to 40 ms. One change between polls: two replacements between polls may give a file its predecessor's inode.`,
  },
  histories: {
    arbitrary: waitArbitrary,
    fixedSeeds: [20261223],
    runs: 60,
    states: [
      `outcome: reached`,
      `outcome: replaced`,
      `outcome: unreached`,
      `a hold before the file exists`,
      `replaced by: replace past`,
      `replaced by: replace below`,
      `replaced by: remove`,
      `the real clock`,
      `a bound that is no multiple of the step`,
    ],
    measured: [],
    constructed: [
      {
        // The steps slept pass the bound before they reach it again.
        name: `a bound that is no multiple of the step`,
        enters: [
          `outcome: unreached`,
          `a bound that is no multiple of the step`,
        ],
        build: waitOf({ more: 1, boundMs: 6, stepMs: 4 }),
      },
      {
        name: `a hold before the file exists`,
        enters: [`outcome: reached`, `a hold before the file exists`],
        build: waitOf({
          start: -1,
          more: 1,
          boundMs: 30,
          changes: [`raise`],
        }),
      },
      ...[`replace past`, `replace below`, `remove`].map((change) => ({
        name: `replaced by: ${change}`,
        enters: [`outcome: replaced`, `replaced by: ${change}`],
        build: waitOf({ changes: [`raise`, change, `raise`] }),
      })),
      {
        name: `the real clock`,
        enters: [`outcome: unreached`, `the real clock`],
        build: waitOf({ more: 1, boundMs: 30, clock: `real` }),
      },
    ],
  },
  resolve: resolveWait,
  model: (plan) => {
    const { result, slept, waitedTheBound } = waitModel(plan)
    return { result, slept, waitedTheBound }
  },
  driver: (plan, observe) => {
    const dir = scratch(`wait`)
    const file = join(dir, `count`)
    try {
      for (let i = 0; i < plan.start; i += 1) raiseCount(file)
      if (plan.start === 0) writeFileSync(file, ``)
      const first = Math.max(plan.start, 0)
      let polls = 0
      const slept = []
      const sleep = (ms) => {
        slept.push(ms)
        const change = plan.changes[polls] ?? `none`
        polls += 1
        if (change === `raise`) raiseCount(file)
        else if (change === `replace past`)
          writeWhole(file, `.`.repeat(first + plan.more + 2))
        else if (change === `replace below`) writeWhole(file, `.`.repeat(first))
        else if (change === `remove`) rmSync(file, { force: true })
      }
      const started = performance.now()
      const result = waitForCount(file, plan.more, {
        boundMs: plan.boundMs,
        stepMs: plan.stepMs,
        ...(plan.clock === `seam` ? { sleep } : {}),
      })
      const waited = performance.now() - started
      observe(`result`, result)
      observe(`slept`, plan.clock === `seam` ? slept : null)
      // On the real clock, the time the hold waited is at least its bound.
      observe(
        `waitedTheBound`,
        plan.clock === `real` ? waited >= plan.boundMs : null,
      )
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    for (const state of waitReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(WAITING, trace) ??
    differs(`result`, WAITING, seenOf(trace)(`result`), expected.result) ??
    differs(`slept`, WAITING, seenOf(trace)(`slept`), expected.slept) ??
    differs(
      `waitedTheBound`,
      WAITING,
      seenOf(trace)(`waitedTheBound`),
      expected.waitedTheBound,
    ) ??
    pass,
  calibrations: [
    {
      // A replacement below the count missed: the hold waits it out.
      name: `a replacement below the count missed`,
      history: { constructed: `replaced by: replace below` },
      law: WAITING,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result` ? { ...row, value: `unreached` } : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Whole writes.

const TARGETS = [
  `a file`,
  `a new file`,
  `a missing directory`,
  `a directory in its place`,
  `a directory in the temporary file's place`,
  `a path only a template accepts`,
  `a failure while writing over a file`,
  `a read-only file in the temporary file's place`,
]
const wholeArbitrary = fc.record({
  target: fc.constantFrom(...TARGETS),
  text: fc.constantFrom(``, `1\n`, `a longer marker\n`),
})
// The directory before the write, as a tree: a file by its text, a
// directory by its entries.
/** @returns {Record<string, any>} */
const before = (plan) => ({
  other: `kept`,
  ...([`a file`, `a failure while writing over a file`].includes(plan.target)
    ? { target: `old` }
    : {}),
  ...(plan.target === `a directory in its place`
    ? { target: { inside: `` } }
    : {}),
  ...(plan.target === `a directory in the temporary file's place`
    ? { [`target.${process.pid}.tmp`]: { inside: `` } }
    : {}),
  ...(plan.target === `a read-only file in the temporary file's place`
    ? { [`target.${process.pid}.tmp`]: `stale` }
    : {}),
})
// A read-only file refuses a write, except to the superuser of a posix
// machine, which this machine's user decides.
const readOnlyRefuses = process.getuid?.() !== 0
// The model: a write that can land leaves the tree with the target holding
// the text; one that cannot throws the failing step's own error and leaves
// the tree as it was.
const lands = (plan) =>
  plan.target === `a file` ||
  plan.target === `a new file` ||
  (plan.target === `a read-only file in the temporary file's place` &&
    !readOnlyRefuses)
// A write that lands has taken the temporary file's place too: it renamed
// the file there over the target.
const wholeModel = (plan) => {
  const { [`target.${process.pid}.tmp`]: _taken, ...rest } = before(plan)
  return {
    ownError: lands(plan) ? null : true,
    tree: lands(plan) ? { ...rest, target: plan.text } : before(plan),
  }
}
// A directory's tree, as `before` writes it.
const treeOf = (dir) =>
  Object.fromEntries(
    readdirSync(dir)
      .sort()
      .map((name) => {
        const at = join(dir, name)
        return [
          name,
          statSync(at).isDirectory() ? treeOf(at) : readFileSync(at, `utf8`),
        ]
      }),
  )
// The step that fails, taken alone in a twin directory with the same names:
// its own error.
const TEMPORARY = `target.${process.pid}.tmp`
const stepError = (plan, twin) => {
  try {
    if (plan.target === `a missing directory`)
      writeFileSync(join(twin, `gone`, TEMPORARY), ``)
    else if (plan.target === `a directory in the temporary file's place`) {
      mkdirSync(join(twin, TEMPORARY))
      writeFileSync(join(twin, TEMPORARY), ``)
    } else if (
      plan.target === `a read-only file in the temporary file's place`
    ) {
      writeFileSync(join(twin, TEMPORARY), `stale`)
      chmodSync(join(twin, TEMPORARY), 0o444)
      writeFileSync(join(twin, TEMPORARY), ``)
    } else {
      writeFileSync(join(twin, TEMPORARY), ``)
      if (plan.target === `a directory in its place`) {
        mkdirSync(join(twin, `target`))
        writeFileSync(join(twin, `target`, `inside`), ``)
        renameSync(join(twin, TEMPORARY), join(twin, `target`))
      } else
        renameSync(
          join(twin, TEMPORARY),
          /** @type {any} */ ({ toString: () => `` }),
        )
    }
  } catch (error) {
    return error
  }
  return undefined
}
// One error is another's when its class, code, call and message agree, with
// each directory's path read as one name.
const sameError = (a, b, dirs) => {
  const message = (error, dir) =>
    String(error?.message).replaceAll(dir, `<dir>`)
  return (
    a?.constructor === b?.constructor &&
    a?.code === b?.code &&
    a?.syscall === b?.syscall &&
    message(a, dirs[0]) === message(b, dirs[1])
  )
}

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.whole-writes`,
  owns: [`oracle-gaps/paths.mjs#writeWhole`],
  law: {
    statement: `For every write of a marker, the target afterwards holds the new text whole and nothing is left beside it; a write that cannot land (a missing directory, a directory in the target's or the temporary file's place, a read-only file in the temporary file's place, a path only a template accepts, a failure after part of the text is written) throws the failing step's own error and leaves the directory as it was: a temporary file that the write could not open is not its own, and stays.`,
    authority: `The marker writes of paths.mjs (\`writeWhole\`): a temporary file, then a rename, so a reader sees the old text or the new, never a part. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: a write that fails throws its own error, and leaves the old file and nothing beside it (gap runs had left \`undefined.<pid>.tmp\` files in the package they checked).`,
    limits: `One process writes; the failures named. A failure while writing is made through the write's seam, as a full disk would make it.`,
  },
  histories: {
    arbitrary: wholeArbitrary,
    fixedSeeds: [20261223],
    runs: 30,
    states: TARGETS.map((target) => `target: ${target}`),
    measured: [],
    constructed: TARGETS.map((target) => ({
      name: `target: ${target}`,
      enters: [`target: ${target}`],
      build: () => ({ target, text: `1\n` }),
    })),
  },
  model: wholeModel,
  driver: (plan, observe) => {
    const dir = scratch(`whole`)
    const twin = scratch(`twin`)
    try {
      const at = plan.target === `a missing directory` ? join(dir, `gone`) : dir
      writeFileSync(join(dir, `other`), `kept`)
      if (
        [`a file`, `a failure while writing over a file`].includes(plan.target)
      )
        writeFileSync(join(at, `target`), `old`)
      for (const name of [
        ...(plan.target === `a directory in its place` ? [`target`] : []),
        ...(plan.target === `a directory in the temporary file's place`
          ? [`target.${process.pid}.tmp`]
          : []),
      ]) {
        mkdirSync(join(dir, name))
        writeFileSync(join(dir, name, `inside`), ``)
      }
      if (plan.target === `a read-only file in the temporary file's place`) {
        writeFileSync(join(dir, TEMPORARY), `stale`)
        chmodSync(join(dir, TEMPORARY), 0o444)
      }
      // A path a template spells but no file call takes, as a mutated
      // `undefined` path is.
      const target =
        plan.target === `a path only a template accepts`
          ? { toString: () => join(at, `target`) }
          : join(at, `target`)
      // A write that fails after the temporary file has part of the text,
      // as a full disk makes it: the error is the write's own.
      const failing = Object.assign(new Error(`no space left on device`), {
        code: `ENOSPC`,
        syscall: `write`,
      })
      const write =
        plan.target === `a failure while writing over a file`
          ? (/** @type {string} */ path, /** @type {string} */ text) => {
              writeFileSync(path, text.slice(0, 1))
              throw failing
            }
          : undefined
      let thrown
      try {
        writeWhole(/** @type {any} */ (target), plan.text, { write })
      } catch (error) {
        thrown = error
      }
      observe(
        `ownError`,
        thrown === undefined
          ? null
          : write === undefined
            ? sameError(thrown, stepError(plan, twin), [dir, twin])
            : thrown === failing,
      )
      observe(`tree`, treeOf(dir))
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(twin, { recursive: true, force: true })
    }
    observe(`reach`, `target: ${plan.target}`)
  },
  check: (_plan, trace, expected) =>
    threw(WHOLE, trace) ??
    differs(`ownError`, WHOLE, seenOf(trace)(`ownError`), expected.ownError) ??
    differs(`tree`, WHOLE, seenOf(trace)(`tree`), expected.tree) ??
    pass,
  calibrations: [
    {
      // The temporary file left beside a failed write.
      name: `a temporary file left behind`,
      history: { constructed: `target: a directory in its place` },
      law: WHOLE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `tree`
            ? {
                ...row,
                value: {
                  .../** @type {object} */ (row.value),
                  [`target.${process.pid}.tmp`]: `1\n`,
                },
              }
            : row,
        ),
    },
  ],
})
