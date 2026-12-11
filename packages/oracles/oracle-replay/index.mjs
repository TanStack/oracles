#!/usr/bin/env node
// oracle-replay: runs one printed replay line and judges whether it ran.
//
// A failing campaign unit prints
//
//   Replay: <P>_SEED=… <P>_PATH=… <P>_PROPERTY=… <P>_UNIT=… pnpm exec oracle-replay <file> -t '…'
//
// (or `npx --no --` or `yarn run` before `oracle-replay`: the package manager
// that ran the tests).
//
// Run as printed, from the directory the failing run started in, this runs
// that file's law at that seed and path under Vitest, with the framework's
// replay witness attached, and exits 0 only when the witness shows a
// completed, passing run of that property, seed and path in that file, and
// Vitest exited 0. A replay that ran nothing (a renamed or mistyped id, a law
// moved to another file, a filter that selects nothing, another config)
// exits nonzero and says so: it never looks like a pass. An id names one law
// in its file (maintainer decision, 2026-12-10), so a run of the same id in
// another file that the path also matches does not count.
//
// The Vitest config is found, not passed (maintainer decision, 2026-12-10):
// the nearest config file, from the test file's directory up, whose name
// has `vite.config` or `vitest.config` in it and that includes the file.
// Vitest's own discovery from the current directory is used only when no
// such file exists. `--config` names one and skips the search. Vitest runs
// from the config's directory, as a run of that config from its package
// does. The prefix of the replay variables is the one the line sets;
// `--env-prefix` names it when several are set.
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const usage = `Usage: <P>_SEED=<n> <P>_PATH=<path> <P>_PROPERTY=<id> [<P>_UNIT=<unit>] oracle-replay [--env-prefix <P>] [--config <file>] [vitest options] <test file> [vitest options]

Runs the replay line that a failing oracle unit prints, from the directory
that run started in, and exits 0 only when the run recorded a completed,
passing run of that property, seed and path in that file. The config is the
nearest Vitest config file, from the test file's directory up, that includes
the file; --config names another.`

const say = (line) => process.stdout.write(`oracle-replay: ${line}\n`)
// The scratch directory, once made, and the running Vitest, if any. A
// refusal, the end of the run, or a signal removes the directory.
let scratch
let child
const cleanUp = () => {
  if (scratch === undefined) return
  try {
    rmSync(scratch, { recursive: true, force: true })
  } catch (error) {
    process.stderr.write(
      `oracle-replay: could not remove ${scratch}: ${error?.message ?? error}\n`,
    )
  }
  scratch = undefined
}
const refuse = (message) => {
  cleanUp()
  process.stderr.write(`oracle-replay: ${message}\n`)
  process.exit(2)
}
for (const [signal, number] of [
  [`SIGHUP`, 1],
  [`SIGINT`, 2],
  [`SIGTERM`, 15],
])
  process.on(signal, () => {
    child?.kill(signal)
    cleanUp()
    process.exit(128 + number)
  })

const argv = process.argv.slice(2)
if (argv.includes(`--help`) || argv.includes(`-h`)) {
  process.stdout.write(`${usage}\n`)
  process.exit(0)
}
const cwd = process.cwd()
// A printed file is relative to the repository's root (the nearest
// directory with a `.git` entry); a file typed by hand may be relative to
// the current directory.
const root = (() => {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, `.git`))) return dir
    if (dirname(dir) === dir) return undefined
  }
})()
const locate = (at) => {
  for (const base of root === undefined ? [cwd] : [root, cwd]) {
    try {
      if (statSync(resolve(base, at)).isFile()) return resolve(base, at)
    } catch {
      // Not a file from this base.
    }
  }
  return undefined
}
const isFile = (at) => locate(at) !== undefined
// The Vitest options whose value can be a path.
const PATH_VALUED =
  /^(?:--exclude|--dir|--root|--reporter|--outputFile(?:\.\w+)?|--setupFiles|--globalSetup|--project|--workspace|--related|--changed|--coverage\.[\w.]+)$/
