/**
 * This oracle owns the snapshot step's clone and its setup: `snapshotRepo`
 * makes `snap/` the archive of the cutoff, taken from a clone of the manifest
 * URL, and it finishes the snapshot only when every setup command passes its
 * limit. It owns `src/snapshot.ts#snapshotRepo` and the setup helpers in
 * `src/setup.ts` that decide a command's limit, its pnpm marker and its error.
 *
 * ```ts
 * snapshotRepo({ url: A, cutoff: a1 }) // → snap/ holds a1's files; the clone's origin is A
 * snapshotRepo({ url: B, cutoff: a1 }) // → after A: snap/ holds a1's files; the clone's origin is B
 * snapshotRepo({ setup: [`exit 3`] }) // → throws, naming `exit 3` and the limit; no snap.done.json
 * snapshotRepo({ setup: [`pnpm install`, writes its marker, then hangs] }) // → finished, with a warning
 * snapshotRepo(same inputs again) // → `up-to-date`, nothing changed; another cutoff → refused until force
 * snapshotRepo({ url: no repository }) // → throws, naming the clone and git's own error
 * ```
 *
 * The clone is the one place a snapshot's files come from, so a clone that
 * outlives its URL archives the right commit and still names the wrong
 * upstream: only the origin shows it. The limit is the other place a wrong
 * answer hides: a command that runs past its limit is either a failure or, for
 * a pnpm install that wrote its marker, a success, and the error must say which
 * command and which limit decided it.
 *
 * Laws. For every manifest repo, `snapshot` makes `snap/` the archive of its
 * cutoff from a clone of its manifest URL, fetching a cutoff the clone lacks,
 * and a URL change makes a new clone (clone). For every setup command that
 * fails or passes its limit, the snapshot is not finished, even one rebuilt
 * over a finished snapshot, and the error names the command and the limit; a
 * pnpm install that wrote its marker after it started counts as a success,
 * with a warning (setup). For every finished snapshot, the same inputs again
 * are up-to-date and change nothing; other inputs, or a setup that never
 * finished, are refused until --force (rebuild). Every failure names what
 * failed and carries the tool's own message (failure).
 *
 * How the oracle knows. Each history is a short list of snapshot runs against
 * small upstreams: A; B, which holds A's three commits and one more; and M, a
 * fresh clone of A that gains a commit on its branch, or on a ref that is no
 * branch, after a snapshot cloned it. The model knows each commit's files from the tables below, and that a
 * clone's origin is the URL it was given. A setup history names its commands by
 * kind, and the model reads each kind's outcome and limit from the same table.
 * Every hang uses a limit of 0.2 seconds, so a history that times out costs
 * about a fifth of a second. The upstreams are made once per process; each
 * history snapshots into a cache of its own.
 *
 * The marker rule (the command left it new or with another time, in the
 * start's own second or later) is judged on its own, over constructed times
 * (marker), since a real file's time cannot be placed in the start's own
 * second on demand.
 *
 * Limits: one file per commit, no packages installed.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { markerWritten } from '../../src/setup.ts'
import { checkSnapshotIntact, readSnapDone } from '../../src/seal.ts'
import { snapshotRepo } from '../../src/snapshot.ts'
import type { Repo } from '../../src/repos.ts'

const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
const NAME = `x`
const DATE = `2026-01-01T00:00:00Z`
const LIMIT = `0.2`

const git = (cwd: string, args: Array<string>): string =>
  execFileSync(
    `git`,
    [
      `-C`,
      cwd,
      `-c`,
      `core.hooksPath=/dev/null`,
      `-c`,
      `user.name=oracle`,
      `-c`,
      `user.email=oracle@invalid`,
      `-c`,
      `commit.gpgsign=false`,
      `-c`,
      `init.defaultBranch=main`,
      ...args,
    ],
    {
      encoding: `utf8`,
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: DATE,
        GIT_COMMITTER_DATE: DATE,
      },
    },
  ).trim()

/** The files of each commit the snapshots may use. `b3` exists only in B. */
const COMMITS: Record<string, Record<string, string>> = {
  a0: {
    'package.json': `{"name":"a","version":"0"}\n`,
    'src/index.txt': `zero\n`,
  },
  a1: {
    'package.json': `{"name":"a","version":"1"}\n`,
    'src/index.txt': `one\n`,
    'src/extra.txt': `extra\n`,
  },
  a2: {
    'package.json': `{"name":"a","version":"2"}\n`,
    'src/index.txt': `two\n`,
  },
  b3: {
    'package.json': `{"name":"b","version":"3"}\n`,
    'src/index.txt': `three\n`,
    'src/only-b.txt': `only b\n`,
  },
  // Commits that upstream M gains after a snapshot cloned it: a3 on its branch, k4 on a ref that is no branch.
  a3: {
    'package.json': `{"name":"a","version":"3"}\n`,
    'src/index.txt': `three of a\n`,
  },
  k4: {
    'package.json': `{"name":"a","version":"4"}\n`,
    'src/index.txt': `kept\n`,
  },
}

type Url = `A` | `B` | `M`

/** Upstream M: a fresh clone of A, which gains `a3` (on its branch) or `k4` (on refs/keep/k4) when a step needs it. */
function moving(
  root: string,
  a: string,
): { url: string; grow: (c: string) => string } {
  const m = join(root, `upstream-m`)
  git(root, [`clone`, `-q`, a, m])
  const head = git(m, [`rev-parse`, `HEAD`])
  const shas: Record<string, string> = {}
  return {
    url: m,
    grow: (c) => {
      if (shas[c]) return shas[c]
      if (c === `k4`) {
        git(m, [`checkout`, `-q`, `--detach`, head])
        shas[c] = commitTable(m, COMMITS.k4!, `k4`)
        git(m, [`update-ref`, `refs/keep/k4`, shas[c]])
        git(m, [`checkout`, `-q`, `main`])
      } else {
        git(m, [`checkout`, `-q`, `main`])
        git(m, [`reset`, `-q`, `--hard`, head])
        shas[c] = commitTable(m, COMMITS.a3!, `a3`)
      }
      return shas[c]
    },
  }
}

