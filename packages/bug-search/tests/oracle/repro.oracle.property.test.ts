/**
 * This oracle owns the outcome of one repro run: what `nodeReproRunner` in
 * `src/repro.ts` returns for a repro that the scorer runs on one tree. Its
 * promise is the `ExitStatus` of the run: `T` when the run times out, and
 * with the run's whole process group stopped; `2` for a crash; otherwise the
 * repro's exit code. It owns `src/repro.ts#nodeReproRunner`, with the
 * classifier and the process runner it calls.
 *
 * ```ts
 * runner(repo, repro, tree) // → T for a repro that runs past its timeout, and its children are gone
 * runner(repo, repro, tree) // → 2 for a repro that exits 1 with nothing on stdout and Error on stderr
 * runner(repo, repro, tree) // → 1 for a repro that exits 1 and prints BUG on stdout
 * runner(repo, repro, tree) // → -15 for a repro that is killed by SIGTERM
 * ```
 *
 * Why is a crash a 2 and not a 1? A repro that cannot import the code under
 * test, or calls an API that the tree lacks, prints a stack trace and exits 1.
 * Read as a bug report it would count as a bug found, so the scorer sees a
 * setup error instead, and a repro that printed its verdict on stdout still
 * reports 1. Why does a timeout stop the children too? A repro that starts a
 * helper process and then hangs would otherwise keep the helper running after
 * its verdict, which slows and skews every later run on the machine.
 *
 * How the oracle knows. A history is one repro script: its exit (0, 1, 2, 3,
 * a SIGTERM to itself, or a hang), its stdout and its stderr. A hang also
 * starts a `sleep` child and records both process ids. The model reads the
 * history: a hang is `T`, a SIGTERM is -15, and an exit 1 whose stdout is blank
 * and whose stderr has `Error` is 2. The driver runs the real script through
 * the real runner, with a short timeout for a hang and a long one otherwise,
 * then checks that both recorded processes are gone. The check compares the
 * outcome with the model, and the process ids with "stopped".
 *
 * Laws. For every repro run, the result is `T` when the run times out, with
 * its whole process group stopped; `2` for a crash, which is exit 1 with
 * empty stdout and `Error` on stderr; otherwise the exit code (outcome).
 *
 * Limits: whitespace in stdout is limited to space, tab and newline; the
 * oracle reads whitespace-only stdout as empty, as the scorer's strip does,
 * and the docs say only "empty", so whether a blank line counts is the
 * maintainers' question; the repro's command line and environment are not
 * judged, since no approved law covers them; a hang needs the repro to record
 * its children before the 0.5-second timeout, so a machine that stalls that
 * long can fail the history with `no pids recorded`.
 */
import { execFileSync } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { nodeReproRunner } from '../../src/repro.ts'
import type { ConstructedHistory, Observation } from '@tanstack/oracles'
import type { Repo } from '../../src/repos.ts'
import type { ExitStatus } from '../../src/repro.ts'

const DOC = `packages/bug-search/docs/adding-a-benchmark.md`
const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
const HANG_SEC = 0.5
/** The driver's own bound on a run: far above a normal repro, far below a stuck one. */
const BOUND_MS = 3000
const LIMIT_SEC = 10

// ---------- the history: one repro script ----------

type Outcome = 0 | 1 | 2 | 3 | `signal` | `hang`
interface Script {
  exit: Outcome
  stdout: string
  stderr: string
}

const script = fc.record({
  exit: fc.oneof(
    { weight: 24, arbitrary: fc.constantFrom<Outcome>(0, 1, 2, 3, `signal`) },
    { weight: 1, arbitrary: fc.constant<Outcome>(`hang`) },
  ),
  stdout: fc.constantFrom(``, ` \n`, `BUG: x`, `\t`),
  stderr: fc.constantFrom(
    ``,
    `Error: boom`,
    `error: lower-case`,
    `rror: no capital`,
  ),
})

/** The source of the repro: it writes its output synchronously, then exits as the history says. */
function source(s: Script): string {
  const out = [
    `import { spawn } from 'node:child_process'`,
    `import { renameSync, writeFileSync, writeSync } from 'node:fs'`,
    `const root = process.argv[2]`,
    `writeSync(1, ${JSON.stringify(s.stdout)})`,
    `writeSync(2, ${JSON.stringify(s.stderr)})`,
  ]
  if (s.exit === `hang`)
    out.push(
      `const child = spawn('sleep', ['30'], { stdio: 'ignore' })`,
      // Written whole, then renamed into place: a reader never finds it half written.
      `writeFileSync(root + '/pids.json.tmp', JSON.stringify({ self: process.pid, child: child.pid }))`,
      `renameSync(root + '/pids.json.tmp', root + '/pids.json')`,
      `setInterval(() => {}, 1000)`,
    )
  else if (s.exit === `signal`) out.push(`process.kill(process.pid, 'SIGTERM')`)
  else out.push(`process.exitCode = ${s.exit}`)
  return out.join(`\n`) + `\n`
}

