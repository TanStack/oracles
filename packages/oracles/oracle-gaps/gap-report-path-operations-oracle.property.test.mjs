/**
 * The CLI's path helpers preserve segment membership, atomic publication and
 * session ownership. Each result is checked where the caller observes it;
 * file publication is also checked while a write is incomplete.
 *
 * ```ts
 * relativeWithin('/a', '/a/b') // → 'b'
 * isWithin('/a', '/ab') // → false
 * writeWhole(file, text) // → readers see the old or complete new bytes
 * removeSession(pkg, pid) // → preserves another live owner's directory
 * ```
 *
 * Segment arrays predict membership independently of Node's relative-path
 * implementation. A controlled process query supplies live, gone and denied
 * states without sending real signals. Actual files supply the publication
 * and removal observations. The partial-write wrapper uses real writes and
 * reads, so direct overwrite exposes an actual prefix, not a simulated value.
 * The grammar varies names, depth, platform spellings, relationship and data.
 * It never names a directory outside its owned temporary tree for filesystem
 * operations. Process error injection is a collaborator-boundary check; a
 * receiving liveness history queries this process with signal zero.
 */
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  posix,
  relativeWithin,
  isWithin,
  specifierOf,
  baseOf,
  writeWhole,
  alive,
  removeSession,
  sessionDirOf,
} from './paths.mjs'

const check = (_history, trace, expected) =>
  differs(
    `result`,
    `path contract`,
    trace.find((row) => row.checkpoint === `result`)?.value,
    expected,
  ) ?? pass
const names = fc.array(fc.stringMatching(/^[a-z]{1,4}$/), {
  minLength: 1,
  maxLength: 3,
})
const relationKinds = [
  `same`,
  `child`,
  `sibling`,
  `prefix`,
  `parent`,
  `different drive`,
  `component case`,
]
const relationArbitrary = fc.record({
  parts: names,
  tail: names,
  relation: fc.constantFrom(...relationKinds),
  windows: fc.boolean(),
  backslashes: fc.boolean(),
  trailing: fc.boolean(),
  root: fc.boolean(),
  syntax: fc.constantFrom(`plain`, `dot`, `cancel`),
})