/** Replaces the working tree with `table` and commits it; returns the sha. */
function commitTable(
  dir: string,
  table: Record<string, string>,
  message: string,
): string {
  for (const name of readdirSync(dir))
    if (name !== `.git`)
      rmSync(join(dir, name), { recursive: true, force: true })
  for (const [path, content] of Object.entries(table)) {
    mkdirSync(join(dir, dirname(path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, [`add`, `-A`])
  git(dir, [`commit`, `-q`, `--allow-empty`, `-m`, message])
  return git(dir, [`rev-parse`, `HEAD`])
}

/** Upstream A holds a0, a1, a2; upstream B is a clone of A with b3 on top. */
function upstreams(root: string): {
  url: Record<`A` | `B`, string>
  sha: Record<string, string>
} {
  const a = join(root, `upstream-a`)
  mkdirSync(a)
  git(a, [`init`, `-q`])
  const sha: Record<string, string> = {}
  for (const c of [`a0`, `a1`, `a2`]) sha[c] = commitTable(a, COMMITS[c]!, c)
  const b = join(root, `upstream-b`)
  git(root, [`clone`, `-q`, a, b])
  sha.b3 = commitTable(b, COMMITS.b3!, `b3`)
  return { url: { A: a, B: b }, sha }
}

// The upstreams are inputs, the same in every history (fixed dates): made once per process, removed when it ends.
// A snapshot only clones and fetches from them.
let shared: (ReturnType<typeof upstreams> & { root: string }) | undefined
function upstreamsOnce(): ReturnType<typeof upstreams> & { root: string } {
  if (!shared) {
    const root = mkdtempSync(join(ensureScratch(), `upstreams-`))
    process.on(`exit`, () => release(root))
    shared = { root, ...upstreams(root) }
  }
  return shared
}

function repoFor(
  cache: string,
  url: string,
  cutoff: string,
  o: { setup?: Array<string>; setupTimeoutSec?: number } = {},
): Repo {
  const base = join(cache, `repos`, NAME)
  return {
    name: NAME,
    split: `train`,
    full: join(base, `full`),
    snap: join(base, `snap`),
    key: ``,
    keyReproDir: ``,
    tsx: false,
    kind: `k`,
    area: `a`,
    hint: ``,
    weak: [],
    contaminated: [],
    treeSetup: [],
    url,
    cutoff,
    setup: o.setup ?? [],
    ...(o.setupTimeoutSec !== undefined
      ? { setupTimeoutSec: o.setupTimeoutSec }
      : {}),
  }
}

const byPath = (x: [string, string], y: [string, string]) =>
  x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0

/** The files of a snapshot directory as sorted [path, content] pairs; a symlink reads as `link:<target>`. */
function listSnap(dir: string): Array<[string, string]> {
  const out: Array<[string, string]> = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      const rel = relative(dir, p).split(sep).join(`/`)
      if (e.isDirectory()) walk(p)
      else if (e.isSymbolicLink()) out.push([rel, `link:${readlinkSync(p)}`])
      else out.push([rel, readFileSync(p, `utf8`)])
    }
  }
  walk(dir)
  return out.sort(byPath)
}

function release(dir: string): void {
  // u+rx too: a setup can leave a folder that cannot be entered or read.
  execFileSync(`chmod`, [`-R`, `u+rwx`, dir])
  rmSync(dir, { recursive: true, force: true })
}

// ---------- clone ----------

interface CloneStep {
  url: Url
  cutoff: string
  force: boolean
}
interface ClonePlan {
  steps: Array<CloneStep>
}

/** One history per URL-change pattern; each is one run of `snapshotRepo` per step. */
const cloneHistories: Array<{
  name: string
  steps: Array<[Url, string, boolean]>
}> = [
  { name: `create from A`, steps: [[`A`, `a0`, false]] },
  {
    name: `repeat with the same inputs, not forced`,
    steps: [
      [`A`, `a1`, false],
      [`A`, `a1`, false],
    ],
  },
  {
    name: `URL change to a commit both URLs have`,
    steps: [
      [`A`, `a1`, false],
      [`B`, `a1`, false],
    ],
  },
  {
    name: `URL change to a commit only the new URL has`,
    steps: [
      [`A`, `a1`, false],
      [`B`, `b3`, false],
    ],
  },
  {
    name: `URL change back to A`,
    steps: [
      [`B`, `b3`, false],
      [`A`, `a2`, false],
    ],
  },
  {
    name: `alternating URLs`,
    steps: [
      [`B`, `a0`, false],
      [`A`, `a2`, false],
      [`B`, `a1`, false],
      [`A`, `a2`, false],
      [`B`, `b3`, false],
    ],
  },
  {
    name: `forced rebuild of one commit twice`,
    steps: [
      [`A`, `a2`, true],
      [`A`, `a2`, true],
    ],
  },
  {
    name: `B only, repeated`,
    steps: [
      [`B`, `b3`, false],
      [`B`, `b3`, false],
    ],
  },
  // The clone is kept (same URL) and lacks the new cutoff: a fetch brings it.
  {
    name: `a cutoff the URL gained since the clone`,
    steps: [
      [`M`, `a2`, false],
      [`M`, `a3`, false],
    ],
  },
  {
    name: `a cutoff on no branch of the URL`,
    steps: [
      [`M`, `a2`, false],
      [`M`, `k4`, false],
    ],
  },
]

const cloneStates = [
  `a URL change to a commit both URLs have`,
  `a URL change to a commit only the new URL has`,
  `a URL change back to A`,
  `a cutoff the clone lacks`,
  `a cutoff on no branch`,
]

const clonePlan = (h: {
  name: string
  steps: Array<[Url, string, boolean]>
}): ClonePlan => ({
  steps: h.steps.map(([url, cutoff, force], i) => {
    const prev = h.steps[i - 1]
    const changed =
      prev !== undefined && (prev[0] !== url || prev[1] !== cutoff)
    return { url, cutoff, force: force || changed }
  }),
})

const cloneReached = (p: ClonePlan): Array<string> => {
  const out: Array<string> = []
  p.steps.forEach((s, i) => {
    const prev = p.steps[i - 1]
    if (s.cutoff === `a3` || s.cutoff === `k4`)
      out.push(`a cutoff the clone lacks`)
    if (s.cutoff === `k4`) out.push(`a cutoff on no branch`)
    if (!prev || prev.url === s.url) return
    if (s.cutoff === `b3`)
      out.push(`a URL change to a commit only the new URL has`)
    else out.push(`a URL change to a commit both URLs have`)
    if (prev.url === `B` && s.url === `A`) out.push(`a URL change back to A`)
  })
  return out
}

/** The origin and files that a correct run leaves after step `i`. */
function expectedStep(
  s: CloneStep,
  urls: Record<string, string>,
): { origin: string; files: Array<[string, string]> } {
  return {
    origin: urls[s.url]!,
    files: Object.entries(COMMITS[s.cutoff]!).sort(byPath),
  }
}

oracleProperty({
  id: `bench-snapshot.clone`,
  law: {
    statement: `For every manifest repo, snapshot makes snap/ the archive of its cutoff from a clone of its manifest URL, and a URL change makes a new clone.`,
    authority: `README.md, Commands (\`snapshot NAME\` clones the manifest URL and archives the cutoff into snap/) and Runtime state (\`<cache>/repos/<name>/full\` is a full clone; \`snap\` is the cutoff).`,
    limits: `Three small upstreams; the third gains a commit on its branch, or on a ref that is no branch, after the first snapshot. The rebuild needs --force by the refusal rule (bench-snapshot.rebuild), so every history that changes its inputs forces it. Setup is empty here (see bench-snapshot.setup). Keeping the clone while its URL is unchanged is a fast path, held by the work bound.`,
  },
  owns: [`src/snapshot.ts#snapshotRepo`],
  // A clone kept while its URL is unchanged: cloning again does more work for the same snapshot.
  work: { ratio: 1 },
  histories: {
    enumerated: cloneHistories.map((h) => clonePlan(h)),
    states: cloneStates,
  },
  label: (p) =>
    p.steps.map((s) => `${s.url} ${s.cutoff}${s.force ? `!` : ``}`).join(` → `),
  model: (
    p,
    trace,
  ): Array<{ origin: string; files: Array<[string, string]> }> => {
    const urls = (trace.find((o) => o.checkpoint === `upstreams`)?.value ??
      {}) as Record<string, string>
    return p.steps.map((s) => expectedStep(s, urls))
  },
  reached: (p) => cloneReached(p),
  driver: async (p, observe) => {
    const root = mkdtempSync(join(ensureScratch(), `clone-`))
    try {
      const fx = upstreamsOnce()
      const m = moving(root, fx.url.A)
      const urls: Record<Url, string> = { ...fx.url, M: m.url }
      // Paths are observed relative to their roots, so two runs record the same trace.
      const here = (s: string) =>
        s.split(fx.root).join(`<upstreams>`).split(root).join(`<root>`)
      observe(`upstreams`, {
        A: here(urls.A),
        B: here(urls.B),
        M: here(urls.M),
      })
      const cache = join(root, `cache`)
      for (const [i, s] of p.steps.entries()) {
        const sha =
          s.url === `M` && (s.cutoff === `a3` || s.cutoff === `k4`)
            ? m.grow(s.cutoff)
            : fx.sha[s.cutoff]!
        const repo = repoFor(cache, urls[s.url], sha)
        try {
          await snapshotRepo(repo, { cache, force: s.force, log: () => {} })
          const base = join(cache, `repos`, NAME)
          observe(`step ${i}`, {
            origin: here(
              git(join(base, `full`), [`config`, `--get`, `remote.origin.url`]),
            ),
            files: listSnap(join(base, `snap`)),
          })
        } catch (e) {
          observe(`step ${i}`, { threw: (e as Error).message })
        }
      }
    } finally {
      release(root)
    }
  },
  check: (p, trace, expected) => {
    for (const [i, want] of expected.entries()) {
      const got = trace.find((o) => o.checkpoint === `step ${i}`)?.value
      const verdict = differs(`step ${i}`, `clone`, got, want)
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: `a clone whose origin is the other URL`,
      law: `clone`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `step 0`
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  origin: (
                    trace.find((t) => t.checkpoint === `upstreams`)!
                      .value as Record<string, string>
                  ).B,
                },
              }
            : o,
        ),
    },
    {
      name: `a snapshot holding another commit's files`,
      law: `clone`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `step 0`
            ? {
                ...o,
                value: {
                  ...(o.value as object),
                  files: Object.entries(COMMITS.b3!).sort(byPath),
                },
              }
            : o,
        ),
    },
  ],
})