// ---------- the model ----------

interface Owed {
  exit: ExitStatus
  /** Only for a hang: its repro and its child are stopped. */
  stopped?: true
}

function owed(s: Script): Owed {
  if (s.exit === `hang`) return { exit: `T`, stopped: true }
  const code = s.exit === `signal` ? -15 : s.exit
  const crash =
    code === 1 && s.stdout.trim() === `` && s.stderr.includes(`Error`)
  return { exit: crash ? 2 : code }
}

const STATE = {
  hangs: `a run that hangs`,
  crash: `a crash`,
  bug: `a bug on stdout`,
  signal: `a signal`,
  blank: `whitespace-only stdout`,
} as const

function entered(s: Script): Array<string> {
  const out: Array<string> = []
  if (s.exit === `hang`) out.push(STATE.hangs)
  if (s.exit === `signal`) out.push(STATE.signal)
  if (s.exit === 1 && s.stdout.trim() !== ``) out.push(STATE.bug)
  if (s.exit === 1 && s.stdout.trim() === `` && s.stderr.includes(`Error`))
    out.push(STATE.crash)
  if (s.stdout !== `` && s.stdout.trim() === ``) out.push(STATE.blank)
  return out
}

const CONSTRUCTED: Array<ConstructedHistory<Script>> = [
  {
    name: STATE.crash,
    enters: [STATE.crash],
    build: () => ({ exit: 1, stdout: ``, stderr: `Error: boom` }),
  },
  {
    name: STATE.bug,
    enters: [STATE.bug],
    build: () => ({ exit: 1, stdout: `BUG: x`, stderr: `Error: boom` }),
  },
  {
    name: STATE.signal,
    enters: [STATE.signal],
    build: () => ({ exit: `signal`, stdout: ``, stderr: `` }),
  },
  {
    name: STATE.blank,
    enters: [STATE.blank],
    build: () => ({ exit: 1, stdout: ` \n`, stderr: `Error: boom` }),
  },
]

// ---------- the driver ----------

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** The run, or an error when it has not settled within the driver's bound. */
function bounded<T>(p: Promise<T>, ms: number): Promise<T> {
  const limit = new Promise<never>((_, reject) => {
    AbortSignal.timeout(ms).addEventListener(`abort`, () =>
      reject(new Error(`the driver's bound of ${ms} ms passed`)),
    )
  })
  return Promise.race([p, limit])
}

/** Whether a process exists and is not a zombie, by its state in `ps`. */
function alive(pid: number): boolean {
  try {
    const stat = execFileSync(`ps`, [`-o`, `stat=`, `-p`, String(pid)], {
      encoding: `utf8`,
    }).trim()
    return stat !== `` && !stat.startsWith(`Z`)
  } catch {
    return false
  }
}

/** Whether the repro and its child are both stopped within a bounded poll. */
async function stopped(
  tree: string,
  started: Array<number>,
): Promise<true | string> {
  let pids: { self: number; child: number }
  try {
    pids = JSON.parse(readFileSync(join(tree, `pids.json`), `utf8`))
  } catch {
    // Stopped by its limit before it started its child: nothing of it is left to stop, the same outcome as stopped.
    // (The trace says so as one value, so two runs that differ only in when the limit came agree.)
    return true
  }
  started.push(pids.self, pids.child)
  for (let i = 0; i < 50; i++) {
    if (!alive(pids.self) && !alive(pids.child)) return true
    await sleep(10)
  }
  return `still running: ${[pids.self, pids.child].filter(alive).join(`, `)}`
}

