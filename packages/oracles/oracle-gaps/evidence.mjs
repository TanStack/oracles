// The evidence store: units of evidence by identity (check.mjs).
//
// The daemon and a cold run keep their units in one SQLite database on disk
// (decision D1, 2026-12-04: a cold run uses the store too), so a daemon that
// restarts, and a repeated cold run, reuse what an earlier run computed. A cold
// run holds no unit in memory (`coldStore`): it serializes what it is given. A
// cold run with --no-store keeps nothing (`memoryStore`), which is the reference
// of incremental equals cold. The store is a cache over the evidence a check
// reports, never the record: a stored unit is used only while every input it
// recorded is unchanged.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { realPathOf, writeWhole } from './paths.mjs'
import { escapeControls } from './stream.mjs'
import { join } from 'node:path'

// A package's key: its real path, which names the repository checkout too.
const keyOf = (pkg) => createHash(`sha1`).update(pkg).digest(`hex`).slice(0, 12)
/**
 * The socket of a package's daemon. A Unix socket path must stay short, and
 * on Windows a socket is a named pipe, which has no file to remove.
 */
/** The OS temporary directory, by its real path (paths.mjs): a short name is expanded. */
const temporaryDirectory = () => realPathOf(tmpdir())
export const socketOf = (pkg) =>
  process.platform === `win32`
    ? `\\\\.\\pipe\\oracle-gaps-${keyOf(pkg)}`
    : join(temporaryDirectory(), `oracle-gaps-${keyOf(pkg)}.sock`)
/** Removes a daemon's socket file; a named pipe has none. */
export const removeSocket = (socket) => {
  if (process.platform !== `win32`) rmSync(socket, { force: true })
}
/**
 * A package's state: the daemon's lock, log, and evidence, the workspace
 * dependencies' one-file bundles, and the default output directories. It is
 * in the OS temp directory, which the OS cleans, keyed by the package, never
 * in the repository (maintainer decision, 2026-11-11) and never a shared
 * directory (the v20 freeze's namespacing decision). A state the OS removed
 * is a cold start.
 */
export const stateDirOf = (pkg) =>
  join(temporaryDirectory(), `oracle-gaps-${keyOf(pkg)}`)

// A run keeps a few versions, newest first, each under the inputs it read,
// as a build system keeps several verifying traces: an edit and its undo
// both find their evidence.
const VERSIONS = 4
const withVersion = (row, variant) =>
  [
    variant,
    ...(row?.variants ?? []).filter(
      (old) => JSON.stringify(old.inputs) !== JSON.stringify(variant.inputs),
    ),
  ].slice(0, VERSIONS)

/**
 * The store of a cold run with --no-store (decision D2, 2026-12-04). It keeps
 * no unit and reuses none: it is the reference of incremental equals cold,
 * which must compute every unit. The retention law observes this through the
 * entries' reachability (retention-hook.mjs), not through anything the store
 * reports. A cold run without --no-store uses `coldStore`.
 */
export function memoryStore() {
  return {
    get: () => undefined,
    put: () => {},
    flush: async () => {},
    close: async () => {},
  }
}

// SQLite, built into Node since 22.13 and 23.4 (`node:sqlite`), loaded only
// by the process that opens a store: a Node that still calls the module
// experimental prints a warning on stderr when it loads, and a run must write
// nothing on stderr but its own lines (the stream law), so the load is
// filtered (`quietly`). On a Node without it, a cold run runs without reuse
// and the daemon keeps its units in files instead (`fileStore`).
let sqliteModule
// The one warning Node 24.8 prints when `node:sqlite` loads (the CI pin). It is
// filtered for the load only; any other warning passes (decision D4, 2026-12-04).
const SQLITE_WARNING = /SQLite is an experimental feature/
// Whether a warning is that one: its type is ExperimentalWarning and its text
// is SQLite's, given as a string with a type (`emitWarning(text, type)`) or as
// an object whose name is its type. Its text alone is not enough.
const isSqliteWarning = (warning, rest) => {
  const text = typeof warning === `string` ? warning : warning?.message
  const type = typeof warning === `string` ? rest[0] : warning?.name
  const kind = typeof type === `object` && type !== null ? type.type : type
  return kind === `ExperimentalWarning` && SQLITE_WARNING.test(String(text))
}
/**
 * Runs `load` with the SQLite experimental warning filtered out, and every
 * other warning passed on; `emitWarning` is restored after it, on success or
 * a throw. Exported for the store's own test.
 */