// ---------- setup ----------

/** The stand-in `pnpm` (and `npm`): `--mode=<fresh|stale|none|done>` (fresh when absent) writes the marker (fresh, or dated 2010), or not, and hangs; `done` writes it and exits. Whatever its subcommand. */
const FAKE_PNPM = [
  `#!/bin/sh`,
  `mode=fresh`,
  `for a in "$@"; do case $a in --mode=*) mode=\${a#--mode=};; esac; done`,
  `mark() { mkdir -p node_modules && echo x > node_modules/.modules.yaml; }`,
  `case $mode in`,
  `  fresh) mark; exec sleep 30;;`,
  `  stale) mark && touch -t 201001010000 node_modules/.modules.yaml; exec sleep 30;;`,
  `  done) mark; exit 0;;`,
  `  *) exec sleep 30;;`,
  `esac`,
  ``,
].join(`\n`)

/** A setup command by kind: its text, and whether the model says it passes. */
const SETUP_CMD: Record<string, { text: string; passes: boolean }> = {
  ok: { text: `echo ok`, passes: true },
  exit: { text: `exit 3`, passes: false },
  hang: { text: `sleep 30`, passes: false },
  // A lone pnpm install, run by the stand-in `pnpm` on PATH (FAKE_PNPM): it writes its marker, or an old one, or
  // none, and then hangs; with --mode=done it writes its marker and exits.
  pnpmFresh: { text: `pnpm install --mode=fresh`, passes: true },
  pnpmStale: { text: `pnpm install --mode=stale`, passes: false },
  pnpmNone: { text: `pnpm install --mode=none`, passes: false },
  // `pnpm i` is a pnpm install too.
  pnpmI: { text: `pnpm i`, passes: true },
  // pnpm, but no install: its marker does not make a hang a success.
  pnpmRun: { text: `pnpm run --mode=fresh`, passes: false },
  // A lone install by another package manager.
  npmLone: { text: `npm install`, passes: false },
  // The install ends; the command then hangs in what comes after it: that is no pnpm install that did not exit.
  pnpmThenHang: {
    text: `pnpm install --mode=done && sleep 30`,
    passes: false,
  },
  // A command that only names pnpm install (the shell runs \`:\`), writes the marker and hangs.
  pnpmNamed: {
    text: `: pnpm install; mkdir -p node_modules && echo x > node_modules/.modules.yaml; sleep 30`,
    passes: false,
  },
  // A command that writes the pnpm marker and exits: a later pnpm install that never touches it is not done.
  marker: {
    text: `mkdir -p node_modules && echo x > node_modules/.modules.yaml`,
    passes: true,
  },
  // A command that passes but leaves a folder the seal cannot enter (installers' node_modules are sealed too).
  unsealable: {
    text: `mkdir -p node_modules/locked && chmod 000 node_modules/locked`,
    passes: true,
  },
  npmFresh: {
    text: `: npm install; mkdir -p node_modules && echo x > node_modules/.modules.yaml; sleep 30`,
    passes: false,
  },
}

interface SetupHistory {
  name: string
  /** First a snapshot whose setup passes, then this one forced over it. */
  over?: true
  /** Where the limit comes from: the manifest, the environment, both (the manifest wins), or the default. */
  limit: `manifest` | `env` | `both` | `default`
  commands: Array<keyof typeof SETUP_CMD>
}

const setupHistories: Array<SetupHistory> = [
  { name: `default limit, all pass`, limit: `default`, commands: [`ok`] },
  { name: `default limit, exit`, limit: `default`, commands: [`ok`, `exit`] },
  { name: `manifest limit, hang`, limit: `manifest`, commands: [`hang`] },
  {
    name: `manifest limit, pnpm marker then hang`,
    limit: `manifest`,
    commands: [`pnpmFresh`],
  },
  {
    name: `manifest limit, pnpm marker older than its start`,
    limit: `manifest`,
    commands: [`pnpmStale`],
  },
  {
    name: `manifest limit, pnpm hang without a marker`,
    limit: `manifest`,
    commands: [`pnpmNone`],
  },
  {
    name: `manifest limit, npm hang with a marker`,
    limit: `manifest`,
    commands: [`npmFresh`],
  },
  {
    name: `manifest limit, exit before a hang`,
    limit: `manifest`,
    commands: [`exit`, `hang`],
  },
  {
    name: `manifest limit, pnpm marker then exit`,
    limit: `manifest`,
    commands: [`pnpmFresh`, `exit`],
  },
  { name: `environment limit, hang`, limit: `env`, commands: [`hang`] },
  {
    name: `environment limit, pnpm marker then pass`,
    limit: `env`,
    commands: [`pnpmFresh`, `ok`],
  },
  { name: `manifest beats environment`, limit: `both`, commands: [`hang`] },
  {
    name: `manifest limit, two passes`,
    limit: `manifest`,
    commands: [`ok`, `ok`],
  },
  {
    name: `manifest limit, pnpm i writes its marker then hangs`,
    limit: `manifest`,
    commands: [`pnpmI`],
  },
  {
    name: `manifest limit, a pnpm command that is no install`,
    limit: `manifest`,
    commands: [`pnpmRun`],
  },
  {
    name: `manifest limit, a lone npm install with a marker`,
    limit: `manifest`,
    commands: [`npmLone`],
  },
  {
    name: `manifest limit, a hang after a pnpm install that ended`,
    limit: `manifest`,
    commands: [`pnpmThenHang`],
  },
  {
    name: `manifest limit, a command that only names pnpm install`,
    limit: `manifest`,
    commands: [`pnpmNamed`],
  },
  // The marker is an earlier command's: the pnpm install that times out after it never wrote it.
  {
    name: `manifest limit, pnpm hang after another command wrote the marker`,
    limit: `manifest`,
    commands: [`marker`, `pnpmNone`],
  },
  // Every command passes, but the seal cannot make the snapshot read-only: it is not finished.
  {
    name: `a setup the seal cannot finish`,
    limit: `manifest`,
    commands: [`unsealable`],
  },
  // A finished snapshot rebuilt with --force whose new setup fails: the old marker must not make it finished.
  {
    name: `a forced rebuild whose setup exits`,
    limit: `manifest`,
    commands: [`exit`],
    over: true,
  },
]

const setupStates = [
  `the default limit`,
  `a manifest limit`,
  `an environment limit`,
  `a command that passes its limit`,
  `a pnpm install that writes its marker and does not exit`,
  `a pnpm install whose marker is older than its start`,
  `a command that exits non-zero`,
  `a forced rebuild over a finished snapshot`,
  `a pnpm install whose marker an earlier command wrote`,
  `a seal that fails`,
  `a hang after a pnpm install`,
  `a command that only names pnpm install`,
]

// The stand-in pnpm is a script of its own: it gets a second to write its marker, so that a loaded machine does not
// decide the outcome; the shell stand-ins keep 0.2 seconds.
const usesPnpm = (h: SetupHistory) =>
  h.commands.some(
    (c) =>
      /^n?pnpm /.test(SETUP_CMD[c]!.text) ||
      SETUP_CMD[c]!.text.startsWith(`npm `),
  )
// A limit only a hang must reach is short; a history in which no command hangs gets 10 seconds, so a loaded machine
// cannot time out a command that is meant to pass.
const PASSES_AT_ONCE = new Set([`ok`, `exit`, `marker`, `unsealable`])
const limitOf = (h: SetupHistory): string =>
  h.limit === `default`
    ? `900`
    : h.commands.every((c) => PASSES_AT_ONCE.has(c))
      ? `10`
      : usesPnpm(h)
        ? `1`
        : LIMIT