async function drive(
  s: Script,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `repro-oracle-`))
  const started: Array<number> = []
  try {
    const tree = join(dir, `tree`)
    mkdirSync(tree)
    const repro = join(dir, `repro`, `R.mjs`)
    mkdirSync(dirname(repro), { recursive: true })
    writeFileSync(repro, source(s))
    const repo = { snap: dir, tsx: false } as unknown as Repo
    let exit: ExitStatus | undefined
    let threw: string | undefined
    try {
      // Building the runner can fail too: a crash there is the run's outcome.
      const runner = nodeReproRunner(
        s.exit === `hang` ? HANG_SEC : LIMIT_SEC,
        `node`,
        join(dir, `tmp`),
      )
      exit = await bounded(runner(repo, repro, tree), BOUND_MS)
    } catch (e) {
      threw = String(e)
    }
    observe(`threw`, threw)
    observe(`exit`, exit)
    if (s.exit === `hang` && threw === undefined)
      observe(`stopped`, await stopped(tree, started))
  } finally {
    // The fixture's pids, also when the run passed its bound (then `stopped` never read them).
    try {
      const pids = JSON.parse(
        readFileSync(join(dir, `tree`, `pids.json`), `utf8`),
      ) as { self: number; child: number }
      started.push(pids.self, pids.child)
    } catch {
      // The fixture recorded no pids.
    }
    for (const pid of started)
      if (alive(pid)) {
        try {
          process.kill(pid, `SIGKILL`)
        } catch {
          // Gone between the check and the kill.
        }
      }
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- the check and the law ----------

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

function checkOutcome(_s: Script, trace: ReadonlyArray<Observation>, o: Owed) {
  const threw = differs(`threw`, `outcome`, seen(trace, `threw`), undefined)
  if (threw) return threw
  const v = differs(`exit`, `outcome`, seen(trace, `exit`), o.exit)
  if (v) return v
  if (o.stopped) {
    const s = seen(trace, `stopped`)
    return differs(`stopped`, `group`, s, true) ?? pass
  }
  return pass
}

oracleProperty({
  id: `bug-search.repro.outcome`,
  law: {
    statement: `For every repro run, the result is T when the run times out, with its whole process group stopped; 2 for a crash, which is exit 1 with empty stdout and Error on stderr; otherwise the repro's exit code.`,
    authority: `${DOC} §3: the verdict goes on stdout, and the scorer reads an exit 1 with empty stdout and Error on stderr as a crash (2); the scorer kills a repro after 20 seconds. repro.ts header, the same rules.`,
    limits: `Whitespace in stdout is space, tab and newline. Whitespace-only stdout counts as empty for the crash rule: ${DECIDED}, a limit, not a law change. The repro's command line and environment are judged by bug-search.repro.invocation. A hang's group is judged when the repro recorded its children inside the 0.5-second timeout; one stopped before it started them (under load) has none to stop.`,
  },
  owns: [`src/repro.ts#nodeReproRunner`],
  histories: {
    arbitrary: script,
    runs: 12,
    fixedSeeds: [20261124],
    // A hang is one fixed history: it runs its timeout once, and the calibrations
    // below reuse it. A fixed history is not reach, so the hang is measured.
    states: [STATE.crash, STATE.bug, STATE.signal, STATE.blank],
    measured: [STATE.hangs],
    constructed: CONSTRUCTED,
    fixed: [
      {
        name: `a run that hangs`,
        history: { exit: `hang`, stdout: `BUG: x`, stderr: `` },
      },
    ],
    bases: 1,
  },
  model: owed,
  reached: entered,
  driver: drive,
  check: checkOutcome,
  calibrations: [
    {
      name: `a timed-out run reported as its exit code`,
      law: `outcome`,
      history: { fixed: `a run that hangs` },
      corrupt: (trace) =>
        trace.map((o) => (o.checkpoint === `exit` ? { ...o, value: 1 } : o)),
    },
    {
      name: `a timed-out run that leaves its child running`,
      law: `group`,
      history: { fixed: `a run that hangs` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `stopped` ? { ...o, value: `still running: 1` } : o,
        ),
    },
  ],
})

// ---------- the invocation: the command line and environment ----------

const INVOKE = {
  statement: `For every repro, the command is [--import <snapshot's tsx loader> when the repo uses tsx] --expose-gc <repro file name> <root>, run in the repro's folder, with no NODE_OPTIONS or VITEST* variables and TMPDIR under the cache.`,
  authority: `packages/bug-search/docs/adding-a-benchmark.md §3 "Invocation" (node [--import <snap>/node_modules/tsx/dist/esm/index.mjs] --expose-gc <ID>.mjs <root>, run in key/repro/), and ${DECIDED}: the repro command line and environment are as this law states.`,
  limits: `The TMPDIR is the cache folder the runner is given; a runner given none is a type error. The tsx loader is only checked for its path, not for what it does.`,
}

interface Invocation {
  tsx: boolean
  name: `V1` | `R`
}
const invocation = fc.record({
  tsx: fc.boolean(),
  name: fc.constantFrom<`V1` | `R`>(`V1`, `R`),
})

const SEEN_FILE = `seen.json`
const DRIVE_NODE_OPTIONS = `--no-warnings`

async function driveInvocation(
  h: Invocation,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `repro-invocation-`))
  const real = realpathSync(dir)
  const here = (text: string) =>
    text.split(real).join(`<dir>`).split(dir).join(`<dir>`)
  const saved = {
    node: process.env.NODE_OPTIONS,
    vitest: process.env.VITEST_POOL_ID,
  }
  try {
    const snap = join(dir, `snap`)
    const loader = join(snap, `node_modules`, `tsx`, `dist`, `esm`, `index.mjs`)
    mkdirSync(join(snap, `node_modules`, `tsx`, `dist`, `esm`), {
      recursive: true,
    })
    writeFileSync(loader, ``)
    const tree = join(dir, `tree`)
    mkdirSync(tree)
    const cache = join(dir, `cache`, `tmp`)
    const repro = join(dir, `key`, `repro`, `${h.name}.mjs`)
    mkdirSync(join(dir, `key`, `repro`), { recursive: true })
    writeFileSync(
      repro,
      `import { writeFileSync } from 'node:fs'
let tmpWritable = false
try {
  writeFileSync(process.env.TMPDIR + '/probe', '')
  tmpWritable = true
} catch {
  tmpWritable = false
}
writeFileSync(process.argv[2] + '/${SEEN_FILE}', JSON.stringify({
  tmpWritable,
  execArgv: process.execArgv,
  script: process.argv[1].split('/').pop(),
  root: process.argv[2],
  cwd: process.cwd(),
  tmp: process.env.TMPDIR ?? null,
  env: Object.keys(process.env).filter((k) => k === 'NODE_OPTIONS' || k.startsWith('VITEST')),
}))
`,
    )
    // The driver's own environment carries what the runner must not pass on.
    process.env.NODE_OPTIONS = DRIVE_NODE_OPTIONS
    process.env.VITEST_POOL_ID = `1`
    const repo = { snap, tsx: h.tsx } as unknown as Repo
    let threw: string | undefined
    try {
      const runner = nodeReproRunner(LIMIT_SEC, `node`, cache)
      await bounded(runner(repo, repro, tree), BOUND_MS)
    } catch (e) {
      threw = here(String(e))
    }
    observe(`threw`, threw)
    let written: unknown = null
    try {
      written = JSON.parse(readFileSync(join(tree, SEEN_FILE), `utf8`))
    } catch {
      written = null
    }
    observe(`seen`, written === null ? null : here(JSON.stringify(written)))
  } finally {
    if (saved.node === undefined) delete process.env.NODE_OPTIONS
    else process.env.NODE_OPTIONS = saved.node
    if (saved.vitest === undefined) delete process.env.VITEST_POOL_ID
    else process.env.VITEST_POOL_ID = saved.vitest
    rmSync(dir, { recursive: true, force: true })
  }
}

