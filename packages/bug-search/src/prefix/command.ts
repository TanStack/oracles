/**
 * The prefix command: which known bugs an oracle catches on one bench repo.
 * It reads the key, explores each fix's parent with the oracle files, replays
 * every failure on the snapshot and on the fix, asks the judge about the
 * stable flips, and scores. The decisions are in `plan.ts`, `run.ts` and
 * `score.ts`; this module is their wiring, with its integration run in
 * `tests/oracle/cli.oracle.property.test.ts`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { judgeItems } from '../judge.ts'
import { fixShas, keyClasses, readKey } from '../key.ts'
import { assertSnapshotIntact, readSnapDone } from '../seal.ts'
import {
  explorations,
  placebo,
  replays,
  requestText,
  verdicts,
} from './plan.ts'
import {
  cacheKey,
  cacheable,
  exploration,
  exploreEnv,
  replayEnv,
  replayResult,
  runOracles,
} from './run.ts'
import { failureKey, judgeRequests, requestKey, score } from './score.ts'
import type { Judge, JudgeRunOptions } from '../judge.ts'
import type { ParsedKey } from '../key.ts'
import type { Repo } from '../repos.ts'
import type { TreeSource } from '../trees.ts'
import type { PlanBug } from './plan.ts'
import type { OracleJob, RunRecord } from './run.ts'
import type {
  BugRuns,
  Exploration,
  FixRuns,
  PrefixScore,
  ReplayResult,
} from './score.ts'

export interface PrefixOptions {
  repo: Repo
  /** The oracle files' root and their repo-relative paths. */
  oracleRoot: string
  oracleFiles: ReadonlyArray<string>
  trees: TreeSource
  /** The clone's commits for the key, oldest first (keyCommits). */
  commits: (full: string, parsed: ParsedKey) => Promise<Array<string>>
  /** A revision's full sha, or `` when it names no commit. */
  revParse: (full: string, rev: string) => Promise<string>
  /** Without a judge, any stable flip counts. */
  judge?: Judge
  judgeOptions: JudgeRunOptions
  placebo: boolean
  /** The exploration's campaign seed. */
  seed: number
  /** Seconds one oracle test may run. */
  timeoutSec: number
  /** `<cache>/prefix`: run records, judge files, scratch folders. */
  cacheRoot: string
}

export interface PrefixResult {
  score: PrefixScore
  unusable: Array<{ id: string; reason: string }>
  keyLines: Map<string, string>
}

const sha256 = (s: string) => createHash(`sha256`).update(s).digest(`hex`)

/** Runs jobs through the run-record cache: a cached record is used, the rest run in one batch. */
async function cachedRuns(
  o: PrefixOptions,
  files: ReadonlyArray<readonly [string, string]>,
  seal: string,
  jobs: ReadonlyArray<OracleJob>,
): Promise<Map<string, RunRecord>> {
  const dir = join(o.cacheRoot, o.repo.name, `runs`)
  const settings = { timeoutSec: o.timeoutSec }
  const recordFile = (j: OracleJob) =>
    join(dir, `${cacheKey(j, files, settings, seal)}.json`)
  const out = new Map<string, RunRecord>()
  const todo: Array<OracleJob> = []
  for (const j of jobs) {
    if (existsSync(recordFile(j)))
      out.set(
        j.id,
        JSON.parse(readFileSync(recordFile(j), `utf8`)) as RunRecord,
      )
    else todo.push(j)
  }
  if (todo.length) {
    const ran = await runOracles({
      jobs: todo,
      oracleRoot: o.oracleRoot,
      oracleFiles: o.oracleFiles,
      timeoutSec: o.timeoutSec,
      scratchRoot: join(o.cacheRoot, `scratch`),
    })
    mkdirSync(dir, { recursive: true })
    for (const j of todo) {
      const r = ran.get(j.id)!
      out.set(j.id, r)
      if (cacheable(r)) writeFileSync(recordFile(j), JSON.stringify(r))
    }
  }
  return out
}

