// The gap report's daemon: one process per package that keeps a check
// session warm (check.mjs) and its evidence store on disk (evidence.mjs), so
// an author who checks hundreds of times pays Vitest's startup once and reruns
// only the units whose inputs changed. A check through the daemon reports
// what a cold run reports (the CLI oracle's law 9).
//
// One daemon serves a package, across crashes, reboots, and concurrent
// starts. A daemon creates the package's lock file exclusively, with a token
// no other process can have, and listens on the socket at once: listening
// is how a holder proves it lives, so a reused process id proves nothing. A
// daemon that finds the lock waits for a listener; a lock that no daemon
// listens for within the grace period was left by one that died, and the
// first daemon to rename it away claims it. A daemon whose lock another has
// since taken stops serving. A stopping daemon answers `closing` while it
// closes its contexts and flushes its evidence, and releases the socket and
// the lock only after that, so the next daemon reads what it wrote.
//
// The CLI talks to it over a Unix socket named by the package's path. Each
// request is one line of JSON, the CLI's arguments and the identity of its
// code (codeIdentity), which must be the daemon's; the reply is one line of
// JSON with the summary a cold run would have printed and its log, or the
// error that ended the check, which the CLI ends the run with as a cold run
// does (ending.mjs). Successful replies also carry the collected report
// files; the CLI holding the output claim publishes them. Until then, the
// daemon sends the CLI a beat (an empty
// line) each time it polls a running copy and each time the check's static
// analysis, on its own thread, moves on (at most every 200 ms); a CLI that
// hears nothing for 60 s
// runs its check cold (R39), and the daemon drops that check once it sees
// the CLI gone. One check runs at a time. The daemon
// exits when asked, or after 30 idle minutes.
//
// The CLI starts it: node daemon.mjs --package <dir>. Each check's evidence is
// flushed to disk before the reply, so a daemon that is killed keeps what it
// ran.
import { spawn } from 'node:child_process'
import { reportArtifacts } from './report-artifacts.mjs'
import { randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { connect, createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Refusal } from './ending.mjs'
import { removeSocket, socketOf, stateDirOf } from './evidence.mjs'
import { alive, realPathOf } from './paths.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const idleMs = 30 * 60_000

// The package's socket and state directory (evidence.mjs). They live there,
// not here: args.mjs and check.mjs need them, and this module, run as the
// daemon, awaits its serving at its top level, so a module it imports must
// not import it back.
export { socketOf, stateDirOf } from './evidence.mjs'

// An error that ended a check, as the daemon sends it, and as the CLI
// receives it: a refusal stays a refusal.
// The `out` a refusal names (args.mjs) travels with it, so the client writes the
// refusal's report to the same directory the daemon's run would have.
const sent = (error) => ({
  message: String(error?.message ?? error),
  fix: error?.fix,
  stack: error?.stack,
  out: error?.out,
})
/** The error that ended a check in the daemon, to end the CLI's run with. */
export const received = ({ message, fix, stack, out }) =>
  Object.assign(
    fix === undefined ? new Error(message) : new Refusal(message, fix),
    { stack, out },
  )

// A test mark is written whole or not at all: its file exists only once it
// holds its full text (written to a temp file, then renamed).
const writeMark = (path, text) => {
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, text)
  renameSync(temp, path)
}

/**
 * A daemon's test-only hold (ORACLE_GAPS_TEST_PAUSE_AT=<point>): a check
 * waits at the named point until the file ORACLE_GAPS_TEST_PAUSE_RELEASE
 * names exists, so its CLI hears nothing until the test releases it, never
 * the clock; with no release named, until the test ends the daemon. It writes
 * this daemon's pid to ORACLE_GAPS_TEST_PAUSE_MARK first, for the test to end
 * it by (no signal pauses a process on win32), and holds once: the mark keeps
 * it from holding again, so a daemon the CLI starts in place of an ended one,
 * which inherits the variables, answers. With ORACLE_GAPS_TEST_PAUSE_ARM set,
 * it holds only once that file exists, so a test can warm the daemon first.
 * The points are `daemon-check`, before a check runs, and `daemon-reply`,
 * once a check is done and before its reply, so the CLI waits as it would for
 * a daemon that is slow and dies; and, in the session (check.mjs),
 * `daemon-publish`, before final store flush and report handoff;
 * `daemon-warm`, before a check warms its contexts, and `daemon-replace`,
 * before a context warms in place of one a cut stopped. Only the daemon gives
 * it to its session, so a CLI's own cold check never holds, whatever its
 * environment (v21.2 G43).
 */
