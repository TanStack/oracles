// The CLI's background subcommands (index.mjs): `start` runs a gap check
// detached from the caller's shell with its output in a log of its own,
// `watch` blocks until that log holds a line to act on, and `stop` ends the
// run and every process it started. They are the one way to run the check
// from a script that works on every platform (maintainer decision,
// 2026-12-17): the launcher they replace was a POSIX shell script whose pid,
// under Windows Git Bash, named the MSYS2 shell and not the run, and whose
// signals never reached the run.
//
// `start` spawns the CLI's own entry (index.mjs) with the check's
// arguments, detached: on POSIX the child leads a process group of its own,
// which every process the check starts joins, so `stop` ends the whole group
// with one signal; on Windows, which has no groups, `stop` ends its tree
// with taskkill. The child's pid is the run's real pid on every platform,
// the one the caller passes back to `watch --pid` and `stop --pid`.
//
// `watch` never returns for the heartbeats a run writes while it works
// (`progress`, `busy`): it returns for the lines an author acts on — a
// failing oracle of the baseline (`baseline fail`), the baseline's decisive
// line, `blocked`, each `gap`, and `done` — or, when the run it watches has
// ended without writing `done`, it says so and exits 1. The cursor file
// beside the log keeps the line the next call starts from, so lines already
// returned are never returned again and lines written between calls are
// never skipped. A trailing line the run has not ended stays unread (issue
// #83): the cursor keeps its place until its newline arrives.
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
import { parseArgs, usage } from './args.mjs'
import { endRun, Refusal } from './ending.mjs'
import { alive, posix } from './paths.mjs'

// The lines an author acts on, and no heartbeat: a failing oracle's own
// baseline line or the baseline's decisive line, `blocked`, each `gap`, and
// `done`.
const actionable =
  /^oracle-gaps: (baseline (fail|\d+ of \d+ oracle files? failed)|blocked|gap |done)/

/**
 * The actionable lines of `log` at or after 1-based line `fromLine`: every
 * complete newline-terminated line that matches, with its line number,
 * whether a `done` line is among them, and the line the next call starts
 * from — one past the last complete line, and never past a trailing line
 * the run has not ended. A log that does not exist yet (the run has not
 * begun writing) holds nothing.
 */
export function scanLog(log, fromLine) {
  let text = ``
  try {
    text = readFileSync(log, `utf8`)
  } catch {
    // The run has not created the log yet.
  }
  // A line ends at its newline (issue #83): whatever follows the last
  // newline is a line the run may still be writing, so the next scan starts
  // on it, not past it. CRLF ends lines as LF does.
  const rows = text.split(/\r?\n/)
  const complete = rows.length - 1
  const lines = []
  let done = false
  for (let line = Math.max(1, fromLine); line <= complete; line += 1) {
    const row = rows[line - 1]
    if (actionable.test(row)) {
      lines.push({ line, text: row })
      done ||= row.startsWith(`oracle-gaps: done`)
    }
  }
  return { lines, done, nextLine: Math.max(fromLine, complete + 1) }
}

/**
 * What `watch` does next with one scan of the log: report the actionable
 * lines it found; wait for the log to change when the run it watches, if it
 * knows one, is still alive; or, when that run has ended and the last scan
 * found nothing, look once more before reporting that it ended without
 * `done` — a `done` written as the run died is not missed. A watch that
 * knows no pid (a log with no run to watch) waits for its lines and never
 * reports an exit.
 */
export function decideWatchStep({ found, alive: runAlive, watched }) {
  if (found.length > 0) return { step: `report`, found }
  if (watched === undefined || runAlive) return { step: `wait` }
  return { step: `exited` }
}

/** A positive whole number, as the value of an option that takes one. */
const positive = /^[1-9]\d*$/

/**
 * The options of `watch`: the log to read (`--log`, required, the path
 * `start` printed), the pid of the run to watch (`--pid`, optional, the one
 * `start` printed), and the 1-based line to start from (`--from-line`,
 * optional; without it, the log's cursor file). Any other option refuses,
 * so a misspelled one is not silently ignored.
 */
