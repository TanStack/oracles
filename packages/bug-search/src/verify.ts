/**
 * Checks a benchmark repo's key exactly as the scorer would use it: every key
 * class has a fix sha, its repro exits 1 on the snapshot, and for one listed
 * fix commit it exits 1 on `<fix>^` and 0 on `<fix>` (trees from the tree
 * cache: git archive with the snapshot's node_modules linked).
 *
 * The report is a pure function of the classes, the unusable bugs, the
 * look-alike lines and the exits each repro gave (`verifyReport`). The
 * process part only runs the repros, at most `BUG_SEARCH_REPRO_PROCS` at once.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { knobsFromEnv } from './config.ts'
import { keyClasses, keyCommits, readKey } from './key.ts'
import { mapPool } from './proc.ts'
import { assertSnapshotIntact } from './seal.ts'
import { pyPairRepr } from './text.ts'
import type { ParsedKey } from './key.ts'
import type { Repo } from './repos.ts'
import type { ExitStatus, ReproRunner } from './repro.ts'
import type { TreeSource } from './trees.ts'

/** One key class's runs: its repro file is missing, or its exits on the snapshot and on each pair. */
export type ClassRun =
  | { id: string; missing: string }
  | {
      id: string
      snap: ExitStatus
      pairs: Array<{ before: ExitStatus; after: ExitStatus }>
    }

export interface VerifyInput {
  /** Every bug id of the key, in key order: the order of the rows. */
  order: Array<string>
  /** One per key class that runs, in key order. */
  runs: Array<ClassRun>
  /** Bugs the key cannot check, with the reason. */
  unusable: Array<{ id: string; reason: string }>
  /** Indented or bulleted lines that look like a bug line. */
  lookalikes: Array<string>
}

export interface VerifyReport {
  lines: Array<string>
  ok: number
  bad: number
}

/** The rule: the snapshot exits 1, and some fix exits 1 on fix^ and 0 on fix. */
function passes(run: {
  snap: ExitStatus
  pairs: Array<{ before: ExitStatus; after: ExitStatus }>
}): boolean {
  return (
    run.snap === 1 && run.pairs.some((p) => p.before === 1 && p.after === 0)
  )
}

/**
 * The rows and the failure count of one verify run: one row per bug, in key
 * order, whether it ran or is unusable. A failing row always gives its
 * reason; a look-alike line gets a warning, which is not a failure.
 */
export function verifyReport(input: VerifyInput): VerifyReport {
  const rows = new Map<string, string>()
  let ok = 0
  let bad = 0
  for (const u of input.unusable) {
    rows.set(u.id, `${u.id}\tFAIL\t${u.reason}`)
    bad++
  }
  for (const r of input.runs) {
    if (`missing` in r) {
      rows.set(r.id, `${r.id}\tFAIL\tmissing ${r.missing}`)
      bad++
      continue
    }
    const good = passes(r)
    const pairs = r.pairs.map((p) => pyPairRepr(p.before, p.after)).join(`, `)
    rows.set(
      r.id,
      `${r.id}\t${good ? `OK` : `FAIL`}\tsnap=${r.snap} pairs=[${pairs}]`,
    )
    if (good) ok++
    else bad++
  }
  // Every bug of the key has its row: it either runs or is unusable.
  const lines = input.order.map((id) => rows.get(id)!)
  for (const l of input.lookalikes)
    lines.push(
      `${l.trim()}\tWARN\tlooks like a bug line, but it is indented or bulleted, so it is not checked`,
    )
  lines.push(`${bad === 0 ? `OK` : `FAIL`} ${ok} ok, ${bad} failing`)
  return { lines, ok, bad }
}

export interface VerifyDeps {
  trees: TreeSource
  runRepro: ReproRunner
  print: (line: string) => void
  /** The clone's commits for the key (keyCommits, by default). */
  commits?: (full: string, parsed: ParsedKey) => Promise<Array<string>>
  /** Repros at once. Defaults to `BUG_SEARCH_REPRO_PROCS` (no cap when unset). */
  parallel?: number
}

export interface VerifyResult {
  ok: number
  bad: number
  lines: Array<string>
}

export async function verifyKey(
  repo: Repo,
  deps: VerifyDeps,
): Promise<VerifyResult> {
  assertSnapshotIntact(repo)
  // The key is read once: its classes and its look-alike lines come from the same text.
  const parsed = readKey(repo.key)
  const order = await (deps.commits ?? keyCommits)(repo.full, parsed)
  const reproOf = (id: string) => join(repo.keyReproDir, `${id}.mjs`)
  // A bug whose repro is missing builds no tree: its row needs only whether its fixes have a parent.
  const named: Pick<TreeSource, `tree`> = {
    tree: async (r, rev) => ((await deps.trees.has(r, rev)) ? rev : null),
  }
  const split = await Promise.all(
    [true, false].map((withRepro) =>
      keyClasses(repo, order, withRepro ? deps.trees : named, {
        ...parsed,
        entries: parsed.entries.filter(
          (e) => existsSync(reproOf(e.id)) === withRepro,
        ),
      }),
    ),
  )
  const classes = split.flatMap((k) => k.classes)
  const unusable = split.flatMap((k) => k.unusable)
  const { lookalikes } = parsed
  // A class runs its repros one after another, so `limit` lanes bound the
  // repros in flight.
  const limit = deps.parallel ?? knobsFromEnv().reproProcs
  const runs = await mapPool(classes, limit, async (c): Promise<ClassRun> => {
    const rep = reproOf(c.id)
    if (!existsSync(rep)) return { id: c.id, missing: rep }
    const snap = await deps.runRepro(repo, rep, repo.snap)
    const pairs: Array<{ before: ExitStatus; after: ExitStatus }> = []
    for (const p of c.pairs)
      pairs.push({
        before: await deps.runRepro(repo, rep, p.before),
        after: await deps.runRepro(repo, rep, p.after),
      })
    return { id: c.id, snap, pairs }
  })
  const report = verifyReport({
    order: parsed.entries.map((e) => e.id),
    runs,
    unusable,
    lookalikes,
  })
  for (const l of report.lines) deps.print(l)
  return { ok: report.ok, bad: report.bad, lines: report.lines }
}
