// The gap report's static analysis (oracle-gaps/analysis.mjs) keeps the last
// package's ownership while its inputs are unchanged. Its inputs include what
// each import resolves to: an edit that changes which file an import reaches,
// with every program file's text unchanged, changes the owners.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import ts from 'typescript-for-tanstack-oracles'
import { analyze } from '../oracle-gaps/analysis.mjs'
import { realPathOf } from '../oracle-gaps/paths.mjs'

const dirs: Array<string> = []
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

/**
 * A package whose owned `run` reaches `target` through a directory import,
 * or, with `dependency`, through a dependency whose declaration file
 * re-exports it from the package file `dependency` names.
 */
function fixture(main: string, dependency?: string) {
  // The package's real path in forward slashes, as the CLI names a package.
  const pkg = realPathOf(mkdtempSync(join(tmpdir(), `gap-analysis-`)))
  dirs.push(pkg)
  const write = (path: string, text: string) => {
    mkdirSync(join(pkg, path, `..`), { recursive: true })
    writeFileSync(join(pkg, path), text)
  }
  write(`package.json`, `{ "name": "fixture", "type": "module" }`)
  write(`src/a.ts`, `export function target() {\n  return 1\n}\n`)
  write(`src/b.ts`, `export function target() {\n  return 2\n}\n`)
  write(`src/bridge/package.json`, JSON.stringify({ main }))
  if (dependency !== undefined) {
    write(
      `node_modules/dep/package.json`,
      `{ "name": "dep", "types": "index.d.ts" }`,
    )
    write(`node_modules/dep/index.d.ts`, declaration(dependency))
  }
  write(
    `src/entry.ts`,
    `import { target } from '${dependency === undefined ? `./bridge` : `dep`}'\nexport function run() {\n  return target()\n}\n`,
  )
  write(
    `tests/entry.oracle.test.ts`,
    `import { oracleProperty } from '@tanstack/oracles'\noracleProperty('run', { owns: ['src/entry.ts#run'] })\n`,
  )
  return pkg
}

/** A dependency's declaration file that re-exports `target` from `from`. */
const declaration = (from: string) => `export { target } from '${from}'\n`

const ownersOf = (pkg: string, source: string) => {
  const { owned } = analyze(
    ts,
    pkg,
    [`src/a.ts`, `src/b.ts`, `src/entry.ts`],
    [join(pkg, `tests/entry.oracle.test.ts`)],
  )
  return [...owned.at(source, `export function `.length + 1).owners].map(
    (owner: string) => basename(owner),
  )
}

describe(`gap report analysis memo`, () => {
  test(`a manifest that redirects a directory import changes the owners, with every source unchanged`, () => {
    const pkg = fixture(`../a.ts`)
    expect(ownersOf(pkg, `src/a.ts`)).toEqual([`entry.oracle.test.ts`])
    expect(ownersOf(pkg, `src/b.ts`)).toEqual([])
    writeFileSync(
      join(pkg, `src/bridge/package.json`),
      JSON.stringify({ main: `../b.ts` }),
    )
    expect(ownersOf(pkg, `src/b.ts`)).toEqual([`entry.oracle.test.ts`])
    expect(ownersOf(pkg, `src/a.ts`)).toEqual([])
  })

  // Every file the analysis reads is an input of its ownership, a file under
  // node_modules too (register M-10: every read is a daemon input, any
  // path), with no lockfile or manifest changed (review of #314, F7).
  test(`a dependency's declaration that redirects an import changes the owners, with the lockfile and every package file unchanged`, () => {
    const pkg = fixture(`../a.ts`, `../../src/a`)
    expect(ownersOf(pkg, `src/a.ts`)).toEqual([`entry.oracle.test.ts`])
    expect(ownersOf(pkg, `src/b.ts`)).toEqual([])
    writeFileSync(
      join(pkg, `node_modules/dep/index.d.ts`),
      declaration(`../../src/b`),
    )
    expect(ownersOf(pkg, `src/b.ts`)).toEqual([`entry.oracle.test.ts`])
    expect(ownersOf(pkg, `src/a.ts`)).toEqual([])
  })
})