// Relation, platform and syntax are independent axes. Root inputs use same or
// child relationships; a filesystem root has no sibling or parent outside it.
const relationPlan = (h) => {
  const base = h.root ? [] : h.parts
  const kind = h.root ? (h.relation === `same` ? `same` : `child`) : h.relation
  let file = [...base],
    inside = true,
    suffix = []
  if (kind === `child`) {
    file.push(...h.tail)
    suffix = h.tail
  }
  if (kind === `sibling` || kind === `prefix`) {
    file[file.length - 1] += `x`
    inside = false
  }
  if (kind === `parent`) {
    file.pop()
    inside = false
  }
  if (kind === `component case`) {
    file[0] = file[0].toUpperCase()
    inside = false
  }
  if (kind === `different drive`) inside = !h.windows
  const spell = (parts, file) => {
    const decorated =
      h.syntax === `dot`
        ? [`.`, ...parts]
        : h.syntax === `cancel`
          ? [`cancel`, `..`, ...parts]
          : parts
    const drive = h.windows
      ? file && kind === `different drive`
        ? `D:`
        : file
          ? `c:`
          : `C:`
      : ``
    const separator = h.windows && h.backslashes ? `\\` : `/`
    return (
      drive +
      separator +
      decorated.join(separator) +
      (h.trailing && parts.length ? separator : ``)
    )
  }
  return {
    dir: spell(base, false),
    file: spell(file, true),
    inside,
    relative: inside ? suffix.join(`/`) || `.` : undefined,
    kind,
  }
}
const relationStates = [
  ...relationKinds.map((kind) => `relation ${kind}`),
  `Windows spelling`,
  `POSIX spelling`,
  `root`,
  `trailing separator`,
  `dot normalization`,
  `parent normalization`,
]
oracleProperty({
  id: `oracle-gaps.path-relations`,
  owns: [
    `oracle-gaps/paths.mjs#posix`,
    `oracle-gaps/paths.mjs#relativeWithin`,
    `oracle-gaps/paths.mjs#isWithin`,
  ],
  law: {
    statement: `Path containment depends on normalized segments, ignores Windows drive-letter case only, and returns a forward-slash suffix or '.' for the same directory.`,
    authority: `Windows path-rule decision, commit 35422e3d (2026-11-13), paths.mjs API contract; Kyle Mathews requested Node path APIs and preservation of the existing same-directory result in issue #387 work.`,
    limits: `Lexical normalization, not symlink resolution or filesystem identity. Both platform spellings are checked through a controlled platform boundary; actual Windows I/O remains a receiving check in CI.`,
  },
  histories: {
    arbitrary: relationArbitrary,
    fixedSeeds: [20261207],
    runs: 100,
    states: relationStates,
    constructed: [
      ...relationKinds.map((relation) => ({
        name: `relation ${relation}`,
        enters: [`relation ${relation}`],
        build: (h) => ({ ...h, relation, root: false, windows: true }),
      })),
      {
        name: `Windows spelling`,
        enters: [`Windows spelling`],
        build: (h) => ({ ...h, windows: true }),
      },
      {
        name: `POSIX spelling`,
        enters: [`POSIX spelling`],
        build: (h) => ({ ...h, windows: false }),
      },
      { name: `root`, enters: [`root`], build: (h) => ({ ...h, root: true }) },
      {
        name: `trailing separator`,
        enters: [`trailing separator`],
        build: (h) => ({ ...h, trailing: true }),
      },
      {
        name: `dot normalization`,
        enters: [`dot normalization`],
        build: (h) => ({ ...h, syntax: `dot` }),
      },
      {
        name: `parent normalization`,
        enters: [`parent normalization`],
        build: (h) => ({ ...h, syntax: `cancel` }),
      },
    ],
  },
  model: (h) => {
    const p = relationPlan(h)
    return {
      relative: p.relative,
      inside: p.inside,
      normalized: h.windows
        ? p.file.replaceAll(`\\`, `/`).replace(/^c:/, `C:`)
        : p.file,
    }
  },
  driver: (h, observe) => {
    const p = relationPlan(h)
    const descriptor = Object.getOwnPropertyDescriptor(process, `platform`)
    let result
    try {
      Object.defineProperty(process, `platform`, {
        ...descriptor,
        value: h.windows ? `win32` : `linux`,
      })
      result = {
        relative: relativeWithin(p.dir, p.file),
        inside: isWithin(p.dir, p.file),
        normalized: posix(p.file),
      }
    } catch (error) {
      result = { error: error.name }
    } finally {
      Object.defineProperty(process, `platform`, descriptor)
    }
    observe(`result`, result)
    for (const state of [
      `relation ${p.kind}`,
      h.windows ? `Windows spelling` : `POSIX spelling`,
      ...(h.root ? [`root`] : []),
      ...(h.trailing ? [`trailing separator`] : []),
      ...(h.syntax === `dot` ? [`dot normalization`] : []),
      ...(h.syntax === `cancel` ? [`parent normalization`] : []),
    ])
      observe(`reach`, state)
  },
  check,
  calibrations: [
    {
      name: `prefix is not membership`,
      history: { constructed: `relation prefix` },
      law: `path contract`,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: { .../** @type {object} */ (row.value), inside: true },
              }
            : row,
        ),
    },
  ],
})

