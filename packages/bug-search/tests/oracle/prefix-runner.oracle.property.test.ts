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
 * The scenario also runs the oracle inside a suite with names a shell must
 * quote, a batch that runs past every old total limit with each test inside
 * its own, and a batch stopped at its stall limit with one job finished, all
 * with ORACLE_ variables set in the runner's own environment.
 *
 * Limits: one scenario; each vitest start takes seconds, so it is one
 * enumerated history in a few batches. It runs from a folder holding a vitest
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
// The bench's own oracle takes its model from a helper module beside it, as an oracle with a companion model does:
// each job loads it from its scratch folder, so the runner stages every file of the oracle folder.
const HELPER_PATH = `test/clamp-model.mjs`
const HELPER = `export const owed = ({ x, lo, hi }) => Math.min(hi, Math.max(lo, x))\n`
const WITH_HELPER = ORACLE.replace(
  `import { clamp } from '../src/clamp.mjs'`,
  `import { clamp } from '../src/clamp.mjs'\nimport { owed } from './clamp-model.mjs'`,
).replace(
  `  model: ({ x, lo, hi }) => Math.min(hi, Math.max(lo, x)),`,
  `  model: owed,`,
)
// The same oracle inside a suite, with names a shell must quote and a pattern must escape: a replay must select its
// test through the suite (vitest names it 'the lib (v2) > lib's clamp > ...').
const NESTED = ORACLE.replace(
  `import { clamp } from '../src/clamp.mjs'`,
  `import { describe } from 'vitest'\nimport { clamp } from '../src/clamp.mjs'\ndescribe("the lib (v2)", () => {`,
)
  .replace(`id: 'lib.clamp'`, `id: "lib's clamp"`)
  .replace(`name: 'far below'`, `name: "far below's"`)
  .replace(/\}\)\n$/, `})\n})\n`)
// Twenty-five tests of 0.2 s each: past the old total limit (2 s × (1 + 1)), each test far inside its own 2 s.
const LONG = [
  `import { test } from 'vitest'`,
  `for (let i = 0; i < 25; i++) test('step ' + i, () => new Promise((resolve) => setTimeout(resolve, 200)))`,
  ``,
].join(`\n`)
// Variables the framework reads, set in the runner's own environment: a job runs with its own selection only.
// An oracle file whose path holds glob characters: the runner names it to vitest as that file, not as a pattern.
const GLOB_PATH = `test/{old,new}/clamp.oracle.property.test.ts`
const GLOBBED = ORACLE.replace(`'../src/clamp.mjs'`, `'../../src/clamp.mjs'`)
// A mark every process of this bench inherits, so a worker left behind is found even after vitest exits.
const MARK = `BUG_SEARCH_RUNNER_ORACLE_MARK`
const INHERITED = {
  ORACLE_PATH: `0:0`,
  ORACLE_PROPERTY: `another.law`,
  ORACLE_UNIT: `random seed: generated`,
  ORACLE_RUNS_MULTIPLIER: `1`,
}

