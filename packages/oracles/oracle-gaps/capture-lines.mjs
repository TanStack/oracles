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
  let start = 0
  let fragments = []
  return {
    *read({ partial = false } = {}) {
      const fd = openSync(capture, `r`)
      try {
        for (;;) {
          const end = pending.indexOf(`\n`, start)
          if (end !== -1) {
            fragments.push(pending.slice(start, end))
            const line = fragments.join(``)
            fragments = []
            // Advance before yielding: an early iterator return must retain
            // the unconsumed records from this same native read.
            start = end + 1
            if (line) yield line
            continue
          }
          // This suffix contains no newline. Retain it without concatenating
          // or searching it again when the next native chunk arrives.
          if (start < pending.length) fragments.push(pending.slice(start))
          pending = ``
          start = 0
          const count = readSync(fd, chunk, 0, chunk.length, offset)
          if (count === 0) break
          offset += count
          pending = decoder.write(chunk.subarray(0, count))
        }
        if (!partial) {
          const tail = decoder.end()
          if (tail) fragments.push(tail)
          if (fragments.length)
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