export function quietly(load) {
  const emit = process.emitWarning
  process.emitWarning = function (warning, ...rest) {
    if (isSqliteWarning(warning, rest)) return
    return emit.call(this, warning, ...rest)
  }
  try {
    return load()
  } finally {
    process.emitWarning = emit
  }
}
const sqlite = () => {
  if (sqliteModule === undefined)
    sqliteModule = quietly(() => {
      try {
        return createRequire(import.meta.url)(`node:sqlite`)
      } catch {
        return null
      }
    })
  return sqliteModule
}
// How long a write waits for another process's write lock, so a daemon and a
// cold run that flush at once wait for each other instead of failing (D3).
const BUSY_MS = 5000
// How many characters of serialized units a cold run holds before it writes
// them (about 64 MB): a unit of a large oracle file is about 4 MB.
const PENDING_LIMIT = 32 * 1024 * 1024
// How long an unused unit is kept before a flush prunes it: a unit no check
// looked up for two weeks is from a CLI, config, or seed that has gone.
const KEEP_MS = 14 * 24 * 60 * 60_000

/**
 * The cache every backend shares: units by id, read from the backend when a
 * check first looks them up and kept in memory from then on, so a daemon that
 * starts reads nothing it is not asked for. `put` changes a unit in memory
 * and marks it; `flush` gives the backend the marked units and the units a
 * check reused since the last flush (found in memory or loaded), so the
 * backend can keep use times for pruning and write back a reused unit it no
 * longer holds; `close` flushes, then releases the backend whatever the
 * flush did, so a daemon that cannot write its last check still releases
 * its lock.
 */
function cachedStore({ load, save, release = () => {} }) {
  const rows = new Map()
  const dirty = new Set()
  const used = new Set()
  // A miss is not kept: the backend may gain the unit after it was looked for
  // (a cold run's write reaches a daemon's next lookup, R3).
  const read = (id) => {
    let row = rows.get(id)
    if (row === undefined) {
      row = load(id)
      if (row !== undefined) rows.set(id, row)
    }
    if (row) used.add(id)
    return row
  }
  return {
    get: read,
    put(id, variant) {
      rows.set(id, { id, variants: withVersion(read(id), variant) })
      dirty.add(id)
    },
    async flush() {
      if (dirty.size === 0 && used.size === 0) return
      save(
        [...dirty].map((id) => rows.get(id)),
        [...used].filter((id) => !dirty.has(id)).map((id) => rows.get(id)),
      )
      dirty.clear()
      used.clear()
    },
    async close() {
      try {
        await this.flush()
      } finally {
        release()
      }
    },
  }
}

/**
 * A stored row's versions, or undefined when the row is not a list of
 * versions that each name their inputs: a row this store did not write. It is
 * a miss, so the unit is computed again and its row replaced, and a check is
 * never given a unit it cannot read (review CR-5 of #364).
 */
const decodeVariants = (text) => {
  let variants
  try {
    variants = JSON.parse(text)
  } catch {
    return undefined
  }
  return Array.isArray(variants) &&
    variants.every(
      (variant) =>
        Array.isArray(variant?.inputs) && variant.inputs.every(Array.isArray),
    )
    ? variants
    : undefined
}

// SQLite's result codes for a file that is not a database, or is corrupt.
const NOT_A_DATABASE = [11, 26]

