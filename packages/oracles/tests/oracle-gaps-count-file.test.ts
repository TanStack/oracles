// The gap CLI's test-only hooks keep two counts that one process raises
// while another polls them: the watchdog's polls, which the torn-row hold
// waits on (#211), and the sampler's samples, which a test's pipe child waits
// on (#311). Both were written with writeWhole, a temporary file and a rename.
// On win32 a rename onto a file that another process has open fails (EPERM),
// so a raise beside a reader that polls the file threw (CI run 45323185381
// left `batch-4948-1.polls.4948.tmp` behind, and its hold never ended). A
// raise appends to the one file and never replaces it.
import { spawn } from 'node:child_process'
import { closeSync, fstatSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { countOf, raiseCount } from '../oracle-gaps/paths.mjs'

const dirs: Array<string> = []
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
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

  // The cause, on every platform: a raise that replaces the file (a rename
  // onto it) is what win32 refuses while a reader has the file open.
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
  // second process opens the file every millisecond while this one raises.
  test(`a raise beside a process that reads the file in a loop does not throw`, async () => {
    const file = fresh()
    raiseCount(file)
    const reader = spawn(
      process.execPath,
      [
        `-e`,
        `const fs = require('fs'); const read = () => { try { fs.readFileSync(process.argv[1]) } catch {} }; setInterval(read, 1); process.stdout.write('reading')`,
        file,
      ],
      { stdio: [`ignore`, `pipe`, `ignore`] },
    )
    try {
      await new Promise((resolve) => reader.stdout.once(`data`, resolve))
      for (let i = 0; i < 400; i++) {
        raiseCount(file)
        await new Promise((resolve) => setTimeout(resolve, 1))
      }
      expect(countOf(file)).toBe(401)
    } finally {
      reader.kill()
    }
  })
})