let prefix
let config
let file
const forwarded = []
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i]
  if (arg === `--env-prefix`) prefix = argv[++i]
  else if (arg.startsWith(`--env-prefix=`))
    prefix = arg.slice(`--env-prefix=`.length)
  else if (arg === `--config` || arg === `-c`) config = argv[++i]
  else if (arg.startsWith(`--config=`)) config = arg.slice(`--config=`.length)
  // A Vitest option whose value can name a file takes the word after it
  // (`--exclude <file>`, `--dir <dir>`, `--reporter <path>`), unless it holds
  // one (`--exclude=<file>`), so its value is never the test file. Other
  // options take nothing here: a boolean option (`--no-isolate`) must not
  // swallow the file, and a value such as `-t`'s pattern names no file, so it
  // travels on in place. The test file is the first word that names a file.
  else if (arg.startsWith(`-`)) {
    forwarded.push(arg)
    if (PATH_VALUED.test(arg) && i + 1 < argv.length) forwarded.push(argv[++i])
  } else if (file === undefined && isFile(arg)) file = arg
  else forwarded.push(arg)
}
// The options that decide which files a config includes, for the config
// search too, with their paths resolved here: Vitest runs from the config's
// directory.
const scope = []
for (let i = 0; i < forwarded.length; i++) {
  const match = /^(--dir|--root|--project)(?:=(.*))?$/.exec(forwarded[i])
  if (!match) continue
  const value = match[2] ?? forwarded[i + 1]
  if (value === undefined) continue
  const resolved = match[1] === `--project` ? value : resolve(cwd, value)
  scope.push(match[1], resolved)
  if (match[2] === undefined) forwarded[i + 1] = resolved
  else forwarded[i] = `${match[1]}=${resolved}`
}
if (file === undefined)
  refuse(`name an existing test file to replay\n\n${usage}`)

// A line with replay variables replays one counterexample; a line without
// them reruns the tests its pattern selects.
const hasReplayVariables = (candidate) =>
  process.env[`${candidate}_SEED`] !== undefined &&
  process.env[`${candidate}_PATH`] !== undefined &&
  process.env[`${candidate}_PROPERTY`] !== undefined
const replaying =
  prefix !== undefined ||
  Object.keys(process.env).some((key) => {
    const candidate = /^(.+)_PROPERTY$/.exec(key)?.[1]
    return candidate !== undefined && hasReplayVariables(candidate)
  })
// The prefix: the one named, or the one whose replay variables are set.
if (replaying && prefix === undefined) {
  const set = Object.keys(process.env)
    .map((key) => /^(.+)_PROPERTY$/.exec(key)?.[1])
    .filter(
      (candidate) =>
        candidate !== undefined &&
        process.env[`${candidate}_SEED`] !== undefined &&
        process.env[`${candidate}_PATH`] !== undefined,
    )
  if (set.length === 0)
    refuse(
      `set the replay variables that the Replay line names (<P>_SEED, <P>_PATH and <P>_PROPERTY)\n\n${usage}`,
    )
  if (set.length > 1)
    refuse(
      `replay variables are set under ${set.join(` and `)}: name one with --env-prefix`,
    )
  prefix = set[0]
}
const variable = (name) => process.env[`${prefix}_${name}`]
const property = replaying ? variable(`PROPERTY`) : undefined
const seedText = replaying ? variable(`SEED`) : undefined
const path = replaying ? variable(`PATH`) : undefined
if (
  replaying &&
  (property === undefined || seedText === undefined || path === undefined)
)
  refuse(`set ${prefix}_SEED, ${prefix}_PATH and ${prefix}_PROPERTY`)
if (replaying && !/^-?\d+$/.test(seedText))
  refuse(`${prefix}_SEED must be an integer, not ${JSON.stringify(seedText)}`)
