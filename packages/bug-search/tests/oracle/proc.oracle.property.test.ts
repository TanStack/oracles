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
 * runCapture('sh', ['-c', 'echo A; sleep 30'], { idleMs: 1000 }) // → timed out once silent for 1 s
 * runCapture('sleep', ['30'], { timeoutMs: 2 ** 31 + 1000 }) // → stopped at that limit, not before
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
 * time limit, and not before, whatever the limit's size, it kills the whole
 * process group, reports T, and leaves no process behind (command). With an
 * idle limit, it does the same once the command has written nothing for that
 * long, and never while the command keeps writing (idle). A limit longer than
 * one timer holds stops the command at that limit, not before (long limit).
 * Those two run on a controlled clock: the commands are real, production's
 * timers virtual, and the driver moves the clock only at file handshakes with
 * the command.
 *
 * Limits: the environment and the working folder options are the callers' (the
 * working folder is observed through the repro invocation law); the exit hook
 * that stops groups when the runner itself exits or is interrupted is not in
 * this law, so it is not judged here. A hang runs on a controlled clock: its
 * limit fires once the command has recorded its child, so the group it must
 * stop is always there to judge.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { vi } from 'vitest'
import {
  differs,
  oracleProperty,
  pass,
  useOracleClock,
} from '@tanstack/oracles'
import { runCapture } from '../../src/proc.ts'
import type { ConstructedHistory, Observation } from '@tanstack/oracles'
import type { RunResult } from '../../src/proc.ts'

