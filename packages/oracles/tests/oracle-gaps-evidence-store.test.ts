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
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { afterEach, describe, expect, test } from 'vitest'
import {
  coldStore,
  diskStore,
  fileStore,
  quietly,
  socketOf,
  storedUnits,
} from '../oracle-gaps/evidence.mjs'
import { collectGarbage } from '../oracle-gaps/retention-hook.mjs'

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
// The grant of a cold run that holds the package's lock for a reset (D-B).
const GRANTED = { held: () => true, release: () => {} }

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

describe(`cold store`, () => {
  test(`a unit put by a cold store is found by a later cold store, and by no memory of the first`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const first = await coldStore(dir)
    first.put(`a`, variant(`1`, 1))
    await first.flush()
    await first.close()
    const second = await coldStore(dir)
    const found = second.get(`a`)
    expect(found?.variants.map((v: any) => v.unit.n)).toEqual([1])
    // The reader gets its own copy: a cold store holds no object of its own.
    expect(second.get(`a`)).not.toBe(found)
    await second.close()
  })

  test(`a cold store keeps each unit apart, and an unknown id is a miss`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const store = await coldStore(dir)
    expect(store.get(`a`)).toBeUndefined()
    store.put(`a`, variant(`1`, 1))
    store.put(`b`, variant(`2`, 2))
    await store.flush()
    await store.close()
    const later = await coldStore(dir)
    expect(later.get(`a`)?.variants.map((v: any) => v.unit.n)).toEqual([1])
    expect(later.get(`b`)?.variants.map((v: any) => v.unit.n)).toEqual([2])
    expect(later.get(`c`)).toBeUndefined()
    await later.close()
  })

  test(`a cold store does not hold the variant it was given after put`, async () => {
    const dir = scratch()
    const store = await coldStore(dir)
    // The variant is made and given inside a call that returns only a weak
    // reference, so the test itself keeps no strong one.
    const ref = ((): WeakRef<object> => {
      const given = variant(`1`, 1)
      store.put(`a`, given)
      return new WeakRef(given)
    })()
    await store.flush()
    await store.close()
    // A weak target made in this job is kept until the job ends, so the
    // collection runs in a later macrotask, as the retention hook's does.
    await new Promise((resolve) => setImmediate(resolve))
    // The check drops its reference; the store must not keep the object. The
    // collector is exposed as the retention hook exposes it (check.mjs's hook).
    collectGarbage()
    expect(ref.deref()).toBeUndefined()
  })

  test(`a corrupt store is not deleted when no reset is granted (a live daemon may hold it), and the run completes without reuse`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `evidence.sqlite`)
    writeFileSync(file, Buffer.alloc(4096, 0xff))
    const notes: Array<string> = []
    const store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
    })
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    await store.close()
    expect(readFileSync(file).equals(Buffer.alloc(4096, 0xff))).toBe(true)
    expect(notes).toHaveLength(1)
  })

  test(`a corrupt store is started again when a reset is granted (no live daemon holds it), with no note`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `evidence.sqlite`), Buffer.alloc(4096, 0xff))
    const notes: Array<string> = []
    const store = await coldStore(dir, {
      resetGrant: () => Promise.resolve(GRANTED),
      note: (text: string) => {
        notes.push(text)
      },
    })
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    await store.close()
    expect(notes).toHaveLength(0)
    const later = await coldStore(dir)
    expect(later.get(`a`)?.variants.map((v: any) => v.unit.n)).toEqual([1])
    await later.close()
  })

  test(`a store that cannot be opened is a note, not an error`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    // A directory where the database file should be: opening it fails with an
    // error that is not corruption.
    mkdirSync(join(dir, `evidence.sqlite`), { recursive: true })
    const notes: Array<string> = []
    const store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
    })
    expect(store.get(`a`)).toBeUndefined()
    store.put(`a`, variant(`1`, 1))
    await expect(store.flush()).resolves.toBeUndefined()
    await store.close()
    expect(notes).toHaveLength(1)
  })

  test(`a write that fails after the store opened is a note, not an error`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const notes: Array<string> = []
    // The store opens; its write then fails, here at the clock a flush reads
    // before its transaction (an injected failure: a write through an open
    // handle does not fail on its own). The run must only lose reuse.
    const store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
      now: () => {
        throw new Error(`the clock is not available`)
      },
    })
    expect(notes).toHaveLength(0)
    store.put(`a`, variant(`1`, 1))
    await expect(store.flush()).resolves.toBeUndefined()
    await store.close()
    expect(notes).toHaveLength(1)
  })

  test(`a flush that finds the file locked by another process waits for it`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const store = await diskStore(dir)
    store.put(`a`, variant(`1`, 1))
    // Another process takes the write lock, holds it for about 1.5 s, then
    // releases it and prints when. The flush must begin before that time, so
    // the test sees a contended write, not one that came after the release
    // (review CR-13).
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const { DatabaseSync } = require('node:sqlite');
       const db = new DatabaseSync(${JSON.stringify(join(dir, `evidence.sqlite`))});
       db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS units (id TEXT PRIMARY KEY, used_at INTEGER NOT NULL, variants TEXT NOT NULL)');
       db.exec('BEGIN IMMEDIATE');
       console.log('locked');
       setTimeout(() => { db.exec('COMMIT'); db.close(); console.log('released ' + Date.now()) }, 1500);`,
      ],
      { stdio: [`ignore`, `pipe`, `pipe`] },
    )
    let stdout = ``
    let stderr = ``
    holder.stdout.on(`data`, (chunk) => (stdout += chunk))
    holder.stderr.on(`data`, (chunk) => (stderr += chunk))
    const exited = new Promise<number | null>((resolve) =>
      // `close`, not `exit`: the holder's last line may still be in its pipe
      // when it exits (seen on win32).
      holder.once(`close`, (code) => resolve(code)),
    )
    try {
      // A holder that fails before it holds the lock ends the wait with its
      // error, not with the test's timeout (review CR-14).
      await Promise.race([
        new Promise<void>((resolve) =>
          holder.stdout.on(`data`, () => {
            if (stdout.includes(`locked`)) resolve()
          }),
        ),
        exited.then((code) => {
          throw new Error(`the lock holder exited ${code}: ${stderr}`)
        }),
      ])
      const began = Date.now()
      await expect(store.flush()).resolves.toBeUndefined()
      expect(await exited, stderr).toBe(0)
      const released = Number(/released (\d+)/.exec(stdout)?.[1])
      expect(began).toBeLessThan(released)
    } finally {
      await store.close()
      if (holder.exitCode === null && holder.signalCode === null) holder.kill()
      await exited
    }
  })
})

describe(`a cold store's failure, and its reads and warnings`, () => {
  test(`a failed store releases its database handle at close (R1)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    // Open handles are counted through the process's descriptors (POSIX).
    if (process.platform === `win32`) return
    const dir = scratch()
    const openHandles = () => readdirSync(`/dev/fd`).length
    const before = openHandles()
    const notes: Array<string> = []
    const store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
      // An injected failure at the clock a flush reads before its transaction.
      now: () => {
        throw new Error(`the clock is not available`)
      },
    })
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    await store.close()
    expect(notes).toHaveLength(1)
    expect(openHandles()).toBe(before)
  })

  test(`a daemon's store finds a unit that a cold run wrote after the daemon looked for it (R3)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const daemon = await diskStore(dir)
    expect(daemon.get(`a`)).toBeUndefined()
    const cold = await coldStore(dir)
    cold.put(`a`, variant(`1`, 1))
    await cold.flush()
    await cold.close()
    expect(daemon.get(`a`)?.variants.map((v: any) => v.unit.n)).toEqual([1])
    await daemon.close()
  })

  test(`a flush whose commit landed is not reported as unwritten when the vacuum after it fails (R10.2)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const { DatabaseSync } = createRequire(import.meta.url)(`node:sqlite`)
    const exec = DatabaseSync.prototype.exec
    // Only the vacuum fails, as a busy database would fail it after the commit.
    DatabaseSync.prototype.exec = function (sql: string, ...rest: Array<any>) {
      if (sql === `PRAGMA incremental_vacuum`)
        throw Object.assign(new Error(`database is locked`), { errcode: 5 })
      return exec.call(this, sql, ...rest)
    }
    const dir = scratch()
    const notes: Array<string> = []
    try {
      const store = await coldStore(dir, {
        note: (text: string) => {
          notes.push(text)
        },
      })
      store.put(`a`, variant(`1`, 1))
      await store.flush()
      await store.close()
    } finally {
      DatabaseSync.prototype.exec = exec
    }
    expect(notes).toEqual([])
    expect(storedUnits(dir).map((unit: { id: string }) => unit.id)).toEqual([
      `a`,
    ])
  })

  test(`the warning filter swallows only the SQLite experimental warning, and restores emitWarning (R8)`, () => {
    const seen: Array<unknown> = []
    const base = (warning: unknown) => {
      seen.push(warning)
    }
    const before = process.emitWarning
    process.emitWarning = base
    try {
      const typed = Object.assign(
        new Error(`SQLite is an experimental feature`),
        {
          name: `Warning`,
        },
      )
      quietly(() => {
        process.emitWarning(
          `SQLite is an experimental feature and might change at any time`,
          `ExperimentalWarning`,
        )
        process.emitWarning(`some other warning`, `ExperimentalWarning`)
        process.emitWarning(typed)
      })
      expect(process.emitWarning).toBe(base)
      expect(seen).toEqual([`some other warning`, typed])
      expect(() =>
        quietly(() => {
          throw new Error(`the load failed`)
        }),
      ).toThrow(`the load failed`)
      expect(process.emitWarning).toBe(base)
    } finally {
      process.emitWarning = before
    }
  })

  test(`a unit no check used for keepMs is pruned by the cold store (S2, L7)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    let at = 0
    const dir = scratch()
    const first = await coldStore(dir, { keepMs: 100, now: () => at })
    first.put(`a`, variant(`1`, 1))
    await first.flush()
    await first.close()
    at = 1000
    const second = await coldStore(dir, { keepMs: 100, now: () => at })
    second.put(`b`, variant(`2`, 2))
    await second.flush()
    await second.close()
    expect(storedUnits(dir).map((unit: { id: string }) => unit.id)).toEqual([
      `b`,
    ])
  })
})