/**
 * Opens the database file with the store's pragmas and schema. The busy
 * timeout makes a write wait for another process's transaction (D3). It is
 * set by pragma, first: the constructor's `timeout` option came in Node 22.16
 * and 24.0, and an earlier Node with node:sqlite (22.13) ignores it (review
 * CR-3 of #364).
 */
function openStore(file) {
  const db = new (sqlite().DatabaseSync)(file)
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}`)
    // Set first: the write-ahead log's first write fixes a new file's
    // auto_vacuum at its value then (none), after which the vacuum step of
    // each flush would free nothing (review of #314, F2). So the pragma
    // comes before the journal mode and before the first table, and a
    // replaced or pruned unit's pages are returned to the file system.
    db.exec(`PRAGMA auto_vacuum = INCREMENTAL`)
    db.exec(`PRAGMA journal_mode = WAL`)
    db.exec(`PRAGMA synchronous = NORMAL`)
    db.exec(
      `CREATE TABLE IF NOT EXISTS units (id TEXT PRIMARY KEY, used_at INTEGER NOT NULL, variants TEXT NOT NULL)`,
    )
    db.exec(`CREATE INDEX IF NOT EXISTS units_used_at ON units (used_at)`)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

function statementsOf(db) {
  return {
    select: db.prepare(`SELECT variants FROM units WHERE id = ?`),
    upsert: db.prepare(
      `INSERT OR REPLACE INTO units (id, used_at, variants) VALUES (?, ?, ?)`,
    ),
    touch: db.prepare(`UPDATE units SET used_at = ? WHERE id = ?`),
    prune: db.prepare(`DELETE FROM units WHERE used_at < ?`),
  }
}

// Test-only (ORACLE_GAPS_TEST_PAUSE_RESET, a directory): a cold run that holds
// the reset grant for a corrupt store writes `paused` in the directory, then
// holds until `go` exists, so a test can start a daemon in the window (D-B,
// 2026-12-04). It fails loudly after 60 s, so a test that never releases it
// does not hang. Unset in normal use.
function pauseForTest() {
  const gate = process.env.ORACLE_GAPS_TEST_PAUSE_RESET
  if (gate === undefined) return
  writeFileSync(join(gate, `paused`), `x`)
  const wait = new Int32Array(new SharedArrayBuffer(4))
  for (let waited = 0; !existsSync(join(gate, `go`)); waited += 20) {
    if (waited >= 60_000)
      throw new Error(`ORACLE_GAPS_TEST_PAUSE_RESET was not released in 60 s`)
    Atomics.wait(wait, 0, 0, 20)
  }
}

/**
 * Removes a store's database file, with its journal files, and opens a new
 * one. It runs only under a grant that still holds: the lock a cold run took
 * before the reset (`takeResetLock`, daemon.mjs), re-checked here after any
 * wait, so no daemon can start in between (D-B, 2026-12-04). A daemon holds
 * the lock for its whole life, so its reset is always granted.
 */
function resetStore(file, grant) {
  if (!grant.held())
    throw new Error(`a live daemon took the store, so it is not reset`)
  for (const suffix of [``, `-wal`, `-shm`])
    rmSync(`${file}${suffix}`, { force: true })
  return openStore(file)
}

// A daemon's grant: it holds the package's lock while it lives.
const DAEMON_GRANT = { held: () => true, release: () => {} }

/**
 * Opens a daemon's store. A file that is no database is started again, as a
 * daemon has always started a corrupt store over.
 */
function openDaemonStore(file) {
  try {
    return openStore(file)
  } catch (error) {
    if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
    return resetStore(file, DAEMON_GRANT)
  }
}

/**
 * Runs one flush in one transaction: `body` writes, then COMMIT. A failed
 * body is rolled back and its error thrown. The pages the write freed go back
 * to the file system after the commit, best effort: a vacuum that fails then
 * does not un-write the flush, which is already on disk (R10.2).
 */
function transact(db, body) {
  db.exec(`BEGIN`)
  try {
    body()
    db.exec(`COMMIT`)
  } catch (error) {
    try {
      db.exec(`ROLLBACK`)
    } catch {
      // A transaction that did not begin cannot roll back; the error says why.
    }
    throw error
  }
  try {
    db.exec(`PRAGMA incremental_vacuum`)
  } catch {
    // The next flush's vacuum frees these pages.
  }
}

/**
 * The store of a cold check (decisions D1 to D5, 2026-12-04), in the same file
 * the daemon uses. It differs from `diskStore` in three ways. It holds no unit
 * object: `put` keeps the unit's versions as a serialized string until the
 * flush, or until what it keeps passes `pendingLimit` characters, when it
 * writes them at once, and `get` reads the row again, so no object the check gave the store
 * is reachable after its call (the retention law). It resets a corrupt store
 * only under `resetGrant`, which the caller grants by taking the package's
 * lock (a live daemon refuses it). Any other store error leaves this run
 * without reuse: the run is told once, through `note`, and its results are
 * unaffected. A store that is not written loses only reuse, never a result.
 * Without `node:sqlite` the run is memory-only and silent (D-A, 2026-12-04):
 * the platform has no store, and that is not a failure.
 */
export async function coldStore(
  dir,
  {
    keepMs = KEEP_MS,
    now = Date.now,
    pendingLimit = PENDING_LIMIT,
    note = /** @type {(text: string) => void} */ (() => {}),
    // Grants a reset: an async function that returns a grant (`held`, and
    // `release`) or undefined when a live daemon holds the store.
    resetGrant = /** @type {() => Promise<any>} */ (async () => undefined),
  } = {},
) {
  if (!sqlite()) return memoryStore()
  // The serialized variants of each unit written since the flush (a string,
  // never the object), and their length in all.
  const pending = new Map()
  let pendingLength = 0
  const used = new Set()
  let db = null
  let statements = null
  let failed = false
  const fail = (error) => {
    if (failed) return
    failed = true
    const handle = db
    db = null
    statements = null
    pending.clear()
    pendingLength = 0
    used.clear()
    // The handle is released whatever the failure, so a failed store leaves no
    // file open.
    try {
      handle?.close()
    } catch {
      // A handle that cannot close is released with the process.
    }
    // One stream line, whatever the error's text holds (review CR-8 of #364).
    note(
      `the evidence store is not used by this check, and it runs without reuse: ${escapeControls(String(error?.message ?? error))}`,
    )
  }
  try {
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `evidence.sqlite`)
    try {
      db = openStore(file)
    } catch (error) {
      if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
      // A corrupt store: it is started again only under a grant, which a live
      // daemon refuses (D3, corrected 2026-12-04). Recovery is not a failure,
      // so no note is written for it.
      const grant = await resetGrant()
      if (grant === undefined)
        throw new Error(
          `the file is not a database, and a live daemon holds the package's lock, so it is not reset`,
        )
      try {
        pauseForTest()
        // Another run may have started the store again before this grant (a
        // cold run's reset, or a daemon's): a file that opens now is kept, and
        // only a file still corrupt is removed (review CR-4 of #364).
        try {
          db = openStore(file)
        } catch (error) {
          if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
          db = resetStore(file, grant)
        }
      } finally {
        grant.release()
      }
    }
    statements = statementsOf(db)
  } catch (error) {
    fail(error)
  }
  const read = (id) => {
    const row = pending.get(id)
    if (row !== undefined) return { id, variants: JSON.parse(row) }
    if (statements === null) return undefined
    try {
      const found = statements.select.get(id)
      const variants =
        found === undefined ? undefined : decodeVariants(found.variants)
      if (variants === undefined) return undefined
      used.add(id)
      return { id, variants }
    } catch (error) {
      fail(error)
      return undefined
    }
  }
  // Writes what is pending in one transaction and forgets it, or fails the
  // store (a note), so no write error reaches the check.
  const write = () => {
    try {
      if (statements !== null && (pending.size > 0 || used.size > 0)) {
        const at = now()
        transact(db, () => {
          for (const [id, row] of pending) statements.upsert.run(id, at, row)
          for (const id of used)
            if (!pending.has(id)) statements.touch.run(at, id)
          statements.prune.run(at - keepMs)
        })
      }
    } catch (error) {
      fail(error)
    }
    pending.clear()
    pendingLength = 0
    used.clear()
  }
  return {
    get: read,
    put(id, variant) {
      if (statements === null) return
      // A variant that cannot be serialized (a BigInt) is the store's failure,
      // noted at once like the others, and the check's results stand (D5).
      let row
      try {
        row = JSON.stringify(withVersion(read(id), variant))
      } catch (error) {
        fail(error)
        return
      }
      if (statements === null) return
      pendingLength += row.length - (pending.get(id)?.length ?? 0)
      pending.set(id, row)
      // What a cold run holds before its flush is bounded, not the suite's
      // whole evidence: past the limit it is written at once (review CR-6 of
      // #364).
      if (pendingLength > pendingLimit) write()
    },
    async flush() {
      write()
    },
    async close() {
      try {
        await this.flush()
      } finally {
        try {
          db?.close()
        } catch {
          // A handle that cannot close is released with the process.
        }
        db = null
        statements = null
      }
    },
  }
}