const seed = Number(seedText)

const real = (at) => {
  try {
    return realpathSync(at)
  } catch {
    return resolve(at)
  }
}
const target = real(locate(file))

// The project's Vitest, or else the one this package depends on.
const vitestOf = () => {
  for (const from of [
    join(dirname(target), `noop.js`),
    join(cwd, `noop.js`),
    fileURLToPath(import.meta.url),
  ]) {
    try {
      const pkg = createRequire(from).resolve(`vitest/package.json`)
      return join(dirname(pkg), `vitest.mjs`)
    } catch {
      // Not resolvable from here.
    }
  }
  refuse(`Vitest is not installed where this replay runs`)
}
const vitest = vitestOf()

// The environment a Vitest child gets: the caller's, without a witness
// channel the caller may have set.
const childEnv = (extra = {}) => {
  const env = { ...process.env }
  delete env[`${prefix}_REPLAY_WITNESS`]
  delete env[`${prefix}_REPLAY_WITNESS_MODE`]
  return { ...env, ...extra }
}
const run = (args, options) =>
  new Promise((done, fail) => {
    child = spawn(process.execPath, [vitest, ...args], options)
    child.on(`error`, fail)
    child.on(`exit`, (code, signal) => {
      child = undefined
      done(code ?? (signal ? 1 : 0))
    })
  })
scratch = mkdtempSync(join(tmpdir(), `oracle-replay-`))

// Whether a config (undefined: Vitest's own discovery from cwd) includes the
// file. Vitest runs from the config's directory.
const dirOf = (candidate) =>
  candidate === undefined ? cwd : dirname(candidate)
const includes = async (candidate) => {
  const out = join(scratch, `list-${Math.random().toString(36).slice(2)}.json`)
  await run(
    [
      `list`,
      `--filesOnly`,
      `--json=${out}`,
      ...(candidate === undefined ? [] : [`--config`, candidate]),
      ...scope,
      target,
    ],
    { cwd: dirOf(candidate), env: childEnv(), stdio: `ignore` },
  )
  if (!existsSync(out)) return false
  try {
    const listed = JSON.parse(readFileSync(out, `utf8`))
    return listed.some((entry) => real(entry.file) === target)
  } catch {
    return false
  }
}
// The config files from the test file's directory up, nearest first; in one
// directory, Vitest's default names first.
const CONFIG = /(?:^|[.-])vite(?:st)?(?:[.-][\w-]+)*\.config\.[cm]?[jt]s$/
const DEFAULT = /^vite(?:st)?\.config\.[cm]?[jt]s$/
const candidates = () => {
  const found = []
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    let names = []
    try {
      names = readdirSync(dir).filter((name) => CONFIG.test(name))
    } catch {
      // An unreadable directory holds no config this replay can use.
    }
    names.sort(
      (a, b) =>
        Number(!DEFAULT.test(a)) - Number(!DEFAULT.test(b)) ||
        (a < b ? -1 : a > b ? 1 : 0),
    )
    found.push(...names.map((name) => join(dir, name)))
    if (dirname(dir) === dir) break
  }
  return found
}