function setupReached(h: SetupHistory): Array<string> {
  const out: Array<string> = []
  if (h.limit === `default`) out.push(`the default limit`)
  if (h.limit === `manifest` || h.limit === `both`) out.push(`a manifest limit`)
  if (h.limit === `env`) out.push(`an environment limit`)
  if (
    h.commands.some(
      (c) =>
        c === `hang` ||
        c === `pnpmFresh` ||
        c === `pnpmStale` ||
        c === `pnpmNone` ||
        c === `pnpmThenHang` ||
        c === `pnpmNamed` ||
        c === `pnpmI` ||
        c === `pnpmRun` ||
        c === `npmLone` ||
        c === `npmFresh`,
    )
  )
    out.push(`a command that passes its limit`)
  if (h.commands.includes(`pnpmFresh`) || h.commands.includes(`pnpmI`))
    out.push(`a pnpm install that writes its marker and does not exit`)
  if (h.commands.includes(`pnpmStale`))
    out.push(`a pnpm install whose marker is older than its start`)
  if (h.commands.includes(`exit`)) out.push(`a command that exits non-zero`)
  if (h.over) out.push(`a forced rebuild over a finished snapshot`)
  const pnpm = h.commands.findIndex((c) => c === `pnpmNone`)
  if (pnpm > 0 && h.commands.slice(0, pnpm).includes(`marker`))
    out.push(`a pnpm install whose marker an earlier command wrote`)
  if (h.commands.includes(`unsealable`)) out.push(`a seal that fails`)
  if (h.commands.includes(`pnpmThenHang`))
    out.push(`a hang after a pnpm install`)
  if (h.commands.includes(`pnpmNamed`))
    out.push(`a command that only names pnpm install`)
  return out
}

/** Whether `error` names the command and a limit of `limit` seconds. */
function namesLimit(
  error: string | null,
  command: string,
  limit: string,
): boolean {
  if (error === null || !error.includes(command)) return false
  const escaped = limit.replace(/\./g, `\\.`)
  return new RegExp(`(^|[^0-9.])${escaped}s(\\D|$)`).test(error)
}

