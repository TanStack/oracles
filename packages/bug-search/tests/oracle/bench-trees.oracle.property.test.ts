/**
 * This oracle owns the tree cache: `TreeCache.tree` returns, for a commit of a
 * finished snapshot, a directory that is that commit's archive with the
 * snapshot's node_modules linked in and no write bits left, that no reader can
 * see before it is complete, and that is built from the snapshot as it is now.
 * It owns `src/trees.ts#TreeCache.tree` and the git and setup helpers it calls.
 *
 * ```ts
 * cache.tree(repo, c2) // → c2's files, node_modules → snap/node_modules, read-only
 * cache.tree(repo, c2) while another builder is still running c2's tree setup // → nothing at its final path yet
 * cache.tree(repo, c2) with a second cache on the same root, at once // → the same path, complete
 * snapshot rebuilt with new tree-setup output; cache.tree(repo, c1) // → the new output, at a new path
 * snapshot removed; cache.tree(repo, c1) // → throws: no finished snapshot
 * ```
 *
 * A cache is wrong in two ways a reader does not see. A directory that already
 * exists is served without asking whether its snapshot is still there, so a
 * link can dangle or a tree-setup output can be the old snapshot's. And a
 * directory that appears before its tree setup ends is a partial tree that a
 * second reader takes as complete.
 *
 * Laws. For every commit of a finished snapshot, its tree is that commit's
 * archive with node_modules linked to the snapshot's, and read-only (content).
 * A reader never sees a partial tree, and two builders get the same tree
 * (whole). For every tree served, its snapshot is finished, and the tree was
 * built from that snapshot as it is now: a rebuilt snapshot gets new trees
 * (current).
 *
 * How the oracle knows. Commits are small trees with a file named `__proto__`,
 * a file with the execute bit, a symlink, and a nested file; the second commit
 * drops the symlink and changes the others. A snapshot is taken with the setup
 * writing node_modules, and a tree-setup command copies a file of the snapshot.
 * The model is each commit's entries outside node_modules, the link to the
 * snapshot's node_modules, and the rule that a tree is served only from a
 * finished snapshot, with the output of that snapshot. A tree that is still
 * being built is held by a tree-setup command that waits for a gate file, so the
 * history can look at the tree root while it is partial.
 *
 * Limits: the commit's node_modules is never tracked by git; each history
 * builds at most two trees per cache; the event sequences of `current` are
 * generated from five events, and the snapshot rebuilds use one commit.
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
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { TreeCache } from '../../src/trees.ts'
import { snapshotRepo } from '../../src/snapshot.ts'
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

const C1: Entries = [
  [`__proto__`, { file: `p\n` }],
  [`constructor`, { file: `c\n` }],
  [`src/index.ts`, { file: `export const one = 1\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho hi\n`, exec: true }],
  [`alias.ts`, { link: `src/index.ts` }],
]
const C2: Entries = [
  [`__proto__`, { file: `p2\n` }],
  [`src/index.ts`, { file: `export const one = 2\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho bye\n` }],
  [`new/dir/file.txt`, { file: `n\n` }],
]
// A commit that tracks a node_modules file: its tree still links the snapshot's node_modules instead.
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

/** A tree as a reader sees it: its lines (node_modules left out), its node_modules link, and any write bits left on it. */
function inspectTree(dir: string): {
  files: Array<[string, string]>
  nm: string | null
  writable: Array<string>
} {
  const files: Array<[string, string]> = []
  const writable: Array<string> = []
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      const rel = relative(dir, p).split(sep).join(`/`)
      if (name === `node_modules`) continue
      if (st.isSymbolicLink()) files.push([rel, `link:${readlinkSync(p)}`])
      else if (st.isDirectory()) {
        if (st.mode & 0o222) writable.push(rel)
        walk(p)
      } else {
        if (st.mode & 0o222) writable.push(rel)
        files.push([
          rel,
          `file:${readFileSync(p, `utf8`)}:${st.mode & 0o111 ? 1 : 0}`,
        ])
      }
    }
  }
  walk(dir)
  const nmPath = join(dir, `node_modules`)
  const nm = !lstatOk(nmPath)
    ? null
    : lstatSync(nmPath).isSymbolicLink()
      ? readlinkSync(nmPath)
      : `directory`
  return {
    files: files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    nm,
    writable: writable.sort(),
  }
}