let exitCode = 1
try {
  if (config === undefined) {
    const files = candidates()
    for (const candidate of files)
      if (await includes(candidate)) {
        config = candidate
        break
      }
    if (
      config === undefined &&
      (files.length > 0 || !(await includes(undefined)))
    )
      refuse(
        `no Vitest config includes ${file}: ${
          files.length > 0
            ? `none of ${files.map((at) => relative(cwd, at) || at).join(`, `)} does`
            : `no config file exists from its directory up, and Vitest's own discovery from ${cwd} leaves it out`
        }. Pass the config the failing run used with --config.`,
      )
  } else config = resolve(cwd, config)
  const using =
    config === undefined
      ? `Vitest's own discovery from ${cwd}`
      : relative(cwd, config) || config
  if (!replaying) {
    // A rerun: Vitest's own report says which tests of the file ran.
    const report = join(scratch, `report.json`)
    const status = await run(
      [
        `run`,
        ...(config === undefined ? [] : [`--config`, config]),
        `--reporter=default`,
        `--reporter=json`,
        `--outputFile.json=${report}`,
        ...forwarded,
        target,
      ],
      { cwd: dirOf(config), env: childEnv(), stdio: `inherit` },
    )
    const ran = []
    try {
      for (const result of JSON.parse(readFileSync(report, `utf8`))
        .testResults ?? [])
        if (real(result.name) === target)
          for (const test of result.assertionResults ?? [])
            if (test.status === `passed` || test.status === `failed`)
              ran.push(test)
    } catch {
      // No report: no test ran.
    }
    const failed = ran.filter((test) => test.status === `failed`)
    const where = relative(cwd, target) || target
    const count = `${ran.length} ${ran.length === 1 ? `test` : `tests`}`
    if (ran.length === 0) {
      say(
        `never ran: no test in ${where} matched the pattern, under ${using}, so the rerun proves nothing. Check the file and the -t pattern against the failure's Rerun line, and that the failing run used this config (pass its config with --config).`,
      )
      exitCode = status === 0 ? 1 : status
    } else if (failed.length > 0) {
      say(
        `failed: ${failed.length} of ${count} in ${where}: ${failed.map((test) => test.fullName).join(`; `)}`,
      )
      exitCode = status === 0 ? 1 : status
    } else if (status !== 0) {
      say(`ran ${count} in ${where}, but Vitest exited ${status}`)
      exitCode = status
    } else {
      say(`passed: ${count} in ${where}`)
      exitCode = 0
    }
  } else {
    const channel = join(scratch, `witness.jsonl`)
    // A synchronous property refuses the asynchronous witness before it runs,
    // so a first run that recorded nothing and failed runs again with the
    // synchronous witness.
    const attempt = async (mode) => {
      rmSync(channel, { force: true })
      const status = await run(
        [
          `run`,
          ...(config === undefined ? [] : [`--config`, config]),
          ...forwarded,
          target,
        ],
        {
          cwd: dirOf(config),
          env: childEnv({
            [`${prefix}_REPLAY_WITNESS`]: channel,
            [`${prefix}_REPLAY_WITNESS_MODE`]: mode,
          }),
          stdio: `inherit`,
        },
      )
      const witnesses = existsSync(channel)
        ? readFileSync(channel, `utf8`)
            .split(`\n`)
            .filter(Boolean)
            .map((line) => JSON.parse(line))
        : []
      return { status, witnesses }
    }
    let { status, witnesses } = await attempt(`async`)
    if (witnesses.length === 0 && status !== 0)
      ({ status, witnesses } = await attempt(`sync`))
    const reached = witnesses.filter(
      (witness) =>
        witness.property === property &&
        witness.seed === seed &&
        witness.path === path &&
        witness.numRuns > 0 &&
        witness.file !== undefined &&
        real(witness.file) === target,
    )
    const where = `${relative(cwd, target) || target}, seed ${seed}, path ${path}`
    if (reached.length === 0) {
      say(
        `never ran: ${property} in ${where}, under ${using}. No test recorded a run of this property at this seed and path in that file, so the replay proves nothing. Check that the id and the file are the failure's Replay line's, that the failing run used this config (pass its config with --config), and that the project configures the prefix ${prefix}.`,
      )
      exitCode = status === 0 ? 1 : status
    } else if (reached.some((witness) => witness.failed)) {
      say(`property failed: ${property} in ${where}`)
      exitCode = status === 0 ? 1 : status
    } else if (status !== 0) {
      say(`ran ${property} in ${where}, but Vitest exited ${status}`)
      exitCode = status
    } else {
      say(`passed: ${property} in ${where}`)
      exitCode = 0
    }
  }
} finally {
  cleanUp()
}
process.exit(exitCode)
