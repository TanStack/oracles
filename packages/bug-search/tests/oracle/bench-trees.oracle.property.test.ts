/**
 * This oracle owns the tree cache: `TreeCache.tree` returns, for a commit of a
 * finished snapshot, a directory that is that commit's archive with the
 * snapshot's node_modules folders linked in and no write bits left, that no
 * reader can see before it is complete, and that is built from the snapshot as
 * it is now. It owns `src/trees.ts#TreeCache.tree`, `#depsPlan` and the git and
 * setup helpers they call.
 *
 * ```ts
 * cache.tree(repo, c2) // → c2's files, read-only; node_modules/dep → the snapshot's dep
 * cache.tree(repo, c2) // → node_modules/a (a link to ../packages/a in the snapshot) → c2's packages/a
 * cache.tree(repo, c2) while another builder is still running c2's tree setup // → nothing at its final path yet
 * snapshot rebuilt with new tree-setup output; cache.tree(repo, c1) // → the new output, at a new path
 * snapshot removed; cache.tree(repo, c1) // → throws: no finished snapshot
 * ```
 *
 * Why is linking the snapshot's node_modules into each tree not enough? In a
 * monorepo the snapshot's `node_modules/a` links to `../packages/a`, its own
 * source. Linked whole, a tree's `node_modules/a` then reaches the snapshot's
 * packages/a, so code that imports `a` by name runs the cutoff's code in every
 * tree, and a fix never shows. Two more ways a cache goes wrong unseen: a
 * directory served without asking whether its snapshot is still there, and a
 * directory that appears before its tree setup ends.
 *
 * Laws. For every commit of a finished snapshot, its tree is that commit's
 * archive, read-only, and every path under the snapshot's node_modules folders
 * (its own, and one in any folder the tree has, such as packages/a) resolves
 * in the tree as in the snapshot, except that a link into the snapshot's own
 * source (outside every node_modules folder: a workspace package, or the root
 * package's link to itself) resolves to the same path in the tree, which the
 * commit may lack (content). A reader never sees a partial tree, and two
 * builders get the same tree (whole). For every tree served, its snapshot is
 * finished, and the tree was built from that snapshot as it is now: a rebuilt
 * snapshot gets new trees (current). Its tree setup runs in the tree's own
 * folder, with $TREE naming it, so a path a command writes holds in the tree
 * served (setup).
 *
 * How the oracle knows. Commits are small trees with a file named `__proto__`,
 * a file with the execute bit, a symlink, a nested file, and two workspace
 * packages; the second commit changes them, and a third has no packages. The
 * snapshot's setup writes node_modules with an ordinary dependency, links into
 * node_modules, out of the snapshot and to the root, and workspace links:
 * scoped, absolute, a .bin file, one in pnpm's .pnpm store and one in
 * packages/a/node_modules. The model is each commit's entries outside
 * node_modules, and where each node_modules path resolves (the snapshot's
 * target, or the same path in the tree for a target outside node_modules). A
 * tree that is still being built is held by a tree-setup command that waits
 * for a gate file, so the history can look at the tree root while it is
 * partial.
 *
 * Limits: node_modules paths are judged where the fixture has them; each
 * history builds at most two trees per cache; the event sequences of `current`
 * are generated from five events, and the snapshot rebuilds use one commit.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, relative, sep } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { TreeCache, linkDeps, snapshotDeps } from '../../src/trees.ts'
import { snapshotRepo } from '../../src/snapshot.ts'
import { FAKE_PNPM } from './cli-bench.ts'
import { noWait } from './no-wait.ts'
import type { Repo } from '../../src/repos.ts'

const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
const DATE = `2026-01-01T00:00:00Z`

const git = (cwd: string, args: Array<string>): string =>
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
      env: { ...process.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE },
    },
  ).trim()

type Entry = { file: string; exec?: boolean } | { link: string }
/** A commit's tree as pairs, so that a path named `__proto__` is a path. */
type Entries = Array<[string, Entry]>

// The workspace packages a and b (a monorepo's packages/*), with new code in C2.
const C1: Entries = [
  [`__proto__`, { file: `p\n` }],
  [`constructor`, { file: `c\n` }],
  [`src/index.ts`, { file: `export const one = 1\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho hi\n`, exec: true }],
  [`alias.ts`, { link: `src/index.ts` }],
  [`packages/a/index.js`, { file: `a1\n` }],
  [`packages/a/cli.js`, { file: `cli1\n` }],
  [`packages/b/index.js`, { file: `b1\n` }],
]
const C2: Entries = [
  [`__proto__`, { file: `p2\n` }],
  [`src/index.ts`, { file: `export const one = 2\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho bye\n` }],
  [`new/dir/file.txt`, { file: `n\n` }],
  // A path the tree builder might use for its own archive file: a commit may track it, and its tree holds it.
  [`.bug-search-archive.tar`, { file: `tracked, not an archive\n` }],
  [`packages/a/index.js`, { file: `a2\n` }],
  [`packages/a/cli.js`, { file: `cli2\n` }],
  [`packages/b/index.js`, { file: `b2\n` }],
]
// A commit that tracks a node_modules file (its tree gets the snapshot's node_modules instead), and has no packages/.
const C3: Entries = [
  [`src/index.ts`, { file: `export const one = 3\n` }],
  [`node_modules/tracked/index.js`, { file: `tracked\n` }],
]
const COMMITS: Record<`c1` | `c2` | `c3`, Entries> = { c1: C1, c2: C2, c3: C3 }
/** A commit's entries outside node_modules: what its tree holds besides the link. */
const outsideNm = (e: Entries): Entries =>
  e.filter(([p]) => !p.startsWith(`node_modules/`))

/** Lines of a tree outside node_modules, as the cache must hold them: path, then content or target and execute bit. */
function lines(entries: Entries): Array<[string, string]> {
  return entries
    .map(([p, e]): [string, string] =>
      'link' in e
        ? [p, `link:${e.link}`]
        : [p, `file:${e.file}:${e.exec ? 1 : 0}`],
    )
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
}

function writeEntries(dir: string, entries: Entries): void {
  for (const [p, e] of entries) {
    const abs = join(dir, p)
    mkdirSync(dirname(abs), { recursive: true })
    if ('link' in e) symlinkSync(e.link, abs)
    else {
      writeFileSync(abs, e.file)
      chmodSync(abs, e.exec ? 0o755 : 0o644)
    }
  }
}

/**
 * A tree as a reader sees it: its lines (node_modules folders left out), where each of DEPS resolves (`<tree>/…`
 * inside the tree, `<snap>/…` inside the snapshot, else the path itself, or `missing`), and any write bits left on
 * it, its own node_modules folders included (a link is not followed).
 */
function inspectTree(
  dir: string,
  snap: string,
): {
  files: Array<[string, string]>
  deps: Record<string, string>
  writable: Array<string>
} {
  const files: Array<[string, string]> = []
  const writable: Array<string> = []
  const real = realpathSync(dir)
  // The tree's own folder counts too: a reader who can write there can add a file.
  if (statSync(real).mode & 0o222) writable.push(`.`)
  const walk = (d: string, inNm: boolean) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      const rel = relative(dir, p).split(sep).join(`/`)
      const nm = inNm || name === `node_modules`
      if (st.isSymbolicLink()) {
        if (!nm)
          files.push([
            rel,
            `link:${readlinkSync(p).split(real).join(`<tree>`)}`,
          ])
      } else if (st.isDirectory()) {
        // A node_modules folder and what it holds are left as built (their files may be a shared store's).
        if (!nm && st.mode & 0o222) writable.push(rel)
        walk(p, nm)
      } else {
        if (!nm && st.mode & 0o222) writable.push(rel)
        if (!nm)
          files.push([
            rel,
            `file:${readFileSync(p, `utf8`).split(real).join(`<tree>`)}:${st.mode & 0o111 ? 1 : 0}`,
          ])
      }
    }
  }
  walk(dir, false)
  const snapReal = existsSync(snap) ? realpathSync(snap) : snap
  const deps: Record<string, string> = {}
  for (const [p] of DEPS) {
    let at: string
    try {
      at = realpathSync(join(dir, p))
    } catch {
      deps[p] = `missing`
      continue
    }
    deps[p] = at.startsWith(`${real}/`)
      ? `<tree>/${at.slice(real.length + 1)}`
      : at.startsWith(`${snapReal}/`)
        ? `<snap>/${at.slice(snapReal.length + 1)}`
        : at
  }
  return {
    files: files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    deps,
    writable: writable.sort(),
  }
}

function repoAt(
  cache: string,
  url: string,
  cutoff: string,
  setup: Array<string>,
  treeSetup: Array<string> = [],
  setupTimeoutSec?: number,
): Repo {
  const base = join(cache, `repos`, `x`)
  return {
    name: `x`,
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
    treeSetup,
    url,
    cutoff,
    setup,
    ...(setupTimeoutSec === undefined ? {} : { setupTimeoutSec }),
  }
}

// The upstream is an input, the same on every run (fixed dates): made once per process, removed when it ends.
let shared: { url: string; c1: string; c2: string; c3: string } | undefined
function upstream(_root: string): {
  url: string
  c1: string
  c2: string
  c3: string
} {
  if (!shared) {
    const dir = scratch()
    process.on(`exit`, () => release(dir))
    shared = makeUpstream(dir)
  }
  return shared
}

/** Upstream with C1, then C2, then C3 on top. */
function makeUpstream(root: string): {
  url: string
  c1: string
  c2: string
  c3: string
} {
  const up = join(root, `up`)
  mkdirSync(up)
  git(up, [`init`, `-q`])
  const commit = (entries: Entries, msg: string) => {
    for (const name of readdirSync(up))
      if (name !== `.git`)
        rmSync(join(up, name), { recursive: true, force: true })
    writeEntries(up, entries)
    git(up, [`add`, `-A`])
    git(up, [`commit`, `-q`, `--allow-empty`, `-m`, msg])
    return git(up, [`rev-parse`, `HEAD`])
  }
  const c1 = commit(C1, `c1`)
  const c2 = commit(C2, `c2`)
  const c3 = commit(C3, `c3`)
  return { url: up, c1, c2, c3 }
}

// The snapshot's node_modules: an ordinary dependency, a link to it, a link that leaves the snapshot, the root
// package's link to itself, and links into the workspace (packages/), unscoped and scoped, relative and absolute, a
// .bin link to a file, one two folders down (pnpm's .pnpm store), one in a workspace package's own node_modules, a
// link that resolves nowhere, and a workspace package's node_modules with only an ordinary dependency, which a link
// of the root node_modules reaches (it stays the snapshot's, also in a tree without packages/).
const NM_SETUP = [
  [
    `mkdir -p node_modules/dep node_modules/@s node_modules/.bin node_modules/.pnpm/x/node_modules packages/a/node_modules packages/b/node_modules/dep2`,
    `echo d2 > packages/b/node_modules/dep2/index.js`,
    `ln -s ../packages/b/node_modules/dep2 node_modules/dep2`,
    `echo dep > node_modules/dep/index.js`,
    `ln -s dep node_modules/alias`,
    `ln -s .. node_modules/self`,
    `ln -s missing node_modules/broken`,
    `ln -s /dev/null node_modules/outside`,
    `ln -s ../packages/a node_modules/a`,
    `ln -s ../../packages/b node_modules/@s/b`,
    `ln -s "$PWD/packages/a" node_modules/abs`,
    `ln -s ../../packages/a/cli.js node_modules/.bin/a-cli`,
    `ln -s ../../../../packages/a node_modules/.pnpm/x/node_modules/a`,
    `ln -s ../../b packages/a/node_modules/b`,
  ].join(` && `),
]

