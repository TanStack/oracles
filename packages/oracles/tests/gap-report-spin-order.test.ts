import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  fixtureFiles,
  histories,
  readsClock,
  resolveHistory,
  waitsIn,
} from '../oracle-gaps/gap-report-model-oracle.mjs'

// The spin's position law (C 2026-11-29, "A cut is clocked only by what
// happened before it"). A verdict test of file b with `spinData` spins on the
// function it tests where its output differs and the data is open. The model
// judges that spin's cut as clocked from the whole test (`readsClock`,
// `waitsIn`), not from what ran before the cut. The two judgments agree only if
// every clock read, timer and own I/O event of the test comes before the spin.
// The loop has no exit, so a spinning copy never runs the lines after it. The
// verdict's re-read of the data after the spin is allowed: the spin's own
// condition reads the same data before it. The check asserts two things for
// every spinData spin of every emitted test file: each event after the spin has
// a kind its test showed before the spin, and its test shows an event before
// the spin exactly when the model's terms call it clocked.

// The event kinds of the model's clock, timer and I/O terms, as the emitter
// writes them. A file's `readData` is I/O only when it reads asynchronously
// (`fsRead` promise or callback); a sync read is no event (`waitsIn`). A
// `timed: 'turn'` test's `setImmediate` is no event either (`readsClock`).
// `performance.now()` is written only for flaky tests, which never spin.
const kindsFor = (source: string): Record<string, Array<RegExp>> => ({
  clock: [/Date\.now\(\)/, /process\.uptime\(\)/, /osUptime\(\)/],
  timer: [
    /setTimeout/,
    /promisify\(/,
    /\bsleep\(/,
    /\bbeatHeld\(\)/,
    /AbortSignal\.timeout/,
    /Atomics\.wait/,
    /monitorEventLoopDelay/,
  ],
  io: [
    /spawn\(/,
    /readFileAsync\(/,
    ...(/const readData = .*readData(?:File|Callback)\(/.test(source)
      ? [/readData\(\)/]
      : []),
  ],
})
// A spinData spin: the loop calls the tested function. A `stops` test's
// `for (;;) {}` is a driver stop, not a count cut, and is not checked.
const SPIN = /^\s*for \(;;\) (?!\{\})/
// The `stops` block's child process, started only in a run the driver stops:
// it is no event of the model's terms.
const STOPS_LINE = /stdio: 'ignore'/

// A string literal on a line: a child process's code (`spawn(..., ['-e',
// '...'])`) or an error message, none of it an event of the test itself.
const STRING = /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g
// A hang: the test waits on a promise that never settles, or on a timer due
// past every horizon (`pendingIo` `runner` and `runnerTimer`, PAST_HORIZON_MS),
// which the model cuts as no progress there. No line after it runs.
const HANG = /await new Promise\(\(\) => \{\}\)|setTimeout\(r, 600000\)/

const kindsOf = (
  kinds: Record<string, Array<RegExp>>,
  line: string,
): Array<string> => {
  if (STOPS_LINE.test(line)) return []
  const code = line.replace(STRING, `''`)
  return Object.keys(kinds).filter((kind) =>
    kinds[kind]!.some((re) => re.test(code)),
  )
}

// The lines of each test the emitter writes, by the test's index in the plan:
// a `describe('t<index>'` block closes with a `})` at column 0, and no line of
// a test body does.
function testBlocks(
  source: string,
): Array<{ index: number; lines: Array<string> }> {
  const blocks: Array<{ index: number; lines: Array<string> }> = []
  let block: { index: number; lines: Array<string> } | undefined
  for (const line of source.split(`\n`)) {
    const start = /^describe\('t(\d+)'/.exec(line)
    if (start) block = { index: Number(start[1]), lines: [] }
    if (block === undefined) continue
    if (line === `})`) {
      blocks.push(block)
      block = undefined
    } else block.lines.push(line)
  }
  return blocks
}

// Each spinData spin of a source that a copy can reach: its test's index,
// lines, and the spin's line. A spin after a hang is never reached: the hang
// and the spin share their condition, so a copy that would spin hangs first.
function* spinsOf(
  source: string,
): Generator<{ index: number; lines: Array<string>; at: number }> {
  for (const { index, lines } of testBlocks(source))
    for (const [at, line] of lines.entries())
      if (SPIN.test(line) && !lines.slice(0, at).some((l) => HANG.test(l)))
        yield { index, lines, at }
}

// The reusable check: the event lines after a spinData spin with a kind its
// test had not shown before that spin, and the spins it saw.
export function spinOrderViolations(source: string): {
  spins: number
  violations: Array<string>
} {
  const kinds = kindsFor(source)
  let spins = 0
  const violations: Array<string> = []
  for (const { lines, at } of spinsOf(source)) {
    spins += 1
    const before = new Set(lines.slice(0, at).flatMap((l) => kindsOf(kinds, l)))
    for (const after of lines.slice(at + 1))
      if (kindsOf(kinds, after).some((kind) => !before.has(kind)))
        violations.push(after.trim())
  }
  return { spins, violations }
}

// The plan and emitted test files of one generated history, as the oracle
// writes them (under either test root).
const emittedOf = (history: unknown) => {
  const plan = resolveHistory(history)
  const files = fixtureFiles(plan) as Record<string, string>
  return {
    plan,
    texts: Object.entries(files)
      .filter(([path]) => path.endsWith(`.test.ts`))
      .map(([, text]) => text),
  }
}

const RUNS = { seed: 20261201, numRuns: 300 }

// The event kinds a spinData test's fields emit, sorted: each field the
// model's `readsClock`, `waitsIn` or `spinThrows` counts, by the kind of the
// line it writes (a spinData test always reads the data, `fsGated`).
const CLOCK_TIMED = [`clock`, `spiedclock`, `uptime`, `osuptime`, `after`]
const TIMER_TIMED = [
  `timer`,
  `nodetimer`,
  `sleep`,
  `abort`,
  `waitasync`,
  `wait`,
  `loopdelay`,
]
const expectedKindsOf = (plan: any, t: any): Array<string> =>
  [
    CLOCK_TIMED.includes(t.timed) && `clock`,
    (TIMER_TIMED.includes(t.timed) ||
      Boolean(t.timerWait) ||
      Boolean(t.slow) ||
      Boolean(plan.spinThrows)) &&
      `timer`,
    (t.timed === `read` ||
      Boolean(t.pendingIo) ||
      Boolean(t.ioWait) ||
      plan.fsRead === `promise` ||
      plan.fsRead === `callback`) &&
      `io`,
  ]
    .filter((kind): kind is string => typeof kind === `string`)
    .sort()

// One planted line of each kind, written right after a spin.
const PLANTED: Record<string, string> = {
  clock: `    if (Date.now() < 0) throw new Error('planted after the spin')`,
  timer: `    await new Promise((r) => setTimeout(r, 1))`,
  io: `    await readFileAsync(new URL('./data.json', import.meta.url), 'utf8')`,
}

// The spin tests of the generated histories: each one's plan and index.
const spinTestsOf = (): Array<{ plan: any; index: number }> =>
  fc
    .sample(histories, RUNS)
    .map((history) => emittedOf(history))
    .flatMap(({ plan, texts }) =>
      texts.flatMap((text) =>
        [...spinsOf(text)].map((spin) => ({ plan, index: spin.index })),
      ),
    )

// A plan whose test at the index carries the given fields, and its emitted
// test files.
const variedOf = (plan: any, index: number, fields: object) => {
  const varied = {
    ...plan,
    tests: plan.tests.map((t: object, i: number) =>
      i === index ? { ...t, ...fields } : t,
    ),
  }
  const files = fixtureFiles(varied) as Record<string, string>
  return {
    varied,
    texts: Object.entries(files)
      .filter(([path]) => path.endsWith(`.test.ts`))
      .map(([, text]) => text),
  }
}

// Each test reads the e2e oracle's source, which this check scans line by
// line: on a loaded win32 runner one took past Vitest's 5 s default.
describe(`gap oracle spin order`, { timeout: 60_000 }, () => {
  test(`no event after a spin has a kind its test had not shown before the spin`, () => {
    let spins = 0
    fc.assert(
      fc.property(histories, (history) => {
        for (const text of emittedOf(history).texts) {
          const found = spinOrderViolations(text)
          spins += found.spins
          expect(found.violations).toEqual([])
        }
        return true
      }),
      RUNS,
    )
    // The law is only checked where a spinData spin is emitted: 300 histories
    // with none would prove nothing.
    expect(spins).toBeGreaterThan(0)
  })

  test(`a spin's test shows before the spin exactly the event kinds its fields give`, () => {
    // The detector against the emitter's fields, kind by kind. An event that
    // no pattern matches fails it, and so does a pattern that matches a line
    // that is no event: such a match adds a kind before the spin and hides a
    // later event of that kind from the order law. The model's terms agree:
    // a test with no expected kind is one they call unclocked.
    const seen: Record<string, number> = { none: 0, clock: 0, timer: 0, io: 0 }
    fc.assert(
      fc.property(histories, (history) => {
        const { plan, texts } = emittedOf(history)
        for (const text of texts) {
          const kinds = kindsFor(text)
          for (const { index, lines, at } of spinsOf(text)) {
            const t = plan.tests[index]
            const expected = expectedKindsOf(plan, t)
            for (const kind of expected.length ? expected : [`none`])
              seen[kind]! += 1
            const before = [
              ...new Set(lines.slice(0, at).flatMap((l) => kindsOf(kinds, l))),
            ].sort()
            expect({ index, before }).toEqual({ index, before: expected })
            expect(expected.length > 0).toBe(
              Boolean(readsClock(t) || waitsIn(plan, t) || plan.spinThrows),
            )
          }
        }
        return true
      }),
      RUNS,
    )
    // Generated spin tests never read the clock (`timed` is drawn false):
    // the next test puts each clock, timer and I/O form on them.
    expect(seen.none).toBeGreaterThan(0)
    expect(seen.timer).toBeGreaterThan(0)
    expect(seen.io).toBeGreaterThan(0)
  })

  test(`each field form on a real spin test shows exactly its kinds before the spin`, () => {
    // Generated spin tests carry no `timed`, `pendingIo`, `slow` or `ioWait`
    // (those are witness fields), so each form is put on the spin test of a
    // few generated histories, and its emitted block is checked as above.
    const variants: Array<Record<string, unknown>> = [
      ...[...CLOCK_TIMED, ...TIMER_TIMED, `read`, `turn`].map((timed) => ({
        timed,
      })),
      { pendingIo: `test` },
      { pendingIo: `short` },
      { slow: true, slowMs: 10 },
      { slow: true, slowMs: undefined },
      { ioWait: true },
      // A `stops` test's child process (`STOPS_LINE`) is no event.
      { stops: true },
      { timerWait: { waitMs: 600, unref: false } },
      { timerWait: { waitMs: 600, unref: true } },
    ]
    // One spin test of each data-read form (`fsRead`).
    const spun = spinTestsOf().filter(
      ({ plan }, i, all) =>
        all.findIndex((s) => s.plan.fsRead === plan.fsRead) === i,
    )
    expect(spun.length).toBeGreaterThan(1)
    for (const variant of variants)
      for (const { plan, index } of spun) {
        const { varied, texts } = variedOf(plan, index, variant)
        const t = varied.tests[index]
        const text = texts.find((source) =>
          source.includes(`describe('t${index}'`),
        )!
        const spin = [...spinsOf(text)].find((s) => s.index === index)!
        const kinds = kindsFor(text)
        const before = [
          ...new Set(
            spin.lines.slice(0, spin.at).flatMap((l) => kindsOf(kinds, l)),
          ),
        ].sort()
        const expected = expectedKindsOf(varied, t)
        expect({ variant, before }).toEqual({ variant, before: expected })
        expect({ variant, clocked: expected.length > 0 }).toEqual({
          variant,
          clocked: Boolean(
            readsClock(t) || waitsIn(varied, t) || varied.spinThrows,
          ),
        })
        expect(spinOrderViolations(text).violations).toEqual([])
      }
  })

  test(`a spin behind a runner's wait past every horizon is never reached`, () => {
    // `pendingIo` `runner` and `runnerTimer` wait on a timer due past the
    // copy's horizon, which the model cuts as no progress before the spin.
    const { plan, index } = spinTestsOf()[0]!
    for (const pendingIo of [`runner`, `runnerTimer`]) {
      const { texts } = variedOf(plan, index, { pendingIo })
      expect(
        texts.flatMap((source) => [...spinsOf(source)]).map((s) => s.index),
      ).not.toContain(index)
    }
  })

  test(`a spin behind a hang is never reached, so it is not checked`, () => {
    // A `pulse` hang shares the spin's condition, so a copy that would spin
    // hangs first. Its repeating
    // timer is then no event before a spin.
    const source = [
      `describe('t0', () => {`,
      `    if (changed) { setInterval(() => {}, 100); await new Promise(() => {}) }`,
      `    if (changed && (await readData()).open) {`,
      `      for (;;) f0(1, [])`,
      `    }`,
      `    if (Date.now() < 0) throw new Error('after')`,
      `})`,
    ].join(`\n`)
    expect(spinOrderViolations(source)).toEqual({ spins: 0, violations: [] })
    expect(
      spinOrderViolations(source.replace(/^.*setInterval.*$/m, ``)),
    ).toEqual({
      spins: 1,
      violations: [`if (Date.now() < 0) throw new Error('after')`],
    })
  })

  test(`flags an event of each kind planted after a spin whose test had not shown that kind`, () => {
    // The calibration: on each real emitted spin, for each kind its test has
    // not shown before the spin, one line of that kind planted right after the
    // spin. The check must name the planted line, for every kind.
    const flagged: Record<string, number> = { clock: 0, timer: 0, io: 0 }
    fc.assert(
      fc.property(histories, (history) => {
        for (const text of emittedOf(history).texts) {
          const kinds = kindsFor(text)
          for (const { index, lines, at } of spinsOf(text)) {
            const before = lines.slice(0, at).flatMap((l) => kindsOf(kinds, l))
            for (const [kind, planted] of Object.entries(PLANTED)) {
              if (before.includes(kind)) continue
              const edited = [
                ...text
                  .split(`\n`)
                  .filter((l) => l.startsWith(`const readData`)),
                `describe('t${index}', () => {`,
                ...lines.slice(1, at + 1),
                planted,
                ...lines.slice(at + 1),
                `})`,
              ].join(`\n`)
              expect(spinOrderViolations(edited).violations).toContain(
                planted.trim(),
              )
              flagged[kind]! += 1
            }
          }
        }
        return true
      }),
      RUNS,
    )
    expect(flagged.clock).toBeGreaterThan(0)
    expect(flagged.timer).toBeGreaterThan(0)
    expect(flagged.io).toBeGreaterThan(0)
  })
})
