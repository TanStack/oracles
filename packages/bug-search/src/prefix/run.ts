/**
 * The prefix runner: runs a set of `@tanstack/oracles` files on one version
 * of a bench library, either exploring (a campaign at a seed, with the run
 * multiplier) or replaying one found failure, and reads the result.
 *
 * The decisions are pure functions with laws in
 * `tests/oracle/prefix-run.oracle.property.test.ts`; `runOracles` is the wiring
 * (scratch folder, a vitest process, its reporter), with its integration run in
 * `tests/oracle/prefix-runner.oracle.property.test.ts`.
 */
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { runCapture } from '../proc.ts'
import type { Exploration, Failure, Replay, ReplayResult } from './score.ts'

/** Every property explores this many times its declared runs. */
export const RUNS_MULTIPLIER = 50

// ---------- the scratch folder ----------

export interface LayoutPlan {
  /** Real folders, created in the scratch folder. */
  dirs: Array<string>
  /** Entries linked to the same path in the tree. */
  links: Array<string>
  /** Oracle files copied in. */
  copies: Array<string>
}

/**
 * The scratch folder for one tree: the folders on each oracle file's path are
 * real, the oracle files are copied, and every other entry of those folders
 * (and of the root) links to the tree, so no write lands inside it.
 * `listDir(dir)` names the tree's entries in `dir` (`` for the root).
 */
export function layoutPlan(
  oracleFiles: ReadonlyArray<string>,
  listDir: (dir: string) => ReadonlyArray<string>,
): LayoutPlan {
  const copies = [...new Set(oracleFiles)].sort()
  const dirs = new Set<string>([``])
  for (const f of copies) {
    const parts = f.split(`/`)
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join(`/`))
  }
  const taken = new Set([...dirs, ...copies])
  const links: Array<string> = []
  for (const d of dirs)
    for (const name of listDir(d)) {
      const p = d ? `${d}/${name}` : name
      if (!taken.has(p)) links.push(p)
    }
  return { dirs: [...dirs].filter(Boolean).sort(), links: links.sort(), copies }
}

// ---------- run records ----------

export interface ErrorRecord {
  name: string
  message: string
  expected?: string
  actual?: string
  cause?: ErrorRecord
}

export interface TestRecord {
  /** Its suites' names and its own, outermost first (vitest's full name joins them with ` > `, losing their bounds). */
  names: Array<string>
  state: `passed` | `failed` | `skipped` | `pending`
  errors: Array<ErrorRecord>
}

export interface RunRecord {
  /** A time limit stopped the job before it ended: a test's own, or the batch's stall limit. */
  timedOut: boolean
  /** vitest reported the run's end, so its errors outside any test are known. */
  reported: boolean
  /** Test files that failed to load. */
  loadErrors: Array<string>
  /** Errors outside any test: they belong to the batch, so every job in it has them. */
  unhandled: Array<string>
  tests: Array<TestRecord>
}

const VIOLATION = `OracleViolation`

const violationOf = (e: ErrorRecord): ErrorRecord | undefined =>
  e.name === VIOLATION ? e : e.cause?.name === VIOLATION ? e.cause : undefined

/** The reason a run couldn't run, or undefined when its result stands. */
function couldNotRun(r: RunRecord): string | undefined {
  if (r.timedOut) return `time limit`
  if (r.loadErrors.length) return `load failed: ${r.loadErrors.join(`; `)}`
  if (r.unhandled.length) return `unhandled: ${r.unhandled.join(`; `)}`
  for (const t of r.tests)
    if (t.state === `failed` && !t.errors.some((e) => violationOf(e)))
      return `${t.names.join(` > `)}: ${t.errors.map((e) => e.name).join(`, `) || `failed with no error`}`
  return undefined
}

const line = (text: string, prefix: string) =>
  text
    .split(`\n`)
    .find((l) => l.startsWith(prefix))
    ?.slice(prefix.length)