async function pauseAt(point) {
  const {
    ORACLE_GAPS_TEST_PAUSE_AT: at,
    ORACLE_GAPS_TEST_PAUSE_MARK: mark,
    ORACLE_GAPS_TEST_PAUSE_RELEASE: release,
    ORACLE_GAPS_TEST_PAUSE_ARM: arm,
  } = process.env
  if (
    at !== point ||
    mark === undefined ||
    (arm !== undefined && !existsSync(arm)) ||
    existsSync(mark)
  )
    return
  writeMark(mark, `${process.pid}`)
  while (release === undefined || !existsSync(release)) await sleep(50)
}

/**
 * Sends one request and settles with the daemon's reply. A check's request
 * (`bounded`) settles as `{ silent: true }` once its daemon has sent nothing
 * for WAIT_MS of wall-clock time (the socket's own idle timeout). A daemon
 * sends a beat (a newline) each time it polls a running copy and each time
 * the static analysis moves on (at most every 200 ms, analysis-thread.mjs),
 * so only a daemon that
 * has stopped answering, an analysis stuck in one step, or a phase with no
 * running copy (a session's start, a warm-up) that runs longer than the
 * bound, reaches it. The bound changes the run's path, never its outcome: the CLI
 * then checks cold (v21.2 R39, I15).
 */
/**
 * Whether a daemon's endpoint is one this user may send to: a Unix socket
 * that this user owns (CR-6). Absent, it is ours to start a daemon at, so the
 * connect reports that. A named pipe (Windows) has no owner check here, which
 * the README lists as a limit.
 */
function endpointIsOurs(endpoint) {
  if (process.platform === `win32`) return true
  try {
    const stat = lstatSync(endpoint)
    return stat.isSocket() && stat.uid === process.getuid()
  } catch {
    return true
  }
}

/** Preserve JSON text across socket byte boundaries. */
export function utf8Socket(socket) {
  return socket.setEncoding('utf8')
}

function send(pkg, message, bounded = false) {
  return new Promise((settle, reject) => {
    // Test-only (ORACLE_GAPS_TEST_WAIT_MARK, a path): the bound is a pause
    // point. Once it is reached, the request writes the path and keeps
    // waiting, so a test acts on the CLI's wait rather than on the clock.
    const mark = process.env.ORACLE_GAPS_TEST_WAIT_MARK
    // Test-only (ORACLE_GAPS_TEST_BOUND_MARK, a path): a check's request that
    // still waits after twice its bound writes the path, so a test can see
    // that the CLI waited past its bound on a daemon that worked, before it
    // releases the daemon's hold (the e2e oracle's slow analysis).
    const boundMark = bounded
      ? process.env.ORACLE_GAPS_TEST_BOUND_MARK
      : undefined
    const boundTimer =
      boundMark === undefined
        ? undefined
        : setTimeout(() => writeMark(boundMark, ``), 2 * WAIT_MS)
    const done = (value) => {
      clearTimeout(boundTimer)
      socket.destroy()
      settle(value)
    }
    const fail = (error) => {
      clearTimeout(boundTimer)
      reject(error)
    }
    // The request carries this CLI's environment, so it goes only to a socket
    // this user made (CR-6). On a shared host another user can listen on the
    // path first, in the shared temporary directory, so an endpoint that is
    // not ours is refused, and no byte of the request is written to it.
    const endpoint = socketOf(pkg)
    if (!endpointIsOurs(endpoint)) {
      fail(
        new Error(
          `the daemon's socket ${endpoint} is not a socket this user owns, so the check does not send its environment to it; remove that path and check again`,
        ),
      )
      return
    }
    const socket = utf8Socket(connect(endpoint))
    let reply = ``
    socket.on(`connect`, () => socket.write(`${JSON.stringify(message)}\n`))
    if (bounded) {
      socket.setTimeout(WAIT_MS)
      socket.on(`timeout`, () => {
        if (mark !== undefined) return writeMark(mark, ``)
        logNote(
          pkg,
          `the CLI gave up waiting: ${WAIT_MS} ms with no beat or reply from the daemon; this check runs cold`,
        )
        done({ silent: true })
      })
    }
    socket.on(`data`, (chunk) => {
      reply += chunk
    })
    socket.on(`end`, () => {
      // A daemon that ends a connection unanswered has died, or is exiting.
      if (reply.trim() === ``) return done({ died: true })
      try {
        done(JSON.parse(reply))
      } catch (error) {
        fail(error)
      }
    })
    socket.on(`error`, (error) =>
      // A daemon that exits under a request resets its connection.
      [`ECONNRESET`, `EPIPE`].includes(error.code)
        ? done({ died: true })
        : fail(error),
    )
  })
}

