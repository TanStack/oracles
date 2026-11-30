/**
 * This oracle owns the prefix runner's wiring: `runOracles` building one
 * scratch folder per job, running every job in one in-process vitest run with
 * the runner's reporter, and handing back each job's run record. It owns
 * `src/prefix/run.ts#runOracles` and `#recordOf`.
 *
 * ```ts
 * exploration(records.get(`explore`)) // → the campaign's failure (by seed and path) and the fixed history's (by name)
 * replayResult(records.get(`replay on correct`)) // → 'pass'
 * replayResult(records.get(`replay on buggy`))   // → 'fail'
 * exploration(records.get(`broken oracle`)) // → couldNotRun
 * ```
 *
 * Does a replay on another version really run the same history? Only when
 * each job's scratch folder links that job's version, so the oracle's
 * relative import reaches its code, and when each job's environment and test
 * filter reach its own project: a folder that linked the wrong tree, or a
 * replay selection that never reached vitest, would pass every replay.
 *
 * Laws: the runner laws, end to end. A failure found on the buggy version
 * carries its law, shrunk history and values (failures), and replays as a
 * failure there and as a pass on the correct version, by seed and path for
 * a campaign and by name for a fixed history (replay); an oracle file that
 * does not load makes its job couldn't-run (couldn't run); and running
 * leaves every tree as it was (layout).
 *
 * How the oracle knows. The one scenario builds two small read-only
 * libraries, a buggy `clamp` and a correct one, and an oracle file that
 * imports `../src/clamp.mjs`, with one campaign and one fixed history that
 * fail on the bug. The model knows which library has the bug. This is the one
 * integration run: the decisions themselves are judged in
 * `prefix-run.oracle.property.test.ts`.
 *
 * Limits: one scenario; each vitest start takes seconds, so it is one
 * enumerated history in two batches. It runs from a folder holding a vitest
 * config that throws when read, so it needs a process pool that can change
 * folder (vitest's forks pool; the gap check's `--pool forks`).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  cacheable,
  exploration,
  exploreEnv,
  replayEnv,
  replayResult,
  runOracles,
} from '../../src/prefix/run.ts'
import type { Observation } from '@tanstack/oracles'
import type { OracleJob, RunRecord } from '../../src/prefix/run.ts'

const scenarios = [`a bench run`]

const CORRECT = `export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))\n`
// Wrong only well below the range: a shrunk failure is x = lo - 6.
const BUGGY = `export const clamp = (x, lo, hi) => (x > hi ? hi : x < lo ? lo + (x < lo - 5 ? 1 : 0) : x)\n`
// Wrong well below the range except at lo - 9: the campaign's failure (lo - 6) fails here, the fixed history (lo - 9) passes.
const PARTIAL = `export const clamp = (x, lo, hi) => (x > hi ? hi : x < lo ? lo + (x < lo - 5 && x !== lo - 9 ? 1 : 0) : x)\n`
const ORACLE = [
  `import fc from 'fast-check'`,
  `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
  `import { clamp } from '../src/clamp.mjs'`,
  `oracleProperty({`,
  `  id: 'lib.clamp',`,
  `  law: { statement: 'clamp limits x to [lo, hi]', authority: 'probe', limits: 'integers' },`,
  `  histories: {`,
  `    arbitrary: fc.record({ x: fc.integer({ min: -20, max: 20 }), lo: fc.integer({ min: -10, max: 0 }), hi: fc.integer({ min: 0, max: 10 }) }),`,
  `    runs: 20,`,
  `    fixedSeeds: [7],`,
  `    fixed: [{ name: 'far below', history: { x: -9, lo: 0, hi: 0 } }],`,
  `  },`,
  `  model: ({ x, lo, hi }) => Math.min(hi, Math.max(lo, x)),`,
  `  driver: ({ x, lo, hi }, observe) => { observe('value', clamp(x, lo, hi)) },`,
  `  check: (_h, trace, owed) => differs('value', 'value', trace[0]?.value, owed) ?? pass,`,
  `})`,
  ``,
].join(`\n`)
const ORACLE_PATH = `test/clamp.oracle.property.test.ts`

function library(root: string, name: string, source: string) {
  const dir = join(root, name)
  mkdirSync(join(dir, `src`), { recursive: true })
  mkdirSync(join(dir, `test`), { recursive: true })
  writeFileSync(join(dir, `src`, `clamp.mjs`), source)
  writeFileSync(
    join(dir, `test`, `own.test.mjs`),
    `// the library's own test, untouched\n`,
  )
  writeFileSync(join(dir, `package.json`), `{"type":"module"}`)
  execFileSync(`chmod`, [`-R`, `a-w`, dir])
  return dir
}
function digest(dir: string): string {
  const h = createHash(`sha256`)
  const walk = (d: string) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n)
      h.update(p.slice(dir.length))
      if (statSync(p).isDirectory()) walk(p)
      else h.update(readFileSync(p))
    }
  }
  walk(dir)
  return h.digest(`hex`)
}

async function drive(
  _s: string,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const root = mkdtempSync(join(tmpdir(), `prefix-runner-`))
  try {
    // The driver's own bound: a run that never ends is an error the check sees.
    await Promise.race([
      bench(root, observe),
      new Promise((_, reject) =>
        AbortSignal.timeout(30_000).addEventListener(`abort`, () =>
          reject(new Error(`the bench run passed the driver's 30 s bound`)),
        ),
      ),
    ])
  } catch (e) {
    // A throw from the runner is an observation: the check rejects it.
    observe(`threw`, e instanceof Error ? `${e.name}: ${e.message}` : String(e))
  } finally {
    execFileSync(`chmod`, [`-R`, `u+w`, root])
    rmSync(root, { recursive: true, force: true })
  }
}

async function bench(
  root: string,
  observe: (checkpoint: string, value: unknown) => void,
) {
  // The command may run anywhere, beside any vitest config: run from a folder whose config throws if read.
  const hostile = join(root, `elsewhere`)
  mkdirSync(hostile)
  writeFileSync(
    join(hostile, `vitest.config.mjs`),
    `throw new Error('runOracles read the vitest config of the folder it runs in')\n`,
  )
  const cwd = process.cwd()
  process.chdir(hostile)
  try {
    await benchHere(root, observe)
    // The folder it runs from: nothing written there, not even vitest's results cache.
    observe(`where it ran`, readdirSync(hostile).sort())
  } finally {
    process.chdir(cwd)
  }
}

async function benchHere(
  root: string,
  observe: (checkpoint: string, value: unknown) => void,
) {
  {
    const buggy = library(root, `buggy`, BUGGY)
    const correct = library(root, `correct`, CORRECT)
    const partial = library(root, `partial`, PARTIAL)
    const before = [digest(buggy), digest(correct), digest(partial)]
    const oracle = (name: string, text: string) => {
      mkdirSync(join(root, name, `test`), { recursive: true })
      writeFileSync(join(root, name, ORACLE_PATH), text)
      return join(root, name)
    }
    const good = oracle(`oracle`, ORACLE)
    const broken = oracle(
      `broken`,
      `import { nothing } from './missing.mjs'\nnothing()\n`,
    )
    // An error outside any test, and an oracle that never finishes loading.
    // The stray throw's 0 ms timer always fires before the test's own 20 ms one, so it lands while the test runs.
    const stray = oracle(
      `stray`,
      `import { test } from 'vitest'\ntest('t', async () => { setTimeout(() => { throw new Error('stray') }, 0); await new Promise((resolve) => setTimeout(resolve, 20)) })\n`,
    )
    const hangs = oracle(`hangs`, `await new Promise(() => {})\n`)
    // A test that never ends: its own 0.5 s limit stops it; vitest's default (5 s) would lose to the batch's limit (0.5 s × 8).
    const slow = oracle(
      `slow`,
      `import { test } from 'vitest'\ntest('slow', () => new Promise(() => {}))\n`,
    )
    // A test that kills its own vitest: the batch ends with no report and no time limit.
    const killer = oracle(
      `killer`,
      `import { test } from 'vitest'\ntest('kills', () => { process.kill(process.ppid, 'SIGKILL') })\n`,
    )
    const batch = (
      oracleRoot: string,
      jobs: Array<OracleJob>,
      timeoutSec = 60,
    ) =>
      runOracles({
        jobs,
        oracleRoot,
        oracleFiles: [ORACLE_PATH],
        timeoutSec,
        scratchRoot: join(root, `scratch`, `nested`),
      })
    const [found, failed, strayed, hung, slowed, killed] = await Promise.all([
      batch(good, [{ id: `explore`, tree: buggy, ...exploreEnv(11) }]),
      batch(broken, [{ id: `broken oracle`, tree: buggy, ...exploreEnv(11) }]),
      batch(stray, [{ id: `stray error`, tree: buggy, ...exploreEnv(11) }]),
      batch(hangs, [{ id: `hangs`, tree: buggy, ...exploreEnv(11) }], 0.25),
      // Seven jobs, so the batch's limit (0.5 s × 8) is well past each test's own 0.5 s.
      batch(
        slow,
        [1, 2, 3, 4, 5, 6, 7].map((n) => ({
          id: n === 1 ? `slow` : `slow ${n}`,
          tree: buggy,
          ...exploreEnv(11),
        })),
        0.5,
      ),
      batch(killer, [{ id: `killer`, tree: buggy, ...exploreEnv(11) }]),
    ])
    const why = (r: RunRecord | undefined) => {
      const e = r ? exploration(r) : undefined
      return e && `couldNotRun` in e ? e.couldNotRun : `ran`
    }
    observe(`couldn't run`, {
      // The reason names the load error itself.
      broken:
        why(failed.get(`broken oracle`)).startsWith(`load failed`) &&
        why(failed.get(`broken oracle`)).includes(`missing.mjs`),
      stray: why(strayed.get(`stray error`)).includes(`unhandled: stray`),
      hangs: [
        why(hung.get(`hangs`)),
        hung.get(`hangs`) ? cacheable(hung.get(`hangs`)!) : true,
      ],
      // The test's own limit, not the batch's: the run has a record of the timed-out test.
      slow: [
        why(slowed.get(`slow`)),
        slowed.get(`slow`) ? cacheable(slowed.get(`slow`)!) : true,
        (slowed.get(`slow`)?.tests.length ?? 0) > 0,
      ],
      // vitest stopped by a signal (exit -9) left no record, and the run is not kept.
      killer: [
        why(killed.get(`killer`)).includes(
          `no record: vitest ended without one for this job (exit -9)`,
        ),
        killed.get(`killer`) ? cacheable(killed.get(`killer`)!) : true,
      ],
    })
    const ex = exploration(found.get(`explore`)!)
    // A run that ended with its report is kept.
    observe(`kept`, cacheable(found.get(`explore`)!))
    observe(
      `exploration`,
      `couldNotRun` in ex
        ? { couldNotRun: ex.couldNotRun }
        : {
            failures: ex.failures.map(
              ({ property, history, expected, actual, replay }) => ({
                property,
                history,
                expected,
                actual,
                byPath: replay.seed !== undefined,
              }),
            ),
          },
    )
    // The exploration ran at its seed: a campaign failure's replay carries the seed it was found at (11, or the oracle's fixed 7).
    observe(
      `seeds`,
      `failures` in ex
        ? [
            ...new Set(
              ex.failures.flatMap((f) =>
                f.replay.seed === undefined ? [] : [f.replay.seed],
              ),
            ),
          ].sort()
        : [],
    )
    if (`failures` in ex) {
      const jobs = ex.failures.flatMap((f, i) =>
        (
          [
            [`buggy`, buggy],
            [`correct`, correct],
            [`partial`, partial],
          ] as const
        ).map(([name, tree]) => ({
          id: `${i} on ${name}`,
          tree,
          ...replayEnv(f.replay),
        })),
      )
      const replayed = await batch(good, jobs)
      observe(
        `replay`,
        ex.failures.map((f, i) => ({
          byPath: f.replay.seed !== undefined,
          buggy: replayResult(replayed.get(`${i} on buggy`)!),
          correct: replayResult(replayed.get(`${i} on correct`)!),
          partial: replayResult(replayed.get(`${i} on partial`)!),
        })),
      )
    }
    observe(
      `trees`,
      [digest(buggy), digest(correct), digest(partial)].map(
        (d, i) => d === before[i],
      ),
    )
    // Every batch is over: nothing of them is left, neither a scratch folder nor a vitest worker (a child of this process).
    // vitest's workers are this process's node children; vite's esbuild helper is not node and lives with the process.
    const children = execFileSync(`ps`, [`-A`, `-o`, `ppid=,comm=`], {
      encoding: `utf8`,
    })
      .split(`\n`)
      .map((l) => l.trim().split(/\s+/))
      .filter(
        ([ppid, comm]) =>
          Number(ppid) === process.pid && /(^|\/)node$/.test(comm ?? ``),
      ).length
    observe(`left behind`, {
      scratch: readdirSync(join(root, `scratch`, `nested`)),
      workers: children,
    })
  }
}

const seen = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value
const failuresOwed = [
  {
    property: `lib.clamp`,
    history: `{"x":-6,"lo":0,"hi":0}`,
    expected: `0`,
    actual: `1`,
    byPath: true,
  },
  {
    property: `lib.clamp`,
    history: `{"x":-9,"lo":0,"hi":0}`,
    expected: `0`,
    actual: `1`,
    byPath: false,
  },
]
const sortJson = (xs: ReadonlyArray<unknown>) =>
  xs.map((x) => JSON.stringify(x)).sort()

oracleProperty({
  id: `bug-search.prefix.runner`,
  law: {
    statement: `For every bench run, runOracles runs each job on its own version, and leaves no scratch folder and no vitest worker behind: a failure found on the buggy version carries its law, shrunk history and values, and replays as a failure there and as a pass on the correct version (by seed and path for a campaign, by name for a fixed history); an oracle file that does not load, an error outside any test, a run whose vitest ends without a report, and a run past its time limit make the job couldn't-run with that reason, and neither a timed-out nor a crashed run is cached; and no tree changes, and nothing is written in the folder it runs from.`,
    authority: `The runner laws (bug-search.prefix.layout, .failures, .couldnt-run, .replay), end to end. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23: one scratch folder per version; confirm by exact replay. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: every batch leaves no scratch folder and no vitest worker behind.`,
    limits: `One scenario on one small library.`,
  },
  owns: [`src/prefix/run.ts#runOracles`, `src/prefix/run.ts#recordOf`],
  histories: { enumerated: scenarios },
  label: (s) => s,
  timeout: 120_000,
  model: (s: string) => s,
  driver: drive,
  check: (_s, trace) => {
    const ex = seen(trace, `exploration`) as
      { failures?: Array<unknown> } | undefined
    return (
      differs(`threw`, `failures`, seen(trace, `threw`), undefined) ??
      differs(`trees`, `layout`, seen(trace, `trees`), [true, true, true]) ??
      differs(`left behind`, `cleanup`, seen(trace, `left behind`), {
        scratch: [],
        workers: 0,
      }) ??
      differs(`where it ran`, `cleanup`, seen(trace, `where it ran`), [
        `vitest.config.mjs`,
      ]) ??
      differs(`kept`, `couldn't run`, seen(trace, `kept`), true) ??
      differs(`couldn't run`, `couldn't run`, seen(trace, `couldn't run`), {
        broken: true,
        stray: true,
        hangs: [`time limit`, false],
        slow: [`time limit`, false, true],
        killer: [true, false],
      }) ??
      differs(
        `exploration`,
        `failures`,
        sortJson(ex?.failures ?? []),
        sortJson(failuresOwed),
      ) ??
      differs(
        `seeds`,
        `budget`,
        (seen(trace, `seeds`) as Array<number> | undefined)?.includes(11),
        true,
      ) ??
      differs(
        `replay`,
        `replay`,
        sortJson((seen(trace, `replay`) as Array<unknown> | undefined) ?? []),
        sortJson([
          { byPath: true, buggy: `fail`, correct: `pass`, partial: `fail` },
          { byPath: false, buggy: `fail`, correct: `pass`, partial: `pass` },
        ]),
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a batch leaves its scratch folder`,
      law: `cleanup`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `left behind`
            ? { ...o, value: { scratch: [`batch-x`], workers: 0 } }
            : o,
        ),
    },
    {
      name: `a replay that never reached the correct version`,
      law: `replay`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `replay`
            ? {
                ...o,
                value: [
                  {
                    byPath: true,
                    buggy: `fail`,
                    correct: `fail`,
                    partial: `fail`,
                  },
                  {
                    byPath: false,
                    buggy: `fail`,
                    correct: `pass`,
                    partial: `pass`,
                  },
                ],
              }
            : o,
        ),
    },
  ],
})