/**
 * Paths under the snapshot's node_modules folders, with where each one resolves inside the snapshot (relative to
 * snap/, or absolute when it leaves it): the fixture as NM_SETUP builds it.
 */
const DEPS: Array<[string, string]> = [
  [`node_modules/dep/index.js`, `node_modules/dep/index.js`],
  [`node_modules/alias/index.js`, `node_modules/dep/index.js`],
  [`node_modules/self/src/index.ts`, `src/index.ts`],
  [`node_modules/broken`, `missing`],
  [`node_modules/outside`, `/dev/null`],
  [`node_modules/a/index.js`, `packages/a/index.js`],
  [`node_modules/@s/b/index.js`, `packages/b/index.js`],
  [`node_modules/abs/index.js`, `packages/a/index.js`],
  [`node_modules/.bin/a-cli`, `packages/a/cli.js`],
  [`node_modules/.pnpm/x/node_modules/a/index.js`, `packages/a/index.js`],
  [`packages/a/node_modules/b/index.js`, `packages/b/index.js`],
  [
    `packages/b/node_modules/dep2/index.js`,
    `packages/b/node_modules/dep2/index.js`,
  ],
  [`node_modules/dep2/index.js`, `packages/b/node_modules/dep2/index.js`],
]

/**
 * Where a node_modules path resolves in a tree, given where it resolves in the snapshot (`at`: relative to snap/,
 * absolute when it leaves it, or `missing`) and the paths the tree's commit has (`has`, a file or a folder): as in
 * the snapshot, except that a path the snapshot resolves into its own source (outside every node_modules folder)
 * resolves to the same path in the tree, which the commit may lack. A node_modules folder inside another folder is
 * the tree's only when the commit has that folder.
 */
function resolution(
  path: string,
  at: string,
  has: (p: string) => boolean,
): string {
  const parent = path.slice(0, path.indexOf(`node_modules/`))
  if (at === `missing` || (parent && !has(parent.slice(0, -1))))
    return `missing`
  if (at.startsWith(`/`)) return at
  if (at.split(`/`).includes(`node_modules`)) return `<snap>/${at}`
  return has(at) ? `<tree>/${at}` : `missing`
}

/** A test of a path against a commit's or a tree's files: the path is a file, or a folder that holds one. */
const holds =
  (files: ReadonlyArray<string>) =>
  (p: string): boolean =>
    files.some((f) => f === p || f.startsWith(`${p}/`))

/** Where each of DEPS resolves in the tree of a commit (see `resolution`); a snapshot without node_modules gives none. */
function depsModel(nm: boolean, entries: Entries): Record<string, string> {
  const has = holds(entries.map(([p]) => p))
  return Object.fromEntries(
    DEPS.map(([p, at]) => [p, nm ? resolution(p, at, has) : `missing`]),
  )
}

function release(dir: string): void {
  execFileSync(`chmod`, [`-R`, `u+w`, dir])
  rmSync(dir, { recursive: true, force: true })
}

function scratch(): string {
  mkdirSync(SCRATCH, { recursive: true })
  return mkdtempSync(join(SCRATCH, `trees-`))
}

const seen = (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  c: string,
) => trace.find((o) => o.checkpoint === c)?.value

/** Each history's time bound: a build that never ends, or a throw, is an observation every check rejects. */
const BOUND_MS = 60_000
function bounded<THistory>(
  drive: (
    h: THistory,
    observe: (c: string, v: unknown) => void,
  ) => Promise<void>,
) {
  return async (h: THistory, observe: (c: string, v: unknown) => void) => {
    try {
      await Promise.race([
        drive(h, observe),
        new Promise((_, reject) =>
          AbortSignal.timeout(BOUND_MS).addEventListener(`abort`, () =>
            reject(
              new Error(`the history passed its ${BOUND_MS / 1000} s bound`),
            ),
          ),
        ),
      ])
    } catch (e) {
      observe(
        `threw`,
        (e as Error).message.replace(
          /\/[^ ]*bug-search-oracles\/[^ /]+/g,
          `<root>`,
        ),
      )
    }
  }
}
const noThrow = (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  law: string,
) => differs(`threw`, law, seen(trace, `threw`), undefined)

// ---------- content ----------

interface TreeHist {
  name: string
  /** Whether the snapshot's setup writes node_modules. */
  nm: boolean
  /** Which commit each request asks for, in order. */
  requests: Array<`c1` | `c2` | `c3`>
  /**
   * `gated`: a second reader looks while the tree is still being built; `two`: two builders ask at once; `lost`: the
   * folder a served tree resolves to is deleted (a cache cleaned by hand) before the next request.
   */
  mode?: `gated` | `two` | `lost`
  state: Array<string>
}

const contentHistories: Array<TreeHist> = [
  {
    name: `the cutoff's tree with node_modules`,
    nm: true,
    requests: [`c1`],
    state: [`a snapshot with node_modules`, `a workspace link`],
  },
  {
    name: `a later commit's tree`,
    nm: true,
    requests: [`c2`],
    state: [
      `a snapshot with node_modules`,
      `a later commit`,
      `a workspace link`,
      `a workspace package with newer code`,
    ],
  },
  {
    name: `two commits' trees from one cache`,
    nm: true,
    requests: [`c1`, `c2`],
    state: [`a snapshot with node_modules`, `two trees from one cache`],
  },
  {
    name: `a snapshot without node_modules`,
    nm: false,
    requests: [`c1`],
    state: [`a snapshot without node_modules`],
  },
  {
    name: `a commit that tracks node_modules`,
    nm: true,
    requests: [`c3`],
    state: [`a tracked node_modules`, `a workspace package the commit lacks`],
  },
  {
    name: `a tree asked for again after its folder was deleted`,
    nm: true,
    requests: [`c1`, `c1`],
    mode: `lost`,
    state: [`a tree whose folder was deleted`],
  },
]
const wholeHistories: Array<TreeHist> = [
  {
    name: `a reader looks while the tree is built`,
    nm: true,
    requests: [`c2`],
    mode: `gated`,
    state: [`a tree still being built`],
  },
  {
    name: `two builders at once`,
    nm: true,
    requests: [`c2`],
    mode: `two`,
    state: [`two builders`],
  },
]
const CONTENT_STATES = [...new Set(contentHistories.flatMap((h) => h.state))]
const WHOLE_STATES = [...new Set(wholeHistories.flatMap((h) => h.state))]

/** The snapshot of C1 (with its setup), the cache, and the requests of the history. */
async function snapshotOf(
  root: string,
  h: { nm: boolean },
): Promise<{
  cache: string
  repo: Repo
  troot: string
  url: string
  c1: string
  c2: string
  c3: string
}> {
  const up = upstream(root)
  const cache = join(root, `cache`)
  const repo = repoAt(
    cache,
    up.url,
    up.c1,
    h.nm ? NM_SETUP : [`echo s > s.txt`],
  )
  await snapshotRepo(repo, { cache, log: noWait() })
  return {
    cache,
    repo,
    troot: join(cache, `trees`),
    url: up.url,
    c1: up.c1,
    c2: up.c2,
    c3: up.c3,
  }
}

// A finished snapshot is an input to the tree laws (bench-snapshot judges how it is made): one per variant is made per
// process, and each history builds its trees under a tree root of its own. A history that damages its snapshot's clone
// makes its own (failure, current).
const sharedSnaps = new Map<
  boolean,
  { dir: string; snap: Promise<Awaited<ReturnType<typeof snapshotOf>>> }
>()
async function sharedSnapshot(root: string, nm: boolean) {
  let entry = sharedSnaps.get(nm)
  if (!entry) {
    const dir = scratch()
    process.on(`exit`, () => release(dir))
    entry = { dir, snap: snapshotOf(dir, { nm }) }
    sharedSnaps.set(nm, entry)
  }
  const s = await entry.snap
  const where = entry.dir
  return {
    ...s,
    troot: join(root, `trees`),
    here: (t: string) =>
      t.split(where).join(`<snapshot>`).split(root).join(`<root>`),
  }
}

async function driveContent(
  h: TreeHist,
  observe: (c: string, v: unknown) => void,
) {
  const root = scratch()
  try {
    const s = await sharedSnapshot(root, h.nm)
    const trees = new TreeCache({ root: s.troot, log: () => {} })
    for (const [i, r] of h.requests.entries()) {
      const dir = await trees.tree(s.repo, s[r])
      observe(`tree ${i}`, inspectTree(dir!, s.repo.snap))
      // The folder the tree resolves to goes; its published path stays, now leading nowhere.
      if (h.mode === `lost`) release(realpathSync(dir!))
    }
  } finally {
    release(root)
  }
}

