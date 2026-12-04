// A cold gap check (no daemon) uses the same on-disk evidence store as the
// daemon, in the same state directory, so a repeated cold check is
// incremental too. These laws hold for the cold path:
//
// - a cold store keeps no unit object: it serializes what it is given and
//   reads through to the disk store, so a cold run's entries are not retained;
// - a cold run resets a store it finds corrupt only under the package's lock,
//   which a live daemon holds: otherwise it runs without reuse, and says so on
//   one note line (without node:sqlite it runs without reuse, silently);
// - a flush that waits on another process's write lock waits (busy timeout),
//   and does not fail the store;
// - `--no-store` makes a cold run compute every unit (the reference of
//   incremental equals cold), and it is refused with `--daemon`;
// - a second unchanged cold run reuses the evidence of the first.
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterAll, describe, expect, test } from 'vitest'
import {
  coldStore,
  diskStore,
  quietly,
  stateDirOf,
  storedUnits,
} from '../oracle-gaps/evidence.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, `..`)
const cli = join(root, `oracle-gaps`, `index.mjs`)

// The environment a CLI run gets: the e2e driver's (gap-report-oracle's
// cleanEnv), with no state from this Vitest worker, so a test-only variable
// set here does not reach the run.
function cleanEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith(`VITEST`) &&
        !name.startsWith(`ORACLE_`) &&
        name !== `TEST` &&
        name !== `NODE_ENV`,
    ),
  ) as Record<string, string>
}

// Runs the CLI cold (or with `extra` flags) on a package, with its own output
// directory, and reads what the run reports.
function runCliSync(
  pkg: string,
  extra: Array<string>,
  env?: Record<string, string>,
) {
  const out = mkdtempSync(join(realpathSync(tmpdir()), `gap-cold-out-`))
  scratch.push(out)
  const run = spawnSync(
    process.execPath,
    [
      cli,
      `--package`,
      pkg,
      `--source`,
      `src/double.ts`,
      `--out`,
      out,
      ...extra,
    ],
    {
      encoding: `utf8`,
      timeout: 120_000,
      cwd: root,
      env: { ...cleanEnv(), ...env },
    },
  )
  const results = join(out, `results.json`)
  const report = existsSync(results)
    ? JSON.parse(readFileSync(results, `utf8`))
    : undefined
  return {
    exitCode: run.status,
    stderr: run.stderr,
    stdout: run.stdout,
    evidence: report?.evidence as
      { reused: number; computed: number } | undefined,
    runId: report?.run?.id as string | undefined,
  }
}

// The grant of a cold run that holds the package's lock for a reset (D-B).
const GRANTED = { held: () => true, release: () => {} }

const variant = (hash: string, n: number) => ({
  inputs: [[`/pkg/a.ts`, hash]] as Array<[string, string]>,
  unit: { file: `/pkg/a.test.ts`, n },
})

