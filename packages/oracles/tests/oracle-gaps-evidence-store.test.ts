// The daemon's evidence store (oracle-gaps/evidence.mjs) is a cache of units
// keyed by id, each with versions tagged by the inputs they read. These laws
// hold for both backends: SQLite, and the one-file-per-unit store a Node
// without node:sqlite uses. The store is a cache, never the record: a check
// through the daemon reports what a cold run reports whatever the store holds
// (the e2e oracle's law 9), so these laws are about what the cache keeps, not
// about any report.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, test } from 'vitest'
import { diskStore, fileStore, storedUnits } from '../oracle-gaps/evidence.mjs'

const hasSqlite = (() => {
  try {
    createRequire(import.meta.url)(`node:sqlite`)
    return true
  } catch {
    return false
  }
})()

const variant = (hash: string, n: number) => ({
  inputs: [[`/pkg/a.ts`, hash]] as Array<[string, string]>,
  unit: { file: `/pkg/a.test.ts`, n },
})
const dirs: Array<string> = []
const scratch = () => {
  const dir = join(mkdtempSync(join(tmpdir(), `gap-store-`)), `state`)
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(join(dir, `..`), { recursive: true, force: true })
})

const backends: Array<
  [
    string,
    (
      dir: string,
      options?: { keepMs?: number; now?: () => number },
    ) => Promise<any>,
  ]
> = [
  // The disk store is SQLite where Node has `node:sqlite`, and unit files
  // elsewhere; the label says which this Node runs (review of #314, F6).
  [
    hasSqlite ? `sqlite` : `files, as node:sqlite is absent`,
    (dir, options) => diskStore(dir, options),
  ],
  [`files`, (dir, options) => Promise.resolve(fileStore(dir, options))],
]

