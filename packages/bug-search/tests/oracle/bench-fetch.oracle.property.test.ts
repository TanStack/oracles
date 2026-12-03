/**
 * This oracle owns which commits of a repo's clone a key's fix shas are found
 * in, as `verifyKey` reports them: HEAD's history first, and origin fetched
 * once when a key line names no commit there, going on with the local history
 * and a warning when the fetch fails. It owns `src/key.ts#keyCommits`.
 *
 * ```ts
 * verifyKey(repo) // → B1 OK: its fix is in HEAD's history, and nothing is fetched
 * verifyKey(repo) // → B2 OK: its fix was pushed upstream after the clone, found after one fetch
 * verifyKey(repo) // → B3 OK: its fix is on another upstream branch
 * verifyKey(repo) // → B4 FAIL, no fix sha found in the key line: no upstream commit has it, after one fetch
 * ```
 *
 * Why would a key line that names a real upstream fix read as unusable? The
 * clone is made once, when the snapshot is first built. A fix merged upstream
 * later, or one that lives on a branch other than the clone's HEAD, is not in
 * HEAD's history of that clone, so the key line names no commit the scorer can
 * see. Fetching on every run would hide that, at the cost of the network on
 * every verify; fetching never leaves the bug unusable until the clone is
 * deleted by hand.
 *
 * Two parts carry the promise. The local history is HEAD's (with the live
 * branch). The fetch is the one `git fetch origin` a run makes when some key
 * line names no commit of the local history; after it, the history is HEAD's
 * and origin's branches'.
 *
 * Law. For every key, a fix sha in HEAD's history is found with no fetch; when
 * a key line names no commit there, origin is fetched once, and a fix pushed
 * upstream since the clone, or on another upstream branch, is found; a sha no
 * upstream commit has is still not found (fetch).
 *
 * How the oracle knows. A history is a key of one to three lines, each fix in
 * one place: HEAD's history at the clone, pushed to upstream's main after the
 * clone, on an upstream branch other than main, or nowhere. The driver makes a
 * real upstream and a clone of it (as snapshot clones), adds the later commits
 * upstream, and pushes one more commit to main last, so the clone has it only
 * when it fetched. It runs `verifyKey` with the real git, through a git shim
 * on the PATH that counts fetches, and in-memory trees and repro exits (each
 * fix is a passing one). The model reads the key only: a fix found is OK, a
 * missing one FAIL with its reason, one fetch when any line's fix is not in
 * HEAD's history, and none otherwise.
 *
 * Limits: one clone with one upstream; up to three key lines; the fix shas are
 * full shas; the live chain is bench-live's.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { digestSnapshot } from '../../src/seal.ts'
import { verifyKey } from '../../src/verify.ts'
import type { Observation } from '@tanstack/oracles'
import type { Repo } from '../../src/repos.ts'
import type { ExitStatus } from '../../src/repro.ts'

type Place = `head` | `pushed` | `side` | `nowhere`
/** A key's fix places, and whether origin is unreachable when the run fetches (it was moved away after the clone). */
type Key = { places: Array<Place>; unreachable?: true }

const KEYS: Array<Key> = [
  { places: [`head`] },
  { places: [`head`, `head`] },
  { places: [`pushed`] },
  { places: [`side`] },
  { places: [`nowhere`] },
  { places: [`head`, `pushed`] },
  { places: [`pushed`, `nowhere`, `side`] },
  { places: [`head`, `nowhere`] },
  { places: [`head`, `pushed`], unreachable: true },
]

// ---------- the model ----------

interface Owed {
  rows: Array<string>
  fetches: number
  /** The upstream commit pushed last, after the clone: in the clone exactly when it fetched. */
  fetchedLatest: boolean
  /** A failed fetch gives one warning, with git's own words; a run that fetched nothing or fetched gives none. */
  warned: boolean
}

function owed(k: Key): Owed {
  const fetches = k.places.some((p) => p !== `head`)
  // An unreachable origin: the run goes on with HEAD's history, so only a fix there is found.
  const found = (p: Place) => (k.unreachable ? p === `head` : p !== `nowhere`)
  return {
    rows: k.places.map((p, i) =>
      found(p)
        ? `B${i + 1}\tOK`
        : `B${i + 1}\tFAIL\tno fix sha found in the key line`,
    ),
    fetches: fetches ? 1 : 0,
    fetchedLatest: fetches && !k.unreachable,
    warned: fetches && k.unreachable === true,
  }
}