function lstatOk(p: string): boolean {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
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

const NM_SETUP = [
  `mkdir -p node_modules/dep && echo dep > node_modules/dep/index.js`,
]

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
  /** `gated`: a second reader looks while the tree is still being built; `two`: two builders ask at once. */
  mode?: `gated` | `two`
  state: Array<string>
}

const contentHistories: Array<TreeHist> = [
  {
    name: `the cutoff's tree with node_modules`,
    nm: true,
    requests: [`c1`],
    state: [`a snapshot with node_modules`],
  },
  {
    name: `a later commit's tree`,
    nm: true,
    requests: [`c2`],
    state: [`a snapshot with node_modules`, `a later commit`],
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
    state: [`a tracked node_modules`],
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
  await snapshotRepo(repo, { cache, log: () => {} })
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
    const snapNm = join(s.repo.snap, `node_modules`)
    observe(`snap node_modules`, h.nm ? s.here(snapNm) : null)
    const trees = new TreeCache({ root: s.troot, log: () => {} })
    for (const [i, r] of h.requests.entries()) {
      const dir = await trees.tree(s.repo, s[r])
      const got = inspectTree(dir!)
      observe(`tree ${i}`, {
        ...got,
        nm: got.nm === null ? null : s.here(got.nm),
      })
    }
  } finally {
    release(root)
  }
}

