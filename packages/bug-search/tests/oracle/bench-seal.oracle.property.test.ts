/**
 * This oracle owns the seal of a finished snapshot: the digest that
 * `snap.done.json` records, the read-only state the seal leaves, and the
 * check that a later refusal runs against them. It owns `src/seal.ts`'s
 * `digestSnapshot`, `hashFiles`, `makeReadOnly`, `checkSnapshotIntact` and
 * `assertSnapshotIntact`, and `src/snapshot.ts#snapshotRepo` for the seal it
 * writes.
 *
 * ```ts
 * snapshotRepo(tree with a file named `constructor`) // → the digest lists `constructor`
 * snapshotRepo(tree, then only its src/a.ts gets +x) // → the digest differs
 * snapshotRepo(tree, then a node_modules file changes) // → the digest is the same
 * assertSnapshotIntact(snapshot, then `constructor` is removed) // → throws, naming `constructor` as removed
 * ```
 *
 * A digest keyed on JavaScript objects is where a file named `__proto__` or
 * `constructor` goes missing: the name is read as a property of the object
 * itself, not as a path. The execute bit is the other place a seal goes quiet:
 * a file whose only change is `+x` is not a change of its content, so a digest
 * that hashes content alone ignores it. A check that names only the paths it
 * can tell apart from the sealed ones leaves the rest unnamed.
 *
 * Laws. For every finished snapshot, each file and symlink outside node_modules
 * is in its digest with its path, its content or target, and its execute bit,
 * so two snapshots have the same digest exactly when those agree (digest). The
 * snapshot is read-only: no file or directory in it keeps a write bit (read-only).
 * For every sealed snapshot changed after sealing, the intact check and assert
 * refuse it and name every changed, added and removed path (intact).
 *
 * How the oracle knows. A fixed tree T0 holds the names that matter, a file
 * named `__proto__`, `constructor` and `toString`, a file with the execute bit,
 * a symlink, a nested file, and a long file whose difference lies at its end.
 * Each history pairs T0 with one edit of it, so the enumerated set covers each
 * kind of change on its own. The model is the canonical list of entries outside
 * node_modules, and two snapshots must agree on the digest exactly when their
 * lists agree. The intact history rewrites a sealed snapshot after sealing and
 * names every path the edit touched.
 *
 * Limits: single edits and one 25-file wide tree, not arbitrary trees; node_modules
 * and empty directories are changed by the setup of a snapshot, since git does not
 * record directories.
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
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { assertSnapshotIntact, checkSnapshotIntact } from '../../src/seal.ts'
import { snapshotRepo } from '../../src/snapshot.ts'
import type { Repo } from '../../src/repos.ts'

const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
const DATE = `2026-01-01T00:00:00Z`
const LONG = `z`.repeat(9000)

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

/** A tracked entry: a file (with its execute bit) or a symlink. */
type Entry = { file: string; exec?: boolean } | { link: string }
/** A tree as pairs, so that a path named `__proto__` is a path and not a prototype. */
type Entries = Array<[string, Entry]>
/** A snapshot's tree and the parts the setup writes outside git: node_modules, an empty directory, a nested node_modules. */
interface Spec {
  entries: Entries
  nm: `v1` | `v2`
  emptydir: boolean
  nested: boolean
  /** A named pipe the setup makes: neither a file nor a symlink, so not an entry (and never read). */
  fifo?: boolean
}

const T0: Entries = [
  [`__proto__`, { file: `p\n` }],
  [`constructor`, { file: `c\n` }],
  [`toString`, { file: `ts\n` }],
  [`src/index.ts`, { file: `export const one = 1\n` }],
  [`bin/run.sh`, { file: `#!/bin/sh\necho hi\n`, exec: true }],
  [`alias.ts`, { link: `src/index.ts` }],
  [`d/hasOwnProperty`, { file: `h\n` }],
  [`long.txt`, { file: `${LONG}1\n` }],
]
const base: Spec = { entries: T0, nm: `v1`, emptydir: false, nested: false }

const withEntries = (s: Spec, f: (e: Entries) => Entries): Spec => ({
  ...s,
  entries: f(s.entries),
})
const replace = (e: Entries, path: string, entry: Entry | null): Entries => {
  const rest = e.filter(([p]) => p !== path)
  return entry === null ? rest : [...rest, [path, entry]]
}
const entryOf = (e: Entries, path: string): Entry =>
  e.find(([p]) => p === path)![1]

