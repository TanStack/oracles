// The evidence store: units of evidence by identity (check.mjs).
//
// The daemon and a cold run keep their units in one SQLite database on disk
// (decision D1, 2026-12-04: a cold run uses the store too), so a daemon that
// restarts, and a repeated cold run, reuse what an earlier run computed. The
// store is the repository's and the package's, not the checkout's (the store
// law, decision by Kyle Mathews, 2026-12-21, `storeDirOf`): its text names
// paths relative to their roots (`codecOf`), so a second worktree or a fresh
// clone reuses it. A cold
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
import { homedir, tmpdir } from 'node:os'
import { dirname, join, posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import { realPathOf, writeWhole } from './paths.mjs'
import { pathCodec, repositoryOf, storeKeyOf } from './portable.mjs'
import { escapeControls } from './stream.mjs'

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

/**
 * The user's cache directory: `XDG_CACHE_HOME`, else `~/.cache`, and on
 * win32 `LOCALAPPDATA`. Unlike the OS temp directory, it survives a reboot.
 */
export const cacheDirectoryOf = ({
  env = globalThis.__oracleGapsEnv ?? process.env,
  platform = process.platform,
  home = homedir(),
} = {}) => {
  const paths = platform === `win32` ? win32 : posix
  if (platform === `win32` && env.LOCALAPPDATA) return env.LOCALAPPDATA
  if (env.XDG_CACHE_HOME && paths.isAbsolute(env.XDG_CACHE_HOME))
    return env.XDG_CACHE_HOME
  return paths.join(home, `.cache`)
}

/**
 * A package's evidence store: its own directory in the user's cache
 * (`cacheDirectoryOf`), `oracle-gaps/store/<key>`, keyed by the package's
 * repository and its path in it, not by the checkout's location (the store
 * law, decision by Kyle Mathews, 2026-12-21, portable.mjs). So every checkout
 * of one repository on a machine, a second worktree or a fresh clone, shares
 * one store, while each keeps its own daemon state (`stateDirOf`). It is in
 * the cache, not the temp directory, so the store outlives a reboot and the
 * OS's temp cleaning (decision by Kyle Mathews, 2026-12-22: ".cache sounds
 * better for more permanent reuses"); the store prunes a unit no check used
 * for two weeks, so it does not grow without bound.
 */
export const storeDirOf = (pkg) => join(storesDirectory(), storeKeyOf(pkg))
const storesDirectory = () => join(cacheDirectoryOf(), `oracle-gaps`, `store`)

/**
 * The newest modification time of a path's files, at any depth: a store
 * without node:sqlite keeps its units under `evidence/`, and reusing a unit
 * touches its file, which leaves the directory's time as it was.
 */
const newestIn = (at) => {
  const stat = statSync(at)
  return stat.isDirectory()
    ? Math.max(
        stat.mtimeMs,
        ...readdirSync(at).map((name) => newestIn(join(at, name))),
      )
    : stat.mtimeMs
}

/**
 * Removes each store in the user's cache that no process wrote for `keepMs`
 * (its files' newest modification time, at any depth), as each store prunes its units: a
 * package outside git has a store of its own path, which no later check of
 * another checkout opens again, and the cache is not cleaned by the OS.
 * Best effort: a store in use on win32 stays to a later sweep.
 */
export function pruneIdleStores({
  keepMs = KEEP_MS,
  now = Date.now(),
  root = storesDirectory(),
} = {}) {
  let names
  try {
    names = readdirSync(root)
  } catch {
    return
  }
  for (const name of names) {
    const dir = join(root, name)
    let newest
    try {
      newest = newestIn(dir)
    } catch {
      continue
    }
    if (newest < now - keepMs)
      try {
        rmSync(dir, { recursive: true })
      } catch {
        // In use: a later sweep removes it.
      }
  }
}

// This CLI's package directory, a root of the stored text (`codecOf`).
const cliRoot = () =>
  realPathOf(join(dirname(fileURLToPath(import.meta.url)), `..`))

/**
 * The codec of a package's stored text (portable.mjs `pathCodec`): a path
 * under the repository, this CLI's package, or the package's state directory
 * (its workspace bundles) is stored relative to it, and read back under the
 * current checkout's.
 */
export const rootsOf = (pkg) => [
  [repositoryOf(pkg).root, `repo`],
  [cliRoot(), `cli`],
  [stateDirOf(pkg), `state`],
]
export const codecOf = (pkg) => pathCodec(rootsOf(pkg))
const plainCodec = { encode: (text) => text, decode: (text) => text }

const LEGACY_STORE = [
  `evidence.json`,
  `evidence.sqlite`,
  `evidence.sqlite-wal`,
  `evidence.sqlite-shm`,
  `evidence`,
]

/**
 * The store files that a CLI before the store law kept in the package's
 * state directory: removed once nothing wrote any of them for an hour
 * (`STALE_MS`), since their units were keyed by absolute paths that no unit
 * of this CLI names; a fresher one may be held by a running check of the
 * earlier CLI (the point of D-B). Best effort.
 */
export function removeLegacyStore(pkg, { now = Date.now() } = {}) {
  const dir = stateDirOf(pkg)
  const newest = Math.max(
    0,
    ...LEGACY_STORE.map((name) => {
      try {
        return newestIn(join(dir, name))
      } catch {
        return 0
      }
    }),
  )
  if (newest > now - STALE_MS) return
  for (const name of LEGACY_STORE)
    try {
      rmSync(join(dir, name), { recursive: true })
    } catch {
      // Absent, or in use (win32): the OS cleans it with the temp directory.
    }
}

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

// The store's generations (the store law's shared store, 2026-12-22). Every
// checkout of a repository, each with its own daemon, and every cold run share
// one store directory, so no one process can hold it alone, and a corrupt
// file cannot be removed under the others (the point of D-B, 2026-12-04).
// Instead a process that finds a file is no database marks it
// (`evidence-<n>.corrupt`), and the current file is the first one, at or
// after the number `current` names (0 when absent), that is not marked:
// `evidence-<n>.sqlite`, or `evidence.sqlite` for 0. So a file's name is
// never used twice, and no writer moves the store back. Each process reads `current` when it
// opens the store and at each flush, and moves to the current file. A file
// older than the current one is removed once no process has written it for
// an hour (`STALE_MS`), so it is never removed under its writer. A process
// sets aside every damaged file it meets, with no limit, and then prints how
// many the store holds (decision by Kyle Mathews, 2026-12-22: "just keep
// trying but list how many damaged files have accumulated so I'll know to
// investigate — after 3 say 'you should investigate what's wrong'").
const STALE_MS = 60 * 60_000
// The first generation keeps the name the store has always had.
const generationFile = (dir, n) =>
  join(dir, n === 0 ? `evidence.sqlite` : `evidence-${n}.sqlite`)

/**
 * The store's current generation: the first one at or after the whole number
 * `current` names (0 for a store that names none, or a `current` damaged
 * outside the CLI: decision by Kyle Mathews, 2026-12-22) that is not marked.
 * A marked generation is never current, so a process that names an older
 * number (it read `current` before another retired a file) moves no one
 * back. The number found is named in `current` again, before an open prunes
 * the marks it skipped.
 */
export function currentGeneration(dir) {
  let named
  try {
    const n = Number(readFileSync(join(dir, `current`), `utf8`))
    named = Number.isSafeInteger(n) ? Math.max(n, 0) : 0
  } catch {
    named = 0
  }
  let n = named
  while (existsSync(join(dir, `evidence-${n}.corrupt`))) {
    n += 1
    if (!Number.isSafeInteger(n))
      throw new Error(`the evidence store has no generation number left`)
  }
  if (n > named) writeWhole(join(dir, `current`), `${n}\n`)
  return n
}

/** Marks generation `n` damaged: no process takes it as current again. */
export function retireGeneration(dir, n) {
  writeFileSync(join(dir, `evidence-${n}.corrupt`), ``)
}

/** The line a run prints when it set a damaged file aside. */
export const damagedLine = (count) =>
  `the evidence store holds damaged files set aside: ${count}${count > 3 ? `; you should investigate what's wrong` : ``}`

/**
 * Removes each generation older than `current` whose files no process wrote
 * for `STALE_MS` before `now`. A file still open on win32 stays to a later
 * open.
 */
function pruneGenerations(dir, current, now) {
  const files = new Map()
  for (const name of readdirSync(dir)) {
    const match =
      /^evidence(?:-(\d+))?\.(?:sqlite(?:-wal|-shm)?|corrupt)$/.exec(name)
    const n = Number(match?.[1] ?? 0)
    if (!match || n >= current) continue
    files.set(n, [...(files.get(n) ?? []), join(dir, name)])
  }
  for (const list of files.values()) {
    if (list.some((file) => statSync(file).mtimeMs > now - STALE_MS)) continue
    // The mark stays: no process takes the generation as current again,
    // also one that names an older number later.
    for (const file of list)
      if (!file.endsWith(`.corrupt`))
        try {
          rmSync(file)
        } catch {
          // Open on win32, or a directory: a later open removes what it can.
        }
  }
}

/**
 * Opens the store's current file, setting aside each generation that is no
 * database, with no limit: each one names a new file, and a new file is a
 * database. A run that set one aside (`setAside`, also one it set aside
 * before this open) is told how many the store holds, through `note`. Any
 * other error is thrown. Returns the handle and its generation.
 */
function openCurrent(dir, { now, note, setAside = 0 }) {
  let aside = setAside
  try {
    for (;;) {
      const generation = currentGeneration(dir)
      // Before the open, which writes the current generation's log: what is
      // stale is what no process wrote, the current file included.
      try {
        pruneGenerations(dir, generation, now())
      } catch {
        // Best effort: a file another process removed first; a later open
        // prunes again.
      }
      try {
        return { db: openStore(generationFile(dir, generation)), generation }
      } catch (error) {
        if (!NOT_A_DATABASE.includes(error.errcode)) throw error
        retireGeneration(dir, generation)
        aside += 1
      }
    }
  } finally {
    // The damaged files the store still holds: each mark whose file is
    // there.
    if (aside > 0)
      note(
        damagedLine(
          readdirSync(dir).filter((name) => {
            const n = /^evidence-(\d+)\.corrupt$/.exec(name)?.[1]
            return n !== undefined && existsSync(generationFile(dir, Number(n)))
          }).length,
        ),
      )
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

// The note of a run whose store is not used: one stream line, whatever the
// error's text holds (review CR-8 of #364).
const withoutReuse = (error) =>
  `the evidence store is not used by this check, and it runs without reuse: ${escapeControls(String(error?.message ?? error))}`

/**
 * The store of a cold check (decisions D1 to D5, 2026-12-04), in the store
 * the daemons use. It differs from `diskStore` in two ways. It holds no unit
 * object: `put` keeps the unit's versions as a serialized string until the
 * flush, or until what it keeps passes `pendingLimit` characters, when it
 * writes them at once, and `get` reads the row again, so no object the check
 * gave the store is reachable after its call (the retention law). And a store
 * error other than a corrupt file leaves this run without reuse: the run is
 * told once, through `note`, and its results are unaffected. A store that is
 * not written loses only reuse, never a result. A corrupt file is retired and
 * the next generation opened (`openCurrent`), at the open and at a flush, which
 * is no failure: the note tells only how many damaged files the store holds
 * (`damagedLine`). Without `node:sqlite` the run is
 * memory-only and silent (D-A, 2026-12-04): the platform has no store, and that
 * is not a failure. `codec` maps the text a check holds to the stored text
 * (`codecOf`).
 */
export async function coldStore(
  dir,
  {
    keepMs = KEEP_MS,
    now = Date.now,
    pendingLimit = PENDING_LIMIT,
    note = /** @type {(text: string) => void} */ (() => {}),
    codec = plainCodec,
  } = {},
) {
  if (!sqlite()) return memoryStore()
  // The serialized variants of each unit written since the flush (stored text,
  // never the object), and their length in all.
  const pending = new Map()
  let pendingLength = 0
  const used = new Set()
  let db = null
  let generation = 0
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
    note(withoutReuse(error))
  }
  // Opens the current generation, closing the handle before it; `setAside`
  // counts a damaged file this run set aside first.
  const reopen = (setAside = 0) => {
    const previous = db
    db = null
    statements = null
    try {
      previous?.close()
    } catch {
      // A handle over a file that is no database may not close.
    }
    mkdirSync(dir, { recursive: true })
    ;({ db, generation } = openCurrent(dir, { now, note, setAside }))
    statements = statementsOf(db)
  }
  try {
    reopen()
  } catch (error) {
    fail(error)
  }
  const read = (id) => {
    const row = pending.get(id)
    if (row !== undefined)
      return { id, variants: JSON.parse(codec.decode(row)) }
    if (statements === null) return undefined
    try {
      const found = statements.select.get(id)
      const variants =
        found === undefined
          ? undefined
          : decodeVariants(codec.decode(found.variants))
      if (variants === undefined) return undefined
      used.add(id)
      return { id, variants }
    } catch (error) {
      // A file that became no database is retired; this lookup is a miss.
      if (NOT_A_DATABASE.includes(error?.errcode))
        try {
          retireGeneration(dir, generation)
          reopen(1)
          return undefined
        } catch (next) {
          fail(next)
          return undefined
        }
      fail(error)
      return undefined
    }
  }
  const writeNow = () => {
    const at = now()
    transact(db, () => {
      for (const [id, row] of pending) statements.upsert.run(id, at, row)
      for (const id of used) if (!pending.has(id)) statements.touch.run(at, id)
      statements.prune.run(at - keepMs)
    })
  }
  // Writes what is pending in one transaction and forgets it, or fails the
  // store (a note), so no write error reaches the check. A flush goes to the
  // current generation: another process may have retired this one, or the OS
  // may have cleaned the directory.
  const write = () => {
    try {
      if (statements !== null && (pending.size > 0 || used.size > 0)) {
        if (
          currentGeneration(dir) !== generation ||
          !existsSync(generationFile(dir, generation))
        )
          reopen()
        try {
          writeNow()
        } catch (error) {
          if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
          retireGeneration(dir, generation)
          reopen(1)
          writeNow()
        }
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
        row = codec.encode(JSON.stringify(withVersion(read(id), variant)))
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
 * A store in `<dir>/evidence-<n>.sqlite`, the current generation: one row per
 * unit id, holding when a check last used it and its versions as JSON. One
 * JSON file for the whole store failed once it passed V8's string limit of
 * about 512 MB, which a package with one large oracle file reaches in two
 * checks (issue #179): a unit keeps every capture row of its run, about 4 MB
 * for a file of 800 tests. A flush is one transaction: the changed units, the
 * use times of the reused ones, the deletion of every unit no check used for
 * `keepMs`, and a vacuum of the pages they freed, so the store does not grow
 * without bound. The store is a cache, never the record: a file that is not a
 * database, or is corrupt, is retired and the next generation started, when
 * the store opens and when a flush finds it so; a flush also moves to the
 * generation another process started, and a directory the OS cleaned while
 * the store was open is made again (an open handle would otherwise write to
 * an unlinked file). Any other error is the environment's and is thrown.
 * Without `node:sqlite`, the store is one JSON file per unit with the same
 * retention (`fileStore`). A daemon's store holds its units in memory
 * (`cachedStore`) until a flush: a lost version (a cold run's and the
 * daemon's flushes of one unit) costs reuse only, never a result, since every
 * lookup rechecks the inputs (D-D, 2026-12-04). `codec` maps the units in
 * memory to the stored text (`codecOf`). `keepMs` and `now` are knobs for the
 * store's own test.
 */
export async function diskStore(
  dir,
  {
    keepMs = KEEP_MS,
    now = Date.now,
    codec = plainCodec,
    note = /** @type {(text: string) => void} */ (() => {}),
  } = {},
) {
  mkdirSync(dir, { recursive: true })
  if (!sqlite()) return fileStore(dir, { keepMs, now, codec })
  let { db, generation } = openCurrent(dir, { now, note })
  // A file this store cannot use (a units table of another shape) is
  // released before the error goes on, so a store that failed holds no file.
  let statements
  try {
    statements = statementsOf(db)
  } catch (error) {
    db.close()
    throw error
  }
  // Moves to the current generation, closing the old handle once the new
  // store is open, so a directory that cannot be made again leaves a store
  // that the next flush retries.
  const reopen = (setAside = 0) => {
    const previous = db
    mkdirSync(dir, { recursive: true })
    ;({ db, generation } = openCurrent(dir, { now, note, setAside }))
    statements = statementsOf(db)
    try {
      previous.close()
    } catch {
      // A handle over a file that is no database may not close; the file
      // is retired anyway.
    }
  }
  const write = (changed, reused) => {
    const at = now()
    transact(db, () => {
      for (const row of changed)
        statements.upsert.run(
          row.id,
          at,
          codec.encode(JSON.stringify(row.variants)),
        )
      // A reused unit whose row is gone (pruned while unused in memory, or
      // a store made again) is written back, so a restart finds it.
      for (const row of reused)
        if (statements.touch.run(at, row.id).changes === 0)
          statements.upsert.run(
            row.id,
            at,
            codec.encode(JSON.stringify(row.variants)),
          )
      statements.prune.run(at - keepMs)
    })
  }
  return cachedStore({
    load(id) {
      try {
        const found = statements.select.get(id)
        const variants =
          found === undefined
            ? undefined
            : decodeVariants(codec.decode(found.variants))
        return variants === undefined ? undefined : { id, variants }
      } catch {
        return undefined
      }
    },
    save(changed, reused) {
      if (
        currentGeneration(dir) !== generation ||
        !existsSync(generationFile(dir, generation))
      )
        reopen()
      try {
        write(changed, reused)
      } catch (error) {
        // A store that is no database any more (overwritten, or corrupt)
        // while this store holds it is retired, and the flush is made once
        // more into the next generation: the store is a cache, and the units
        // in memory come back to it as later checks reuse them. Any other
        // error (a full disk) is the environment's and is thrown; the units
        // stay marked, so the next flush retries them.
        if (!NOT_A_DATABASE.includes(error?.errcode)) throw error
        retireGeneration(dir, generation)
        reopen(1)
        write(changed, reused)
      }
    },
    release: () => db.close(),
  })
}

/**
 * A daemon's store: `diskStore`, or, when it cannot open (an error other than
 * a damaged file, such as a cache directory the daemon cannot write), a
 * memory store, so the daemon runs without reuse, told through `note`, as a
 * cold run is (decision by Kyle Mathews, 2026-12-23, review R3-A3).
 */
export async function openDaemonStore(dir, options = {}) {
  try {
    return await diskStore(dir, options)
  } catch (error) {
    options.note?.(withoutReuse(error))
    return memoryStore()
  }
}

/** A unit file's row, or undefined for one that is missing or does not parse. */
const readUnit = (path, codec = plainCodec) => {
  try {
    return JSON.parse(codec.decode(readFileSync(path, `utf8`)))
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
export function fileStore(
  dir,
  { keepMs = KEEP_MS, now = Date.now, codec = plainCodec } = {},
) {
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
    load: (id) => readUnit(fileOf(id), codec),
    save(changed, reused) {
      // The OS may have cleaned the temp directory that holds the store.
      mkdirSync(units, { recursive: true })
      const at = now()
      for (const row of changed) {
        writeWhole(fileOf(row.id), codec.encode(JSON.stringify(row)))
        touch(fileOf(row.id), at)
      }
      // A reused unit whose file is gone is written back, as the database
      // backend writes back a reused unit whose row is gone.
      for (const row of reused) {
        if (!existsSync(fileOf(row.id)))
          writeWhole(fileOf(row.id), codec.encode(JSON.stringify(row)))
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
 * the current `<dir>/evidence-<n>.sqlite`, or the files of `<dir>/evidence/`
 * that parse, as stored (placeholders for the roots, `codecOf`). A store that
 * was never written is empty.
 */
export function storedUnits(dir) {
  const file = generationFile(dir, currentGeneration(dir))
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
