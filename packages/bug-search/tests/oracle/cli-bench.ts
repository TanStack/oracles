/**
 * The bench the CLI oracles run their commands on (`cli.oracle.property.test.ts`
 * and `cli-cache.oracle.property.test.ts`): a git repo, its manifest beside a
 * broken one, a key, oracle folders, and `main` called as a user calls it.
 *
 * The repo: a start where `clamp` is right; the cutoff, where it is wrong well
 * below and well above the range; a commit that fixes the upper side; a
 * commit that changes only the docs; and the key's fix of the lower side
 * (B1). B1's placebo pair (upper fix, docs) changes no behavior; the pair
 * (cutoff, upper fix) holds a real flip. B2's fix is not in the clone. A
 * second repo, `held`, is the same library in the test split. The oracle file holds three
 * laws (below the range, above it, the value) and appends a line to a log each
 * time a run loads it, so a check sees which jobs ran.
 */
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from '../../src/cli.ts'

/**
 * One command's bound: a command that never ends is an error the law rejects. A command's own work takes seconds, so
 * load never decides; a scenario has no total bound beyond its commands' (the property's timeout is only a backstop).
 */
export const COMMAND_MS = 60_000
/** The vitest timeout of a CLI scenario: past every command's bound, so it never decides a run. */
export const SCENARIO_TIMEOUT_MS = 40 * COMMAND_MS

const git = (cwd: string, ...a: Array<string>) =>
  execFileSync(
    `git`,
    [
      `-c`,
      `core.hooksPath=/dev/null`,
      `-c`,
      `user.name=t`,
      `-c`,
      `user.email=t@x`,
      ...a,
    ],
    {
      cwd,
      encoding: `utf8`,
      // Fixed dates: the same commits, so the same shas, on every run.
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: `2024-01-01T00:00:00Z`,
        GIT_COMMITTER_DATE: `2024-01-01T00:00:00Z`,
      },
    },
  ).trim()

const RIGHT = `Math.min(hi, Math.max(lo, x))`
const CLAMP = {
  right: `export const clamp = (x, lo, hi) => ${RIGHT}\n`,
  both: `export const clamp = (x, lo, hi) => (x > hi + 5 ? hi - 1 : x < lo - 5 ? lo + 1 : ${RIGHT})\n`,
  low: `export const clamp = (x, lo, hi) => (x < lo - 5 ? lo + 1 : ${RIGHT})\n`,
}
const oracleText = (loads: string) =>
  [
    `import { appendFileSync } from 'node:fs'`,
    `import fc from 'fast-check'`,
    `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
    `import { clamp } from '../src/clamp.mjs'`,
    `appendFileSync(${JSON.stringify(loads)}, 'load\\n')`,
    `const histories = { arbitrary: fc.record({ x: fc.integer({ min: -20, max: 20 }), lo: fc.integer({ min: -10, max: 0 }), hi: fc.integer({ min: 0, max: 10 }) }), runs: 40, fixedSeeds: [7] }`,
    `const law = (id, when) => oracleProperty({`,
    `  id,`,
    `  law: { statement: id, authority: 'probe', limits: 'integers' },`,
    `  histories,`,
    `  model: ({ x, lo, hi }) => ${RIGHT},`,
    `  driver: ({ x, lo, hi }, observe) => { observe('value', clamp(x, lo, hi)) },`,
    `  check: (h, trace, owed) => (when(h) ? differs('value', 'value', trace[0]?.value, owed) : undefined) ?? pass,`,
    `})`,
    `law('lib.clamp.low', (h) => h.x < h.lo)`,
    `law('lib.clamp.high', (h) => h.x > h.hi)`,
    `law('lib.clamp.value', () => true)`,
    ``,
  ].join(`\n`)
/** The stand-in `pnpm` on PATH: `install --mode=fresh` writes the marker and hangs; `--mode=tree` does so only in a tree with hang.txt (a tree's node_modules links to the read-only snapshot's: it writes a folder of its own), and exits 0 elsewhere. The command is then a lone pnpm install, as the pnpm-hang rule asks. */
export const FAKE_PNPM = [
  `#!/bin/sh`,
  `mode=fresh`,
  `for a in "$@"; do case $a in --mode=*) mode=\${a#--mode=};; esac; done`,
  `if [ "$mode" = tree ]; then [ -e hang.txt ] || exit 0; rm -f node_modules; fi`,
  `mkdir -p node_modules && echo x > node_modules/.modules.yaml`,
  `exec sleep 30`,
  ``,
].join(`\n`)
// The marker is the stand-in's first step, so it is written well inside the 1 s limit even under load.
const PNPM_HANG = `pnpm install --mode=fresh`
// Only the tree of B1's fix (the one commit with hang.txt) hangs, so one tree build waits out the limit.
const PNPM_TREE_HANG = `pnpm install --mode=tree`
/** The warnings a pnpm stand-in gives, as the commands print them. */
export const WARNED = {
  setup: `lib: setup: warning: pnpm did not exit within 1s`,
  tree: `: warning: pnpm did not exit within 1s`,
}

