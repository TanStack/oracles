/**
 * Native telemetry needs a fresh log identity for each capture copy, even
 * when the OS reuses a process ID. This oracle owns createChildLog's allocation.
 *
 * ```js
 * createChildLog(home) // → a writable path in a fresh private directory
 * createChildLog(home) // → a different path even with unchanged process identity
 * createChildLog(missingHome) // → the filesystem error reaches the caller
 * ```
 *
 * For every copy allocation, the new log is distinct from earlier copies'
 * logs, and allocation leaves their bytes intact. README's native telemetry
 * ownership promise requires this: a background event in an old copy cannot
 * become a new copy's evidence. Allocation failures cannot silently select an
 * old log instead.
 *
 * The model predicts count, containment and preserved bytes, never a random
 * suffix. A real temporary filesystem supplies the paths. Two to five calls
 * in one process exercise identity reuse, and old PID-shaped files remain
 * beside the new directories. Missing-parent errors and successful allocation
 * are constructed. The real capture driver separately judges event attribution.
 */
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { createChildLog } from './paths.mjs'

const arbitrary = fc.record({
  count: fc.integer({ min: 2, max: 5 }),
  missing: fc.boolean(),
  bytes: fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 16 }),
})
oracleProperty({
  id: 'oracle-gaps.child-log',
  owns: ['oracle-gaps/paths.mjs#createChildLog'],
  law: {
    statement:
      'For every capture-copy allocation, the new native log path is writable, contained in its home and distinct from earlier allocations, preserves old logs, and propagates a missing-parent error.',
    authority:
      'README.md native telemetry belongs to the test that started the process; capture-setup.mjs copy-local native log contract.',
    limits:
      'A real temporary filesystem, two to five sequential allocations under one process identity, arbitrary short file bytes, and an absent parent. Native event delivery and OS permission failures are separate boundaries.',
  },
  histories: {
    arbitrary,
    runs: 25,
    bases: 1,
    fixedSeeds: [20261221],
    states: ['reused process identity', 'missing parent'],
    constructed: [
      {
        name: 'reused process identity',
        enters: ['reused process identity'],
        build: (h) => ({ ...h, missing: false }),
      },
      {
        name: 'missing parent',
        enters: ['missing parent'],
        build: (h) => ({ ...h, missing: true }),
      },
    ],
  },
  reached: (h) => [h.missing ? 'missing parent' : 'reused process identity'],
  model: (h) =>
    h.missing
      ? { error: 'ENOENT' }
      : {
          distinct: h.count,
          inside: true,
          ready: true,
          bytes: Array(h.count).fill(h.bytes),
          stale: h.bytes,
        },
  driver(h, observe) {
    const home = mkdtempSync(join(tmpdir(), 'oracle-child-log-'))
    try {
      const old = join(home, `child-writes-${process.pid}-0-1.log`)
      writeFileSync(old, Uint8Array.from(h.bytes))
      const logs = []
      let inside = true,
        ready = true
      for (let n = 0; n < h.count; n++) {
        const log = createChildLog(h.missing ? join(home, 'missing') : home)
        const rel = relative(home, log)
        inside &&= !isAbsolute(rel) && !rel.startsWith('..')
        ready &&= existsSync(dirname(log))
        writeFileSync(log, Uint8Array.from(h.bytes))
        logs.push(log)
      }
      observe('logs', {
        distinct: new Set(logs).size,
        inside,
        ready,
        bytes: logs.map((log) => [...readFileSync(log)]),
        stale: [...readFileSync(old)],
      })
    } catch (error) {
      observe('logs', { error: error.code })
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('logs', 'copy-local identity', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'reuse a prior identity',
      history: { constructed: 'reused process identity' },
      law: 'copy-local identity',
      corrupt: ([row]) => [{ ...row, value: { ...row.value, distinct: 1 } }],
    },
  ],
})
