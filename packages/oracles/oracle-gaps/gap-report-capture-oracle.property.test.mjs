/**
 * Capture readers return complete, nonempty newline records in append order.
 * A partial poll retains unfinished bytes for the next poll; a finished read
 * rejects an unfinished row on every strict read, including an undecoded UTF8
 * tail. The same reader resumes after an early iterator
 * return. A fresh captureLines scan starts at byte zero.
 *
 * ```js
 * reader.read({ partial: true }) // → newly completed rows, once each
 * reader.read() // → remaining rows, or an error for a final fragment
 * captureLines(file) // → every complete row from the beginning
 * ```
 * Issue #83 gives the framing rule: a cancelled writer may stop mid-row, but
 * an ordinary finished run cannot silently discard it. Re-reading an append
 * log on every watchdog poll also defeats the adopted shortcut cost law.
 * Each byte is read and each decoded UTF16 code unit is searched at most once by a
 * cursor; a long unfinished row must not rescan its prefix. Each native read is bounded
 * by its configured chunk size. The file itself can exceed one JS string.
 *
 * The model splits accumulated bytes at newline boundaries and independently
 * decodes each complete record with Node's Buffer UTF-8 codec. Generated raw
 * bytes include invalid encodings, empty records and multibyte seams. Appends,
 * empty polls and early returns vary independently. Every read records rows,
 * error, native byte work, delimiter-search work and live descriptors at its return checkpoint.
 * Files are real; wrappers count native IO without replacing its results.
 * The large receiving witness is the issue387 capture of551155134 bytes;
 * routine histories use small files and chunk sizes to exercise the same
 * framing and allocation boundaries without a512MB fixture in every campaign.
 */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass, violation } from '../src/index.js'
import { captureLines, createCaptureReader } from './capture-lines.mjs'