/**
 * A store in `<dir>/evidence.sqlite`: one row per unit id, holding when a
 * check last used it and its versions as JSON. One JSON file for the whole
 * store failed once it passed V8's string limit of about 512 MB, which a
 * package with one large oracle file reaches in two checks (issue #179): a
 * unit keeps every capture row of its run, about 4 MB for a file of 800
 * tests. A flush is one transaction: the changed units, the use times of the
 * reused ones, the deletion of every unit no check used for `keepMs`, and a
 * vacuum of the pages they freed, so the store does not grow without bound.
 * The store is a cache, never the record: a file that is not a database, or
 * is corrupt, is removed and started again, when the store opens and when a
 * flush finds it so, and a state directory the OS cleaned while the store was
 * open is made again at the next flush (an open handle would otherwise write
 * to an unlinked file). Any other error is the environment's and is thrown.
 * The earlier single file, `evidence.json`, is removed when found: its units
 * were keyed by a CLI whose code this change replaced, so none would be
 * reused. Without `node:sqlite`, the store is one JSON file per unit with the
 * same retention (`fileStore`). A daemon's store holds its units in memory
 * (`cachedStore`) until a flush: a lost version (a cold run's and the
 * daemon's flushes of one unit) costs reuse only, never a result, since every
 * lookup rechecks the inputs (D-D, 2026-12-04). `keepMs` and `now` are knobs
 * for the store's own test.
 */
