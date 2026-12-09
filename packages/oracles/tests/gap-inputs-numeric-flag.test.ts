import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

// A write with a numeric open flag that keeps the bytes it does not overwrite
// (fs.constants.O_RDWR | O_CREAT, no O_TRUNC) is a read-write open, as the
// string flag `r+` is: the write must record a read of the prior text before
// it, or a later read of the file misses the bytes the write kept (CR-21). A
// flag with O_TRUNC replaces the file, so it records no such read. The flags
// are the combinations Node's string flags map to (`r+`, `w`), so the test does
// not depend on how libuv maps a bare numeric flag on each platform (the
// Windows unit suite failed with EINVAL on one of the bare forms). The watcher
// is installed in a child process, so this test's own fs calls are not wrapped.
const script = `
import { mkdtempSync, writeFileSync, constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const { watchReads } = await import(process.argv[2])
const seen = []
watchReads((key, write) => seen.push(write ?? 'read'))
const dir = mkdtempSync(join(tmpdir(), 'numeric-flag-'))
const fixture = join(dir, 'fixture.txt')
writeFileSync(fixture, 'AB')
seen.length = 0
writeFileSync(fixture, 'X', { flag: constants.O_RDWR | constants.O_CREAT })
const keeps = seen.slice()
seen.length = 0
writeFileSync(fixture, 'Y', { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC })
console.log(JSON.stringify({ keeps, replaces: seen.slice() }))
`

describe(`a write with a numeric open flag`, () => {
  test(`reads the prior text only when the flag keeps the bytes it does not write`, () => {
    const dir = mkdtempSync(join(tmpdir(), `gap-numeric-flag-`))
    try {
      const file = join(dir, `run.mjs`)
      writeFileSync(file, script)
      const inputs = new URL(`../oracle-gaps/inputs.mjs`, import.meta.url).href
      const out = execFileSync(process.execPath, [file, inputs], {
        encoding: `utf8`,
      })
      const { keeps, replaces } = JSON.parse(out.trim().split(`\n`).pop()!)
      expect(keeps[0]).toBe(`append`)
      expect(keeps.at(-1)).toBe(true)
      expect(replaces).not.toContain(`append`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