const bytes = fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 48 })
const arbitrary = fc.record({
  chunkSize: fc.integer({ min: 1, max: 24 }),
  actions: fc.array(
    fc.record({ bytes, take: fc.integer({ min: 0, max: 4 }) }),
    { minLength: 1, maxLength: 6 },
  ),
  finish: fc.boolean(),
})
const force = (base, actions, finish = true) => ({
  ...base,
  chunkSize: 1,
  actions,
  finish,
})
const constructions = [
  [
    'multibyte empty polls',
    (b) => ({
      ...force(b, [
        { bytes: [0xf0, 0x9f, 0x8c, 0x8d], take: 4 },
        { bytes: [], take: 4 },
        { bytes: [10], take: 4 },
      ]),
      chunkSize: 4,
    }),
  ],
  ...[[0xc2], [0xe2, 0x82], [0xf0, 0x9f, 0x8c]].map((tail) => [
    `strict UTF8 tail ${tail.length}`,
    (b) => force(b, [{ bytes: tail, take: 4 }], false),
  ]),
  [
    'long row',
    (b) => force(b, [{ bytes: Array(47).fill(97).concat(10), take: 4 }]),
  ],
  [
    'unfinished row polls',
    (b) =>
      force(b, [
        { bytes: Array(24).fill(97), take: 4 },
        { bytes: [], take: 4 },
        { bytes: [], take: 4 },
        { bytes: [10], take: 4 },
      ]),
  ],
  ['empty polls', (b) => force(b, [{ bytes: [], take: 4 }])],
  ['empty rows', (b) => force(b, [{ bytes: [10, 10, 97, 10, 10], take: 4 }])],
  [
    'split UTF8',
    (b) =>
      force(b, [
        { bytes: [0xf0], take: 4 },
        { bytes: [0x9f, 0x8c], take: 4 },
        { bytes: [0x8d, 10], take: 4 },
      ]),
  ],
  [
    'split row',
    (b) =>
      force(b, [
        { bytes: [97, 98], take: 4 },
        { bytes: [99, 10], take: 4 },
      ]),
  ],
  [
    'early return',
    (b) => ({
      ...force(b, [
        { bytes: [97, 10, 98, 10], take: 1 },
        { bytes: [], take: 4 },
      ]),
      chunkSize: 24,
    }),
  ],
  [
    'strict fragment',
    (b) => force(b, [{ bytes: [97, 10, 0xf0], take: 4 }], false),
  ],
  ['invalid UTF8', (b) => force(b, [{ bytes: [0xff, 0xc3, 10], take: 4 }])],
  [
    'bounded native reads',
    (b) => force(b, [{ bytes: Array(40).fill(97).concat(10), take: 4 }]),
  ],
]
const histories = {
  arbitrary,
  runs: 100,
  fixedSeeds: [20261207],
  bases: 1,
  fixed: [
    {
      name: 'a strict incomplete UTF8 tail stays invalid',
      history: {
        chunkSize: 1,
        actions: [{ bytes: [0xf0], take: 4 }],
        finish: false,
      },
    },
    {
      name: 'an unfinished row crosses many chunks and polls',
      history: {
        chunkSize: 2,
        actions: [
          { bytes: Array(32).fill(97), take: 4 },
          { bytes: [], take: 4 },
          { bytes: [98, 99, 10, 100, 10], take: 1 },
          { bytes: [], take: 4 },
        ],
        finish: true,
      },
    },
  ],
  states: constructions.map(([name]) => name),
  constructed: constructions.map(([name, build]) => ({
    name,
    enters: [name],
    build,
  })),
}
// Byte framing is independent of the reader's chunk loop and StringDecoder.
const complete = (all) => {
  const end = all.lastIndexOf(10) + 1
  return {
    lines: Buffer.from(all.slice(0, end))
      .toString('utf8')
      .split('\n')
      .filter(Boolean),
    fragment: end !== all.length,
  }
}
const model = (h) => {
  let all = [],
    consumed = 0
  const reads = h.actions.map((action) => {
    all = all.concat(action.bytes)
    const available = complete(all).lines.slice(consumed)
    const lines = available.slice(0, action.take)
    consumed += lines.length
    return { lines, error: false }
  })
  if (h.finish) all.push(10)
  const final = complete(all)
  return {
    reads,
    final: { lines: final.lines.slice(consumed), error: final.fragment },
    repeat: { lines: [], error: final.fragment },
    scan: final,
  }
}
const natives = Object.fromEntries(
  [
    'openSync',
    'closeSync',
    'readSync',
    'readFileSync',
    'writeFileSync',
    'appendFileSync',
    'mkdtempSync',
    'rmSync',
    'statSync',
  ].map((key) => [key, fs[key]]),
)
const nativeIndexOf = String.prototype.indexOf
function driver(h, observe) {
  const directory = natives.mkdtempSync(join(tmpdir(), 'gap-capture-oracle-'))
  const file = join(directory, 'capture.jsonl')
  natives.writeFileSync(file, '')
  const open = new Set()
  let readBytes = 0,
    largestRead = 0,
    searched = 0
  const install = () => {
    fs.openSync = (...args) => {
      const fd = natives.openSync(...args)
      open.add(fd)
      return fd
    }
    fs.closeSync = (fd) => {
      const result = natives.closeSync(fd)
      open.delete(fd)
      return result
    }
    fs.readSync = (...args) => {
      largestRead = Math.max(largestRead, args[3])
      const size = natives.readSync(...args)
      readBytes += size
      return size
    }
    fs.readFileSync = (...args) => {
      const size = natives.statSync(args[0]).size
      largestRead = Math.max(largestRead, size)
      readBytes += size
      return natives.readFileSync(...args)
    }
    syncBuiltinESMExports()
  }
  const take = (iterator, count) => {
    const lines = []
    let error = false
    // Count examined UTF-16 code units, including the found delimiter. This
    // observes the native search primitive's input rather than elapsed time;
    // restoration before returning prevents framework work entering the count.
    String.prototype.indexOf = function (needle, position = 0) {
      const result = nativeIndexOf.call(this, needle, position)
      if (needle === '\n') {
        const start = Math.min(this.length, Math.max(0, Math.trunc(position)))
        searched += (result < 0 ? this.length : result + 1) - start
      }
      return result
    }
    try {
      for (let i = 0; i < count; i++) {
        const row = iterator.next()
        if (row.done) break
        lines.push(row.value)
      }
    } catch {
      error = true
    } finally {
      try {
        iterator.return?.()
      } finally {
        String.prototype.indexOf = nativeIndexOf
      }
    }
    return { lines, error }
  }
  try {
    install()
    const reader = createCaptureReader(file, { chunkSize: h.chunkSize })
    for (const action of h.actions) {
      natives.appendFileSync(file, Buffer.from(action.bytes))
      const result = take(reader.read({ partial: true }), action.take)
      observe('read', {
        ...result,
        readBytes,
        largestRead,
        searched,
        open: open.size,
      })
    }
    if (h.finish) natives.appendFileSync(file, '\n')
    observe('final', {
      ...take(reader.read(), Infinity),
      readBytes,
      largestRead,
      searched,
      open: open.size,
    })
    observe('repeat', take(reader.read(), Infinity))
    // A separate full scan must retain all rows, independent of the cursor.
    observe('scan', take(captureLines(file), Infinity))
    observe(
      'partial scan',
      take(captureLines(file, { partial: true }), Infinity),
    )
  } catch (error) {
    observe('driver error', String(error))
  } finally {
    Object.assign(fs, natives)
    syncBuiltinESMExports()
    for (const fd of open) {
      try {
        natives.closeSync(fd)
      } catch {}
    }
    natives.rmSync(directory, { recursive: true, force: true })
  }
}
const reached = (h) => {
  const actions = h.actions,
    all = actions.flatMap((a) => a.bytes)
  return [
    ...[[0xc2], [0xe2, 0x82], [0xf0, 0x9f, 0x8c]]
      .filter(
        (tail) =>
          !h.finish &&
          all.length === tail.length &&
          tail.every((byte, i) => byte === all[i]),
      )
      .map((tail) => `strict UTF8 tail ${tail.length}`),
    ...(actions.some(
      (a, i) =>
        a.bytes.length === 0 &&
        Buffer.from(actions.slice(0, i).flatMap((p) => p.bytes))
          .toString('utf8')
          .includes('🌍'),
    )
      ? ['multibyte empty polls']
      : []),
    ...(actions.some((a) => a.bytes.length === 0) ? ['empty polls'] : []),
    ...(all.some((b, i) => b === 10 && all[i + 1] === 10)
      ? ['empty rows']
      : []),
    ...(actions.length > 1 && actions[0].bytes.at(-1) === 0xf0
      ? ['split UTF8']
      : []),
    ...(actions.length > 1 && actions[0].bytes.at(-1) !== 10
      ? ['split row']
      : []),
    ...(actions.some((a) => complete(a.bytes).lines.length > a.take)
      ? ['early return']
      : []),
    ...(!h.finish && complete(all).fragment ? ['strict fragment'] : []),
    ...(all.includes(0xff) ? ['invalid UTF8'] : []),
    ...(all.length > h.chunkSize ? ['bounded native reads'] : []),
    ...(complete(all).lines.some((line) => line.length > h.chunkSize * 2)
      ? ['long row']
      : []),
    ...(actions.some(
      (a, i) =>
        a.bytes.length === 0 &&
        complete(actions.slice(0, i).flatMap((p) => p.bytes)).fragment,
    )
      ? ['unfinished row polls']
      : []),
  ]
}
function check(h, trace, expected) {
  const error = trace.find((r) => r.checkpoint === 'driver error')
  if (error)
    return violation(
      'read',
      `capture reader threw ${error.value}`,
      'capture records',
    )
  const reads = trace.filter((r) => r.checkpoint === 'read').map((r) => r.value)
  const final = trace.find((r) => r.checkpoint === 'final')?.value
  const scan = trace.find((r) => r.checkpoint === 'scan')?.value
  for (const [i, owed] of expected.reads.entries()) {
    const result = differs(
      'read',
      'capture records',
      reads[i] && { lines: reads[i].lines, error: reads[i].error },
      owed,
    )
    if (result) return result
  }
  for (const [checkpoint, actual, owed] of [
    ['final', final, expected.final],
    [
      'repeat',
      trace.find((r) => r.checkpoint === 'repeat')?.value,
      expected.repeat,
    ],
    ['scan', scan, expected.scan],
    [
      'partial scan',
      trace.find((r) => r.checkpoint === 'partial scan')?.value,
      { lines: expected.scan.lines, error: false },
    ],
  ]) {
    // A strict invalid capture can reject before or after yielding its complete
    // prefix. In both forms it must report the fragment, never publish it.
    const lines = actual?.lines
    const prefix = owed.error ?? owed.fragment
    const wanted = { lines: owed.lines, error: Boolean(prefix) }
    const allowedLines =
      prefix && Array.isArray(lines) && lines.length <= owed.lines.length
        ? owed.lines.slice(0, lines.length)
        : owed.lines
    const result = differs(
      checkpoint,
      'capture records',
      actual && { lines: actual.lines, error: actual.error },
      {
        ...wanted,
        lines: allowedLines,
      },
    )
    if (result) return result
  }
  const allBytes = h.actions
    .flatMap((a) => a.bytes)
    .concat(h.finish ? [10] : [])
  // TextDecoder supplies a separate streaming UTF8 formulation. The search
  // primitive sees UTF16 code units, excluding bytes still held by decoding.
  const decodedUnits = (readBytes) =>
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      Buffer.from(allBytes.slice(0, readBytes)),
      { stream: true },
    ).length
  let available = 0
  for (const [i, action] of h.actions.entries()) {
    available += action.bytes.length
    if (reads[i].searched > decodedUnits(reads[i].readBytes))
      return violation(
        'read',
        'cursor rescanned previously searched characters',
        'bounded search',
      )
    if (
      reads[i].readBytes > available ||
      reads[i].largestRead > h.chunkSize ||
      reads[i].open !== 0
    )
      return violation(
        'read',
        'cursor reread bytes, exceeded its chunk, or retained an open descriptor',
        'bounded reads',
      )
  }
  available += Number(h.finish)
  if (final?.searched > decodedUnits(final.readBytes))
    return violation(
      'final',
      'cursor rescanned previously searched characters',
      'bounded search',
    )
  if (
    !final ||
    final.readBytes > available ||
    final.largestRead > h.chunkSize ||
    final.open !== 0
  )
    return violation(
      'final',
      'cursor reread bytes, exceeded its chunk, or retained an open descriptor',
      'bounded reads',
    )
  return pass
}
oracleProperty({
  id: 'oracle-gaps.capture-records',
  owns: ['oracle-gaps/capture-lines.mjs'],
  law: {
    statement: `Capture readers preserve complete nonempty newline records and UTF8 across byte chunks, appends and early returns, reject finished fragments, and read and delimiter-search an append log once in bounded native chunks without retaining descriptors.`,
    authority: `check.mjs captureLines, issue #83: every capture row ends with newline; running/cut reads drop unfinished fragments and finished reads reject them. Maintainer decision2026-11-12: a shortcut needs a deterministic cost law; issue387 bounded capture-reader repair.`,
    limits: `Append-only captures. File replacement/truncation during a read and native filesystem failures are separate boundaries. The real551155134-byte failure/receiving witness supplements generated small-file framing and deterministic IO counts.`,
  },
  histories,
  model,
  driver,
  reached,
  check,
  calibrations: [
    {
      name: 'drop a completed row',
      history: { constructed: 'empty rows' },
      law: 'capture records',
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'read'
            ? { ...r, value: { ...r.value, lines: [] } }
            : r,
        ),
    },
    {
      name: 'rescan a decoded multibyte row on an empty poll',
      history: { constructed: 'multibyte empty polls' },
      law: 'bounded search',
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'read'
            ? {
                ...r,
                value: {
                  ...r.value,
                  searched: r.value.searched + (r.value.readBytes ? 2 : 0),
                },
              }
            : r,
        ),
    },
    {
      name: 'rescan an unfinished row prefix',
      history: { constructed: 'long row' },
      law: 'bounded search',
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'read'
            ? { ...r, value: { ...r.value, searched: 1e6 } }
            : r,
        ),
    },
    {
      name: 'reread earlier bytes',
      history: { constructed: 'bounded native reads' },
      law: 'bounded reads',
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'read'
            ? { ...r, value: { ...r.value, readBytes: 1e6 } }
            : r,
        ),
    },
  ],
})

