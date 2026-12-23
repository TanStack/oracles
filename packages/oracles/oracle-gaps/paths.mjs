// One rule for paths inside the gap CLI. A path is written with forward
// slashes as it enters the CLI (its argv, the paths Vite and Vitest report,
// and the results of realpath), so every comparison and every key is a
// comparison of one spelling. Node's file system calls accept forward slashes
// on Windows too, so a path goes back to the file system as it is. The one
// real path, `realpathSync.native`, is taken on both sides of a comparison:
// the JavaScript `realpathSync` keeps an 8.3 short name (RUNNER~1), which the
// native call expands, so the two never agree on Windows.
import {
  appendFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, posix as pathPosix } from 'node:path'

/**
 * The forward-slash spelling of `path`, with a drive letter in capitals: a
 * Windows drive's letter is one letter whatever its case. Only Windows has a
 * `\` separator: on POSIX a backslash is a name's character (a directory
 * named `a\b` is one name), so the path is left as it is (review F5).
 * `platform` is the machine's, unless a caller judges another's.
 */
export const posix = (path, platform = process.platform) =>
  platform !== `win32`
    ? path
    : path
        .replaceAll(`\\`, `/`)
        .replace(/^[a-z]:/, (drive) => drive.toUpperCase())

/**
 * Writes `file` whole: a temporary file, then a rename, so a reader sees the
 * old text or the new, never a part (evidence.mjs writes its store the same
 * way). Both the CLI and the harness copy write their markers with it. A
 * write that fails throws its own error and leaves nothing beside the old
 * file: the temporary file it opened is unlinked, and one it could not open
 * (a directory, a read-only file) is not its own and stays. `write` is the write's seam,
 * for its test.
 */
export function writeWhole(file, text, { write = writeFileSync } = {}) {
  const temporary = `${file}.${process.pid}.tmp`
  try {
    write(temporary, text)
    renameSync(temporary, file)
  } catch (error) {
    // A temporary file the write could not open is not its own, and stays.
    if (error.syscall !== `open`)
      try {
        unlinkSync(temporary)
      } catch {
        // No temporary file of this write's is there.
      }
    throw error
  }
}

/**
 * Raises the count in `file` by one: one byte appended, so the count is the
 * file's size (`countOf`). A count that one process raises while another
 * reads it is never written with `writeWhole`. On win32 a rename onto a file
 * that another process has open fails (EPERM), so a raise beside a reader
 * that polls the file would throw. That happened to the torn-row hold's polls
 * (#211) and to the sampler's samples (#311). An append replaces nothing, so a
 * reader cannot block it, and a reader sees every raise in order.
 */
export const raiseCount = (file) => appendFileSync(file, `.`)

/**
 * The count that `raiseCount` raised in `file`, or 0 if the file does not
 * exist yet. Any other error throws: a count misread as 0 would release a
 * hold by raises it never waited for (v21.2 R57).
 */
export const countOf = (file) => countReadOf(file).count

/**
 * The count in `file` and its file's identity (the inode, a file id on
 * win32), from one stat: `{ count: 0 }`, with no identity, if the file does
 * not exist yet. Raises keep one file, so a reader that waits on a count compares
 * the identity across its reads: a changed identity means the count was
 * rewritten by a rename, the write that win32 refuses beside an open reader
 * (#211, #311). The stat is a bigint one, because a number cannot hold every
 * 64-bit win32 file id, and two files could then read as one.
 */
export function countReadOf(file) {
  let stat
  try {
    stat = statSync(file, { bigint: true })
  } catch (error) {
    if (error.code === `ENOENT`) return { count: 0 }
    throw error
  }
  return { count: Number(stat.size), id: stat.ino }
}

const pause = new Int32Array(new SharedArrayBuffer(4))

/**
 * Waits, polling `file`, until its count has risen by `more` from its first
 * read in one file. Returns `reached`, `replaced` once the file's identity
 * changes (it is read before the count, so a replacement already past the
 * count is still `replaced`), or `unreached` once `boundMs` passes with
 * neither: the bound only keeps a broken raiser from holding the reader
 * forever, and it fails loudly (v21.2 R57); its caller chooses it, and the
 * step between polls. An unreadable count throws. `read` and `sleep` are the
 * polls' own seams, for its test.
 */
export function waitForCount(
  file,
  more,
  {
    boundMs,
    stepMs,
    read = countReadOf,
    sleep = (ms) => {
      Atomics.wait(pause, 0, 0, ms)
    },
  },
) {
  const first = read(file)
  let id = first.id
  let waited = 0
  for (;;) {
    const now = read(file)
    if (id === undefined) id = now.id
    else if (now.id !== id) return `replaced`
    if (now.count >= first.count + more) return `reached`
    if (waited >= boundMs) return `unreached`
    sleep(stepMs)
    waited += stepMs
  }
}

/** The real path of `path`, in forward slashes. */
export const realPathOf = (path) => posix(realpathSync.native(path))

/**
 * The forward-slash path of `file` relative to `dir` when `file` is `dir` or
 * inside it, and undefined otherwise. Both are compared in one spelling, so a
 * drive letter's case, or a `\` from a join, does not decide it.
 */
export function relativeWithin(dir, file) {
  const rel = pathPosix.relative(posix(dir), posix(file))
  return rel === `..` || rel.startsWith(`../`) ? undefined : rel || `.`
}

/** Whether `file` is `dir` or lies inside it. */
export const isWithin = (dir, file) => relativeWithin(dir, file) !== undefined

/**
 * An ES module specifier for `to` from the directory `from`: forward slashes,
 * and starting with `./` or `../`, as an import needs. The one the generated
 * config wrapper uses; a backslash in it is a character, not a separator.
 */
export function specifierOf(from, to) {
  const rel = posix(relative(from, to))
  return /^\.\.?\//.test(rel) ? rel : `./${rel}`
}

/**
 * The session directory of process `pid` in package `pkg`: its capture setup
 * and Vitest configs while it checks (check.mjs).
 */
export const sessionDirOf = (pkg, pid) => join(pkg, `.oracle-gaps-${pid}`)

/** Whether process `pid` runs. */
export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === `EPERM`
  }
}

/**
 * Removes the session directory of process `pid` in package `pkg`: this
 * process's own, or a process's that has ended. A pid that another process
 * runs under now names that process's directory, which stays. A removal that
 * fails (a file another process holds open on win32) leaves the directory for
 * the next run: a throw here, after a run's done line, would end the run a
 * second time (review of #164, F2).
 */
export function removeSession(pkg, pid) {
  if (pid !== process.pid && alive(pid)) return
  try {
    rmSync(sessionDirOf(pkg, pid), { recursive: true, force: true })
  } catch {
    // The next run removes it.
  }
}

/** The last segment of `path`, in forward slashes. */
export const baseOf = (path) => posix(path).split(`/`).at(-1)