const DECIDED = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24`
const HANG_MS = 500
/** The driver's own bound: far above a normal command, far below a stuck run. */
const BOUND_MS = 4000
/** A time limit past the largest delay one timer holds (2^31 - 1 ms): Node would fire such a timer at once. */
const HUGE_MS = 2 ** 31 + 1000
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
  /** A command that does not hang runs with no time limit or one past 2^31 ms; a hang has its half-second one. */
  limit: `none` | `huge`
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
  limit: fc.constantFrom<`none` | `huge`>(`none`, `none`, `huge`),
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
  huge: `a command under a limit past 2^31 ms`,
} as const

function entered(c: Cmd): Array<string> {
  const out: Array<string> = []
  if (c.bytes.includes(0x0d) && c.kind === `exit`) out.push(STATE.crlf)
  if (c.kind === `ignore` && c.input === `big`) out.push(STATE.unread)
  if (c.kind === `missing`) out.push(STATE.missing)
  if (c.kind === `echo` && c.stdin === `pipe`) out.push(STATE.echo)
  if (c.kind === `echo` && c.stdin === `null`) out.push(STATE.nullin)
  if (c.kind === `exit` && c.limit === `huge`) out.push(STATE.huge)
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
      limit: `none`,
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
      limit: `none`,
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
      limit: `none`,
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
      limit: `none`,
    }),
  },
  {
    name: STATE.huge,
    enters: [STATE.huge],
    build: () => ({
      kind: `exit`,
      bytes: [0x41],
      err: ``,
      code: 2,
      input: ``,
      stdin: `pipe`,
      limit: `huge`,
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
      limit: `none`,
    }),
  },
]

// ---------- the driver ----------

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Whether a process exists and is not a zombie. `ps` exits 1 for no such process; any other failure is no answer. */
function alive(pid: number): boolean {
  try {
    const stat = execFileSync(`ps`, [`-o`, `stat=`, `-p`, String(pid)], {
      encoding: `utf8`,
    }).trim()
    return stat !== `` && !stat.startsWith(`Z`)
  } catch (e) {
    if ((e as { status?: unknown }).status === 1) return false
    throw new Error(`ps could not tell whether ${pid} runs: ${String(e)}`)
  }
}

/** Whether the command's child is stopped within a bounded poll, by the pids it recorded. */
async function stopped(pidsFile: string): Promise<true | string> {
  let pids: { self: number; child: number }
  try {
    pids = JSON.parse(readFileSync(pidsFile, `utf8`))
  } catch {
    // The driver moves the limit only once the command recorded its pids, so a missing record is a failure.
    return `no pids recorded`
  }
  // A killed process can take a while to be reaped on a loaded machine: the poll waits up to the driver's bound.
  if (await waitFor(() => !alive(pids.self) && !alive(pids.child), BOUND_MS))
    return true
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
      `import { renameSync, writeFileSync, writeSync } from 'node:fs'`,
      `writeSync(1, Buffer.from(${JSON.stringify(c.bytes)}))`,
      `const child = spawn('sleep', ['30'], { stdio: 'ignore' })`,
      // Written whole, then renamed into place: the driver, which waits for the file, never reads it half written.
      `writeFileSync(${JSON.stringify(`${pidsFile}.tmp`)}, JSON.stringify({ self: process.pid, child: child.pid }))`,
      `renameSync(${JSON.stringify(`${pidsFile}.tmp`)}, ${JSON.stringify(pidsFile)})`,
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
      timeoutMs: hang ? HANG_MS : c.limit === `huge` ? HUGE_MS : undefined,
    }
    let r: RunResult | undefined
    let threw: string | undefined
    // Uncaught errors during the run are observations, not setup errors.
    const crashes: Array<string> = []
    const onCrash = (e: Error) => crashes.push(String(e))
    process.on(`uncaughtException`, onCrash)
    // A warning production makes (Node's TimeoutOverflowWarning, say) is an observation too.
    const warnings: Array<string> = []
    const onWarning = (w: Error) => warnings.push(`${w.name}: ${w.message}`)
    process.on(`warning`, onWarning)
    // A hang runs on a controlled clock: its limit fires only once it has recorded its pids (and so started its
    // child), so the group it must stop is always there to check.
    const clock = hang ? useOracleClock() : undefined
    try {
      const run =
        c.kind === `missing`
          ? runCapture(missing, [], options)
          : runCapture(process.execPath, [script], options)
      if (hang) {
        await untilFile(pidsFile, BOUND_MS)
        await settle()
        await vi.advanceTimersByTimeAsync(HANG_MS)
      }
      r = await bounded(run, BOUND_MS)
    } catch (e) {
      threw = String(e)
    } finally {
      clock?.release()
    }
    process.off(`uncaughtException`, onCrash)
    process.off(`warning`, onWarning)
    observe(`threw`, threw)
    observe(`warnings`, warnings)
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
  const crashed =
    differs(`crashes`, `command`, seen(trace, `crashes`), []) ??
    differs(`warnings`, `command`, seen(trace, `warnings`), [])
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
    return differs(`stopped`, `command`, s, true) ?? pass
  }
  return pass
}

const FIXED = [
  {
    // The review's case: a limit past 2^31 ms fired at once and stopped a command that had not ended.
    name: `a limit past 2^31 ms`,
    history: {
      kind: `exit` as const,
      bytes: [0x41],
      err: ``,
      code: 0 as const,
      input: `` as const,
      stdin: `pipe` as const,
      limit: `huge` as const,
    },
  },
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
      limit: `none` as const,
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
      limit: `none` as const,
    },
  },
]

oracleProperty({
  id: `bug-search.proc.capture`,
  law: {
    statement: `For every command, runCapture returns its exit code, stdout and stderr; it feeds the given stdin; a command that cannot start gives exit 127; at its time limit, and not before, it kills the whole process group, reports T, and leaves no process behind, whatever the limit's size.`,
    authority: `${DECIDED}: runCapture's contract, as stated in this law. The decoding of output is the text-mode decoding the proc.ts header documents (Python's subprocess.run with text=True and errors='replace').`,
    limits: `A limit past 2^31 ms is judged as not firing before the command ends; its firing at the limit is judged only for the half-second one. The env and cwd options are not judged here (cwd is judged through the repro invocation law). The exit hook that stops groups on the runner's own exit or interrupt is not in this law. A hang runs on a controlled clock, and its half-second limit fires only after it recorded its child, so its group is always judged.`,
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

// ---------- limits on a controlled clock: a limit past one timer, and the idle limit ----------

