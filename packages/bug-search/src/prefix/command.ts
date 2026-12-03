/**
 * The prefix command: which known bugs an oracle catches on one bench repo.
 * It reads the key, explores each fix's parent with the oracle files, replays
 * every failure on the snapshot and on the fix, asks the judge about the
 * stable flips, and scores. The decisions are in `plan.ts`, `run.ts` and
 * `score.ts`; this module is their wiring, with its integration run in
 * `tests/oracle/cli.oracle.property.test.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { judgeItems } from '../judge.ts'
import { fixShas, keyClasses, readKey } from '../key.ts'
import { assertSnapshotIntact, readSnapDone } from '../seal.ts'
import {
  explorations,
  placebo,
  placeboFixes,
  replays,
  requestText,
  verdicts,
} from './plan.ts'
import {
  cacheKey,
  cacheable,
  exploration,
  exploreEnv,
  frameworkId,
  packageDir,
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
  Failure,
  FixRuns,
  PrefixScore,
  ReplayResult,
} from './score.ts'

export interface PrefixOptions {
  repo: Repo
  /** The oracle folder, its oracle files, and every file in it (helpers too), by relative path. */
  oracleRoot: string
  oracleFiles: ReadonlyArray<string>
  stagedFiles: ReadonlyArray<string>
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

/** A kept run record, or undefined when there is none, or none whole (a crash in mid-write left it torn). */
function readRecord(file: string): RunRecord | undefined {
  try {
    return JSON.parse(readFileSync(file, `utf8`)) as RunRecord
  } catch {
    return undefined
  }
}

/** Runs jobs through the run-record cache: a cached record is used, the rest run in one batch. */
async function cachedRuns(
  o: PrefixOptions,
  files: ReadonlyArray<readonly [string, string]>,
  seal: string,
  framework: string,
  jobs: ReadonlyArray<OracleJob>,
): Promise<Map<string, RunRecord>> {
  const dir = join(o.cacheRoot, o.repo.name, `runs`)
  const settings = { timeoutSec: o.timeoutSec }
  const recordFile = (j: OracleJob) =>
    join(dir, `${cacheKey(j, files, settings, seal, framework)}.json`)
  const out = new Map<string, RunRecord>()
  const todo: Array<OracleJob> = []
  for (const j of jobs) {
    const kept = readRecord(recordFile(j))
    if (kept) out.set(j.id, kept)
    else todo.push(j)
  }
  if (todo.length) {
    const ran = await runOracles({
      jobs: todo,
      oracleRoot: o.oracleRoot,
      oracleFiles: o.oracleFiles,
      stagedFiles: o.stagedFiles,
      timeoutSec: o.timeoutSec,
      scratchRoot: join(o.cacheRoot, `scratch`),
    })
    mkdirSync(dir, { recursive: true })
    for (const j of todo) {
      const r = ran.get(j.id)!
      out.set(j.id, r)
      if (cacheable(r)) {
        // Written beside its place, then moved there at once: no reader sees a record half written.
        const tmp = `${recordFile(j)}.${randomUUID()}.tmp`
        writeFileSync(tmp, JSON.stringify(r))
        renameSync(tmp, recordFile(j))
      }
    }
  }
  return out
}

export interface AskJudgeOptions {
  /** The repo's judge folder: its verdict pairs, and the requests it reads. */
  judgeDir: string
  repo: string
  judge: Judge
  options: JudgeRunOptions
}

/**
 * The judge's verdicts on a run's requests: each request is written as a file
 * the judge reads, named by its request so its cache survives other changes,
 * with the candidates as the plan wrote them. A run writes its requests in a
 * folder of its own (`runs/<id>/<repo>`), which no other run writes, so two
 * runs at once never show the judge each other's evidence; the verdicts stay
 * in the judge folder, keyed by the request's path from `<repo>` on, so every
 * run reuses them.
 */
export async function askJudge(
  o: AskJudgeOptions,
  requests: ReadonlyArray<{ bug: string; failure: Failure; keyLine: string }>,
): Promise<Map<string, boolean>> {
  const run = join(o.judgeDir, `runs`, randomUUID(), o.repo)
  try {
    return await askIn(o, run, requests)
  } finally {
    rmSync(dirname(run), { recursive: true, force: true })
  }
}

