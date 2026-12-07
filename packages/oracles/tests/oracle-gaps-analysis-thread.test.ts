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

describe(`gap report analysis thread`, () => {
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
      1000,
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
        1000,
      )
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(Refusal)
    expect((refused as Refusal).message).toMatch(/^no oracle file:/)
    expect((refused as Refusal & { fix: string }).fix).toMatch(/Declare owns:/)
  })
})