const DECIDED_IDLE = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30`
/** The longest delay one Node timer holds. */
const MAX_DELAY = 2 ** 31 - 1
const IDLE_MS = 1000
/** A step of the controlled clock between two lines: under half the idle limit, so a line that lands a step late still resets it in time, and three steps pass it. */
const STEP_MS = 400

/** A macrotask turn: pending I/O callbacks (a pipe's data, a close) run before the clock moves. */
const turn = () => new Promise<void>((done) => setImmediate(done))
async function settle() {
  for (let i = 0; i < 5; i++) await turn()
}

/** Waits, on file events, until `path` exists; false when it does not within `ms` of real time. */
function untilFile(path: string, ms: number): Promise<boolean> {
  return new Promise((done) => {
    const limit = AbortSignal.timeout(ms)
    const watcher = watch(dirname(path), () => {
      if (existsSync(path)) finish(true)
    })
    const finish = (ok: boolean) => {
      watcher.close()
      done(ok)
    }
    limit.addEventListener(`abort`, () => finish(existsSync(path)))
    if (existsSync(path)) finish(true)
  })
}

function killRecorded(pidsFile: string) {
  try {
    for (const pid of readFileSync(pidsFile, `utf8`).trim().split(` `))
      if (alive(Number(pid))) process.kill(Number(pid), `SIGKILL`)
  } catch {
    // No pids were recorded.
  }
}

const LIMIT = {
  long: `a command that hangs under a limit past 2^31 ms`,
  frac: `a command that hangs under a limit of 2.5 ms`,
  writing: `a command that keeps writing past its idle limit`,
  stderr: `a command that keeps writing on stderr past its idle limit`,
  silent: `a command that falls silent`,
  noisy: `a command that writes output but no progress`,
  progress: `a command that keeps writing progress past its idle limit`,
} as const
/** The histories whose command hangs until a limit stops it. */
const hangs = (s: string) =>
  s === LIMIT.long || s === LIMIT.frac || s === LIMIT.silent
/** The histories whose command writes five lines a step apart, each after the driver's ack: where, and with a progress channel or not. */
const WRITERS: Record<string, { to: string; progress: boolean }> = {
  [LIMIT.writing]: { to: ``, progress: false },
  [LIMIT.stderr]: { to: ` >&2`, progress: false },
  [LIMIT.noisy]: { to: ``, progress: true },
  [LIMIT.progress]: { to: ` >&3`, progress: true },
}

/**
 * Each history runs on a controlled clock: the command is real, production's timers are virtual, and the driver moves
 * the clock only at file handshakes with the command, so no result follows the machine's load.
 */
async function driveLimit(
  s: string,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-limit-`))
  const at = (name: string) => join(dir, name)
  const clock = useOracleClock()
  let released = false
  const release = () => {
    if (!released) clock.release()
    released = true
  }
  try {
    // A hang records its pids; the writer prints a line, marks it, and waits for the driver's ack before the next.
    const writer = WRITERS[s]
    const script = writer
      ? `i=0; while [ $i -lt 5 ]; do echo $i${writer.to}; : > '${at(`out`)}'$i; while [ ! -e '${at(`ack`)}'$i ]; do sleep 0.01; done; i=$((i+1)); done`
      : `echo A; sleep 30 & echo "$$ $!" > '${at(`pids`)}'; : > '${at(`out`)}'0; wait`
    const run = runCapture(
      `sh`,
      [`-c`, script],
      s === LIMIT.long
        ? { timeoutMs: MAX_DELAY + 1000 }
        : s === LIMIT.frac
          ? { timeoutMs: 2.5 }
          : {
              idleMs: IDLE_MS,
              ...(writer?.progress ? { progress: true } : {}),
            },
    )
    // Set by the run's own settling, which the type checker cannot see.
    const state = { settled: false }
    void run.then(() => (state.settled = true))
    const started = await untilFile(at(`out0`), BOUND_MS)
    await settle()
    if (s === LIMIT.long) {
      // One timer's longest delay passes, then all but the last millisecond of the second after it.
      await vi.advanceTimersByTimeAsync(MAX_DELAY)
      await settle()
      const atOneTimer = state.settled
      await vi.advanceTimersByTimeAsync(999)
      await settle()
      observe(`before the limit`, {
        started,
        settled: atOneTimer || state.settled,
      })
      await vi.advanceTimersByTimeAsync(1)
    } else if (s === LIMIT.frac) {
      // 2 ms pass of a 2.5 ms limit: a timer that drops the fraction has fired.
      await vi.advanceTimersByTimeAsync(2)
      await settle()
      observe(`before the limit`, { started, settled: state.settled })
      await vi.advanceTimersByTimeAsync(1)
    } else if (s === LIMIT.silent) {
      await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
      await settle()
      observe(`before the limit`, { started, settled: state.settled })
      await vi.advanceTimersByTimeAsync(1)
    } else {
      // Five lines, a step apart (on stdout, on stderr, or on the progress channel): two idle limits pass in all,
      // never one without a line. A command stopped on the way (no progress) gets no more acks.
      let acked = started
      for (let i = 0; i < 5 && acked; i++) {
        await vi.advanceTimersByTimeAsync(STEP_MS)
        await settle()
        if (state.settled) break
        writeFileSync(at(`ack${i}`), ``)
        acked = i === 4 || (await untilFile(at(`out${i + 1}`), BOUND_MS))
        await settle()
      }
      observe(`before the limit`, { started: acked, settled: state.settled })
    }
    const r = await bounded(run, BOUND_MS)
    release()
    observe(`result`, {
      code: r.code,
      stdout: r.stdout,
      stderr: r.stderr,
      timedOut: r.timedOut,
    })
    if (hangs(s)) {
      const pids = existsSync(at(`pids`))
        ? readFileSync(at(`pids`), `utf8`).trim().split(` `).map(Number)
        : []
      observe(`stopped`, await waitFor(() => !pids.some(alive), BOUND_MS))
    }
  } catch (e) {
    observe(`threw`, String(e))
  } finally {
    release()
    killRecorded(at(`pids`))
    rmSync(dir, { recursive: true, force: true })
  }
}

