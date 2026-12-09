import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { patchWorkerThreads } from '../oracle-gaps/inputs.mjs'

// An eval worker's code gets the child-writes preload ahead of it. The preload
// must go after the whole directive prologue: a `'custom'` directive before
// `'use strict'` must not let the preload turn strict mode off (CR-24).
const require = createRequire(import.meta.url)

describe(`the preload of an eval worker`, () => {
  test(`keeps every leading directive first, so the worker stays strict`, async () => {
    const dir = mkdtempSync(join(tmpdir(), `gap-prologue-`))
    try {
      const preload = join(dir, `preload.mjs`)
      writeFileSync(preload, `// an empty preload\n`)
      patchWorkerThreads(preload)
      const { Worker } = require(`node:worker_threads`)
      const probe = `require('node:worker_threads').parentPort.postMessage((function () { return this === undefined })())`
      const run = (code: string) =>
        new Promise<unknown>((resolve, reject) => {
          const worker = new Worker(code, { eval: true })
          worker.on(`message`, resolve)
          worker.on(`error`, reject)
        })
      expect(await run(`'use strict'; ${probe}`)).toBe(true)
      expect(await run(`'custom'; 'use strict'; ${probe}`)).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