oracleProperty({
  id: `bench-snapshot.setup`,
  law: {
    statement: `For every setup command that fails or passes its limit (setupTimeoutSec, else BUG_SEARCH_SETUP_TIMEOUT_SEC, else 900 seconds), the snapshot is not finished, even one rebuilt over a finished snapshot, and the error names the command and the limit; a command that is a lone pnpm install (pnpm with install or i, its flags, nothing else) and times out after it wrote node_modules/.modules.yaml (written after the command started) counts as a success, with a warning that names the limit; and a snapshot whose seal fails is not finished either, with an error that names the seal.`,
    authority: `README.md, Anti-stall controls (\`Setup time limits\`: a timed-out command fails the snapshot with a message that names the command and its limit; a pnpm install that wrote its marker and timed out is a success). Setup limits are read from the manifest, then the environment, then 900 seconds (Repos table, \`setupTimeoutSec\`). README.md, Runtime state and Sealed snapshots and trees: snap.done.json is written only after setup succeeds and holds the sealed digest; a finished snapshot is read-only.`,
    limits: `No package is installed: pnpm is a stand-in on PATH that writes the marker by hand, and the other commands are shell stand-ins. The limit is 0.2 seconds in a history that must time out, 1 second in one that runs the stand-in pnpm (so it writes its marker in time on a loaded machine), 10 seconds in one where no command hangs, and the default 900 where the default is judged. The failing seal is a folder its own owner cannot read, so a run as root cannot reach it.`,
  },
  owns: [
    `src/snapshot.ts#snapshotRepo`,
    `src/setup.ts#setupTimeoutSec`,
    `src/setup.ts#runSetupCommand`,
    `src/setup.ts#isPnpmInstall`,
    `src/setup.ts#markerWritten`,
    `src/setup.ts#setupFailure`,
  ],
  histories: { enumerated: setupHistories, states: setupStates },
  label: (h) => h.name,
  model: (h: SetupHistory) => {
    const failing = h.commands.findIndex((c) => !SETUP_CMD[c]!.passes)
    // A pnpm install that wrote its marker and did not exit warns, when the setup gets that far.
    const ran = failing < 0 ? h.commands : h.commands.slice(0, failing)
    const warned = ran.includes(`pnpmFresh`) || ran.includes(`pnpmI`)
    // A snapshot is finished only once sealed (README: the marker holds the sealed digest; a finished snapshot is
    // read-only): a seal that fails leaves it unfinished, with an error that names the seal.
    if (failing < 0 && h.commands.includes(`unsealable`))
      return { finished: false, names: true, warned, seal: true }
    if (failing < 0) return { finished: true, names: true, warned }
    return {
      finished: false,
      names: true,
      warned,
      failing: SETUP_CMD[h.commands[failing]!]!.text,
      limit: limitOf(h),
    }
  },
  reached: (h) => setupReached(h),
  driver: async (h, observe) => {
    const root = mkdtempSync(join(ensureScratch(), `setup-`))
    const saved = process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC
    const savedPath = process.env.PATH
    try {
      const bin = join(root, `bin`)
      mkdirSync(bin)
      writeFileSync(join(bin, `pnpm`), FAKE_PNPM, { mode: 0o755 })
      writeFileSync(join(bin, `npm`), FAKE_PNPM, { mode: 0o755 })
      process.env.PATH = `${bin}:${savedPath ?? ``}`
      if (h.limit === `env`)
        process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC = limitOf(h)
      else if (h.limit === `both`)
        process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC = `0.3`
      else delete process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC
      const fx = upstreamsOnce()
      const cache = join(root, `cache`)
      const timeout =
        h.limit === `manifest` || h.limit === `both`
          ? Number(limitOf(h))
          : undefined
      const repo = repoFor(cache, fx.url.A, fx.sha.a1!, {
        setup: h.commands.map((c) => SETUP_CMD[c]!.text),
        ...(timeout !== undefined ? { setupTimeoutSec: timeout } : {}),
      })
      const marker = join(cache, `repos`, NAME, `snap.done.json`)
      const logged: Array<string> = []
      if (h.over)
        await snapshotRepo(
          { ...repo, setup: [SETUP_CMD.ok!.text] },
          { cache, log: () => {} },
        )
      try {
        await snapshotRepo(repo, {
          cache,
          force: Boolean(h.over),
          log: (l) => logged.push(l),
        })
        observe(`outcome`, { finished: existsSync(marker), error: null })
      } catch (e) {
        observe(`outcome`, {
          finished: existsSync(marker),
          error: (e as Error).message,
        })
      }
      observe(
        `warned`,
        logged.some((l) =>
          String(l).includes(`pnpm did not exit within ${limitOf(h)}s`),
        ),
      )
    } finally {
      if (saved === undefined) delete process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC
      else process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC = saved
      process.env.PATH = savedPath
      release(root)
    }
  },
  check: (_h: SetupHistory, trace, expected) => {
    const got = trace.find((o) => o.checkpoint === `outcome`)?.value as
      { finished: boolean; error: string | null } | undefined
    if (!got) return differs(`outcome`, `setup`, undefined, expected) ?? pass
    // A finished snapshot came back with no error; a failed one names its command and limit, or the seal.
    const actual = {
      finished: got.finished,
      names: expected.finished
        ? got.error === null
        : expected.seal
          ? got.error !== null && got.error.includes(`${NAME}: the seal of`)
          : namesLimit(got.error, expected.failing!, expected.limit!),
    }
    return (
      differs(`outcome`, `setup`, actual, {
        finished: expected.finished,
        names: true,
      }) ??
      differs(
        `warned`,
        `setup`,
        trace.find((o) => o.checkpoint === `warned`)?.value,
        expected.warned,
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a pnpm install that wrote its marker counted as a failure`,
      law: `setup`,
      history: {
        enumerated: setupHistories.findIndex(
          (h) => h.name === `manifest limit, pnpm marker then hang`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `outcome`
            ? {
                ...o,
                value: { finished: false, error: `setup command failed` },
              }
            : o,
        ),
    },
    {
      name: `a timeout error that names no limit`,
      law: `setup`,
      history: {
        enumerated: setupHistories.findIndex(
          (h) => h.name === `manifest limit, hang`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `outcome`
            ? {
                ...o,
                value: {
                  finished: false,
                  error: `setup command timed out: sleep 30`,
                },
              }
            : o,
        ),
    },
  ],
})

// ---------- rebuild ----------

/** One run of `snapshot`: its inputs, whether it is forced, and whether the snapshot was made writable before it. */
interface RebuildStep {
  url?: `A` | `B`
  cutoff: `a1` | `a2`
  setup?: Array<string>
  force?: true
  writable?: true
  /** Live fixes on a1: one patch, a1's change to a2 (v1) or to a0 (v2). */
  live?: `v1` | `v2`
  /** The marker is cut off mid-write before this run (as a stopped process leaves it). */
  cut?: true
  /** The snapshot folder is removed before this run; its marker stays. */
  gone?: true
}
interface RebuildHistory {
  name: string
  steps: Array<RebuildStep>
}
const OK = `echo ok`
// A setup that fails after leaving a folder that cannot be entered: a forced rebuild must still remove it.
const LOCKED = `mkdir -p locked && touch locked/f && chmod 0600 locked && exit 3`
const rebuildHistories: Array<RebuildHistory> = [
  {
    name: `the same inputs again`,
    steps: [{ cutoff: `a1` }, { cutoff: `a1` }],
  },
  {
    name: `the same inputs after the snapshot was made writable`,
    steps: [{ cutoff: `a1` }, { cutoff: `a1`, writable: true }],
  },
  {
    name: `another cutoff, then forced`,
    steps: [{ cutoff: `a1` }, { cutoff: `a2` }, { cutoff: `a2`, force: true }],
  },
  {
    name: `another setup`,
    steps: [
      { cutoff: `a1`, setup: [OK] },
      { cutoff: `a1`, setup: [OK, OK] },
    ],
  },
  {
    name: `another url`,
    steps: [{ cutoff: `a1` }, { url: `B`, cutoff: `a1` }],
  },
  {
    name: `a setup that never finished, then forced`,
    steps: [
      { cutoff: `a1`, setup: [`exit 3`] },
      { cutoff: `a1`, setup: [OK] },
      { cutoff: `a1`, setup: [OK], force: true },
    ],
  },
  {
    name: `a folder that cannot be entered, then forced`,
    steps: [
      { cutoff: `a1`, setup: [LOCKED] },
      { cutoff: `a1`, setup: [OK], force: true },
    ],
  },
  // A refused run changes nothing of the clone: not its live fixes either.
  {
    name: `another setup with other live fixes`,
    steps: [
      { cutoff: `a1`, setup: [OK], live: `v1` },
      { cutoff: `a1`, setup: [OK, OK], live: `v2` },
    ],
  },
  // A marker that outlives its snapshot: the next run builds it again.
  {
    name: `a removed snapshot whose marker stays`,
    steps: [{ cutoff: `a1` }, { cutoff: `a1`, gone: true }],
  },
  {
    name: `a marker cut off mid-write, then forced`,
    steps: [
      { cutoff: `a1` },
      { cutoff: `a1`, cut: true },
      { cutoff: `a1`, force: true },
    ],
  },
]
const rebuildStates = [
  `the same inputs`,
  `a writable snapshot`,
  `other inputs`,
  `a setup that never finished`,
  `a forced rebuild`,
  `a refusal over a clone with live fixes`,
  `a marker cut off mid-write`,
  `a removed snapshot whose marker stays`,
]

const inputsOf = (s: RebuildStep) =>
  JSON.stringify([s.url ?? `A`, s.cutoff, s.setup ?? []])
type RebuildOutcome =
  | {
      status: `created` | `up-to-date`
      files: Array<[string, string]>
      writable: Array<string>
      untouched?: boolean
    }
  | {
      refused: `other inputs` | `unfinished`
      files: Array<[string, string]>
      /** A refused run leaves the clone as it was: its origin and its live fixes. */
      kept: true
    }
  | { failed: true }

/** Each step's outcome, from the inputs alone: the state is the inputs of the snapshot on disk and whether it finished. */
function rebuildExpected(h: RebuildHistory): Array<RebuildOutcome> {
  let on:
    | { inputs: string; finished: boolean; files: Array<[string, string]> }
    | undefined
  return h.steps.map((s) => {
    const files = Object.entries(COMMITS[s.cutoff]!).sort(byPath)
    const fails = (s.setup ?? []).some((c) => c.includes(`exit 3`))
    // A marker cut off mid-write holds no finished snapshot; a removed snapshot is no snapshot at all.
    if (on && s.cut) on = { ...on, finished: false }
    if (s.gone) on = undefined
    if (on && !s.force) {
      if (on.finished && on.inputs === inputsOf(s))
        return {
          status: `up-to-date`,
          files: on.files,
          writable: [],
          untouched: true,
        }
      return {
        refused: on.finished ? `other inputs` : `unfinished`,
        files: on.files,
        kept: true,
      }
    }
    on = { inputs: inputsOf(s), finished: !fails, files }
    return fails ? { failed: true } : { status: `created`, files, writable: [] }
  })
}

function rebuildReached(h: RebuildHistory): Array<string> {
  const out = new Set<string>()
  const exp = rebuildExpected(h)
  h.steps.forEach((s, i) => {
    const e = exp[i]!
    if (`status` in e && e.status === `up-to-date`) out.add(`the same inputs`)
    if (s.writable) out.add(`a writable snapshot`)
    if (`refused` in e)
      out.add(
        e.refused === `unfinished`
          ? `a setup that never finished`
          : `other inputs`,
      )
    if (s.force) out.add(`a forced rebuild`)
    if (`refused` in e && h.steps.slice(0, i).some((p) => p.live))
      out.add(`a refusal over a clone with live fixes`)
    if (s.cut) out.add(`a marker cut off mid-write`)
    if (s.gone) out.add(`a removed snapshot whose marker stays`)
  })
  return [...out]
}

/** The clone's origin and its live branch's commit, or none: what a refused run must leave as it was. */
function cloneState(full: string): string {
  if (!existsSync(full)) return `no clone`
  const out = (args: Array<string>) =>
    spawnSync(`git`, [`-C`, full, ...args], { encoding: `utf8` }).stdout.trim()
  return JSON.stringify([
    out([`config`, `--get`, `remote.origin.url`]),
    out([`rev-parse`, `--verify`, `-q`, `refs/heads/live`]),
  ])
}

/** The paths under `dir` that keep a write bit (symlinks aside). */
function writableIn(dir: string): Array<string> {
  const out: Array<string> = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isSymbolicLink()) continue
      if (statSync(p).mode & 0o222)
        out.push(relative(dir, p).split(sep).join(`/`))
      if (e.isDirectory()) walk(p)
    }
  }
  if (statSync(dir).mode & 0o222) out.push(`.`)
  walk(dir)
  return out.sort()
}

/** When each entry of the repo's cache folder last changed: equal before and after means the run touched nothing. */
function stamps(base: string): Array<[string, number]> {
  const out: Array<[string, number]> = []
  const walk = (d: string) => {
    out.push([relative(base, d), statSync(d).mtimeMs])
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory() && !e.isSymbolicLink()) walk(p)
      else out.push([relative(base, p), lstatSync(p).mtimeMs])
    }
  }
  walk(base)
  return out
}

oracleProperty({
  id: `bench-snapshot.rebuild`,
  law: {
    statement: `For every finished snapshot, snapshot with the same url, cutoff and setup reports up-to-date, changes nothing and leaves it read-only; with another url, cutoff or setup, or over a setup that never finished (a marker cut off mid-write included), it refuses, naming why, and leaves the clone as it was (its origin and its live fixes), until --force rebuilds it.`,
    authority: `README.md, Commands: snapshot prints \`<name>: up-to-date\` when the snapshot already matches its manifest, and a snapshot made from another url, cutoff or setup, or one whose setup never finished, is refused until --force rebuilds it. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the documented behaviors become laws.`,
    limits: `Upstreams A and B, cutoffs a1 and a2, setups of \`echo ok\` and \`exit 3\`, and one live patch on a1; the untouched check compares the modification times of the repo's cache folder before and after an up-to-date run.`,
  },
  owns: [`src/snapshot.ts#snapshotRepo`],
  histories: { enumerated: rebuildHistories, states: rebuildStates },
  label: (h) => h.name,
  model: (h: RebuildHistory) => rebuildExpected(h),
  reached: (h) => rebuildReached(h),
  driver: async (h, observe) => {
    const root = mkdtempSync(join(ensureScratch(), `rebuild-`))
    try {
      const fx = upstreamsOnce()
      const cache = join(root, `cache`)
      const base = join(cache, `repos`, NAME)
      // Live patches on a1, made from upstream A: a1's change to a2, or to a0.
      const patch = (to: `a2` | `a0`) => {
        const f = join(root, `live-${to}.patch`)
        writeFileSync(
          f,
          `${git(fx.url.A, [`diff`, `--binary`, fx.sha.a1!, fx.sha[to]!])}\n`,
        )
        return f
      }
      for (const [i, s] of h.steps.entries()) {
        const repo: Repo = {
          ...repoFor(cache, fx.url[s.url ?? `A`], fx.sha[s.cutoff]!, {
            setup: s.setup ?? [],
          }),
          ...(s.live
            ? {
                live: {
                  base: fx.sha.a1!,
                  patches: [
                    { id: `L1`, file: patch(s.live === `v1` ? `a2` : `a0`) },
                  ],
                },
              }
            : {}),
        }
        if (s.writable) execFileSync(`chmod`, [`-R`, `u+w`, repo.snap])
        if (s.gone) release(repo.snap)
        if (s.cut) {
          const marker = join(base, `snap.done.json`)
          writeFileSync(marker, readFileSync(marker, `utf8`).slice(0, 20))
        }
        const clone = cloneState(repo.full)
        // Only an up-to-date run is judged untouched; a folder a failed setup locked is not walked.
        let before = ``
        try {
          if (existsSync(base)) before = JSON.stringify(stamps(base))
        } catch {
          before = `unreadable`
        }
        try {
          const status = await snapshotRepo(repo, {
            cache,
            force: Boolean(s.force),
            log: () => {},
          })
          observe(`step ${i}`, {
            status,
            files: listSnap(repo.snap),
            writable: writableIn(repo.snap),
            ...(status === `up-to-date`
              ? { untouched: JSON.stringify(stamps(base)) === before }
              : {}),
          })
        } catch (e) {
          const m = (e as Error).message
          const why = m.includes(`was made from another url, cutoff or setup`)
            ? `other inputs`
            : m.includes(`its setup never finished`)
              ? `unfinished`
              : null
          observe(
            `step ${i}`,
            why && m.includes(`--force`)
              ? {
                  refused: why,
                  files: listSnap(repo.snap),
                  kept: cloneState(repo.full) === clone,
                }
              : m.includes(`setup command failed`)
                ? { failed: true }
                : { threw: m },
          )
        }
      }
    } finally {
      release(root)
    }
  },
  check: (_h, trace, expected) => {
    for (const [i, want] of expected.entries()) {
      const verdict = differs(
        `step ${i}`,
        `rebuild`,
        trace.find((o) => o.checkpoint === `step ${i}`)?.value,
        want,
      )
      if (verdict) return verdict
    }
    return pass
  },
  calibrations: [
    {
      name: `an up-to-date run that rebuilds the snapshot`,
      law: `rebuild`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `step 1`
            ? { ...o, value: { ...(o.value as object), status: `created` } }
            : o,
        ),
    },
  ],
})

// ---------- failure ----------

type FailureKind =
  | `clone`
  | `cutoff`
  | `live base`
  | `archive`
  | `limit abc`
  | `limit 0`
  | `exit`
  | `timeout`
  | `vanished`
  | `lock`
const failureKinds: Array<FailureKind> = [
  `clone`,
  `cutoff`,
  `live base`,
  `archive`,
  `limit abc`,
  `limit 0`,
  `exit`,
  `timeout`,
  `vanished`,
  `lock`,
]
const MISSING = `f`.repeat(40)
// What the command prints, which its own text does not hold (so the output, not the command, carries it).
const SAID = `out-42`
const SAYS = 'echo out-$((40+2))'

oracleProperty({
  id: `bench-snapshot.failure`,
  law: {
    statement: `For every snapshot that fails, the error names the repo and what failed (the clone, the commit it lacks, the archive, the setup limit, the setup command, or the snapshot lock), and carries the underlying tool's own message: git's error, or the command's exit or time-out and the end of its output; a failed clone leaves no partial clone, and a failed archive no partial snapshot.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: every failure names what failed and includes the underlying tool's message.`,
    limits: `One repo; a URL that is no repository, a cutoff and a live base that no upstream holds, a clone that lost a blob of the cutoff, a BUG_SEARCH_SETUP_TIMEOUT_SEC of \`abc\` and \`0\`, a setup that exits 3, one that passes a 0.2 s limit, one that deletes the snapshot, and a locks folder the run cannot write (not as root).`,
  },
  owns: [`src/snapshot.ts#snapshotRepo`],
  histories: { enumerated: failureKinds },
  label: (k) => `a failing ${k}`,
  model: (k: FailureKind) => k,
  driver: async (k, observe) => {
    const root = mkdtempSync(join(ensureScratch(), `failure-`))
    try {
      const fx = upstreamsOnce()
      const cache = join(root, `cache`)
      const nowhere = join(root, `no-such-upstream`)
      const here = (t: string) =>
        t.split(fx.root).join(`<upstreams>`).split(root).join(`<root>`)
      // git's own words for a clone of that URL, from the same command.
      const said =
        k === `clone`
          ? spawnSync(
              `git`,
              [
                `clone`,
                `--no-checkout`,
                `--quiet`,
                nowhere,
                join(root, `probe`),
              ],
              { encoding: `utf8` },
            ).stderr.trim()
          : ``
      const commands: Record<FailureKind, Array<string>> = {
        clone: [],
        cutoff: [],
        'live base': [],
        archive: [],
        'limit abc': [`echo ok`],
        'limit 0': [`echo ok`],
        exit: [`${SAYS}; exit 3`],
        timeout: [`${SAYS}; sleep 30`],
        vanished: [`rm -rf "$PWD"`],
        lock: [],
      }
      const badLimit =
        k === `limit abc` ? `abc` : k === `limit 0` ? `0` : undefined
      const repo: Repo = {
        ...repoFor(
          cache,
          k === `clone` ? nowhere : fx.url.A,
          k === `cutoff` ? MISSING : k === `archive` ? fx.sha.a2! : fx.sha.a1!,
          {
            setup: commands[k],
            ...(badLimit === undefined
              ? { setupTimeoutSec: Number(LIMIT) }
              : {}),
          },
        ),
        ...(k === `live base` ? { live: { base: MISSING, patches: [] } } : {}),
      }
      let gitSaid = said
      if (k === `archive`) {
        // A first snapshot clones; then the clone loses a blob only a2 holds, and git's own words for archiving a2.
        await snapshotRepo(
          { ...repo, cutoff: fx.sha.a1! },
          { cache, log: () => {} },
        )
        const full = join(cache, `repos`, NAME, `full`)
        const blob = git(full, [`rev-parse`, `${fx.sha.a2}:src/index.txt`])
        rmSync(join(full, `.git`, `objects`, blob.slice(0, 2), blob.slice(2)), {
          force: true,
        })
        gitSaid = spawnSync(
          `git`,
          [
            `-C`,
            full,
            `archive`,
            `--format=tar`,
            `-o`,
            join(root, `probe.tar`),
            fx.sha.a2!,
          ],
          { encoding: `utf8` },
        ).stderr.trim()
      }
      // A locks folder the run cannot write: the lock is not taken.
      if (k === `lock`) {
        mkdirSync(join(cache, `locks`), { recursive: true })
        execFileSync(`chmod`, [`a-w`, join(cache, `locks`)])
      }
      const saved = process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC
      if (badLimit !== undefined)
        process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC = badLimit
      try {
        await snapshotRepo(repo, {
          cache,
          force: k === `archive`,
          log: () => {},
        })
        observe(`error`, null)
      } catch (e) {
        observe(`error`, here((e as Error).message))
      } finally {
        if (saved === undefined) delete process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC
        else process.env.BUG_SEARCH_SETUP_TIMEOUT_SEC = saved
      }
      observe(`git said`, here(gitSaid))
      observe(`a2`, fx.sha.a2!)
      const snapsLeft = existsSync(join(cache, `repos`, NAME))
        ? readdirSync(join(cache, `repos`, NAME)).filter((n) =>
            n.startsWith(`snap`),
          )
        : []
      observe(`snapshots left`, snapsLeft)
      const base = join(cache, `repos`, NAME)
      observe(
        `clones left`,
        existsSync(base)
          ? readdirSync(base).filter((n) => n.startsWith(`full`))
          : [],
      )
    } finally {
      release(root)
    }
  },
  check: (k, trace) => {
    const error = trace.find((o) => o.checkpoint === `error`)?.value as
      string | null
    const said = trace.find((o) => o.checkpoint === `git said`)?.value as string
    const a2 = trace.find((o) => o.checkpoint === `a2`)?.value as string
    const owed: Record<FailureKind, Array<string>> = {
      clone: [`${NAME}: git clone failed`, said],
      archive: [`git archive ${a2} failed`, said],
      'limit abc': [
        `BUG_SEARCH_SETUP_TIMEOUT_SEC must be a positive number, got abc`,
      ],
      'limit 0': [
        `BUG_SEARCH_SETUP_TIMEOUT_SEC must be a positive number, got 0`,
      ],
      cutoff: [`${NAME}: cutoff ${MISSING} is not in`],
      'live base': [`${NAME}: live base ${MISSING} is not in`],
      exit: [
        `${NAME}: setup command failed`,
        `exit 3`,
        `${SAYS}; exit 3`,
        SAID,
      ],
      timeout: [`${NAME}: setup command timed out`, `${SAYS}; sleep 30`, SAID],
      vanished: [`${NAME}: `, `vanished during setup`],
      lock: [`${NAME}: cannot take the snapshot lock`, `EACCES`],
    }
    const missing = owed[k].filter((t) => !(error ?? ``).includes(t))
    return (
      // git's own words must be there to carry: a probe that printed nothing judges nothing.
      (k === `clone` || k === `archive`
        ? differs(`git said`, `failure`, said.length > 0, true)
        : undefined) ??
      differs(
        `error`,
        `failure`,
        missing,
        [],
        `the error does not carry: ${missing.join(` | `)}`,
      ) ??
      (k === `clone`
        ? differs(
            `clones left`,
            `failure`,
            trace.find((o) => o.checkpoint === `clones left`)?.value,
            [],
          )
        : undefined) ??
      // A failed archive leaves no snapshot, partial or not (the old one was removed for the rebuild).
      (k === `archive`
        ? differs(
            `snapshots left`,
            `failure`,
            trace.find((o) => o.checkpoint === `snapshots left`)?.value,
            [],
          )
        : undefined) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a clone probe that printed nothing`,
      law: `failure`,
      history: { enumerated: failureKinds.indexOf(`clone`) },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `git said` ? { ...o, value: `` } : o,
        ),
    },
    {
      name: `a setup error without the command's output`,
      law: `failure`,
      history: { enumerated: failureKinds.indexOf(`exit`) },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `error`
            ? { ...o, value: String(o.value).split(SAID).join(``) }
            : o,
        ),
    },
  ],
})