/** Each history changes T0 once; the name says what changed. */
const EDITS: Array<{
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

interface SealHistory {
  name: string
  base: Spec
  next: Spec
  tags: Array<string>
}
const sealHistories: Array<SealHistory> = EDITS.map((e) => ({
  name: e.name,
  base,
  next: e.edit(base),
  tags: e.tags,
}))

// ---------- filesystem helpers ----------

const canonical = (e: Entries): Array<string> =>
  e
    .map(([p, x]) =>
      'link' in x
        ? `${p}\0link\0${x.link}\0`
        : `${p}\0file\0${x.file}\0${x.exec ? 1 : 0}`,
    )
    .sort()

const sortedPaths = (e: Entries): Array<string> => e.map(([p]) => p).sort()

function setupOf(s: Spec): string {
  return [
    `mkdir -p node_modules/dep && echo ${s.nm} > node_modules/dep/index.js`,
    ...(s.emptydir ? [`mkdir -p emptydir`] : []),
    ...(s.nested
      ? [`mkdir -p d/node_modules && echo z > d/node_modules/x.js`]
      : []),
    ...(s.fifo ? [`mkfifo fifo`] : []),
  ].join(` && `)
}

function writeEntry(dir: string, path: string, e: Entry): void {
  const abs = join(dir, path)
  mkdirSync(dirname(abs), { recursive: true })
  if ('link' in e) symlinkSync(e.link, abs)
  else {
    writeFileSync(abs, e.file)
    chmodSync(abs, e.exec ? 0o755 : 0o644)
  }
}

/** Writes a tree into `dir` (a git working tree), replacing what it held. */
function writeTree(dir: string, s: Spec): void {
  for (const name of readdirSync(dir))
    if (name !== `.git`)
      rmSync(join(dir, name), { recursive: true, force: true })
  for (const [p, e] of s.entries) writeEntry(dir, p, e)
}

/** Lists the paths with a write bit that the seal should have removed (symlinks excluded). */
function writable(dir: string): Array<string> {
  const out: Array<string> = []
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name)
      const st = lstatSync(p)
      if (st.isSymbolicLink()) continue
      if (st.mode & 0o222) out.push(relative(dir, p).split(sep).join(`/`))
      if (st.isDirectory()) walk(p)
    }
  }
  // The snapshot's root is a directory the seal makes read-only too.
  if (lstatSync(dir).mode & 0o222) out.push(`.`)
  walk(dir)
  return out.sort()
}

function repoAt(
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
const made = new Map<string, { up: string; cutoff: string }>()
function upstreamOf(s: Spec): { up: string; cutoff: string } {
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
async function sealed(
  _root: string,
  cache: string,
  name: string,
  s: Spec,
): Promise<Repo> {
  const { up, cutoff } = upstreamOf(s)
  const repo = repoAt(cache, name, up, cutoff, [setupOf(s)])
  await snapshotRepo(repo, { cache, log: () => {} })
  return repo
}

function release(dir: string): void {
  execFileSync(`chmod`, [`-R`, `u+w`, dir])
  rmSync(dir, { recursive: true, force: true })
}

function scratch(): string {
  mkdirSync(SCRATCH, { recursive: true })
  return mkdtempSync(join(SCRATCH, `seal-`))
}

const seen = (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  c: string,
) => trace.find((o) => o.checkpoint === c)?.value

// ---------- digest and read-only ----------

const SEAL_STATES = [...new Set(EDITS.flatMap((e) => e.tags))]
const KINDS = [
  `nothing changes`,
  `an empty directory appears`,
  `a nested node_modules appears`,
  `a named pipe appears`,
]
const readOnlyHistories = sealHistories.filter((h) => KINDS.includes(h.name))
const sealReached = (h: SealHistory): Array<string> => h.tags

/** Two snapshots: each one's digest keys, whether the digests are equal, and what stays writable. */
async function driveSeal(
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
    observe(`base writable`, writable(a.snap))
    observe(`next writable`, writable(b.snap))
  } finally {
    release(root)
  }
}

const kindsOf = (e: Entries) =>
  [...e]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([p, x]) => [
      p,
      `link` in x ? `link:${x.link.split(`:`)[0]}` : `file:${x.exec ? 1 : 0}`,
    ])