/** Every file under a folder, by path relative to it. */
function filesUnder(root: string, dir = ``): Array<string> {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name
    return e.isDirectory() ? filesUnder(root, rel) : [rel]
  })
}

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
  // The inherited variables and the working folder are set for the bench and restored when the driver ends, even when
  // its bound passes while the bench still runs: the next test in this process must not inherit them.
  const cwd = process.cwd()
  const saved = Object.fromEntries(
    Object.keys(INHERITED).map((k) => [k, process.env[k]]),
  )
  Object.assign(process.env, INHERITED, { [MARK]: root })
  // The bench is awaited before its folder goes, up to 30 s past the driver's bound: a batch still running must not
  // find its fixture deleted under it.
  const run = bench(root, observe)
  try {
    // The driver's own bound: a run that never ends is an error the check sees.
    await Promise.race([
      run,
      new Promise((_, reject) =>
        AbortSignal.timeout(90_000).addEventListener(`abort`, () =>
          reject(new Error(`the bench run passed the driver's 90 s bound`)),
        ),
      ),
    ])
  } catch (e) {
    // A throw from the runner is an observation: the check rejects it.
    observe(`threw`, e instanceof Error ? `${e.name}: ${e.message}` : String(e))
  } finally {
    // A bench still running 30 s past the bound keeps its fixture (deleting it under a live batch would corrupt that
    // run); the history has already failed with its `threw` observation.
    const ended = await Promise.race([
      run.then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((done) =>
        AbortSignal.timeout(30_000).addEventListener(`abort`, () =>
          done(false),
        ),
      ),
    ])
    delete process.env[MARK]
    process.chdir(cwd)
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    if (ended) {
      execFileSync(`chmod`, [`-R`, `u+w`, root])
      rmSync(root, { recursive: true, force: true })
    }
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
  // The driver changes back to its own folder when it ends (see drive).
  process.chdir(hostile)
  await benchHere(root, observe)
  // The folder it runs from: nothing written there, not even vitest's results cache.
  observe(`where it ran`, readdirSync(hostile).sort())
}

