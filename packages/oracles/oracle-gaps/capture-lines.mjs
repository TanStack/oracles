// Capture rows end in a newline (issue #83). A running/cut capture may retain
// an unfinished row; a finished capture must reject it. Readers own fresh
// cursors so watchdog polling and final complete scans never share progress.
import { closeSync, openSync, readSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

export function createCaptureReader(capture, { chunkSize = 64 * 1024 } = {}) {
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1)
    throw new RangeError(`capture chunkSize must be a positive safe integer`)
  const chunk = Buffer.allocUnsafe(chunkSize)
  const decoder = new StringDecoder(`utf8`)
  let offset = 0
  let pending = ``
  return {
    *read({ partial = false } = {}) {
      const fd = openSync(capture, `r`)
      try {
        for (;;) {
          const end = pending.indexOf(`\n`)
          if (end !== -1) {
            const line = pending.slice(0, end)
            // Advance before yielding: an early iterator return must retain
            // the unconsumed records from this same native read.
            pending = pending.slice(end + 1)
            if (line) yield line
            continue
          }
          const count = readSync(fd, chunk, 0, chunk.length, offset)
          if (count === 0) break
          offset += count
          pending += decoder.write(chunk.subarray(0, count))
        }
        if (!partial) {
          pending += decoder.end()
          if (pending)
            throw new Error(
              `the capture ${capture} ends in a row with no newline after its run finished`,
            )
        }
      } finally {
        closeSync(fd)
      }
    },
  }
}

export function* captureLines(capture, options = {}) {
  yield* createCaptureReader(capture).read(options)
}