const digestExpected = (h: SealHistory) => ({
  baseKeys: sortedPaths(h.base.entries),
  nextKeys: sortedPaths(h.next.entries),
  baseKinds: kindsOf(h.base.entries),
  nextKinds: kindsOf(h.next.entries),
  equal:
    JSON.stringify(canonical(h.base.entries)) ===
    JSON.stringify(canonical(h.next.entries)),
})

oracleProperty({
  id: `bench-seal.digest`,
  law: {
    statement: `For every finished snapshot, each file and symlink outside node_modules directories (a file or symlink named node_modules included) is in its digest with its path, its content or target, and its execute bit, so two snapshots have the same digest exactly when those agree.`,
    authority: `README.md, Sealed snapshots and trees (the seal hashes every file and symlink under snap/ except node_modules, and records each file's sha256 in snap.done.json). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: execute bits are part of the seal.`,
    limits: `Single edits of one fixed tree, and a long file that differs only at its last byte; directories and node_modules are not entries (node_modules is changed by setup).`,
  },
  owns: [
    `src/seal.ts#digestSnapshot`,
    `src/seal.ts#hashFiles`,
    `src/snapshot.ts#snapshotRepo`,
  ],
  histories: { enumerated: sealHistories, states: SEAL_STATES },
  label: (h) => h.name,
  model: (h: SealHistory) => digestExpected(h),
  reached: (h) => sealReached(h),
  driver: driveSeal,
  check: (_h, trace, exp) =>
    differs(`base keys`, `digest`, seen(trace, `base keys`), exp.baseKeys) ??
    differs(`next keys`, `digest`, seen(trace, `next keys`), exp.nextKeys) ??
    differs(`base kinds`, `digest`, seen(trace, `base kinds`), exp.baseKinds) ??
    differs(`next kinds`, `digest`, seen(trace, `next kinds`), exp.nextKinds) ??
    differs(`equal`, `digest`, seen(trace, `equal`), exp.equal) ??
    pass,
  calibrations: [
    {
      name: `an execute bit left out of the digest`,
      law: `digest`,
      history: {
        enumerated: sealHistories.findIndex(
          (h) => h.name === `only the execute bit of src/index.ts changes`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `equal` ? { ...o, value: true } : o,
        ),
    },
    {
      name: `a file named __proto__ missing from the digest`,
      law: `digest`,
      history: {
        enumerated: sealHistories.findIndex(
          (h) => h.name === `the __proto__ file's content changes`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `base keys`
            ? {
                ...o,
                value: (o.value as Array<string>).filter(
                  (k) => k !== `__proto__`,
                ),
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bench-seal.read-only`,
  law: {
    statement: `For every finished snapshot, no file or directory in it, its root included, keeps a write bit after the seal (symlinks aside).`,
    authority: `README.md, Sealed snapshots and trees (the seal removes the write bits and keeps the execute bits; a tree is read-only once built). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: execute bits are part of the seal.`,
    limits: `The snapshots come from the sealed setup of one upstream commit each, with the setup writing node_modules, an empty directory, a nested node_modules or a named pipe; the edits that change only contents leave the kinds of entries, and so the write bits, as they are, and are the digest law's.`,
  },
  owns: [`src/seal.ts#makeReadOnly`, `src/snapshot.ts#snapshotRepo`],
  // The write bits left depend on the kinds of entries, not their contents: the histories that add a kind.
  histories: {
    enumerated: readOnlyHistories,
    states: [...new Set(readOnlyHistories.flatMap((h) => h.tags))],
  },
  label: (h) => h.name,
  model: () => ({ writable: [] as Array<string> }),
  reached: (h) => sealReached(h),
  driver: driveSeal,
  check: (_h, trace, exp) =>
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
    pass,
  calibrations: [
    {
      name: `a directory left writable after the seal`,
      law: `read-only`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `base writable` ? { ...o, value: [`src`] } : o,
        ),
    },
  ],
})

// ---------- intact ----------

/** A sealed snapshot, then the edit made after sealing; the check names every path that changed. */
/** The intact histories as plans: the tree sealed, the tree after the edit, and the states the edit enters. */
interface IntactPlan {
  name: string
  from: Spec
  after: Spec
  tags: Array<string>
  /** Instead of an edit: the snapshot removed, or its marker removed or stripped of its digest (not finished). */
  then?:
    | `remove the snapshot`
    | `remove the marker`
    | `strip the digest`
    | `strip the seal`
    | `strip the content hash`
    | `write null`
}
const WIDE: Entries = Array.from(
  { length: 25 },
  (_, i) =>
    [`w/f${String(i).padStart(2, `0`)}`, { file: `${i}\n` }] as [string, Entry],
)
const wideBase: Spec = {
  entries: [...T0, ...WIDE],
  nm: `v1`,
  emptydir: false,
  nested: false,
}
const NAME_INTACT = `intact`
const intactHistories: Array<IntactPlan> = [
  ...EDITS.filter((e) => e.name !== `nothing changes`).map((e) => ({
    name: e.name,
    after: e.edit(base),
    from: base,
    tags:
      e.name === `constructor is removed`
        ? [...e.tags, `a removed file named constructor`]
        : e.tags,
  })),
  {
    name: `more than twenty paths change`,
    from: wideBase,
    after: withEntries(wideBase, (e) =>
      e.map(([p, x]) =>
        p.startsWith(`w/`) && p !== `w/f00` && p !== `w/f01`
          ? [p, { file: `changed ${p}\n` }]
          : [p, x],
      ),
    ),
    tags: [`more than twenty changes`],
  },
  {
    name: `the snapshot is removed`,
    from: base,
    after: { ...base, entries: [] },
    tags: [`a removed snapshot`],
    then: `remove the snapshot`,
  },
  // An empty cutoff seals no file: its removal still refuses the snapshot.
  {
    name: `an empty snapshot is removed`,
    from: { ...base, entries: [] },
    after: { ...base, entries: [] },
    tags: [`a removed snapshot`, `a removed snapshot that sealed no file`],
    then: `remove the snapshot`,
  },
  {
    name: `the marker is removed`,
    from: base,
    after: base,
    tags: [`an unfinished snapshot`],
    then: `remove the marker`,
  },
  {
    name: `the marker has no digest`,
    from: base,
    after: base,
    tags: [`an unfinished snapshot`],
    then: `strip the digest`,
  },
  // A marker missing one field is as unfinished as one missing them all.
  {
    name: `the marker has no seal`,
    from: base,
    after: base,
    tags: [`an unfinished snapshot`],
    then: `strip the seal`,
  },
  // A marker that parses but holds no object (null) is as unfinished as one cut off.
  {
    name: `the marker holds null`,
    from: base,
    after: base,
    tags: [`an unfinished snapshot`],
    then: `write null`,
  },
  {
    name: `the marker has no content hash`,
    from: base,
    after: base,
    tags: [`an unfinished snapshot`],
    then: `strip the content hash`,
  },
]
const INTACT_STATES = [...new Set(intactHistories.flatMap((h) => h.tags))]

/** The changed, added and removed paths of `after` against `from`, as the seal compares them. */
function intactExpected(from: Spec, after: Spec) {
  const a = new Map(canonical(from.entries).map((l) => [l.split(`\0`)[0]!, l]))
  const b = new Map(canonical(after.entries).map((l) => [l.split(`\0`)[0]!, l]))
  const changed = [...a.keys()]
    .filter((k) => b.has(k) && a.get(k) !== b.get(k))
    .sort()
  const added = [...b.keys()].filter((k) => !a.has(k)).sort()
  const removed = [...a.keys()].filter((k) => !b.has(k)).sort()
  return { changed, added, removed }
}

oracleProperty({
  id: `bench-seal.intact`,
  law: {
    statement: `For every sealed snapshot changed after sealing, verify and prefix refuse it, and the intact check names every changed, added and removed path (a removed snapshot is refused, with every sealed path removed, even when it sealed none); a snapshot with no marker, or a marker without its digest, is refused as not finished, naming the snapshot command.`,
    authority: `README.md, Sealed snapshots and trees: verify and prefix recompute the digest first; on a mismatch they stop and name the changed, added and removed files. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: every failure names what failed, and an unfinished snapshot is refused.`,
    limits: `The edits are made with the snapshot writable again, as an operator who chmods it back would; a file named after an Object.prototype property is a path like any other.`,
  },
  owns: [
    `src/seal.ts#checkSnapshotIntact`,
    `src/seal.ts#assertSnapshotIntact`,
    `src/seal.ts#diffFiles`,
  ],
  histories: {
    enumerated: intactHistories,
    states: INTACT_STATES,
  },
  label: (h) => h.name,
  model: (h: IntactPlan) => ({
    ...intactExpected(h.from, h.after),
    unfinished: h.then !== undefined && h.then !== `remove the snapshot`,
    gone: h.then === `remove the snapshot`,
  }),
  reached: (h: IntactPlan) => h.tags,
  driver: async (h, observe) => {
    const root = scratch()
    try {
      const cache = join(root, `cache`)
      const repo = await sealed(root, cache, `intact`, h.from)
      const marker = join(dirname(repo.snap), `snap.done.json`)
      if (h.then === `remove the snapshot`) release(repo.snap)
      else if (h.then === `remove the marker`) rmSync(marker)
      else if (h.then === `write null`) writeFileSync(marker, `null`)
      else if (h.then !== undefined) {
        const gone = {
          'strip the digest': [`files`, `contentHash`],
          'strip the seal': [`seal`],
          'strip the content hash': [`contentHash`],
        }[h.then]
        const done = JSON.parse(readFileSync(marker, `utf8`)) as Record<
          string,
          unknown
        >
        writeFileSync(
          marker,
          JSON.stringify(
            Object.fromEntries(
              Object.entries(done).filter(([k]) => !gone.includes(k)),
            ),
          ),
        )
      } else {
        // The snapshot is read-only; an operator who chmods it back edits it: the tracked entries, and what the setup
        // writes outside git (node_modules, an empty directory, a nested node_modules, a named pipe).
        execFileSync(`chmod`, [`-R`, `u+w`, repo.snap])
        writeTree(repo.snap, h.after)
        execFileSync(`sh`, [`-c`, setupOf(h.after)], { cwd: repo.snap })
      }
      let thrown: string | null = null
      try {
        assertSnapshotIntact(repo)
      } catch (e) {
        thrown = (e as Error).message.split(root).join(`<root>`)
      }
      try {
        const verdict = checkSnapshotIntact(repo)
        observe(`intact`, {
          ok: verdict.ok,
          changed: verdict.ok ? [] : verdict.changed,
          added: verdict.ok ? [] : verdict.added,
          removed: verdict.ok ? [] : verdict.removed,
          thrown,
        })
      } catch (e) {
        // A throw from the check itself is an observation the check rejects.
        observe(`intact`, {
          threw: (e as Error).message.split(root).join(`<root>`),
        })
      }
    } finally {
      release(root)
    }
  },
  check: (_h: IntactPlan, trace, exp) => {
    const got = seen(trace, `intact`) as
      | {
          ok: boolean
          changed: Array<string>
          added: Array<string>
          removed: Array<string>
          thrown: string | null
        }
      | { threw: string }
      | undefined
    if (!got || `threw` in got)
      return differs(`intact`, `intact`, got, exp) ?? pass
    // A removed snapshot is refused, whether or not it sealed a file.
    const clean =
      !exp.unfinished &&
      !exp.gone &&
      exp.changed.length + exp.added.length + exp.removed.length === 0
    const names = [...exp.changed, ...exp.added, ...exp.removed]
    // An unfinished snapshot is refused, naming the command that makes it.
    const owed = exp.unfinished
      ? [`no finished snapshot`, `bug-search snapshot ${NAME_INTACT}`]
      : exp.gone
        ? [`is missing`, ...names]
        : names
    const namedAll = clean
      ? got.thrown === null
      : got.thrown !== null && owed.every((n) => got.thrown!.includes(n))
    return (
      differs(
        `intact`,
        `intact`,
        {
          changed: got.changed,
          added: got.added,
          removed: got.removed,
          ok: got.ok,
        },
        {
          changed: exp.changed,
          added: exp.added,
          removed: exp.removed,
          ok: clean,
        },
      ) ??
      differs(
        `intact`,
        `intact`,
        namedAll,
        true,
        `the refusal does not name every changed, added and removed path`,
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a removed file left out of the report`,
      law: `intact`,
      history: {
        enumerated: intactHistories.findIndex(
          (h) => h.name === `constructor is removed`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `intact`
            ? { ...o, value: { ...(o.value as object), removed: [] } }
            : o,
        ),
    },
    {
      name: `a refusal that stops at twenty names`,
      law: `intact`,
      history: {
        enumerated: intactHistories.findIndex(
          (h) => h.name === `more than twenty paths change`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== `intact`) return o
          const v = o.value as { thrown: string | null }
          return {
            ...o,
            value: {
              ...(o.value as object),
              thrown: v.thrown?.split(`, `).slice(0, 20).join(`, `) ?? null,
            },
          }
        }),
    },
  ],
})