describe.each(backends)(`evidence store (%s)`, (name, open) => {
  test(`a flushed unit is found by a later store, and an unknown id is a miss`, async () => {
    const dir = scratch()
    let store = await open(dir)
    expect(store.get(`a`)).toBeUndefined()
    store.put(`a`, variant(`1`, 1))
    await store.close()
    store = await open(dir)
    expect(store.get(`a`)?.variants.map((v: any) => v.unit.n)).toEqual([1])
    expect(storedUnits(dir).map((row: { id: string }) => row.id)).toEqual([`a`])
    await store.close()
  })

  test(`a unit keeps its last four versions, newest first, so an undone edit finds its evidence`, async () => {
    const dir = scratch()
    const store = await open(dir)
    for (let n = 1; n <= 5; n += 1) store.put(`a`, variant(`${n}`, n))
    await store.flush()
    const again = await open(dir)
    expect(again.get(`a`).variants.map((v: any) => v.unit.n)).toEqual([
      5, 4, 3, 2,
    ])
    await store.close()
    await again.close()
  })

  test(`a state directory the OS removed while the store is open is written again on the next flush`, async () => {
    const dir = scratch()
    let store = await open(dir)
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    // Windows refuses to remove an open database file, so the OS cannot
    // clean the directory under an open store there, and the law holds
    // trivially: the removal is left out where it is refused.
    try {
      rmSync(join(dir, `..`), { recursive: true, force: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== `EPERM`) throw error
    }
    store.put(`b`, variant(`1`, 2))
    await store.close()
    expect(existsSync(dir)).toBe(true)
    store = await open(dir)
    expect(store.get(`b`)?.variants[0].unit.n).toBe(2)
    await store.close()
  })

  test(`a store overwritten while it is open starts over at its next flush, which succeeds`, async () => {
    const dir = scratch()
    const store = await open(dir)
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    // Every file of the store is overwritten with bytes that are no
    // database and no JSON, as the e2e oracle's `corruptStore` step does.
    const files = [
      `evidence.sqlite`,
      `evidence.sqlite-wal`,
      `evidence.sqlite-shm`,
    ]
      .map((part) => join(dir, part))
      .concat(
        existsSync(join(dir, `evidence`))
          ? readdirSync(join(dir, `evidence`)).map((part) =>
              join(dir, `evidence`, part),
            )
          : [],
      )
    // Windows keeps the database's shared memory mapped and refuses another
    // handle's write to it, so a store cannot be overwritten under its daemon
    // there, and the law holds trivially: the files the OS refuses are left
    // as they are, and only the flush's success is checked.
    let every = true
    for (const file of files)
      if (existsSync(file))
        try {
          writeFileSync(file, Buffer.alloc(statSync(file).size, 0xff))
        } catch (error) {
          const { code } = error as NodeJS.ErrnoException
          if (![`EPERM`, `EBUSY`, `UNKNOWN`].includes(code ?? ``)) throw error
          every = false
        }
    store.put(`b`, variant(`1`, 2))
    // The flush is no failure, and the unit it holds in memory is served.
    await store.flush()
    expect(store.get(`a`)?.variants[0].unit.n).toBe(1)
    await store.close()
    // A store opened over the new file holds what the flush wrote.
    const again = await open(dir)
    if (every) expect(again.get(`b`)?.variants[0].unit.n).toBe(2)
    await again.close()
  })

  test(`a store file that is not a database is started again, and a unit put after that is kept`, async () => {
    const dir = scratch()
    mkdirSync(join(dir, `evidence`), { recursive: true })
    writeFileSync(
      join(dir, name === `sqlite` ? `evidence.sqlite` : `evidence/a.json`),
      `not a database at all`.repeat(8),
    )
    let store = await open(dir)
    expect(store.get(`a`)).toBeUndefined()
    store.put(`a`, variant(`1`, 1))
    await store.close()
    store = await open(dir)
    expect(store.get(`a`)?.variants[0].unit.n).toBe(1)
    await store.close()
  })
})

/** The bytes a store holds on disk: its database, or its unit files. */
const storeBytes = (dir: string) =>
  existsSync(join(dir, `evidence.sqlite`))
    ? statSync(join(dir, `evidence.sqlite`)).size
    : readdirSync(join(dir, `evidence`))
        .filter((name) => name.endsWith(`.json`))
        .reduce(
          (sum, name) => sum + statSync(join(dir, `evidence`, name)).size,
          0,
        )

describe.each(backends)(`evidence store (%s) size`, (name, open) => {
  test(`replacing a unit's versions does not grow the store with every flush`, async () => {
    const dir = scratch()
    const store = await open(dir)
    const half = 512 * 1024
    const big = (n: number) => ({
      inputs: [[`/pkg/a.ts`, `${n}`]] as Array<[string, string]>,
      unit: { file: `/pkg/a.test.ts`, rows: `x`.repeat(half), n },
    })
    // Each put after the fourth replaces the oldest of the four versions kept.
    for (let n = 1; n <= 12; n += 1) {
      store.put(`a`, big(n))
      await store.flush()
    }
    // The close checkpoints the database's write-ahead log into the file and
    // removes it, so the file alone is the store.
    await store.close()
    expect(existsSync(join(dir, `evidence.sqlite-wal`))).toBe(false)
    // Four versions of half a megabyte, with room for the backend's framing;
    // the eight replaced versions must not have stayed in the store.
    expect(storeBytes(dir)).toBeLessThan(6 * half)
  }, 60_000) // 60 s: the Windows runner's disk runs these flushes past the 5 s default

  // 60 s: the Windows runner's disk runs these flushes past the 5 s default.
  test(`the pages of pruned units go back to the file system`, async () => {
    const dir = scratch()
    let clock = 1_000_000
    let store = await open(dir, { keepMs: 100, now: () => clock })
    const page = 64 * 1024
    for (let n = 1; n <= 16; n += 1)
      store.put(`unit-${n}`, {
        inputs: [[`/pkg/a.ts`, `${n}`]] as Array<[string, string]>,
        unit: { file: `/pkg/a.test.ts`, rows: `x`.repeat(page), n },
      })
    // The close moves the units from the write-ahead log into the file.
    await store.close()
    expect(storeBytes(dir)).toBeGreaterThan(16 * page)
    // A check past the keep window prunes every unit above, and the store
    // keeps only the one it put.
    clock += 200
    store = await open(dir, { keepMs: 100, now: () => clock })
    store.put(`last`, variant(`1`, 1))
    await store.close()
    expect(storedUnits(dir).map((row: { id: string }) => row.id)).toEqual([
      `last`,
    ])
    // The store holds one small unit: the pruned units' pages are not kept
    // for later use, they leave the file (review of #314, F2).
    expect(storeBytes(dir)).toBeLessThan(4 * page)
  }, 60_000)
})

describe.each(backends)(`evidence store (%s) pruning`, (name, open) => {
  test(`a unit no check used for the keep window is pruned; one a check reused from memory is kept`, async () => {
    const dir = scratch()
    let clock = 1_000_000
    const store = await open(dir, { keepMs: 100, now: () => clock })
    store.put(`used`, variant(`1`, 1))
    store.put(`stale`, variant(`1`, 2))
    await store.flush()
    // Checks over the window, each reusing `used` from the store's memory.
    for (let i = 0; i < 5; i += 1) {
      clock += 40
      expect(store.get(`used`)).toBeDefined()
      store.put(`other-${i}`, variant(`1`, i))
      await store.flush()
    }
    await store.close()
    const ids = storedUnits(dir).map((row: { id: string }) => row.id)
    expect(ids).toContain(`used`)
    expect(ids).not.toContain(`stale`)
  })

  test(`a unit reused from memory after its stored copy was pruned is written back`, async () => {
    const dir = scratch()
    let clock = 1_000_000
    const store = await open(dir, { keepMs: 100, now: () => clock })
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    // Checks that do not use `a` for longer than the keep window prune it.
    clock += 200
    store.put(`b`, variant(`1`, 2))
    await store.flush()
    expect(storedUnits(dir).map((row: { id: string }) => row.id)).toEqual([`b`])
    // A later check finds `a` in memory and reuses it.
    expect(store.get(`a`)).toBeDefined()
    await store.close()
    expect(
      storedUnits(dir)
        .map((row: { id: string }) => row.id)
        .sort(),
    ).toEqual([`a`, `b`])
  })
})
