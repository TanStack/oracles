import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  fixtureFiles,
  histories,
  resolveHistory,
} from '../oracle-gaps/gap-report-model-oracle.mjs'

// The spin's position law (the B3 check of #99's merge gate). A verdict test of
// file b with `spinData` spins on the function it tests where its output differs
// and the data is open. The model judges that spin's cut as clocked or not from
// the test as a whole (`readsClock`, `waited`, `waitsIn`, the position-blind
// terms of gap-report-model-oracle.mjs), not from what ran before the cut. That
// is the same judgment as the position-aware one (C 2026-11-29) only if no
// clock read, timer, or I/O event of the test runs after the spin in a copy that
// reaches it with a kind the test had not already shown before the spin. The
// loop has no exit, so a copy that spins never runs the events textually after
// it. The verdict's own re-read of the data (after the spin's `if`) is the one
// that does come later, and the spin's condition already read the same data
// before it, so its kind is already present. The check asserts that for every
// spin in an emitted test file, each event after the spin has a kind that came
// before it in the same test.

// The event kinds the model's clock, timer and I/O terms read.
const KINDS: Record<string, Array<RegExp>> = {
  clock: [
    /Date\.now\(\)/,
    /performance\.now\(\)/,
    /process\.uptime\(\)/,
    /osUptime\(\)/,
  ],
  timer: [
    /setTimeout/,
    /setImmediate/,
    /setInterval/,
    /promisify\(/,
    /\bsleep\(/,
    /AbortSignal\.timeout/,
    /Atomics\.wait/,
    /monitorEventLoopDelay/,
  ],
  io: [/spawn\(/, /readFileAsync\(/, /readData\(\)/, /import\('\.\/lazy'\)/],
}
const SPIN = /^\s*for \(;;\) /

const kindsOf = (line: string): Array<string> =>
  Object.keys(KINDS).filter((kind) => KINDS[kind]!.some((re) => re.test(line)))

// The lines of each test the emitter writes: a `describe('t<index>'` block closes
// with a `})` at column 0, and no line of a test body does.
function testBlocks(source: string): Array<Array<string>> {
  const blocks: Array<Array<string>> = []
  let block: Array<string> | undefined
  for (const line of source.split(`\n`)) {
    if (/^describe\('t\d+'/.test(line)) block = []
    if (block === undefined) continue
    if (line === `})`) {
      blocks.push(block)
      block = undefined
    } else block.push(line)
  }
  return blocks
}

// The reusable check: the event lines that come after a spin loop with a kind
// the test had not shown before that spin. It also counts the spins it saw.
export function spinOrderViolations(source: string): {
  spins: number
  violations: Array<string>
} {
  let spins = 0
  const violations: Array<string> = []
  for (const block of testBlocks(source)) {
    block.forEach((line, at) => {
      if (!SPIN.test(line)) return
      spins += 1
      const before = new Set(block.slice(0, at).flatMap(kindsOf))
      for (const after of block.slice(at + 1))
        if (kindsOf(after).some((kind) => !before.has(kind)))
          violations.push(after.trim())
    })
  }
  return { spins, violations }
}

// The emitted test files of one generated history, as the oracle writes them.
const testFilesOf = (history: unknown): Array<string> => {
  const plan = resolveHistory(history)
  const files = fixtureFiles(plan) as Record<string, string>
  return Object.entries(files)
    .filter(([path]) => /^tests\/[a-z]\.test\.ts$/.test(path))
    .map(([, text]) => text)
}

describe(`gap oracle spin order`, () => {
  test(`no event after a spin has a kind its test had not shown before the spin`, () => {
    let spins = 0
    fc.assert(
      fc.property(histories, (history) => {
        for (const text of testFilesOf(history)) {
          const found = spinOrderViolations(text)
          spins += found.spins
          expect(found.violations).toEqual([])
        }
        return true
      }),
      { seed: 20261201, numRuns: 300 },
    )
    // The law is only checked where a spin is emitted: 300 histories with none
    // would prove nothing.
    expect(spins).toBeGreaterThan(0)
  })

  test(`flags a clock read planted after a spin whose test read no clock before it`, () => {
    // The calibration: the same check, on each real emitted spin that has no clock
    // read before it, with one clock read planted right after the spin. The check
    // must name the planted line.
    const planted = `    if (Date.now() < 0) throw new Error('planted after the spin')`
    let flagged = 0
    fc.assert(
      fc.property(histories, (history) => {
        for (const text of testFilesOf(history))
          for (const block of testBlocks(text))
            block.forEach((line, at) => {
              if (!SPIN.test(line)) return
              if (block.slice(0, at).some((l) => kindsOf(l).includes(`clock`)))
                return
              const edited = [
                ...block.slice(0, at + 1),
                planted,
                ...block.slice(at + 1),
              ]
              const found = spinOrderViolations(
                [`describe('t0', () => {`, ...edited, `})`].join(`\n`),
              )
              expect(found.violations).toContain(planted.trim())
              flagged += 1
            })
        return true
      }),
      { seed: 20261201, numRuns: 300 },
    )
    expect(flagged).toBeGreaterThan(0)
  })
})