oracleProperty({
  id: `bench-trees.content`,
  law: {
    statement: `For every commit of a finished snapshot, its tree is that commit's archive, read-only outside its node_modules folders (which are left as built), and every path under the snapshot's node_modules folders (its own, and one in any folder the tree has) resolves in the tree as in the snapshot, except that a link into the snapshot's own source (outside every node_modules folder) resolves to the same path in the tree.`,
    authority: `README.md, Runtime state (\`<cache>/trees/<name>-<hash>/<sha>\`: git archive of a commit, node_modules linked from the snapshot) and Sealed snapshots and trees (a tree is built only from a finished snapshot; read-only once built). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: a tree's node_modules matches the snapshot's, except that a link that resolves into the snapshot's own source (a workspace package) resolves to the same path in the tree; the same holds in nested node_modules folders (packages/*/node_modules). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: a tree's node_modules folders are left as built, as a snapshot's are, since an install hard-links their files from a shared store.`,
    limits: `Three commits, one symlink, a nested file, an execute bit, one commit that tracks a node_modules file and has no packages; thirteen node_modules paths, as the fixture's setup makes them; one tree asked for again after the folder it resolved to was deleted. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the promise is for direct imports. Code that imports a workspace package by name loads the tree's copy; a third-party package that imports one (through the pnpm store, or from a hoisted node_modules) loads the snapshot's, since Node resolves a package's own dependencies from where its files live.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: contentHistories, states: CONTENT_STATES },
  label: (h) => h.name,
  model: (h: TreeHist) =>
    h.requests.map((r) => ({
      files: lines(outsideNm(COMMITS[r])),
      deps: depsModel(h.nm, outsideNm(COMMITS[r])),
      writable: [],
    })),
  reached: (h) => h.state,
  driver: bounded(driveContent),
  check: (_h, trace, exp) => {
    const t = noThrow(trace, `content`)
    if (t) return t
    for (const [i, want] of exp.entries()) {
      const got = seen(trace, `tree ${i}`) as
        ReturnType<typeof inspectTree> | undefined
      const verdict = differs(`tree ${i}`, `content`, got, want)
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: `a tree whose workspace package resolves to the snapshot's code`,
      law: `content`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree 0`
            ? {
                ...o,
                value: {
                  ...(o.value as { deps: object }),
                  deps: {
                    ...(o.value as { deps: object }).deps,
                    'node_modules/a/index.js': `<snap>/packages/a/index.js`,
                  },
                },
              }
            : o,
        ),
    },
    {
      name: `a tree whose dependency is not linked`,
      law: `content`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree 0`
            ? {
                ...o,
                value: {
                  ...(o.value as { deps: object }),
                  deps: {
                    ...(o.value as { deps: object }).deps,
                    'node_modules/dep/index.js': `missing`,
                  },
                },
              }
            : o,
        ),
    },
    {
      name: `a tree left writable`,
      law: `content`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree 0`
            ? { ...o, value: { ...(o.value as object), writable: [`src`] } }
            : o,
        ),
    },
  ],
})

// ---------- deps ----------

// The same law over generated node_modules layouts, judged on `linkDeps` and `snapshotDeps` alone: they run
// synchronously, with no timer and no process, so their work is a count, and the fast paths they take are judged by
// the work bound: a folder with no workspace link is linked whole, only a link is resolved, and a second tree of the
// same build reads the snapshot's node_modules from memory. A rebuilt snapshot (a new seal, here with a workspace
// link added) is read again.

const PKGS = [`a`, `b`, `c`] as const
type Pkg = (typeof PKGS)[number]
const KINDS = [
  `dep`,
  `link to a dep`,
  `workspace`,
  `absolute workspace`,
  `root`,
  `outside`,
  `dangling`,
  `scoped workspace`,
  `deep workspace`,
  `bin`,
  `into a nested folder`,
] as const
type Kind = (typeof KINDS)[number]
interface DepEntry {
  kind: Kind
  pkg: Pkg
}
interface Layout {
  /** The root node_modules's entries, or null when the snapshot has none. */
  root: Array<DepEntry> | null
  /** Each package's own node_modules entries, or null for none. */
  nested: Record<Pkg, Array<DepEntry> | null>
  /** The packages the tree's commit has. */
  tree: Record<Pkg, boolean>
  /** The second tree: of the same build, or after a rebuild that adds the root link `node_modules/r` to packages/a. */
  again: `same build` | `rebuilt`
  /** The snapshot's root node_modules is a link to a real folder, `.nm` (a setup that links its dependencies in). */
  rootLinked: boolean
  /** The tree's commit makes packages/a a link to packages/b, so its packages/a is no folder of the tree's own. */
  alias: boolean
}
const depEntries = fc.option(
  fc.array(
    fc.record({
      kind: fc.constantFrom(...KINDS),
      pkg: fc.constantFrom(...PKGS),
    }),
    { maxLength: 4 },
  ),
  { nil: null },
)
const layoutArb: fc.Arbitrary<Layout> = fc.record({
  root: depEntries,
  nested: fc.record({ a: depEntries, b: depEntries, c: depEntries }),
  tree: fc.record({ a: fc.boolean(), b: fc.boolean(), c: fc.boolean() }),
  again: fc.constantFrom(`same build` as const, `rebuilt` as const),
  rootLinked: fc.boolean(),
  alias: fc.boolean(),
})

/**
 * One snapshot entry as a layout places it: a file and a link to make (paths relative to snap/; `<snap>` in a
 * link's text stands for the snapshot's absolute path), the path to look up, and where it resolves in the snapshot.
 */
interface Placed {
  file?: string
  link?: readonly [string, string]
  probe: string
  at: string
}
const WORKSPACE_KINDS: ReadonlyArray<Kind> = [
  `workspace`,
  `absolute workspace`,
  `root`,
  `scoped workspace`,
  `deep workspace`,
  `bin`,
]

/** The node_modules folders of a layout: each path, a tag, and its entries (null when the snapshot has none). */
const depFolders = (
  l: Layout,
): Array<readonly [string, string, Array<DepEntry> | null]> => [
  [`node_modules`, `root`, l.root],
  ...PKGS.map((x) => [`packages/${x}/node_modules`, x, l.nested[x]] as const),
]

/** The snapshot entries of a layout: each kind is one shape of link or folder that a package manager writes. */
function placed(l: Layout): Array<Placed> {
  const out: Array<Placed> = []
  for (const [f, tag, entries] of depFolders(l))
    for (const [i, e] of (entries ?? []).entries()) {
      const n = `${f}/e${i}`
      const pkg = `packages/${e.pkg}`
      // A relative link at `at` to `to`, both relative to snap/.
      const rel = (at: string, to: string) =>
        [at, posix.relative(posix.dirname(at), to)] as const
      const q = `${pkg}/node_modules/q-${tag}-${i}`
      const shapes: Record<Kind, () => Placed> = {
        dep: () => ({
          file: `${n}/index.js`,
          probe: `${n}/index.js`,
          at: `${n}/index.js`,
        }),
        'link to a dep': () => ({
          file: `${n}-t/index.js`,
          link: [n, `e${i}-t`],
          probe: `${n}/index.js`,
          at: `${n}-t/index.js`,
        }),
        workspace: () => ({
          link: rel(n, pkg),
          probe: `${n}/index.js`,
          at: `${pkg}/index.js`,
        }),
        'absolute workspace': () => ({
          link: [n, `<snap>/${pkg}`],
          probe: `${n}/index.js`,
          at: `${pkg}/index.js`,
        }),
        root: () => ({
          link: rel(n, `.`),
          probe: `${n}/src/index.ts`,
          at: `src/index.ts`,
        }),
        outside: () => ({ link: [n, `/dev/null`], probe: n, at: `/dev/null` }),
        dangling: () => ({
          link: [n, `nowhere-${i}`],
          probe: n,
          at: `missing`,
        }),
        'scoped workspace': () => ({
          link: rel(`${f}/@s/e${i}`, pkg),
          probe: `${f}/@s/e${i}/index.js`,
          at: `${pkg}/index.js`,
        }),
        'deep workspace': () => ({
          link: rel(`${f}/.pnpm/e${i}/node_modules/${e.pkg}`, pkg),
          probe: `${f}/.pnpm/e${i}/node_modules/${e.pkg}/index.js`,
          at: `${pkg}/index.js`,
        }),
        bin: () => ({
          link: rel(`${f}/.bin/e${i}`, `${pkg}/index.js`),
          probe: `${f}/.bin/e${i}`,
          at: `${pkg}/index.js`,
        }),
        'into a nested folder': () => ({
          file: `${q}/index.js`,
          link: rel(n, q),
          probe: `${n}/index.js`,
          at: `${q}/index.js`,
        }),
      }
      out.push(shapes[e.kind]())
    }
  return out
}

/** The rebuild's link: what the second tree of a rebuilt snapshot has besides the layout. */
const REBUILT: Placed = {
  link: [`node_modules/r`, `../packages/a`],
  probe: `node_modules/r/index.js`,
  at: `packages/a/index.js`,
}
const secondPlaced = (l: Layout): Array<Placed> => [
  ...placed(l),
  ...(l.again === `rebuilt` ? [REBUILT] : []),
]

/** The tree's commit: its source file and the packages it has (packages/a is a link, not a file, under `alias`). */
const treeFiles = (l: Layout): Array<string> => [
  `src/index.ts`,
  ...PKGS.filter((x) => l.tree[x] && !(l.alias && x === `a`)).map(
    (x) => `packages/${x}/index.js`,
  ),
]
/** A path of the tree as its commit resolves it: under `alias`, packages/a is packages/b. */
const canonical = (l: Layout, p: string): string =>
  l.alias && (p === `packages/a` || p.startsWith(`packages/a/`))
    ? `packages/b${p.slice(`packages/a`.length)}`
    : p
/** Where a snapshot path is, by its real location: under `rootLinked`, the root node_modules is `.nm`. */
const realAt = (l: Layout, at: string): string =>
  l.rootLinked && (at === `node_modules` || at.startsWith(`node_modules/`))
    ? `.nm${at.slice(`node_modules`.length)}`
    : at
/**
 * Where each placed path resolves in a tree of the layout: `resolution`, with the root node_modules at its real
 * folder, and, under `alias`, a path through packages/a read as the same path through packages/b (whose own
 * node_modules entries the tree then reaches, or nothing).
 */
function treeResolutions(
  l: Layout,
  entries: Array<Placed>,
): Record<string, string> {
  const files = holds(treeFiles(l))
  const has = (p: string) => files(canonical(l, p))
  const byProbe = new Map(entries.map((e) => [e.probe, e.at]))
  const resolve1 = (probe: string, at: string): string => {
    // The snapshot's root itself (a folder on the way to a root link's path): the tree's root.
    if (at === ``) return `<tree>`
    const r = resolution(probe, at, has)
    if (r.startsWith(`<snap>/`)) return `<snap>/${realAt(l, r.slice(7))}`
    if (r.startsWith(`<tree>/`)) {
      const p = canonical(l, r.slice(7))
      return has(p) ? `<tree>/${p}` : `missing`
    }
    return r
  }
  return Object.fromEntries(
    entries.map((e) => {
      const c = canonical(l, e.probe)
      if (c === e.probe) return [e.probe, resolve1(e.probe, e.at)]
      // A path through the aliased folder: the tree's packages/b holds it, if b's own node_modules does, as one of b's
      // paths or a folder on the way to one (where it resolves: the same prefix of that path's target).
      // packages/a leads nowhere when the commit has no packages/b.
      if (!files(`packages/b`)) return [e.probe, `missing`]
      const exact = byProbe.get(c)
      if (exact !== undefined) return [e.probe, resolve1(c, exact)]
      for (const [probe, at] of byProbe) {
        const rest = probe.slice(c.length)
        const whole = `/${at}`
        if (probe.startsWith(`${c}/`) && whole.endsWith(rest))
          return [
            e.probe,
            resolve1(c, whole.slice(1, whole.length - rest.length)),
          ]
      }
      return [e.probe, `missing`]
    }),
  )
}

function depsReached(l: Layout): Array<string> {
  const out = new Set<string>()
  const has = holds(treeFiles(l))
  out.add(
    l.again === `rebuilt` ? `a rebuilt snapshot` : `a second tree of one build`,
  )
  for (const x of PKGS)
    if (l.nested[x] !== null && !l.tree[x])
      out.add(`a nested folder the tree lacks`)
  if (l.rootLinked && l.root?.length) out.add(`a symlinked node_modules`)
  if (l.alias && l.nested.a !== null && l.nested.b !== null && l.tree.b)
    out.add(`a package the commit makes a link`)
  for (const [f, , entries] of depFolders(l)) {
    const parent = posix.dirname(f)
    if (!entries?.length || (parent !== `.` && !has(parent))) continue
    if (!entries.some((e) => WORKSPACE_KINDS.includes(e.kind)))
      out.add(`a folder with no workspace link`)
    for (const e of entries) {
      if (WORKSPACE_KINDS.includes(e.kind)) {
        out.add(`a workspace link`)
        if (e.kind !== `root` && !l.tree[e.pkg])
          out.add(`a workspace package the tree lacks`)
      }
      if (e.kind === `into a nested folder` && !l.tree[e.pkg])
        out.add(`a link into a nested folder the tree lacks`)
    }
  }
  return [...out]
}

const noNested: Layout[`nested`] = { a: null, b: null, c: null }
const allPkgs: Layout[`tree`] = { a: true, b: true, c: true }
const DEPS_CONSTRUCTED: Array<{ name: string; layout: Layout }> = [
  {
    name: `a workspace link`,
    layout: {
      root: [
        { kind: `workspace`, pkg: `a` },
        { kind: `dep`, pkg: `a` },
      ],
      nested: noNested,
      tree: allPkgs,
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    name: `a workspace package the tree lacks`,
    layout: {
      root: [{ kind: `scoped workspace`, pkg: `b` }],
      nested: noNested,
      tree: { a: true, b: false, c: true },
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    name: `a nested folder the tree lacks`,
    layout: {
      root: null,
      nested: { a: null, b: null, c: [{ kind: `workspace`, pkg: `a` }] },
      tree: { a: true, b: true, c: false },
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    name: `a folder with no workspace link`,
    layout: {
      root: [
        { kind: `dep`, pkg: `a` },
        { kind: `link to a dep`, pkg: `a` },
        { kind: `outside`, pkg: `a` },
      ],
      nested: noNested,
      tree: allPkgs,
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    name: `a link into a nested folder the tree lacks`,
    layout: {
      root: [{ kind: `into a nested folder`, pkg: `c` }],
      nested: noNested,
      tree: { a: true, b: true, c: false },
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
]
DEPS_CONSTRUCTED.push(
  {
    name: `a second tree of one build`,
    layout: {
      root: [{ kind: `workspace`, pkg: `b` }],
      nested: noNested,
      tree: allPkgs,
      again: `same build`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    name: `a rebuilt snapshot`,
    layout: {
      root: null,
      nested: noNested,
      tree: allPkgs,
      again: `rebuilt`,
      rootLinked: false,
      alias: false,
    },
  },
  {
    // A setup that links node_modules to a folder of its own: the tree still gets every dependency (C113).
    name: `a symlinked node_modules`,
    layout: {
      root: [
        { kind: `dep`, pkg: `a` },
        { kind: `link to a dep`, pkg: `a` },
        { kind: `workspace`, pkg: `b` },
      ],
      nested: noNested,
      tree: allPkgs,
      again: `same build`,
      rootLinked: true,
      alias: false,
    },
  },
  {
    // The commit makes packages/a a link to packages/b: a's node_modules is no folder of the tree's own (C114).
    name: `a package the commit makes a link`,
    layout: {
      root: [{ kind: `workspace`, pkg: `a` }],
      nested: {
        a: [{ kind: `dep`, pkg: `a` }],
        b: [{ kind: `dep`, pkg: `b` }],
        c: null,
      },
      tree: allPkgs,
      again: `same build`,
      rootLinked: false,
      alias: true,
    },
  },
)
const DEPS_STATES = DEPS_CONSTRUCTED.map((c) => c.name)

/** Where `path` resolves under `tree`: `<tree>/…`, `<snap>/…`, another absolute path, or `missing`. */
function resolvedIn(tree: string, snap: string, path: string): string {
  let at: string
  try {
    at = realpathSync(join(tree, path))
  } catch {
    return `missing`
  }
  const [t, s] = [realpathSync(tree), realpathSync(snap)]
  if (at === t) return `<tree>`
  if (at === s) return `<snap>`
  return at.startsWith(`${t}/`)
    ? `<tree>/${at.slice(t.length + 1)}`
    : at.startsWith(`${s}/`)
      ? `<snap>/${at.slice(s.length + 1)}`
      : at
}

oracleProperty({
  id: `bench-trees.deps`,
  law: {
    statement: `For every snapshot's node_modules folders, linkDeps gives a tree paths that resolve as in the snapshot, except that a link into the snapshot's own source (outside every node_modules folder) resolves to the same path in the tree; a node_modules folder inside a folder the tree lacks is left out.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: a tree's node_modules matches the snapshot's, except that a link that resolves into the snapshot's own source (a workspace package) resolves to the same path in the tree; the same holds in nested node_modules folders (packages/*/node_modules).`,
    limits: `A root node_modules (a folder, or a link to one) and three packages' own; up to four entries per folder, of eleven shapes; the tree's commit has the snapshot's source file and a subset of its packages, and may make packages/a a link to packages/b; two trees per history, the second of the same build or of a rebuild that adds one workspace link. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the promise is for direct imports. Code that imports a workspace package by name loads the tree's copy; a third-party package that imports one (through the pnpm store, or from a hoisted node_modules) loads the snapshot's, since Node resolves a package's own dependencies from where its files live.`,
  },
  owns: [`src/trees.ts#linkDeps`, `src/trees.ts#snapshotDeps`],
  work: { ratio: 1 },
  histories: {
    arbitrary: layoutArb,
    runs: 50,
    fixedSeeds: [20261130],
    states: DEPS_STATES,
    constructed: DEPS_CONSTRUCTED.map((c) => ({
      name: c.name,
      enters: [c.name],
      build: (): Layout => c.layout,
    })),
  },
  model: (l: Layout) => ({
    first: treeResolutions(l, placed(l)),
    second: treeResolutions(l, secondPlaced(l)),
  }),
  reached: depsReached,
  driver: (l: Layout, observe) => {
    mkdirSync(SCRATCH, { recursive: true })
    const root = mkdtempSync(join(SCRATCH, `deps-`))
    try {
      const snap = join(root, `snap`)
      const tree = join(root, `tree`)
      const tree2 = join(root, `tree2`)
      const write = (base: string, p: string) => {
        mkdirSync(dirname(join(base, p)), { recursive: true })
        writeFileSync(join(base, p), `${p}\n`)
      }
      for (const x of PKGS) write(snap, `packages/${x}/index.js`)
      write(snap, `src/index.ts`)
      for (const p of treeFiles(l)) {
        write(tree, p)
        write(tree2, p)
      }
      if (l.alias)
        for (const t of [tree, tree2]) {
          mkdirSync(join(t, `packages`), { recursive: true })
          symlinkSync(`b`, join(t, `packages`, `a`))
        }
      if (l.rootLinked && l.root !== null) {
        mkdirSync(join(snap, `.nm`))
        symlinkSync(`.nm`, join(snap, `node_modules`))
      }
      // Each folder the layout names exists, also with no entries.
      for (const [f, , entries] of depFolders(l))
        if (entries !== null) mkdirSync(join(snap, f), { recursive: true })
      const make = (e: Placed) => {
        if (e.file) write(snap, e.file)
        if (e.link) {
          const at = join(snap, e.link[0])
          mkdirSync(dirname(at), { recursive: true })
          symlinkSync(e.link[1].replace(`<snap>`, snap), at)
        }
      }
      placed(l).forEach(make)
      const look = (t: string, entries: Array<Placed>) =>
        Object.fromEntries(
          entries.map((e) => [e.probe, resolvedIn(t, snap, e.probe)]),
        )
      try {
        linkDeps(snap, tree, snapshotDeps(snap, `build 1`))
        observe(`first`, look(tree, placed(l)))
        // The second tree: the same build, or a rebuild (a new seal) whose node_modules gained a workspace link.
        if (l.again === `rebuilt`) make(REBUILT)
        const seal = l.again === `rebuilt` ? `build 2` : `build 1`
        linkDeps(snap, tree2, snapshotDeps(snap, seal))
        observe(`second`, look(tree2, secondPlaced(l)))
      } catch (e) {
        observe(`threw`, (e as Error).message.split(root).join(`<root>`))
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
  check: (_l, trace, exp) =>
    noThrow(trace, `deps`) ??
    differs(`first`, `deps`, seen(trace, `first`), exp.first) ??
    differs(`second`, `deps`, seen(trace, `second`), exp.second) ??
    pass,
  calibrations: [
    {
      name: `a workspace link that reaches the snapshot's code`,
      law: `deps`,
      history: { constructed: `a workspace link` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `first`
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  'node_modules/e0/index.js': `<snap>/packages/a/index.js`,
                },
              }
            : o,
        ),
    },
  ],
})

