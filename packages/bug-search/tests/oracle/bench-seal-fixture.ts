/**
 * The seal oracle's fixture (bench-seal.oracle.property.test.ts): a fixed tree T0 and its single edits, the snapshot
 * of each with its setup, and the driver that seals two snapshots and records their digests and modes. It registers
 * no test.
 */
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { differs, pass } from '@tanstack/oracles'
import { snapshotRepo } from '../../src/snapshot.ts'
import { noWait } from './no-wait.ts'
import type { Observation, Verdict } from '@tanstack/oracles'
import type { Repo } from '../../src/repos.ts'

export const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
export const DATE = `2026-01-01T00:00:00Z`
export const LONG = `z`.repeat(9000)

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
      env: { ...process.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE },
    },
  ).trim()

/** A tracked entry: a file (with its execute bit) or a symlink. */
export type Entry = { file: string; exec?: boolean } | { link: string }
/** A tree as pairs, so that a path named `__proto__` is a path and not a prototype. */
export type Entries = Array<[string, Entry]>
/** A snapshot's tree and the parts the setup writes outside git: node_modules, an empty directory, a nested node_modules. */
export interface Spec {
  entries: Entries
  nm: `v1` | `v2`
  emptydir: boolean
  nested: boolean
  /**
   * A named pipe the setup makes, neither a file nor a symlink, so not an entry (and never read). A writer waits on it
   * in the background: a seal that read it would get its one byte at once, not block, and list it in the digest.
   */
  fifo?: boolean
  /**
   * A Unix socket the setup leaves behind, not an entry either. A read of it fails at once where a read of the pipe
   * blocks, so a seal that reads what is not a file is seen as an error here, not only as a hang.
   */
  socket?: boolean
}

export const T0: Entries = [
  [`__proto__`, { file: `p\n` }],
  [`constructor`, { file: `c\n` }],
  [`toString`, { file: `ts\n` }],
  [`src/index.ts`, { file: `export const one = 1\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho hi\n`, exec: true }],
  [`alias.ts`, { link: `src/index.ts` }],
  [`d/hasOwnProperty`, { file: `h\n` }],
  [`long.txt`, { file: `${LONG}1\n` }],
]
export const base: Spec = {
  entries: T0,
  nm: `v1`,
  emptydir: false,
  nested: false,
}

export const withEntries = (s: Spec, f: (e: Entries) => Entries): Spec => ({
  ...s,
  entries: f(s.entries),
})
export const replace = (
  e: Entries,
  path: string,
  entry: Entry | null,
): Entries => {
  const rest = e.filter(([p]) => p !== path)
  return entry === null ? rest : [...rest, [path, entry]]
}
export const entryOf = (e: Entries, path: string): Entry =>
  e.find(([p]) => p === path)![1]