// The witnesses of CodeRabbit's review 1 of #364 (CR-2 to CR-8). Each one was
// run RED on the code before its fix.
describe(`a cold store's reset, rows, memory and notes`, () => {
  test(`a reset whose store another run made again before the grant keeps that store (CR-4)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `evidence.sqlite`), Buffer.alloc(4096, 0xff))
    const store = await coldStore(dir, {
      // Another cold run starts the store again and writes a unit while this
      // one waits for its grant.
      resetGrant: async () => {
        for (const suffix of [``, `-wal`, `-shm`])
          rmSync(join(dir, `evidence.sqlite${suffix}`), { force: true })
        const other = await coldStore(dir)
        other.put(`other`, variant(`1`, 1))
        await other.close()
        return GRANTED
      },
    })
    expect(store.get(`other`)).toBeDefined()
    await store.close()
  })

  test(`a stored row that is not a list of versions is a miss, and the unit is written again (CR-5)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    let store = await coldStore(dir)
    store.put(`a`, variant(`1`, 1))
    await store.close()
    const { DatabaseSync } = createRequire(import.meta.url)(`node:sqlite`)
    const db = new DatabaseSync(join(dir, `evidence.sqlite`))
    db.prepare(`UPDATE units SET variants = 'null' WHERE id = 'a'`).run()
    db.close()
    const daemon = await diskStore(dir)
    expect(daemon.get(`a`)).toBeUndefined()
    await daemon.close()
    const notes: Array<string> = []
    store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
    })
    expect(store.get(`a`)).toBeUndefined()
    store.put(`a`, variant(`2`, 1))
    await store.close()
    expect(notes).toEqual([])
    expect(
      storedUnits(dir).find((unit: { id: string }) => unit.id === `a`)
        ?.variants[0].inputs,
    ).toEqual([[`/pkg/a.ts`, `2`]])
  })

  test(`a cold store writes its units once they pass its pending limit, before the flush (CR-6)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const store = await coldStore(dir, { pendingLimit: 1 })
    store.put(`a`, variant(`1`, 1))
    expect(storedUnits(dir).map((unit: { id: string }) => unit.id)).toEqual([
      `a`,
    ])
    store.put(`b`, variant(`1`, 2))
    expect(
      storedUnits(dir)
        .map((unit: { id: string }) => unit.id)
        .sort(),
    ).toEqual([`a`, `b`])
    await store.close()
  })

  test(`a store error's text is one line in its note (CR-8)`, async () => {
    // Without node:sqlite a cold store is memory-only by design (D-A), so
    // this law has no store to hold there (review CR-9, CR-12 of #364).
    if (!hasSqlite) return
    const dir = scratch()
    const notes: Array<string> = []
    const store = await coldStore(dir, {
      note: (text: string) => {
        notes.push(text)
      },
      now: () => {
        throw new Error(`the clock\nis gone`)
      },
    })
    store.put(`a`, variant(`1`, 1))
    await store.flush()
    await store.close()
    expect(notes).toHaveLength(1)
    expect(notes[0]).not.toMatch(/[\n\r]/)
    expect(notes[0]).toContain(`the clock\\u000ais gone`)
  })

  test(`a reset's lock is refused while a live process holds the lock, listening or not (CR-2)`, async () => {
    const dir = scratch()
    mkdirSync(dir, { recursive: true })
    const lock = join(dir, `daemon.lock`)
    // This process is alive and listens on no socket: a daemon that took the
    // lock and has not listened yet.
    writeFileSync(lock, `${process.pid}:held-by-test`)
    const { takeLock } = await import(`../oracle-gaps/daemon.mjs`)
    expect(
      await takeLock(lock, socketOf(join(dir, `pkg`)), { refuseLive: true }),
    ).toBe(false)
    expect(readFileSync(lock, `utf8`)).toBe(`${process.pid}:held-by-test`)
  })
})
