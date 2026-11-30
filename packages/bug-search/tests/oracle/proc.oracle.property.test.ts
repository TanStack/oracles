/**
 * This oracle owns `runCapture`, the one place that runs a command and keeps
 * its output: `src/proc.ts#runCapture`. Its promise is what a caller gets back
 * from a command: the exit code, stdout and stderr; the standard input the
 * caller gave; exit 127 for a command that cannot start; and, at its time limit,
 * the whole process group stopped, `T` reported, and no process left behind.
 *
 * ```ts
 * runCapture('cat', [], { input: 'abc' }) // → exit 0, stdout 'abc'
 * runCapture('no-such-program', []) // → exit 127: the command cannot start
 * runCapture('sleep', ['30'], { timeoutMs: 500 }) // → timed out: T, its group stopped
 * runCapture('node', ['-e', 'process.exit(3)']) // → exit 3, with no time limit
 * ```
 *
 * Why does the output pass through text decoding and newline conversion? A
 * repro's verdict is read from its stdout, and a Windows-style or an invalid
 * byte must not change what the scorer reads, so the decode is part of the
 * result the caller gets. Why must a command that never reads its standard
 * input still return its exit code? A repro that exits before reading its
 * input, with a large input given, otherwise fails the run with a broken pipe.
 *
 * How the oracle knows. A history is one command: its output bytes (including
 * a carriage return and an invalid byte), its stderr, its exit code, its
 * standard input (none, a string, or a long string), and what it does: exit,
 * echo its input, ignore its input, hang until the time limit, or be missing.
 * The model reads the history alone: the output is decoded with replacement
 * characters and newlines are made universal; an echo returns its input; a
 * missing command is 127; a hang is `T` with code -9, and its child is gone.
 * The driver runs the command through `runCapture` and bounds its own run: a
 * run that never settles is an error the check reports. The one time-limited
 * history is a fixed history, because it takes a second.
 *
 * Laws. For every command, runCapture returns its exit code, stdout and stderr;
 * it feeds the given stdin; a command that cannot start gives exit 127; at its
 * time limit it kills the whole process group, reports T, and leaves no process
 * behind (command).
 *
 * Limits: the environment and the working folder options are the callers' (the
 * working folder is observed through the repro invocation law); the exit hook
 * that stops groups when the runner itself exits or is interrupted is not in
 * this law, so it is not judged here; a hang needs the command to start its
 * child and record its pid inside the time limit, so a machine that stalls
 * that long can fail the fixed history with `no pids recorded`.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { runCapture } from '../../src/proc.ts'
import type { ConstructedHistory, Observation } from '@tanstack/oracles'
import type { RunResult } from '../../src/proc.ts'

const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
const HANG_MS = 500
/** The driver's own bound: far above a normal command, far below a stuck run. */
const BOUND_MS = 4000
/** Standard input that a command may leave unread, long enough to break a pipe. */
const BIG = `x`.repeat(4 * 1024 * 1024)

// ---------- the history: one command ----------

type Kind = `exit` | `echo` | `ignore` | `hang` | `missing`
type Stdin = `pipe` | `null`
interface Cmd {
  kind: Kind
  /** Output bytes: a carriage return, an invalid byte and a byte order mark's bytes are included on purpose. */
  bytes: Array<number>
  err: string
  code: 0 | 1 | 2 | 3
  input: `` | `abc` | `x\r\né` | `big`
  stdin: Stdin
}

const cmd = fc.record({
  kind: fc.oneof(
    {
      weight: 39,
      arbitrary: fc.constantFrom<Kind>(`exit`, `echo`, `ignore`, `missing`),
    },
    { weight: 1, arbitrary: fc.constant<Kind>(`hang`) },
  ),
  // The three bytes of a UTF-8 byte order mark too, in and out of order.
  bytes: fc.array(
    fc.constantFrom(0x41, 0x42, 0x0d, 0x0a, 0xff, 0xef, 0xbb, 0xbf),
    {
      maxLength: 8,
    },
  ),
  err: fc.constantFrom(``, `warn: quiet`, `Error: printed`),
  code: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3),
  input: fc.constantFrom<`` | `abc` | `x\r\né` | `big`>(
    ``,
    `abc`,
    `x\r\né`,
    `big`,
  ),
  stdin: fc.constantFrom<Stdin>(`pipe`, `pipe`, `null`),
})

const inputText = (c: Cmd): string => (c.input === `big` ? BIG : c.input)

// ---------- the model ----------