const utilityArbitrary = fc.record({
  from: names,
  to: names,
  same: fc.boolean(),
  parent: fc.boolean(),
})
const utilityPlan = (h) => {
  const from = [`oracle-root`, ...h.from]
  const to = h.same
    ? from
    : h.parent
      ? from.slice(0, -1)
      : [`oracle-root`, ...h.to, `file.mjs`]
  let common = 0
  while (
    common < from.length &&
    common < to.length &&
    from[common] === to[common]
  )
    common++
  const route = [...from.slice(common).map(() => `..`), ...to.slice(common)]
  const specifier =
    route[0] === `..` && route.length > 1
      ? route.join(`/`)
      : `./${route.join(`/`)}`
  return {
    from: join(`/`, ...from),
    to: join(`/`, ...to),
    specifier,
    basename: to[to.length - 1],
  }
}
oracleProperty({
  id: `oracle-gaps.path-imports`,
  owns: [`oracle-gaps/paths.mjs#specifierOf`, `oracle-gaps/paths.mjs#baseOf`],
  law: {
    statement: `Import specifiers are forward-slash relative routes prefixed './' or '../', and basename is the last path segment.`,
    authority: `paths.mjs specifierOf/baseOf API contracts; Node relative-path semantics and ECMAScript relative module specifiers.`,
    limits: `Host-platform absolute directory paths with nonempty alphabetic segments; URL encoding and filesystem symlink resolution are separate boundaries.`,
  },
  histories: {
    arbitrary: utilityArbitrary,
    fixedSeeds: [20261207],
    runs: 100,
    states: [`same directory`, `parent directory`, `other directory`],
    constructed: [
      {
        name: `same directory`,
        enters: [`same directory`],
        build: (h) => ({ ...h, same: true }),
      },
      {
        name: `parent directory`,
        enters: [`parent directory`],
        build: (h) => ({ ...h, same: false, parent: true }),
      },
      {
        name: `other directory`,
        enters: [`other directory`],
        build: (h) => ({ ...h, same: false, parent: false }),
      },
    ],
  },
  model: (h) => {
    const p = utilityPlan(h)
    return { specifier: p.specifier, basename: p.basename }
  },
  driver: (h, observe) => {
    const p = utilityPlan(h)
    try {
      observe(`result`, {
        specifier: specifierOf(p.from, p.to),
        basename: baseOf(p.to),
      })
    } catch (error) {
      observe(`result`, { error: error.name })
    }
    observe(
      `reach`,
      h.same
        ? `same directory`
        : h.parent
          ? `parent directory`
          : `other directory`,
    )
  },
  check,
  calibrations: [
    {
      name: `bare name is not a relative specifier`,
      history: { constructed: `same directory` },
      law: `path contract`,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: { .../** @type {object} */ (row.value), specifier: `` },
              }
            : row,
        ),
    },
  ],
})

// Generate UTF-16 code units, including lone surrogates. The trusted Node
// UTF-8 codec predicts bytes read back from writeFileSync's string input.
const publicationText = fc
  .array(fc.integer({ min: 0, max: 65535 }), { maxLength: 12 })
  .map(
    (units) => String.fromCharCode(...units),
    (text) => {
      if (typeof text !== `string`) throw new Error(`not text`)
      return Array.from({ length: text.length }, (_, i) => text.charCodeAt(i))
    },
  )