const LINES = `0\n1\n2\n3\n4\n`
const limitOwed = (s: string) =>
  s === LIMIT.writing
    ? { code: 0, stdout: LINES, stderr: ``, timedOut: false }
    : s === LIMIT.stderr
      ? { code: 0, stdout: ``, stderr: LINES, timedOut: false }
      : s === LIMIT.progress
        ? // Its writes go to the progress channel: nothing on stdout or stderr.
          { code: 0, stdout: ``, stderr: ``, timedOut: false }
        : s === LIMIT.noisy
          ? // Output is no progress: stopped once the idle limit passed (after its third line, at 1 s of the 1.2 s).
            { code: -9, stdout: `0\n1\n2\n`, stderr: ``, timedOut: true }
          : { code: -9, stdout: `A\n`, stderr: ``, timedOut: true }

function checkLimit(
  s: string,
  trace: ReadonlyArray<Observation>,
  o: ReturnType<typeof limitOwed>,
) {
  const law = s === LIMIT.long || s === LIMIT.frac ? `long limit` : `idle`
  return (
    differs(`threw`, law, seen(trace, `threw`), undefined) ??
    // A writer with no progress is stopped on the way; every other command is still running before its limit.
    differs(`before the limit`, law, seen(trace, `before the limit`), {
      started: true,
      settled: s === LIMIT.noisy,
    }) ??
    differs(`result`, law, seen(trace, `result`), o) ??
    (hangs(s)
      ? differs(`stopped`, law, seen(trace, `stopped`), true)
      : undefined) ??
    pass
  )
}