// No daemon listens on the socket.
const absent = (error) => [`ENOENT`, `ECONNREFUSED`].includes(error.code)
const errorFileOf = (pkg) => join(stateDirOf(pkg), `daemon.error`)
// The error a daemon wrote when it could not load or open its session, if
// it wrote it at or after `since`. A daemon that opens its session removes
// the file, so it can vanish at any point here.
const errorSince = (pkg, since) => {
  try {
    if (statSync(errorFileOf(pkg)).mtimeMs >= since)
      return readFileSync(errorFileOf(pkg), `utf8`)
  } catch {
    // No daemon failed, or the file was removed meanwhile.
  }
  return undefined
}

/** The end of the package's daemon log, for a failure that names none. */
function daemonLogTail(pkg) {
  try {
    const lines = readFileSync(
      join(stateDirOf(pkg), `daemon.log`),
      `utf8`,
    ).split(`\n`)
    return `; its log ends:\n${lines.slice(-30).join(`\n`)}`
  } catch {
    return `; it wrote no log`
  }
}

/** Starts a daemon for the package, detached from this process. */
function startDaemon(pkg) {
  mkdirSync(stateDirOf(pkg), { recursive: true })
  const log = openSync(join(stateDirOf(pkg), `daemon.log`), `a`)
  spawn(process.execPath, [join(here, `daemon.mjs`), `--package`, pkg], {
    detached: true,
    stdio: [`ignore`, log, log],
  }).unref()
}

/**
 * Sends a check to the package's daemon, starting one when none listens.
 * The CLI gets the daemon's reply, or the error of a daemon that could not
 * load or open its session since this CLI started one (as a reply's
 * `failed`), or a fresh daemon in place of one that died; a closing daemon
 * is waited for. It waits at most 60 s for a daemon to answer or start; the
 * time a daemon holds the request, queued or checking, is the check's and is
 * not counted while the daemon's checks make progress. A daemon that holds
 * it and sends nothing for that long has stopped answering, and the CLI gets
 * `{ silent }`, the seconds it waited, to check cold instead.
 */
