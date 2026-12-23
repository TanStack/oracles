/**
 * This oracle owns the private compiler's file inventory and replacement on
 * rebuild, through compilerPackageFiles and packageTypescript in
 * compiler-package.ts. The completed package contains the current compiler,
 * its standard-library declarations and notices, with their original bytes.
 *
 * ```ts
 * compilerPackageFiles(['lib.d.ts', 'tsc.js']) // → compiler, lib.d.ts and notices
 * compilerPackageFiles(['lib.d.ts.map']) // → compiler and notices only
 * packageTypescript(source, output) // → exactly the current required files
 * packageTypescript(nextSource, output) // → removed libraries disappear
 * ```
 * A rebuild must forget an old library even when all of the new libraries
 * were already present. The source inventory decides what belongs in the
 * package; the previous output must not decide what survives.
 *
 * For every compiler inventory, the selected files are the compiler (renamed
 * to .cjs), files named lib.d.ts or lib.<name>.d.ts, and the two notices.
 * For every valid installed source and rebuild sequence, those files retain
 * their bytes, and the output contains no other file or compiler command.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: these packaging
 * laws and a five-second normal oracle budget. Each campaign has a 5 s limit.
 *
 * The model uses literal filename boundaries and the source bytes. It does
 * not import the production selector. Pure inventories include arbitrary
 * JavaScript strings; filesystem histories use portable filenames and up to
 * three changing compiler installations. Each completed copy is observed,
 * including errors, so only the check can reject a broken copy. Required
 * contents and the complete path set have separate laws: corrupt bytes
 * distinguish the former, a stale file or exposed command the latter.
 *
 * Limits: the filesystem supplies readable files and writable directories;
 * permission failures, symlinks, concurrent builds and failed-build recovery
 * are not promised. The real build/pack test checks Vite wiring and ESM
 * output. This component oracle never runs a build for a generated history.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { compilerPackageFiles, packageTypescript } from '../compiler-package'
import { differs, oracleProperty, pass } from '../src/index'

const authority = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: package exactly the current compiler, standard-library declarations and notices, preserve their contents, expose no compiler commands, and keep the normal oracle within five seconds.`

// The independent rule is a literal filename boundary, not a regular
// expression: a declaration must actually end with .d.ts.
const isLibrary = (name: string) =>
  name.startsWith(`lib.`) && name.endsWith(`.d.ts`)

function expectedFiles(libraries: ReadonlyArray<string>) {
  const files = new Map([
    [`lib/typescript.js`, `lib/typescript.cjs`],
    [`LICENSE.txt`, `LICENSE.txt`],
    [`ThirdPartyNoticeText.txt`, `ThirdPartyNoticeText.txt`],
  ])
  for (const name of libraries)
    if (isLibrary(name)) files.set(`lib/${name}`, `lib/${name}`)
  return [...files.entries()]
}

// Full-string inventories separate an exact suffix from lookalikes, including
// final line terminators and embedded ones. Names are not filesystem paths
// in this driver; the filesystem driver below has its own portable grammar.
const anyName = fc
  .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 30 })
  .map(
    (units) => String.fromCharCode(...units),
    (name) => {
      if (typeof name !== `string`) throw new Error(`not a filename`)
      return name.split(``).map((unit) => unit.charCodeAt(0))
    },
  )
const declarationName = anyName.map(
  (name) => `lib.${name}.d.ts`,
  (name) => {
    if (
      typeof name !== `string` ||
      name.length < 9 ||
      !name.startsWith(`lib.`) ||
      !name.endsWith(`.d.ts`)
    )
      throw new Error(`not a generated declaration filename`)
    return name.slice(4, -5)
  },
)
const inventory = fc.uniqueArray(fc.oneof(anyName, declarationName), {
  maxLength: 16,
})
const boundaries = `declaration filename boundaries`
const filenameEdges = [
  `lib.d.ts`,
  `lib..d.ts`,
  `lib.esnext.full.d.ts`,
  `lib.d.ts.map`,
  `library.d.ts`,
  `lib.d.ts\n`,
  `lib.d.ts\r`,
  `lib.a\nb.d.ts`,
  `lib.a\u2028b.d.ts`,
  `lib.d.tsx`,
]
const unordered = (value: unknown) =>
  Array.isArray(value)
    ? value.map((entry) => JSON.stringify(entry)).sort()
    : value

oracleProperty({
  id: `build.compiler-files`,
  owns: [`compiler-package.ts#compilerPackageFiles`],
  law: {
    statement: `For every compiler inventory, select exactly the compiler renamed to .cjs, declarations named lib.d.ts or lib.<name>.d.ts, and the two notices.`,
    authority,
    limits: `The inventory contains unique names; the copy order is free. Arbitrary strings are judged as names here, without filesystem interpretation.`,
  },
  histories: {
    arbitrary: inventory,
    runs: 100,
    fixedSeeds: [20261223],
    states: [boundaries],
    constructed: [
      {
        name: boundaries,
        enters: [boundaries],
        build: (base) => [...new Set([...filenameEdges, ...base.slice(0, 6)])],
      },
    ],
  },
  timeout: 5_000,
  model: expectedFiles,
  driver: (names, observe) => {
    try {
      observe(`files`, compilerPackageFiles(names))
    } catch (error) {
      observe(`error`, { error: String(error) })
    }
  },
  reached: (names) =>
    filenameEdges.every((name) => names.includes(name)) ? [boundaries] : [],
  check: (_names, trace, expected) =>
    differs(
      `files`,
      `compiler files`,
      unordered(trace[0]?.value),
      unordered(expected),
    ) ?? pass,
  calibrations: [
    {
      name: `include an executable instead of a declaration`,
      history: { constructed: boundaries },
      law: `compiler files`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: [[`lib/tsc.js`, `bin/tsc`]],
        })),
    },
  ],
})

type Files = Record<string, Array<number>>
type Snapshot = {
  compiler: Array<number>
  license: Array<number>
  notice: Array<number>
  libraries: Files
}
type History = { stale: Files | null; snapshots: Array<Snapshot> }

const bytes = fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 8 })
const filename = fc.oneof(
  fc
    .array(fc.constantFrom(...`abcdefghijklmnopqrstuvwxyz0123456789._-`), {
      maxLength: 24,
    })
    .map(
      (letters) => `lib.${letters.join(``)}.d.ts`,
      (name) => {
        if (
          typeof name !== `string` ||
          !/^lib\.[a-z0-9._-]{0,24}\.d\.ts$/.test(name)
        )
          throw new Error(`not a generated declaration filename`)
        return name.slice(4, -5).split(``)
      },
    ),
  fc.constantFrom(
    `lib.d.ts`,
    `lib.d.ts.map`,
    `libx.d.ts`,
    `tsc.js`,
    `package.json`,
  ),
)
const snapshot: fc.Arbitrary<Snapshot> = fc.record({
  compiler: bytes,
  license: bytes,
  notice: bytes,
  libraries: fc.dictionary(filename, bytes, { maxKeys: 6 }),
})
const history: fc.Arbitrary<History> = fc.record({
  stale: fc.option(
    fc.dictionary(
      fc.constantFrom(
        `package.json`,
        `bin/tsc`,
        `lib/lib.removed.d.ts`,
        `old.js`,
      ),
      bytes,
    ),
    { nil: null },
  ),
  snapshots: fc.array(snapshot, { minLength: 1, maxLength: 3 }),
})

// A fresh map from each source is sufficient: none of the previous output is
// part of the answer. Thus removal and replacement need no model state.
function expectedPackages({ snapshots }: History): Array<Files> {
  return snapshots.map((source) => ({
    'lib/typescript.cjs': source.compiler,
    'LICENSE.txt': source.license,
    'ThirdPartyNoticeText.txt': source.notice,
    ...Object.fromEntries(
      Object.entries(source.libraries)
        .filter(([name]) => isLibrary(name))
        .map(([name, content]) => [`lib/${name}`, content]),
    ),
  }))
}

function writeFiles(directory: string, files: Files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, file)), { recursive: true })
    writeFileSync(join(directory, file), Uint8Array.from(content))
  }
}

function readFiles(directory: string, prefix = ``): Files {
  return Object.assign(
    {},
    ...readdirSync(directory, { withFileTypes: true }).map((entry) => {
      const path = join(directory, entry.name)
      const name = `${prefix}${entry.name}`
      return entry.isDirectory()
        ? readFiles(path, `${name}/`)
        : { [name]: Array.from(readFileSync(path)) }
    }),
  )
}

// Real filesystem copies keep the byte-preservation law independent of an
// executor simulation. Every history uses private directories and releases
// them, and records a failed copy instead of treating a crash as a kill.
function drivePackages(
  { stale, snapshots }: History,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const scratch = mkdtempSync(join(tmpdir(), `oracles-compiler-`))
  const source = join(scratch, `source`)
  const destination = join(scratch, `output`)
  try {
    if (stale !== null) {
      mkdirSync(destination)
      writeFiles(destination, stale)
    }
    for (const [index, current] of snapshots.entries()) {
      rmSync(source, { recursive: true, force: true })
      mkdirSync(join(source, `lib`), { recursive: true })
      writeFiles(source, {
        'lib/typescript.js': current.compiler,
        'LICENSE.txt': current.license,
        'ThirdPartyNoticeText.txt': current.notice,
        'package.json': current.compiler,
        'bin/tsc': current.compiler,
        ...Object.fromEntries(
          Object.entries(current.libraries).map(([name, content]) => [
            `lib/${name}`,
            content,
          ]),
        ),
      })
      try {
        packageTypescript(source, destination)
        observe(`package ${index}`, readFiles(destination))
      } catch (error) {
        observe(`package ${index}`, { error: String(error) })
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

const replacement = `a removed library and changed compiler on rebuild`
const commands = `old compiler commands in the output`
const emptyLibraries = `a compiler with no standard libraries`
const firstBuild = `a first build without output`
const campaigns = {
  arbitrary: history,
  runs: 25,
  fixedSeeds: [20261223],
  states: [replacement, commands, emptyLibraries, firstBuild],
  constructed: [
    {
      name: replacement,
      enters: [replacement],
      build: (base: History): History => ({
        ...base,
        snapshots: [
          {
            ...base.snapshots[0]!,
            compiler: [0],
            libraries: { 'lib.d.ts': [1] },
          },
          { ...base.snapshots[0]!, compiler: [255], libraries: {} },
        ],
      }),
    },
    {
      name: commands,
      enters: [commands],
      build: (base: History): History => ({
        ...base,
        stale: { ...base.stale, 'bin/tsc': [1], 'package.json': [2] },
      }),
    },
    {
      name: emptyLibraries,
      enters: [emptyLibraries],
      build: (base: History): History => ({
        ...base,
        snapshots: [{ ...base.snapshots[0]!, libraries: {} }],
      }),
    },
    {
      name: firstBuild,
      enters: [firstBuild],
      build: (base: History): History => ({ ...base, stale: null }),
    },
  ],
}

function reachedPackages({ stale, snapshots }: History) {
  return [
    ...(snapshots.some(
      (current, index) =>
        index > 0 &&
        Object.keys(snapshots[index - 1]!.libraries).some(
          (name) => isLibrary(name) && !(name in current.libraries),
        ) &&
        JSON.stringify(current.compiler) !==
          JSON.stringify(snapshots[index - 1]!.compiler),
    )
      ? [replacement]
      : []),
    ...(stale !== null && `bin/tsc` in stale && `package.json` in stale
      ? [commands]
      : []),
    ...(snapshots.some((current) => Object.keys(current.libraries).length === 0)
      ? [emptyLibraries]
      : []),
    ...(stale === null ? [firstBuild] : []),
  ]
}

oracleProperty({
  id: `build.compiler-contents`,
  owns: [`compiler-package.ts`],
  law: {
    statement: `For every valid compiler installation and rebuild sequence, packaging preserves the bytes of every required compiler, standard-library declaration and notice.`,
    authority,
    limits: `Readable files and writable independent directories; one to three builds, at most six library-directory files, each file zero to eight bytes; filesystem names are portable.`,
  },
  histories: campaigns,
  timeout: 5_000,
  model: expectedPackages,
  driver: drivePackages,
  reached: reachedPackages,
  check: (_plan, trace, expected) => {
    for (const [index, files] of expected.entries())
      for (const [file, content] of Object.entries(files)) {
        const seen = trace[index]?.value as Files | undefined
        const verdict = differs(
          `package ${index}`,
          `compiler contents`,
          seen?.[file],
          content,
        )
        if (verdict) return verdict
      }
    return pass
  },
  calibrations: [
    {
      name: `corrupt a compiler byte`,
      history: { constructed: replacement },
      law: `compiler contents`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...(row.value as Files), 'lib/typescript.cjs': [42] },
        })),
    },
  ],
})

oracleProperty({
  id: `build.compiler-replacement`,
  owns: [`compiler-package.ts`],
  law: {
    statement: `For every valid compiler installation and rebuild sequence, the output contains exactly the current required files and no stale files, package manifest or compiler commands.`,
    authority,
    limits: `The same bounded, portable filesystem histories as build.compiler-contents; permissions, symlinks, concurrent builds and failed-build recovery are outside the promise.`,
  },
  histories: campaigns,
  timeout: 5_000,
  model: expectedPackages,
  driver: drivePackages,
  reached: reachedPackages,
  check: (_plan, trace, expected) => {
    for (const [index, files] of expected.entries()) {
      const seen = trace[index]?.value
      const verdict = differs(
        `package ${index}`,
        `compiler replacement`,
        Object.keys(seen ?? {}).sort(),
        Object.keys(files).sort(),
      )
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: `keep an old compiler command`,
      history: { constructed: commands },
      law: `compiler replacement`,
      corrupt: (trace) =>
        trace.map((row) => ({
          ...row,
          value: { ...(row.value as Files), 'bin/tsc': [42] },
        })),
    },
  ],
})
