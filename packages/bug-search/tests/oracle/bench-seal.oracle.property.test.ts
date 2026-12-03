/**
 * This oracle owns the seal of a finished snapshot: the digest that
 * `snap.done.json` records, the read-only state the seal leaves, and the
 * check that a later refusal runs against them. It owns `src/seal.ts`'s
 * `digestSnapshot`, `hashFiles`, `makeReadOnly`, `makeWritable`,
 * `checkSnapshotIntact` and `assertSnapshotIntact`, and
 * `src/snapshot.ts#snapshotRepo` for the seal it writes.
 *
 * ```ts
 * snapshotRepo(tree with a file named `constructor`) // → the digest lists `constructor`
 * snapshotRepo(tree, then only its src/a.ts gets +x) // → the digest differs
 * snapshotRepo(tree, then a node_modules file changes) // → the digest is the same
 * snapshotRepo(tree whose node_modules links a store file) // → the store file keeps its mode
 * assertSnapshotIntact(snapshot, then `constructor` is removed) // → throws, naming `constructor` as removed
 * ```
 *
 * A digest keyed on JavaScript objects is where a file named `__proto__` or
 * `constructor` goes missing: the name is read as a property of the object
 * itself, not as a path. The execute bit is the other place a seal goes quiet:
 * a file whose only change is `+x` is not a change of its content, so a digest
 * that hashes content alone ignores it. A check that names only the paths it
 * can tell apart from the sealed ones leaves the rest unnamed. And a seal that
 * removes the write bits of node_modules files changes files it does not own:
 * pnpm and bun hard-link them from a store that other projects share.
 *
 * Laws. For every finished snapshot, each file and symlink outside node_modules
 * is in its digest with its path, its content or target, and its execute bit,
 * so two snapshots have the same digest exactly when those agree (digest). The
 * snapshot is read-only outside node_modules directories: no file or directory
 * there keeps a write bit, and every one under node_modules keeps its mode
 * through the seal and a forced rebuild (read-only).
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
 * names every path the edit touched. The setup links a read-only and a writable
 * file from a store outside the snapshot into node_modules, and the driver reads
 * their modes after the seals and after a forced rebuild. A setup that leaves a
 * named pipe also starts a writer on it, so a seal that read the pipe would get
 * a byte at once and list it, not block; the driver stops the writer.
 *
 * Limits: single edits and one 25-file wide tree, not arbitrary trees; node_modules
 * and empty directories are changed by the setup of a snapshot, since git does not
 * record directories.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { assertSnapshotIntact, checkSnapshotIntact } from '../../src/seal.ts'
import {
  DIGEST_LAW,
  EDITS,
  READ_ONLY_LAW,
  SEAL_STATES,
  STORE_MODES,
  T0,
  base,
  canonical,
  checkDigest,
  checkReadOnly,
  digestExpected,
  driveSeal,
  readOnlyExpected,
  readOnlyHistories,
  release,
  scratch,
  sealHistories,
  sealReached,
  sealed,
  seen,
  setupOf,
  stopWriters,
  storeOf,
  withEntries,
  writeTree,
} from './bench-seal-fixture.ts'
import type { Entries, Entry, SealHistory, Spec } from './bench-seal-fixture.ts'

oracleProperty({
  id: `bench-seal.digest`,
  law: DIGEST_LAW,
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
  check: checkDigest,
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
  law: READ_ONLY_LAW,
  owns: [
    `src/seal.ts#makeReadOnly`,
    `src/seal.ts#makeWritable`,
    `src/snapshot.ts#snapshotRepo`,
  ],
  // The modes left depend on the kinds of entries, not their contents: the histories that add a kind.
  histories: {
    enumerated: readOnlyHistories,
    states: [...new Set(readOnlyHistories.flatMap((h) => h.tags))],
  },
  label: (h) => h.name,
  model: () => readOnlyExpected,
  reached: (h) => sealReached(h),
  driver: driveSeal,
  check: checkReadOnly,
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
    {
      name: `the seal removes the write bit of a store file linked into node_modules`,
      law: `read-only`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `store modes after the seals`
            ? { ...o, value: [STORE_MODES.ro, 0o444] }
            : o,
        ),
    },
    {
      name: `a forced rebuild adds a write bit to a read-only store file`,
      law: `read-only`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `store modes after a forced rebuild`
            ? { ...o, value: [0o644, STORE_MODES.rw] }
            : o,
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
        // writes outside git (node_modules, an empty directory, a nested node_modules, a socket, a named pipe).
        execFileSync(`chmod`, [`-R`, `u+w`, repo.snap])
        writeTree(repo.snap, h.after)
        execFileSync(`sh`, [`-c`, setupOf(h.after, storeOf(root))], {
          cwd: repo.snap,
        })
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
      stopWriters(root)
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