export async function requestDaemon(pkg, argv, code) {
  const began = Date.now()
  let held = 0
  // When this CLI last started a daemon, and whether it may start another
  // now: it started none, or a daemon has answered since (closing,
  // restarting, or dying).
  let startedAt
  let mayStart = true
  let deaths = 0
  for (;;) {
    let reply
    const sent = Date.now()
    try {
      // The CLI's environment, which the daemon must run the check under.
      reply = await send(
        pkg,
        { argv, cwd: process.cwd(), code, env: process.env },
        true,
      )
      held += Date.now() - sent
      // A daemon that stopped answering: the CLI checks cold (R39) and leaves
      // it; the daemon drops the check once it sees the CLI gone.
      if (reply.silent) return { silent: WAIT_MS / 1000 }
    } catch (error) {
      if (!absent(error)) throw error
      // A daemon could not load or open its session since this CLI started
      // one: the daemon it started, or one that took its place.
      const failed =
        startedAt === undefined ? undefined : errorSince(pkg, startedAt)
      if (failed !== undefined)
        return { stdout: ``, stderr: ``, failed: JSON.parse(failed) }
      // A daemon this CLI started has the grace period to listen.
      if (mayStart || Date.now() - startedAt > GRACE_MS * 2) {
        startDaemon(pkg)
        startedAt = Date.now()
        mayStart = false
      }
    }
    if (reply?.died) {
      deaths += 1
      // A test that ends its process, or a native addon that crashes it,
      // can end the daemon too; which test did is not known here.
      if (deaths > 2)
        throw new Error(
          `the package's daemon process ended during the check ${deaths} times; its log is ${join(stateDirOf(pkg), `daemon.log`)}`,
        )
    }
    if (reply && !reply.closing && !reply.restart && !reply.died) {
      // A daemon of this code answers with its code, or with the error that
      // ended its session. Any other reply is one this CLI cannot read.
      if (reply.failed === undefined && reply.code !== code)
        throw new Error(
          `the package's daemon runs another version of oracle-gaps and sent a reply this CLI cannot read; stop it with oracle-gaps --stop-daemon --package ${pkg}`,
        )
      return reply
    }
    if (reply) mayStart = true
    if (Date.now() - began - held > WAIT_MS)
      throw new Error(
        `the package's daemon did not answer within ${WAIT_MS / 1000} s${daemonLogTail(pkg)}`,
      )
    await sleep(100)
  }
}

/**
 * Stops the package's daemon, if one runs, after its current check, and
 * returns once it has closed: its socket answers no more. A daemon that holds
 * the lock while no socket answers is starting, or has lost its socket, and
 * still runs: the stop waits for it to listen, and fails when none does
 * within the wait, rather than report that no daemon runs.
 */
export async function stopDaemon(pkg) {
  for (let waited = 0; waited <= WAIT_MS; waited += 100) {
    try {
      const reply = await send(pkg, { stop: true })
      if (!reply.closing && !reply.died) return
    } catch (error) {
      if (!absent(error)) throw error
      if (!lockHeld(pkg)) return
    }
    await sleep(100)
  }
  throw new Error(
    `the package's daemon did not finish closing or answer the stop within ${WAIT_MS / 1000} s`,
  )
}

// Whether a lock's text names a live process.
const liveHolder = (text) => {
  const pid = Number(text?.split(`:`)[0])
  return Number.isInteger(pid) && pid > 0 && alive(pid)
}

/** Whether a live process holds the package's lock. */
export const lockHeld = (pkg) =>
  liveHolder(readText(join(stateDirOf(pkg), `daemon.lock`)))

/**
 * Takes the package's lock for a cold run's reset of a corrupt store (D-B,
 * 2026-12-04): the lock a daemon takes to start, so no daemon can start while
 * the store is removed. Returns the grant: `held` tells whether the lock is
 * still this run's (a daemon may take a lock whose holder did not listen within
 * its grace), and `release` gives it back. Returns undefined when a live daemon
 * holds the lock, so the run runs without reuse.
 */