// ---------- the driver ----------

type Observe = (checkpoint: string, value: unknown) => void

const git = (cwd: string, ...a: Array<string>) =>
  execFileSync(
    `git`,
    [
      `-c`,
      `core.hooksPath=/dev/null`,
      `-c`,
      `user.name=t`,
      `-c`,
      `user.email=t@x`,
      ...a,
    ],
    {
      cwd,
      encoding: `utf8`,
      env: {
        ...process.env,
        // Neither the user's nor the system's git config: a system that signs commits cannot stop the fixture.
        GIT_CONFIG_GLOBAL: `/dev/null`,
        GIT_CONFIG_NOSYSTEM: `1`,
        GIT_AUTHOR_DATE: `2024-01-01T00:00:00Z`,
        GIT_COMMITTER_DATE: `2024-01-01T00:00:00Z`,
      },
    },
  ).trim()

/** Commits one change to `file` in `repo` and returns its sha. */
const commit = (repo: string, file: string, text: string) => {
  writeFileSync(join(repo, file), text)
  git(repo, `add`, `-A`)
  git(repo, `commit`, `-q`, `-m`, `${file}: ${text.trim()}`)
  return git(repo, `rev-parse`, `HEAD`)
}

/**
 * One upstream and one pristine clone of it, built once per process and shared by every history: the fixes in HEAD's
 * history (before the clone), then the fixes pushed to main after it, the fixes on side branches, and the commit
 * pushed last. A history copies the pristine clone (files only, no git) and fetches from the shared upstream, which a
 * fetch only reads. Fixed dates give the same shas in every process.
 */
interface Fixture {
  up: string
  pristine: string
  head: Array<string>
  pushed: Array<string>
  side: Array<string>
  latest: string
  real: string
}
let shared: Fixture | undefined
function fixture(): Fixture {
  if (shared) return shared
  const root = mkdtempSync(join(tmpdir(), `bench-fetch-fixture-`))
  process.on(`exit`, () => rmSync(root, { recursive: true, force: true }))
  const up = join(root, `upstream`)
  mkdirSync(up)
  git(root, `init`, `-q`, `-b`, `main`, up)
  commit(up, `start.txt`, `start\n`)
  const lines = [0, 1, 2]
  const head = lines.map((i) => commit(up, `head${i}.txt`, `head fix ${i}\n`))
  const pristine = join(root, `pristine`)
  git(root, `clone`, `--no-checkout`, `--quiet`, up, pristine)
  const pushed = lines.map((i) =>
    commit(up, `pushed${i}.txt`, `pushed fix ${i}\n`),
  )
  const side = lines.map((i) => {
    git(up, `checkout`, `-q`, `-b`, `side${i}`)
    const sha = commit(up, `side${i}.txt`, `side fix ${i}\n`)
    git(up, `checkout`, `-q`, `main`)
    return sha
  })
  const latest = commit(up, `latest.txt`, `pushed last\n`)
  const real = execFileSync(`sh`, [`-c`, `command -v git`], {
    encoding: `utf8`,
  }).trim()
  shared = { up, pristine, head, pushed, side, latest, real }
  return shared
}

