// How a run names the mutants it judges (`--only`, `--gaps-of`), so an agent
// that closes some gaps reruns only those (maintainer request, 2026-12-09):
//
// - every `--only` adds its values to the selection (#353), so a repeated
//   flag judges each named mutant, as one comma list does;
// - `--gaps-of <dir>` selects, by their keys, the gaps that the completed
//   check in `<dir>` reported, together with any `--only`;
// - `--gaps-of` refuses a directory with no readable report, a refused run's
//   report, and a report of another package;
// - a mutant is selected by its id or by its key.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { parseArgs } from '../oracle-gaps/args.mjs'
import { keyAndSelect } from '../oracle-gaps/report.mjs'

const scratch: Array<string> = []
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

// A package with one source, and the arguments of a run on it.
function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `gap-select-`)))
  scratch.push(dir)
  const pkg = join(dir, `pkg`)
  mkdirSync(join(pkg, `src`), { recursive: true })
  writeFileSync(join(pkg, `package.json`), `{"name":"p"}\n`)
  writeFileSync(join(pkg, `src`, `x.ts`), `export const x = 1\n`)
  const base = [
    `--package`,
    pkg,
    `--source`,
    `src/x.ts`,
    `--out`,
    join(dir, `out`),
  ]
  return { dir, pkg, base }
}

// The results.json of a completed check of `pkg` with these results.
function report(dir: string, pkg: string, results: Array<object>) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, `results.json`),
    JSON.stringify({ options: { pkg }, results }),
  )
  return dir
}

const refusalOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return (error as Error).message
  }
  return undefined
}

describe(`a run's selection`, () => {
  test(`takes the values of every --only, as one comma list`, () => {
    const { base } = fixture()
    const repeated = parseArgs([
      ...base,
      `--only`,
      `x.ts:M1`,
      `--only=x.ts:M3,x.ts:M4`,
    ])
    const listed = parseArgs([...base, `--only`, `x.ts:M1,x.ts:M3,x.ts:M4`])
    expect([...(repeated.only ?? [])]).toEqual([
      `x.ts:M1`,
      `x.ts:M3`,
      `x.ts:M4`,
    ])
    expect([...(repeated.only ?? [])]).toEqual([...(listed.only ?? [])])
  })

  test(`keeps a key whole, though its statement text holds a comma`, () => {
    const { base } = fixture()
    const key = `src/x.ts#D:field-drop:const D = { n : 3 , s : 'o' } ;`
    const options = parseArgs([
      ...base,
      `--only`,
      key,
      `--only`,
      `x.ts:M1,x.ts:M2`,
    ])
    expect([...(options.only ?? [])]).toEqual([key, `x.ts:M1`, `x.ts:M2`])
  })

  test(`refuses an --only with no value, after one with a value`, () => {
    const { base } = fixture()
    expect(
      refusalOf(() => parseArgs([...base, `--only`, `x.ts:M1`, `--only`])),
    ).toBe(`--only has no value`)
  })

  test(`with --gaps-of, is the earlier check's gaps by their keys, and any --only`, () => {
    const { dir, pkg, base } = fixture()
    const earlier = report(join(dir, `earlier`), pkg, [
      { id: `x.ts:M1`, key: `src/x.ts#x:swap:<`, outcome: `survived` },
      { id: `x.ts:M2`, key: `src/x.ts#x:delete-call:f`, outcome: `killed` },
      { id: `x.ts:M3`, key: `src/x.ts#y:bool-flip:true`, outcome: `timeout` },
      {
        id: `authored:a1`,
        key: `src/x.ts#authored:a1`,
        outcome: `not-observed`,
      },
      // A probe guard's mutant is no gap (report.mjs gapsOf).
      {
        id: `x.ts:M4`,
        key: `src/x.ts#y:swap:>`,
        outcome: `survived`,
        probeGuard: true,
      },
    ])
    const options = parseArgs([
      ...base,
      `--gaps-of`,
      earlier,
      `--only`,
      `x.ts:M2`,
    ])
    expect([...(options.only ?? [])].sort()).toEqual(
      [`x.ts:M2`, `src/x.ts#x:swap:<`, `src/x.ts#y:bool-flip:true`].sort(),
    )
    expect(options.gapsOf).toEqual({ dir: earlier, count: 2 })
  })

  test(`with --gaps-of, refuses a directory without a completed check of this package`, () => {
    const { dir, pkg, base } = fixture()
    mkdirSync(join(dir, `empty`))
    expect(
      refusalOf(() => parseArgs([...base, `--gaps-of`, join(dir, `empty`)])),
    ).toMatch(/has no readable results\.json$/)
    // A refused run's report (ending.mjs) has no results.
    mkdirSync(join(dir, `refused`))
    writeFileSync(
      join(dir, `refused`, `results.json`),
      JSON.stringify({ refusal: `x` }),
    )
    expect(
      refusalOf(() => parseArgs([...base, `--gaps-of`, join(dir, `refused`)])),
    ).toMatch(/holds no completed check's results$/)
    const other = report(join(dir, `other`), join(dir, `elsewhere`), [])
    // The run names its own package by its real path (paths.mjs).
    const resolved = parseArgs(base).pkg
    expect(refusalOf(() => parseArgs([...base, `--gaps-of`, other]))).toBe(
      `--gaps-of ${other} is a check of ${join(dir, `elsewhere`)}, not of ${resolved}`,
    )
    // Another spelling of this package's directory is this package.
    const spelled = report(join(dir, `spelled`), `${pkg}/.`, [])
    expect(parseArgs([...base, `--gaps-of`, spelled]).gapsOf?.count).toBe(0)
  })

  test(`selects a mutant by its id or by its key`, () => {
    const mutants = [
      {
        id: `x.ts:M1`,
        source: `src/x.ts`,
        function: `x`,
        operator: `swap`,
        anchor: `<`,
      },
      {
        id: `x.ts:M2`,
        source: `src/x.ts`,
        function: `x`,
        operator: `swap`,
        anchor: `<`,
      },
      {
        id: `x.ts:M3`,
        source: `src/x.ts`,
        function: `y`,
        operator: `bool-flip`,
        anchor: `true`,
      },
    ]
    const picked = keyAndSelect(mutants, {
      only: new Set([`x.ts:M1`, `src/x.ts#x:swap:<~2`]),
      sample: undefined,
      sources: [`src/x.ts`],
    })
    expect(picked.map((m: { id: string }) => m.id)).toEqual([
      `x.ts:M1`,
      `x.ts:M2`,
    ])
  })
})
