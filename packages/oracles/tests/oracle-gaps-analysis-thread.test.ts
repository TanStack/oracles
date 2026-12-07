// The gap report's static analysis on its own thread (oracle-gaps/
// analysis-thread.mjs, issue #173). Its ownership crosses the thread as a
// snapshot, which must answer every query the check asks as the analysis's
// own ownership does; a refusal must cross as a refusal, with its fix.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
      'tests/plain.test.ts': `export {}\n`,
    })
    const sources = [`src/x.ts`, `src/y.ts`]
    // An authored mutant's source that is not selected.
    const asked = [`src/z.ts`]
    const testFiles = [
      `tests/run.oracle.test.ts`,
      `tests/box.oracle.test.ts`,
      `tests/whole.oracle.test.ts`,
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

  // The beat says the analysis moves on (analysis-thread.mjs): a slow
  // analysis that moves on beats, and one stuck in one step does not, so its
  // CLI's bound ends the wait as it did when the analysis held the session's
  // thread (#173, review of the worker).
  test(`an analysis that moves on beats, and one stuck in one step does not`, async () => {
    const pkg = ownedPackage()
    const timesOf = async (held: string) => {
      const beats: Array<number> = []
      const started = Date.now()
      const thread = analysisThread()
      threads.push(thread)
      const done = withHold(held, () =>
        thread.analyze(request(pkg), () => beats.push(Date.now() - started)),
      )
      await done
      return beats
    }
    const moving = await timesOf(`1500`)
    expect(moving.filter((at) => at < 1500).length).toBeGreaterThanOrEqual(4)
    // Stuck for 2.5 s: nothing until the hold ends. A beat on a timer would
    // come within the first second.
    const stuck = await timesOf(`2500:stuck`)
    expect(stuck.length).toBeGreaterThan(0)
    expect(Math.min(...stuck)).toBeGreaterThanOrEqual(2400)
  })

  test(`close fails an analysis still running, and the next analysis starts a fresh thread`, async () => {
    const pkg = ownedPackage()
    const thread = analysisThread()
    threads.push(thread)
    const started = Date.now()
    const running = withHold(`10000:stuck`, () =>
      thread.analyze(request(pkg), () => {}),
    ).catch((error: unknown) => error)
    await new Promise((resolve) => setTimeout(resolve, 300))
    await thread.close()
    const ended = (await running) as Error
    expect(ended).toBeInstanceOf(Error)
    expect(ended.message).toMatch(/closed/)
    expect(Date.now() - started).toBeLessThan(5000)
    const again = await thread.analyze(request(pkg), () => {})
    expect(again.mutants.length).toBeGreaterThan(0)
  })

  // A worker that runs out of memory ends the process as V8 ends one, so the
  // supervisor gives the documented remedy (README: "after an out-of-memory
  // crash the line says to give Node more memory"); the test takes the end.
  test(`a thread that runs out of memory takes the out-of-memory end`, async () => {
    const pkg = ownedPackage()
    const ends: Array<{ code?: string }> = []
    const thread = analysisThread({
      heapMb: 8,
      outOfMemory: (error: { code?: string }) => ends.push(error),
    })
    threads.push(thread)
    const failed = await thread
      .analyze(request(pkg), () => {})
      .catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(Error)
    expect(ends.map((error) => error.code)).toEqual([
      `ERR_WORKER_OUT_OF_MEMORY`,
    ])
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

/**
 * Runs `start` with the analysis's test-only hold set: a thread's worker
 * copies the environment when it starts, which `analyze` does at once.
 */
function withHold<T>(held: string, start: () => T): T {
  const before = process.env.ORACLE_GAPS_TEST_ANALYSIS_MS
  process.env.ORACLE_GAPS_TEST_ANALYSIS_MS = held
  try {
    return start()
  } finally {
    if (before === undefined) delete process.env.ORACLE_GAPS_TEST_ANALYSIS_MS
    else process.env.ORACLE_GAPS_TEST_ANALYSIS_MS = before
  }
}