const utf8Text = (text) => Buffer.from(text, `utf8`).toString(`utf8`)
const publicationArbitrary = fc.record({
  old: publicationText,
  text: publicationText,
  exists: fc.boolean(),
  renameFails: fc.boolean(),
})
// The write wrapper supplies a legal in-progress filesystem state with real
// prefix bytes. Rename itself is the real OS operation. The model's allowed
// set is old-or-complete-new, leaving temporary names and write sizes free.
oracleProperty({
  id: `oracle-gaps.path-publication`,
  owns: [`oracle-gaps/paths.mjs#writeWhole`],
  law: {
    statement: `Publishing a file exposes only old or complete-new contents during writes and publishes complete new contents on success; a failed rename leaves the old target unchanged.`,
    authority: `paths.mjs writeWhole API: 'a temporary file, then a rename, so a reader sees the whole file, never a part'; Node fs.renameSync filesystem publication boundary.`,
    limits: `In-process readers under an injected partial-write boundary backed by real filesystem writes. Crash durability and cross-filesystem rename are not promised. A failed write's cleanup is the whole-writes law's (gap-report-count-file-oracle.property.test.mjs).`,
  },
  histories: {
    arbitrary: publicationArbitrary,
    fixedSeeds: [20261207],
    runs: 40,
    states: [
      `existing target`,
      `new target`,
      `rename failure`,
      `rename success`,
      `Unicode text`,
    ],
    constructed: [
      {
        name: `Unicode text`,
        enters: [`Unicode text`],
        build: (h) => ({ ...h, old: `\ud83d\ude00`, text: `\ud800` }),
      },
      {
        name: `existing target`,
        enters: [`existing target`],
        build: (h) => ({ ...h, exists: true }),
      },
      {
        name: `new target`,
        enters: [`new target`],
        build: (h) => ({ ...h, exists: false }),
      },
      {
        name: `rename failure`,
        enters: [`rename failure`],
        build: (h) => ({ ...h, renameFails: true }),
      },
      {
        name: `rename success`,
        enters: [`rename success`],
        build: (h) => ({ ...h, renameFails: false }),
      },
    ],
  },
  model: (h) => ({
    old: h.exists ? utf8Text(`old:${h.old}`) : null,
    next: utf8Text(`new:${h.text}:complete`),
    fails: h.renameFails,
  }),
  driver: (h, observe) => {
    const dir = fs.mkdtempSync(join(tmpdir(), `gap-publication-`)),
      file = join(dir, `target`)
    const read = fs.readFileSync,
      write = fs.writeFileSync,
      exists = fs.existsSync
    const target = () => (exists(file) ? read(file, `utf8`) : null)
    if (h.exists) write(file, `old:${h.old}`)
    const reads = []
    let error = null
    const writer = vi
      .spyOn(fs, `writeFileSync`)
      .mockImplementation((path, text, ...args) => {
        const full = String(text),
          prefix = full.slice(0, Math.max(1, Math.floor(full.length / 2)))
        write(path, prefix, ...args)
        reads.push(target())
        write(path, full, ...args)
        reads.push(target())
      })
    const renamer = h.renameFails
      ? vi.spyOn(fs, `renameSync`).mockImplementation(() => {
          throw Object.assign(new Error(`controlled rename failure`), {
            code: `EACCES`,
          })
        })
      : null
    syncBuiltinESMExports()
    try {
      writeWhole(file, `new:${h.text}:complete`)
    } catch (caught) {
      error = caught.code ?? caught.name
    } finally {
      writer.mockRestore()
      renamer?.mockRestore()
      syncBuiltinESMExports()
    }
    try {
      observe(`result`, { reads, final: target(), error })
      if (/[^\x00-\x7f]/.test(h.old + h.text)) observe(`reach`, `Unicode text`)
      observe(`reach`, h.exists ? `existing target` : `new target`)
      observe(`reach`, h.renameFails ? `rename failure` : `rename success`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  },
  check: (_h, trace, expected) => {
    const got = /** @type {any} */ (
      trace.find((row) => row.checkpoint === `result`)?.value
    )
    const correct =
      got &&
      got.reads.every(
        (value) => value === expected.old || value === expected.next,
      ) &&
      got.final === (expected.fails ? expected.old : expected.next) &&
      got.error === (expected.fails ? `EACCES` : null)
    return (
      differs(`result`, `atomic publication`, Boolean(correct), true) ?? pass
    )
  },
  calibrations: [
    {
      name: `reader sees a partial target`,
      history: { constructed: `existing target` },
      law: `atomic publication`,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `result`
            ? {
                ...row,
                value: {
                  .../** @type {object} */ (row.value),
                  reads: [`partial target`],
                },
              }
            : row,
        ),
    },
  ],
})