async function askIn(
  o: AskJudgeOptions,
  run: string,
  requests: ReadonlyArray<{ bug: string; failure: Failure; keyLine: string }>,
): Promise<Map<string, boolean>> {
  const asked = requests.map((r) => ({
    ...r,
    file: join(
      run,
      `repros`,
      r.bug,
      `${sha256(requestKey(r.bug, r.failure)).slice(0, 12)}.txt`,
    ),
    shown: requestText(r.keyLine, r.bug, r.failure),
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
    mkdirSync(join(run, `out`), { recursive: true })
    writeFileSync(join(run, `out`, `${bug}.md`), `${lines.join(`\n`)}\n`)
  }
  const outcome = await judgeItems(
    o.repo,
    o.judgeDir,
    asked.map((r) => ({
      repro: r.file,
      candidates: Object.keys(r.shown.candidates),
    })),
    new Map(asked.flatMap((r) => Object.entries(r.shown.candidates))),
    o.judge,
    o.options,
  )
  const answers: Record<string, unknown> = {}
  for (const r of asked)
    if (Object.hasOwn(outcome.verdict, r.file))
      answers[requestKey(r.bug, r.failure)] = outcome.verdict[r.file]
  return verdicts(asked, answers)
}

/**
 * The score of one command. Its runs use copies of the oracle files taken once
 * when it begins, so an oracle file edited while it runs changes neither what
 * the later runs execute nor the key their records are kept under.
 */
export async function prefixScore(o: PrefixOptions): Promise<PrefixResult> {
  const { repo } = o
  // Everything runs on the snapshot and its clone; the runs are kept under its build's seal. A refusal comes before
  // anything is written, the staged copies included.
  const done = readSnapDone(repo)
  if (!done)
    throw new Error(
      `${repo.name}: its snapshot is not finished; run: bug-search snapshot ${repo.name}`,
    )
  // A snapshot changed since its seal is not the cutoff: refuse it, naming what changed.
  assertSnapshotIntact(repo)
  const stage = join(o.cacheRoot, `staged`, randomUUID())
  try {
    for (const f of o.stagedFiles) {
      mkdirSync(dirname(join(stage, f)), { recursive: true })
      copyFileSync(join(o.oracleRoot, f), join(stage, f))
    }
    return await scoreWith({ ...o, oracleRoot: stage }, done.seal)
  } finally {
    rmSync(stage, { recursive: true })
  }
}

async function scoreWith(
  o: PrefixOptions,
  seal: string,
): Promise<PrefixResult> {
  const { repo } = o
  const parsed = readKey(repo.key)
  const order = await o.commits(repo.full, parsed)
  const kc = await keyClasses(repo, order, o.trees, parsed)
  const bugs: Array<PlanBug> = kc.classes.map((c) => ({
    id: c.id,
    pairs: c.pairs,
  }))
  const files = [...o.stagedFiles]
    .sort()
    .map((f) => [f, readFileSync(join(o.oracleRoot, f), `utf8`)] as const)
  // The framework the runs load, once per command: a rebuilt @tanstack/oracles runs everything again.
  const framework = frameworkId(packageDir)

  // Explore: each fix's parent, and with placebo on each unconfounded fix^^.
  const keyShas = new Set(parsed.entries.flatMap((e) => fixShas(e, order)))
  const placeboOf: ReturnType<typeof placebo> = o.placebo
    ? placebo(
        await placeboFixes(
          bugs,
          keyShas,
          (sha) => o.revParse(repo.full, `${sha}^`),
          (sha) => o.trees.tree(repo, `${sha}^^`),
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
    framework,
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
    framework,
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

  const judged = o.judge
    ? await askJudge(
        {
          judgeDir: join(o.cacheRoot, `judge`, repo.name),
          repo: repo.name,
          judge: o.judge,
          options: o.judgeOptions,
        },
        judgeRequests(bugRuns).map((r) => ({
          ...r,
          keyLine: kc.lines.get(r.bug) ?? ``,
        })),
      )
    : undefined
  return {
    score: score(bugRuns, judged),
    unusable: kc.unusable,
    keyLines: kc.lines,
  }
}