const scratch: Array<string> = []
const scratchDir = () => {
  const dir = join(realpathSync(tmpdir()), `gap-cold-store-`)
  const made = mkdtempSync(dir)
  scratch.push(made)
  return join(made, `state`)
}
afterAll(() => {
  for (const dir of scratch.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe(`cold store`, () => {
  test(`a unit put by a cold store is found by a later cold store, and by no memory of the first`, async () => {
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    setFlagsFromString(`--expose-gc`)
    const gc = runInNewContext(`gc`) as () => void
    gc()
    expect(ref.deref()).toBeUndefined()
  })

  test(`a corrupt store is not deleted when no reset is granted (a live daemon may hold it), and the run completes without reuse`, async () => {
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    const dir = scratchDir()
    const store = await diskStore(dir)
    store.put(`a`, variant(`1`, 1))
    // Another process takes the write lock for about 1.5 s, then releases it.
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const { DatabaseSync } = require('node:sqlite');
       const db = new DatabaseSync(${JSON.stringify(join(dir, `evidence.sqlite`))});
       db.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS units (id TEXT PRIMARY KEY, used_at INTEGER NOT NULL, variants TEXT NOT NULL)');
       db.exec('BEGIN IMMEDIATE');
       console.log('locked');
       setTimeout(() => { db.exec('COMMIT'); db.close() }, 1500);`,
      ],
      { stdio: [`ignore`, `pipe`, `ignore`] },
    )
    await new Promise<void>((resolve) => {
      holder.stdout.once(`data`, () => resolve())
    })
    await expect(store.flush()).resolves.toBeUndefined()
    await store.close()
    await new Promise<void>((resolve) => holder.once(`exit`, () => resolve()))
  })
})

describe(`cold runs through the CLI`, () => {
  test(`a second unchanged cold run reuses every unit the first computed`, () => {
    const pkg = fixturePackage()
    try {
      const first = runCliSync(pkg, [])
      expect(first.evidence?.computed).toBeGreaterThan(0)
      const second = runCliSync(pkg, [])
      expect(second.evidence?.reused).toBe(first.evidence?.computed)
      expect(second.evidence?.computed).toBe(0)
    } finally {
      cleanup(pkg)
    }
  })

  test(`--no-store computes every unit and reuses none, and reports the same results`, () => {
    const pkg = fixturePackage()
    try {
      const stored = runCliSync(pkg, [])
      const cold = runCliSync(pkg, [`--no-store`])
      expect(cold.evidence?.reused).toBe(0)
      expect(cold.exitCode).toBe(0)
      // The store's choice is not part of the run's identity: a cold run and
      // its reference name the same run (law 9).
      expect(cold.runId).toBeDefined()
      expect(cold.runId).toBe(stored.runId)
    } finally {
      cleanup(pkg)
    }
  })

  test(`--no-store with --daemon is refused, with a fix line`, () => {
    const pkg = fixturePackage()
    try {
      const refused = runCliSync(pkg, [`--daemon`, `--no-store`])
      expect(refused.exitCode).toBe(2)
      expect(refused.stderr).toMatch(/^refused: /m)
      expect(refused.stderr).toMatch(/^fix: /m)
    } finally {
      cleanup(pkg)
    }
  })

  test(`a cold run's stderr holds no Node line that is not the CLI's own (CI Node loads node:sqlite)`, () => {
    const pkg = fixturePackage()
    try {
      const run = runCliSync(pkg, [])
      // A warning Node prints when it loads node:sqlite is filtered (evidence.mjs);
      // on the CI Node this test is the one that sees it.
      expect(run.stderr).not.toMatch(/^\(node:\d+\) /m)
    } finally {
      cleanup(pkg)
    }
  })
})

// The daemon's session runs this same check() with its own store, so a store
// whose flush fails is tested in process: the failure is one note line, and
// the results stand (D5, both paths).
describe(`a check whose store fails its flush`, () => {
  test(`reports the failure as one note, and the run's results stand`, async () => {
    const pkg = fixturePackage()
    const out = mkdtempSync(join(realpathSync(tmpdir()), `gap-flush-out-`))
    scratch.push(out)
    try {
      const { parseArgs } = await import(`../oracle-gaps/args.mjs`)
      const { openSession } = await import(`../oracle-gaps/check.mjs`)
      const options = parseArgs([
        `--package`,
        pkg,
        `--source`,
        `src/double.ts`,
        `--out`,
        out,
      ])
      const store = {
        get: () => undefined,
        put: () => {},
        flush: () => Promise.reject(new Error(`the disk is full`)),
        close: async () => {},
      }
      const lines: Array<string> = []
      const session = await openSession(pkg)
      let summary: string
      try {
        summary = await session.check(options, store, (line: string) =>
          lines.push(line),
        )
      } finally {
        await session.close()
      }
      expect(summary.split(`\n`).at(-1)).toMatch(/done completed, 0 gaps/)
      expect(
        lines.filter((line) =>
          line.includes(
            `the evidence store did not write this check's evidence: the disk is full`,
          ),
        ),
      ).toHaveLength(1)
    } finally {
      cleanup(pkg)
    }
  })
})

describe(`a corrupt store under a cold run`, () => {
  test(`with no daemon, the cold run starts the store again, and the next run reuses`, () => {
    const pkg = fixturePackage()
    try {
      const state = stateDirOf(pkg)
      mkdirSync(state, { recursive: true })
      writeFileSync(join(state, `evidence.sqlite`), Buffer.alloc(4096, 0xff))
      const first = runCliSync(pkg, [])
      expect(first.exitCode, first.stderr).toBe(0)
      expect(first.evidence?.computed).toBeGreaterThan(0)
      const second = runCliSync(pkg, [])
      expect(second.evidence?.reused).toBe(first.evidence?.computed)
    } finally {
      cleanup(pkg)
    }
  })

  test(`while a live daemon holds the lock, the cold run keeps the store and says so once`, () => {
    const pkg = fixturePackage()
    // A live process stands for the daemon: the lock names its pid, and
    // lockHeld counts a live pid as a daemon.
    const holder = spawn(
      process.execPath,
      [`-e`, `setInterval(() => {}, 1000)`],
      {
        stdio: `ignore`,
        cwd: root,
      },
    )
    try {
      const state = stateDirOf(pkg)
      mkdirSync(state, { recursive: true })
      const store = Buffer.alloc(4096, 0xff)
      writeFileSync(join(state, `evidence.sqlite`), store)
      writeFileSync(join(state, `daemon.lock`), `${holder.pid}:held-by-test`)
      const run = runCliSync(pkg, [])
      expect(run.exitCode, run.stderr).toBe(0)
      expect(readFileSync(join(state, `evidence.sqlite`)).equals(store)).toBe(
        true,
      )
      expect(
        run.stderr.match(/the evidence store is not used by this check/g),
      ).toHaveLength(1)
    } finally {
      holder.kill()
      cleanup(pkg)
    }
  })
})

// The witnesses of the review of 2026-12-04 (ledger R1 to R10, S2, S7, D-A).
// Each one is shown RED on the code it names before its fix.
describe(`a cold store's failure, and its reads and warnings`, () => {
  test(`a failed store releases its database handle at close (R1)`, async () => {
    // Open handles are counted through the process's descriptors (POSIX).
    if (process.platform === `win32`) return
    const dir = scratchDir()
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
    const dir = scratchDir()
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
    const { DatabaseSync } = createRequire(import.meta.url)(`node:sqlite`)
    const exec = DatabaseSync.prototype.exec
    // Only the vacuum fails, as a busy database would fail it after the commit.
    DatabaseSync.prototype.exec = function (sql: string, ...rest: Array<any>) {
      if (sql === `PRAGMA incremental_vacuum`)
        throw Object.assign(new Error(`database is locked`), { errcode: 5 })
      return exec.call(this, sql, ...rest)
    }
    const dir = scratchDir()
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
    let at = 0
    const dir = scratchDir()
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

describe(`a corrupt store reset that races a daemon`, () => {
  test(`a cold run's reset does not delete a store that a daemon takes and writes meanwhile (R6, D-B)`, async () => {
    const pkg = fixturePackage()
    const gate = mkdtempSync(join(realpathSync(tmpdir()), `gap-cold-gate-`))
    scratch.push(gate)
    const state = stateDirOf(pkg)
    try {
      mkdirSync(state, { recursive: true })
      writeFileSync(join(state, `evidence.sqlite`), Buffer.alloc(4096, 0xff))
      // The cold run stops at the point of its reset (the test-only pause).
      const cold = spawn(
        process.execPath,
        [
          cli,
          `--package`,
          pkg,
          `--source`,
          `src/double.ts`,
          `--out`,
          join(gate, `out`),
        ],
        {
          cwd: root,
          env: { ...process.env, ORACLE_GAPS_TEST_PAUSE_RESET: gate },
          stdio: `pipe`,
        },
      )
      const coldExit = new Promise<number | null>((resolve) =>
        cold.once(`exit`, (code) => resolve(code)),
      )
      await waitFor(() => existsSync(join(gate, `paused`)))
      // A daemon takes the lock as the daemon does, opens its store (which
      // starts a corrupt store again), and writes one unit.
      const daemon = join(gate, `daemon.mjs`)
      writeFileSync(
        daemon,
        [
          `import { takeLock } from ${JSON.stringify(pathToFileURL(join(root, `oracle-gaps`, `daemon.mjs`)).href)}`,
          `import { diskStore, socketOf } from ${JSON.stringify(pathToFileURL(join(root, `oracle-gaps`, `evidence.mjs`)).href)}`,
          `import { rmSync, writeFileSync } from 'node:fs'`,
          `import { join } from 'node:path'`,
          `const [pkg, state, gate] = process.argv.slice(2)`,
          `const lock = join(state, 'daemon.lock')`,
          `if (!(await takeLock(lock, socketOf(pkg)))) process.exit(4)`,
          `const store = await diskStore(state)`,
          `store.put('daemon', { inputs: [['/daemon', '1']], unit: { n: 'daemon' } })`,
          `await store.flush()`,
          `await store.close()`,
          `rmSync(lock, { force: true })`,
          `writeFileSync(join(gate, 'daemon-done'), 'x')`,
        ].join(`\n`),
      )
      const daemonRun = spawnSync(
        process.execPath,
        [daemon, pkg, state, gate],
        {
          encoding: `utf8`,
          timeout: 60_000,
        },
      )
      expect(daemonRun.status, daemonRun.stderr).toBe(0)
      writeFileSync(join(gate, `go`), `x`)
      expect(await coldExit).toBe(0)
      expect(
        storedUnits(state).map((unit: { id: string }) => unit.id),
      ).toContain(`daemon`)
    } finally {
      cleanup(pkg)
    }
  })
})

describe(`cold runs through the CLI, with their keys and environment`, () => {
  test(`a run under another --env-prefix with the same seed reuses no unit (R7)`, () => {
    const pkg = fixturePackage()
    try {
      const first = runCliSync(pkg, [`--env-prefix`, `ORACLE`, `--seed`, `7`])
      expect(first.evidence?.computed).toBeGreaterThan(0)
      const other = runCliSync(pkg, [`--env-prefix`, `FOO`, `--seed`, `7`])
      expect(other.evidence?.reused).toBe(0)
    } finally {
      cleanup(pkg)
    }
  })

  test(`a cold run's environment is the e2e driver's: a test-only abort set in this process does not reach it (S7)`, () => {
    const before = process.env.ORACLE_GAPS_TEST_ABORT_AT
    process.env.ORACLE_GAPS_TEST_ABORT_AT = `check`
    const pkg = fixturePackage()
    try {
      const run = runCliSync(pkg, [])
      expect(run.exitCode, run.stderr).toBe(0)
    } finally {
      if (before === undefined) delete process.env.ORACLE_GAPS_TEST_ABORT_AT
      else process.env.ORACLE_GAPS_TEST_ABORT_AT = before
      cleanup(pkg)
    }
  })

  test(`without node:sqlite, a cold run runs without reuse and says nothing about the store (D-A)`, () => {
    // The flag is refused on the Nodes that lack it (20, 22.0 to 22.12).
    if (!process.allowedNodeEnvironmentFlags.has(`--no-experimental-sqlite`))
      return
    const pkg = fixturePackage()
    const env = { NODE_OPTIONS: `--no-experimental-sqlite` }
    try {
      const first = runCliSync(pkg, [], env)
      expect(first.exitCode, first.stderr).toBe(0)
      expect(first.stderr).not.toMatch(/evidence store/)
      const second = runCliSync(pkg, [], env)
      expect(second.exitCode, second.stderr).toBe(0)
      expect(second.stderr).not.toMatch(/evidence store/)
      expect(second.evidence?.reused).toBe(0)
    } finally {
      cleanup(pkg)
    }
  })
})

async function waitFor(ready: () => boolean) {
  for (let waited = 0; !ready(); waited += 50) {
    if (waited >= 60_000) throw new Error(`the test's wait ended`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

// A fixture package with one owned function and one oracle file, as in the
// e2e oracle's smallest history. Each test gets its own package path, so its
// state directory is its own.
function fixturePackage(): string {
  const pkg = realpathSync(mkdtempSync(join(tmpdir(), `gap-cold-pkg-`)))
  mkdirSync(join(pkg, `src`), { recursive: true })
  mkdirSync(join(pkg, `tests`), { recursive: true })
  writeFileSync(
    join(pkg, `package.json`),
    `{"name":"cold-fixture","private":true,"type":"module"}\n`,
  )
  writeFileSync(
    join(pkg, `src`, `double.ts`),
    `export function double(n: number): number {\n  return n + n\n}\n`,
  )
  writeFileSync(
    join(pkg, `tests`, `double.oracle.test.ts`),
    [
      `import fc from 'fast-check'`,
      `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
      `import { double } from '../src/double'`,
      `oracleProperty({`,
      `  id: 'fixture.double',`,
      `  owns: ['src/double.ts#double'],`,
      `  law: { statement: 'double(n) is n plus n', authority: 'a test fixture', limits: 'integers only' },`,
      `  histories: { arbitrary: fc.integer({ min: -20, max: 20 }), runs: 5, fixedSeeds: [1], states: [], measured: [] },`,
      `  model: (n: number) => n + n,`,
      `  driver: (n: number, observe: (c: string, v: unknown) => void) => { observe('value', double(n)) },`,
      `  check: (_n: number, trace: any, expected: number) => {`,
      `    const seen = trace.find(({ checkpoint }: { checkpoint: string }) => checkpoint === 'value')?.value`,
      `    return differs('value', 'double is n plus n', seen, expected) ?? pass`,
      `  },`,
      `})`,
      ``,
    ].join(`\n`),
  )
  // The package resolves Vitest, fast-check and this package, as a user's does.
  const packageRoot = join(here, `..`)
  mkdirSync(join(pkg, `node_modules`, `@tanstack`), { recursive: true })
  symlinkSync(
    join(packageRoot, `node_modules`, `vitest`),
    join(pkg, `node_modules`, `vitest`),
    `dir`,
  )
  symlinkSync(
    join(packageRoot, `node_modules`, `fast-check`),
    join(pkg, `node_modules`, `fast-check`),
    `dir`,
  )
  symlinkSync(root, join(pkg, `node_modules`, `@tanstack`, `oracles`), `dir`)
  return pkg
}

function cleanup(pkg: string) {
  rmSync(stateDirOf(pkg), { recursive: true, force: true })
  rmSync(pkg, { recursive: true, force: true })
}