/** Universal newlines: a carriage return, alone or before a line feed, is a line feed. */
const newlines = (text: string): string => text.replace(/\r\n?/g, `\n`)
// Python's utf-8 text mode keeps a leading byte order mark as U+FEFF (only utf-8-sig drops it).
const decoded = (bytes: Array<number>): string =>
  newlines(
    new TextDecoder(`utf-8`, { ignoreBOM: true }).decode(
      Uint8Array.from(bytes),
    ),
  )

interface Owed {
  code: number
  stdout: string
  stderr: string
  timedOut: boolean
  /** Only for a hang: the command and its child are gone. */
  stopped?: true
}

function owed(c: Cmd): Owed {
  if (c.kind === `missing`)
    return { code: 127, stdout: ``, stderr: `ENOENT`, timedOut: false }
  if (c.kind === `hang`)
    return {
      code: -9,
      stdout: decoded(c.bytes),
      stderr: ``,
      timedOut: true,
      stopped: true,
    }
  if (c.kind === `echo`)
    return {
      code: 0,
      stdout: c.stdin === `null` ? `` : newlines(inputText(c)),
      stderr: ``,
      timedOut: false,
    }
  if (c.kind === `ignore`)
    return { code: 0, stdout: ``, stderr: ``, timedOut: false }
  return {
    code: c.code,
    stdout: decoded(c.bytes),
    stderr: c.err,
    timedOut: false,
  }
}

const STATE = {
  crlf: `output with a carriage return`,
  unread: `a command that never reads its input`,
  missing: `a command that cannot start`,
  echo: `input fed and echoed`,
  nullin: `a command with no standard input`,
} as const

function entered(c: Cmd): Array<string> {
  const out: Array<string> = []
  if (c.bytes.includes(0x0d) && c.kind === `exit`) out.push(STATE.crlf)
  if (c.kind === `ignore` && c.input === `big`) out.push(STATE.unread)
  if (c.kind === `missing`) out.push(STATE.missing)
  if (c.kind === `echo` && c.stdin === `pipe`) out.push(STATE.echo)
  if (c.kind === `echo` && c.stdin === `null`) out.push(STATE.nullin)
  return out
}

const CONSTRUCTED: Array<ConstructedHistory<Cmd>> = [
  {
    name: STATE.crlf,
    enters: [STATE.crlf],
    build: () => ({
      kind: `exit`,
      bytes: [0x41, 0x0d, 0x0a, 0x42],
      err: ``,
      code: 0,
      input: ``,
      stdin: `pipe`,
    }),
  },
  {
    name: STATE.unread,
    enters: [STATE.unread],
    build: () => ({
      kind: `ignore`,
      bytes: [],
      err: ``,
      code: 0,
      input: `big`,
      stdin: `pipe`,
    }),
  },
  {
    name: STATE.nullin,
    enters: [STATE.nullin],
    build: () => ({
      kind: `echo`,
      bytes: [],
      err: ``,
      code: 0,
      input: `abc`,
      stdin: `null`,
    }),
  },
  {
    name: STATE.missing,
    enters: [STATE.missing],
    build: () => ({
      kind: `missing`,
      bytes: [],
      err: ``,
      code: 0,
      input: ``,
      stdin: `pipe`,
    }),
  },
  {
    name: STATE.echo,
    enters: [STATE.echo],
    build: () => ({
      kind: `echo`,
      bytes: [],
      err: ``,
      code: 0,
      input: `x\r\né`,
      stdin: `pipe`,
    }),
  },
]

// ---------- the driver ----------

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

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

/** Whether the command's child is stopped within a bounded poll, by the pids it recorded. */
async function stopped(pidsFile: string): Promise<true | string> {
  let pids: { self: number; child: number }
  try {
    pids = JSON.parse(readFileSync(pidsFile, `utf8`))
  } catch {
    // Stopped by its limit before it started its child: nothing of it is left to stop.
    return `not started`
  }
  for (let i = 0; i < 50; i++) {
    if (!alive(pids.self) && !alive(pids.child)) return true
    await sleep(10)
  }
  return `still running: ${[pids.self, pids.child].filter(alive).join(`, `)}`
}

/** The run, or an error when it has not settled within the driver's bound. */
function bounded<T>(p: Promise<T>, ms: number): Promise<T> {
  const limit = new Promise<never>((_, reject) => {
    AbortSignal.timeout(ms).addEventListener(`abort`, () =>
      reject(new Error(`the driver's bound of ${ms} ms passed`)),
    )
  })
  return Promise.race([p, limit])
}