async function drive(k: Key, observe: Observe): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `bench-fetch-`))
  const saved = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
    GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM,
    FETCH_LOG: process.env.FETCH_LOG,
    FETCH_REAL_GIT: process.env.FETCH_REAL_GIT,
    FETCH_SHIM_DIRS: process.env.FETCH_SHIM_DIRS,
  }
  try {
    const f = fixture()
    const { up, latest, real } = f
    // Line i names fix i of its place; `nowhere` is a full sha that no commit has.
    const shas: Array<string> = k.places.map((p, i) =>
      p === `nowhere` ? `${String(i).repeat(2)}${`f`.repeat(38)}` : f[p][i]!,
    )
    const full = join(root, `cache`, `repos`, `lib`, `full`)
    mkdirSync(dirname(full), { recursive: true })
    cpSync(f.pristine, full, { recursive: true })
    // An unreachable origin: this clone's origin names a folder that does not exist.
    if (k.unreachable) {
      const config = join(full, `.git`, `config`)
      writeFileSync(
        config,
        readFileSync(config, `utf8`).replace(`url = ${up}`, `url = ${up}-gone`),
      )
    }

    // A sealed, empty snapshot, the key, and empty repro files: the trees and the exits are in memory.
    const snap = join(root, `cache`, `repos`, `lib`, `snap`)
    mkdirSync(snap)
    const d = digestSnapshot(snap)
    writeFileSync(
      join(dirname(snap), `snap.done.json`),
      JSON.stringify({
        url: up,
        cutoff: `x`,
        setup: [],
        contentHash: d.contentHash,
        files: d.files,
        seal: `x`,
      }),
    )
    const keyDir = join(root, `keys`, `lib`, `key`)
    mkdirSync(join(keyDir, `repro`), { recursive: true })
    const keyPath = join(keyDir, `ANSWER-KEY.md`)
    writeFileSync(
      keyPath,
      `# key\n${shas.map((s, i) => `B${i + 1} | bug ${i + 1} | x | ${s} | 2024`).join(`\n`)}\n`,
    )
    k.places.forEach((_, i) =>
      writeFileSync(join(keyDir, `repro`, `B${i + 1}.mjs`), ``),
    )
    const repo: Repo = {
      name: `lib`,
      split: `train`,
      full,
      snap,
      key: keyPath,
      keyReproDir: join(keyDir, `repro`),
      tsx: false,
      kind: `x`,
      area: `x`,
      hint: `x`,
      weak: [],
      contaminated: [],
      treeSetup: [],
      url: up,
      cutoff: `x`,
      setup: [],
    }

    // A git on the PATH that logs each command whose subcommand is fetch, then runs the real git. The user's and the
    // system's git config (hooks, aliases) stay out, so the machine does not change what git runs.
    const bin = join(root, `bin`)
    mkdirSync(bin)
    const log = join(root, `fetch-log`)
    writeFileSync(log, ``)
    writeFileSync(
      join(bin, `git`),
      [
        `#!/bin/sh`,
        `sub() { while [ $# -gt 0 ]; do case "$1" in -C|-c) shift 2 ;; -*) shift ;; *) echo "$1"; return ;; esac; done; }`,
        // A git that is itself a wrapper calls git through the PATH again: only the outermost call counts, and the real
        // git runs with the PATH from before the shim, so a wrapper finds the git it normally uses. The paths come
        // from the environment, so none is quoted inside the script.
        `[ -z "$FETCH_SHIM" ] && [ "$(sub "$@")" = fetch ] && echo fetch >> "$FETCH_LOG"`,
        `PATH="$FETCH_SHIM_DIRS" FETCH_SHIM=1 exec "$FETCH_REAL_GIT" "$@"`,
        ``,
      ].join(`\n`),
    )
    chmodSync(join(bin, `git`), 0o755)
    process.env.FETCH_LOG = log
    process.env.FETCH_REAL_GIT = real
    process.env.FETCH_SHIM_DIRS = saved.PATH ?? ``
    process.env.PATH = `${bin}:${saved.PATH ?? ``}`
    process.env.GIT_CONFIG_GLOBAL = `/dev/null`
    process.env.GIT_CONFIG_NOSYSTEM = `1`

    const rows: Array<string> = []
    // Every fix found is a passing one: its repro exits 1 on the snapshot and on fix^, and 0 on fix.
    const runRepro = (
      _r: Repo,
      _repro: string,
      at: string,
    ): Promise<ExitStatus> =>
      Promise.resolve(basename(at).endsWith(`-after`) ? 0 : 1)
    // verify finds the commits as production does; a warning goes to stderr, where the driver reads it.
    const warnings: Array<string> = []
    const write = process.stderr.write.bind(process.stderr)
    process.stderr.write = (chunk: string | Uint8Array) => {
      warnings.push(String(chunk).trimEnd())
      return true
    }
    try {
      await verifyKey(repo, {
        trees: {
          tree: (_r, rev) =>
            Promise.resolve(
              rev.endsWith(`^`) ? `${rev.slice(0, -1)}-before` : `${rev}-after`,
            ),
          has: () => Promise.resolve(true),
        },
        runRepro,
        print: (l) => rows.push(l),
      })
    } finally {
      process.stderr.write = write
    }
    // A bug's row: OK, or FAIL with its reason (an OK row's exits are bug-search.verify.verdict's), in id order (the
    // order of the rows is bug-search.verify.concurrency's).
    observe(
      `rows`,
      rows
        .filter((l) => /^B\d/.test(l))
        .map((l) =>
          l.split(`\t`)[1] === `OK` ? l.split(`\t`).slice(0, 2).join(`\t`) : l,
        )
        .sort(),
    )
    observe(
      `fetches`,
      readFileSync(log, `utf8`).split(`\n`).filter(Boolean).length,
    )
    let has = true
    try {
      git(full, `cat-file`, `-e`, `${latest}^{commit}`)
    } catch {
      has = false
    }
    observe(`fetched latest`, has)
    // A failed fetch's warning carries git's own words: the same fetch, run again, says them.
    const said = k.unreachable
      ? spawnSync(`git`, [`-C`, full, `fetch`, `--quiet`, `origin`], {
          encoding: `utf8`,
        })
          .stderr.trim()
          .split(`\n`)[0]!
      : ``
    observe(`warned`, {
      count: warnings.length,
      carries: warnings.every((w) => w.includes(said)),
    })
  } catch (e) {
    observe(`threw`, e instanceof Error ? e.message : String(e))
  } finally {
    for (const [name, v] of Object.entries(saved))
      if (v === undefined) delete process.env[name]
      else process.env[name] = v
    rmSync(root, { recursive: true, force: true })
  }
}