/** The words of a POSIX shell command, as the framework prints one: bare text, `\x` escapes and single-quoted parts (`'\''` is a quote). */
const shellWords = (text: string): Array<string> =>
  (text.match(/(?:'[^']*'|\\.|[^\s'\\])+/g) ?? []).map((w) =>
    w.replace(
      /'([^']*)'|\\(.)/g,
      (_, quoted?: string, escaped?: string) => quoted ?? escaped!,
    ),
  )

/** The `NAME=value` words of a printed command, by name; undefined for a name it does not print. */
function printedVariables(text: string) {
  const words = shellWords(text)
  return (name: string) =>
    words.find((w) => w.startsWith(`${name}=`))?.slice(name.length + 1)
}

/** The variables a campaign's Replay line must print for its failure to be replayed. */
const REPLAY_VARIABLES = [`ORACLE_SEED`, `ORACLE_PATH`, `ORACLE_UNIT`]

/**
 * vitest's name filter for a test: its names, escaped, joined as the runner's vitest joins them (a space in vitest 4,
 * ` > ` from vitest 5), so that no other test's name matches it.
 */
const namePattern = (names: ReadonlyArray<string>) =>
  `^${names
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`))
    .join(VITEST_JOIN)}$`

/**
 * A failure's replay: the failing test's own name pattern, and for a campaign's failure the seed, path and unit its
 * Replay line prints. A Replay line that lacks one of them replays nothing: the replay names what it lacks.
 */
function replayOf(
  t: TestRecord,
  errors: ReadonlyArray<ErrorRecord>,
  property: string,
): Replay {
  const replay = errors
    .map((e) => line(e.message, `Replay: `))
    .find((l) => l !== undefined)
  if (replay === undefined) return { property, test: namePattern(t.names) }
  const value = printedVariables(replay)
  const lacks = REPLAY_VARIABLES.filter((n) => value(n) === undefined)
  if (lacks.length) return { property, test: namePattern(t.names), lacks }
  // The unit the Replay line names may be another than the failing test's (a fixed-seed unit's drawn base replays
  // through the random unit): the replay selects that unit, in the failing test's suites.
  const unit = value(`ORACLE_UNIT`)!
  return {
    property,
    test: namePattern([...t.names.slice(0, -1), unit]),
    seed: Number(value(`ORACLE_SEED`)),
    path: value(`ORACLE_PATH`)!,
    unit,
  }
}

/** What an exploration found: its distinct law violations, or why it couldn't run. */
export function exploration(r: RunRecord): Exploration {
  const why = couldNotRun(r)
  if (why !== undefined) return { couldNotRun: why }
  const found = new Map<string, Failure>()
  for (const t of r.tests)
    for (const e of t.errors) {
      const v = violationOf(e)
      if (!v) continue
      const property = v.message.split(` violated at checkpoint `)[0]!
      const history = line(v.message, `History: `) ?? ``
      // A failure found by several tests is one failure; any of their replays reruns it.
      found.set(JSON.stringify([property, history]), {
        property,
        history,
        expected: v.expected ?? ``,
        actual: v.actual ?? ``,
        replay: replayOf(t, [e, v], property),
      })
    }
  return { failures: [...found.values()] }
}

/** A replay's result: its selected test failed with a law violation, or passed. */
export function replayResult(r: RunRecord): ReplayResult {
  const why = couldNotRun(r)
  if (why !== undefined) return { couldNotRun: why }
  const ran = r.tests.filter(
    (t) => t.state === `passed` || t.state === `failed`,
  )
  if (!ran.length) return { couldNotRun: `the replay selected no test` }
  return ran.some((t) => t.state === `failed`) ? `fail` : `pass`
}

// ---------- the environment ----------

export function exploreEnv(seed: number): { env: Record<string, string> } {
  return {
    env: {
      ORACLE_SEED: String(seed),
      ORACLE_RUNS_MULTIPLIER: String(RUNS_MULTIPLIER),
    },
  }
}

/** A replay: the framework's selection when the failure has a seed and path, and its test by its own pattern. */
export function replayEnv(r: Replay): {
  env: Record<string, string>
  test: string
} {
  return {
    env:
      r.seed === undefined
        ? {}
        : {
            ORACLE_SEED: String(r.seed),
            ORACLE_PATH: r.path!,
            ORACLE_PROPERTY: r.property,
            ORACLE_UNIT: r.unit!,
          },
    test: r.test,
  }
}

// ---------- the cache ----------

/**
 * The run-record cache's key of a job: the oracle folder's files and their
 * contents, the runner's settings, the framework the runs load (frameworkId), the snapshot build its trees were made from (the
 * snapshot's seal, new with each build), the version of the job's tree (its
 * commit, or the snapshot, in its build's folder, whose hash covers the snapshot's path, seal and treeSetup) and what the job runs (its environment, which
 * holds the run multiplier, and its selected test). Never its id, which only
 * names it within one command.
 */
export function cacheKey(
  job: OracleJob,
  files: ReadonlyArray<readonly [string, string]>,
  settings: { timeoutSec: number },
  snapshot: string,
  framework: string,
): string {
  // The set of files: each path once, in path order.
  const byPath = new Map(files)
  const sorted = [...byPath.keys()]
    .sort()
    .map((path) => [path, byPath.get(path)])
  return createHash(`sha256`)
    .update(
      JSON.stringify([
        sorted,
        settings,
        snapshot,
        framework,
        [basename(dirname(job.tree)), basename(job.tree)],
        job.env,
        job.test,
      ]),
    )
    .digest(`hex`)
}

/**
 * A run is kept only when it ended within its limits, vitest reported the run's end, and no error outside any test
 * came with it: a later run may finish, and an outside error depends on the jobs that shared its batch.
 */
export const cacheable = (r: RunRecord): boolean =>
  !r.timedOut && r.reported && r.unhandled.length === 0

// ---------- the wiring ----------

const require = createRequire(import.meta.url)
export const packageDir = (name: string) =>
  dirname(require.resolve(`${name}/package.json`))

/** Every file under a folder, by path relative to it. */
function filesUnder(root: string, dir = ``): Array<string> {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = dir ? `${dir}/${e.name}` : e.name
    return e.isDirectory() ? filesUnder(root, rel) : [rel]
  })
}

/**
 * The framework a run loads, as an id: vitest's and fast-check's versions, and @tanstack/oracles' version and built
 * files (a workspace build changes its files, not its version). `dirOf` names each package's folder.
 */
export function frameworkId(dirOf: (name: string) => string): string {
  const h = createHash(`sha256`)
  for (const name of [`vitest`, `fast-check`, `@tanstack/oracles`]) {
    const { version } = JSON.parse(
      readFileSync(join(dirOf(name), `package.json`), `utf8`),
    ) as { version: string }
    h.update(`${name}\0${version}\0`)
  }
  const dist = join(dirOf(`@tanstack/oracles`), `dist`)
  for (const f of filesUnder(dist).sort())
    h.update(`${f}\0`)
      .update(readFileSync(join(dist, f)))
      .update(`\0`)
  return h.digest(`hex`)
}
/**
 * How the runner's vitest joins a test's names for its name filter: a space, as vitest 4 (this package's) does. A
 * vitest that joins with ` > ` (vitest 5) fails the replay laws, whose model reads the installed vitest's version.
 */
const VITEST_JOIN = ` `

/** One run of the oracle files: a version, its environment, and a test pattern to run alone (a replay). */
export interface OracleJob {
  id: string
  tree: string
  env: Record<string, string>
  test?: string
}

/** Seconds past --timeout-s that a batch may go with no test ending before it is stopped. */
export const STALL_MARGIN_SEC = 60

export interface RunOraclesOptions {
  jobs: ReadonlyArray<OracleJob>
  /** The oracle folder, its oracle files (the ones vitest runs), and every file in it (helpers too), by relative path. */
  oracleRoot: string
  oracleFiles: ReadonlyArray<string>
  stagedFiles: ReadonlyArray<string>
  /** Seconds one test may run. */
  timeoutSec: number
  /** The batch stops once no test has ended for timeoutSec plus this (STALL_MARGIN_SEC). */
  stallMarginSec?: number
  /** Where scratch folders go. */
  scratchRoot: string
}

const TIMED_OUT = /Test timed out in \d+ms/

type ErrorLike = {
  name?: unknown
  message?: unknown
  expected?: unknown
  actual?: unknown
  cause?: ErrorLike
}
const fields = (e: ErrorLike) => ({
  name: String(e.name ?? `Error`),
  message: String(e.message ?? ``),
  ...(e.expected === undefined ? {} : { expected: String(e.expected) }),
  ...(e.actual === undefined ? {} : { actual: String(e.actual) }),
})
/** An error and its cause: a campaign's violation is the cause of fast-check's error. */
const errorRecord = (e: ErrorLike): ErrorRecord => ({
  ...fields(e),
  ...(e.cause ? { cause: fields(e.cause) } : {}),
})

/** A test module as the batch's reporter writes it: plain data from vitest's test modules. */
export interface ModuleData {
  moduleId: string
  project: string
  errors: ReadonlyArray<{ message?: unknown }>
  tests: ReadonlyArray<{
    names: ReadonlyArray<string>
    state: string
    errors?: ReadonlyArray<ErrorLike>
  }>
}

type JobRecord = Pick<RunRecord, `tests` | `loadErrors` | `unhandled`> & {
  modules: number
}
/** Each job's record (by project name) from the batch's test modules: what they hold, and how many ended. */
export function recordOf(
  modules: ReadonlyArray<ModuleData>,
  unhandled: ReadonlyArray<{ message?: unknown }>,
): Record<string, JobRecord> {
  const byProject: Record<string, JobRecord> = {}
  const of = (name: string) =>
    (byProject[name] ??= {
      tests: [],
      loadErrors: [],
      unhandled: [],
      modules: 0,
    })
  for (const m of modules) {
    const p = of(m.project)
    p.modules++
    for (const e of m.errors)
      p.loadErrors.push(`${m.moduleId}: ${String(e.message)}`)
    for (const t of m.tests)
      p.tests.push({
        names: [...t.names],
        state: t.state as TestRecord[`state`],
        errors: (t.errors ?? []).map(errorRecord),
      })
  }
  // An error outside any test belongs to no one job: every job that ran couldn't run.
  for (const e of unhandled)
    for (const p of Object.values(byProject))
      p.unhandled.push(String(e.message))
  return byProject
}

/** What a batch's records file holds: the modules that ended, one line each, and the run's end when vitest reported it. */
export function readRecords(text: string): {
  modules: Array<ModuleData>
  end?: { modules: Array<ModuleData>; unhandled: Array<{ message?: unknown }> }
} {
  // A batch stopped while the reporter wrote a line leaves it cut short: that line holds nothing whole.
  const lines = text.split(`\n`).flatMap((l) => {
    try {
      return [
        JSON.parse(l) as
          | { module: ModuleData }
          | {
              end: {
                modules: Array<ModuleData>
                unhandled: Array<{ message?: unknown }>
              }
            },
      ]
    } catch {
      return []
    }
  })
  const end = lines.flatMap((l) => (`end` in l ? [l.end] : []))[0]
  return {
    modules: lines.flatMap((l) => (`module` in l ? [l.module] : [])),
    ...(end ? { end } : {}),
  }
}

// The batch's vitest config. Its reporter appends each test module, as plain data, to the records file when the module
// ends, and the run's end with every module and the errors outside any test; it writes a line to its progress
// channel (file descriptor 3) for each test that ends, which is the activity the stall limit watches: output on
// stdout, a stalled import's say, is none. `config` holds the projects; `out`, the records file.
const configText = (
  projects: unknown,
  out: string,
) => `import { appendFileSync, writeSync } from 'node:fs'
const err = (e) => e && { name: e.name, message: e.message, expected: e.expected, actual: e.actual, cause: err(e.cause) }
const names = (t) => { const out = []; for (let at = t; at && at.type !== 'module'; at = at.parent) out.unshift(at.name); return out }
const data = (m) => ({
  moduleId: m.moduleId,
  project: m.project.name,
  errors: m.errors().map((e) => ({ message: e.message })),
  tests: [...m.children.allTests()].map((t) => ({ names: names(t), state: t.result().state, errors: (t.result().errors ?? []).map(err) })),
})
const add = (record) => appendFileSync(${JSON.stringify(out)}, JSON.stringify(record) + '\\n')
export default {
  test: {
    projects: ${JSON.stringify(projects)},
    reporters: [{
      onTestCaseResult: () => writeSync(3, 'test ended\\n'),
      onTestModuleEnd: (m) => { add({ module: data(m) }); writeSync(3, 'module ended\\n') },
      onTestRunEnd: (modules, unhandled) => add({ end: { modules: modules.map(data), unhandled: unhandled.map((e) => ({ message: e.message })) } }),
    }],
  },
}
`

/**
 * Runs every job in one vitest process of its own, one project per job, each
 * in its own scratch folder (see `layoutPlan`), and returns each job's run
 * record. At the batch's limit its whole process group is stopped.
 */
export async function runOracles(
  o: RunOraclesOptions,
): Promise<Map<string, RunRecord>> {
  mkdirSync(o.scratchRoot, { recursive: true })
  const batch = mkdtempSync(join(o.scratchRoot, `batch-`))
  try {
    const projects = o.jobs.map((job, i) => {
      const dir = join(batch, String(i))
      const plan = layoutPlan(o.stagedFiles, (d) =>
        existsSync(join(job.tree, d)) ? readdirSync(join(job.tree, d)) : [],
      )
      // The job's folder, then the real folders on the oracle files' paths (sorted: each parent first).
      for (const d of [``, ...plan.dirs]) mkdirSync(join(dir, d))
      for (const l of plan.links) symlinkSync(join(job.tree, l), join(dir, l))
      for (const c of plan.copies)
        copyFileSync(join(o.oracleRoot, c), join(dir, c))
      return {
        resolve: {
          alias: {
            '@tanstack/oracles': packageDir(`@tanstack/oracles`),
            'fast-check': packageDir(`fast-check`),
          },
        },
        test: {
          name: job.id,
          root: dir,
          include: [...new Set(o.oracleFiles)].sort(),
          env: job.env,
          testTimeout: o.timeoutSec * 1000,
          ...(job.test ? { testNamePattern: job.test } : {}),
        },
      }
    })
    const config = join(batch, `vitest.config.mjs`)
    const out = join(batch, `records.json`)
    writeFileSync(config, configText(projects, out))
    // The batch stops once no test has ended for its stall limit; a job whose modules had not all ended by then
    // timed out. The jobs see only their own selection: the framework's variables the runner inherits are dropped.
    // vitest keeps its results cache in its working directory: the batch's folder, so nothing lands where the command runs.
    const ran = await runCapture(
      process.execPath,
      [join(packageDir(`vitest`), `vitest.mjs`), `run`, `--config`, config],
      {
        cwd: batch,
        env: Object.fromEntries(
          Object.entries(process.env).filter(([k]) => !k.startsWith(`ORACLE_`)),
        ),
        idleMs: (o.timeoutSec + (o.stallMarginSec ?? STALL_MARGIN_SEC)) * 1000,
        progress: true,
      },
    )
    const { modules, end } = readRecords(
      existsSync(out) ? readFileSync(out, `utf8`) : ``,
    )
    const records = end
      ? recordOf(end.modules, end.unhandled)
      : recordOf(modules, [])
    const files = new Set(o.oracleFiles).size
    return new Map(
      o.jobs.map((job) => {
        // A job's record stands once all its oracle files ended, whether vitest then reported the run's end or not.
        const r = records[job.id]
        const ended = r !== undefined && r.modules === files
        const timedOut = ended
          ? r.tests.some((t) => t.errors.some((e) => TIMED_OUT.test(e.message)))
          : ran.timedOut
        return [
          job.id,
          {
            timedOut,
            reported: end !== undefined,
            loadErrors: ended
              ? r.loadErrors
              : timedOut
                ? []
                : [
                    `no record: vitest ended without one for this job (exit ${ran.code})`,
                  ],
            unhandled: ended ? r.unhandled : [],
            tests: ended ? r.tests : [],
          },
        ]
      }),
    )
  } finally {
    rmSync(batch, { recursive: true })
  }
}