export async function diskStore(
  dir,
  { keepMs = KEEP_MS, now = Date.now } = {},
) {
  mkdirSync(dir, { recursive: true })
  rmSync(join(dir, `evidence.json`), { force: true })
  if (!sqlite()) return fileStore(dir, { keepMs, now })
  const file = join(dir, `evidence.sqlite`)
  let db = openDaemonStore(file)
  let statements = statementsOf(db)
  // The store's files are removed and the store is started again, keeping
  // the handle's statements current.
  const reset = () => {
    try {
      db.close()
    } catch {
      // A handle over a file that is no database may not close; the file
      // goes anyway.
    }
    db = resetStore(file, DAEMON_GRANT)
    statements = statementsOf(db)
  }
  const write = (changed, reused) => {
    const at = now()
    transact(db, () => {
      for (const row of changed)
        statements.upsert.run(row.id, at, JSON.stringify(row.variants))
      // A reused unit whose row is gone (pruned while unused in memory, or
      // a store made again) is written back, so a restart finds it.
      for (const row of reused)
        if (statements.touch.run(at, row.id).changes === 0)
          statements.upsert.run(row.id, at, JSON.stringify(row.variants))
      statements.prune.run(at - keepMs)
    })
  }
  return cachedStore({
    load(id) {
      try {
        const found = statements.select.get(id)
        const variants =
          found === undefined ? undefined : decodeVariants(found.variants)
        return variants === undefined ? undefined : { id, variants }
      } catch {
        return undefined
      }
    },
    save(changed, reused) {
      if (!existsSync(file)) {
        // The old handle closes once the new store is open, so a directory
        // that cannot be made again leaves a store that the next flush retries.
        const previous = db
        mkdirSync(dir, { recursive: true })
        db = openDaemonStore(file)
        statements = statementsOf(db)
        previous.close()
      }
      try {
        write(changed, reused)
      } catch (error) {
        // A store that is no database any more (overwritten, or corrupt)
        // while this store holds it is removed and started again, and the
        // flush is made once more into the new file: the store is a cache,
        // and the units in memory come back to it as later checks reuse
        // them. Any other error (a full disk) is the environment's and is
        // thrown; the units stay marked, so the next flush retries them.
        if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
        reset()
        write(changed, reused)
      }
    },
    release: () => db.close(),
  })
}