// ---------- whole ----------

/** The tree root of the cache: names of the finished trees (commit shas), per repo directory. */
function treeNames(troot: string): Array<string> {
  if (!existsSync(troot)) return []
  return readdirSync(troot).flatMap((d) =>
    readdirSync(join(troot, d)).filter((n) => /^[0-9a-f]{40}$/.test(n)),
  )
}

async function driveWhole(
  h: TreeHist,
  observe: (c: string, v: unknown) => void,
) {
  const root = scratch()
  try {
    const s = await sharedSnapshot(root, true)
    const gate = join(root, `gate`)
    const started = join(root, `started`)
    const troot = s.troot
    // A short limit, and the gate opened whatever happens, so a waiting command never outlives the history.
    const repo = {
      ...s.repo,
      treeSetup: [
        `touch '${started}'; while [ ! -e '${gate}' ]; do sleep 0.02; done`,
      ],
      setupTimeoutSec: 10,
    }
    const sha = s.c2
    try {
      if (h.mode === `gated`) {
        const first = new TreeCache({ root: troot, log: () => {} })
        const pending = first.tree(repo, sha)
        // Wait until the tree setup is running, or the build has ended (a build that fails first ends the wait; its
        // error is seen when it is awaited below), then look at the tree root.
        const build = { settled: false }
        pending.then(
          () => (build.settled = true),
          () => (build.settled = true),
        )
        while (!existsSync(started) && !build.settled)
          await new Promise((r) => setTimeout(r, 5))
        observe(`visible while built`, treeNames(troot))
        writeFileSync(gate, ``)
        const dir = await pending
        observe(`tree`, inspectTree(dir!, repo.snap))
      } else {
        writeFileSync(gate, ``)
        const [a, b] = await Promise.all([
          new TreeCache({ root: troot, log: () => {} }).tree(repo, sha),
          new TreeCache({ root: troot, log: () => {} }).tree(repo, sha),
        ])
        observe(`tree`, inspectTree(a!, repo.snap))
        observe(`paths`, a === b ? `the same tree` : `two trees`)
        // Whichever builder lost leaves nothing beside the tree: the folder holds the tree's path, and the folder it
        // resolves to, nothing else.
        const own = new Set([basename(a!), basename(realpathSync(a!))])
        observe(
          `beside`,
          readdirSync(dirname(a!)).filter((n) => !own.has(n)),
        )
      }
    } finally {
      writeFileSync(gate, ``)
    }
  } finally {
    release(root)
  }
}