function source(c: Cmd, pidsFile: string): string {
  const out: Array<string> = []
  if (c.kind === `exit`)
    out.push(
      `import { writeSync } from 'node:fs'`,
      `writeSync(1, Buffer.from(${JSON.stringify(c.bytes)}))`,
      `writeSync(2, ${JSON.stringify(c.err)})`,
      `process.exitCode = ${c.code}`,
    )
  else if (c.kind === `echo`)
    out.push(
      `const chunks = []`,
      `process.stdin.on('data', (chunk) => chunks.push(chunk))`,
      `process.stdin.on('end', () => process.stdout.write(Buffer.concat(chunks)))`,
    )
  else if (c.kind === `ignore`) out.push(`process.exitCode = 0`)
  else if (c.kind === `hang`)
    out.push(
      `import { spawn } from 'node:child_process'`,
      `import { writeFileSync, writeSync } from 'node:fs'`,
      `writeSync(1, Buffer.from(${JSON.stringify(c.bytes)}))`,
      `const child = spawn('sleep', ['30'], { stdio: 'ignore' })`,
      `writeFileSync(${JSON.stringify(pidsFile)}, JSON.stringify({ self: process.pid, child: child.pid }))`,
      `setInterval(() => {}, 1000)`,
    )
  return out.join(`\n`) + `\n`
}

