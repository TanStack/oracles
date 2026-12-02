// The evidence store: units of evidence by identity (check.mjs).
//
// A cold run keeps its units in memory and drops them. The daemon keeps them
// in a SQLite database on disk, so a daemon that restarts reuses what an
// earlier one ran. The store is a cache over the evidence a check reports, never the
// record: a stored unit is used only while every input it recorded is
// unchanged.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { realPathOf, writeWhole } from './paths.mjs'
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
 * The store of a cold check. It keeps no unit: a cold run serves no lookup
 * (its evidence reports `reused` 0 on every klona run measured), so a unit
 * kept for reuse would only be retained, per mutant copy, for the whole run.
 * The retention law observes this through the entries' reachability
 * (retention-hook.mjs), not through anything the store reports.
 */
export function memoryStore() {
  return { get: () => undefined, put: () => {} }
}

// SQLite, built into Node since 22.13 and 23.4 (`node:sqlite`), loaded only
// by the process that opens a store: a Node that still calls the module
// experimental prints a warning on stderr when it loads, and a cold run,
// which opens no store, must write nothing on stderr but its own lines (the
// stream law). On a Node without it, the daemon keeps its units in files
// instead (`fileStore`).
let sqliteModule
const sqlite = () => {
  if (sqliteModule === undefined)
    try {
      sqliteModule = createRequire(import.meta.url)(`node:sqlite`)
    } catch {
      sqliteModule = null
    }
  return sqliteModule
}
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
  const read = (id) => {
    if (!rows.has(id)) rows.set(id, load(id))
    const row = rows.get(id)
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
 * A store in `<dir>/evidence.sqlite`: one row per unit id, holding when a
 * check last used it and its versions as JSON. One JSON file for the whole
 * store failed once it passed V8's string limit of about 512 MB, which a
 * package with one large oracle file reaches in two checks (issue #179): a
 * unit keeps every capture row of its run, about 4 MB for a file of 800
 * tests. A flush is one transaction: the changed units, the use times of the
 * reused ones, the deletion of every unit no check used for `keepMs`, and a
 * vacuum of the pages they freed, so the store does not grow without bound. The store is a cache, never the
 * record: a file that is not a database, or is corrupt, is removed and
 * started again, when the store opens and when a flush finds it so, and a
 * state directory the OS cleaned while the store was open is made again at
 * the next flush (an open handle would otherwise write to an unlinked file).
 * Any other error is the environment's and is thrown.
 * The earlier single file, `evidence.json`, is removed when found: its units
 * were keyed by a CLI whose code this change replaced, so none would be
 * reused. Without `node:sqlite`, the store is one JSON file per unit with
 * the same retention (`fileStore`). `keepMs` and `now` are knobs for the
 * store's own test.
 */
export async function diskStore(
  dir,
  { keepMs = KEEP_MS, now = Date.now } = {},
) {
  mkdirSync(dir, { recursive: true })
  rmSync(join(dir, `evidence.json`), { force: true })
  if (!sqlite()) return fileStore(dir, { keepMs, now })
  const file = join(dir, `evidence.sqlite`)
  // SQLite's result codes for a file that is not a database, or is corrupt.
  const NOT_A_DATABASE = [11, 26]
  const open = () => {
    const db = new (sqlite().DatabaseSync)(file)
    try {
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
  let db
  let statements
  const start = () => {
    try {
      db = open()
    } catch (error) {
      if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
      for (const suffix of [``, `-wal`, `-shm`])
        rmSync(`${file}${suffix}`, { force: true })
      db = open()
    }
    statements = {
      select: db.prepare(`SELECT variants FROM units WHERE id = ?`),
      upsert: db.prepare(
        `INSERT OR REPLACE INTO units (id, used_at, variants) VALUES (?, ?, ?)`,
      ),
      touch: db.prepare(`UPDATE units SET used_at = ? WHERE id = ?`),
      prune: db.prepare(`DELETE FROM units WHERE used_at < ?`),
    }
  }
  start()
  // The store's files are removed and the store is started again, keeping
  // the handle's statements current.
  const reset = () => {
    try {
      db.close()
    } catch {
      // A handle over a file that is no database may not close; the file
      // goes anyway.
    }
    for (const suffix of [``, `-wal`, `-shm`])
      rmSync(`${file}${suffix}`, { force: true })
    start()
  }
  const write = (changed, reused) => {
    const at = now()
    db.exec(`BEGIN`)
    try {
      for (const row of changed)
        statements.upsert.run(row.id, at, JSON.stringify(row.variants))
      // A reused unit whose row is gone (pruned while unused in memory, or
      // a store made again) is written back, so a restart finds it.
      for (const row of reused)
        if (statements.touch.run(at, row.id).changes === 0)
          statements.upsert.run(row.id, at, JSON.stringify(row.variants))
      statements.prune.run(at - keepMs)
      db.exec(`COMMIT`)
    } catch (error) {
      try {
        db.exec(`ROLLBACK`)
      } catch {
        // A store that is no database cannot roll back either; the error
        // below says what it is.
      }
      throw error
    }
    // The pages that replaced and pruned units left free go back to the
    // file system, so the store does not grow with every check.
    db.exec(`PRAGMA incremental_vacuum`)
  }
  return cachedStore({
    load(id) {
      try {
        const found = statements.select.get(id)
        return found === undefined
          ? undefined
          : { id, variants: JSON.parse(found.variants) }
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
        start()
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
