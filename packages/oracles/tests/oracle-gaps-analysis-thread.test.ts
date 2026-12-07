// The gap report's static analysis on its own thread (oracle-gaps/
// analysis-thread.mjs, issue #173). Its ownership crosses the thread as a
// snapshot, which must answer every query the check asks as the analysis's
// own ownership does; a refusal must cross as a refusal, with its fix.
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, test } from 'vitest'
import ts from 'typescript-for-tanstack-oracles'
import { analyze } from '../oracle-gaps/analysis.mjs'
import { analysisThread } from '../oracle-gaps/analysis-thread.mjs'
import { Refusal } from '../oracle-gaps/ending.mjs'
import { realPathOf } from '../oracle-gaps/paths.mjs'

const dirs: Array<string> = []
const threads: Array<ReturnType<typeof analysisThread>> = []
afterEach(async () => {
  for (const thread of threads.splice(0)) await thread.close()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function packageOf(files: Record<string, string>) {
  const pkg = realPathOf(mkdtempSync(join(tmpdir(), `gap-analysis-thread-`)))
  dirs.push(pkg)
  for (const [path, text] of Object.entries({
    'package.json': `{ "name": "fixture", "type": "module" }`,
    ...files,
  })) {
    mkdirSync(join(pkg, path, `..`), { recursive: true })
    writeFileSync(join(pkg, path), text)
  }
  return pkg
}

const oracle = (owns: Array<string>) =>
  `import { oracleProperty } from '@tanstack/oracles'\noracleProperty('o', { owns: ${JSON.stringify(owns)} })\n`

// Each test starts a worker that loads TypeScript, and the beat test holds
// the analysis for 4 s in all, past Vitest's 5 s default on a CI runner.
describe(`gap report analysis thread`, { timeout: 30_000 }, () => {
  test(`the thread's ownership answers every position, source and oracle file as the analysis's own does`, async () => {
    const pkg = packageOf({
      'src/x.ts': [
        `import { helper } from './y'`,
        `export const TABLE = { a: () => 1, b: () => helper() }`,
        `export function run(n: number) {`,
        `  const inner = (m: number) => m + 1`,
        `  return n > 0 ? inner(n) : TABLE.a()`,
        `}`,
        `export class Box {`,
        `  value = 0`,
        `  get() { return this.value }`,
        `  set(v: number) { this.value = v }`,
        `}`,
        `export function unowned() { return 2 }`,
        ``,
      ].join(`\n`),
      'src/y.ts': `export function helper() {\n  return 3\n}\nexport const other = () => 4\n`,
      'src/z.ts': `export function alone() {\n  return 5\n}\n`,
      'tests/run.oracle.test.ts': oracle([`src/x.ts#run`]),
      'tests/box.oracle.test.ts': oracle([`src/x.ts#Box.get`]),
      'tests/whole.oracle.test.ts': oracle([`src/y.ts`]),
      'tests/alone.oracle.test.ts': oracle([`src/z.ts#alone`]),
      'tests/plain.test.ts': `export {}\n`,
    })
    const sources = [`src/x.ts`, `src/y.ts`]
    // An authored mutant's source that is not selected.
    const asked = [`src/z.ts`]
    const testFiles = [
      `tests/run.oracle.test.ts`,
      `tests/box.oracle.test.ts`,
      `tests/whole.oracle.test.ts`,
      `tests/alone.oracle.test.ts`,
      `tests/plain.test.ts`,
    ].map((file) => join(pkg, file))
    const own = analyze(ts, pkg, sources, testFiles)
    const thread = analysisThread()
    threads.push(thread)
    const crossed = await thread.analyze(
      { pkg, sources, testFiles, asked },
      () => {},
    )
    expect(crossed.mutants).toEqual(own.mutants)
    expect([...crossed.instrumented]).toEqual([...own.instrumented])
    expect([...crossed.declarations]).toEqual([...own.declarations])
    const answer = (
      owned: typeof own.owned,
      source: string,
      position: number,
    ) => {
      const { name, owners } = owned.at(source, position)
      return [name, [...owners].sort()]
    }
    for (const source of [...sources, ...asked]) {
      const text = readFileSync(join(pkg, source), `utf8`)
      for (let position = 0; position <= text.length; position += 1)
        expect(answer(crossed.owned, source, position)).toEqual(
          answer(own.owned, source, position),
        )
      expect(crossed.owned.ownsAny(source)).toBe(own.owned.ownsAny(source))
      for (const name of [`run`, `TABLE`, `Box.get`, `helper`, `alone`, `nope`])
        expect(crossed.owned.has(source, name)).toBe(
          own.owned.has(source, name),
        )
    }
    for (const file of testFiles)
      expect(crossed.owned.ownsFunction(file)).toBe(
        own.owned.ownsFunction(file),
      )
    // The fixture's ownership is not trivial: some unit has owners and some
    // has none.
    expect(answer(own.owned, `src/x.ts`, 0)).toEqual([`<module>`, []])
    expect(own.owned.ownsAny(`src/y.ts`)).toBe(true)
    // The authored mutants' source has an owner that the snapshot carries.
    const text = readFileSync(join(pkg, `src/z.ts`), `utf8`)
    expect(answer(crossed.owned, `src/z.ts`, text.indexOf(`return`))).toEqual([
      `alone`,
      [join(pkg, `tests/alone.oracle.test.ts`)],
    ])
  })

  test(`a refusal crosses the thread as a refusal, with its fix`, async () => {
    const pkg = packageOf({
      'src/x.ts': `export function run() {\n  return 1\n}\n`,
      'tests/plain.test.ts': `export {}\n`,
    })
    const thread = analysisThread()
    threads.push(thread)
    const refused = await thread
      .analyze(
        {
          pkg,
          sources: [`src/x.ts`],
          testFiles: [join(pkg, `tests/plain.test.ts`)],
        },
        () => {},
      )
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Refusal)
    expect((refused as Refusal).message).toMatch(/^no oracle file:/)
    expect((refused as Refusal & { fix: string }).fix).toMatch(/Declare owns:/)
  })

  // The beat says the analysis moves on (analysis-thread.mjs): an analysis
  // held at the test-only pause point that moves on beats, and one stuck in
  // one step does not, so its CLI's bound ends the wait as it did when the
  // analysis held the session's thread (#173, review of the worker). Beats
  // are counted from the hold's mark, so the worker's start is no part of
  // the count.
  test(`an analysis that moves on beats, and one stuck in one step does not`, async () => {
    const pkg = ownedPackage()
    // Holds at `point` until `until(beats, ms)`, both counted from the mark.
    const held = async (
      point: string,
      until: (beats: number, ms: number) => boolean,
    ) => {
      const pause = pauseOf(point)
      const thread = analysisThread({ holdable: true })
      threads.push(thread)
      let beats = 0
      const done = withEnv(pause.env, () =>
        thread.analyze(request(pkg), () => (beats += 1)),
      )
      await waitFor(() => existsSync(pause.mark))
      const atMark = beats
      const markedAt = Date.now()
      // This thread's own timer runs while the analysis holds its thread:
      // the session's thread stays free (review of #383). An analysis on
      // this thread would block it, and the hold would never be released.
      let ticks = 0
      const ticking = setInterval(() => (ticks += 1), 50)
      await waitFor(() => until(beats - atMark, Date.now() - markedAt))
      clearInterval(ticking)
      const during = beats - atMark
      writeFileSync(pause.release, ``)
      await done
      return { during, ticks }
    }
    // Moving: four beats arrive while it holds, and the test then releases it.
    const moving = await held(`daemon-analysis`, (beats) => beats >= 4)
    expect(moving.during).toBeGreaterThanOrEqual(4)
    // Stuck: nothing for 2.5 s while it holds. A beat on a one-second timer
    // would come twice.
    const stuck = await held(`daemon-analysis-stuck`, (_, ms) => ms > 2500)
    expect(stuck.during).toBe(0)
    expect(stuck.ticks).toBeGreaterThanOrEqual(10)
  })

  // Only the daemon's thread holds at the pause point: the cold check of a
  // CLI that fell back must not take the hold (review of #383).
  test(`a thread that is not holdable does not hold at the pause point`, async () => {
    const pkg = ownedPackage()
    const pause = pauseOf(`daemon-analysis-stuck`)
    const thread = analysisThread()
    threads.push(thread)
    const done = await withEnv(pause.env, () =>
      thread.analyze(request(pkg), () => {}),
    )
    expect(done.mutants.length).toBeGreaterThan(0)
    expect(existsSync(pause.mark)).toBe(false)
  })

  // The ownership of two oracle files whose trees share a callee is the
  // union of each file's alone: the walk's references cache serves the
  // second entry what it resolved for the first (review of #383).
  test(`the owners of two entries that share a callee are the union of each entry's owners`, () => {
    const pkg = packageOf({
      'src/shared.ts': `export function helper(n: number) {\n  return n + 1\n}\nexport function a(n: number) {\n  return helper(n)\n}\nexport function b(n: number) {\n  return helper(n) * 2\n}\nexport function c() {\n  return 0\n}\n`,
      'tests/a.oracle.test.ts': oracle([`src/shared.ts#a`]),
      'tests/b.oracle.test.ts': oracle([`src/shared.ts#b`, `src/shared.ts#c`]),
    })
    const files = [`tests/a.oracle.test.ts`, `tests/b.oracle.test.ts`].map(
      (file) => join(pkg, file),
    )
    const text = readFileSync(join(pkg, `src/shared.ts`), `utf8`)
    const ownedBy = (testFiles: Array<string>) => {
      const { owned } = analyze(ts, pkg, [`src/shared.ts`], testFiles)
      return (position: number) =>
        [...owned.at(`src/shared.ts`, position).owners].sort()
    }
    const both = ownedBy(files)
    const first = ownedBy(files.slice(0, 1))
    const second = ownedBy(files.slice(1))
    for (let position = 0; position < text.length; position += 1)
      expect(both(position)).toEqual(
        [...new Set([...first(position), ...second(position)])].sort(),
      )
    expect(both(text.indexOf(`n + 1`))).toEqual([...files].sort())
  })

  // The thread keeps its analysis between checks; an `owns` edit between two
  // analyses on one thread gives what a fresh analysis gives.
  test(`an owns edit between two analyses on one thread gives a fresh analysis's owners`, async () => {
    const pkg = packageOf({
      'src/x.ts': `export function run(n: number) {\n  return n > 0 ? n : -n\n}\nexport function other() {\n  return 1\n}\n`,
      'tests/run.oracle.test.ts': oracle([`src/x.ts#run`]),
    })
    const thread = analysisThread()
    threads.push(thread)
    const at = (owned: {
      at: (s: string, p: number) => { owners: Set<string> }
    }) => [
      ...owned.at(
        `src/x.ts`,
        readFileSync(join(pkg, `src/x.ts`), `utf8`).indexOf(`return 1`),
      ).owners,
    ]
    expect(at((await thread.analyze(request(pkg), () => {})).owned)).toEqual([])
    writeFileSync(
      join(pkg, `tests/run.oracle.test.ts`),
      oracle([`src/x.ts#run`, `src/x.ts#other`]),
    )
    const again = at((await thread.analyze(request(pkg), () => {})).owned)
    expect(again).toEqual(
      at(analyze(ts, pkg, request(pkg).sources, request(pkg).testFiles).owned),
    )
    expect(again).toEqual([join(pkg, `tests/run.oracle.test.ts`)])
  })

  // The program's build is no silent step: each file it reads is the
  // analysis moving on (CodeRabbit on #383), so a program over many files
  // beats while it builds.
  test(`each file the program reads, and each function walked, moves the analysis on`, () => {
    const files: Record<string, string> = {
      'tests/run.oracle.test.ts': oracle([`src/f0.ts#f0`]),
    }
    for (let at = 0; at < 20; at += 1)
      files[`src/f${at}.ts`] =
        at < 19
          ? `import { f${at + 1} } from './f${at + 1}'\nexport function f${at}() {\n  return f${at + 1}()\n}\n`
          : `export function f${at}() {\n  return ${at}\n}\n`
    const pkg = packageOf(files)
    let moves = 0
    analyze(
      ts,
      pkg,
      [`src/f0.ts`],
      [join(pkg, `tests/run.oracle.test.ts`)],
      () => (moves += 1),
    )
    // One test file, one source, twenty program files, twenty functions
    // walked, one entry: at least 62 moves.
    expect(moves).toBeGreaterThanOrEqual(62)
  })

  test(`close fails an analysis still running, and the next analysis starts a fresh thread`, async () => {
    const pkg = ownedPackage()
    const thread = analysisThread({ holdable: true })
    threads.push(thread)
    const pause = pauseOf(`daemon-analysis-stuck`)
    const running = withEnv(pause.env, () =>
      thread.analyze(request(pkg), () => {}),
    ).catch((error: unknown) => error)
    await waitFor(() => existsSync(pause.mark))
    await thread.close()
    const ended = (await running) as Error
    expect(ended).toBeInstanceOf(Error)
    expect(ended.message).toMatch(/closed/)
    const again = await thread.analyze(request(pkg), () => {})
    expect(again.mutants.length).toBeGreaterThan(0)
  })

  // A worker that runs out of memory ends the process as V8 ends one, so the
  // supervisor gives the documented remedy (README: "after an out-of-memory
  // crash the line says to give Node more memory"); the test takes the end.
  // It runs in a process of its own with no heap flag: a
  // --max-old-space-size in NODE_OPTIONS or on the command line sets every
  // worker's heap, past the thread's limit (CodeRabbit on #383).
  test(`a thread that runs out of memory takes the out-of-memory end`, () => {
    const pkg = ownedPackage()
    const thread = pathToFileURL(
      join(import.meta.dirname, `../oracle-gaps/analysis-thread.mjs`),
    ).href
    const script = [
      `import { analysisThread } from ${JSON.stringify(thread)}`,
      `const ends = []`,
      `const thread = analysisThread({ heapMb: 8, outOfMemory: (error) => ends.push(error.code) })`,
      `const failed = await thread.analyze(${JSON.stringify(request(pkg))}, () => {}).then(() => false, () => true)`,
      `console.log(JSON.stringify({ failed, ends }))`,
    ].join(`\n`)
    // A file, not --eval: a worker takes its parent's flags, and Node
    // refuses --input-type in a worker that runs a file.
    const file = join(pkg, `oom.mjs`)
    writeFileSync(file, script)
    const { NODE_OPTIONS: _flags, ...env } = process.env
    const child = spawnSync(process.execPath, [file], {
      env,
      encoding: `utf8`,
    })
    expect(child.status, child.stderr).toBe(0)
    expect(JSON.parse(child.stdout.trim())).toEqual({
      failed: true,
      ends: [`ERR_WORKER_OUT_OF_MEMORY`],
    })
    // The default end: the process aborts with V8's out-of-memory words on
    // stderr, which the supervisor reads for its remedy (index.mjs).
    const aborting = join(pkg, `abort.mjs`)
    writeFileSync(
      aborting,
      [
        `import { analysisThread } from ${JSON.stringify(thread)}`,
        `await analysisThread({ heapMb: 8 }).analyze(${JSON.stringify(request(pkg))}, () => {})`,
      ].join(`\n`),
    )
    const aborted = spawnSync(process.execPath, [aborting], {
      env,
      encoding: `utf8`,
    })
    expect(aborted.status === 0).toBe(false)
    if (process.platform !== `win32`) expect(aborted.signal).toBe(`SIGABRT`)
    expect(aborted.stderr).toMatch(/heap out of memory/i)
  })

  test(`an error crosses the thread with its class, name and code`, async () => {
    const pkg = ownedPackage()
    const missing = { ...request(pkg), sources: [`src/gone.ts`] }
    const own = (() => {
      try {
        analyze(ts, pkg, missing.sources, missing.testFiles)
      } catch (error) {
        return error as Error & { code?: string }
      }
      return undefined
    })()
    expect(own?.code).toBe(`ENOENT`)
    const thread = analysisThread()
    threads.push(thread)
    const crossed = (await thread
      .analyze(missing, () => {})
      .catch((error: unknown) => error)) as Error & { code?: string }
    expect(crossed).toBeInstanceOf(Error)
    expect(crossed).not.toBeInstanceOf(Refusal)
    expect([crossed.name, crossed.code, crossed.message]).toEqual([
      own?.name,
      own?.code,
      own?.message,
    ])
  })
})

/** A package whose oracle owns `run`. */
function ownedPackage() {
  return packageOf({
    'src/x.ts': `export function run(n: number) {\n  return n > 0 ? n : -n\n}\n`,
    'tests/run.oracle.test.ts': oracle([`src/x.ts#run`]),
  })
}

const request = (pkg: string) => ({
  pkg,
  sources: [`src/x.ts`],
  testFiles: [join(pkg, `tests/run.oracle.test.ts`)],
})

/** The test-only pause point's environment, and its mark and release files. */
function pauseOf(point: string) {
  const marks = mkdtempSync(join(tmpdir(), `gap-analysis-pause-`))
  dirs.push(marks)
  const mark = join(marks, `pid`)
  const release = join(marks, `release`)
  return {
    mark,
    release,
    env: {
      ORACLE_GAPS_TEST_PAUSE_AT: point,
      ORACLE_GAPS_TEST_PAUSE_MARK: mark,
      ORACLE_GAPS_TEST_PAUSE_RELEASE: release,
    },
  }
}

/**
 * Runs `start` with `env` set: a thread's worker copies the environment when
 * it starts, which `analyze` does at once.
 */
function withEnv<T>(env: Record<string, string>, start: () => T): T {
  const before = Object.fromEntries(
    Object.keys(env).map((name) => [name, process.env[name]]),
  )
  Object.assign(process.env, env)
  try {
    return start()
  } finally {
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
  }
}

/** Waits for `done`, by a count of 20 ms turns, for at most 20 s. */
async function waitFor(done: () => boolean) {
  for (let turns = 0; !done(); turns += 1) {
    if (turns > 1000) throw new Error(`the condition did not hold within 20 s`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
