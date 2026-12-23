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
 * A rebuild must remove a stale library or empty command directory. The
 * latest source inventory decides the entire output tree.
 *
 * For every compiler inventory, the selected files are the compiler (renamed
 * to .cjs), lib.d.ts or declarations with nonempty dot-separated lowercase
 * alphanumeric names, and the two notices. Empty components and line
 * terminators are not conventional TypeScript declaration names.
 * For every valid installed source and rebuild sequence, those files retain
 * their bytes, and the output contains only those files and their lib/
 * directory, with no other directory, file or compiler command.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: these packaging
 * laws and a normal oracle-file budget of twenty seconds on Windows and five
 * seconds elsewhere. A final property measures the cumulative file run;
 * unit timeouts are only backstops.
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
import { vi } from 'vitest'
import { compilerPackageFiles, packageTypescript } from '../compiler-package'
// Use the freshly built framework; this oracle judges compiler packaging,
// so compiling unrelated framework sources is not part of its driver.
import { differs, oracleProperty, pass } from '../dist/esm/oracle-property.js'

// Vitest hoists this timestamp before evaluating this file's imports.
const fileStarted = vi.hoisted(() => performance.now())
const fileBudget = process.platform === `win32` ? 20_000 : 5_000
const withinFileBudget = `within ${fileBudget} ms`

const authority = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-23: package conventional TypeScript declaration names (lib.d.ts or nonempty dot-separated lowercase alphanumeric components), preserve the required compiler and notice bytes, and replace the entire output tree including directories. Keep the normal oracle within twenty seconds on Windows and five seconds elsewhere (platform budget decision, 2026-12-23). The private .cjs compiler name is the consumer contract in oracle-gaps/declarations.mjs.`

// The independent rule is a literal filename boundary, not a regular
// expression: a declaration must actually end with .d.ts.
const isLibrary = (name: string) => {
  const parts = name.split(`.`)
  const words = parts.slice(1, -2)
  const alphabet = `abcdefghijklmnopqrstuvwxyz0123456789`
  return (
    parts[0] === `lib` &&
    parts.at(-2) === `d` &&
    parts.at(-1) === `ts` &&
    words.every(
      (word) =>
        word.length > 0 &&
        [...word].every((letter) => alphabet.includes(letter)),
    )
  )
}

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
// Edit the frame, not only its middle: valid declarations and their one-edit
// neighbors exercise every anchor, separator and suffix character.
const frames: Array<readonly [string, string]> = [
  [`lib.`, `.d.ts`],
  [`lib`, `.d.ts`],
]
for (const frame of [...frames])
  for (const side of [0, 1] as const) {
    const word = frame[side]
    const add = (edited: string) =>
      frames.push(side === 0 ? [edited, frame[1]] : [frame[0], edited])
    for (let at = 0; at <= word.length; at++)
      for (const letter of [`x`, `_`]) {
        add(word.slice(0, at) + letter + word.slice(at))
        if (at < word.length)
          add(word.slice(0, at) + letter + word.slice(at + 1))
      }
    for (let at = 0; at < word.length; at++)
      add(word.slice(0, at) + word.slice(at + 1))
  }
const word = fc.array(
  fc.constantFrom(...`abcdefghijklmnopqrstuvwxyz0123456789`),
  { minLength: 1, maxLength: 16 },
)
const conventionalBody = fc.array(word, { minLength: 1, maxLength: 4 }).map(
  (words) => words.map((letters) => letters.join(``)).join(`.`),
  (name) => {
    if (typeof name !== `string`) throw new Error(`not a declaration body`)
    return name.split(`.`).map((part) => part.split(``))
  },
)
function framedName(body: fc.Arbitrary<string>) {
  return fc
    .tuple(
      body,
      fc.oneof(
        { weight: 2, arbitrary: fc.constant(0) },
        {
          weight: 1,
          arbitrary: fc.integer({ min: 0, max: frames.length - 1 }),
        },
      ),
    )
    .map(
      ([middle, frame]) => frames[frame]![0] + middle + frames[frame]![1],
      (name) => {
        if (typeof name !== `string`) throw new Error(`not a framed filename`)
        for (const [index, [prefix, suffix]] of frames.entries())
          if (
            name.length >= prefix.length + suffix.length &&
            name.startsWith(prefix) &&
            name.endsWith(suffix)
          ) {
            const middle = name.slice(
              prefix.length,
              name.length - suffix.length,
            )
            if (body.canShrinkWithoutContext(middle))
              return [middle, index] as [string, number]
          }
        throw new Error(`not a generated filename frame`)
      },
    )
}
const inventory = fc.uniqueArray(
  fc.oneof(anyName, declarationName, framedName(conventionalBody)),
  { maxLength: 24 },
)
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
  `xlib.d.ts`,
  `libxd.ts`,
  `lib.xd.ts`,
  `lib.dXts`,
  `lib.dxts`,
]
const unordered = (value: unknown) =>
  Array.isArray(value)
    ? value.map((entry) => JSON.stringify(entry)).sort()
    : value

oracleProperty({
  id: `build.compiler-files`,
  owns: [`compiler-package.ts#compilerPackageFiles`],
  law: {
    statement: `For every compiler inventory, select exactly the compiler renamed to .cjs, conventional TypeScript standard-library declarations, and the two notices.`,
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
          value: [
            ...(row.value as Array<unknown>),
            [`lib/xlib.d.ts`, `lib/xlib.d.ts`],
          ],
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
  directories: Array<string>
}
type History = { stale: Files | null; snapshots: Array<Snapshot> }

