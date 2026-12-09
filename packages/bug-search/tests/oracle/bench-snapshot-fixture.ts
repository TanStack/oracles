/**
 * The shared fixtures of the snapshot oracles (bench-snapshot and
 * bench-snapshot-concurrent): small upstreams made once per process, a repo
 * of them, a bounded snapshotRepo, and the scratch folder. No tests.
 */
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { snapshotRepo as snapshotUnbounded } from '../../src/snapshot.ts'
import type { Repo } from '../../src/repos.ts'

/**
 * snapshotRepo, bounded: a run that waits longer than any history needs (a lock never given back, say) is an error
 * the check sees, not a test that times out.
 */
export const snapshotRepo = (
  ...args: Parameters<typeof snapshotUnbounded>
): ReturnType<typeof snapshotUnbounded> =>
  Promise.race([
    snapshotUnbounded(...args),
    new Promise<never>((_, reject) =>
      AbortSignal.timeout(20_000).addEventListener(`abort`, () =>
        reject(new Error(`the snapshot run passed the driver's 20 s bound`)),
      ),
    ),
  ])

export const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
export const NAME = `x`
export const DATE = `2026-01-01T00:00:00Z`
export const LIMIT = `0.2`

export const git = (cwd: string, args: Array<string>): string =>
  execFileSync(
    `git`,
    [
      `-C`,
      cwd,
      `-c`,
      `core.hooksPath=/dev/null`,
      `-c`,
      `user.name=oracle`,
      `-c`,
      `user.email=oracle@invalid`,
      `-c`,
      `commit.gpgsign=false`,
      `-c`,
      `init.defaultBranch=main`,
      ...args,
    ],
    {
      encoding: `utf8`,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: DATE,
        GIT_COMMITTER_DATE: DATE,
      },
    },
  ).trim()

/** The files of each commit the snapshots may use. `b3` exists only in B. */
export const COMMITS: Record<string, Record<string, string>> = {
  a0: {
    'package.json': `{"name":"a","version":"0"}\n`,
    'src/index.txt': `zero\n`,
  },
  a1: {
    'package.json': `{"name":"a","version":"1"}\n`,
    'src/index.txt': `one\n`,
    'src/extra.txt': `extra\n`,
  },
  a2: {
    'package.json': `{"name":"a","version":"2"}\n`,
    'src/index.txt': `two\n`,
  },
  b3: {
    'package.json': `{"name":"b","version":"3"}\n`,
    'src/index.txt': `three\n`,
    'src/only-b.txt': `only b\n`,
  },
  // Commits that upstream M gains after a snapshot cloned it: a3 on its branch, k4 on a ref that is no branch.
  a3: {
    'package.json': `{"name":"a","version":"3"}\n`,
    'src/index.txt': `three of a\n`,
  },
  k4: {
    'package.json': `{"name":"a","version":"4"}\n`,
    'src/index.txt': `kept\n`,
  },
}

export type Url = `A` | `B` | `M`

/** Upstream M: a fresh clone of A, which gains `a3` (on its branch) or `k4` (on refs/keep/k4) when a step needs it. */
export function moving(
  root: string,
  a: string,
): { url: string; grow: (c: string) => string } {
  const m = join(root, `upstream-m`)
  git(root, [`clone`, `-q`, a, m])
  const head = git(m, [`rev-parse`, `HEAD`])
  const shas: Record<string, string> = {}
  return {
    url: m,
    grow: (c) => {
      if (shas[c]) return shas[c]
      if (c === `k4`) {
        git(m, [`checkout`, `-q`, `--detach`, head])
        shas[c] = commitTable(m, COMMITS.k4!, `k4`)
        git(m, [`update-ref`, `refs/keep/k4`, shas[c]])
        git(m, [`checkout`, `-q`, `main`])
      } else {
        git(m, [`checkout`, `-q`, `main`])
        git(m, [`reset`, `-q`, `--hard`, head])
        shas[c] = commitTable(m, COMMITS.a3!, `a3`)
      }
      return shas[c]
    },
  }
}

/** Replaces the working tree with `table` and commits it; returns the sha. */
export function commitTable(
  dir: string,
  table: Record<string, string>,
  message: string,
): string {
  for (const name of readdirSync(dir))
    if (name !== `.git`)
      rmSync(join(dir, name), { recursive: true, force: true })
  for (const [path, content] of Object.entries(table)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, [`add`, `-A`])
  git(dir, [`commit`, `-q`, `--allow-empty`, `-m`, message])
  return git(dir, [`rev-parse`, `HEAD`])
}

/** Upstream A holds a0, a1, a2; upstream B is a clone of A with b3 on top. */
export function upstreams(root: string): {
  url: Record<`A` | `B`, string>
  sha: Record<string, string>
} {
  const a = join(root, `upstream-a`)
  mkdirSync(a)
  git(a, [`init`, `-q`])
  const sha: Record<string, string> = {}
  for (const c of [`a0`, `a1`, `a2`]) sha[c] = commitTable(a, COMMITS[c]!, c)
  const b = join(root, `upstream-b`)
  git(root, [`clone`, `-q`, a, b])
  sha.b3 = commitTable(b, COMMITS.b3!, `b3`)
  return { url: { A: a, B: b }, sha }
}

// The upstreams are inputs, the same in every history (fixed dates): made once per process, removed when it ends.
// A snapshot only clones and fetches from them.
let shared: (ReturnType<typeof upstreams> & { root: string }) | undefined
export function upstreamsOnce(): ReturnType<typeof upstreams> & {
  root: string
} {
  if (!shared) {
    const root = mkdtempSync(join(ensureScratch(), `upstreams-`))
    process.on(`exit`, () => release(root))
    shared = { root, ...upstreams(root) }
  }
  return shared
}

export function repoFor(
  cache: string,
  url: string,
  cutoff: string,
  o: { setup?: Array<string>; setupTimeoutSec?: number } = {},
): Repo {
  const base = join(cache, `repos`, NAME)
  return {
    name: NAME,
    split: `train`,
    full: join(base, `full`),
    snap: join(base, `snap`),
    key: ``,
    keyReproDir: ``,
    tsx: false,
    kind: `k`,
    area: `a`,
    hint: ``,
    weak: [],
    contaminated: [],
    treeSetup: [],
    url,
    cutoff,
    setup: o.setup ?? [],
    ...(o.setupTimeoutSec !== undefined
      ? { setupTimeoutSec: o.setupTimeoutSec }
      : {}),
  }
}

export const byPath = (x: [string, string], y: [string, string]) =>
  x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0

/** The files of a snapshot directory as sorted [path, content] pairs; a symlink reads as `link:<target>`. */
export function listSnap(dir: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      const rel = relative(dir, p).split(sep).join(`/`)
      if (e.isDirectory()) walk(p)
      else if (e.isSymbolicLink()) out.push([rel, `link:${readlinkSync(p)}`])
      else out.push([rel, readFileSync(p, `utf8`)])
    }
  }
  walk(dir)
  return out.sort(byPath)
}

export function release(dir: string): void {
  // u+rx too: a setup can leave a folder that cannot be entered or read.
  execFileSync(`chmod`, [`-R`, `u+rwx`, dir])
  rmSync(dir, { recursive: true, force: true })
}

/** The scratch root: under the cache location, never under the temp directory. */
export function ensureScratch(): string {
  mkdirSync(SCRATCH, { recursive: true })
  return SCRATCH
}