/** Each history changes T0 once; the name says what changed. */
export const EDITS: Array<{
  name: string
  tags: Array<string>
  edit: (s: Spec) => Spec
}> = [
  { name: `nothing changes`, tags: [], edit: (s) => s },
  {
    name: `node_modules content changes`,
    tags: [`node_modules alone`],
    edit: (s) => ({ ...s, nm: `v2` }),
  },
  {
    name: `an empty directory appears`,
    tags: [`node_modules alone`],
    edit: (s) => ({ ...s, emptydir: true }),
  },
  {
    name: `a nested node_modules appears`,
    tags: [`node_modules alone`],
    edit: (s) => ({ ...s, nested: true }),
  },
  {
    name: `a socket appears`,
    tags: [`a socket`],
    edit: (s) => ({ ...s, socket: true }),
  },
  {
    name: `a named pipe appears`,
    tags: [`a named pipe`],
    edit: (s) => ({ ...s, fifo: true }),
  },
  {
    name: `the __proto__ file's content changes`,
    tags: [`a file named like an Object.prototype property`],
    edit: (s) =>
      withEntries(s, (e) => replace(e, `__proto__`, { file: `q\n` })),
  },
  {
    name: `only the execute bit of src/index.ts changes`,
    tags: [`an execute bit changes alone`],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(e, `src/index.ts`, {
          file: `export const one = 1\n`,
          exec: true,
        }),
      ),
  },
  {
    name: `the execute bit of bin/run.sh is removed`,
    tags: [`an execute bit changes alone`],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(e, `bin/run.sh`, { file: `#!/bin/sh\necho hi\n` }),
      ),
  },
  {
    name: `a symlink changes its target`,
    tags: [`a link changes its target`],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(e, `alias.ts`, { link: `d/hasOwnProperty` }),
      ),
  },
  {
    name: `a symlink is replaced by a file with the target's content`,
    tags: [`a link changes its target`],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(e, `alias.ts`, { file: `export const one = 1\n` }),
      ),
  },
  {
    name: `the long file differs only at its last byte`,
    tags: [`a long file differs at its end`],
    edit: (s) =>
      withEntries(s, (e) => replace(e, `long.txt`, { file: `${LONG}2\n` })),
  },
  {
    name: `constructor is removed`,
    tags: [`a file named like an Object.prototype property`],
    edit: (s) => withEntries(s, (e) => replace(e, `constructor`, null)),
  },
  {
    name: `valueOf is added`,
    tags: [`a file named like an Object.prototype property`],
    edit: (s) => withEntries(s, (e) => replace(e, `valueOf`, { file: `v\n` })),
  },
  {
    name: `toString is renamed`,
    tags: [`a file named like an Object.prototype property`],
    edit: (s) =>
      withEntries(s, (e) => [
        ...replace(e, `toString`, null),
        [`toStrin`, { file: `ts\n` }] as [string, Entry],
      ]),
  },
  {
    name: `a file named node_modules is added`,
    tags: [`an entry named node_modules that is no directory`],
    edit: (s) =>
      withEntries(s, (e) => replace(e, `lib/node_modules`, { file: `n\n` })),
  },
  {
    name: `a symlink named node_modules is added`,
    tags: [`an entry named node_modules that is no directory`],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(e, `vendor/node_modules`, { link: `../src` }),
      ),
  },
  {
    name: `two contents swap between paths`,
    tags: [],
    edit: (s) =>
      withEntries(s, (e) =>
        replace(
          replace(e, `constructor`, entryOf(e, `d/hasOwnProperty`)),
          `d/hasOwnProperty`,
          entryOf(e, `constructor`),
        ),
      ),
  },
]

export interface SealHistory {
  name: string
  base: Spec
  next: Spec
  tags: Array<string>
}
const historyOf = (e: (typeof EDITS)[number]): SealHistory => ({
  name: e.name,
  base,
  next: e.edit(base),
  tags: e.tags,
})
export const sealHistories: Array<SealHistory> = EDITS.map(historyOf)

// ---------- filesystem helpers ----------

export const canonical = (e: Entries): Array<string> =>
  e
    .map(([p, x]) =>
      'link' in x
        ? `${p}\0link\0${x.link}\0`
        : `${p}\0file\0${x.file}\0${x.exec ? 1 : 0}`,
    )
    .sort()

export const sortedPaths = (e: Entries): Array<string> =>
  e.map(([p]) => p).sort()

/**
 * The store an installer links node_modules files from, outside the snapshot, as pnpm and bun do on Linux: a
 * read-only file and a writable one, each linked into node_modules/dep. The seal and a forced rebuild leave both
 * modes as they are.
 */
export const STORE_MODES = { ro: 0o444, rw: 0o644 } as const
/** Stops the pipe writers a setup under `root` left waiting (a writer whose pipe was read has ended already). */
export function stopWriters(root: string): void {
  const store = join(root, `store`)
  if (!lstatSync(store, { throwIfNoEntry: false })) return
  for (const name of readdirSync(store))
    if (name.startsWith(`fifo-writer.`))
      try {
        process.kill(Number(readFileSync(join(store, name), `utf8`)), `SIGKILL`)
      } catch {
        // It ended when a reader took its byte.
      }
}

export function storeOf(root: string): string {
  const store = join(root, `store`)
  if (!lstatSync(store, { throwIfNoEntry: false })) {
    mkdirSync(store)
    for (const [name, mode] of Object.entries(STORE_MODES)) {
      writeFileSync(join(store, `${name}.js`), `${name}\n`)
      chmodSync(join(store, `${name}.js`), mode)
    }
  }
  return store
}

