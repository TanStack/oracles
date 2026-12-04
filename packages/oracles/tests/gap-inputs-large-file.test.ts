import {
  closeSync,
  mkdtempSync,
  openSync,
  rmSync,
  truncateSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { fileHash } from '../oracle-gaps/inputs.mjs'

// A file's input hash is its text's SHA-1 (inputs.mjs). A whole-file read
// cannot take a regular file past about 2 GiB (ERR_FS_FILE_TOO_LARGE), so a
// larger file hashed as missing, and its edits were not seen (CR-10). The hash
// reads the file in chunks instead. The file here is sparse, so it is cheap to
// make and to read; sparse files are not made on Windows, so the test is
// skipped there.
const LIMIT = 2 * 1024 ** 3 + 512 * 1024 ** 2

describe(`the input hash of a file past a whole read's limit`, () => {
  test.skipIf(process.platform === `win32`)(
    `hashes a 2.5 GiB file and sees an edit at its end`,
    () => {
      const dir = mkdtempSync(join(tmpdir(), `gap-large-`))
      try {
        const big = join(dir, `big.bin`)
        writeFileSync(big, ``)
        truncateSync(big, LIMIT)
        const before = fileHash(big)
        expect(before).toMatch(/^[0-9a-f]{40}$/)
        const fd = openSync(big, `r+`)
        try {
          writeSync(fd, Buffer.from([1]), 0, 1, LIMIT - 1)
        } finally {
          closeSync(fd)
        }
        expect(fileHash(big)).toMatch(/^[0-9a-f]{40}$/)
        expect(fileHash(big)).not.toBe(before)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    },
    60_000,
  )

  test(`hashes a small file as its text`, () => {
    const dir = mkdtempSync(join(tmpdir(), `gap-small-`))
    try {
      const small = join(dir, `small.txt`)
      writeFileSync(small, `text\n`)
      // SHA-1 of `text\n`, the same as a whole read's hash.
      expect(fileHash(small)).toBe('aa785adca3fcdfe1884ae840e13c6d294a2414e8')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