export function parseWatchArgs(argv, cwd = process.cwd()) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].replace(/^--/, ``).split(`=`)
    if (key !== `log` && key !== `pid` && key !== `from-line`)
      throw new Refusal(
        `watch ${argv[i]} is not an option of watch`,
        `Use only --log, --pid and --from-line, as \`oracle-gaps --help\` shows.`,
      )
    const value = inline ?? argv[++i]
    if (value === undefined)
      throw new Refusal(
        `watch --${key} has no value`,
        `Give watch --${key} a value, as \`oracle-gaps --help\` shows.`,
      )
    args[key] = value
  }
  if (args.log === undefined)
    throw new Refusal(
      `watch --log is required`,
      `Pass watch --log the path of the background run's log, the one oracle-gaps start printed.`,
    )
  for (const key of [`pid`, `from-line`])
    if (args[key] !== undefined && !positive.test(args[key]))
      throw new Refusal(
        `watch --${key} must be a positive whole number, not "${args[key]}"`,
        `Pass watch --${key} a whole number greater than 0, such as --${key} 1.`,
      )
  return {
    log: resolve(cwd, args.log),
    pid: args.pid === undefined ? undefined : Number(args.pid),
    fromLine:
      args[`from-line`] === undefined ? undefined : Number(args[`from-line`]),
  }
}

/**
 * The option of `stop`: the pid of the run to end, the one `start` printed.
 * Any other option refuses.
 */
export function parseStopArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 1) {
    const [key, inline] = argv[i].replace(/^--/, ``).split(`=`)
    if (key !== `pid`)
      throw new Refusal(
        `stop ${argv[i]} is not an option of stop`,
        `Use only --pid, as \`oracle-gaps --help\` shows.`,
      )
    const value = inline ?? argv[++i]
    if (value === undefined)
      throw new Refusal(
        `stop --pid has no value`,
        `Give stop --pid the process id oracle-gaps start printed, such as --pid 1234.`,
      )
    args[key] = value
  }
  if (args.pid === undefined)
    throw new Refusal(
      `stop --pid is required`,
      `Pass stop --pid the process id oracle-gaps start printed, such as --pid 1234.`,
    )
  if (!positive.test(args.pid))
    throw new Refusal(
      `stop --pid must be a positive whole number, not "${args.pid}"`,
      `Pass stop --pid a whole number greater than 0, such as --pid 1234.`,
    )
  return { pid: Number(args.pid) }
}

/**
 * The options of `start`: the check's own arguments (args.mjs), parsed once
 * in this process so a refusal names its cause before anything starts.
 * Help prints the usage text; `--stop-daemon` is another command's and
 * refuses. The working directory is `parseArgs`'s own (its default), not a
 * second one here: a caller that gives none means the process's directory
 * either way.
 */
export function parseStartArgs(argv) {
  const options = parseArgs(argv)
  if (options.stop)
    throw new Refusal(
      `start --stop-daemon begins a check, it does not end a daemon`,
      `Drop --stop-daemon: end a daemon with oracle-gaps --stop-daemon, a background check with oracle-gaps stop.`,
    )
  return options
}

/**
 * The line the next watch starts from: the `--from-line` it was given when
 * that is a positive whole number, else the line the cursor file names,
 * else 1 — a watch that has never reported starts at the log's first line,
 * and a damaged cursor falls back to it rather than skipping lines.
 */
export function resumeLine(fromLine, text) {
  if (Number.isSafeInteger(fromLine) && fromLine >= 1) return fromLine
  return typeof text === `string` && positive.test(text.trim())
    ? Number(text.trim())
    : 1
}

/**
 * Signals the process tree of `pid`: its process group on POSIX, where the
 * run's workers are members. win32 has no groups and no signal a process can
 * be sent to end its tree, so there taskkill ends it, and signal 0 asks
 * whether the process runs. False when no process is left.
 */
export function signalTree(pid, signal) {
  if (process.platform !== `win32`) {
    try {
      process.kill(-pid, signal)
      return true
    } catch {
      return false
    }
  }
  if (signal === 0) return alive(pid)
  return (
    spawnSync(`taskkill`, [`/T`, `/F`, `/PID`, String(pid)], {
      stdio: `ignore`,
    }).status === 0
  )
}

/**
 * Starts a gap check detached, with its stdout and stderr in a log of its
 * own, and prints its pid and the log's path: the caller hands both back to
 * `watch` and `stop`. The child runs the CLI's own entry with the arguments
 * the caller gave, so it parses and runs exactly as a foreground check
 * does, and its own refusal and error endings land in the log. On POSIX
 * `detached` puts it at the head of a process group of its own, which every
 * process the check starts joins and which `stop` signals as a whole; on
 * Windows, `stop` ends its tree with taskkill.
 */