export function setupOf(s: Spec, store: string): string {
  return [
    `mkdir -p node_modules/dep && echo ${s.nm} > node_modules/dep/index.js`,
    `ln '${store}/ro.js' node_modules/dep/ro.js && ln '${store}/rw.js' node_modules/dep/rw.js`,
    ...(s.emptydir ? [`mkdir -p emptydir`] : []),
    ...(s.nested
      ? [`mkdir -p d/node_modules && echo z > d/node_modules/x.js`]
      : []),
    // The writer's pid goes to the store, outside the snapshot, so the driver can stop it (stopWriters).
    ...(s.fifo
      ? [
          // The writer drops the setup's output pipes before it opens the pipe, so the setup's command still ends.
          `mkfifo fifo && { (exec </dev/null >/dev/null 2>/dev/null; exec printf x > fifo) & echo $! > '${store}/fifo-writer.'$$; }`,
        ]
      : []),
    // A listener that exits without closing leaves its socket file.
    ...(s.socket
      ? [
          `node -e "require('net').createServer().listen('sock', () => process.exit(0))"`,
        ]
      : []),
  ].join(` && `)
}

export function writeEntry(dir: string, path: string, e: Entry): void {
  const abs = join(dir, path)
  mkdirSync(dirname(abs), { recursive: true })
  if ('link' in e) symlinkSync(e.link, abs)
  else {
    writeFileSync(abs, e.file)
    chmodSync(abs, e.exec ? 0o755 : 0o644)
  }
}

/** Writes a tree into `dir` (a git working tree), replacing what it held. */
export function writeTree(dir: string, s: Spec): void {
  for (const name of readdirSync(dir))
    if (name !== `.git`)
      rmSync(join(dir, name), { recursive: true, force: true })
  for (const [p, e] of s.entries) writeEntry(dir, p, e)
}

/**
 * The paths with a write bit outside node_modules directories, which the seal should have removed, and the paths
 * under a node_modules directory without the owner's write bit, which only the read-only store file is (symlinks
 * excluded).
 */
export function modes(dir: string): {
  writable: Array<string>
  nodeModulesReadOnly: Array<string>
} {
  const writable: Array<string> = []
  const nodeModulesReadOnly: Array<string> = []
  const walk = (d: string, inNm: boolean) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      if (st.isSymbolicLink()) continue
      const nm = inNm || (name === `node_modules` && st.isDirectory())
      const rel = relative(dir, p).split(sep).join(`/`)
      if (nm) {
        if (!(st.mode & 0o200)) nodeModulesReadOnly.push(rel)
      } else if (st.mode & 0o222) writable.push(rel)
      if (st.isDirectory()) walk(p, nm)
    }
  }
  // The snapshot's root is a directory the seal makes read-only too.
  if (lstatSync(dir).mode & 0o222) writable.push(`.`)
  walk(dir, false)
  return {
    writable: writable.sort(),
    nodeModulesReadOnly: nodeModulesReadOnly.sort(),
  }
}

export function repoAt(
  cache: string,
  name: string,
  url: string,
  cutoff: string,
  setup: Array<string>,
): Repo {
  const dir = join(cache, `repos`, name)
  return {
    name,
    split: `train`,
    full: join(dir, `full`),
    snap: join(dir, `snap`),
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
    setup,
  }
}

// Each tree's upstream is an input, the same on every run (fixed dates): made once per process, removed when it ends.
let upstreams: string | undefined
export const made = new Map<string, { up: string; cutoff: string }>()
export function upstreamOf(s: Spec): { up: string; cutoff: string } {
  const key = JSON.stringify(s.entries)
  const known = made.get(key)
  if (known) return known
  if (upstreams === undefined) {
    const dir = scratch()
    upstreams = dir
    process.on(`exit`, () => release(dir))
  }
  const up = join(upstreams, String(made.size))
  mkdirSync(up)
  git(up, [`init`, `-q`])
  writeTree(up, s)
  git(up, [`add`, `-A`])
  git(up, [`commit`, `-q`, `--allow-empty`, `-m`, `tree`])
  const out = { up, cutoff: git(up, [`rev-parse`, `HEAD`]) }
  made.set(key, out)
  return out
}