async function benchHere(
  root: string,
  observe: (checkpoint: string, value: unknown) => void,
) {
  {
    const buggy = library(root, `buggy`, BUGGY)
    const correct = library(root, `correct`, CORRECT)
    const partial = library(root, `partial`, PARTIAL)
    // A library whose module never finishes loading.
    const hanging = library(
      root,
      `hanging`,
      `await new Promise(() => {})\n${CORRECT}`,
    )
    // A library that never finishes loading but writes to its stdout all along: output is no progress.
    const chatty = library(
      root,
      `chatty`,
      `setInterval(() => process.stdout.write('still loading\\n'), 50)\nawait new Promise(() => {})\n${CORRECT}`,
    )
    const before = [digest(buggy), digest(correct), digest(partial)]
    const oracle = (name: string, text: string) => {
      mkdirSync(join(root, name, `test`), { recursive: true })
      writeFileSync(join(root, name, ORACLE_PATH), text)
      return join(root, name)
    }
    const good = oracle(`oracle`, WITH_HELPER)
    writeFileSync(join(good, HELPER_PATH), HELPER)
    const nested = oracle(`nested`, NESTED)
    const long = oracle(`long`, LONG)
    const globbed = join(root, `globbed`)
    mkdirSync(join(globbed, `test`, `{old,new}`), { recursive: true })
    writeFileSync(join(globbed, GLOB_PATH), GLOBBED)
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
    // A test of 2 s: its own 0.5 s limit (--timeout-s) stops it; under vitest's default limit (5 s) it would pass.
    const slow = oracle(
      `slow`,
      `import { test } from 'vitest'\ntest('slow', () => new Promise((resolve) => setTimeout(resolve, 2000)))\n`,
    )
    // A test that kills its own vitest: the batch ends with no report and no time limit.
    const killer = oracle(
      `killer`,
      `import { test } from 'vitest'\ntest('kills', () => { process.kill(process.ppid, 'SIGKILL') })\n`,
    )
    // A batch stops once no test has ended for its stall limit: --timeout-s plus a margin (60 s unless given).
    const batch = (
      oracleRoot: string,
      jobs: Array<OracleJob>,
      timeoutSec = 60,
      stallMarginSec?: number,
      oracleFiles = [ORACLE_PATH],
    ) =>
      runOracles({
        jobs,
        oracleRoot,
        oracleFiles,
        // Every file of the oracle folder, as the CLI lists them.
        stagedFiles: filesUnder(oracleRoot),
        timeoutSec,
        scratchRoot: join(root, `scratch`, `nested`),
        ...(stallMarginSec === undefined ? {} : { stallMarginSec }),
      })
    const [
      found,
      failed,
      strayed,
      hung,
      slowed,
      killed,
      foundNested,
      longRan,
      stalled,
      noisy,
      foundGlobbed,
    ] = await Promise.all([
      batch(good, [{ id: `explore`, tree: buggy, ...exploreEnv(11) }]),
      batch(broken, [{ id: `broken oracle`, tree: buggy, ...exploreEnv(11) }]),
      batch(stray, [{ id: `stray error`, tree: buggy, ...exploreEnv(11) }]),
      batch(
        hangs,
        [{ id: `hangs`, tree: buggy, ...exploreEnv(11) }],
        0.25,
        0.25,
      ),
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
      batch(nested, [{ id: `explore nested`, tree: buggy, ...exploreEnv(11) }]),
      batch(long, [{ id: `long`, tree: buggy, ...exploreEnv(11) }], 2),
      // One job finishes; the other's library never ends its import, so the batch is stopped at its stall limit (10 s
      // after the last test ended). The finished job keeps its result, uncached; the other ran out of time.
      batch(
        good,
        [
          { id: `finished`, tree: buggy, ...exploreEnv(11) },
          { id: `stalled`, tree: hanging, ...exploreEnv(11) },
        ],
        0.25,
        10,
      ),
      // A job whose library writes but never ends loading: no test ends, so the batch stops at its stall limit.
      batch(good, [{ id: `noisy`, tree: chatty, ...exploreEnv(11) }], 0.25, 1),
      batch(
        globbed,
        [{ id: `explore globbed`, tree: buggy, ...exploreEnv(11) }],
        60,
        undefined,
        [GLOB_PATH],
      ),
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
      // An error outside any test makes the run couldn't-run, and it is not kept: it depends on its batch.
      stray: [
        why(strayed.get(`stray error`)).includes(`unhandled: stray`),
        strayed.get(`stray error`)
          ? cacheable(strayed.get(`stray error`)!)
          : true,
      ],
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
    // A batch longer than every old total limit, each test inside its own, runs to the end and is kept.
    observe(`long`, [
      why(longRan.get(`long`)),
      longRan.get(`long`) ? cacheable(longRan.get(`long`)!) : false,
      // All 25 tests ran and passed: the batch went past every old total limit.
      longRan.get(`long`)?.tests.filter((t) => t.state === `passed`).length,
    ])
    // Output without progress keeps no batch alive: the job ran out of time, and is not kept.
    observe(`noisy`, [
      why(noisy.get(`noisy`)),
      noisy.get(`noisy`) ? cacheable(noisy.get(`noisy`)!) : true,
    ])
    // An oracle file whose path holds glob characters runs as that file.
    const exG = exploration(foundGlobbed.get(`explore globbed`)!)
    observe(
      `globbed`,
      `couldNotRun` in exG
        ? exG
        : sortJson(
            exG.failures.map(({ property, history }) => ({
              property,
              history,
            })),
          ),
    )
    // In a stopped batch, the finished job keeps its result but is not kept; the stalled one ran out of time.
    const done = stalled.get(`finished`)
    const doneEx = done ? exploration(done) : undefined
    observe(`stalled`, {
      finished: [
        doneEx && `failures` in doneEx ? doneEx.failures.length > 0 : why(done),
        done ? cacheable(done) : true,
      ],
      stalled: [
        why(stalled.get(`stalled`)),
        stalled.get(`stalled`) ? cacheable(stalled.get(`stalled`)!) : true,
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
    // The nested oracle: its failures replay through their suite, by their quoted names.
    const exN = exploration(foundNested.get(`explore nested`)!)
    if (`failures` in exN) {
      const jobs = exN.failures.flatMap((f, i) =>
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
      const replayed = await batch(nested, jobs)
      observe(
        `nested replay`,
        exN.failures.map((f, i) => ({
          property: f.property,
          byPath: f.replay.seed !== undefined,
          buggy: replayResult(replayed.get(`${i} on buggy`)!),
          correct: replayResult(replayed.get(`${i} on correct`)!),
          partial: replayResult(replayed.get(`${i} on partial`)!),
        })),
      )
    } else observe(`nested replay`, exN)
    observe(
      `trees`,
      [digest(buggy), digest(correct), digest(partial)].map(
        (d, i) => d === before[i],
      ),
    )
    // Every batch is over: nothing of them is left, neither a scratch folder nor a vitest process, its workers
    // included, wherever they now hang in the process tree: each carries the bench's mark in its environment.
    // (vite's esbuild helper is not node and lives with this process.)
    const marked = execFileSync(`ps`, [`eww`, `-A`, `-o`, `pid=,command=`], {
      encoding: `utf8`,
      maxBuffer: 64 * 1024 * 1024,
    })
      .split(`\n`)
      .map((l) => l.trim())
      .filter((l) => l.includes(`${MARK}=${root}`))
      .map((l) => l.split(/\s+/))
      .filter(
        ([pid, command]) =>
          Number(pid) !== process.pid && /(^|\/)node$/.test(command ?? ``),
      ).length
    observe(`left behind`, {
      scratch: readdirSync(join(root, `scratch`, `nested`)),
      workers: marked,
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
    statement: `For every bench run, runOracles runs each job on its own version with its own selection only (whatever ORACLE_ variables the runner inherits) and with every file of the oracle folder beside its oracle files (so a helper module an oracle file imports loads), and leaves no scratch folder and no vitest worker behind: a failure found on the buggy version carries its law, shrunk history and values, and replays as a failure there and as a pass on the correct version (by seed and path for a campaign, by name for a fixed history, through any suite and whatever its names hold); an oracle file that does not load and an error outside any test make the job couldn't-run with that reason, and the batch stops only when no test has ended for its stall limit (--timeout-s plus a margin); a job whose oracle files all ended keeps its result even when its vitest then ends without a report, and a job that did not is couldn't-run (time limit when stopped, no record when vitest crashed); a run with an error outside any test, a timed-out run and one whose vitest ended without a report are not cached; and no tree changes, and nothing is written in the folder it runs from.`,
    authority: `The runner laws (bug-search.prefix.layout, .failures, .couldnt-run, .replay), end to end. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: prefix stages every file of the oracle folder (except node_modules), and its runs are keyed on every file's path and contents. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-23: one scratch folder per version; confirm by exact replay. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: every batch leaves no scratch folder and no vitest worker behind. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: a batch stops only at a stall limit, not a total limit; in a batch whose vitest ends without its report, a job whose oracle files all ended keeps its result for the run, uncached; a run with an error outside any test is not cached.`,
    limits: `One scenario on one small library.`,
  },
  owns: [`src/prefix/run.ts#runOracles`, `src/prefix/run.ts#recordOf`],
  histories: { enumerated: scenarios },
  label: (s) => s,
  timeout: 180_000,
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
        stray: [true, false],
        hangs: [`time limit`, false],
        slow: [`time limit`, false, true],
        killer: [true, false],
      }) ??
      differs(`long`, `stall`, seen(trace, `long`), [`ran`, true, 25]) ??
      differs(`noisy`, `stall`, seen(trace, `noisy`), [`time limit`, false]) ??
      differs(
        `globbed`,
        `failures`,
        seen(trace, `globbed`),
        sortJson(
          failuresOwed.map(({ property, history }) => ({ property, history })),
        ),
      ) ??
      differs(`stalled`, `stall`, seen(trace, `stalled`), {
        finished: [true, false],
        stalled: [`time limit`, false],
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
      differs(
        `nested replay`,
        `replay`,
        sortJson(
          (seen(trace, `nested replay`) as Array<unknown> | undefined) ?? [],
        ),
        sortJson([
          {
            property: `lib's clamp`,
            byPath: true,
            buggy: `fail`,
            correct: `pass`,
            partial: `fail`,
          },
          {
            property: `lib's clamp`,
            byPath: false,
            buggy: `fail`,
            correct: `pass`,
            partial: `pass`,
          },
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