// A cursor needs a positive integral buffer bound. Invalid bounds reject at
// construction, before a file can be opened; zero must not become a fake EOF.
const optionHistories = {
  arbitrary: fc.record({
    chunkSize: fc.oneof(
      fc.integer({ min: 1, max: 24 }),
      fc.constantFrom(0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1),
    ),
  }),
  runs: 100,
  fixedSeeds: [20261207],
  bases: 1,
  states: ['valid bound', 'zero bound', 'fraction bound', 'nonfinite bound'],
  constructed: [
    {
      name: 'valid bound',
      enters: ['valid bound'],
      build: () => ({ chunkSize: 3 }),
    },
    {
      name: 'zero bound',
      enters: ['zero bound'],
      build: () => ({ chunkSize: 0 }),
    },
    {
      name: 'fraction bound',
      enters: ['fraction bound'],
      build: () => ({ chunkSize: 0.5 }),
    },
    {
      name: 'nonfinite bound',
      enters: ['nonfinite bound'],
      build: () => ({ chunkSize: Infinity }),
    },
  ],
}
oracleProperty({
  id: 'oracle-gaps.capture-bound',
  owns: ['oracle-gaps/capture-lines.mjs#createCaptureReader'],
  law: {
    statement: `A capture cursor accepts positive safe integer chunk sizes and rejects other chunk sizes with RangeError before opening a file.`,
    authority: `createCaptureReader's positive-safe-integer chunkSize contract: a bounded native read cannot use zero as its buffer bound because zero would falsely signal EOF. Issue387 bounded capture-reader repair.`,
    limits: `Small positive valid bounds and representative invalid numeric bounds; host allocation exhaustion is not injected.`,
  },
  histories: optionHistories,
  reached: (h) => [
    ...(Number.isSafeInteger(h.chunkSize) && h.chunkSize > 0
      ? ['valid bound']
      : []),
    ...(h.chunkSize === 0 ? ['zero bound'] : []),
    ...(h.chunkSize === 0.5 ? ['fraction bound'] : []),
    ...(!Number.isFinite(h.chunkSize) ? ['nonfinite bound'] : []),
  ],
  model: (h) => ({
    error:
      Number.isSafeInteger(h.chunkSize) && h.chunkSize > 0
        ? null
        : 'RangeError',
    readable: Number.isSafeInteger(h.chunkSize) && h.chunkSize > 0,
  }),
  driver: (h, observe) => {
    try {
      const reader = createCaptureReader('a-file-that-is-not-opened', {
        chunkSize: h.chunkSize,
      })
      observe('constructed', {
        error: null,
        readable: typeof reader.read === 'function',
      })
    } catch (error) {
      observe('constructed', { error: error.name, readable: false })
    }
  },
  check: (_h, trace, expected) =>
    differs(
      'constructed',
      'valid buffer bound',
      trace.find((r) => r.checkpoint === 'constructed')?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: 'zero bound is not an empty valid cursor',
      history: { constructed: 'zero bound' },
      law: 'valid buffer bound',
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === 'constructed'
            ? { ...r, value: { error: null, readable: true } }
            : r,
        ),
    },
  ],
})