// The key's repro: exit 1 when the bug is present, 0 when it is fixed.
const REPRO = `const { clamp } = await import(process.argv[2] + '/src/clamp.mjs')\nif (clamp(-6, 0, 0) !== 0) { console.log('BUG: clamp(-6, 0, 0) is not 0'); process.exit(1) }\n`

export type Run = { code: number; out: Array<string>; loads: number }
export type Observe = (checkpoint: string, value: unknown) => void

export interface Bench {
  root: string
  cache: string
  keyFile: string
  /** The key: B1, the lower fix, and B2, whose fix is not in the clone. */
  key: string
  cutoff: string
  upper: string
  /** The commit that changes only the docs: B1's fix^. */
  docs: string
  /** B1's fix. */
  fix: string
  /** The oracle folder, and its one file. */
  oracle: string
  oracleFile: string
  /** The log the oracle files append to when a run loads them. */
  loads: string
  /** Runs the command line's entry with the bench's folders: its output lines (stdout and stderr) and exit code. */
  call: (args: Array<string>, withDirs?: boolean) => Promise<Run>
  /** How many run records the cache keeps for the repo. */
  records: () => number
  /** When a batch last started (the scratch folder's change time), or 0. */
  batched: () => number
  /** `prefix lib --oracle <oracle> ...` */
  prefix: (...args: Array<string>) => Promise<Run>
}

function make(
  root: string,
  stop: { now: boolean; running: Promise<unknown> },
): Bench {
  const lib = join(root, `lib-src`)
  mkdirSync(join(lib, `src`), { recursive: true })
  git(root, `init`, `-q`, `-b`, `main`, lib)
  writeFileSync(join(lib, `package.json`), `{"type":"module"}`)
  const commit = (
    code: string,
    message: string,
    file = join(lib, `src`, `clamp.mjs`),
  ) => {
    writeFileSync(file, code)
    git(lib, `add`, `-A`)
    git(lib, `commit`, `-q`, `-m`, message)
    return git(lib, `rev-parse`, `HEAD`)
  }
  commit(CLAMP.right, `start`)
  const cutoff = commit(CLAMP.both, `clamp by offsets`)
  const upper = commit(CLAMP.low, `fix clamp above the range`)
  const docs = commit(
    `clamp limits x to [lo, hi]\n`,
    `docs`,
    join(lib, `README.md`),
  )
  writeFileSync(join(lib, `hang.txt`), `the tree whose setup hangs\n`)
  const fix = commit(CLAMP.right, `fix clamp below the range`)
  const benchDir = join(root, `bench`)
  mkdirSync(join(benchDir, `lib`), { recursive: true })
  writeFileSync(
    join(benchDir, `lib`, `manifest.json`),
    JSON.stringify({
      name: `lib`,
      url: lib,
      cutoff,
      split: `train`,
      kind: `math`,
      area: `clamp`,
      hint: `import src/clamp.mjs`,
      tsx: false,
      // pnpm stand-ins that write their marker and do not exit: each warns, through the command's own output.
      setup: [PNPM_HANG],
      treeSetup: [PNPM_TREE_HANG],
      setupTimeoutSec: 1,
    }),
  )
  // A held-out repo (split test) of the same library, with no setup: `--quiet` is refused for it.
  mkdirSync(join(benchDir, `held`), { recursive: true })
  writeFileSync(
    join(benchDir, `held`, `manifest.json`),
    JSON.stringify({
      name: `held`,
      url: lib,
      cutoff,
      split: `test`,
      kind: `math`,
      area: `clamp`,
      hint: `import src/clamp.mjs`,
      tsx: false,
      setup: [],
    }),
  )
  // A repo whose manifest is broken (a misspelled field): naming it fails with its error; the good repo still works.
  mkdirSync(join(benchDir, `bad`), { recursive: true })
  writeFileSync(
    join(benchDir, `bad`, `manifest.json`),
    JSON.stringify({
      name: `bad`,
      url: lib,
      cutoff,
      split: `train`,
      kind: `x`,
      area: `x`,
      hint: `x`,
      tsx: false,
      setup: [],
      weakk: [],
    }),
  )
  const keys = join(root, `keys`)
  mkdirSync(join(keys, `lib`, `key`, `repro`), { recursive: true })
  const keyFile = join(keys, `lib`, `key`, `ANSWER-KEY.md`)
  const key = `# key\n\nB1 | clamp is wrong well below the range | clamp(-6, 0, 0) is 1 | ${fix.slice(0, 8)} | 2024\nB2 | a bug whose fix is not in this clone | x | abcdef12 | 2024\n`
  writeFileSync(keyFile, key)
  writeFileSync(join(keys, `lib`, `key`, `repro`, `B1.mjs`), REPRO)
  mkdirSync(join(keys, `held`, `key`, `repro`), { recursive: true })
  writeFileSync(join(keys, `held`, `key`, `ANSWER-KEY.md`), key)
  writeFileSync(join(keys, `held`, `key`, `repro`, `B1.mjs`), REPRO)
  const loads = join(root, `loads.log`)
  const oracle = join(root, `oracle`)
  mkdirSync(join(oracle, `test`), { recursive: true })
  const oracleFile = join(oracle, `test`, `clamp.oracle.property.test.ts`)
  writeFileSync(oracleFile, oracleText(loads))
  const cache = join(root, `cache`)
  const dirs = [`--bench`, benchDir, `--keys`, keys, `--cache`, cache]
  const loaded = () =>
    existsSync(loads)
      ? readFileSync(loads, `utf8`).split(`\n`).filter(Boolean).length
      : 0
  const call = async (args: Array<string>, withDirs = true): Promise<Run> => {
    // A stopped scenario starts no more commands: its fixture is about to go.
    if (stop.now) throw new Error(`the scenario is stopped`)
    let text = ``
    const sink = { write: (t: string) => (text += t) }
    const before = loaded()
    const sys: Parameters<typeof run>[1] = { stdout: sink, stderr: sink }
    const command = run(withDirs ? [...args, ...dirs] : args, sys)
    stop.running = command
    await Promise.race([
      command,
      new Promise((_, reject) =>
        AbortSignal.timeout(COMMAND_MS).addEventListener(`abort`, () =>
          reject(
            new Error(
              `the command "${args[0]}" passed its ${COMMAND_MS / 1000} s bound`,
            ),
          ),
        ),
      ),
    ])
    const code = typeof sys.exitCode === `number` ? sys.exitCode : -1
    const out = text.split(root).join(`<root>`).split(`\n`)
    if (out.at(-1) === ``) out.pop()
    return { code, out, loads: loaded() - before }
  }
  const runs = join(cache, `prefix`, `lib`, `runs`)
  return {
    root,
    cache,
    keyFile,
    key,
    cutoff,
    upper,
    docs,
    fix,
    oracle,
    oracleFile,
    loads,
    call,
    records: () => (existsSync(runs) ? readdirSync(runs).length : 0),
    batched: () =>
      existsSync(join(cache, `prefix`, `scratch`))
        ? statSync(join(cache, `prefix`, `scratch`)).mtimeMs
        : 0,
    prefix: (...a) => call([`prefix`, `lib`, `--oracle`, oracle, ...a]),
  }
}