oracleProperty({
  id: `bench-trees.whole`,
  law: {
    statement: `For every commit of a finished snapshot, a reader never sees a partial tree, and two builders of the same tree get the same tree, complete.`,
    authority: `README.md, Trees and their node_modules (a tree is built only from a finished snapshot, and a tree's marker is written last, so it is complete when it exists) and Runtime state (\`<cache>/trees/<name>-<hash>/<sha>\`).`,
    limits: `The gate is a file that a tree-setup command waits for; the history polls for the command to start. Two builders run in one process.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: wholeHistories, states: WHOLE_STATES },
  label: (h) => h.name,
  model: () => ({
    visible: [] as Array<string>,
    tree: lines(C2),
    deps: depsModel(true, C2),
  }),
  reached: (h) => h.state,
  driver: bounded(driveWhole),
  check: (h, trace, exp) => {
    const t = noThrow(trace, `whole`)
    if (t) return t
    if (h.mode === `gated`) {
      const v = differs(
        `visible while built`,
        `whole`,
        seen(trace, `visible while built`),
        exp.visible,
      )
      if (v) return v
    }
    const tree = seen(trace, `tree`) as
      ReturnType<typeof inspectTree> | undefined
    const want = {
      files: exp.tree,
      deps: exp.deps,
      writable: [] as Array<string>,
    }
    const verdict = differs(`tree`, `whole`, tree, want)
    if (verdict) return verdict
    if (h.mode === `two`) {
      const paths = seen(trace, `paths`)
      return (
        differs(
          `paths`,
          `whole`,
          paths,
          `the same tree`,
          `two builders got two different trees`,
        ) ??
        differs(
          `beside`,
          `whole`,
          seen(trace, `beside`),
          [],
          `a builder left its temporary folder`,
        ) ??
        pass
      )
    }
    return pass
  },
  calibrations: [
    {
      name: `a partial tree that a reader sees`,
      law: `whole`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `visible while built`
            ? { ...o, value: [`0000000000000000000000000000000000000000`] }
            : o,
        ),
    },
  ],
})

// ---------- current ----------

/** One event of a snapshot's life: rebuild it with new output, make it unfinished, remove it, or ask for a tree. */
// `vanish`: the snapshot's folder is removed and its marker kept, so it is not finished either. `across`: a tree is
// asked for while the snapshot is rebuilt with the other output: during its build (after its tree setup copied the
// old output), or, when the tree is already built, right after it is served. A refused request rebuilds nothing.
// `churn`: a tree is asked for while the snapshot is rebuilt during each of its tries, so the request fails once it
// has tried TREE_TRIES times.
const EVENTS = [
  `snap-1`,
  `snap-2`,
  `tree`,
  `unfinish`,
  `remove`,
  `vanish`,
  `across`,
  `churn`,
] as const
/** The tries a tree request makes while its snapshot keeps being rebuilt (decision, 2026-12-01). */
const TREE_TRIES = 3
type Event = (typeof EVENTS)[number]
interface CurrentHist {
  events: Array<Event>
}
const currentArb: fc.Arbitrary<CurrentHist> = fc.record({
  events: fc.array(fc.constantFrom(...EVENTS), { maxLength: 5 }),
})

const CONSTRUCTED = [
  {
    name: `a tree after a rebuild with new output`,
    events: [`snap-1`, `tree`, `snap-2`, `tree`] as Array<Event>,
  },
  {
    name: `a tree after the snapshot is removed`,
    events: [`snap-1`, `tree`, `remove`, `tree`] as Array<Event>,
  },
  {
    name: `a tree while the snapshot is unfinished`,
    events: [`snap-1`, `unfinish`, `tree`] as Array<Event>,
  },
  {
    name: `a tree after the snapshot folder vanished`,
    events: [`snap-1`, `tree`, `vanish`, `tree`] as Array<Event>,
  },
  {
    name: `a tree built while the snapshot is rebuilt`,
    events: [`snap-1`, `across`, `tree`] as Array<Event>,
  },
  {
    name: `a built tree served before a rebuild`,
    events: [`snap-1`, `tree`, `across`, `tree`] as Array<Event>,
  },
  {
    name: `a tree whose snapshot is rebuilt during every try`,
    events: [`snap-1`, `churn`, `tree`] as Array<Event>,
  },
]
const CURRENT_STATES = CONSTRUCTED.map((c) => c.name)

/** The model's state after each event: finished or not, the setup output the snapshot holds, and which rebuild made it. */
function currentModel(h: CurrentHist): Array<{
  at: number
  refused: boolean
  churned?: true
  gen?: string
  seal?: number
}> {
  let finished = false
  let variant = ``
  let seal = 0
  const out: Array<{
    at: number
    refused: boolean
    churned?: true
    gen?: string
    seal?: number
  }> = []
  // The builds whose tree of the commit is already built: a request then serves that tree, without building.
  const built = new Set<number>()
  for (const [at, ev] of h.events.entries()) {
    if (ev === `snap-1` || ev === `snap-2`) {
      finished = true
      variant = ev === `snap-1` ? `v1` : `v2`
      seal += 1
    } else if (ev === `unfinish`) finished = false
    else if (ev === `remove` || ev === `vanish`) finished = false
    else if (!finished) out.push({ at, refused: true })
    else if (ev === `churn`) {
      // Rebuilt during each try: the request fails, and the snapshot is a build TREE_TRIES rebuilds later.
      out.push({ at, refused: true, churned: true })
      for (let t = 0; t < TREE_TRIES; t++) {
        variant = variant === `v1` ? `v2` : `v1`
        seal += 1
      }
    } else if (ev === `tree` || built.has(seal)) {
      out.push({ at, refused: false, gen: variant, seal })
      built.add(seal)
      // The rebuild comes after the tree is served.
      if (ev === `across`) {
        variant = variant === `v1` ? `v2` : `v1`
        seal += 1
      }
    } else {
      // A build the rebuild overtakes: the tree served is the new build's.
      variant = variant === `v1` ? `v2` : `v1`
      seal += 1
      out.push({ at, refused: false, gen: variant, seal })
      built.add(seal)
    }
  }
  return out
}

function currentReached(h: CurrentHist): Array<string> {
  const e = h.events
  const served = currentModel(h).filter((m) => !m.refused)
  const out: Array<string> = []
  if (served.some((m, j) => served.slice(0, j).some((p) => p.gen !== m.gen)))
    out.push(`a tree after a rebuild with new output`)
  // An event's state is entered by a request that comes after it and before the next rebuild, which undoes it.
  const before = (event: Event) =>
    e.some((ev, i) => {
      if (ev !== event) return false
      const rest = e.slice(i + 1)
      const rebuild = rest.findIndex((x) => x === `snap-1` || x === `snap-2`)
      return (rebuild < 0 ? rest : rest.slice(0, rebuild)).includes(`tree`)
    })
  if (before(`remove`)) out.push(`a tree after the snapshot is removed`)
  if (before(`unfinish`)) out.push(`a tree while the snapshot is unfinished`)
  if (before(`vanish`)) out.push(`a tree after the snapshot folder vanished`)
  if (currentModel(h).some((m) => m.churned))
    out.push(`a tree whose snapshot is rebuilt during every try`)
  // An `across` served with the new output was overtaken during its build; one served with the old, after it.
  const gens = new Map(currentModel(h).map((m) => [m.at, m]))
  const priorGen = (at: number) => {
    let g = ``
    for (const [i, ev] of e.entries()) {
      if (i >= at) break
      if (ev === `snap-1`) g = `v1`
      else if (ev === `snap-2`) g = `v2`
      else if (ev === `across` && !gens.get(i)?.refused)
        g = g === `v1` ? `v2` : `v1`
      else if (ev === `churn` && gens.get(i)?.churned)
        for (let t = 0; t < TREE_TRIES; t++) g = g === `v1` ? `v2` : `v1`
    }
    return g
  }
  for (const [i, ev] of e.entries()) {
    const m = gens.get(i)
    if (ev !== `across` || !m || m.refused) continue
    out.push(
      m.gen === priorGen(i)
        ? `a built tree served before a rebuild`
        : `a tree built while the snapshot is rebuilt`,
    )
  }
  return [...new Set(out)]
}

async function driveCurrent(
  h: CurrentHist,
  observe: (c: string, v: unknown) => void,
) {
  const root = scratch()
  // The trees served so far, by directory: an event records which earlier one it shares, not the path.
  const served: Array<string> = []
  // The tree setup copies the snapshot's output, says it has, and waits at a gate that is open except during `across`.
  const gate = join(root, `gate`)
  const started = join(root, `started`)
  // Each try of a tree setup is numbered: it marks `try-<n>` and also goes on at `ack-<n>` (for `churn`).
  const tries = join(root, `tries`)
  const tryFile = (kind: `try` | `ack`, n: number) => join(root, `${kind}-${n}`)
  writeFileSync(gate, ``)
  try {
    const up = upstream(root)
    const cache = join(root, `cache`)
    const troot = join(cache, `trees`)
    const done = join(cache, `repos`, `x`, `snap.done.json`)
    const snap = join(cache, `repos`, `x`, `snap`)
    const repo = (v: string) =>
      repoAt(
        cache,
        up.url,
        up.c1,
        [
          `echo ${v} > gen.txt`,
          `mkdir -p node_modules/dep && echo ${v} > node_modules/dep/index.txt`,
        ],
        [
          `cp "$SNAP/gen.txt" tree-gen.txt; n=$(( $(cat '${tries}' 2>/dev/null || echo 0) + 1 )); echo $n > '${tries}'; : > '${started}'; : > '${root}/try-'$n; while [ ! -e '${gate}' ] && [ ! -e '${root}/ack-'$n ]; do sleep 0.02; done`,
        ],
      )
    const trees = new TreeCache({ root: troot, log: () => {} })
    let variant = `v1`
    let current = repo(variant)
    // What a reader of a served tree finds: the output its setup copied, and its dependency (a link into the snapshot).
    const look = (dir: string) => {
      const gen = readFileSync(join(dir, `tree-gen.txt`), `utf8`).trim()
      let nm: string | null = null
      try {
        nm = readFileSync(
          join(dir, `node_modules`, `dep`, `index.txt`),
          `utf8`,
        ).trim()
      } catch {
        nm = null
      }
      return { gen, nm }
    }
    for (const [i, ev] of h.events.entries()) {
      if (ev === `snap-1` || ev === `snap-2`) {
        variant = ev === `snap-1` ? `v1` : `v2`
        current = repo(variant)
        await snapshotRepo(current, { cache, force: true, log: noWait() })
      } else if (ev === `unfinish`) rmSync(done, { force: true })
      else if (ev === `remove` || ev === `vanish`) {
        if (existsSync(snap)) execFileSync(`chmod`, [`-R`, `u+w`, snap])
        rmSync(snap, { recursive: true, force: true })
        if (ev === `remove`) rmSync(done, { force: true })
      } else if (ev === `churn`) {
        // The snapshot is rebuilt during each try; past twice the cap, the driver stops rebuilding, so an endless
        // retry ends (served, which the check rejects) and the driver stays bounded.
        try {
          rmSync(gate)
          const first =
            (existsSync(tries) ? Number(readFileSync(tries, `utf8`)) : 0) + 1
          const pending = trees.tree(current, up.c1)
          const build = { settled: false }
          pending.then(
            () => (build.settled = true),
            () => (build.settled = true),
          )
          for (let n = first; n < first + 2 * TREE_TRIES; n++) {
            while (!existsSync(tryFile(`try`, n)) && !build.settled)
              await new Promise((r) => setTimeout(r, 5))
            if (build.settled) break
            variant = variant === `v1` ? `v2` : `v1`
            current = repo(variant)
            await snapshotRepo(current, { cache, force: true, log: noWait() })
            writeFileSync(tryFile(`ack`, n), ``)
          }
          writeFileSync(gate, ``)
          await pending
          observe(`event ${i}`, { served: true })
        } catch (e) {
          const message = (e as Error).message
          observe(`event ${i}`, {
            served: false,
            named: message.includes(`run: bug-search snapshot x`),
            churned: /rebuilt during each of 3 tries/.test(message),
          })
        } finally {
          writeFileSync(gate, ``)
        }
      } else {
        try {
          if (ev === `across`) {
            rmSync(gate)
            rmSync(started, { force: true })
          }
          const pending = trees.tree(current, up.c1)
          // A tree served before the rebuild is read when it is served, as a reader then would.
          let read: { gen: string; nm: string | null } | undefined
          if (ev === `across`)
            try {
              const build = { settled: false, served: false }
              pending.then(
                () => ((build.settled = true), (build.served = true)),
                () => (build.settled = true),
              )
              while (!existsSync(started) && !build.settled)
                await new Promise((r) => setTimeout(r, 5))
              if (build.served) read = look((await pending)!)
              // A refused request rebuilds nothing; a building or served one sees the snapshot rebuilt.
              if (existsSync(started) || build.served) {
                variant = variant === `v1` ? `v2` : `v1`
                current = repo(variant)
                await snapshotRepo(current, {
                  cache,
                  force: true,
                  log: noWait(),
                })
              }
            } finally {
              writeFileSync(gate, ``)
            }
          const dir = await pending
          const { gen, nm } = read ?? look(dir!)
          let pathId = served.indexOf(dir!)
          if (pathId < 0) pathId = served.push(dir!) - 1
          observe(`event ${i}`, { served: true, pathId, gen, nm })
        } catch (e) {
          // A refusal names the command that makes the snapshot.
          observe(`event ${i}`, {
            served: false,
            named: (e as Error).message.includes(`run: bug-search snapshot x`),
          })
        }
      }
    }
  } finally {
    release(root)
  }
}

/** The current-tree law, shared by its two properties. */
const CURRENT_LAW = {
  statement: `For every tree served, its snapshot is finished, and the tree was built from that snapshot as it is now: a rebuilt snapshot gets new trees, so a tree of an earlier build is never served after a rebuild; a tree request whose snapshot is rebuilt during each of its 3 tries fails, naming the rebuilds.`,
  authority: `README.md, Trees and their node_modules ("A tree is built only from a finished snapshot": a manifest repo's snap.done.json must exist before any tree of it is built or used). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: concurrent snapshot runs on one repo are supported; a tree reader takes no lock, so a tree built while its snapshot is rebuilt is not served for the new build. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the retries are capped; a request whose snapshot keeps being rebuilt fails after 3 tries.`,
  limits: `One commit; the snapshot's output is one file and one node_modules file, which a tree-setup command copies. Rebuilds use a new output each time, so the two builds differ. A rebuild during a tree's build comes after its tree setup copied the snapshot's output; one after a built tree is served comes once it is read.`,
}

oracleProperty({
  id: `bench-trees.current`,
  law: CURRENT_LAW,
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: {
    arbitrary: currentArb,
    runs: 8,
    fixedSeeds: [20261124],
    states: CURRENT_STATES,
    constructed: CONSTRUCTED.map((c) => ({
      name: c.name,
      enters: [c.name],
      build: (): CurrentHist => ({ events: c.events }),
    })),
    bases: 1,
  },
  model: (h: CurrentHist) => currentModel(h),
  reached: (h: CurrentHist) => currentReached(h),
  driver: bounded(driveCurrent),
  check: (h, trace, exp) => {
    const t = noThrow(trace, `current`)
    if (t) return t
    const servedEvents: Array<{ seal: number; pathId: number }> = []
    for (const want of exp) {
      const got = seen(trace, `event ${want.at}`) as
        | { served: boolean; pathId?: number; gen?: string; nm?: string | null }
        | undefined
      // A refusal is judged by the reason it owes: the rebuilds, or the snapshot command.
      const reason = (key: `named` | `churned`) =>
        got && !got.served
          ? { served: false, [key]: (got as Record<string, unknown>)[key] }
          : got
      if (want.churned) {
        const v = differs(
          `event ${want.at}`,
          `current`,
          reason(`churned`),
          { served: false, churned: true },
          `a tree request whose snapshot was rebuilt during every try did not fail, naming the rebuilds`,
        )
        if (v) return v
        continue
      }
      if (want.refused) {
        const v = differs(
          `event ${want.at}`,
          `current`,
          reason(`named`),
          { served: false, named: true },
          `a tree was served without a finished snapshot, or its refusal did not name the snapshot command`,
        )
        if (v) return v
        continue
      }
      const v = differs(
        `event ${want.at}`,
        `current`,
        got?.served === true ? { gen: got.gen, nm: got.nm } : got,
        { gen: want.gen, nm: want.gen },
      )
      if (v) return v
      servedEvents.push({ seal: want.seal!, pathId: got!.pathId! })
    }
    for (const a of servedEvents)
      for (const b of servedEvents) {
        if (a.seal !== b.seal && a.pathId === b.pathId)
          return (
            differs(
              `paths`,
              `current`,
              a.pathId !== b.pathId,
              true,
              `a rebuilt snapshot was served the tree of an earlier build`,
            ) ?? pass
          )
      }
    return pass
  },
  calibrations: [
    {
      name: `a tree served with the output of the snapshot before its rebuild`,
      law: `current`,
      history: { constructed: `a tree after a rebuild with new output` },
      corrupt: (trace) => {
        const last = [...trace]
          .reverse()
          .find(
            (o) =>
              o.checkpoint.startsWith(`event `) &&
              (o.value as { served?: boolean }).served,
          )
        return trace.map((o) =>
          last && o === last
            ? { ...o, value: { ...(o.value as object), gen: `v1` } }
            : o,
        )
      },
    },
  ],
})

/** Every file and folder under the tree root: a build that failed leaves nothing there but its repo folder. */
function leftUnder(troot: string): Array<string> {
  if (!existsSync(troot)) return []
  const out: Array<string> = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      out.push(relative(troot, p).split(sep).join(`/`))
      if (e.isDirectory() && !e.isSymbolicLink()) walk(p)
    }
  }
  walk(troot)
  // The repo's folder of trees may stay; nothing inside it may.
  return out.filter((p) => p.includes(`/`)).sort()
}

// What a command prints, which its own text does not hold.
const SAID = `out-42`
const SAYS = `echo out-$((40+2))`

// ---------- reuse ----------

interface ReuseHist {
  name: string
  /** Who asks the second time: the same cache, or another cache on the same root (another process). */
  second: `same cache` | `another cache`
}
const reuseHistories: Array<ReuseHist> = [
  { name: `the same tree asked again`, second: `same cache` },
  {
    name: `the same tree asked from another cache on the same root`,
    second: `another cache`,
  },
]

oracleProperty({
  id: `bench-trees.reuse`,
  law: {
    statement: `For every tree asked for again while its snapshot is unchanged, the tree already built is served, and nothing is built again.`,
    authority: `src/trees.ts (the tree cache: one extracted source tree per commit of a finished snapshot, served when built for the snapshot as it is now). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws.`,
    limits: `Two requests of one commit. Nothing built again is judged by the tree folder's parent, which a build changes (its build folder comes and goes). The work bound judges nothing here: the framework does not count work in a test that uses timers or I/O, as this driver does.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  // Building again gives the same tree with more work.
  work: { ratio: 1 },
  histories: { enumerated: reuseHistories },
  label: (h) => h.name,
  model: () => ({ same: true, untouched: true, files: lines(C2) }),
  driver: bounded(async (h: ReuseHist, observe) => {
    const root = scratch()
    try {
      const s = await sharedSnapshot(root, true)
      const trees = new TreeCache({ root: s.troot, log: () => {} })
      const dir = (await trees.tree(s.repo, s.c2))!
      const parent = dirname(dir)
      const before = JSON.stringify([
        statSync(parent).mtimeMs,
        readdirSync(parent).sort(),
      ])
      const again = (await (
        h.second === `same cache`
          ? trees
          : new TreeCache({ root: s.troot, log: () => {} })
      ).tree(s.repo, s.c2))!
      observe(`again`, {
        same: again === dir,
        untouched:
          JSON.stringify([
            statSync(parent).mtimeMs,
            readdirSync(parent).sort(),
          ]) === before,
        files: inspectTree(again, s.repo.snap).files,
      })
    } finally {
      release(root)
    }
  }),
  check: (_h, trace, exp) =>
    noThrow(trace, `reuse`) ??
    differs(`again`, `reuse`, seen(trace, `again`), exp) ??
    pass,
  calibrations: [
    {
      name: `a tree built again`,
      law: `reuse`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `again`
            ? { ...o, value: { ...(o.value as object), untouched: false } }
            : o,
        ),
    },
  ],
})

// ---------- tree setup ----------

type SetupKind =
  | `copies from the snapshot`
  | `writes its own path`
  | `exits`
  | `times out`
  | `pnpm hang`
  | `changed`
  | `links store files`
const setupKinds: Array<SetupKind> = [
  `copies from the snapshot`,
  `writes its own path`,
  `exits`,
  `times out`,
  `pnpm hang`,
  `changed`,
  `links store files`,
]
/** A store outside the tree, as pnpm's: a read-only and a writable file, which a tree setup links into node_modules. */
const TREE_STORE_MODES = { ro: 0o444, rw: 0o644 } as const
// A lone pnpm install, run by the stand-in pnpm on PATH (FAKE_PNPM in cli-bench.ts): it writes its marker and hangs.
const PNPM_HANG = `pnpm install --mode=fresh`

oracleProperty({
  id: `bench-trees.setup`,
  law: {
    statement: `For every commit of a finished snapshot, its tree runs the manifest's treeSetup commands in the tree with $SNAP and $TREE set; a command that fails or passes its limit fails the tree, naming the command and the limit; a pnpm install that wrote its marker counts as done, with a warning that names the limit; a changed treeSetup gets a new tree; and a file a command links into the tree's node_modules keeps its mode.`,
    authority: `README.md, Repos: \`treeSetup\` holds shell commands run in each fix-commit tree ($SNAP set), and \`setupTimeoutSec\` is the seconds one setup or treeSetup command may run. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: a tree's node_modules folders are left as built, since an install hard-links their files from a shared store.`,
    limits: `One command per tree; limits of 0.2 s (a hang), 1 s (the pnpm stand-in) and 10 s; the pnpm stand-in, a script on PATH, writes its marker by hand into a tree whose snapshot has no node_modules.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: setupKinds },
  label: (k) => `a tree setup that ${k}`,
  model: (k: SetupKind) => {
    const files = lines(C2)
    const plus = (extra: Array<[string, string]>) =>
      [...files, ...extra].sort((a, b) =>
        a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
      )
    if (k === `copies from the snapshot`)
      return {
        served: plus([
          [`from-snap.txt`, `file:dep\n:0`],
          [`here.txt`, `file:same\n:0`],
        ]),
      }
    // An installer that writes absolute paths: they name the tree's own folder, so they hold in the served tree.
    if (k === `writes its own path`)
      return {
        served: plus([
          [`gen.txt`, `file:g\n:0`],
          [`abs-link`, `link:<tree>/gen.txt`],
          [`where.txt`, `file:<tree>\n:0`],
          [`read.txt`, `file:g\n:0`],
        ]),
      }
    if (k === `pnpm hang`)
      return {
        served: plus([[`node_modules/.modules.yaml`, `file:x\n:0`]]),
        warned: true,
      }
    if (k === `changed`)
      return { served: plus([[`t.txt`, `file:B\n:0`]]), newPath: true }
    // The links are under node_modules, which the served files leave out; the store keeps its modes.
    if (k === `links store files`)
      return { served: plus([]), store: Object.values(TREE_STORE_MODES) }
    return {
      refused:
        k === `exits`
          ? [`tree setup failed in`, `exit 3`, `limit 10s`, `${SAYS}; exit 3`]
          : [`tree setup timed out in`, `after 0.2s`, `${SAYS}; sleep 30`],
    }
  },
  driver: bounded(async (k: SetupKind, observe) => {
    const root = scratch()
    // The stand-in pnpm is first on PATH: the tree setup is then a lone pnpm install.
    const bin = join(root, `bin`)
    mkdirSync(bin)
    writeFileSync(join(bin, `pnpm`), FAKE_PNPM, { mode: 0o755 })
    const savedPath = process.env.PATH
    process.env.PATH = `${bin}:${savedPath ?? ``}`
    try {
      // A snapshot without node_modules, so the tree's node_modules is a folder of its own (not a link to the snapshot's).
      const s = await sharedSnapshot(
        root,
        k !== `pnpm hang` && k !== `links store files`,
      )
      const store = join(root, `store`)
      mkdirSync(store)
      for (const [name, mode] of Object.entries(TREE_STORE_MODES)) {
        writeFileSync(join(store, `${name}.js`), `${name}\n`)
        chmodSync(join(store, `${name}.js`), mode)
      }
      const storeModes = () =>
        Object.keys(TREE_STORE_MODES).map(
          (n) => statSync(join(store, `${n}.js`)).mode & 0o7777,
        )
      const commands: Record<SetupKind, Array<string>> = {
        'copies from the snapshot': [
          `cp "$SNAP/node_modules/dep/index.js" "$TREE/from-snap.txt" && [ "$PWD" = "$TREE" ] && echo same > here.txt`,
        ],
        'writes its own path': [
          `echo g > gen.txt && ln -s "$TREE/gen.txt" abs-link && pwd -P > where.txt`,
        ],
        exits: [`${SAYS}; exit 3`],
        'times out': [`${SAYS}; sleep 30`],
        'pnpm hang': [PNPM_HANG],
        changed: [`echo A > t.txt`],
        'links store files': [
          `mkdir -p node_modules/dep && ln '${store}/ro.js' node_modules/dep/ro.js && ln '${store}/rw.js' node_modules/dep/rw.js`,
        ],
      }
      const logged: Array<string> = []
      let got0: Array<[string, string]> = []
      const trees = new TreeCache({ root: s.troot, log: (l) => logged.push(l) })
      const repo = {
        ...s.repo,
        treeSetup: commands[k],
        // The stand-in pnpm is a script of its own: a second, so it writes its marker in time on a loaded machine.
        setupTimeoutSec: k === `times out` ? 0.2 : k === `pnpm hang` ? 1 : 10,
      }
      const first = k === `changed` ? await trees.tree(repo, s.c2) : null
      const asked =
        k === `changed` ? { ...repo, treeSetup: [`echo B > t.txt`] } : repo
      try {
        const dir = (await trees.tree(asked, s.c2))!
        // A file read through the absolute link, after the tree is served.
        if (k === `writes its own path`) {
          let read = `missing`
          try {
            read = readFileSync(join(dir, `abs-link`), `utf8`)
          } catch {}
          got0 = [[`read.txt`, `file:${read}:0`]]
        }
        const got = inspectTree(dir, s.repo.snap)
        observe(`tree`, {
          files: [
            ...got.files,
            ...got0,
            ...(k === `pnpm hang`
              ? [
                  [
                    `node_modules/.modules.yaml`,
                    `file:${readFileSync(join(dir, `node_modules`, `.modules.yaml`), `utf8`)}:0`,
                  ] as [string, string],
                ]
              : []),
          ].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
        })
        if (k === `pnpm hang`)
          observe(
            `warned`,
            logged.some((l) => l.includes(`pnpm did not exit within 1s`)),
          )
        if (k === `changed`) observe(`new path`, dir !== first)
        if (k === `links store files`) observe(`store`, storeModes())
      } catch (e) {
        observe(`error`, (e as Error).message)
        observe(`left`, leftUnder(s.troot))
      }
    } finally {
      process.env.PATH = savedPath
      release(root)
    }
  }),
  check: (k, trace, exp) => {
    const t = noThrow(trace, `setup`)
    if (t) return t
    if (exp.refused !== undefined) {
      const error = seen(trace, `error`) as string | undefined
      const missing = exp.refused.filter((x) => !(error ?? ``).includes(x))
      return (
        differs(
          `error`,
          `setup`,
          missing,
          [],
          `the tree's error does not carry: ${missing.join(` | `)}`,
        ) ??
        differs(`left`, `setup`, seen(trace, `left`), []) ??
        pass
      )
    }
    const tree = seen(trace, `tree`) as
      { files: Array<[string, string]> } | undefined
    return (
      differs(
        `tree`,
        `setup`,
        tree?.files ?? seen(trace, `error`),
        exp.served,
      ) ??
      (k === `pnpm hang`
        ? differs(`warned`, `setup`, seen(trace, `warned`), true)
        : undefined) ??
      (k === `changed`
        ? differs(`new path`, `setup`, seen(trace, `new path`), true)
        : undefined) ??
      (exp.store !== undefined
        ? differs(`store`, `setup`, seen(trace, `store`), exp.store)
        : undefined) ??
      pass
    )
  },
  calibrations: [
    {
      name: `the tree's seal removes the write bit of a store file`,
      law: `setup`,
      history: { enumerated: setupKinds.indexOf(`links store files`) },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `store` ? { ...o, value: [0o444, 0o444] } : o,
        ),
    },
    {
      name: `a changed treeSetup served the old tree`,
      law: `setup`,
      history: { enumerated: setupKinds.indexOf(`changed`) },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `new path` ? { ...o, value: false } : o,
        ),
    },
  ],
})