/** Snapshots `s`'s upstream commit with its setup; returns the snapshot's repo. */
export async function sealed(
  root: string,
  cache: string,
  name: string,
  s: Spec,
): Promise<Repo> {
  const { up, cutoff } = upstreamOf(s)
  const repo = repoAt(cache, name, up, cutoff, [setupOf(s, storeOf(root))])
  await snapshotRepo(repo, { cache, log: noWait() })
  return repo
}

export function release(dir: string): void {
  execFileSync(`chmod`, [`-R`, `u+w`, dir])
  rmSync(dir, { recursive: true, force: true })
}

export function scratch(): string {
  mkdirSync(SCRATCH, { recursive: true })
  return mkdtempSync(join(SCRATCH, `seal-`))
}

export const seen = (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  c: string,
) => trace.find((o) => o.checkpoint === c)?.value

// ---------- digest and read-only ----------

export const SEAL_STATES = [...new Set(sealHistories.flatMap((h) => h.tags))]
export const KINDS = [
  `nothing changes`,
  `an empty directory appears`,
  `a nested node_modules appears`,
  `a socket appears`,
  `a named pipe appears`,
]
export const readOnlyHistories = sealHistories.filter((h) =>
  KINDS.includes(h.name),
)
export const sealReached = (h: SealHistory): Array<string> => h.tags

/** A second run on a snapshot already built: it fails as soon as it says it waits (noWait), never hangs. */
const again = (
  repo: Repo,
  o: { cache: string; force?: boolean },
): Promise<unknown> => snapshotRepo(repo, { ...o, log: noWait() })

/** Two snapshots: each one's digest keys, whether the digests are equal, and what stays writable. */
export async function driveSeal(
  h: SealHistory,
  observe: (c: string, v: unknown) => void,
) {
  const root = scratch()
  try {
    const cache = join(root, `cache`)
    const a = await sealed(root, cache, `base`, h.base)
    const b = await sealed(root, cache, `next`, h.next)
    const marker = (r: Repo) =>
      JSON.parse(
        readFileSync(join(dirname(r.snap), `snap.done.json`), `utf8`),
      ) as { files: Record<string, string>; contentHash: string }
    const ma = marker(a)
    const mb = marker(b)
    observe(`base keys`, Object.keys(ma.files).sort())
    observe(`next keys`, Object.keys(mb.files).sort())
    // Each file's execute bit as the digest records it (`file:<bit>:<sha>`), and each link as a link.
    const kinds = (files: Record<string, string>) =>
      Object.keys(files)
        .sort()
        .map((k) => [k, files[k]!.split(`:`).slice(0, 2).join(`:`)])
    observe(`base kinds`, kinds(ma.files))
    observe(`next kinds`, kinds(mb.files))
    observe(`equal`, ma.contentHash === mb.contentHash)
    const storeModes = () =>
      Object.keys(STORE_MODES).map(
        (n) => statSync(join(storeOf(root), `${n}.js`)).mode & 0o7777,
      )
    const am = modes(a.snap)
    const bm = modes(b.snap)
    observe(`base writable`, am.writable)
    observe(`next writable`, bm.writable)
    observe(`base node_modules read-only`, am.nodeModulesReadOnly)
    observe(`next node_modules read-only`, bm.nodeModulesReadOnly)
    // An up-to-date run seals the snapshot again: it too leaves node_modules alone. A forced rebuild makes the old
    // snapshot writable to remove it. Each is a run of its own, and ends.
    let second: string | null = null
    try {
      await again(a, { cache })
      observe(`store modes after the seals`, storeModes())
      await again(a, { cache, force: true })
      observe(`store modes after a forced rebuild`, storeModes())
    } catch (e) {
      second = (e as Error).message
    }
    observe(`second runs`, second)
  } finally {
    stopWriters(root)
    release(root)
  }
}

export const kindsOf = (e: Entries) =>
  [...e]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([p, x]) => [
      p,
      `link` in x ? `link:${x.link.split(`:`)[0]}` : `file:${x.exec ? 1 : 0}`,
    ])