/** A unit file's row, or undefined for one that is missing or does not parse. */
const readUnit = (path) => {
  try {
    return JSON.parse(readFileSync(path, `utf8`))
  } catch {
    return undefined
  }
}

/**
 * The store on a Node without `node:sqlite`: one file per unit id under
 * `<dir>/evidence/`, each holding the id's versions and written whole
 * (paths.mjs). A file's modification time is when a check last wrote or
 * reused its unit, set by the store's clock, and a flush removes every file
 * older than `keepMs`, so this store keeps the same two-week retention as
 * the database. Exported for the store's own test; the daemon opens
 * `diskStore`.
 */
export function fileStore(dir, { keepMs = KEEP_MS, now = Date.now } = {}) {
  const units = join(dir, `evidence`)
  mkdirSync(units, { recursive: true })
  const fileOf = (id) => join(units, `${id}.json`)
  const touch = (path, at) => {
    try {
      utimesSync(path, new Date(at), new Date(at))
    } catch {
      // Removed meanwhile: a cache miss.
    }
  }
  return cachedStore({
    load: (id) => readUnit(fileOf(id)),
    save(changed, reused) {
      // The OS may have cleaned the temp directory that holds the store.
      mkdirSync(units, { recursive: true })
      const at = now()
      for (const row of changed) {
        writeWhole(fileOf(row.id), JSON.stringify(row))
        touch(fileOf(row.id), at)
      }
      // A reused unit whose file is gone is written back, as the database
      // backend writes back a reused unit whose row is gone.
      for (const row of reused) {
        if (!existsSync(fileOf(row.id)))
          writeWhole(fileOf(row.id), JSON.stringify(row))
        touch(fileOf(row.id), at)
      }
      for (const name of readdirSync(units)) {
        if (!name.endsWith(`.json`)) continue
        let stat
        try {
          stat = statSync(join(units, name))
        } catch {
          continue
        }
        if (stat.mtimeMs < at - keepMs)
          rmSync(join(units, name), { force: true })
      }
    },
  })
}

/**
 * Every unit a package's store holds, for the CLI's own oracle: the rows of
 * `<dir>/evidence.sqlite`, or the files of `<dir>/evidence/` that parse. A
 * store that was never written is empty.
 */
export function storedUnits(dir) {
  const file = join(dir, `evidence.sqlite`)
  if (sqlite() && existsSync(file)) {
    const db = new (sqlite().DatabaseSync)(file, { readOnly: true })
    try {
      return db
        .prepare(`SELECT id, variants FROM units`)
        .all()
        .map(({ id, variants }) => ({ id, variants: JSON.parse(variants) }))
    } finally {
      db.close()
    }
  }
  const units = join(dir, `evidence`)
  if (!existsSync(units)) return []
  return readdirSync(units)
    .filter((name) => name.endsWith(`.json`))
    .flatMap((name) => readUnit(join(units, name)) ?? [])
}
