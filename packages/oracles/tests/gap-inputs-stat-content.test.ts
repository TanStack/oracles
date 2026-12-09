import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { metadataHash } from '../oracle-gaps/inputs.mjs'

// A stat input (`statx:`) judges a file by its size, mode and text, never by
// its times or its inode (maintainer decision, 2026-12-08): a checkout, a
// branch switch, or `touch` gives a file new times and often a new inode with
// the same text. On TanStack DB, type-checking tests stat each source, so a
// revert recomputed them for 3.5 min while their text was unchanged.
describe(`a stat input's hash`, () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), `gap-stat-`))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test(`is unchanged when the file is written again with its own text`, () => {
    const file = join(dir, `a.ts`)
    writeFileSync(file, `export const a = 1\n`)
    const before = metadataHash(file)
    const { ino, mtimeMs } = statSync(file)
    // The old file stays allocated while the new one is made, so the new one
    // cannot reuse its inode (review of #399).
    renameSync(file, join(dir, `a.ts.old`))
    writeFileSync(file, `export const a = 1\n`)
    rmSync(join(dir, `a.ts.old`))
    const later = mtimeMs / 1000 + 5
    utimesSync(file, later, later)
    const after = statSync(file)
    expect(after.mtimeMs).not.toBe(mtimeMs)
    if (process.platform !== `win32`) expect(after.ino).not.toBe(ino)
    expect(metadataHash(file)).toBe(before)
  })

  test(`sees an edit that keeps the size and the modification time`, () => {
    const file = join(dir, `a.ts`)
    writeFileSync(file, `open\n`)
    const { mtimeMs } = statSync(file)
    const before = metadataHash(file)
    writeFileSync(file, `shut\n`)
    utimesSync(file, mtimeMs / 1000, mtimeMs / 1000)
    expect(metadataHash(file)).not.toBe(before)
  })

  test.skipIf(process.platform === `win32`)(`sees a change of mode`, () => {
    const file = join(dir, `a.sh`)
    writeFileSync(file, `echo\n`)
    const before = metadataHash(file)
    chmodSync(file, 0o755)
    expect(metadataHash(file)).not.toBe(before)
  })

  test(`uses the text hasher it is given, and names a directory and a missing path`, () => {
    const file = join(dir, `a.ts`)
    writeFileSync(file, `x\n`)
    const seen: Array<string> = []
    const hashed = metadataHash(file, (path: string) => {
      seen.push(path)
      return `memoized`
    })
    expect(seen).toEqual([file])
    expect(hashed).not.toBe(metadataHash(file))
    mkdirSync(join(dir, `sub`))
    expect(metadataHash(join(dir, `sub`))).toBe(`directory`)
    expect(metadataHash(join(dir, `gone`))).toBe(`missing`)
  })

  test(`is the same for a failed read whether the hasher throws it or names it`, () => {
    const file = join(dir, `a.ts`)
    writeFileSync(file, `x\n`)
    // A worker's read throws; the CLI's per-check memo returns `missing`.
    const thrown = metadataHash(file, () => {
      throw Object.assign(new Error(`EACCES`), { code: `EACCES` })
    })
    expect(metadataHash(file, () => `missing`)).toBe(thrown)
    expect(metadataHash(file, () => `not a file`)).toBe(thrown)
    expect(thrown).not.toBe(metadataHash(file))
  })

  test(`through the CLI's memo sees an edit within one check that keeps the size and the modification time`, async () => {
    const { fileHashes } = await import(`../oracle-gaps/check.mjs`)
    const hashOf = fileHashes()
    const file = join(dir, `a.ts`)
    // A whole second, which every file system keeps exactly.
    const stamp = 1_700_000_000
    writeFileSync(file, `open\n`)
    utimesSync(file, stamp, stamp)
    const before = metadataHash(file, hashOf)
    const { ctimeMs } = statSync(file)
    // A file system keeps the change time to its clock's tick (about 15.6 ms
    // on Windows), so the edit waits for a later tick; within one tick an
    // edit that keeps the size and the modification time keeps all four of
    // the memo's stamp, which is the memo's limit.
    await new Promise((resolve) => setTimeout(resolve, 100))
    writeFileSync(file, `shut\n`)
    utimesSync(file, stamp, stamp)
    expect(statSync(file).mtimeMs).toBe(stamp * 1000)
    expect(statSync(file).ctimeMs).not.toBe(ctimeMs)
    // The write moved the change time, which the memo's stamp holds.
    expect(metadataHash(file, hashOf)).toBe(metadataHash(file))
    expect(metadataHash(file, hashOf)).not.toBe(before)
  })
})