export const digestExpected = (h: SealHistory) => ({
  baseKeys: sortedPaths(h.base.entries),
  nextKeys: sortedPaths(h.next.entries),
  baseKinds: kindsOf(h.base.entries),
  nextKinds: kindsOf(h.next.entries),
  equal:
    JSON.stringify(canonical(h.base.entries)) ===
    JSON.stringify(canonical(h.next.entries)),
})

/** The read-only law. */
export const READ_ONLY_LAW = {
  statement: `For every finished snapshot, no file or directory in it outside node_modules directories, its root included, keeps a write bit after the seal (symlinks aside); the seal leaves node_modules directories and their files as the setup left them, and neither the seal, an up-to-date run, nor a forced rebuild changes the mode of a file in one, so a file an installer links from a store that other projects share keeps its mode.`,
  authority: `README.md, Sealed snapshots and trees (the seal removes the write bits and keeps the execute bits; it leaves node_modules as the setup left it). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: execute bits are part of the seal. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: the seal and a forced rebuild leave node_modules writable and its modes as they are, since pnpm and bun hard-link its files from a shared store.`,
  limits: `The snapshots come from the sealed setup of one upstream commit each, with the setup writing node_modules (with a read-only and a writable file hard-linked from a store outside the snapshot), an empty directory, a nested node_modules, a socket or a named pipe; the edits that change only contents leave the kinds of entries, and so the modes, as they are, and are the digest law's. The files the setup writes under node_modules have the owner's write bit, so the only one without it is the read-only store file.`,
}

/** No write bit outside node_modules; under it, only the read-only store file lacks the owner's; the store as made. */
export const readOnlyExpected = {
  writable: [] as Array<string>,
  nodeModulesReadOnly: [`node_modules/dep/ro.js`],
  store: Object.values(STORE_MODES) as Array<number>,
}

export const checkReadOnly = (
  _h: SealHistory,
  trace: ReadonlyArray<Observation>,
  exp: typeof readOnlyExpected,
): Verdict =>
  differs(
    `base writable`,
    `read-only`,
    seen(trace, `base writable`),
    exp.writable,
  ) ??
  differs(
    `next writable`,
    `read-only`,
    seen(trace, `next writable`),
    exp.writable,
  ) ??
  differs(
    `base node_modules read-only`,
    `read-only`,
    seen(trace, `base node_modules read-only`),
    exp.nodeModulesReadOnly,
  ) ??
  differs(
    `next node_modules read-only`,
    `read-only`,
    seen(trace, `next node_modules read-only`),
    exp.nodeModulesReadOnly,
  ) ??
  differs(
    `store modes after the seals`,
    `read-only`,
    seen(trace, `store modes after the seals`),
    exp.store,
  ) ??
  differs(`second runs`, `read-only`, seen(trace, `second runs`), null) ??
  differs(
    `store modes after a forced rebuild`,
    `read-only`,
    seen(trace, `store modes after a forced rebuild`),
    exp.store,
  ) ??
  pass

/** The digest law. */
export const DIGEST_LAW = {
  statement: `For every finished snapshot, each file and symlink outside node_modules directories (a file or symlink named node_modules included) is in its digest with its path, its content or target, and its execute bit, so two snapshots have the same digest exactly when those agree.`,
  authority: `README.md, Sealed snapshots and trees (the seal hashes every file and symlink under snap/ except node_modules, and records each file's sha256 in snap.done.json). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: execute bits are part of the seal.`,
  limits: `Single edits of one fixed tree, and a long file that differs only at its last byte; directories and node_modules are not entries (node_modules is changed by setup).`,
}

export const checkDigest = (
  _h: SealHistory,
  trace: ReadonlyArray<Observation>,
  exp: ReturnType<typeof digestExpected>,
): Verdict =>
  differs(`base keys`, `digest`, seen(trace, `base keys`), exp.baseKeys) ??
  differs(`next keys`, `digest`, seen(trace, `next keys`), exp.nextKeys) ??
  differs(`base kinds`, `digest`, seen(trace, `base kinds`), exp.baseKinds) ??
  differs(`next kinds`, `digest`, seen(trace, `next kinds`), exp.nextKinds) ??
  differs(`equal`, `digest`, seen(trace, `equal`), exp.equal) ??
  pass