async function drive(
  c: Cmd,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-oracle-`))
  const pidsFile = join(dir, `pids.json`)
  try {
    const script = join(dir, `c.mjs`)
    writeFileSync(script, source(c, pidsFile))
    const missing = join(dir, `no-such-program`)
    const hang = c.kind === `hang`
    const options = {
      input:
        c.kind === `echo` || c.kind === `ignore` ? inputText(c) : undefined,
      stdinNull: c.kind === `echo` && c.stdin === `null`,
      timeoutMs: hang ? HANG_MS : undefined,
    }
    let r: RunResult | undefined
    let threw: string | undefined
    // Uncaught errors during the run are observations, not setup errors.
    const crashes: Array<string> = []
    const onCrash = (e: Error) => crashes.push(String(e))
    process.on(`uncaughtException`, onCrash)
    try {
      r = await bounded(
        c.kind === `missing`
          ? runCapture(missing, [], options)
          : runCapture(process.execPath, [script], options),
        BOUND_MS,
      )
    } catch (e) {
      threw = String(e)
    }
    process.off(`uncaughtException`, onCrash)
    observe(`threw`, threw)
    observe(
      `crashes`,
      crashes.map((x) => x.split(dir).join(`<dir>`)),
    )
    // The folder's name is random: its paths are recorded as a placeholder.
    const here = (text: string) => text.split(dir).join(`<dir>`)
    observe(
      `result`,
      r
        ? {
            code: r.code,
            stdout: r.stdout,
            stderr: here(String(r.stderr)),
            timedOut: r.timedOut,
          }
        : null,
    )
    if (hang && threw === undefined) observe(`stopped`, await stopped(pidsFile))
  } finally {
    // The child is ours: stop whatever the command recorded before its folder goes.
    try {
      const pids = JSON.parse(readFileSync(pidsFile, `utf8`)) as {
        self: number
        child: number
      }
      for (const pid of [pids.self, pids.child])
        if (alive(pid)) process.kill(pid, `SIGKILL`)
    } catch {
      // No pids were recorded.
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------- the check and the law ----------

const seen = (trace: ReadonlyArray<Observation>, c: string): unknown =>
  trace.find((o) => o.checkpoint === c)?.value

function check(c: Cmd, trace: ReadonlyArray<Observation>, o: Owed) {
  const threw = differs(`threw`, `command`, seen(trace, `threw`), undefined)
  if (threw) return threw
  const crashed = differs(`crashes`, `command`, seen(trace, `crashes`), [])
  if (crashed) return crashed
  const r = seen(trace, `result`) as {
    code: number
    stdout: string
    stderr: string
    timedOut: boolean
  } | null
  if (r === null)
    return differs(`result`, `command`, `none`, `a result`) ?? pass
  if (r.code !== o.code)
    return differs(`result`, `command`, r.code, o.code) ?? pass
  // A command stopped by its limit has printed all, or (stopped before it printed, under load) none, of its output.
  if (r.stdout !== o.stdout && !(o.stopped && r.stdout === ``))
    return differs(`result`, `command`, r.stdout, o.stdout) ?? pass
  if (c.kind === `missing`) {
    if (typeof r.stderr !== `string` || !r.stderr.includes(o.stderr))
      return (
        differs(`result`, `command`, r.stderr, `a stderr with ${o.stderr}`) ??
        pass
      )
  } else if (r.stderr !== o.stderr)
    return differs(`result`, `command`, r.stderr, o.stderr) ?? pass
  if (r.timedOut !== o.timedOut)
    return differs(`result`, `command`, r.timedOut, o.timedOut) ?? pass
  if (o.stopped) {
    const s = seen(trace, `stopped`)
    return (
      differs(`stopped`, `command`, s === `not started` ? true : s, true) ??
      pass
    )
  }
  return pass
}

const FIXED = [
  {
    // Output that starts with a byte order mark: the decoded text keeps it.
    name: `output that starts with a byte order mark`,
    history: {
      kind: `exit` as const,
      bytes: [0xef, 0xbb, 0xbf, 0x41],
      err: ``,
      code: 0 as const,
      input: `` as const,
      stdin: `pipe` as const,
    },
  },
  {
    name: `a command that hangs`,
    history: {
      kind: `hang` as const,
      bytes: [0x41],
      err: ``,
      code: 0 as const,
      input: `` as const,
      stdin: `pipe` as const,
    },
  },
]

oracleProperty({
  id: `bug-search.proc.capture`,
  law: {
    statement: `For every command, runCapture returns its exit code, stdout and stderr; it feeds the given stdin; a command that cannot start gives exit 127; at its time limit it kills the whole process group, reports T, and leaves no process behind.`,
    authority: `${DECIDED}: runCapture's contract, as stated in this law. The decoding of output is the text-mode decoding the proc.ts header documents (Python's subprocess.run with text=True and errors='replace').`,
    limits: `The env and cwd options are not judged here (cwd is judged through the repro invocation law). The exit hook that stops groups on the runner's own exit or interrupt is not in this law. A hang's group is judged when the command recorded its child inside the half-second time limit; one stopped before that (under load) has printed nothing, or all it printed, and has no child to stop.`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: {
    arbitrary: cmd,
    runs: 10,
    fixedSeeds: [20261124],
    states: Object.values(STATE),
    constructed: CONSTRUCTED,
    fixed: FIXED.map((f) => ({ name: f.name, history: f.history })),
    bases: 1,
  },
  model: owed,
  reached: entered,
  driver: drive,
  check,
  calibrations: [
    {
      name: `a time limit that reports no timeout`,
      law: `command`,
      history: { fixed: `a command that hangs` },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `result` && o.value !== null
            ? { ...o, value: { ...(o.value as object), timedOut: false } }
            : o,
        ),
    },
    {
      name: `output printed with its carriage return`,
      law: `command`,
      history: { constructed: STATE.crlf },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `result` && o.value !== null
            ? { ...o, value: { ...(o.value as object), stdout: `A\r\nB\n` } }
            : o,
        ),
    },
  ],
})

// ---------- signals: never after an end, and every group stopped at exit ----------

const DECIDED_SIGNALS = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
/** The command's time limit in the after-end check: it finishes well before it. */
const WINDOW_MS = 200

/** Polls a condition, bounded: true when it holds within `ms`, false when it does not. */
async function waitFor(cond: () => boolean, ms: number): Promise<boolean> {
  const end = AbortSignal.timeout(ms)
  while (!end.aborted) {
    if (cond()) return true
    await sleep(10)
  }
  return cond()
}

// (1) After a command ends, runCapture signals nothing for it.
async function driveAfterEnd(
  _s: string,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-after-end-`))
  const pidFile = join(dir, `pid`)
  const kills: Array<number> = []
  const realKill = process.kill
  process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
    kills.push(pid)
    return realKill.call(process, pid, signal)
  }) satisfies typeof process.kill
  try {
    let threw: string | undefined
    let code: number | undefined
    let timedOut: boolean | undefined
    let pid = 0
    try {
      const r = await bounded(
        // A shell that records its pid and ends: it starts in milliseconds, so it ends well inside the limit even
        // under load (a node process can take longer than the limit just to start).
        runCapture(`sh`, [`-c`, `echo $$ > '${pidFile}'`], {
          timeoutMs: WINDOW_MS,
        }),
        BOUND_MS,
      )
      code = r.code
      timedOut = r.timedOut
      // Two limits' worth of time passes: a signal the limit would send has been sent.
      await sleep(WINDOW_MS * 2)
      pid = Number(readFileSync(pidFile, `utf8`))
    } catch (e) {
      threw = String(e)
    }
    observe(`threw`, threw)
    observe(`result`, { code, timedOut })
    // A runner exit after the command ended must not signal it either.
    process.emit(`exit`, 0)
    observe(
      `signalled`,
      pid !== 0 && kills.some((k) => k === pid || k === -pid),
    )
  } finally {
    process.kill = realKill
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkAfterEnd(_s: string, trace: ReadonlyArray<Observation>) {
  const threw = differs(`threw`, `after end`, seen(trace, `threw`), undefined)
  if (threw) return threw
  const r = seen(trace, `result`) as { code: number; timedOut: boolean }
  if (r.code !== 0 || r.timedOut !== false)
    return (
      differs(`result`, `after end`, r, { code: 0, timedOut: false }) ?? pass
    )
  return (
    differs(`signalled`, `after end`, seen(trace, `signalled`), false) ?? pass
  )
}

oracleProperty({
  id: `bug-search.proc.after-end`,
  law: {
    statement: `For every command that ends before its time limit, runCapture never signals its process group afterwards.`,
    authority: `${DECIDED_SIGNALS}: runCapture never signals a process group it is no longer running. The driver records every process.kill call and restores it.`,
    limits: `One command that ends at once, with a time limit of 200 ms. The check waits two limits after the command ends, so a signal the limit would send has been sent by then.`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: { enumerated: [`a command that ends before its limit`] },
  label: (s) => s,
  timeout: 30_000,
  model: () => ({ signalled: false }),
  driver: driveAfterEnd,
  check: checkAfterEnd,
  calibrations: [
    {
      name: `a timer that signals a finished command`,
      law: `after end`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `signalled` ? { ...o, value: true } : o,
        ),
    },
  ],
})

// (2) When the runner itself exits or is interrupted, every group it still runs is stopped.
// The runner's exit is driven in-process: its signal and exit handlers run on this
// process, with process.exit recorded rather than taken, so the gap check sees the
// production module that the test loads.
const EXIT_CODE: Record<string, number | null> = {
  sigint: 130,
  sigterm: 143,
  exit: null,
}

async function driveExit(
  mode: string,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-exit-`))
  const pidFile = join(dir, `pid`)
  const exits: Array<number> = []
  const realExit = process.exit
  process.exit = (code?: number) => {
    exits.push(code ?? 0)
    return undefined as never
  }
  const started = runCapture(process.execPath, [
    `-e`,
    `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`,
  ])
  let pid = 0
  try {
    if (!(await waitFor(() => existsSync(pidFile), BOUND_MS)))
      throw new Error(`the command never started`)
    pid = Number(readFileSync(pidFile, `utf8`))
    if (mode === `sigint`) process.emit(`SIGINT`)
    else if (mode === `sigterm`) process.emit(`SIGTERM`)
    else process.emit(`exit`, 0)
    const gone = await waitFor(() => !alive(pid), BOUND_MS)
    observe(`threw`, undefined)
    // Every exit call the handlers made: one for an interrupt, none for an exit.
    observe(`exit`, { exits })
    observe(`gone`, gone)
  } catch (e) {
    observe(`threw`, String(e))
  } finally {
    process.exit = realExit
    if (pid !== 0 && alive(pid)) process.kill(pid, `SIGKILL`)
    await bounded(started, BOUND_MS).catch(() => undefined)
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkExit(
  _mode: string,
  trace: ReadonlyArray<Observation>,
  model: { exit: { exits: Array<number | undefined> }; gone: boolean },
) {
  return (
    differs(`threw`, `exit`, seen(trace, `threw`), undefined) ??
    differs(`exit`, `exit`, seen(trace, `exit`), model.exit) ??
    differs(`gone`, `exit`, seen(trace, `gone`), model.gone) ??
    pass
  )
}

oracleProperty({
  id: `bug-search.proc.exit`,
  law: {
    statement: `When the runner itself exits or is interrupted (SIGINT or SIGTERM), runCapture stops every process group it still runs.`,
    authority: `${DECIDED_SIGNALS}: when the runner itself exits or is interrupted (SIGINT or SIGTERM), it stops every group it still runs. An interrupted runner exits 130 on SIGINT and 143 on SIGTERM; a normal exit makes no exit call of its own.`,
    limits: `The runner's exit is simulated on the test process: its handlers run, and process.exit is recorded rather than taken. One command per history.`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: { enumerated: [`sigint`, `sigterm`, `exit`] },
  label: (s) => s,
  timeout: 30_000,
  model: (mode: string) => ({
    exit: { exits: EXIT_CODE[mode] === null ? [] : [EXIT_CODE[mode]] },
    gone: true,
  }),
  driver: driveExit,
  check: checkExit,
  calibrations: [
    {
      name: `an interrupted runner that makes no exit call`,
      law: `exit`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `exit` ? { ...o, value: { exits: [] } } : o,
        ),
    },
    {
      name: `handlers installed with every child`,
      law: `exit`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `exit` ? { ...o, value: { exits: [143, 143] } } : o,
        ),
    },
  ],
})