/** Builds a bench in a fresh folder, runs the scenario (each command within its bound), and removes the folder. */
export async function withBench(
  observe: Observe,
  scenario: (b: Bench) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), `bug-search-cli-`))
  // The stand-in pnpm is first on PATH for the scenario's setup commands.
  const bin = join(root, `pnpm-bin`)
  mkdirSync(bin)
  writeFileSync(join(bin, `pnpm`), FAKE_PNPM, { mode: 0o755 })
  const savedPath = process.env.PATH
  process.env.PATH = `${bin}:${savedPath ?? ``}`
  const stop = { now: false, running: Promise.resolve() as Promise<unknown> }
  try {
    await scenario(make(root, stop))
  } catch (e) {
    observe(`threw`, e instanceof Error ? `${e.name}: ${e.message}` : String(e))
  } finally {
    // The scenario stops before its fixture is removed: no new command, and a command still running (one that passed
    // its bound) ends first, within one more bound.
    stop.now = true
    await Promise.race([
      stop.running.catch(() => undefined),
      new Promise((done) =>
        AbortSignal.timeout(COMMAND_MS).addEventListener(`abort`, done),
      ),
    ])
    process.env.PATH = savedPath
    execFileSync(`chmod`, [`-R`, `u+w`, root])
    rmSync(root, { recursive: true, force: true })
  }
}

/** The report's lines: each bug's line up to its key text, the counts, the placebo line and the unusable bugs. */
export const report = (r: Pick<Run, `out`> | undefined): Array<string> =>
  (r?.out ?? [])
    .filter((l) =>
      /^(B\d+\t|oracle catches |caught |placebo: |unusable )/.test(l),
    )
    .map((l) => l.split(`\t`).slice(0, 3).join(`\t`))

export const has = (r: Pick<Run, `out`> | undefined, text: string): boolean =>
  r?.out.some((l) => l.includes(text)) ?? false