interface Expect {
  tmpWritable: boolean
  execArgv: Array<string>
  script: string
  root: string
  cwd: string
  tmp: string
  env: Array<string>
}
/** The command the law states, with the placeholders the driver writes in place of its folders. */
function expectInvocation(h: Invocation): Expect {
  const loader = `<dir>/snap/node_modules/tsx/dist/esm/index.mjs`
  return {
    tmpWritable: true,
    execArgv: h.tsx ? [`--import`, loader, `--expose-gc`] : [`--expose-gc`],
    script: `${h.name}.mjs`,
    root: `<dir>/tree`,
    cwd: `<dir>/key/repro`,
    tmp: `<dir>/cache/tmp`,
    env: [],
  }
}

function checkInvocation(
  _h: Invocation,
  trace: ReadonlyArray<Observation>,
  want: Expect,
) {
  const threw = differs(`threw`, `invocation`, seen(trace, `threw`), undefined)
  if (threw) return threw
  const raw = seen(trace, `seen`) as string | null
  if (raw === null)
    return differs(`seen`, `invocation`, `no run`, `a run`) ?? pass
  const got = JSON.parse(raw) as {
    tmpWritable: boolean
    execArgv: Array<string>
    script: string
    root: string
    cwd: string
    tmp: string | null
    env: Array<string>
  }
  const gotPlace = { ...got, tmp: got.tmp ?? `none` }
  const gotCheck = {
    tmpWritable: gotPlace.tmpWritable,
    execArgv: gotPlace.execArgv,
    script: gotPlace.script,
    root: gotPlace.root,
    cwd: gotPlace.cwd,
    tmp: gotPlace.tmp,
    env: gotPlace.env,
  }
  return (
    differs(
      `seen`,
      `invocation`,
      JSON.stringify(gotCheck),
      JSON.stringify(want),
    ) ?? pass
  )
}

oracleProperty({
  id: `bug-search.repro.invocation`,
  law: INVOKE,
  owns: [`src/repro.ts#nodeReproRunner`],
  histories: {
    arbitrary: invocation,
    runs: 8,
    fixedSeeds: [20261124],
    fixed: [
      {
        name: `a repo that uses tsx`,
        history: { tsx: true, name: `V1` as const },
      },
    ],
  },
  model: expectInvocation,
  driver: driveInvocation,
  check: checkInvocation,
  calibrations: [
    {
      name: `a command without --expose-gc`,
      law: `invocation`,
      history: { fixed: `a repo that uses tsx` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `seen` && typeof o.value === `string`
            ? {
                ...o,
                value: o.value.replace(`"--expose-gc"`, `"--no-expose-gc"`),
              }
            : o,
        ),
    },
  ],
})