oracleProperty({
  id: `bug-search.proc.long-limit`,
  law: {
    statement: `For every time limit, however long, runCapture stops the command at that limit and not before.`,
    authority: `bug-search.proc.capture: at its time limit, and not before, whatever the limit's size, it kills the whole process group and reports T.`,
    limits: `Two hangs on a controlled clock: one under a limit 1 s past the longest delay one timer holds (checked 1 ms before it), one under a limit of 2.5 ms (checked at 2 ms, where a delay whose fraction is dropped has fired).`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: { enumerated: [LIMIT.long, LIMIT.frac] },
  label: (s) => s,
  timeout: 30_000,
  model: limitOwed,
  driver: driveLimit,
  check: checkLimit,
  calibrations: [
    {
      name: `a long limit that fires at one timer's longest delay`,
      law: `long limit`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `before the limit`
            ? { ...o, value: { started: true, settled: true } }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.proc.idle`,
  law: {
    statement: `For every command run with an idle limit, runCapture kills its whole process group and reports T once the command has written nothing for that long, and never while it keeps writing, however long it runs: on stdout or stderr, or, for a command given a progress channel, on that channel only, so output alone does not keep it alive.`,
    authority: `${DECIDED_IDLE}: a prefix batch stops only when no test has ended for --timeout-s plus a margin (a stall limit), not at a total limit; the batch's reporter writes to its progress channel for each test that ends, and runCapture's idle limit on that channel is that stall limit.`,
    limits: `Five commands on a controlled clock under a 1 s idle limit: four that write five lines 0.4 s apart (2 s in all), on stdout, on stderr, on the progress channel, and on stdout with a progress channel it never writes to; and one that writes once and falls silent.`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: {
    enumerated: [
      LIMIT.writing,
      LIMIT.silent,
      LIMIT.stderr,
      LIMIT.noisy,
      LIMIT.progress,
    ],
  },
  label: (s) => s,
  timeout: 30_000,
  model: limitOwed,
  driver: driveLimit,
  check: checkLimit,
  calibrations: [
    {
      name: `an idle limit that acts as a total limit`,
      law: `idle`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `result`
            ? { ...o, value: { code: -9, stdout: `0\n1\n`, timedOut: true } }
            : o,
        ),
    },
    {
      name: `a silent command left running`,
      law: `idle`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `stopped` ? { ...o, value: false } : o,
        ),
    },
  ],
})

// ---------- a limit that is not a length of time ----------

const BAD = [
  { option: `timeoutMs`, value: Number.NaN },
  { option: `idleMs`, value: Number.NaN },
  { option: `timeoutMs`, value: -1 },
  { option: `idleMs`, value: -0.5 },
  // The boundary: 0 is a length of time, and is taken.
  { option: `timeoutMs`, value: 0 },
  { option: `idleMs`, value: 0 },
] as const
type Bad = (typeof BAD)[number]
const refusedOwed = (b: Bad) => !(b.value >= 0)

async function driveBad(
  b: Bad,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-bad-`))
  const ran = join(dir, `ran`)
  try {
    let error: unknown
    try {
      await bounded(
        runCapture(`sh`, [`-c`, `: > '${ran}'`], { [b.option]: b.value }),
        BOUND_MS,
      )
    } catch (e) {
      error = e
    }
    observe(
      `refused`,
      error instanceof Error
        ? { name: error.name, message: error.message }
        : null,
    )
    // A command that started writes its file at once: the driver waits for it on file events, up to half a second. A
    // taken limit of 0 stops the command at once, so whether it wrote is a race: only a refused limit's start is seen.
    if (refusedOwed(b)) observe(`started`, await untilFile(ran, 500))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

oracleProperty({
  id: `bug-search.proc.bad-limit`,
  law: {
    statement: `For every time limit or idle limit that is not a number of at least 0 (NaN, or below 0), runCapture refuses it with a RangeError that names the option and the value, and starts nothing.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-30: a limit that is not a number of at least 0 is refused before anything starts, so a caller that loses its limit fails at once.`,
    limits: `NaN and a negative value for each option, and 0 for each (taken). Infinity is a limit (none is reached).`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: { enumerated: [...BAD] },
  label: (b) => `${b.option} ${String(b.value)}`,
  timeout: 30_000,
  model: (b: Bad) => b,
  driver: driveBad,
  check: (b, trace) => {
    const r = seen(trace, `refused`) as { name: string; message: string } | null
    if (!refusedOwed(b)) return differs(`refused`, `bad limit`, r, null) ?? pass
    return (
      differs(`refused`, `bad limit`, r?.name, `RangeError`) ??
      differs(
        `refused`,
        `bad limit`,
        r !== null &&
          r.message.includes(b.option) &&
          r.message.includes(String(b.value)),
        true,
      ) ??
      differs(`started`, `bad limit`, seen(trace, `started`), false) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a NaN limit that starts the command`,
      law: `bad limit`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `started` ? { ...o, value: true } : o,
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

const LATE = `a command stopped at its limit with output still in its pipe`

// (1b) A command stopped at its time limit, its last output still unread: that output lands after the result, and an
// idle limit must not wake for it. On a controlled clock, the driver holds the event loop until the command has
// written, fires the time limit in the same turn (so node has read nothing), then passes the idle limit.
async function driveLate(
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), `proc-late-`))
  const wrote = join(dir, `wrote`)
  const holder = join(dir, `holder`)
  const kills: Array<number> = []
  const realKill = process.kill
  process.kill = ((pid: number, signal?: NodeJS.Signals | number) => {
    kills.push(pid)
    return realKill.call(process, pid, signal)
  }) satisfies typeof process.kill
  const clock = useOracleClock()
  try {
    // A holder in a process group of its own keeps the output pipe open past the group's kill, so the run's close
    // cannot come while the driver passes the idle limit: whatever late output armed is sure to be seen.
    const run = runCapture(
      `sh`,
      [
        `-c`,
        `head -c 1000 /dev/zero; perl -e 'setpgrp(0, 0); open(my $f, ">", $ARGV[0]); print $f $$; close $f; sleep 10' '${holder}' & while [ ! -s '${holder}' ]; do :; done; : > '${wrote}'; sleep 30`,
      ],
      { timeoutMs: 500, idleMs: 1000 },
    )
    const until = performance.now() + BOUND_MS
    while (!existsSync(wrote) && performance.now() < until) {
      // Held on purpose: node reads nothing from the pipe until the limit has fired.
    }
    const written = existsSync(wrote)
    vi.advanceTimersByTime(500)
    const r = await run
    const atEnd = kills.length
    await settle()
    // The unread output has landed; an idle limit armed by it would fire within this second.
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    observe(`threw`, undefined)
    observe(`result`, { written, timedOut: r.timedOut })
    observe(`signalled`, kills.length > atEnd)
  } catch (e) {
    observe(`threw`, String(e))
  } finally {
    clock.release()
    process.kill = realKill
    if (existsSync(holder)) {
      const pid = Number(readFileSync(holder, `utf8`))
      if (alive(pid)) process.kill(pid, `SIGKILL`)
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

function checkAfterEnd(s: string, trace: ReadonlyArray<Observation>) {
  if (s === LATE)
    return (
      differs(`threw`, `after end`, seen(trace, `threw`), undefined) ??
      differs(`result`, `after end`, seen(trace, `result`), {
        written: true,
        timedOut: true,
      }) ??
      differs(`signalled`, `after end`, seen(trace, `signalled`), false) ??
      pass
    )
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
    statement: `For every command, once runCapture has its result (the command ended, or a limit stopped it), it never signals the command's process group again.`,
    authority: `${DECIDED_SIGNALS}: runCapture never signals a process group it is no longer running. The driver records every process.kill call and restores it.`,
    limits: `Two commands: one that ends at once, with a time limit of 200 ms (the check waits two limits after it ends, so a signal the limit would send has been sent by then), and one stopped at its time limit with output still unread, under an idle limit, on a controlled clock.`,
  },
  owns: [`src/proc.ts#runCapture`],
  histories: { enumerated: [`a command that ends before its limit`, LATE] },
  label: (s) => s,
  timeout: 30_000,
  model: () => ({ signalled: false }),
  driver: (s, observe) =>
    s === LATE ? driveLate(observe) : driveAfterEnd(s, observe),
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