// ---------- no commit ----------

const noCommitRevs = [
  `the parent of the root commit`,
  `a name no ref holds`,
] as const

oracleProperty({
  id: `bench-trees.no-commit`,
  law: {
    statement: `For every revision that names no commit (a root commit's parent, a name no ref holds), the tree cache has no tree: it returns null, says it has no such commit, and builds nothing; for a commit, it says it has one and builds nothing.`,
    authority: `src/trees.ts, TreeSource.tree: the directory of the tree at rev, or null when rev names no commit (verify and prefix read a fix whose fix^ is a root commit this way). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: verify builds no tree for a bug whose repro is missing, so the tree source tells whether a revision names a commit without building its tree.`,
    limits: `Two revisions of one snapshot's clone, and one of its commits.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`, `src/trees.ts#TreeCache.has`],
  histories: { enumerated: [...noCommitRevs] },
  label: (r) => r,
  model: () => ({
    tree: null,
    has: false,
    hasCommit: true,
    left: [] as Array<string>,
  }),
  driver: bounded(async (r: (typeof noCommitRevs)[number], observe) => {
    const root = scratch()
    try {
      const s = await sharedSnapshot(root, true)
      const trees = new TreeCache({ root: s.troot, log: () => {} })
      const rev = r === `a name no ref holds` ? `no-such-ref` : `${s.c1}^`
      const has = await trees.has(s.repo, rev)
      // A commit the clone has: `has` says so, and builds no tree for it either.
      const hasCommit = await trees.has(s.repo, s.c2)
      const tree = await trees.tree(s.repo, rev)
      observe(`tree`, { tree, has, hasCommit, left: leftUnder(s.troot) })
    } finally {
      release(root)
    }
  }),
  check: (_r, trace, exp) =>
    noThrow(trace, `no commit`) ??
    differs(`tree`, `no commit`, seen(trace, `tree`), exp) ??
    pass,
  calibrations: [
    {
      name: `a root commit's parent given a tree`,
      law: `no commit`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree`
            ? {
                ...o,
                value: { tree: `/x`, has: false, hasCommit: true, left: [] },
              }
            : o,
        ),
    },
    {
      name: `has builds the commit's tree`,
      law: `no commit`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree`
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  left: [`lib-1a2b/c2`],
                },
              }
            : o,
        ),
    },
  ],
})

// ---------- the moment before an archive ----------

/**
 * Runs `request` with a git first on the PATH that holds the first `git archive` until `during` has run: the moment
 * after the tree cache looked the commit up and before it archives it. Every other git command, and that archive once
 * let go, is the real git's. Each step waits on a file event, not on the clock.
 */
async function duringArchive<T>(
  root: string,
  request: () => Promise<T>,
  during: () => Promise<void> | void,
): Promise<T> {
  const bin = join(root, `archive-gate`)
  mkdirSync(bin)
  const held = join(bin, `held`)
  const real = execFileSync(`sh`, [`-c`, `command -v git`], {
    encoding: `utf8`,
  }).trim()
  // The paths come from the environment, so no path is quoted inside the script.
  writeFileSync(
    join(bin, `git`),
    `#!/bin/sh\nif [ ! -e "$TREES_ORACLE_HELD" ]; then for a in "$@"; do if [ "$a" = archive ]; then : > "$TREES_ORACLE_HELD"; while [ ! -e "$TREES_ORACLE_GO" ]; do sleep 0.01; done; break; fi; done; fi\nexec "$TREES_ORACLE_GIT" "$@"\n`,
    { mode: 0o755 },
  )
  const keys = [
    `PATH`,
    `TREES_ORACLE_HELD`,
    `TREES_ORACLE_GO`,
    `TREES_ORACLE_GIT`,
  ] as const
  const saved = keys.map((k) => process.env[k])
  Object.assign(process.env, {
    PATH: `${bin}:${process.env.PATH ?? ``}`,
    TREES_ORACLE_HELD: held,
    TREES_ORACLE_GO: join(bin, `go`),
    TREES_ORACLE_GIT: real,
  })
  try {
    const run = request()
    const ended = run.then(
      () => {},
      () => {},
    )
    const isHeld = new Promise<void>((done) => {
      const watcher = watch(bin, () => {
        if (existsSync(held)) {
          watcher.close()
          done()
        }
      })
      void ended.then(() => watcher.close())
    })
    await Promise.race([isHeld, ended])
    if (existsSync(held)) await during()
    writeFileSync(join(bin, `go`), ``)
    return await run
  } finally {
    keys.forEach((k, i) =>
      saved[i] === undefined
        ? delete process.env[k]
        : (process.env[k] = saved[i]),
    )
  }
}

// ---------- a clone replaced during a build ----------

/**
 * A rebuild from another url, whose upstream lacks the commit, while the tree is archived: done by then, or still in
 * its setup (its marker gone).
 */
const replacedKinds = [
  `a rebuild from another url while the tree is archived`,
  `a rebuild from another url still in its setup when the tree is archived`,
] as const

oracleProperty({
  id: `bench-trees.current.clone-replaced`,
  law: CURRENT_LAW,
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: [...replacedKinds] },
  label: (k) => k,
  // The try saw the snapshot rebuilt, so it starts over on the new build, whose clone has no such commit: no tree. A
  // rebuild still in its setup leaves the snapshot unfinished, so the next try is refused.
  model: (k: (typeof replacedKinds)[number]) => ({
    tree: null,
    error: k === replacedKinds[0] ? null : `not finished`,
    builds: [] as Array<string>,
  }),
  driver: bounded(async (k: (typeof replacedKinds)[number], observe) => {
    const root = scratch()
    try {
      const s = await snapshotOf(root, { nm: false })
      // Another upstream, with one commit of its own.
      const other = join(root, `other`)
      mkdirSync(other)
      git(other, [`init`, `-q`])
      writeFileSync(join(other, `b.txt`), `b\n`)
      git(other, [`add`, `-A`])
      git(other, [`commit`, `-q`, `-m`, `other`])
      const cutoff = git(other, [`rev-parse`, `HEAD`])
      // The rebuild still in its setup: the setup says it started, then waits for the request to end.
      const signals = join(root, `rebuild-signals`)
      mkdirSync(signals)
      const started = join(signals, `started`)
      const gate = join(signals, `gate`)
      const waits = k !== replacedKinds[0]
      let rebuilt: Promise<unknown> = Promise.resolve()
      let tree: string | null = null
      let error: string | null = null
      try {
        tree = await duringArchive(
          root,
          () =>
            new TreeCache({ root: s.troot, log: () => {} }).tree(s.repo, s.c2),
          async () => {
            rebuilt = snapshotRepo(
              {
                ...s.repo,
                url: other,
                cutoff,
                setup: waits
                  ? [
                      `: > '${started}'; while [ ! -e '${gate}' ]; do sleep 0.01; done`,
                    ]
                  : s.repo.setup,
              },
              { cache: s.cache, force: true, log: noWait() },
            )
            if (!waits) await rebuilt
            else
              await Promise.race([
                rebuilt,
                new Promise<void>((done) => {
                  const watcher = watch(signals, () => {
                    if (existsSync(started)) {
                      watcher.close()
                      done()
                    }
                  })
                }),
              ])
          },
        )
      } catch (e) {
        const message = (e as Error).message.split(root).join(`<root>`)
        error = message.includes(`its snapshot is not finished`)
          ? `not finished`
          : message
      } finally {
        writeFileSync(gate, ``)
        await rebuilt
      }
      observe(`tree`, {
        tree,
        error,
        // A build's own folder (`<sha>.b-<pid>-<n>`) is gone once the request ends.
        builds: leftUnder(s.troot).filter((p) => /\.b-\d+-\d+/.test(p)),
      })
    } finally {
      release(root)
    }
  }),
  check: (_k, trace, exp) =>
    noThrow(trace, `current`) ??
    differs(`tree`, `current`, seen(trace, `tree`), exp) ??
    pass,
  calibrations: [
    {
      name: `the try that saw the rebuild fails with the archive's error`,
      law: `current`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree`
            ? {
                ...o,
                value: { tree: null, error: `git archive failed`, builds: [] },
              }
            : o,
        ),
    },
  ],
})

// ---------- failure ----------

const failureKinds = [
  `git archive`,
  `a tree-setup command`,
  `a file at the tree's path`,
  `a tree-setup command that removes its own tree`,
  `a clone that is gone when the tree is archived`,
] as const

oracleProperty({
  id: `bench-trees.failure`,
  law: {
    statement: `For every tree that fails to build, the error names the commit and what failed (git archive, or the tree-setup command), carries the underlying tool's own message (git's error, or the command's exit and the end of its output), and no part of the tree is left in the cache.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: every failure names what failed and includes the underlying tool's message.`,
    limits: `An archive that fails because the clone lost an object of the commit, a tree-setup command that exits 3 after printing (also one that first removes its own tree), and a file that already holds the tree's path (the link's own error, which names the path).`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: [...failureKinds] },
  label: (k) => `a failing ${k}`,
  model: (k: (typeof failureKinds)[number]) => k,
  driver: bounded(async (k: (typeof failureKinds)[number], observe) => {
    const root = scratch()
    try {
      const s = await snapshotOf(root, { nm: true })
      let said = SAID
      // The archive probe: git's own words, from a command that must fail (an empty message is in every error).
      let probe: { failed: boolean; said: boolean } | null = null
      if (k === `git archive`) {
        // The clone loses a blob that only c2 holds; git's own words for archiving c2 then, from the same command.
        const blob = git(s.repo.full, [`rev-parse`, `${s.c2}:new/dir/file.txt`])
        rmSync(
          join(s.repo.full, `.git`, `objects`, blob.slice(0, 2), blob.slice(2)),
          { force: true },
        )
        const r = spawnSync(
          `git`,
          [
            `-C`,
            s.repo.full,
            `archive`,
            `--format=tar`,
            `-o`,
            join(root, `probe.tar`),
            s.c2,
          ],
          { encoding: `utf8` },
        )
        said = r.stderr.trim()
        probe = { failed: r.status !== 0, said: said !== `` }
      }
      observe(`probe`, probe)
      // What may stay under the tree root: the repo's folder, c1's tree (its path, and the folder that path resolves
      // to) and the file at c2's path.
      let kept: (p: string) => boolean = () => false
      if (k === `a file at the tree's path`) {
        // A tree of c1 shows where the repo's trees go; a file then takes c2's place.
        const c1 = (await new TreeCache({ root: s.troot, log: () => {} }).tree(
          s.repo,
          s.c1,
        ))!
        writeFileSync(join(dirname(c1), s.c2), `not a tree\n`)
        const repoDir = relative(s.troot, dirname(c1)).split(sep).join(`/`)
        const own = [basename(c1), basename(realpathSync(c1)), s.c2].map(
          (n) => `${repoDir}/${n}`,
        )
        kept = (p) => own.some((o) => p === o || p.startsWith(`${o}/`))
      }
      const repo =
        k === `a tree-setup command`
          ? { ...s.repo, treeSetup: [`${SAYS}; exit 3`], setupTimeoutSec: 10 }
          : k === `a tree-setup command that removes its own tree`
            ? {
                ...s.repo,
                treeSetup: [
                  `chmod -R u+w "$TREE"; rm -rf "$TREE"; ${SAYS}; exit 3`,
                ],
                setupTimeoutSec: 10,
              }
            : s.repo
      const request = () =>
        new TreeCache({ root: s.troot, log: () => {} }).tree(repo, s.c2)
      // The clone is moved away (by hand, say) between the lookup and the archive, and back once the request ends.
      const away = `${s.repo.full}.away`
      try {
        await (k === `a clone that is gone when the tree is archived`
          ? duringArchive(root, request, () => {
              renameSync(s.repo.full, away)
              said = spawnSync(
                process.env.TREES_ORACLE_GIT!,
                [`-C`, s.repo.full, `archive`, `--format=tar`, s.c2],
                { encoding: `utf8` },
              ).stderr.trim()
            }).finally(() => {
              if (existsSync(away)) renameSync(away, s.repo.full)
            })
          : request())
        observe(`error`, null)
      } catch (e) {
        observe(
          `error`,
          // The scratch root, the seal's hash and a temporary folder's counter differ between runs.
          (e as Error).message
            .split(root)
            .join(`<root>`)
            .replace(/-[0-9a-f]{8}\//g, `-<hash>/`)
            .replace(/\.(tmp|b)-\d+-\d+/g, `.$1-*`),
        )
      }
      observe(
        `owed`,
        k === `git archive` ||
          k === `a clone that is gone when the tree is archived`
          ? [`git archive ${s.c2} failed`, said.split(root).join(`<root>`)]
          : k === `a tree-setup command`
            ? [
                `tree setup failed in ${s.c2}`,
                `exit 3`,
                `${SAYS}; exit 3`,
                SAID,
              ]
            : k === `a tree-setup command that removes its own tree`
              ? [
                  `tree setup failed in ${s.c2}`,
                  `exit 3`,
                  `rm -rf "$TREE"; ${SAYS}; exit 3`,
                  SAID,
                ]
              : [s.c2],
      )
      // Nothing of the failed build is left: no temporary folder, and (for a failed archive or setup) no tree at all.
      observe(
        `left`,
        leftUnder(s.troot).filter((p) => !kept(p)),
      )
    } finally {
      release(root)
    }
  }),
  check: (k, trace) => {
    const t = noThrow(trace, `failure`)
    if (t) return t
    const probe = differs(
      `probe`,
      `failure`,
      seen(trace, `probe`),
      k === `git archive` ? { failed: true, said: true } : null,
    )
    if (probe) return probe
    const error = (seen(trace, `error`) as string | null) ?? ``
    const missing = (seen(trace, `owed`) as Array<string>).filter(
      (x) => !error.includes(x),
    )
    return (
      differs(
        `error`,
        `failure`,
        missing,
        [],
        `the error does not carry: ${missing.join(` | `)}`,
      ) ??
      differs(`left`, `failure`, seen(trace, `left`), []) ??
      pass
    )
  },
  calibrations: [
    {
      name: `an archive error without git's own message`,
      law: `failure`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `error` ? { ...o, value: `git archive failed` } : o,
        ),
    },
  ],
})
