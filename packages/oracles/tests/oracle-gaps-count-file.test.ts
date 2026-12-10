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
import {
  countOf,
  countReadOf,
  raiseCount,
  waitForCount,
  writeWhole,
} from '../oracle-gaps/paths.mjs'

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
      // A raise that throws (the failure this test looks for) rejects the
      // wait, so the reader is still killed below.
      await new Promise<void>((resolve, reject) => {
        reader.stdout.on(`data`, (chunk: Buffer) => {
          reads += chunk.length
          if (raises >= 400) return
          try {
            raiseCount(file)
          } catch (error) {
            raises = 400
            reject(error)
            return
          }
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

// The hold waits for a count by its reads alone (v21.2 R57). Each read takes
// the count and its file's identity from one stat, and the identity is read
// first: a rename that replaced the file is `replaced` even when the new
// file's size is already past the count the hold waits for.
describe(`a hold that waits for a count`, () => {
  type Read = { count: number; id: bigint | undefined }
  const scripted = (reads: Array<Read>) => {
    let at = 0
    return () => reads[Math.min(at++, reads.length - 1)]!
  }
  const noSleep = () => {}
  test(`is reached when the count rises by its number in one file`, () => {
    const read = scripted([
      { count: 1, id: 7n },
      { count: 2, id: 7n },
      { count: 3, id: 7n },
    ])
    expect(waitForCount(`unused`, 2, { read, sleep: noSleep })).toBe(`reached`)
  })
  test(`is replaced when the file changes, even past the count`, () => {
    const read = scripted([
      { count: 1, id: 7n },
      { count: 4, id: 8n },
    ])
    expect(waitForCount(`unused`, 2, { read, sleep: noSleep })).toBe(`replaced`)
  })
  test(`is replaced when the file disappears`, () => {
    const read = scripted([
      { count: 1, id: 7n },
      { count: 0, id: undefined },
    ])
    expect(waitForCount(`unused`, 2, { read, sleep: noSleep })).toBe(`replaced`)
  })
  test(`takes its file from the first read that finds one`, () => {
    const read = scripted([
      { count: 0, id: undefined },
      { count: 1, id: 7n },
      { count: 2, id: 7n },
    ])
    expect(waitForCount(`unused`, 2, { read, sleep: noSleep })).toBe(`reached`)
  })
  test(`is unreached once its bound passes with no rise`, () => {
    let slept = 0
    const read = scripted([{ count: 1, id: 7n }])
    const marker = waitForCount(`unused`, 2, {
      read,
      sleep: (ms: number) => {
        slept += ms
      },
      boundMs: 100,
    })
    expect(marker).toBe(`unreached`)
    expect(slept).toBe(100)
  })
  // Default `statSync` reads `ino` as a number, which cannot hold every
  // 64-bit win32 file id: two files could read as one. A bigint stat keeps it
  // exact.
  test(`reads a count file's identity exactly, and a rename changes it`, () => {
    const file = fresh()
    raiseCount(file)
    const first = countReadOf(file)
    expect(typeof first.id).toBe(`bigint`)
    raiseCount(file)
    expect(countReadOf(file)).toEqual({ count: 2, id: first.id })
    writeWhole(file, `...`)
    const replaced = countReadOf(file)
    expect(replaced.count).toBe(3)
    expect(replaced.id).not.toBe(first.id)
    expect(countReadOf(`${file}.absent`)).toEqual({ count: 0, id: undefined })
  })
})
