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
 * countReadOf(file).id                              // → the same while raises append, another after a replacement
 * waitForCount(file, 2)                             // → `reached` once two raises land, `replaced` when the file is swapped, else `unreached` after the bound
 * writeWhole(file, text)                            // → file holds text; when it throws, the old file and nothing beside it
 * ```
 *
 * Why does a raise append a byte instead of writing the new number? On win32
 * a rename onto a file another process holds open fails (EPERM), so a raise
 * beside a reader that polls the file would throw; the torn-row hold (#211)
 * and the sampler (#311) did, and CI left `batch-4948-1.polls.4948.tmp`
 * behind. And what does a failed marker write leave? A marker is written to
 * a temporary file and renamed over the target; when the rename fails (a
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
 * raises since the file was made (0 before it exists), the same identity
 * while raises append and another after a replacement, and a handle opened
 * on the file sees every later raise; a read that fails for another reason
 * than a missing file throws. Waiting: for every count file and every
 * sequence of raises, replacements and removals while a hold polls it, the
 * hold returns `replaced` at the first poll that finds another file (also
 * one already past the count, and none), else `reached` at the first poll
 * whose count rose by its number since the first read in one file, else
 * `unreached` once it has waited its bound, on the real clock too. Whole
 * writes: for every write, the target afterwards holds the new text and
 * nothing is left beside it; a write that fails throws its own error, and
 * leaves the directory as it was.
 *
 * How it knows. The counts model counts raises per file and follows which
 * file a held handle opened. The hold's model reads the file's state after
 * each poll and names the first poll that decides. The drivers run the real
 * functions on files in a scratch directory; the hold's sleep seam applies
 * the next change to the file, so no test waits on the clock, except the
 * one history that judges the real sleep, which checks only that the time
 * that passed is at least the bound (load can make it only longer).
 *
 * Limits. Raises from one process: another process's reads are stood for by
 * a handle this process holds open. A file removed and made again may keep
 * its inode, so the counts law does not remove one between reads; the hold
 * sees a removal at the poll after it. A failed write is made by a
 * directory in the target's place, or a missing directory.
 */
import {
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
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
// The model: the file's count, and which file (by generation) each read and
// the held handle see. A replacement is a new file; a held handle keeps the
// file it opened, and sees that file's raises.
function countsModel(plan) {
  let count = 0
  let generation = -1
  let heldAt
  const counts = []
  let last
  const reads = []
  for (const action of plan.actions) {
    if (action.kind === `raise`) {
      if (generation < 0) generation = 0
      count += 1
      counts[generation] = count
    } else if (action.kind === `replace`) {
      generation += 1
      count = action.size
      counts[generation] = count
    } else if (action.kind === `hold`) {
      if (generation >= 0 && heldAt === undefined) heldAt = generation
    } else if (action.kind === `read`) {
      const file = generation < 0 ? undefined : generation
      reads.push({
        count,
        id:
          file === undefined
            ? `none`
            : last === undefined
              ? `first`
              : last === file
                ? `same`
                : `another`,
        held: heldAt === undefined ? null : counts[heldAt],
      })
      if (file !== undefined) last = file
    } else reads.push({ misread: `throws` })
  }
  return { reads }
}
const countsReach = (plan) => {
  const at = (kinds) => {
    const index = plan.actions.findIndex((action) =>
      kinds.includes(action.kind),
    )
    return index < 0 ? Infinity : index
  }
  return [
    ...new Set(plan.actions.map((action) => `action: ${action.kind}`)),
    ...(at([`read`]) < at([`raise`, `replace`])
      ? [`a read before the file exists`]
      : []),
    ...(plan.actions.some(
      (action, i) =>
        action.kind === `replace` &&
        plan.actions.slice(0, i).some((before) => before.kind === `hold`) &&
        plan.actions.slice(i).some((later) => later.kind === `read`),
    )
      ? [`a held handle over a replacement`]
      : []),
  ]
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
    statement: `For every sequence of raises, replacements and reads of a count file, a read gives the number of raises since the file was made (0 before it exists), the same identity while raises append and another after a replacement, and a handle opened on the file sees every later raise of it; a read that fails for another reason than a missing file throws.`,
    authority: `The test hooks' counts (#211, #311): a raise appends one byte and never replaces the file, since win32 refuses a rename onto a file another process holds open; a count misread as 0 would release a hold by raises it never waited for (v21.2 R57).`,
    limits: `Raises from one process; another process's reads are stood for by a handle this process holds open. No removal between reads: a file made again may keep its inode.`,
  },
  histories: {
    arbitrary: countsArbitrary,
    fixedSeeds: [20261223],
    runs: 60,
    states: [
      ...COUNT_ACTIONS.map((kind) => `action: ${kind}`),
      `a read before the file exists`,
      `a held handle over a replacement`,
    ],
    measured: [],
    constructed: [
      {
        name: `raises, a replacement, and a held handle`,
        enters: [
          ...COUNT_ACTIONS.map((kind) => `action: ${kind}`),
          `a read before the file exists`,
          `a held handle over a replacement`,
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
  model: countsModel,
  driver: (plan, observe) => {
    const dir = scratch(`counts`)
    const file = join(dir, `count`)
    let held
    try {
      const reads = []
      let last
      for (const action of plan.actions) {
        if (action.kind === `raise`) raiseCount(file)
        // A replacement as a marker write makes it: a new file renamed over
        // the count.
        else if (action.kind === `replace`)
          writeWhole(file, `.`.repeat(action.size))
        else if (action.kind === `hold`) {
          if (held === undefined && countReadOf(file).id !== undefined)
            held = openSync(file, `r`)
        } else if (action.kind === `read`) {
          const { count, id } = countReadOf(file)
          if (countOf(file) !== count) throw new Error(`countOf disagrees`)
          if (id !== undefined && typeof id !== `bigint`)
            throw new Error(`an identity that is not a bigint`)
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
      if (held !== undefined) closeSync(held)
      rmSync(dir, { recursive: true, force: true })
    }
    for (const state of countsReach(plan)) observe(`reach`, state)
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
// Waiting for a count.

const CHANGES = [`none`, `raise`, `replace`, `remove`]
const waitArbitrary = fc.record({
  // The file before the hold's first read: none yet (-1), or with raises.
  start: fc.integer({ min: -1, max: 2 }),
  more: fc.integer({ min: 1, max: 3 }),
  // The bound, in polls of 10 ms.
  bound: fc.integer({ min: 0, max: 4 }),
  // The change to the file before each poll after the first.
  changes: fc.array(fc.constantFrom(...CHANGES), { maxLength: 6 }),
  clock: fc.constantFrom(`seam`, `real`),
})
const STEP_MS = 10
// On the real clock no change comes: the hold waits out its bound.
const resolveWait = (h) => (h.clock === `real` ? { ...h, changes: [] } : h)
// The model: the file's state after each change, and the first poll that
// decides. A replacement writes a count past any the hold waits for.
function waitModel(plan) {
  let file = plan.start < 0 ? undefined : 0
  let count = Math.max(plan.start, 0)
  const first = count
  let id = file
  for (let polls = 0; ; polls += 1) {
    if (id === undefined) id = file
    else if (file !== id) return { result: `replaced`, slept: polls * STEP_MS }
    if (count >= first + plan.more)
      return { result: `reached`, slept: polls * STEP_MS }
    if (polls >= plan.bound)
      return { result: `unreached`, slept: polls * STEP_MS }
    const change = plan.changes[polls] ?? `none`
    if (change === `raise`) {
      file ??= 0
      count += 1
    } else if (change === `replace`) {
      file = (file ?? 0) + 1
      count = first + plan.more + 2
    } else if (change === `remove`) {
      file = undefined
      count = 0
    }
  }
}
const waitReach = (plan) => {
  const decided = waitModel(plan)
  const last = plan.changes[decided.slept / STEP_MS - 1]
  return [
    `outcome: ${decided.result}`,
    ...(plan.start < 0 ? [`a hold before the file exists`] : []),
    ...(plan.clock === `real` ? [`the real clock`] : []),
    ...(decided.result === `replaced` && last === `replace`
      ? [`a replacement past the count`]
      : []),
    ...(decided.result === `replaced` && last === `remove`
      ? [`a removed file`]
      : []),
  ]
}

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.waiting`,
  owns: [`oracle-gaps/paths.mjs#waitForCount`],
  law: {
    statement: `For every count file and every sequence of raises, replacements and removals while a hold polls it, the hold returns \`replaced\` at the first poll that finds another file than its first (also one already past the count, and none), else \`reached\` at the first poll whose count rose by its number since its first read, else \`unreached\` once it has waited its bound, on the real clock too; a hold that starts before the file exists takes the first file it finds.`,
    authority: `A hold released by a count (v21.2 R57): the hold waits by its reads alone, the identity is read before the count, and the bound only keeps a broken raiser from holding the reader forever.`,
    limits: `The file changes between polls, through the hold's sleep seam; the real sleep is judged once, by the time that passed. Polls of 10 ms, a bound of up to four.`,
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
      `a replacement past the count`,
      `a removed file`,
      `the real clock`,
    ],
    measured: [],
    constructed: [
      {
        name: `a hold before the file exists`,
        enters: [`outcome: reached`, `a hold before the file exists`],
        build: () => ({
          start: -1,
          more: 1,
          bound: 3,
          changes: [`raise`],
          clock: `seam`,
        }),
      },
      {
        name: `a replacement past the count`,
        enters: [`outcome: replaced`, `a replacement past the count`],
        build: () => ({
          start: 1,
          more: 2,
          bound: 4,
          changes: [`raise`, `replace`],
          clock: `seam`,
        }),
      },
      {
        name: `a removed file`,
        enters: [`outcome: replaced`, `a removed file`],
        build: () => ({
          start: 1,
          more: 2,
          bound: 4,
          changes: [`remove`, `raise`, `raise`],
          clock: `seam`,
        }),
      },
      {
        name: `the real clock`,
        enters: [`outcome: unreached`, `the real clock`],
        build: () => ({
          start: 1,
          more: 1,
          bound: 3,
          changes: [],
          clock: `real`,
        }),
      },
    ],
  },
  resolve: resolveWait,
  model: waitModel,
  driver: (plan, observe) => {
    const dir = scratch(`wait`)
    const file = join(dir, `count`)
    try {
      for (let i = 0; i < plan.start; i += 1) raiseCount(file)
      if (plan.start === 0) writeFileSync(file, ``)
      const first = Math.max(plan.start, 0)
      let polls = 0
      let slept = 0
      const sleep = (ms) => {
        slept += ms
        const change = plan.changes[polls] ?? `none`
        polls += 1
        if (change === `raise`) raiseCount(file)
        else if (change === `replace`)
          writeWhole(file, `.`.repeat(first + plan.more + 2))
        else if (change === `remove`) rmSync(file, { force: true })
      }
      const started = performance.now()
      const result = waitForCount(file, plan.more, {
        boundMs: plan.bound * STEP_MS,
        stepMs: STEP_MS,
        ...(plan.clock === `seam` ? { sleep } : {}),
      })
      const waited = performance.now() - started
      observe(`result`, result)
      // On the real clock, the time the hold waited is at least its bound.
      observe(
        `slept`,
        plan.clock === `seam`
          ? slept
          : waited >= plan.bound * STEP_MS
            ? plan.bound * STEP_MS
            : Math.floor(waited),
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
    pass,
  calibrations: [
    {
      // The count read before the identity: a replacement past the count
      // reads as reached.
      name: `a replacement past the count reached`,
      history: { constructed: `a replacement past the count` },
      law: WAITING,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result` ? { ...row, value: `reached` } : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Whole writes.

const TARGETS = [
  `a file`,
  `a new file`,
  `a directory in its place`,
  `a missing directory`,
]
const wholeArbitrary = fc.record({
  target: fc.constantFrom(...TARGETS),
  text: fc.constantFrom(``, `1\n`, `a longer marker\n`),
})
// The model: a write to a file or a new file leaves the target with the
// text and nothing beside it; a write that cannot land throws its own error
// (where it failed) and leaves the directory as it was.
const wholeModel = (plan) =>
  plan.target === `a file` || plan.target === `a new file`
    ? { threw: false, names: [`other`, `target`], text: plan.text }
    : {
        // The write's own error: the temporary file's, or the rename's.
        threw: plan.target === `a missing directory` ? `open` : `rename`,
        names:
          plan.target === `a missing directory`
            ? [`other`]
            : [`other`, `target`],
        text: null,
      }

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.count-file.whole-writes`,
  owns: [`oracle-gaps/paths.mjs#writeWhole`],
  law: {
    statement: `For every write of a marker, the target afterwards holds the new text whole and nothing is left beside it; a write that cannot land (a directory in the target's place, a missing directory) throws the write's own error and leaves the directory as it was.`,
    authority: `The marker writes of paths.mjs (\`writeWhole\`): a temporary file, then a rename, so a reader sees the old text or the new, never a part. A failed write left its temporary file, so gap runs left \`undefined.<pid>.tmp\` files in the package they checked; Kyle Mathews (GitHub KyleAMathews), 2026-12-23, on that leftover: "Sounds like we're just fixing a bug".`,
    limits: `Failures by a directory in the target's place and a missing directory; one process writes.`,
  },
  histories: {
    arbitrary: wholeArbitrary,
    fixedSeeds: [20261223],
    runs: 20,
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
    try {
      const at = plan.target === `a missing directory` ? join(dir, `gone`) : dir
      writeFileSync(join(dir, `other`), `kept`)
      if (plan.target === `a file`) writeFileSync(join(at, `target`), `old`)
      if (plan.target === `a directory in its place`) {
        mkdirSync(join(at, `target`))
        writeFileSync(join(at, `target`, `inside`), ``)
      }
      let failed = false
      try {
        writeWhole(join(at, `target`), plan.text)
      } catch (error) {
        failed = /** @type {any} */ (error).syscall ?? `no call`
      }
      observe(`threw`, failed)
      observe(`names`, readdirSync(dir).sort())
      observe(`text`, failed ? null : readFileSync(join(at, `target`), `utf8`))
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    observe(`reach`, `target: ${plan.target}`)
  },
  check: (_plan, trace, expected) =>
    threw(WHOLE, trace) ??
    differs(`threw`, WHOLE, seenOf(trace)(`threw`), expected.threw) ??
    differs(`names`, WHOLE, seenOf(trace)(`names`), expected.names) ??
    differs(`text`, WHOLE, seenOf(trace)(`text`), expected.text) ??
    pass,
  calibrations: [
    {
      // The temporary file left beside a failed write.
      name: `a temporary file left behind`,
      history: { constructed: `target: a directory in its place` },
      law: WHOLE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `names`
            ? {
                ...row,
                value: [`other`, `target`, `target.${process.pid}.tmp`],
              }
            : row,
        ),
    },
  ],
})