const bytes = fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 64 })
const filename = fc.oneof(
  framedName(conventionalBody),
  fc.constantFrom(
    `lib.d.ts`,
    `lib.d.ts.map`,
    `libx.d.ts`,
    `tsc.js`,
    `package.json`,
    `typescript.d.ts`,
    `tsserverlibrary.d.ts`,
    `tsserverlibrary.js`,
    `_tsc.js`,
    `_tsserver.js`,
    `_typingsInstaller.js`,
    `tsserver.js`,
    `typingsInstaller.js`,
    `watchGuard.js`,
    `typesMap.json`,
    `xlib.d.ts`,
    `libxd.ts`,
    `lib.xd.ts`,
    `lib.dxts`,
  ),
)
const snapshot: fc.Arbitrary<Snapshot> = fc.record({
  compiler: bytes,
  license: bytes,
  notice: bytes,
  libraries: fc.dictionary(filename, bytes, { maxKeys: 6 }),
  directories: fc.uniqueArray(
    fc.constantFrom(
      `cs`,
      `de`,
      `es`,
      `fr`,
      `it`,
      `ja`,
      `ko`,
      `pl`,
      `pt-br`,
      `ru`,
      `tr`,
      `zh-cn`,
      `zh-tw`,
    ),
    {
      maxLength: 3,
    },
  ),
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
  const made = new Set<string>()
  for (const [file, content] of Object.entries(files)) {
    const parent = dirname(join(directory, file))
    if (!made.has(parent)) {
      mkdirSync(parent, { recursive: true })
      made.add(parent)
    }
    writeFileSync(join(directory, file), Uint8Array.from(content))
  }
}

function readTree(
  directory: string,
  prefix = ``,
): { files: Files; directories: Array<string> } {
  const tree: { files: Files; directories: Array<string> } = {
    files: {},
    directories: [],
  }
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    const name = `${prefix}${entry.name}`
    if (entry.isDirectory()) {
      const child = readTree(path, `${name}/`)
      tree.directories.push(`${name}/`, ...child.directories)
      Object.assign(tree.files, child.files)
    } else tree.files[name] = Array.from(readFileSync(path))
  }
  return tree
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
      for (const directory of current.directories)
        writeFiles(join(source, `lib`, directory), {
          'diagnosticMessages.generated.json': [123, 125],
        })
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
        observe(`package ${index}`, readTree(destination))
      } catch (error) {
        observe(`package ${index}`, {
          error: String(error).replaceAll(scratch, `<scratch>`),
        })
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
const changedLibrary = `a retained library with changed bytes`
const largePayload = `a compiler payload longer than eight bytes`
const campaigns = {
  arbitrary: history,
  runs: 25,
  fixedSeeds: [20261223],
  states: [
    replacement,
    commands,
    emptyLibraries,
    firstBuild,
    changedLibrary,
    largePayload,
  ],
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
        snapshots: [{ ...base.snapshots[0]!, libraries: { 'tsc.js': [0] } }],
      }),
    },
    {
      name: firstBuild,
      enters: [firstBuild],
      build: (base: History): History => ({ ...base, stale: null }),
    },
    {
      name: changedLibrary,
      enters: [changedLibrary],
      build: (base: History): History => ({
        ...base,
        snapshots: [
          { ...base.snapshots[0]!, libraries: { 'lib.d.ts': [0] } },
          { ...base.snapshots[0]!, libraries: { 'lib.d.ts': [255] } },
        ],
      }),
    },
    {
      name: largePayload,
      enters: [largePayload],
      build: (base: History): History => ({
        ...base,
        snapshots: [
          {
            ...base.snapshots[0]!,
            compiler: [
              ...base.snapshots[0]!.compiler.slice(0, 55),
              0,
              1,
              2,
              3,
              4,
              5,
              6,
              7,
              8,
            ],
          },
        ],
      }),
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
    ...(snapshots.some((current) =>
      Object.keys(current.libraries).every((name) => !isLibrary(name)),
    )
      ? [emptyLibraries]
      : []),
    ...(stale === null ? [firstBuild] : []),
    ...(snapshots.some(
      (current, index) =>
        index > 0 &&
        Object.entries(current.libraries).some(
          ([name, content]) =>
            isLibrary(name) &&
            name in snapshots[index - 1]!.libraries &&
            JSON.stringify(content) !==
              JSON.stringify(snapshots[index - 1]!.libraries[name]),
        ),
    )
      ? [changedLibrary]
      : []),
    ...(snapshots.some((current) => current.compiler.length > 8)
      ? [largePayload]
      : []),
  ]
}

