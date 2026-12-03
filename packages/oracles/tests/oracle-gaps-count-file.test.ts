// The gap CLI's test hooks keep counts that one process raises while another
// polls them: the torn-row hold (#211) and the sampler (#311). A raise appends
// one byte and never replaces the file: on win32 a rename onto a file another
// process has open fails (EPERM), as CI run 45323185381 showed by leaving
// `batch-4948-1.polls.4948.tmp` behind.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, fstatSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { countOf, raiseCount } from '../oracle-gaps/paths.mjs'

const dirs: Array<string> = []
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
})
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), `gap-count-`))
  dirs.push(dir)
  return join(dir, `count`)
}

describe(`a count that one process raises while another reads it`, () => {
  test(`starts at 0 and counts each raise`, () => {
    const file = fresh()
    expect(countOf(file)).toBe(0)
    for (let i = 1; i <= 25; i++) {
      raiseCount(file)
      expect(countOf(file)).toBe(i)
    }
  })

  // Only a count that has no file yet is 0. Any other error is a broken
  // hook, not a count of 0: a hold that read 0 for its first count would be
  // released by polls it never waited for (v21.2 R57, a hold released by a
  // count). The error here is one every platform gives: a path with a NUL
  // byte. A path through a regular file is ENOTDIR on POSIX but ENOENT on
  // win32, so it cannot be the case.
  test(`an error other than a missing file is not a count of 0`, () => {
    const file = fresh()
    raiseCount(file)
    expect(() => countOf(`${file}\0`)).toThrow(
      expect.objectContaining({ code: `ERR_INVALID_ARG_VALUE` }),
    )
  })

  // A rename would leave this handle on the old file (POSIX) or fail (win32).
  // The append keeps both on the one file.
  test(`a raise never replaces the file that a reader holds open`, () => {
    const file = fresh()
    raiseCount(file)
    const held = openSync(file, `r`)
    try {
      for (let i = 0; i < 10; i++) raiseCount(file)
      // The open handle still names the file at the path, and it sees each
      // raise.
      expect(fstatSync(held).size).toBe(11)
      expect(countOf(file)).toBe(11)
    } finally {
      closeSync(held)
    }
  })

  // The race itself, as the hold's and the sampler's readers make it: a
  // second process reads the file in a loop while this one raises it. The
  // raises are paced by the reader's reads, a count, not by timers: each read
  // the reader reports is answered by a raise, until 400 reads overlapped
  // raises (a 1 ms timer waits a whole clock tick, about 15.6 ms, on win32).
  test(`a raise beside a process that reads the file in a loop does not throw`, async () => {
    const file = fresh()
    raiseCount(file)
    const reader = spawn(
      process.execPath,
      [
        `-e`,
        `const fs = require('fs'); const read = () => { try { fs.readFileSync(process.argv[1]) } catch {} process.stdout.write('.') }; setInterval(read, 1)`,
        file,
      ],
      { stdio: [`ignore`, `pipe`, `ignore`] },
    )
    const exited = once(reader, `exit`)
    try {
      let reads = 0
      let raises = 0
      await new Promise<void>((resolve) => {
        reader.stdout.on(`data`, (chunk: Buffer) => {
          reads += chunk.length
          if (raises >= 400) return
          raiseCount(file)
          raises += 1
          if (raises === 400) resolve()
        })
      })
      expect(reads).toBeGreaterThanOrEqual(400)
      expect(countOf(file)).toBe(401)
    } finally {
      reader.kill()
      // The reader's handle on the file is closed once it has exited, so
      // the directory can be removed on win32.
      await exited
    }
  }, 30_000)
})