// ---------- the check ----------

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

oracleProperty({
  id: `bug-search.key.fetch`,
  law: {
    statement: `For every key, a fix sha in HEAD's history is found with no fetch; when a key line names no commit there, origin is fetched once, and a fix pushed upstream since the clone, or on another upstream branch, is found; a sha no upstream commit has is still not found; and when the fetch fails, the run goes on with HEAD's history and warns with git's own words.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: verify and prefix fetch origin once when a key line's fix sha is not in the clone, then read HEAD's history plus the fetched refs; no network when nothing is missing. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: when that fetch fails (origin unreachable), verify and prefix continue with the local history and print a warning that carries git's error; a bug whose fix is still missing stays FAIL "no fix sha found in the key line".`,
    limits: `One clone of one upstream, up to three key lines with full shas; prefix reads the same commits through the same function (its wiring is the CLI oracle's); the live chain is bench-live's.`,
  },
  owns: [`src/key.ts#keyCommits`],
  histories: { enumerated: KEYS },
  label: (k) =>
    `${k.places.join(` `)}${k.unreachable ? `, origin unreachable` : ``}`,
  model: owed,
  driver: drive,
  check: (_k, trace, o) =>
    differs(`threw`, `fetch`, seen(trace, `threw`), undefined) ??
    differs(`rows`, `fetch`, seen(trace, `rows`), o.rows) ??
    differs(`fetches`, `fetch`, seen(trace, `fetches`), o.fetches) ??
    differs(
      `fetched latest`,
      `fetch`,
      seen(trace, `fetched latest`),
      o.fetchedLatest,
    ) ??
    differs(`warned`, `fetch`, seen(trace, `warned`), {
      count: o.warned ? 1 : 0,
      carries: true,
    }) ??
    pass,
  calibrations: [
    {
      name: `a fetch on every run`,
      law: `fetch`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((x) => (x.checkpoint === `fetches` ? { ...x, value: 1 } : x)),
    },
    {
      name: `a fix pushed after the clone read as unusable`,
      law: `fetch`,
      history: { enumerated: 2 },
      corrupt: (trace) =>
        trace.map((x) =>
          x.checkpoint === `rows`
            ? { ...x, value: [`B1\tFAIL\tno fix sha found in the key line`] }
            : x,
        ),
    },
  ],
})
