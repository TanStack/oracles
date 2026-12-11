/**
 * # The guarded replay oracle
 *
 * A failing campaign unit prints a replay line, and `oracle-replay` runs it.
 * This oracle writes a small package, runs it under real Vitest in child
 * processes, and runs each printed line through the shell it was printed
 * for, the way an author pastes it. The laws (maintainer decisions,
 * 2026-12-10: a law's id is unique within its file, not across the
 * repository; the replay finds the config that includes the file; an author
 * picks an id and nothing else):
 *
 * - `address`: a failing unit's `Replay:` line sets the replay variables to
 *   the failure's own seed and path, the property, and the random unit of the
 *   unit's name, then runs the package's bin through the package manager that
 *   ran the tests (`pnpm exec oracle-replay` under pnpm, `yarn run
 *   oracle-replay` under yarn, and `npx --no -- oracle-replay` otherwise:
 *   never a download, with every argument passed on) with the unit's test
 *   file, relative to the repository's root, and the unit's `-t` pattern.
 *   Every other failure prints a `Rerun:` line of the same form without the
 *   replay variables: an enumerated history, a fixed history, and a
 *   fixed-seed unit, each with its own `-t` pattern.
 * - `reproduce`: run as printed from any directory of the repository where
 *   the package manager finds the package's bin (a project that depends on
 *   `@tanstack/oracles`), the line runs that
 *   law's counterexample: the replay fails with the same counterexample and
 *   exits nonzero. It finds the config by itself: the nearest Vitest config
 *   file, from the test file's directory up, that includes the file, whatever
 *   its name (`oracle-x.vitest.config.mjs` too), before a root config that
 *   Vitest's own discovery would find. A test file outside the current
 *   directory is found the same way.
 * - `witness`: `oracle-replay` exits 0 only when the run recorded a
 *   completed run of the replayed property, seed and path, in the named
 *   file, which passed, and Vitest exited 0. A witness that differs in any
 *   one of these, or names no file, counts for nothing, so a run that
 *   recorded no matching witness exits nonzero and says it never ran, also
 *   when Vitest exited 0. A plain test in the file that the line's `-t`
 *   leaves out does not run; one that runs and fails makes the replay fail.
 * - `rerun`: a line without replay variables runs the tests that its
 *   pattern selects in its file, and exits 0 only when at least one ran, none
 *   failed, and Vitest exited 0. A pattern that selects no test of the file
 *   never ran, also when another file that the path matches holds the test,
 *   and a selected test that fails fails the rerun.
 * - `prefix`: it reads the replay variables under the prefix that the line
 *   sets. When two prefixes have replay variables, it refuses and asks for
 *   `--env-prefix`, which selects one.
 * - `options`: a Vitest option before the file passes through; one whose
 *   value can name a file (`--exclude`, `--dir`, `--reporter` and the like)
 *   takes the word after it, so its value is never the file, and a boolean
 *   option (`--no-isolate`) takes nothing; `--dir`, `--root`
 *   and `--project` apply to the config search too; `--config` names the config and skips the search; `--help`
 *   prints the usage; a file that no config includes is refused with a
 *   message that names `--config`.
 * - `path`: a file whose path from the repository's root starts with `-` is
 *   printed as `./-…`, so the command reads it as the file and not as an
 *   option.
 * - `unique id`: two `oracleProperty` registrations with one id in one file
 *   fail that file's load, with an error that names the id; one id in two
 *   files loads in both, with Vitest's isolation on or off.
 * - `cleanup`: a replay stopped by SIGTERM leaves no scratch directory
 *   (POSIX; on Windows a kill ends the process without a handler).
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const packageDirectory = realpathSync(join(here, `..`))
const vitest = join(
  dirname(createRequire(import.meta.url).resolve(`vitest/package.json`)),
  `vitest.mjs`,
)
const bin = join(packageDirectory, `oracle-replay/index.mjs`)
const source = join(packageDirectory, `src/index.ts`)
const windows = process.platform === `win32`
// The repository's root: the nearest directory with a `.git` entry.
const repositoryRoot = (() => {
  for (let dir = packageDirectory; ; dir = dirname(dir)) {
    if (existsSync(join(dir, `.git`))) return dir
    if (dirname(dir) === dir)
      throw new Error(`no repository above ${packageDirectory}`)
  }
})()

// A law whose model owes twice the drawn value while the driver observes
// twice it plus one above 40, or for no value.
const law = (id: string, broken: boolean) => `
oracleProperty({
  id: ${JSON.stringify(id)},
  law: {
    statement: 'The observed value is twice the drawn value.',
    authority: 'the guarded replay oracle',
    limits: 'one integer per history',
  },
  owns: ['src/none.ts'],
  histories: { arbitrary: fc.integer({ min: 0, max: 100 }), runs: 30, fixedSeeds: [1] },
  model: (n) => n * 2,
  driver: (n, observe) => observe('doubled', ${broken ? `n > 40 ? n * 2 + 1 : n * 2` : `n * 2`}),
  check: (n, observations, expected) =>
    differs('doubled', 'doubled', observations[0]?.value, expected) ?? pass,
})
`
// An enumerated law over three cases, of which case 2 fails when broken.
const cases = (id: string, broken: boolean) => `
oracleProperty({
  id: ${JSON.stringify(id)},
  law: {
    statement: 'The observed value is twice the case.',
    authority: 'the guarded replay oracle',
    limits: 'three cases',
  },
  owns: ['src/none.ts'],
  histories: [1, 2, 3],
  label: (n) => 'case ' + n,
  model: (n) => n * 2,
  driver: (n, observe) => observe('doubled', ${broken ? `n === 2 ? 5 : n * 2` : `n * 2`}),
  check: (n, observations, expected) =>
    differs('doubled', 'doubled', observations[0]?.value, expected) ?? pass,
})
`
const spec = (...parts: ReadonlyArray<string>) =>
  [
    `import fc from 'fast-check'`,
    `import { test as plainTest } from 'vitest'`,
    `import { differs, oracleProperty, pass } from ${JSON.stringify(source)}`,
    ...parts,
  ].join(`\n`)
// A plain test that always fails, in the same file as a law.
const plainFailure = `plainTest('a plain test that fails', () => { throw new Error('plain failure') })`

let fixture: string
const write = (path: string, text: string) => {
  mkdirSync(dirname(join(fixture, path)), { recursive: true })
  writeFileSync(join(fixture, path), text)
}
const broken = `pkg/tests/broken,case.oracle.test.ts`
const fixed = `pkg/tests/fixed.oracle.test.ts`
const forged = `pkg/tests/forged.oracle.test.ts`
const config = `pkg/oracle-fixture.vitest.config.mjs`

beforeAll(() => {
  // Inside the package, so the fixture resolves fast-check and Vitest. The
  // package's config has a name that is not Vitest's default, and a decoy
  // config that includes nothing sorts before it.
  fixture = realpathSync(
    mkdtempSync(join(packageDirectory, `.oracle-replay-fixture-`)),
  )
  write(`package.json`, `{ "name": "fixture", "private": true }\n`)
  // A root config that includes the package's oracle files without the
  // package's setup, as a repository's root config can: Vitest's own
  // discovery from the root finds it, and a replay under it never runs the
  // law, since nothing configures the prefix.
  write(
    `vitest.config.mjs`,
    `export default { test: { include: ['pkg/tests/**/*.oracle.test.ts'] } }\n`,
  )
  const shims = join(fixture, `node_modules/.bin`)
  mkdirSync(shims, { recursive: true })
  writeFileSync(
    join(shims, `oracle-replay`),
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(bin)} "$@"\n`,
    { mode: 0o755 },
  )
  writeFileSync(
    join(shims, `oracle-replay.cmd`),
    `@"${process.execPath}" "${bin}" %*\r\n`,
  )
  write(
    `pkg/setup.ts`,
    `import { configureOracles } from ${JSON.stringify(source)}\nconfigureOracles({ envPrefix: 'FIXTURE_ORACLE' })\n`,
  )
  write(
    `pkg/vitest.a.config.mjs`,
    `export default { test: { include: ['nothing/**/*.test.ts'] } }\n`,
  )
  write(
    config,
    [
      `import { dirname, join } from 'node:path'`,
      `import { fileURLToPath } from 'node:url'`,
      `const root = dirname(fileURLToPath(import.meta.url))`,
      `export default { root, test: { include: ['tests/**/*.oracle.test.ts'], setupFiles: [join(root, 'setup.ts')] } }`,
    ].join(`\n`),
  )
  write(broken, spec(law(`fixture.doubles`, true)))
  write(`pkg/tests/cases.oracle.test.ts`, spec(cases(`fixture.cases`, true)))
  // A file whose path `gone.oracle.test.ts` also matches, which holds the
  // passing case that the named file no longer holds.
  write(`pkg/tests/gone.oracle.test.ts`, spec(cases(`fixture.renamed`, false)))
  write(
    `pkg/tests/gone.oracle.test.ts.d/gone.oracle.test.ts`,
    spec(cases(`fixture.cases`, false)),
  )
  write(
    `pkg/tests/cases-fixed.oracle.test.ts`,
    spec(cases(`fixture.cases`, false)),
  )
  write(fixed, spec(law(`fixture.doubles`, false), plainFailure))
  // A file the path `renamed.oracle.test.ts` matches as a substring, which
  // registers the id that the named file does not.
  write(`pkg/tests/renamed.oracle.test.ts`, spec(law(`fixture.other`, false)))
  write(
    `pkg/tests/renamed.oracle.test.ts.d/renamed.oracle.test.ts`,
    spec(law(`fixture.doubles`, false)),
  )
  write(
    `pkg/tests/duplicate.oracle.test.ts`,
    spec(law(`fixture.twice`, false), law(`fixture.twice`, false)),
  )
  // A test under the replayed unit's name that writes witnesses which each
  // differ from a matching one in one field, and passes.
  write(
    forged,
    [
      `import { appendFileSync } from 'node:fs'`,
      `import { fileURLToPath } from 'node:url'`,
      `import { describe, test } from 'vitest'`,
      `describe('fixture.doubles', () => test('random seed: generated', () => {`,
      `  const channel = process.env.FIXTURE_ORACLE_REPLAY_WITNESS`,
      `  if (channel === undefined) return`,
      `  const property = process.env.FIXTURE_ORACLE_PROPERTY`,
      `  const seed = Number(process.env.FIXTURE_ORACLE_SEED)`,
      `  const path = process.env.FIXTURE_ORACLE_PATH`,
      `  const file = fileURLToPath(import.meta.url)`,
      `  const base = { property, seed, path, numRuns: 5, failed: false, file }`,
      `  const { file: _, ...noFile } = base`,
      `  for (const witness of [`,
      `    { ...base, property: property + '.other' },`,
      `    { ...base, seed: seed + 1 },`,
      `    { ...base, path: path + ':0' },`,
      `    { ...base, numRuns: 0 },`,
      `    { ...base, file: file + '.other' },`,
      `    noFile,`,
      `  ]) appendFileSync(channel, JSON.stringify(witness) + '\\n')`,
      `}))`,
    ].join(`\n`),
  )
  write(`pkg/tests/stray/stray.test.mjs`, `export {}\n`)
  // A config whose include holds only names, so only `--dir` brings a file
  // into its scope.
  write(
    `dirpkg/vitest.config.mjs`,
    [
      `import { dirname, join } from 'node:path'`,
      `import { fileURLToPath } from 'node:url'`,
      `const root = dirname(fileURLToPath(import.meta.url))`,
      `export default { root, test: { include: ['*.oracle.test.ts'], setupFiles: [join(root, '../pkg/setup.ts')] } }`,
    ].join(`\n`),
  )
  write(
    `dirpkg/specs/fixed.oracle.test.ts`,
    spec(law(`fixture.doubles`, false)),
  )
  mkdirSync(join(fixture, `elsewhere`), { recursive: true })
})

afterAll(() => {
  rmSync(fixture, { recursive: true, force: true })
})

// The environment of a child: none of this process's oracle variables.
const childEnv = (extra: Record<string, string> = {}) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(
      // GITHUB_ACTIONS turns on Vitest's annotation reporter, which prints
      // each failure again with its line breaks encoded.
      // A package manager's user agent is set per run: Windows reads names
      // in any case, so every spelling of it goes.
      ([key]) =>
        !/ORACLE/.test(key) &&
        !key.startsWith(`VITEST`) &&
        key !== `GITHUB_ACTIONS` &&
        !/^npm_config_user_agent$/i.test(key),
    ),
  ),
  ...extra,
})

// The package manager that runs the fixture's tests, as npm and pnpm tell a
// child process (`npm_config_user_agent`).
const PNPM = `pnpm/11.1.0 npm/? node/v24.0.0 darwin arm64`
const NPM = `npm/11.0.0 node/v24.0.0 darwin arm64 workspaces/false`
const runVitest = (
  files: ReadonlyArray<string>,
  extra: ReadonlyArray<string> = [],
  agent = PNPM,
) =>
  spawnSync(
    process.execPath,
    [
      vitest,
      `run`,
      `--config`,
      config,
      `--coverage.enabled=false`,
      `--typecheck.enabled=false`,
      ...extra,
      ...files,
    ],
    {
      cwd: fixture,
      env: childEnv({ FIXTURE_ORACLE_SEED: `7`, npm_config_user_agent: agent }),
      encoding: `utf8`,
      timeout: 120_000,
    },
  )

// A printed line, run by the shell it was printed for, from a directory of
// the fixture.
const runLine = (line: string, from = ``) =>
  spawnSync(
    windows ? `powershell.exe` : `/bin/sh`,
    // `powershell.exe -Command` exits 1 for any failing native command; the
    // command's own status is $LASTEXITCODE.
    windows
      ? [
          `-NoProfile`,
          `-ExecutionPolicy`,
          `Bypass`,
          `-Command`,
          `${line}; exit $LASTEXITCODE`,
        ]
      : [`-c`, line],
    {
      cwd: join(fixture, from),
      env: childEnv(),
      encoding: `utf8`,
      timeout: 240_000,
    },
  )
const textOf = (run: { stdout: string; stderr: string }) =>
  stripVTControlCharacters(`${run.stdout}\n${run.stderr}`)
// The rerun line that a failure prints for the test whose name holds `name`.
const rerunLineOf = (output: string, name: string) => {
  const label = windows
    ? /^\s*Rerun \(PowerShell\): (.*)$/gm
    : /^\s*Rerun: (.*)$/gm
  const line = [...output.matchAll(label)]
    .map((match) => match[1]!)
    .find((found) => found.includes(name) && !/_SEED=/.test(found))
  if (line === undefined)
    throw new Error(`no Rerun line for ${name} in:\n${output.slice(-4000)}`)
  return line
}

// The words of the line after `oracle-replay`, as its shell reads them.
const wordsAfterCommand = (line: string) => {
  const words: Array<string> = []
  let word: string | undefined
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === `'`) {
      word ??= ``
      for (i++; i < line.length; i++) {
        if (line[i] === `'`) {
          if (windows && line[i + 1] === `'`) {
            word += `'`
            i++
            continue
          }
          break
        }
        word += line[i]
      }
    } else if (/\s/.test(c)) {
      if (word !== undefined) words.push(word)
      word = undefined
    } else word = (word ?? ``) + c
  }
  if (word !== undefined) words.push(word)
  return words.slice(words.indexOf(`oracle-replay`) + 1)
}
// The value a line sets for a variable, as its shell reads it.
const variableOf = (line: string, name: string) => {
  const match = windows
    ? new RegExp(`\\$env:${name}='((?:[^']|'')*)';`).exec(line)
    : new RegExp(`(?:^| )${name}=('(?:[^']|'\\\\'')*'|\\S*)`).exec(line)
  if (!match) return undefined
  const value = match[1]!
  return windows
    ? value.replaceAll(`''`, `'`)
    : value.startsWith(`'`)
      ? value.slice(1, -1).replaceAll(`'\\''`, `'`)
      : value
}
// The line with one variable set to another value.
const withVariable = (line: string, name: string, value: string) =>
  windows
    ? line.replace(
        new RegExp(`\\$env:${name}='(?:[^']|'')*';`),
        `$env:${name}='${value}';`,
      )
    : line.replace(
        new RegExp(`(^| )${name}=('(?:[^']|'\\\\'')*'|\\S*)`),
        `$1${name}='${value}'`,
      )