export async function prefixScore(o: PrefixOptions): Promise<PrefixResult> {
  const { repo } = o
  // Everything runs on the snapshot and its clone; the runs are kept under its build's seal.
  const done = readSnapDone(repo)
  if (!done)
    throw new Error(
      `${repo.name}: its snapshot is not finished; run: bug-search snapshot ${repo.name}`,
    )
  // A snapshot changed since its seal is not the cutoff: refuse it, naming what changed.
  assertSnapshotIntact(repo)
  const { seal } = done
  const parsed = readKey(repo.key)
  const order = await o.commits(repo.full, parsed)
  const kc = await keyClasses(repo, order, o.trees, parsed)
  const bugs: Array<PlanBug> = kc.classes.map((c) => ({
    id: c.id,
    pairs: c.pairs,
  }))
  const files = [...o.oracleFiles]
    .sort()
    .map((f) => [f, readFileSync(join(o.oracleRoot, f), `utf8`)] as const)

  // Explore: each fix's parent, and with placebo on each unconfounded fix^^.
  const keyShas = new Set(parsed.entries.flatMap((e) => fixShas(e, order)))
  const placeboOf: ReturnType<typeof placebo> = o.placebo
    ? placebo(
        await Promise.all(
          bugs.flatMap((b) =>
            b.pairs.map(async (p) => ({
              bug: b.id,
              sha: p.sha,
              // A pair's fix has a parent: the key's classes leave out a root fix.
              parentSha: await o.revParse(repo.full, `${p.sha}^`),
              grandparent: await o.trees.tree(repo, `${p.sha}^^`),
            })),
          ),
        ),
        keyShas,
      )
    : new Map()
  const explores = [
    ...explorations(bugs).map((e) => ({ ...e, side: `fix` as const })),
    ...[...placeboOf].flatMap(([k, v]) => {
      if (typeof v === `string`) return []
      const [bug, sha] = k.split(`\u0000`) as [string, string]
      return [{ bug, sha, tree: v.tree, side: `placebo` as const }]
    }),
  ]
  const explored = await cachedRuns(
    o,
    files,
    seal,
    explores.map((e, i) => ({
      id: `explore ${i}`,
      tree: e.tree,
      ...exploreEnv(o.seed),
    })),
  )
  const found = (side: `fix` | `placebo`) =>
    new Map<string, Exploration>(
      explores.flatMap((e, i) =>
        e.side === side
          ? [
              [
                `${e.bug}\u0000${e.sha}`,
                exploration(explored.get(`explore ${i}`)!),
              ] as const,
            ]
          : [],
      ),
    )
  const fixFound = found(`fix`)
  const placeboFound = found(`placebo`)

  // Replay: each fix failure on the snapshot and the fix; each placebo failure on the snapshot and fix^.
  const replayPlan = [
    ...replays(bugs, fixFound, repo.snap).map((r) => ({
      ...r,
      side: `fix` as const,
    })),
    ...replays(
      bugs.map((b) => ({
        id: b.id,
        pairs: b.pairs.map((p) => ({ ...p, after: p.before })),
      })),
      placeboFound,
      repo.snap,
    ).map((r) => ({ ...r, side: `placebo` as const })),
  ]
  const replayed = await cachedRuns(
    o,
    files,
    seal,
    replayPlan.map((r, i) => ({
      id: `replay ${i}`,
      tree: r.tree,
      ...replayEnv(r.failure.replay),
    })),
  )
  const results = new Map<string, ReplayResult>(
    replayPlan.map((r, i) => [
      `${r.side}\u0000${r.bug}\u0000${r.sha}\u0000${r.version}\u0000${failureKey(r.failure)}`,
      replayResult(replayed.get(`replay ${i}`)!),
    ]),
  )
  const replaysOf = (
    side: `fix` | `placebo`,
    bug: string,
    sha: string,
    v: `snapshot` | `fix`,
    e: Exploration | undefined,
  ) =>
    new Map(
      e && `failures` in e
        ? e.failures.map(
            (f) =>
              [
                failureKey(f),
                results.get(
                  `${side}\u0000${bug}\u0000${sha}\u0000${v}\u0000${failureKey(f)}`,
                )!,
              ] as const,
          )
        : [],
    )

  const bugRuns: Array<BugRuns> = bugs.map((b) => ({
    id: b.id,
    fixes: b.pairs.map((p): FixRuns => {
      const k = `${b.id}\u0000${p.sha}`
      const e = fixFound.get(k)!
      const pl = placeboOf.get(k)
      return {
        explore: e,
        snapshot: replaysOf(`fix`, b.id, p.sha, `snapshot`, e),
        fix: replaysOf(`fix`, b.id, p.sha, `fix`, e),
        ...(pl === undefined
          ? {}
          : {
              placebo:
                typeof pl === `string`
                  ? pl
                  : {
                      explore: placeboFound.get(k)!,
                      snapshot: replaysOf(
                        `placebo`,
                        b.id,
                        p.sha,
                        `snapshot`,
                        placeboFound.get(k),
                      ),
                      after: replaysOf(
                        `placebo`,
                        b.id,
                        p.sha,
                        `fix`,
                        placeboFound.get(k),
                      ),
                    },
            }),
      }
    }),
  }))

  // The judge: each request as a file the judge reads, named by its request, so its cache survives other changes.
  // The judge is shown each request's candidates as the plan wrote them.
  let judged: Map<string, boolean> | undefined
  if (o.judge) {
    const jdir = join(o.cacheRoot, `judge`, repo.name)
    const asked = judgeRequests(bugRuns).map((r) => ({
      ...r,
      file: join(
        jdir,
        `repros`,
        r.bug,
        `${sha256(requestKey(r.bug, r.failure)).slice(0, 12)}.txt`,
      ),
      shown: requestText(kc.lines.get(r.bug) ?? ``, r.bug, r.failure),
    }))
    const rows = new Map<string, Array<string>>()
    for (const r of asked) {
      mkdirSync(dirname(r.file), { recursive: true })
      writeFileSync(r.file, `${r.shown.text}\n`)
      rows.set(r.bug, [
        ...(rows.get(r.bug) ?? []),
        `00:00:00 | ${basename(r.file, `.txt`)} | ${r.shown.finding} |`,
      ])
    }
    for (const [bug, lines] of rows) {
      mkdirSync(join(jdir, `out`), { recursive: true })
      writeFileSync(join(jdir, `out`, `${bug}.md`), `${lines.join(`\n`)}\n`)
    }
    const outcome = await judgeItems(
      repo.name,
      jdir,
      asked.map((r) => ({
        repro: r.file,
        candidates: Object.keys(r.shown.candidates),
      })),
      new Map(asked.flatMap((r) => Object.entries(r.shown.candidates))),
      o.judge,
      o.judgeOptions,
    )
    const answers: Record<string, unknown> = {}
    for (const r of asked)
      if (Object.hasOwn(outcome.verdict, r.file))
        answers[requestKey(r.bug, r.failure)] = outcome.verdict[r.file]
    judged = verdicts(asked, answers)
  }
  return {
    score: score(bugRuns, judged),
    unusable: kc.unusable,
    keyLines: kc.lines,
  }
}