export async function takeResetLock(pkg) {
  // A live process that holds the lock is a daemon, listening or not (a daemon
  // that lost its socket still runs, `stopDaemon`), so it is never taken over.
  if (lockHeld(pkg)) return undefined
  mkdirSync(stateDirOf(pkg), { recursive: true })
  const lock = join(stateDirOf(pkg), `daemon.lock`)
  // A daemon may take the lock after the check above and listen later than
  // the grace: a live holder is refused here too, never taken over (review
  // CR-2 of #364).
  if (!(await takeLock(lock, socketOf(pkg), { refuseLive: true })))
    return undefined
  return {
    held: () => readText(lock) === token,
    // The lock is removed only while it holds this run's token: it is moved
    // aside first, as `takeLock` moves a stale lock, and a daemon's lock that
    // took its place meanwhile is put back (review of #364, the release race).
    release: () => {
      if (readText(lock) !== token) return
      const claim = `${lock}.${process.pid}`
      try {
        renameSync(lock, claim)
      } catch {
        return
      }
      if (readText(claim) !== token)
        try {
          linkSync(claim, lock)
        } catch {
          // A third holder took the lock; the daemon whose lock this was
          // stops serving when it sees that (`serve`).
        }
      rmSync(claim, { force: true })
    },
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
// How long a CLI waits for a daemon to start or to finish closing, and for a
// daemon that holds its check to send anything. The oracle shortens it
// (ORACLE_GAPS_TEST_WAIT_MS, a test-only knob) to outlast it with a paused
// daemon.
const WAIT_MS = Number(process.env.ORACLE_GAPS_TEST_WAIT_MS ?? 60_000)
// This daemon's lock token, which no other process can hold.
const token = `${process.pid}:${randomUUID()}`
// How long a lock's holder has to listen before the lock counts as left by
// a daemon that died. A holder listens right after it takes the lock.
const GRACE_MS = 2000
const readText = (path) => {
  try {
    return readFileSync(path, `utf8`)
  } catch {
    return undefined
  }
}
/** Whether a daemon listens on `socket`: a connection is accepted. */
const listening = (socket) =>
  new Promise((resolvePromise) => {
    const connection = connect(socket)
    connection.on(`connect`, () => {
      connection.destroy()
      resolvePromise(true)
    })
    connection.on(`error`, () => resolvePromise(false))
  })

/**
 * Takes the package's lock, or returns false when a live daemon holds it.
 * With `refuseLive` (a cold run's reset), a lock whose holder is a live
 * process is refused as well, whether it listens or not.
 */
export async function takeLock(lock, socket, { refuseLive = false } = {}) {
  // Test-visible lock transitions (daemon.log): who holds the lock, never its token.
  const note = (text) => {
    try {
      appendFileSync(
        join(dirname(lock), `daemon.log`),
        `${new Date().toISOString()} oracle-gaps: pid ${process.pid}: lock ${text}\n`,
      )
    } catch {}
  }
  const holderOf = (text) =>
    text === undefined ? `absent` : `held by pid ${text.split(':')[0]}`
  for (;;) {
    try {
      writeFileSync(lock, token, { flag: `wx` })
      note(`taken`)
      return true
    } catch (error) {
      if (error.code !== `EEXIST`) throw error
    }
    const seen = readText(lock)
    note(`found ${holderOf(seen)}`)
    if (refuseLive && liveHolder(seen)) return false
    for (let waited = 0; waited < GRACE_MS; waited += 100) {
      if (await listening(socket)) return false
      await sleep(100)
    }
    // A new holder took the lock meanwhile: look again.
    if (readText(lock) !== seen) continue
    // Rename is atomic, so one claimant moves the stale file. One that
    // moved a newer holder's lock instead gives it back.
    const claim = `${lock}.${process.pid}`
    try {
      renameSync(lock, claim)
    } catch {
      continue
    }
    note(`moved the stale lock ${holderOf(readText(claim))}`)
    if (readText(claim) !== seen)
      try {
        linkSync(claim, lock)
      } catch {
        // A third daemon took the lock; the one whose lock this was stops
        // serving when it sees that (`serve`).
      }
    rmSync(claim, { force: true })
  }
}

// An environment as one value: its names and values, in name order.
const envKey = (env) => JSON.stringify(Object.entries(env ?? {}).sort())

// A line of daemon.log (the daemon's and the CLI's own notes, never a stream):
// each names its time, so a stretch can be measured from the log.
export const logNote = (pkg, text) => {
  try {
    appendFileSync(
      join(stateDirOf(pkg), `daemon.log`),
      `${new Date().toISOString()} oracle-gaps: pid ${process.pid}: ${text}\n`,
    )
  } catch {
    // A note that cannot be written loses nothing a check reports.
  }
}

// Why a request restarts this daemon, in the order the request handler has
// always tested it (the first reason only), or undefined when none holds. An
// input's changed keys are named, since a restart reason is a diagnosis.
// It returns { why, inputs }: `inputs` is the session's input state (check.mjs
// inputState) when the tracked inputs were compared, else undefined.
function restartReason(message, code, ownEnv, session, codeIdentity) {
  if (codeIdentity() !== code) return { why: `the code of this copy changed` }
  if (message.code !== code) return { why: `the request is of other code` }
  if (envKey(message.env) !== ownEnv)
    return { why: `the request's environment differs from the daemon's` }
  const inputs = session.inputState()
  if (inputs.changed.length > 0) {
    const shown = inputs.changed.slice(0, 8).join(`, `)
    return {
      why: `a tracked input changed: ${shown}${inputs.changed.length > 8 ? ` and ${inputs.changed.length - 8} more` : ``}`,
      inputs,
    }
  }
  return { why: undefined, inputs }
}

async function serve(pkg) {
  // The environment this daemon runs its checks under, which the CLI that
  // started it gave it, taken before the session sets anything in it.
  const ownEnv = envKey(process.env)
  mkdirSync(stateDirOf(pkg), { recursive: true })
  const lock = join(stateDirOf(pkg), `daemon.lock`)
  const socket = socketOf(pkg)
  if (!(await takeLock(lock, socket))) process.exit(0)
  // Test-visible (daemon.log): the process's exit, after any shutdown line.
  process.on(`exit`, (code) => logNote(pkg, `process exit ${code}`))
  // A dead daemon's socket; this daemon holds the lock.
  removeSocket(socket)
  let closing = false
  // Why the daemon could not load or open its session.
  let failure
  let session
  let store
  let code
  let codeIdentity
  let parseArgs
  let idle
  let watch
  // Test-only (ORACLE_GAPS_TEST_HOLD_OVERLAP, a path): the first check this
  // daemon runs waits until it has accepted a second check request
  // (overlap-hold.mjs, loaded only when the variable is set).
  const overlap =
    process.env.ORACLE_GAPS_TEST_HOLD_OVERLAP === undefined
      ? undefined
      : (await import(`./overlap-hold.mjs`)).overlapHold(
          process.env.ORACLE_GAPS_TEST_HOLD_OVERLAP,
        )
  // Requests wait until the session is open.
  let opened
  let queue = new Promise((resolvePromise) => {
    opened = resolvePromise
  })
  // Stops serving: the requests already queued run first, each hearing
  // `closing`, then the daemon shuts down.
  const close = (why = `closed`) => {
    closing = true
    queue = queue.then(() => shutdown(undefined, { exitCode: 0 }, why))
  }
  const closeAfter = (ms) => {
    clearTimeout(idle)
    idle = setTimeout(() => close(`idle for ${ms} ms`), ms)
  }
  // Resolves once the reply has left this process, so a daemon that exits
  // next cannot cut it short; a reply longer than the socket's buffer is
  // written over several turns of the event loop.
  const reply = (connection, value) =>
    new Promise((resolvePromise) => {
      waiting.delete(connection)
      connection.once(`close`, resolvePromise)
      connection.end(`${JSON.stringify(value)}\n`, resolvePromise)
    })
  // The connections whose check waits for its reply, queued or checking. Each
  // hears a beat (a newline) whenever a check polls a running copy or its
  // analysis moves on, so its CLI can tell a daemon that works from one that stopped answering
  // (requestDaemon).
  const waiting = new Set()
  const beat = () => {
    for (const connection of waiting)
      if (connection.writable) connection.write(`\n`)
  }
  const server = createServer((connection) => {
    utf8Socket(connection)
    // A CLI that went away hears nothing more; its connection's error (a
    // reset under a beat) is no daemon's failure.
    connection.on(`error`, () => {})
    // Test-only (ORACLE_GAPS_TEST_PAUSE_AT=daemon-read): once the arm file named by
    // ORACLE_GAPS_TEST_PAUSE_ARM exists, the first connection is accepted and never
    // read; this daemon's pid goes to ORACLE_GAPS_TEST_PAUSE_MARK for the test,
    // which kills it. The mark exists only once the pause has happened, so a
    // restarted daemon serves; a daemon started before the arm serves too.
    const readMark = process.env.ORACLE_GAPS_TEST_PAUSE_MARK
    const armMark = process.env.ORACLE_GAPS_TEST_PAUSE_ARM
    if (
      process.env.ORACLE_GAPS_TEST_PAUSE_AT === `daemon-read` &&
      readMark !== undefined &&
      armMark !== undefined &&
      existsSync(armMark) &&
      !existsSync(readMark)
    ) {
      writeMark(readMark, `${process.pid}`)
      connection.pause()
      return
    }
    let request = ``
    connection.on(`data`, (chunk) => {
      request += chunk
      if (!request.includes(`\n`)) return
      const message = JSON.parse(request)
      // A closing daemon serves nothing more; the caller waits for the next.
      if (closing) {
        logNote(pkg, `declined a request: the daemon is closing`)
        return reply(connection, { closing: true })
      }
      if (message.stop) {
        closing = true
        queue = queue.then(() =>
          shutdown(connection, undefined, `stopped by a request`),
        )
        return
      }
      waiting.add(connection)
      overlap?.accepted()
      const arrived = Date.now()
      queue = queue.then(async () => {
        clearTimeout(idle)
        // A request queued before the session failed hears why.
        if (failure) {
          logNote(pkg, `declined a request: the session failed to open`)
          return reply(connection, {
            code,
            stdout: ``,
            stderr: ``,
            failed: sent(failure),
          })
        }
        if (closing) {
          logNote(pkg, `declined a request: the daemon is closing`)
          return reply(connection, { closing: true })
        }
        // A daemon whose code changed, or that a CLI of other code asks (a
        // second install), declines this check and closes after the
        // requests already queued, each of which hears `closing`; the CLI
        // then starts a daemon of its own code. So does a daemon asked from
        // another environment than its own, or whose session read a file
        // that changed since (check.mjs, inputsChanged): every read is a
        // daemon input (maintainer decision, 2026-11-16), and a module or a
        // plugin may keep what it read, so the CLI starts a daemon in its own
        // environment, which reads them again.
        const decided = restartReason(
          message,
          code,
          ownEnv,
          session,
          codeIdentity,
        )
        if (decided.why !== undefined) {
          logNote(pkg, `replaced by a new daemon: ${decided.why}`)
          closing = true
          queue = queue.then(() =>
            shutdown(connection, { restart: true }, `replaced`),
          )
          return
        }
        // The decision that kept this daemon, with what it compared: the tracked
        // inputs' count and any gate input's stored and current hash.
        logNote(
          pkg,
          `kept for a check: compared ${decided.inputs.compared} tracked inputs, none changed; gates ${JSON.stringify(decided.inputs.gates)}`,
        )
        // The test-only hold before a check runs (`pauseAt`).
        await pauseAt(`daemon-check`)
        const checkStarted = Date.now()
        const stderr = []
        let stdout = ``
        let failed
        const artifacts = reportArtifacts()
        try {
          // Paths are the caller's, so they resolve against its directory.
          const options = parseArgs(message.argv, message.cwd)
          if (options.pkg !== pkg)
            throw new Error(`this daemon serves ${pkg}, not ${options.pkg}`)
          // The hold's backstop fails this check and closes the daemon, so
          // its socket and lock are released.
          await overlap?.hold().catch((error) => {
            close()
            throw error
          })
          // A check whose CLI has gone (it ran the check cold) stops before it
          // runs, or at its next phase, so it writes nothing more into that
          // run's --out.
          stdout = await session.check(
            options,
            store,
            (line) => stderr.push(`${line}\n`),
            beat,
            () => connection.destroyed,
            // The daemon's log (daemon.log): a unit not stored, and why.
            (line) => console.error(line),
            () => artifacts,
          )
          // The store is a cache: a flush that fails (a full disk) loses
          // nothing the check reported, so the reply stands, and the units
          // stay marked for the next flush. The daemon's own log has the
          // cause.
          await store.flush().catch((error) => {
            console.error(
              `oracle-gaps: note the evidence store did not write this check's evidence: ${error?.message ?? error}`,
            )
          })
          // The test-only hold of a done check's reply (`pauseAt`).
          await pauseAt(`daemon-reply`)
        } catch (error) {
          failed = sent(error)
        }
        logNote(
          pkg,
          `served a check${failed === undefined ? `` : ` that failed`}: ${checkStarted - arrived} ms queued (the session's open included), ${Date.now() - checkStarted} ms checking`,
        )
        await reply(connection, {
          code,
          stdout,
          artifacts: artifacts.result,
          stderr: stderr.join(``),
          failed,
        })
        // Test-only (ORACLE_GAPS_TEST_SERVED_MARK, a path): this daemon's pid is
        // written after it answers a check, so a test can tell which daemon
        // served an earlier check (a warm daemon, review of #73).
        const served = process.env.ORACLE_GAPS_TEST_SERVED_MARK
        if (served !== undefined) writeMark(served, `${process.pid}`)
        closeAfter(idleMs)
      })
    })
  })
  // Close the contexts and flush the evidence, then release the socket and
  // the lock, then answer. Only the lock's holder closes the server: closing
  // it unlinks the socket path, and a daemon that lost its lock may find the
  // path taken by the successor that holds the lock now, whose socket it
  // would remove.
  async function shutdown(connection, value = { exitCode: 0 }, why = `closed`) {
    closing = true
    clearInterval(watch)
    logNote(pkg, `shutting down: ${why}`)
    await session?.close()
    // A store that cannot write its last check (a full disk) is no reason to
    // keep the lock: the next daemon starts cold.
    await store?.close().catch((error) => {
      console.error(
        `oracle-gaps: note the evidence store did not close: ${error?.message ?? error}`,
      )
    })
    if (readText(lock) === token) {
      removeSocket(socket)
      server.close()
      rmSync(lock, { force: true })
    }
    if (connection) await reply(connection, value)
    process.exit(0)
  }
  // Listening proves that this daemon holds the lock, so it listens before
  // it loads anything; checks wait for the session.
  await new Promise((resolvePromise) => server.listen(socket, resolvePromise))
  try {
    const check = await import(`./check.mjs`)
    // The CLI's code as this process loaded it. A process cannot reload its
    // modules, so a daemon whose code changed must not run another check.
    codeIdentity = check.codeIdentity
    code = codeIdentity()
    ;({ parseArgs } = await import(`./args.mjs`))
    const { diskStore } = await import(`./evidence.mjs`)
    store = await diskStore(stateDirOf(pkg))
    session = await check.openSession(pkg, pauseAt)
  } catch (error) {
    // The requests already queued hear why, and the CLI that started this
    // daemon reads it from the error file, written before the lock is
    // released; then the daemon closes, so the next request starts a fresh
    // one rather than hearing this error again.
    failure = error
    writeFileSync(errorFileOf(pkg), JSON.stringify(sent(error)))
    logNote(pkg, `the session failed to open: ${error?.message ?? error}`)
    opened()
    close(`the session failed to open`)
    return
  }
  rmSync(errorFileOf(pkg), { force: true })
  opened()
  // A daemon whose lock another daemon took serves no more.
  watch = setInterval(() => {
    if (closing) return
    let now
    let errno
    try {
      now = readFileSync(lock, `utf8`)
    } catch (error) {
      errno = error.code
    }
    if (now !== token)
      close(
        `the lock names another daemon (${now === undefined ? `read error ${errno}` : `held by pid ${now.split(`:`)[0]}`})`,
      )
  }, 2000)
  closeAfter(idleMs)
}

if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const at = process.argv.indexOf(`--package`)
  // The CLI keys the daemon by the same real path (paths.mjs), so the two
  // compute one socket and one state directory.
  await serve(realPathOf(resolve(process.argv[at + 1])))
}