// ---------- two runs at once ----------

const DECIDED_CONCURRENT = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01`
type ConcurrentKind =
  | `a forced rebuild while another run sets up`
  | `an up-to-date check while another run rebuilds`
  | `two first runs at once`
  | `a lock left by a run that died`
  | `a lock held by another user's live run`
const concurrentKinds: Array<ConcurrentKind> = [
  `a forced rebuild while another run sets up`,
  `an up-to-date check while another run rebuilds`,
  `two first runs at once`,
  `a lock left by a run that died`,
  `a lock held by another user's live run`,
]

/** Each run's outcome, in the order the runs started: `created`, `up-to-date`, or the error. */
type RunOutcome = `created` | `up-to-date` | { error: string }

/** Waits, on file events, until `cond` holds or `ms` of real time pass; true when it holds. */
function untilFile(
  dir: string,
  cond: () => boolean,
  ms: number,
): Promise<boolean> {
  return new Promise((done) => {
    if (cond()) {
      done(true)
      return
    }
    const limit = AbortSignal.timeout(ms)
    const watcher = watch(dir, () => {
      if (cond()) finish(true)
    })
    const finish = (ok: boolean) => {
      watcher.close()
      done(ok)
    }
    limit.addEventListener(`abort`, () => finish(cond()))
  })
}