oracleProperty({
  id: `build.compiler-contents`,
  owns: [`compiler-package.ts`],
  law: {
    statement: `For every valid compiler installation and rebuild sequence, packaging preserves the bytes of every required compiler, standard-library declaration and notice.`,
    authority,
    limits: `Selected entries are readable regular files and output directories are writable and independent. One to three builds, at most six library-directory files, each file zero to 64 bytes; filesystem names are portable. Non-declaration directories are ignored.`,
  },
  histories: campaigns,
  timeout: 5_000,
  model: expectedPackages,
  driver: drivePackages,
  reached: reachedPackages,
  check: (_plan, trace, expected) => {
    for (const [index, files] of expected.entries())
      for (const [file, content] of Object.entries(files)) {
        const seen = trace[index]?.value as { files?: Files } | undefined
        const verdict = differs(
          `package ${index}`,
          `compiler contents`,
          seen?.files?.[file],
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
          value: {
            ...(row.value as { files: Files }),
            files: {
              ...(row.value as { files: Files }).files,
              'lib/typescript.cjs': [42],
            },
          },
        })),
    },
  ],
})

oracleProperty({
  id: `build.compiler-replacement`,
  owns: [`compiler-package.ts`],
  law: {
    statement: `For every valid compiler installation and rebuild sequence, the output contains exactly the current required files and their lib/ directory, with no extra directories, files, package manifest or compiler commands.`,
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
      const seen = trace[index]?.value as
        { files?: Files; directories?: Array<string> } | undefined
      const verdict = differs(
        `package ${index}`,
        `compiler replacement`,
        seen?.directories
          ? [...seen.directories, ...Object.keys(seen.files ?? {})].sort()
          : undefined,
        [`lib/`, ...Object.keys(files)].sort(),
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
          value: {
            ...(row.value as { files: Files }),
            files: {
              ...(row.value as { files: Files }).files,
              'bin/tsc': [42],
            },
          },
        })),
    },
  ],
})

// Each file has one completion boundary. This enumerated receiving history
// runs last, after every generated campaign, construction and calibration.
// The observed clock spans the whole file, so several individually fast
// units cannot silently exceed the aggregate budget. No delay is used to
// test the deadline: the calibration supplies a late cumulative observation.
oracleProperty<History, string>({
  id: `build.compiler-file-budget`,
  owns: [`compiler-package.ts`],
  law: {
    statement: `For every completed normal compiler-packaging oracle file, dependency loading and collection through the final packaging check finish within 20000 ms on Windows and 5000 ms elsewhere in total.`,
    authority,
    limits: `This file's feedback loop, not the complete mutation sweep. Wall-clock load is part of the observation; a slow run must fail instead of silently passing.`,
  },
  histories: {
    enumerated: [
      {
        stale: null,
        snapshots: [
          {
            compiler: [1],
            license: [2],
            notice: [3],
            libraries: { 'lib.d.ts': [4] },
            directories: [],
          },
        ],
      },
    ],
  },
  timeout: 5_000,
  model: () => withinFileBudget,
  driver: (plan, observe) => {
    drivePackages(plan, observe)
    observe(
      `file budget`,
      performance.now() - fileStarted <= fileBudget
        ? withinFileBudget
        : `over ${fileBudget} ms`,
    )
  },
  check: (_plan, trace, expected) =>
    differs(
      `file budget`,
      `file budget`,
      trace.find((row) => row.checkpoint === `file budget`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `three individually fast units exceed the cumulative budget`,
      history: { enumerated: 0 },
      law: `file budget`,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `file budget`
            ? {
                ...row,
                value: `over ${fileBudget} ms: ${Array.from({ length: 3 }, () => fileBudget * 0.4).reduce((sum, duration) => sum + duration, 0)} ms cumulative`,
              }
            : row,
        ),
    },
  ],
})