async function startCommand(argv) {
  const options = parseStartArgs(argv)
  if (options.help) {
    console.log(usage)
    return 0
  }
  // A directory of its own under the OS temp directory, so two runs never
  // share a log (the same rule as a run's output, 2026-11-10) and nothing is
  // left in the repository.
  const log = join(mkdtempSync(join(tmpdir(), `oracle-gaps-`)), `log`)
  const fd = openSync(log, `a`)
  let child
  try {
    child = spawn(
      process.execPath,
      [fileURLToPath(new URL(`./index.mjs`, import.meta.url)), ...argv],
      { detached: true, stdio: [`ignore`, fd, fd] },
    )
  } finally {
    closeSync(fd)
  }
  child.unref()
  // A spawn that cannot start its child reports it as the CLI's own
  // internal error does, never with a bare stack trace (ending.mjs).
  child.on(`error`, (error) => {
    const ending = endRun(error)
    process.stderr.write(ending.stderr)
    process.stdout.write(`${ending.done}\n`)
    process.exitCode = ending.exitCode
  })
  console.log(`oracle-gaps: started pid=${child.pid} log=${posix(log)}`)
  return 0
}

/**
 * What ends one wait for the log to change: a change of the log (fs.watch,
 * when the platform gives it for that path), or a tick every 500 ms — the
 * backstop for a log that does not exist yet, for a platform that reports
 * no event, and for the pid, which the step after the wait reads again. The
 * tick is one blocked process reading a file, not an agent woken on a
 * timer: the caller waits on this process, and its own next turn begins
 * when the process ends.
 */
function nextChange(log) {
  return new Promise((finish) => {
    let ended = false
    const end = () => {
      if (ended) return
      ended = true
      clearInterval(tick)
      try {
        watcher?.close()
      } catch {
        // The watcher is already gone.
      }
      finish()
    }
    let watcher
    try {
      watcher = watch(log, end)
    } catch {
      // No log yet (or a platform that will not watch it): the tick takes
      // the wait around again, and the next attempt re-arms the watcher.
    }
    const tick = setInterval(end, 500)
  })
}

/**
 * Prints the actionable lines the scan found, each with its line number, and
 * keeps the line after them in the log's cursor file: the next call, with
 * no `--from-line`, starts there.
 */
function returnLines(scan, cursorFile) {
  for (const { line, text } of scan.lines) console.log(`${line}: ${text}`)
  writeFileSync(cursorFile, `${scan.nextLine}\n`)
  return 0
}

/**
 * Blocks until the log holds an actionable line at or after the line the
 * cursor file names (or `--from-line`), or the run (`--pid`) ends, and
 * prints each line it found with its number. Never returns for `progress`
 * or `busy`: those are heartbeats, not results.
 */
async function watchCommand(argv) {
  const { log, pid, fromLine } = parseWatchArgs(argv)
  const cursorFile = `${log}.cursor`
  let line = resumeLine(fromLine, readCursor(cursorFile))
  let scan = scanLog(log, line)
  for (;;) {
    const step = decideWatchStep({
      found: scan.lines,
      alive: pid === undefined || alive(pid),
      watched: pid,
    })
    if (step.step === `report`) return returnLines(scan, cursorFile)
    if (step.step === `wait`) {
      await nextChange(log)
      scan = scanLog(log, line)
      continue
    }
    // The run ended after a scan that saw nothing: one last look before the
    // exit stands, so a `done` written as the run died is not missed.
    const last = scanLog(log, line)
    if (last.lines.length > 0) return returnLines(last, cursorFile)
    writeFileSync(cursorFile, `${last.nextLine}\n`)
    process.stderr.write(`oracle-gaps: watch exited without done\n`)
    return 1
  }
}

/** The text of a cursor file, or nothing when there is none. */
function readCursor(cursorFile) {
  try {
    return readFileSync(cursorFile, `utf8`)
  } catch {
    return undefined
  }
}

/**
 * Ends the background run `pid` started, with its whole tree. A run that
 * already ended is a success: `stop` is the caller's way to give up on a
 * run, and a run that is gone needs no giving up on.
 */
function stopCommand(argv) {
  const { pid } = parseStopArgs(argv)
  signalTree(pid, `SIGTERM`)
  console.log(`oracle-gaps: stopped pid=${pid}`)
  return 0
}

/**
 * Runs one background subcommand of the CLI (index.mjs dispatches here
 * before a check's own path) and exits with its code: 0 for a report, 1 when
 * a watched run ended without `done`, 2 for a refusal (the same
 * `refused:`/`fix:` block a check's arguments print), 3 for a bug in this
 * code — never a bare stack trace (ending.mjs).
 */
export async function runSubcommand(name, argv) {
  try {
    const code =
      name === `start`
        ? await startCommand(argv)
        : name === `watch`
          ? await watchCommand(argv)
          : stopCommand(argv)
    process.exitCode = code
  } catch (error) {
    // The same ending a check's own arguments print (ending.mjs): the block
    // on stderr, the done line last on both streams.
    const ending = endRun(error)
    process.stderr.write(ending.stderr)
    process.stdout.write(`${ending.done}\n`)
    process.exitCode = ending.exitCode
  }
}
