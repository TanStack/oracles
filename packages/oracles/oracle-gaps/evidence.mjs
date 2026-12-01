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
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { realPathOf } from './paths.mjs'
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

// SQLite, built into Node since 22.13 and 23.4 (`node:sqlite`). On an older
// Node the daemon keeps its units in files instead (`fileStore`).
let sqlite
try {
  sqlite = await import(`node:sqlite`)
} catch {
  sqlite = undefined
}
// How long an unused unit is kept before a flush prunes it: a unit no check
// looked up for two weeks is from a CLI, config, or seed that has gone.
const KEEP_MS = 14 * 24 * 60 * 60_000

/**
 * A store in `<dir>/evidence.sqlite`: one row per unit id, holding the id's
 * versions as JSON and when a check last used it. One JSON file for the
 * whole store failed once it passed V8's string limit of about 512 MB,
 * which a package with one large oracle file reaches in two checks (issue
 * #179): a unit keeps every capture row of its run, about 4 MB for a file of
 * 800 tests. A unit is read when a check first looks it up and kept in
 * memory from then on, so a daemon that starts reads nothing it is not
 * asked for. `put` changes a unit in memory and marks it; `flush` writes the
 * marked units and the use times in one transaction, and prunes the units
 * no check used for KEEP_MS, so the store does not grow without bound. The
 * daemon flushes after each check and on close. A database that does not
 * open (a store the OS cleaned half-way) is removed and started again: the
 * store is a cache, never the record. The earlier single file,
 * `evidence.json`, is removed when found: its units were keyed by a CLI
 * whose code this change replaced, so none would be reused. Without
 * `node:sqlite`, the store is one JSON file per unit (`fileStore`).
 */
export async function diskStore(dir) {
  mkdirSync(dir, { recursive: true })
  rmSync(join(dir, `evidence.json`), { force: true })
  if (!sqlite) return fileStore(dir)
  const file = join(dir, `evidence.sqlite`)
  const open = () => {
    const db = new sqlite.DatabaseSync(file)
    db.exec(`PRAGMA journal_mode = WAL`)
    db.exec(`PRAGMA synchronous = NORMAL`)
    db.exec(
      `CREATE TABLE IF NOT EXISTS units (id TEXT PRIMARY KEY, variants TEXT NOT NULL, used_at INTEGER NOT NULL)`,
    )
    return db
  }
  let db
  try {
    db = open()
  } catch {
    for (const suffix of [``, `-wal`, `-shm`])
      rmSync(`${file}${suffix}`, { force: true })
    db = open()
  }
  const select = db.prepare(`SELECT variants FROM units WHERE id = ?`)
  const upsert = db.prepare(
    `INSERT INTO units (id, variants, used_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET variants = excluded.variants, used_at = excluded.used_at`,
  )
  const touch = db.prepare(`UPDATE units SET used_at = ? WHERE id = ?`)
  const prune = db.prepare(`DELETE FROM units WHERE used_at < ?`)
  const rows = new Map()
  const dirty = new Set()
  // The ids a check looked up and found, whose use time the flush records.
  const used = new Set()
  const read = (id) => {
    if (rows.has(id)) return rows.get(id)
    let row
    try {
      const found = select.get(id)
      row =
        found === undefined
          ? undefined
          : { id, variants: JSON.parse(found.variants) }
    } catch {
      row = undefined
    }
    rows.set(id, row)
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
      const now = Date.now()
      db.exec(`BEGIN`)
      try {
        for (const id of dirty)
          upsert.run(id, JSON.stringify(rows.get(id).variants), now)
        for (const id of used) if (!dirty.has(id)) touch.run(now, id)
        prune.run(now - KEEP_MS)
        db.exec(`COMMIT`)
      } catch (error) {
        db.exec(`ROLLBACK`)
        throw error
      }
      dirty.clear()
      used.clear()
    },
    async close() {
      await this.flush()
      db.close()
    },
  }
}

/**
 * The store on a Node without `node:sqlite`: one file per unit id under
 * `<dir>/evidence/`, each holding the id's versions, read on first lookup
 * and written whole, through a temporary file and a rename, when marked.
 */
function fileStore(dir) {
  const units = join(dir, `evidence`)
  mkdirSync(units, { recursive: true })
  const fileOf = (id) => join(units, `${id}.json`)
  const rows = new Map()
  const dirty = new Set()
  const read = (id) => {
    if (rows.has(id)) return rows.get(id)
    let row
    try {
      row = JSON.parse(readFileSync(fileOf(id), `utf8`))
    } catch {
      row = undefined
    }
    rows.set(id, row)
    return row
  }
  return {
    get: read,
    put(id, variant) {
      rows.set(id, { id, variants: withVersion(read(id), variant) })
      dirty.add(id)
    },
    async flush() {
      if (dirty.size === 0) return
      // The OS may have cleaned the temp directory that holds the store.
      mkdirSync(units, { recursive: true })
      for (const id of dirty) {
        const temporary = `${fileOf(id)}.${process.pid}.tmp`
        writeFileSync(temporary, JSON.stringify(rows.get(id)))
        renameSync(temporary, fileOf(id))
      }
      dirty.clear()
    },
    async close() {
      await this.flush()
    },
  }
}

/**
 * Every unit a package's store holds, for the CLI's own oracle: the rows of
 * `<dir>/evidence.sqlite`, or the files of `<dir>/evidence/` that parse. A
 * store that was never written is empty.
 */
export function storedUnits(dir) {
  const file = join(dir, `evidence.sqlite`)
  if (sqlite && existsSync(file)) {
    const db = new sqlite.DatabaseSync(file, { readOnly: true })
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
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(units, name), `utf8`))]
      } catch {
        return []
      }
    })
}