oracleProperty({
  id: `bench-trees.content`,
  law: {
    statement: `For every commit of a finished snapshot, its tree is that commit's archive with node_modules linked to the snapshot's, and the tree is read-only.`,
    authority: `README.md, Runtime state (\`<cache>/trees/<name>-<hash>/<sha>\`: git archive of a commit, node_modules linked from the snapshot) and Trees and their node_modules (a tree is built only from a finished snapshot; trees are read-only after they are built).`,
    limits: `Three commits, one symlink, a nested file, an execute bit, and one commit that tracks a node_modules file.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: contentHistories, states: CONTENT_STATES },
  label: (h) => h.name,
  model: (h: TreeHist, trace) => {
    const snapNm = seen(trace, `snap node_modules`) as string | null
    return h.requests.map((r) => ({
      files: lines(outsideNm(COMMITS[r])),
      nm: h.nm ? snapNm : null,
      writable: [],
    }))
  },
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
      name: `a tree whose node_modules is not linked`,
      law: `content`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `tree 0`
            ? { ...o, value: { ...(o.value as object), nm: null } }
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
        // Wait until the tree setup is running, then look at the tree root.
        while (!existsSync(started)) await new Promise((r) => setTimeout(r, 5))
        observe(`visible while built`, treeNames(troot))
        writeFileSync(gate, ``)
        const dir = await pending
        const got = inspectTree(dir!)
        observe(`tree`, { ...got, nm: got.nm === null ? null : s.here(got.nm) })
      } else {
        writeFileSync(gate, ``)
        const [a, b] = await Promise.all([
          new TreeCache({ root: troot, log: () => {} }).tree(repo, sha),
          new TreeCache({ root: troot, log: () => {} }).tree(repo, sha),
        ])
        const got = inspectTree(a!)
        observe(`tree`, { ...got, nm: got.nm === null ? null : s.here(got.nm) })
        observe(`paths`, a === b ? `the same tree` : `two trees`)
        // Whichever builder lost the rename leaves nothing beside the tree.
        observe(
          `beside`,
          readdirSync(dirname(a!)).filter((n) => !/^[0-9a-f]{40}$/.test(n)),
        )
      }
    } finally {
      writeFileSync(gate, ``)
    }
    observe(`snap node_modules`, s.here(join(repo.snap, `node_modules`)))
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
  model: (_h: TreeHist, trace) => ({
    visible: [] as Array<string>,
    tree: lines(C2),
    nm: seen(trace, `snap node_modules`) as string,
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
    const want = { files: exp.tree, nm: exp.nm, writable: [] as Array<string> }
    const verdict = differs(
      `tree`,
      `whole`,
      tree && { files: tree.files, nm: tree.nm, writable: tree.writable },
      want,
    )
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
// `vanish`: the snapshot's folder is removed and its marker kept, so it is not finished either.
const EVENTS = [
  `snap-1`,
  `snap-2`,
  `tree`,
  `unfinish`,
  `remove`,
  `vanish`,
] as const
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
]
const CURRENT_STATES = CONSTRUCTED.map((c) => c.name)

/** The model's state after each event: finished or not, the setup output the snapshot holds, and which rebuild made it. */
function currentModel(
  h: CurrentHist,
): Array<{ at: number; refused: boolean; gen?: string; seal?: number }> {
  let finished = false
  let variant = ``
  let seal = 0
  const out: Array<{
    at: number
    refused: boolean
    gen?: string
    seal?: number
  }> = []
  for (const [at, ev] of h.events.entries()) {
    if (ev === `snap-1` || ev === `snap-2`) {
      finished = true
      variant = ev === `snap-1` ? `v1` : `v2`
      seal += 1
    } else if (ev === `unfinish`) finished = false
    else if (ev === `remove` || ev === `vanish`) finished = false
    else if (finished) out.push({ at, refused: false, gen: variant, seal })
    else out.push({ at, refused: true })
  }
  return out
}

function currentReached(h: CurrentHist): Array<string> {
  const e = h.events
  const served = currentModel(h).filter((m) => !m.refused)
  const out: Array<string> = []
  if (served.some((m, j) => served.slice(0, j).some((p) => p.gen !== m.gen)))
    out.push(`a tree after a rebuild with new output`)
  if (e.some((ev, i) => ev === `remove` && e.slice(i + 1).includes(`tree`)))
    out.push(`a tree after the snapshot is removed`)
  if (e.some((ev, i) => ev === `unfinish` && e.slice(i + 1).includes(`tree`)))
    out.push(`a tree while the snapshot is unfinished`)
  if (e.some((ev, i) => ev === `vanish` && e.slice(i + 1).includes(`tree`)))
    out.push(`a tree after the snapshot folder vanished`)
  return out
}

async function driveCurrent(
  h: CurrentHist,
  observe: (c: string, v: unknown) => void,
) {
  const root = scratch()
  // The trees served so far, by directory: an event records which earlier one it shares, not the path.
  const served: Array<string> = []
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
        [`cp "$SNAP/gen.txt" tree-gen.txt`],
      )
    const trees = new TreeCache({ root: troot, log: () => {} })
    let current = repo(`v1`)
    for (const [i, ev] of h.events.entries()) {
      if (ev === `snap-1` || ev === `snap-2`) {
        current = repo(ev === `snap-1` ? `v1` : `v2`)
        await snapshotRepo(current, { cache, force: true, log: () => {} })
      } else if (ev === `unfinish`) rmSync(done, { force: true })
      else if (ev === `remove` || ev === `vanish`) {
        if (existsSync(snap)) execFileSync(`chmod`, [`-R`, `u+w`, snap])
        rmSync(snap, { recursive: true, force: true })
        if (ev === `remove`) rmSync(done, { force: true })
      } else {
        try {
          const dir = await trees.tree(current, up.c1)
          const gen = readFileSync(join(dir!, `tree-gen.txt`), `utf8`).trim()
          let nm: string | null = null
          try {
            nm = readFileSync(
              join(dir!, `node_modules`, `dep`, `index.txt`),
              `utf8`,
            ).trim()
          } catch {
            nm = null
          }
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

oracleProperty({
  id: `bench-trees.current`,
  law: {
    statement: `For every tree served, its snapshot is finished, and the tree was built from that snapshot as it is now: a rebuilt snapshot gets new trees, so a tree of an earlier build is never served after a rebuild.`,
    authority: `README.md, Trees and their node_modules ("A tree is built only from a finished snapshot": a manifest repo's snap.done.json must exist before any tree of it is built or used).`,
    limits: `One commit; the snapshot's output is one file and one node_modules file, which a tree-setup command copies. Rebuilds use a new output each time, so the two builds differ.`,
  },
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
      if (want.refused) {
        const v = differs(
          `event ${want.at}`,
          `current`,
          got,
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
    limits: `Two requests of one commit. Nothing built again is judged by the tree folder's parent, which a build changes (its temporary folder comes and goes), and by the work bound.`,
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
        files: inspectTree(again).files,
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
  `copies from the snapshot` | `exits` | `times out` | `pnpm hang` | `changed`
const setupKinds: Array<SetupKind> = [
  `copies from the snapshot`,
  `exits`,
  `times out`,
  `pnpm hang`,
  `changed`,
]
const PNPM_HANG = `: pnpm install; mkdir -p node_modules && echo x > node_modules/.modules.yaml; sleep 30`

oracleProperty({
  id: `bench-trees.setup`,
  law: {
    statement: `For every commit of a finished snapshot, its tree runs the manifest's treeSetup commands in the tree with $SNAP and $TREE set; a command that fails or passes its limit fails the tree, naming the command and the limit; a pnpm install that wrote its marker counts as done, with a warning that names the limit; and a changed treeSetup gets a new tree.`,
    authority: `README.md, Repos: \`treeSetup\` holds shell commands run in each fix-commit tree ($SNAP set), and \`setupTimeoutSec\` is the seconds one setup or treeSetup command may run. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws.`,
    limits: `One command per tree; limits of 0.2 s (a hang) and 10 s; the pnpm stand-in writes its marker by hand into a tree whose snapshot has no node_modules.`,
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
    if (k === `pnpm hang`)
      return {
        served: plus([[`node_modules/.modules.yaml`, `file:x\n:0`]]),
        warned: true,
      }
    if (k === `changed`)
      return { served: plus([[`t.txt`, `file:B\n:0`]]), newPath: true }
    return {
      refused:
        k === `exits`
          ? [`tree setup failed in`, `exit 3`, `limit 10s`, `${SAYS}; exit 3`]
          : [`tree setup timed out in`, `after 0.2s`, `${SAYS}; sleep 30`],
    }
  },
  driver: bounded(async (k: SetupKind, observe) => {
    const root = scratch()
    try {
      const s = await sharedSnapshot(root, k !== `pnpm hang`)
      const commands: Record<SetupKind, Array<string>> = {
        'copies from the snapshot': [
          `cp "$SNAP/node_modules/dep/index.js" "$TREE/from-snap.txt" && [ "$PWD" = "$TREE" ] && echo same > here.txt`,
        ],
        exits: [`${SAYS}; exit 3`],
        'times out': [`${SAYS}; sleep 30`],
        'pnpm hang': [PNPM_HANG],
        changed: [`echo A > t.txt`],
      }
      const logged: Array<string> = []
      const trees = new TreeCache({ root: s.troot, log: (l) => logged.push(l) })
      const repo = {
        ...s.repo,
        treeSetup: commands[k],
        setupTimeoutSec: k === `times out` || k === `pnpm hang` ? 0.2 : 10,
      }
      const first = k === `changed` ? await trees.tree(repo, s.c2) : null
      const asked =
        k === `changed` ? { ...repo, treeSetup: [`echo B > t.txt`] } : repo
      try {
        const dir = (await trees.tree(asked, s.c2))!
        const got = inspectTree(dir)
        observe(`tree`, {
          files: [
            ...got.files,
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
            logged.some((l) => l.includes(`pnpm did not exit within 0.2s`)),
          )
        if (k === `changed`) observe(`new path`, dir !== first)
      } catch (e) {
        observe(`error`, (e as Error).message)
        observe(`left`, leftUnder(s.troot))
      }
    } finally {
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
      pass
    )
  },
  calibrations: [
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
    statement: `For every revision that names no commit (a root commit's parent, a name no ref holds), the tree cache has no tree: it returns null and builds nothing.`,
    authority: `src/trees.ts, TreeSource.tree: the directory of the tree at rev, or null when rev names no commit (verify and prefix read a fix whose fix^ is a root commit this way). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws.`,
    limits: `Two revisions of one snapshot's clone.`,
  },
  owns: [`src/trees.ts#TreeCache.tree`],
  histories: { enumerated: [...noCommitRevs] },
  label: (r) => r,
  model: () => ({ tree: null, left: [] as Array<string> }),
  driver: bounded(async (r: (typeof noCommitRevs)[number], observe) => {
    const root = scratch()
    try {
      const s = await sharedSnapshot(root, true)
      const trees = new TreeCache({ root: s.troot, log: () => {} })
      const tree = await trees.tree(
        s.repo,
        r === `a name no ref holds` ? `no-such-ref` : `${s.c1}^`,
      )
      observe(`tree`, { tree, left: leftUnder(s.troot) })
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
            ? { ...o, value: { tree: `/x`, left: [] } }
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
] as const

oracleProperty({
  id: `bench-trees.failure`,
  law: {
    statement: `For every tree that fails to build, the error names the commit and what failed (git archive, or the tree-setup command), carries the underlying tool's own message (git's error, or the command's exit and the end of its output), and no part of the tree is left in the cache.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: every failure names what failed and includes the underlying tool's message.`,
    limits: `An archive that fails because the clone lost an object of the commit, a tree-setup command that exits 3 after printing, and a file that already holds the tree's path (the rename's own error, which names the path).`,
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
      if (k === `git archive`) {
        // The clone loses a blob that only c2 holds; git's own words for archiving c2 then, from the same command.
        const blob = git(s.repo.full, [`rev-parse`, `${s.c2}:new/dir/file.txt`])
        rmSync(
          join(s.repo.full, `.git`, `objects`, blob.slice(0, 2), blob.slice(2)),
          { force: true },
        )
        said = spawnSync(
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
        ).stderr.trim()
      }
      if (k === `a file at the tree's path`) {
        // A tree of c1 shows where the repo's trees go; a file then takes c2's place.
        const c1 = (await new TreeCache({ root: s.troot, log: () => {} }).tree(
          s.repo,
          s.c1,
        ))!
        writeFileSync(join(dirname(c1), s.c2), `not a tree\n`)
      }
      const repo =
        k === `a tree-setup command`
          ? { ...s.repo, treeSetup: [`${SAYS}; exit 3`], setupTimeoutSec: 10 }
          : s.repo
      try {
        await new TreeCache({ root: s.troot, log: () => {} }).tree(repo, s.c2)
        observe(`error`, null)
      } catch (e) {
        observe(
          `error`,
          // The scratch root, the seal's hash and a temporary folder's counter differ between runs.
          (e as Error).message
            .split(root)
            .join(`<root>`)
            .replace(/-[0-9a-f]{8}\//g, `-<hash>/`)
            .replace(/\.tmp-\d+-\d+/g, `.tmp-*`),
        )
      }
      observe(
        `owed`,
        k === `git archive`
          ? [`git archive ${s.c2} failed`, said]
          : k === `a tree-setup command`
            ? [
                `tree setup failed in ${s.c2}`,
                `exit 3`,
                `${SAYS}; exit 3`,
                SAID,
              ]
            : [s.c2],
      )
      // Nothing of the failed build is left: no temporary folder, and (for a failed archive or setup) no tree at all.
      observe(
        `left`,
        k === `a file at the tree's path`
          ? leftUnder(s.troot).filter((p) => p.includes(`.tmp-`))
          : leftUnder(s.troot),
      )
    } finally {
      release(root)
    }
  }),
  check: (_k, trace) => {
    const t = noThrow(trace, `failure`)
    if (t) return t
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