// A fixture file as a line names it: relative to the repository's root, in
// the platform's separators.
const native = (file: string) =>
  relative(repositoryRoot, join(fixture, file))
    .split(/[\\/]/)
    .join(windows ? `\\` : `/`)
const quoted = (file: string) =>
  /^[\w./\\:-]+$/.test(file) ? file : `'${file}'`
// The line with its file argument, as printed, replaced by another file.
const withFile = (line: string, file: string) => {
  const printed = / oracle-replay ('(?:[^']|'\\''|'')*'|\S+) /.exec(line)
  if (!printed) throw new Error(`no file argument in: ${line}`)
  return line.replace(printed[0], ` oracle-replay ${quoted(native(file))} `)
}
const withArgs = (line: string, args: string) =>
  line.replace(` oracle-replay `, ` oracle-replay ${args} `)

describe(`oracle-replay`, () => {
  let line: string
  let failure: string

  beforeAll(() => {
    const run = runVitest([broken])
    expect(run.status).not.toBe(0)
    failure = textOf(run)
    const found = (
      windows ? /^\s*Replay \(PowerShell\): (.*)$/m : /^\s*Replay: (.*)$/m
    ).exec(failure)?.[1]
    if (found === undefined)
      throw new Error(`no Replay line in:\n${failure.slice(-4000)}`)
    line = found
  }, 180_000)

  it(`address: the line sets the failure's seed, path, property and unit, and names pnpm exec oracle-replay, the file and the pattern`, () => {
    const block = failure.slice(0, failure.indexOf(line))
    const last = [...block.matchAll(/seed: (-?\d+), path: "([\d:]+)"/g)].at(-1)
    expect(last, failure).toBeDefined()
    expect(variableOf(line, `FIXTURE_ORACLE_SEED`)).toBe(last![1])
    expect(variableOf(line, `FIXTURE_ORACLE_PATH`)).toBe(last![2])
    expect(variableOf(line, `FIXTURE_ORACLE_PROPERTY`)).toBe(`fixture.doubles`)
    expect(variableOf(line, `FIXTURE_ORACLE_UNIT`)).toBe(
      `random seed: generated`,
    )
    expect(line).toContain(` pnpm exec oracle-replay `)
    expect(wordsAfterCommand(line)).toEqual([
      native(broken),
      `-t`,
      `^fixture\\.doubles(?: | > )random seed: generated$`,
    ])
  })

  it(`address: under npm, the line runs npx --no -- oracle-replay, which reproduces as printed`, () => {
    const run = runVitest([broken], [], NPM)
    const npmLine = (
      windows ? /^\s*Replay \(PowerShell\): (.*)$/m : /^\s*Replay: (.*)$/m
    ).exec(textOf(run))?.[1]
    expect(npmLine, textOf(run)).toBeDefined()
    // PowerShell's form quotes the `--`, which Windows PowerShell 5.1 drops.
    expect(npmLine).toContain(
      windows ? ` npx --no '--' oracle-replay ` : ` npx --no -- oracle-replay `,
    )
    const replay = runLine(npmLine!)
    expect(replay.status, textOf(replay)).not.toBe(0)
    expect(textOf(replay)).toMatch(
      /oracle-replay: property failed: fixture\.doubles/,
    )
  }, 240_000)

  it(`reproduce: run as printed, it fails with the same counterexample`, () => {
    const replay = runLine(line)
    const output = textOf(replay)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(/oracle-replay: property failed: fixture\.doubles/)
    const counterexample = /Counterexample: (.*)/.exec(failure)?.[1]
    expect(counterexample, failure).toBeDefined()
    expect(output).toContain(`Counterexample: ${counterexample}`)
  }, 240_000)

  it(`reproduce: the line runs the same from other directories of the repository`, () => {
    // npm finds the bin from any directory of the fixture's project; pnpm
    // would need the fixture to be one of its workspace's packages.
    const run = runVitest([broken], [], NPM)
    const npmLine = (
      windows ? /^\s*Replay \(PowerShell\): (.*)$/m : /^\s*Replay: (.*)$/m
    ).exec(textOf(run))?.[1]
    expect(npmLine, textOf(run)).toBeDefined()
    for (const from of [
      join(fixture, `elsewhere`),
      join(fixture, `pkg/tests`),
    ]) {
      const replay = runLine(withFile(npmLine!, fixed), relative(fixture, from))
      const output = textOf(replay)
      expect(replay.status, output).toBe(0)
      expect(output).toMatch(/oracle-replay: passed: fixture\.doubles/)
    }
  }, 240_000)

  it(`witness: a replay of the fixed law passes, and the file's plain failing test does not run`, () => {
    const replay = runLine(withFile(line, fixed))
    const output = textOf(replay)
    expect(replay.status, output).toBe(0)
    expect(output).toMatch(/oracle-replay: passed: fixture\.doubles/)
  }, 240_000)

  it(`witness: a pattern that also runs the plain failing test fails the replay`, () => {
    const pattern = `^(?:fixture\\.doubles(?: | > )random seed: generated|a plain test that fails)$`
    const replay = runLine(
      withFile(line, fixed).replace(/ -t '.*'$/, () => ` -t '${pattern}'`),
    )
    const output = textOf(replay)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(
      /oracle-replay: ran fixture\.doubles .* but Vitest exited/,
    )
  }, 240_000)

  it(`witness: witnesses that differ in one field, or name no file, never ran, though Vitest passed`, () => {
    const replay = runLine(withFile(line, forged))
    const output = textOf(replay)
    expect(output).toMatch(/Tests\s+1 passed/)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(/oracle-replay: never ran: fixture\.doubles/)
  }, 240_000)

  it(`witness: an id the file does not register never ran, though another matched file runs it`, () => {
    const replay = runLine(withFile(line, `pkg/tests/renamed.oracle.test.ts`))
    const output = textOf(replay)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(/oracle-replay: never ran: fixture\.doubles/)
  }, 240_000)

  it(`witness: a mistyped id, with the line's pattern kept, never ran`, () => {
    const replay = runLine(
      withVariable(
        withFile(line, fixed),
        `FIXTURE_ORACLE_PROPERTY`,
        `fixture.dubles`,
      ),
    )
    const output = textOf(replay)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(/oracle-replay: never ran: fixture\.dubles/)
  }, 240_000)

  it(`prefix: a second prefix with replay variables is refused, and --env-prefix selects one`, () => {
    const other = windows
      ? `$env:OTHER_ORACLE_SEED='1'; $env:OTHER_ORACLE_PATH='0'; $env:OTHER_ORACLE_PROPERTY='x'; `
      : `OTHER_ORACLE_SEED=1 OTHER_ORACLE_PATH=0 OTHER_ORACLE_PROPERTY=x `
    const ambiguous = runLine(other + withFile(line, fixed))
    expect(ambiguous.status, textOf(ambiguous)).toBe(2)
    expect(textOf(ambiguous)).toMatch(/--env-prefix/)
    const chosen = runLine(
      other + withArgs(withFile(line, fixed), `--env-prefix FIXTURE_ORACLE`),
    )
    expect(chosen.status, textOf(chosen)).toBe(0)
  }, 240_000)

  it(`options: a Vitest option with its value before the file passes through`, () => {
    const replay = runLine(
      withArgs(withFile(line, fixed), `--reporter verbose`),
    )
    const output = textOf(replay)
    expect(replay.status, output).toBe(0)
    expect(output).toMatch(/oracle-replay: passed: fixture\.doubles/)
  }, 240_000)

  it(`options: an option's value that names another test file is not the file`, () => {
    const replay = runLine(
      withArgs(
        withFile(line, fixed),
        `--exclude ${quoted(native(`pkg/tests/renamed.oracle.test.ts.d/renamed.oracle.test.ts`))}`,
      ),
    )
    const output = textOf(replay)
    expect(replay.status, output).toBe(0)
    expect(output).toMatch(
      /oracle-replay: passed: fixture\.doubles in .*fixed\.oracle\.test\.ts/,
    )
  }, 240_000)

  it(`options: a boolean option before the file takes nothing`, () => {
    const replay = runLine(withArgs(withFile(line, fixed), `--no-isolate`))
    const output = textOf(replay)
    expect(replay.status, output).toBe(0)
    expect(output).toMatch(/oracle-replay: passed: fixture\.doubles/)
  }, 240_000)

  it(`options: --dir applies to the config search`, () => {
    const specs = join(fixture, `dirpkg`, `specs`)
    const replay = runLine(
      `${withFile(line, `dirpkg/specs/fixed.oracle.test.ts`)} --dir '${specs}'`,
    )
    const output = textOf(replay)
    expect(replay.status, output).toBe(0)
    expect(output).toMatch(/oracle-replay: passed: fixture\.doubles/)
  }, 240_000)

  it(`path: a file whose path from the repository's root starts with - is printed as ./-…, and runs`, () => {
    const top = mkdtempSync(join(repositoryRoot, `-oracle-replay-fixture-`))
    try {
      const fastCheck = createRequire(
        join(packageDirectory, `package.json`),
      ).resolve(`fast-check`)
      writeFileSync(
        join(top, `vitest.config.mjs`),
        [
          `import { dirname, join } from 'node:path'`,
          `import { fileURLToPath } from 'node:url'`,
          `const root = dirname(fileURLToPath(import.meta.url))`,
          `export default { root, test: { include: ['*.oracle.test.ts'], setupFiles: [${JSON.stringify(join(fixture, `pkg/setup.ts`))}] } }`,
        ].join(`\n`),
      )
      writeFileSync(
        join(top, `broken.oracle.test.ts`),
        spec(law(`fixture.doubles`, true)).replace(
          `import fc from 'fast-check'`,
          `import fc from ${JSON.stringify(fastCheck)}`,
        ),
      )
      const run = spawnSync(
        process.execPath,
        [
          vitest,
          `run`,
          `--config`,
          join(top, `vitest.config.mjs`),
          `--coverage.enabled=false`,
          `--typecheck.enabled=false`,
          join(top, `broken.oracle.test.ts`),
        ],
        {
          cwd: fixture,
          env: childEnv({
            FIXTURE_ORACLE_SEED: `7`,
            npm_config_user_agent: PNPM,
          }),
          encoding: `utf8`,
          timeout: 120_000,
        },
      )
      const printed = (
        windows ? /^\s*Replay \(PowerShell\): (.*)$/m : /^\s*Replay: (.*)$/m
      ).exec(textOf(run))?.[1]
      expect(printed, textOf(run)).toBeDefined()
      expect(wordsAfterCommand(printed!)[0]).toMatch(
        /^\.[\\/]-oracle-replay-fixture-/,
      )
      const replay = runLine(printed!)
      expect(replay.status, textOf(replay)).not.toBe(0)
      expect(textOf(replay)).toMatch(
        /oracle-replay: property failed: fixture\.doubles/,
      )
    } finally {
      rmSync(top, { recursive: true, force: true })
    }
  }, 240_000)

  it(`options: --config names the config and skips the search`, () => {
    const replay = runLine(
      withArgs(
        withFile(line, fixed),
        `--config ${windows ? `pkg\\vitest.a.config.mjs` : `pkg/vitest.a.config.mjs`}`,
      ),
    )
    const output = textOf(replay)
    expect(replay.status, output).not.toBe(0)
    expect(output).toMatch(/oracle-replay: never ran: fixture\.doubles/)
  }, 240_000)

  it(`options: --help prints the usage`, () => {
    const run = spawnSync(process.execPath, [bin, `--help`], {
      encoding: `utf8`,
    })
    expect(run.status).toBe(0)
    expect(run.stdout).toMatch(/^Usage: /)
  })

  it(`options: a file that no config includes is refused, naming --config`, () => {
    const replay = runLine(withFile(line, `pkg/tests/stray/stray.test.mjs`))
    const output = textOf(replay)
    expect(replay.status, output).toBe(2)
    expect(output).toMatch(/no Vitest config includes [\s\S]*--config/)
  }, 240_000)

  it(`unique id: two laws of one id in one file fail its load, naming the id, with isolation on or off`, () => {
    for (const extra of [[], [`--no-isolate`]]) {
      const run = runVitest([`pkg/tests/duplicate.oracle.test.ts`], extra)
      const output = textOf(run)
      expect(run.status, output).not.toBe(0)
      expect(output).toMatch(
        /oracleProperty fixture\.twice: another oracleProperty in this file has this id/,
      )
    }
  }, 240_000)

  it(`unique id: one id in two files loads in both, with isolation on or off`, () => {
    for (const extra of [[], [`--no-isolate`]]) {
      const run = runVitest(
        [fixed, `pkg/tests/renamed.oracle.test.ts.d/renamed.oracle.test.ts`],
        [...extra, `-t`, `^fixture\\.doubles(?: | > )determinism`],
      )
      const output = textOf(run)
      expect(output).not.toMatch(/another oracleProperty in this file/)
      expect(output).toMatch(/Test Files\s+2 passed/)
    }
  }, 240_000)

  it(`address: a fixed-seed unit's rerun line has the same form, without replay variables`, () => {
    const rerun = rerunLineOf(failure, `fixed seed 1`)
    expect(rerun).toMatch(/^pnpm exec oracle-replay /)
    expect(wordsAfterCommand(rerun)).toEqual([
      native(broken),
      `-t`,
      `^fixture\\.doubles(?: | > )fixed seed 1: generated$`,
    ])
    const replay = runLine(rerun)
    expect(replay.status, textOf(replay)).not.toBe(0)
    expect(textOf(replay)).toMatch(/oracle-replay: failed: /)
  }, 240_000)

  it(`rerun: an enumerated history's failure prints a rerun line, which fails as printed and passes once fixed`, () => {
    const run = runVitest([`pkg/tests/cases.oracle.test.ts`])
    const output = textOf(run)
    expect(run.status, output).not.toBe(0)
    const rerun = rerunLineOf(output, `case 2`)
    expect(rerun).toMatch(/^pnpm exec oracle-replay /)
    expect(wordsAfterCommand(rerun).slice(0, 2)).toEqual([
      native(`pkg/tests/cases.oracle.test.ts`),
      `-t`,
    ])
    const failed = runLine(rerun)
    expect(failed.status, textOf(failed)).not.toBe(0)
    expect(textOf(failed)).toMatch(/oracle-replay: failed: /)
    const passed = runLine(
      withFile(rerun, `pkg/tests/cases-fixed.oracle.test.ts`),
    )
    expect(passed.status, textOf(passed)).toBe(0)
    expect(textOf(passed)).toMatch(/oracle-replay: passed: 1 test/)
  }, 240_000)

  it(`rerun: a test that only another matched file holds never ran`, () => {
    const run = runVitest([`pkg/tests/cases.oracle.test.ts`])
    const rerun = withFile(
      rerunLineOf(textOf(run), `case 2`),
      `pkg/tests/gone.oracle.test.ts`,
    )
    const replay = runLine(rerun)
    expect(replay.status, textOf(replay)).not.toBe(0)
    expect(textOf(replay)).toMatch(/oracle-replay: never ran: /)
  }, 240_000)

  it(`rerun: a pattern that selects no test of the file never ran`, () => {
    const run = runVitest([`pkg/tests/cases.oracle.test.ts`])
    const rerun = rerunLineOf(textOf(run), `case 2`).replace(/case 2/, `case 9`)
    const replay = runLine(rerun)
    expect(replay.status, textOf(replay)).not.toBe(0)
    expect(textOf(replay)).toMatch(/oracle-replay: never ran: /)
  }, 240_000)

  it(`cleanup: a replay stopped by SIGTERM leaves no scratch directory`, async () => {
    const scratch = join(fixture, `tmp`)
    mkdirSync(scratch, { recursive: true })
    const child = spawn(
      process.execPath,
      [bin, ...wordsAfterCommand(withFile(line, fixed))],
      {
        cwd: fixture,
        env: childEnv({
          TMPDIR: scratch,
          TMP: scratch,
          TEMP: scratch,
          FIXTURE_ORACLE_SEED: variableOf(line, `FIXTURE_ORACLE_SEED`)!,
          FIXTURE_ORACLE_PATH: variableOf(line, `FIXTURE_ORACLE_PATH`)!,
          FIXTURE_ORACLE_PROPERTY: `fixture.doubles`,
        }),
        stdio: `ignore`,
      },
    )
    const made = () =>
      readdirSync(scratch).filter((name) => name.startsWith(`oracle-replay-`))
    for (let i = 0; i < 400 && made().length === 0; i++)
      await new Promise((resolve) => setTimeout(resolve, 25))
    expect(made().length).toBe(1)
    child.kill(`SIGTERM`)
    await new Promise((resolve) => child.on(`exit`, resolve))
    // On Windows a kill ends the process without running its handler.
    expect(windows || made().length === 0, made().join(`, `)).toBe(true)
    expect(existsSync(scratch)).toBe(true)
  }, 240_000)
})