const outcomeOf = (r: PromiseSettledResult<string>): RunOutcome =>
  r.status === `fulfilled`
    ? (r.value as `created` | `up-to-date`)
    : { error: (r.reason as Error).message }

oracleProperty({
  id: `bench-snapshot.concurrent`,
  law: {
    statement: `For every two snapshot runs of one repo, concurrent or not, the snapshot each leaves is one complete, sealed build, and each sees either up-to-date or its own rebuild, never a half-built snapshot; a run that waits says so; a lock left by a run that died does not stop the next, and one a live run holds (another user's included) is waited for.`,
    authority: `${DECIDED_CONCURRENT}: two snapshot runs on the same repo at once are supported (many run in parallel); for every two snapshot runs of one repo, concurrent or not, the snapshot each leaves is one complete, sealed build, and each sees either up-to-date or its own rebuild, never a half-built snapshot.`,
    limits: `Two runs in one process, with the same url, cutoff and setup; the overlap is made with a setup that waits on a file the driver writes once the second run has either started its own setup or said it waits. A lock left by a run on another machine sharing the cache is not judged.`,
  },
  owns: [`src/snapshot.ts#snapshotRepo`],
  histories: { enumerated: concurrentKinds },
  label: (k) => k,
  timeout: 30_000,
  // Each run's outcome, in start order (the first runs set up first and hold the snapshot first).
  model: (k: ConcurrentKind): Array<Array<RunOutcome>> =>
    k === `a forced rebuild while another run sets up`
      ? [[`created`, `created`]]
      : k === `an up-to-date check while another run rebuilds`
        ? [[`created`, `up-to-date`]]
        : k === `two first runs at once`
          ? [
              [`created`, `up-to-date`],
              [`up-to-date`, `created`],
            ]
          : [[`created`]],
  driver: async (k, observe) => {
    const root = mkdtempSync(join(ensureScratch(), `concurrent-`))
    try {
      const fx = upstreamsOnce()
      const cache = join(root, `cache`)
      const signals = join(root, `signals`)
      mkdirSync(signals)
      const started = join(signals, `started`)
      const gate = join(signals, `gate`)
      // Each setup run appends a line, then waits for the gate.
      const waiting = `echo x >> '${started}'; while [ ! -e '${gate}' ]; do sleep 0.01; done; echo ok`
      const gated =
        k !== `two first runs at once` &&
        k !== `a lock left by a run that died` &&
        k !== `a lock held by another user's live run`
      const repo = repoFor(cache, fx.url.A, fx.sha.a1!, {
        setup: [gated ? waiting : `echo ok`],
      })
      const lines = () =>
        existsSync(started)
          ? readFileSync(started, `utf8`).split(`\n`).length - 1
          : 0
      const logged: Array<string> = []
      let wake = () => {}
      const said = new Promise<void>((r) => (wake = r))
      const log = (l: string) => {
        logged.push(String(l))
        wake()
      }
      const lock = join(cache, `locks`, `${NAME}.snapshot.lock`)
      // The run, or an error once it has waited longer than any history needs: every run here has one.
      const bounded = (run: Promise<string>) =>
        Promise.race([
          run,
          new Promise<string>((_, reject) =>
            AbortSignal.timeout(10_000).addEventListener(`abort`, () =>
              reject(new Error(`the run waited past the driver's 10 s bound`)),
            ),
          ),
        ])
      if (gated) {
        // A finished snapshot first (its setup passes the gate at once), then the gate is shut again.
        writeFileSync(gate, ``)
        await bounded(snapshotRepo(repo, { cache, log: () => {} }))
        rmSync(gate)
        rmSync(started)
      }
      if (k === `a lock left by a run that died`) {
        // A run that died holding the lock: its pid names no process now.
        const dead = spawnSync(`true`).pid
        mkdirSync(dirname(lock), { recursive: true })
        writeFileSync(lock, String(dead))
        const only = await Promise.allSettled([
          bounded(snapshotRepo(repo, { cache, log })),
        ])
        observe(`outcomes`, only.map(outcomeOf))
      } else if (k === `a lock held by another user's live run`) {
        // A live process of another user (pid 1, the system's first): this one may not signal it, but it lives.
        mkdirSync(dirname(lock), { recursive: true })
        writeFileSync(lock, `1`)
        const run = bounded(snapshotRepo(repo, { cache, log }))
        // The run waits for it, saying so (once, over several polls); the holder then ends (its lock goes) and the
        // run goes on.
        await Promise.race([
          said,
          run.then(
            () => {},
            () => {},
          ),
        ])
        await new Promise((r) => setTimeout(r, 350))
        rmSync(lock, { force: true })
        const only = await Promise.allSettled([run])
        observe(`outcomes`, only.map(outcomeOf))
      } else if (gated) {
        const a = bounded(
          snapshotRepo(repo, { cache, force: true, log: () => {} }),
        )
        // The first run is in its setup before the second starts.
        await untilFile(signals, () => lines() >= 1, 10_000)
        const b = bounded(
          snapshotRepo(repo, {
            cache,
            force: k === `a forced rebuild while another run sets up`,
            log,
          }),
        )
        // The second run either says it waits, starts its own setup (a second line), or settles on its own.
        await Promise.race([
          said,
          b.then(
            () => {},
            () => {},
          ),
          untilFile(signals, () => lines() >= 2, 10_000),
        ])
        await new Promise((r) => setImmediate(r))
        writeFileSync(gate, ``)
        const both = await Promise.allSettled([a, b])
        observe(`outcomes`, both.map(outcomeOf))
      } else {
        const both = await Promise.allSettled([
          bounded(snapshotRepo(repo, { cache, log })),
          bounded(snapshotRepo(repo, { cache, log })),
        ])
        observe(`outcomes`, both.map(outcomeOf))
      }
      // What they leave: one complete, sealed build of these inputs.
      const intact = checkSnapshotIntact(repo)
      const done = readSnapDone(repo)
      observe(`left`, {
        intact: intact.ok,
        // The sealed inputs are this repo's (compared here: they hold the scratch paths).
        inputs:
          done !== null &&
          JSON.stringify([done.url, done.cutoff, done.setup]) ===
            JSON.stringify([repo.url, repo.cutoff, repo.setup]),
        files: existsSync(repo.snap) ? listSnap(repo.snap) : null,
      })
      observe(
        `said it waits`,
        logged.some((l) => l.includes(`waiting for another snapshot run`)),
      )
      observe(
        `times it said so`,
        logged.filter((l) => l.includes(`waiting for another snapshot run`))
          .length,
      )
      // Every run gives its lock back.
      observe(
        `locks left`,
        existsSync(join(cache, `locks`))
          ? readdirSync(join(cache, `locks`))
          : [],
      )
    } finally {
      release(root)
    }
  },
  check: (k, trace, allowed) => {
    const got = trace.find((o) => o.checkpoint === `outcomes`)?.value as
      Array<RunOutcome> | undefined
    const ok = allowed.some((a) => JSON.stringify(a) === JSON.stringify(got))
    return (
      differs(`outcomes`, `concurrent`, ok ? allowed[0] : got, allowed[0]) ??
      differs(
        `left`,
        `concurrent`,
        trace.find((o) => o.checkpoint === `left`)?.value,
        {
          intact: true,
          inputs: true,
          files: Object.entries(COMMITS.a1!).sort(byPath),
        },
      ) ??
      differs(
        `locks left`,
        `concurrent`,
        trace.find((o) => o.checkpoint === `locks left`)?.value,
        [],
      ) ??
      // A run that waited for the other says so; the run after a dead holder does not wait.
      (k === `a forced rebuild while another run sets up` ||
      k === `an up-to-date check while another run rebuilds`
        ? differs(
            `said it waits`,
            `concurrent`,
            trace.find((o) => o.checkpoint === `said it waits`)?.value,
            true,
          )
        : k === `a lock held by another user's live run`
          ? differs(
              `times it said so`,
              `concurrent`,
              trace.find((o) => o.checkpoint === `times it said so`)?.value,
              1,
            )
          : k === `a lock left by a run that died`
            ? differs(
                `said it waits`,
                `concurrent`,
                trace.find((o) => o.checkpoint === `said it waits`)?.value,
                false,
              )
            : undefined) ??
      pass
    )
  },
  calibrations: [
    {
      name: `an up-to-date check that sees the snapshot half built`,
      law: `concurrent`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `outcomes`
            ? {
                ...o,
                value: [`created`, { error: `x: its setup never finished` }],
              }
            : o,
        ),
    },
  ],
})

// ---------- marker ----------

/**
 * A command's start, the marker's time after it (an offset from the start in milliseconds, or none), and what the
 * marker was before the command: none, the same file untouched, or an earlier time.
 */
interface MarkerHist {
  start: number
  offset: number
  after: `present` | `missing`
  before: `none` | `same` | `earlier`
}
// Start times of 2026 and 2027, so a second's start is a multiple of 1000 near them.
const markerArb: fc.Arbitrary<MarkerHist> = fc.record({
  start: fc.integer({ min: 1_767_225_600_000, max: 1_798_761_600_000 }),
  offset: fc.integer({ min: -3000, max: 3000 }),
  after: fc.constantFrom<MarkerHist[`after`]>(`present`, `present`, `missing`),
  before: fc.constantFrom<MarkerHist[`before`]>(`none`, `same`, `earlier`),
})
const SECOND = 1_790_000_000_000
const markerStates = [
  `a marker at its second's start, in the start's second`,
  `a marker in the second before the start`,
  `a marker an earlier command wrote in the start's second`,
]
const markerTimes = (h: MarkerHist) => {
  const after = h.after === `missing` ? undefined : h.start + h.offset
  const before =
    h.before === `none` || after === undefined
      ? undefined
      : h.before === `same`
        ? after
        : after - 5000
  return { before, after }
}
const markerReached = (h: MarkerHist): Array<string> => {
  const marker = h.start + h.offset
  const inSecond = Math.floor(marker / 1000) === Math.floor(h.start / 1000)
  const fresh = h.after === `present` && h.before !== `same`
  return [
    ...(fresh && marker % 1000 === 0 && inSecond && h.offset < 0
      ? [markerStates[0]!]
      : []),
    ...(fresh && Math.floor(marker / 1000) === Math.floor(h.start / 1000) - 1
      ? [markerStates[1]!]
      : []),
    ...(h.after === `present` && h.before === `same` && inSecond
      ? [markerStates[2]!]
      : []),
  ]
}

oracleProperty({
  id: `bench-snapshot.marker`,
  law: {
    statement: `For every pnpm marker and command start, the marker counts as the command's exactly when the command left it new or with another time than before, and that time falls in the start's own second or later, since some file systems keep whole seconds.`,
    authority: `README.md, Setup time limits: a pnpm install that times out after it wrote node_modules/.modules.yaml (written after the command started) counts as a success; a marker the install did not write (an earlier command's, untouched) is not its own. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: the whole-second rule is judged as a law.`,
    limits: `Times in milliseconds of 2026 and 2027; the file's time comes from the file system (bench-snapshot.setup judges a real marker). A rewrite that keeps the marker's time to the millisecond on a whole-second file system reads as untouched.`,
  },
  owns: [`src/setup.ts#markerWritten`],
  histories: {
    arbitrary: markerArb,
    runs: 100,
    fixedSeeds: [20261125],
    states: markerStates,
    constructed: [
      // A whole-second file system writes the marker at the start's second, before the start itself.
      {
        name: markerStates[0]!,
        enters: [markerStates[0]!],
        build: (): MarkerHist => ({
          start: SECOND + 300,
          offset: -300,
          after: `present`,
          before: `none`,
        }),
      },
      {
        name: markerStates[1]!,
        enters: [markerStates[1]!],
        build: (): MarkerHist => ({
          start: SECOND + 300,
          offset: -301,
          after: `present`,
          before: `none`,
        }),
      },
      // An earlier command wrote the marker in this start's second; the install never touched it.
      {
        name: markerStates[2]!,
        enters: [markerStates[2]!],
        build: (): MarkerHist => ({
          start: SECOND + 300,
          offset: -200,
          after: `present`,
          before: `same`,
        }),
      },
    ],
  },
  model: (h: MarkerHist) => {
    const { before, after } = markerTimes(h)
    return {
      counts:
        after !== undefined &&
        after !== before &&
        Math.floor(after / 1000) >= Math.floor(h.start / 1000),
    }
  },
  reached: markerReached,
  driver: (h, observe) => {
    const { before, after } = markerTimes(h)
    observe(`counts`, markerWritten(before, after, h.start))
  },
  check: (_h, trace, exp) =>
    differs(
      `counts`,
      `marker`,
      trace.find((o) => o.checkpoint === `counts`)?.value,
      exp.counts,
    ) ?? pass,
  calibrations: [
    {
      name: `a marker at its second's start counted as older`,
      law: `marker`,
      history: { constructed: markerStates[0]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `counts` ? { ...o, value: false } : o,
        ),
    },
    {
      name: `an earlier command's marker counted as the install's`,
      law: `marker`,
      history: { constructed: markerStates[2]! },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `counts` ? { ...o, value: true } : o,
        ),
    },
  ],
})

/** The scratch root: under the cache location, never under the temp directory. */
function ensureScratch(): string {
  mkdirSync(SCRATCH, { recursive: true })
  return SCRATCH
}
