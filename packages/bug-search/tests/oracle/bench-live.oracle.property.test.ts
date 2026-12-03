/**
 * This oracle owns the live fixes' chain: `buildLive` applies a manifest's
 * patches as commits in the clone's ref `refs/bug-search/live`, each on the commit before,
 * with fixed identity and date, so that a commit's sha depends only on the
 * base, the patches and their order. It owns `src/live.ts#buildLive`.
 *
 * ```ts
 * buildLive(clone, { base, patches: [N1, N2, N3] }) // → N1 on base, N2 on N1, N3 on N2; live = N3
 * buildLive(clone, { base, patches: [N1, N2] }) // → the first two of the three shas
 * buildLive(clone, { base, patches: [N1 relative to cwd, N2] }) // → the same shas as the absolute form
 * buildLive(clone, { base, patches: [N1, N2 broken] }) // → throws, naming N2 and its patch file
 * ```
 *
 * A chain is easy to get wrong in a way a reader does not see: each patch is a
 * diff, so applying every patch to the base gives a clean-looking commit that
 * lacks the earlier fixes. The scratch folder is the other place a build can
 * depend on its surroundings: a folder in the temporary directory makes the
 * build depend on the machine, and a relative patch path makes it depend on
 * the working directory of git instead of the caller's.
 *
 * Laws. For every live-fix list, fix k applies on fix k−1 with the base first,
 * and the ref `refs/bug-search/live` names the last commit, never a branch of
 * the clone; a manifest that drops its live fixes leaves no ref after its next
 * snapshot (chain). With identity and date
 * fixed, the commit shas depend only on the base, the patches and their order,
 * whatever the form of the patch paths and whatever the environment, the global
 * config and the clone's own git config say, and a prefix of the list gives the prefix's shas; every
 * commit carries the fixed identity and message (shas). A patch that does not
 * apply fails the build, and the error names the patch (patch). The build's
 * scratch folder lies under the cache and not in the temporary directory
 * (scratch).
 *
 * How the oracle knows. A base commit holds one file, and each fix appends a
 * line to one of two files, so the model predicts each commit's files from the
 * list alone. The patches are real `git diff`s taken in a work clone, one per
 * fix, so each patch's context depends on the fixes before it; they are made
 * once per list and process. A history builds the list in full on a fresh
 * clone; for the shas law also in a relative-path form under a polluted
 * environment, and by each prefix. Each law runs the histories its check
 * judges: a list with a broken patch builds no chain, so only patch and
 * scratch run it, beside one list that builds. A git shim on the PATH records the index file
 * each git command uses, and the temporary directory is set to a folder that
 * does not exist, so a scratch folder placed there cannot be built.
 *
 * Limits: the fixes only append lines or create `src/b.txt`, so a patch that
 * deletes or moves a file is outside the grammar; lists of up to three fixes,
 * and the empty list.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { revList } from '../../src/git.ts'
import { buildLive } from '../../src/live.ts'
import { snapshotRepo } from '../../src/snapshot.ts'
import { noWait } from './no-wait.ts'
import type { LivePatch } from '../../src/live.ts'
import type { Repo } from '../../src/repos.ts'

/** Where the chain lives: a ref of the benchmark's own, never a branch of the clone. */
const LIVE_REF = `refs/bug-search/live`

const SCRATCH =
  process.env.BUG_SEARCH_ORACLE_SCRATCH ??
  join(homedir(), `.cache`, `bug-search-oracles`)
/** The fixed identity and date, as `git log --format=%an|%ae|%ad|%cn|%ce|%cd` prints them in raw form. */
const IDENTITY = `bug-search|bug-search@invalid|1794614400 +0000`

const GIT_OPTS = [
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
]
const git = (cwd: string, args: Array<string>): string =>
  execFileSync(`git`, [`-C`, cwd, ...GIT_OPTS, ...args], {
    encoding: `utf8`,
    env: {
      ...process.env,
      GIT_AUTHOR_DATE: `2026-01-01T00:00:00Z`,
      GIT_COMMITTER_DATE: `2026-01-01T00:00:00Z`,
    },
  }).trim()
/** Output that keeps its trailing newline (a diff, a file's content), which `git` above trims. */
const gitRaw = (cwd: string, args: Array<string>): string =>
  execFileSync(`git`, [`-C`, cwd, ...GIT_OPTS, ...args], {
    encoding: `utf8`,
    stdio: [`ignore`, `pipe`, `pipe`],
  })

interface Fix {
  id: string
  /** `a` appends to src/a.txt (present in the base); `b` appends to src/b.txt, which the first `b` fix creates. */
  file: `a` | `b`
  /**
   * The patch does not apply: a context line that does not exist, or (`whitespace`) one that differs from the file
   * only in the amount of whitespace inside it, which only a config that ignores whitespace changes would let match.
   */
  broken?: true | `whitespace`
  /** The fix's line ends in two spaces: a whitespace policy that "fixes" it would change the blob. */
  trailing?: true
}
interface Hist {
  name: string
  fixes: Array<Fix>
  /** Build with the patch paths relative to the working directory, under a polluted environment. */
  polluted?: true
  /** Build through the snapshot command, from a manifest repo with these live fixes, instead of calling buildLive. */
  viaSnapshot?: true
  /** The full build runs with the clone's own config set (CLONE_CONFIG). */
  cloneConfig?: true
  /** After the chain was built, the manifest drops its live fixes: the snapshot runs again without them (`snapshot`),
   * or buildLive gets the same base with an empty list (`empty list`). */
  dropped?: `snapshot` | `empty list`
  state: Array<string>
}

const FILE = { a: `src/a.txt`, b: `src/b.txt` } as const
/** The line a fix appends. */
const lineOf = (f: Fix) => `fix ${f.id}${f.trailing ? `  ` : ``}`

const histories: Array<Hist> = [
  {
    name: `a chain of three fixes`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `a` },
      { id: `N3`, file: `b` },
    ],
    state: [`a chain of three fixes`],
  },
  {
    name: `a chain in relative paths and a polluted environment`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `b`, trailing: true },
    ],
    polluted: true,
    state: [`a relative patch path`, `a polluted environment`],
  },
  {
    name: `a single fix`,
    fixes: [{ id: `N1`, file: `b` }],
    state: [`a single fix`],
  },
  // The snapshot command builds the chain on the clone it makes.
  {
    name: `a chain built by the snapshot command`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `b` },
    ],
    viaSnapshot: true,
    state: [`the snapshot command`],
  },
  // The manifest drops its live fixes: the next snapshot leaves no chain for the scorer to list.
  {
    name: `a snapshot after the manifest dropped its live fixes`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `b` },
    ],
    viaSnapshot: true,
    dropped: `snapshot`,
    state: [`the snapshot command`, `dropped live fixes`],
  },
  {
    name: `a live list emptied after its chain was built`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `b` },
    ],
    dropped: `empty list`,
    state: [`dropped live fixes`],
  },
  // No fixes: nothing is built, and no live ref is set.
  { name: `an empty list`, fixes: [], state: [`an empty list`] },
  {
    name: `a patch that does not apply`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `a`, broken: true },
      { id: `N3`, file: `b` },
    ],
    state: [`a patch that does not apply`],
  },
  {
    name: `a context line that differs only in whitespace, under the clone's config`,
    fixes: [
      { id: `N1`, file: `a` },
      { id: `N2`, file: `a`, broken: `whitespace` },
    ],
    cloneConfig: true,
    state: [`a patch that does not apply`, `the clone's own config`],
  },
  {
    name: `two fixes on one file, then one on the other`,
    fixes: [
      { id: `N1`, file: `b` },
      { id: `N2`, file: `b` },
      { id: `N3`, file: `a` },
    ],
    state: [`two fixes on one file`],
  },
]
/** A law's histories: those its check judges. A list with a broken patch builds no chain, so chain and shas judge none. */
const builds = histories.filter((h) => !h.fixes.some((f) => f.broken))
const brokenLists = histories.filter((h) => h.fixes.some((f) => f.broken))
const sourceOf = (hs: Array<Hist>) => ({
  enumerated: hs,
  states: [...new Set(hs.flatMap((h) => h.state))],
})
// patch and scratch: the list with a broken patch, and one that builds.
const oneOfEach = [builds[0]!, ...brokenLists]

// The upstream repos and their patches are inputs, the same on every run (fixed dates): each list's is made once per
// process, under one folder that goes when the process ends.
let fixtures: string | undefined
const chains = new Map<
  string,
  { up: string; base: string; patches: Map<string, string> }
>()
function chainOf(fixes: Array<Fix>): {
  up: string
  base: string
  patches: Map<string, string>
} {
  const key = JSON.stringify(fixes)
  const known = chains.get(key)
  if (known) return known
  if (fixtures === undefined) {
    mkdirSync(SCRATCH, { recursive: true })
    const dir = mkdtempSync(join(SCRATCH, `live-fixtures-`))
    fixtures = dir
    process.on(`exit`, () => rmSync(dir, { recursive: true, force: true }))
  }
  const root = join(fixtures, String(chains.size))
  mkdirSync(root)
  const made = { up: join(root, `up`), ...makeChain(root, fixes) }
  chains.set(key, made)
  return made
}

/** The base and one patch per fix; each patch is a diff taken after the fixes before it. */
function makeChain(
  root: string,
  fixes: Array<Fix>,
): { base: string; patches: Map<string, string> } {
  const up = join(root, `up`)
  mkdirSync(join(up, `src`), { recursive: true })
  git(up, [`init`, `-q`])
  writeFileSync(join(up, FILE.a), `base a\n`)
  git(up, [`add`, `-A`])
  git(up, [`commit`, `-q`, `-m`, `base`])
  const base = git(up, [`rev-parse`, `HEAD`])
  const work = join(root, `work`)
  git(root, [`clone`, `-q`, up, work])
  const dir = join(root, `patches`)
  mkdirSync(dir)
  const patches = new Map<string, string>()
  for (const f of fixes) {
    mkdirSync(join(work, `src`), { recursive: true })
    appendFileSync(join(work, FILE[f.file]), `${lineOf(f)}\n`)
    git(work, [`add`, `-A`])
    let text = gitRaw(work, [`diff`, `--cached`, `HEAD`])
    git(work, [`commit`, `-q`, `-m`, f.id])
    if (f.broken) {
      const context = text.match(/^ .*$/m)
      if (!context) throw new Error(`no context line to break in ${f.id}`)
      text = text.replace(
        context[0],
        // An inner space doubled: git refuses it, unless a config ignores changes in whitespace.
        f.broken === `whitespace`
          ? context[0].replace(/(\S) /, `$1  `)
          : ` no such line`,
      )
    }
    const file = join(dir, `${f.id}.patch`)
    writeFileSync(file, text)
    patches.set(f.id, file)
  }
  return { base, patches }
}

interface Commit {
  id: string
  sha: string
  parent: string
  a: string
  b: string | null
}
interface Observed {
  root: string
  base: string
  cache: string
  /** The full build's commits, or its error. */
  full: Array<string> | { threw: string }
  commits: Array<Commit>
  identity: Array<string>
  ref: string | null
  /** The other builds: a polluted build, and each prefix. */
  runs: Record<string, Array<string> | { threw: string }>
  /** The index file each git command of the build used. */
  indexes: Array<string>
  /** The temporary directory's entries after the builds, or `created` when the missing one was made. */
  tmpLeft: Array<string>
  /** Scratch folders left beside the clone after the builds. */
  scratchLeft: Array<string>
  /** git's own words for the broken patch, from the same `git apply` on the same parent. */
  gitSaid: string
  /** The clone's commits, as revList lists them, or its error. */
  listed: Array<string> | { threw: string }
  /** Whether the clone has a local branch `live`: the chain never lives there. */
  branch: boolean
}

/** The clone's own config in the polluted build. */
const CLONE_CONFIG = [
  [`apply.whitespace`, `fix`],
  [`apply.ignoreWhitespace`, `change`],
  [`i18n.commitEncoding`, `ISO-8859-1`],
] as const

const restore = (key: string, value: string | undefined) => {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

/** What a law's check reads: the commits and branch (chain), the other builds and identity (shas), the scratch (scratch). */
type Parts = { chain?: true; shas?: true; scratch?: true }

/** Builds the history's lists on one clone, and records what the law's check reads. */
async function scenario(h: Hist, parts: Parts): Promise<Observed> {
  const tmpMissing = Boolean(parts.scratch)
  mkdirSync(SCRATCH, { recursive: true })
  const root = mkdtempSync(join(SCRATCH, `live-`))
  // Every variable the scenario sets, as the caller had it: each is restored when the scenario ends.
  const SET = [
    `PATH`,
    `TMPDIR`,
    `HOME`,
    `GIT_AUTHOR_NAME`,
    `GIT_AUTHOR_DATE`,
    `GIT_CONFIG_COUNT`,
    `GIT_CONFIG_KEY_0`,
    `GIT_CONFIG_VALUE_0`,
    `GIT_DIR`,
    `LIVE_ORACLE_LOG`,
    `LIVE_ORACLE_GIT`,
    `LIVE_ORACLE_SYSCONFIG`,
    `LIVE_ORACLE_SYSGIT`,
  ] as const
  const env = Object.fromEntries(SET.map((k) => [k, process.env[k]])) as Record<
    (typeof SET)[number],
    string | undefined
  >
  try {
    const { up, base, patches } = chainOf(h.fixes)
    const cache = join(root, `cache`)
    const full = join(cache, `repos`, `x`, `full`)
    mkdirSync(join(cache, `repos`, `x`), { recursive: true })
    if (!h.viaSnapshot) git(root, [`clone`, `-q`, up, full])

    // A git on the PATH that records each index file it is given, then runs the real git.
    const log = join(root, `index-log`)
    writeFileSync(log, ``)
    if (parts.scratch) {
      const bin = join(root, `bin`)
      mkdirSync(bin)
      const real = execFileSync(`sh`, [`-c`, `command -v git`], {
        encoding: `utf8`,
      }).trim()
      const shim = join(bin, `git`)
      // The log and the real git are given by the environment, so no path is quoted inside the script.
      writeFileSync(
        shim,
        `#!/bin/sh\nif [ -n "$GIT_INDEX_FILE" ]; then printf '%s\\n' "$GIT_INDEX_FILE" >> "$LIVE_ORACLE_LOG"; fi\nexec "$LIVE_ORACLE_GIT" "$@"\n`,
      )
      chmodSync(shim, 0o755)
      process.env.LIVE_ORACLE_LOG = log
      process.env.LIVE_ORACLE_GIT = real
      process.env.PATH = `${bin}:${env.PATH}`
    }
    const tmp = join(root, `tmp`)
    const missing = join(root, `no-such-dir`)
    if (tmpMissing) process.env.TMPDIR = missing
    else {
      mkdirSync(tmp)
      process.env.TMPDIR = tmp
    }
    const home = join(root, `home`)
    mkdirSync(home)
    // Another commit encoding writes an extra header, so a build that reads this config gets other shas.
    const HOSTILE_CONFIG = `[user]\n\tname = intruder\n\temail = intruder@invalid\n[commit]\n\tgpgsign = true\n[i18n]\n\tcommitEncoding = ISO-8859-1\n[broken\n`
    writeFileSync(join(home, `.gitconfig`), HOSTILE_CONFIG)
    // A system config, as a machine can have one, with the same lines. Git reads it from GIT_CONFIG_SYSTEM unless
    // GIT_CONFIG_NOSYSTEM is set; the build drops every inherited GIT_ variable, so a git on the PATH sets it for each
    // command, as a git built with that system file would read it.
    const sysBin = join(root, `sys-bin`)
    mkdirSync(sysBin)
    writeFileSync(
      join(sysBin, `git`),
      `#!/bin/sh\nGIT_CONFIG_SYSTEM="$LIVE_ORACLE_SYSCONFIG" exec "$LIVE_ORACLE_SYSGIT" "$@"\n`,
    )
    chmodSync(join(sysBin, `git`), 0o755)
    const sysConfig = join(root, `system-gitconfig`)
    writeFileSync(sysConfig, HOSTILE_CONFIG)

    const list = (relPaths: boolean, n = h.fixes.length): Array<LivePatch> =>
      h.fixes.slice(0, n).map((f) => {
        const abs = patches.get(f.id)!
        return { id: f.id, file: relPaths ? relative(process.cwd(), abs) : abs }
      })
    // The polluted environment, around buildLive alone (the oracle's own git reads the environment too): another
    // author, date and home (whose global config also has a malformed line, which a git that reads it refuses), a
    // config given by the environment (another commit encoding), an inherited GIT_DIR (as in a git hook) that
    // names a folder that is no repository, and the system config.
    const POLLUTED = {
      PATH: `${sysBin}:${process.env.PATH ?? ``}`,
      LIVE_ORACLE_SYSCONFIG: sysConfig,
      LIVE_ORACLE_SYSGIT: execFileSync(`sh`, [`-c`, `command -v git`], {
        encoding: `utf8`,
      }).trim(),
      HOME: home,
      GIT_AUTHOR_NAME: `intruder`,
      GIT_AUTHOR_DATE: `2001-01-01T00:00:00Z`,
      GIT_CONFIG_COUNT: `1`,
      GIT_CONFIG_KEY_0: `i18n.commitEncoding`,
      GIT_CONFIG_VALUE_0: `ISO-8859-1`,
      GIT_DIR: join(root, `not-a-repository`),
    } as const
    const polluting = async <T>(run: () => Promise<T>): Promise<T> => {
      Object.assign(process.env, POLLUTED)
      try {
        return await run()
      } finally {
        for (const k of Object.keys(POLLUTED) as Array<keyof typeof POLLUTED>)
          restore(k, env[k])
      }
    }
    const build = async (
      patchList: Array<LivePatch>,
      polluted: boolean,
    ): Promise<Array<string> | { threw: string }> => {
      // The clone's own config: a whitespace policy that rewrites a trailing-space line, a looser match, and another
      // commit encoding; each would change a sha.
      if (polluted)
        for (const [k, v] of CLONE_CONFIG) git(full, [`config`, k, v])
      try {
        const run = () => buildLive(full, { base, patches: patchList })
        await (polluted ? polluting(run) : run())
        // The chain the build left: the live ref's commits after the base.
        return patchList.length
          ? git(full, [`rev-list`, `--reverse`, `${base}..${LIVE_REF}`])
              .split(`\n`)
              .filter(Boolean)
          : []
      } catch (e) {
        return { threw: (e as Error).message }
      } finally {
        if (polluted)
          for (const [k] of CLONE_CONFIG) git(full, [`config`, `--unset`, k])
      }
    }

    const refOf = (): string | null => {
      try {
        return git(full, [`rev-parse`, `--verify`, `--quiet`, LIVE_REF])
      } catch {
        return null
      }
    }
    const full0 = h.viaSnapshot
      ? await (async () => {
          const repo: Repo = {
            name: `x`,
            split: `train`,
            full,
            snap: join(cache, `repos`, `x`, `snap`),
            key: ``,
            keyReproDir: ``,
            tsx: false,
            kind: ``,
            area: ``,
            hint: ``,
            weak: [],
            contaminated: [],
            treeSetup: [],
            url: up,
            cutoff: base,
            setup: [],
            live: { base, patches: list(false) },
          }
          try {
            await snapshotRepo(repo, { cache, log: noWait() })
            const chain = git(full, [
              `rev-list`,
              `--reverse`,
              `${base}..${LIVE_REF}`,
            ])
              .split(`\n`)
              .filter(Boolean)
            // The same manifest with no live fixes: the snapshot is up to date, and the chain must go (ref and listed,
            // read after this, show the clone as the scorer then sees it).
            if (h.dropped) {
              const { live: _gone, ...without } = repo
              await snapshotRepo(without, { cache, log: noWait() })
            }
            return chain
          } catch (e) {
            return { threw: (e as Error).message }
          }
        })()
      : await (async () => {
          if (h.dropped === `empty list`) {
            const chain = await build(list(false), false)
            // The emptied list is built under the polluted environment too, so removing the ref is judged there.
            await polluting(() => buildLive(full, { base, patches: [] }))
            return chain
          }
          if (!h.cloneConfig) return build(list(false), false)
          for (const [k, v] of CLONE_CONFIG) git(full, [`config`, k, v])
          try {
            return await build(list(false), false)
          } finally {
            for (const [k] of CLONE_CONFIG) git(full, [`config`, `--unset`, k])
          }
        })()
    // The clone's commits as the scorer lists them: the base, then the live chain.
    // A throw from revList is an observation the chain law rejects.
    const listed: Array<string> | { threw: string } = Array.isArray(full0)
      ? await revList(full).catch((e: unknown) => ({
          threw: (e as Error).message,
        }))
      : []
    const shas = Array.isArray(full0) ? full0 : []
    // A commit past the list's fixes is recorded too, as `<extra>`: the chain law counts them.
    const commits: Array<Commit> = (parts.chain ? shas : []).map((sha, k) => ({
      id: h.fixes[k]?.id ?? `<extra>`,
      sha,
      parent: git(full, [`rev-parse`, `${sha}^`]),
      a: gitRaw(full, [`show`, `${sha}:${FILE.a}`]),
      b:
        git(full, [`ls-tree`, `--name-only`, sha, FILE.b]) === ``
          ? null
          : gitRaw(full, [`show`, `${sha}:${FILE.b}`]),
    }))
    const identity = (parts.shas ? shas : []).map((sha) =>
      git(full, [
        `log`,
        `-1`,
        `--format=%an|%ae|%ad|%cn|%ce|%cd|%s`,
        `--date=raw`,
        sha,
      ]),
    )
    const ref = refOf()
    const branch =
      git(full, [`for-each-ref`, `--format=%(refname)`, `refs/heads/live`]) !==
      ``
    const runs: Record<string, Array<string> | { threw: string }> = {}
    if (parts.shas && h.polluted)
      runs[`polluted`] = await build(list(true), true)
    if (parts.shas)
      for (let k = 1; k < h.fixes.length; k++)
        runs[`prefix ${k}`] = await build(list(false, k), false)
    const indexes = readFileSync(log, `utf8`).split(`\n`).filter(Boolean)
    const tmpLeft = tmpMissing
      ? existsSync(missing)
        ? [`created`]
        : []
      : readdirSync(tmp)
    const scratchLeft = readdirSync(join(cache, `repos`, `x`)).filter((n) =>
      n.startsWith(`.live-`),
    )
    // The parent the error names, and git's own reason for the broken patch on it.
    const brokenFix = h.fixes.find((f) => f.broken)
    const named = Array.isArray(full0)
      ? null
      : /does not apply on ([0-9a-f]{40})/.exec(full0.threw)
    let gitSaid = ``
    if (brokenFix && named) {
      const index = join(root, `probe-index`)
      const genv = { ...process.env, GIT_INDEX_FILE: index }
      execFileSync(`git`, [`-C`, full, `read-tree`, named[1]!], { env: genv })
      const r = spawnSync(
        `git`,
        [`-C`, full, `apply`, `--cached`, patches.get(brokenFix.id)!],
        { env: genv, encoding: `utf8` },
      )
      gitSaid = r.stderr.trim()
    }
    return {
      root,
      base,
      cache,
      full: full0,
      commits,
      identity,
      ref,
      runs,
      indexes,
      tmpLeft,
      scratchLeft,
      gitSaid,
      listed,
      branch,
    }
  } finally {
    for (const k of SET) restore(k, env[k])
    execFileSync(`chmod`, [`-R`, `u+w`, root])
    rmSync(root, { recursive: true, force: true })
  }
}

const seen = (
  trace: ReadonlyArray<{ checkpoint: string; value: unknown }>,
  c: string,
) => trace.find((o) => o.checkpoint === c)?.value

/** The two files at commit k of a chain: `a` has the base line and each fix on `a` so far; `b` is null until a fix creates it. */
function expectedFiles(
  fixes: Array<Fix>,
  k: number,
): { a: string; b: string | null } {
  const upTo = fixes.slice(0, k + 1)
  const a =
    [`base a`, ...upTo.filter((f) => f.file === `a`).map(lineOf)].join(`\n`) +
    `\n`
  const bs = upTo.filter((f) => f.file === `b`)
  return {
    a,
    b: bs.length ? bs.map(lineOf).join(`\n`) + `\n` : null,
  }
}

/** Whether the threw message names the broken patch (its fix id and its file) and carries git's own reason. */
const namesPatch = (threw: string, id: string, gitSaid = ``) =>
  threw.includes(id) &&
  threw.includes(`${id}.patch`) &&
  threw.includes(`git apply`) &&
  threw.includes(gitSaid)

const observe_ = async (
  h: Hist,
  parts: Parts,
  observe: (c: string, v: unknown) => void,
) => {
  const s = await scenario(h, parts)
  observe(`base`, s.base)
  observe(`cache`, `<cache>`)
  // The scratch root and the per-process fixtures differ between processes: neither is part of the observation.
  const rel = (t: string) =>
    t
      .split(s.root)
      .join(`<root>`)
      .split(fixtures ?? s.root)
      .join(`<fixtures>`)
  observe(`full`, Array.isArray(s.full) ? s.full : { threw: rel(s.full.threw) })
  if (parts.chain) {
    observe(`commits`, s.commits)
    observe(`ref`, s.ref)
    observe(`listed`, s.listed)
    observe(`branch`, s.branch)
  }
  if (parts.shas) {
    observe(`identity`, s.identity)
    observe(
      `runs`,
      Object.fromEntries(
        Object.entries(s.runs).map(([k, v]) => [
          k,
          Array.isArray(v) ? v : { threw: rel(v.threw) },
        ]),
      ),
    )
  }
  observe(`git said`, rel(s.gitSaid))
  if (parts.scratch) {
    observe(`scratch left`, s.scratchLeft)
    // The scratch folder's random name, and how many git calls a wrapper logged, are not part of the observation.
    observe(
      `indexes`,
      [
        ...new Set(
          s.indexes.map((p) =>
            p
              .split(s.cache)
              .join(`<cache>`)
              .replace(/\.live-[^/]+/, `.live-*`),
          ),
        ),
      ].sort(),
    )
    observe(`tmp`, s.tmpLeft)
  }
}

// ---------- chain ----------

oracleProperty({
  id: `bench-live.chain`,
  law: {
    statement: `For every live-fix list, built by buildLive or by the snapshot command, fix k applies on fix k−1 with the base first, so each commit's parent is the commit before it and its files hold the base and the fixes up to it; the ref refs/bug-search/live names the last commit (the clone gets no branch \`live\`), and the clone's commits list the chain after the base; once the manifest drops its live fixes, the next snapshot removes the ref, and the chain is no longer listed.`,
    authority: `PKG/docs/adding-a-benchmark.md, Live fixes, step 3 (the patches form a chain: the first applies on the base, and each later one on the result of the one before) and step 5 (the snapshot step applies them as commits on the local branch \`live\`). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01: the live chain lives in a benchmark-owned ref, refs/bug-search/live, not the local branch \`live\`; snapshot removes that ref when the manifest has no live fixes, so a dropped chain is never a fix candidate.`,
    limits: `Appends and creations of two files, lists of up to three fixes; a patch that does not apply is judged by bench-live.patch.`,
  },
  owns: [
    `src/live.ts#buildLive`,
    `src/snapshot.ts#snapshotRepo`,
    `src/git.ts#revList`,
  ],
  histories: sourceOf(builds),
  label: (h) => h.name,
  model: (h: Hist) => ({
    // A list with a broken patch builds no chain; bench-live.patch judges that build.
    commits: h.fixes.some((f) => f.broken)
      ? null
      : h.fixes.map((f, k) => ({ id: f.id, files: expectedFiles(h.fixes, k) })),
    // A manifest that dropped its fixes leaves no live ref, and the clone lists the base alone.
    dropped: h.dropped !== undefined,
  }),
  reached: (h) => h.state,
  driver: (h, observe) => observe_(h, { chain: true }, observe),
  check: (_h, trace, exp) => {
    if (exp.commits === null) return pass
    const base = seen(trace, `base`) as string
    const commits = (seen(trace, `commits`) as Array<Commit> | undefined) ?? []
    const count = differs(
      `commits`,
      `chain`,
      commits.length,
      exp.commits.length,
      `the chain does not have one commit per fix`,
    )
    if (count) return count
    for (const [k, want] of exp.commits.entries()) {
      const got = commits[k]
      const parent = k === 0 ? base : commits[k - 1]?.sha
      const verdict = differs(
        `commits`,
        `chain`,
        got && { id: got.id, parent: got.parent, a: got.a, b: got.b },
        { id: want.id, parent, a: want.files.a, b: want.files.b },
        `commit ${k} is not the fix on the commit before it`,
      )
      if (verdict) return verdict
    }
    return (
      differs(
        `ref`,
        `chain`,
        seen(trace, `ref`),
        commits.length && !exp.dropped
          ? commits[commits.length - 1]!.sha
          : null,
      ) ??
      differs(
        `listed`,
        `chain`,
        seen(trace, `listed`),
        exp.dropped ? [base] : [base, ...commits.map((c) => c.sha)],
        exp.dropped
          ? `a chain the manifest dropped is still listed`
          : `the clone's commits do not list the live chain after the base`,
      ) ??
      differs(`branch`, `chain`, seen(trace, `branch`), false) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a second fix applied on the base, not on the first`,
      law: `chain`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== `commits`) return o
          const cs = o.value as Array<Commit>
          return {
            ...o,
            value: cs.map((c, k) =>
              k === 1
                ? {
                    ...c,
                    parent: trace.find((t) => t.checkpoint === `base`)!
                      .value as string,
                  }
                : c,
            ),
          }
        }),
    },
  ],
})

// ---------- shas ----------

oracleProperty({
  id: `bench-live.shas`,
  law: {
    statement: `For every live-fix list, the commit shas depend only on the base, the patches and their order, with identity and date fixed: the same list gives the same shas with absolute or relative patch paths and under any environment or git config, a prefix of the list gives the prefix's shas, and every commit carries the fixed identity, date and message.`,
    authority: `PKG/docs/adding-a-benchmark.md, Live fixes, step 5 and its note: every live commit has the same author, committer and date (bug-search <bug-search@invalid>, 2026-11-14T00:00:00Z) and the message \`live fix <ID>\`, and no user or system git configuration takes part.`,
    limits: `The polluted environment sets another author, another date, a global config that asks for a signature (with a malformed line), a system config with the same lines, an inherited GIT_DIR that names no repository, and in the clone's own config a whitespace policy that rewrites a trailing-space line, a looser hunk match and another commit encoding; the prefixes are the lists' own first fixes.`,
  },
  owns: [`src/live.ts#buildLive`],
  histories: sourceOf(builds),
  label: (h) => h.name,
  model: (h: Hist) => ({
    identity: h.fixes.map((f) => `${IDENTITY}|${IDENTITY}|live fix ${f.id}`),
    broken: h.fixes.some((f) => f.broken),
  }),
  reached: (h) => h.state,
  driver: (h, observe) => observe_(h, { shas: true }, observe),
  check: (_h, trace, exp) => {
    if (exp.broken) return pass
    const full = seen(trace, `full`) as Array<string> | { threw: string }
    if (!Array.isArray(full))
      return differs(`full`, `shas`, full, `builds`) ?? pass
    const runs = seen(trace, `runs`) as Record<
      string,
      Array<string> | { threw: string }
    >
    for (const [key, got] of Object.entries(runs)) {
      const want =
        key === `polluted` ? full : full.slice(0, Number(key.split(` `)[1]))
      const verdict = differs(
        key,
        `shas`,
        got,
        want,
        `${key} gives other shas than the absolute build`,
      )
      if (verdict) return verdict
    }
    return (
      differs(`identity`, `shas`, seen(trace, `identity`), exp.identity) ?? pass
    )
  },
  calibrations: [
    {
      name: `a relative patch path that gives other shas`,
      law: `shas`,
      history: { enumerated: 1 },
      corrupt: (trace) =>
        trace.map((o) => {
          if (o.checkpoint !== `runs`) return o
          const v = o.value as Record<string, Array<string>>
          return {
            ...o,
            value: {
              ...v,
              polluted: [
                ...v.polluted!.slice(0, -1),
                `0000000000000000000000000000000000000000`,
              ],
            },
          }
        }),
    },
  ],
})

// ---------- patch ----------

oracleProperty({
  id: `bench-live.patch`,
  law: {
    statement: `For every live-fix list, a patch that does not apply fails the build, and the error names that patch and carries git's own reason.`,
    authority: `PKG/docs/adding-a-benchmark.md, Live fixes, step 3 (each fix is a patch that applies on the one before it) and step 5 (the snapshot step applies the patches as commits). A build that fails fails its repo. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: every failure names what failed and includes the underlying tool's message.`,
    limits: `The broken patch's context line does not exist; the error must name its fix id and its file.`,
  },
  owns: [`src/live.ts#buildLive`],
  histories: sourceOf(oneOfEach),
  label: (h) => h.name,
  model: (h: Hist) => {
    const broken = h.fixes.find((f) => f.broken)
    return broken ? { broken: broken.id } : { broken: null }
  },
  reached: (h) => h.state,
  driver: (h, observe) => observe_(h, {}, observe),
  check: (_h, trace, exp) => {
    const full = seen(trace, `full`) as Array<string> | { threw: string }
    if (exp.broken === null)
      return (
        differs(
          `full`,
          `patch`,
          Array.isArray(full) ? `builds` : full,
          `builds`,
        ) ?? pass
      )
    const threw = Array.isArray(full) ? `` : full.threw
    const gitSaid = seen(trace, `git said`) as string
    return (
      differs(
        `git said`,
        `patch`,
        gitSaid === ``,
        false,
        `no reason from git to compare`,
      ) ??
      differs(
        `full`,
        `patch`,
        namesPatch(threw, exp.broken, gitSaid),
        true,
        `the build error does not name the patch that does not apply, with git's reason`,
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a build that accepts the broken patch`,
      law: `patch`,
      history: {
        enumerated: oneOfEach.findIndex(
          (h) => h.name === `a patch that does not apply`,
        ),
      },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `full`
            ? { ...o, value: [`0000000000000000000000000000000000000000`] }
            : o,
        ),
    },
  ],
})

// ---------- scratch ----------

oracleProperty({
  id: `bench-live.scratch`,
  law: {
    statement: `For every live-fix list, the build's scratch folder lies under the cache and is gone when the build ends, and the build does not depend on the temporary directory.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: work moves out of the temporary directory and into the cache, so the live build's scratch folder lies under the cache (README.md, Runtime state: everything the runner writes goes under the cache directory). Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-25: a build leaves no scratch folder behind.`,
    limits: `The temporary directory is set to a folder that does not exist, so a build that needs it fails. The location is judged by the git index file each command uses.`,
  },
  owns: [`src/live.ts#buildLive`],
  histories: sourceOf(oneOfEach),
  label: (h) => h.name,
  model: (h: Hist) => ({ broken: h.fixes.find((f) => f.broken)?.id ?? null }),
  reached: (h) => h.state,
  driver: (h, observe) => observe_(h, { scratch: true }, observe),
  check: (_h, trace, exp) => {
    const full = seen(trace, `full`) as Array<string> | { threw: string }
    const cache = seen(trace, `cache`) as string
    const indexes = seen(trace, `indexes`) as Array<string>
    const threw = Array.isArray(full) ? `` : full.threw
    const buildOk =
      exp.broken === null ? Array.isArray(full) : namesPatch(threw, exp.broken)
    // The shim saw the build's git calls, and every index they used lies under the cache.
    const underCache =
      indexes.length > 0 && indexes.every((p) => p.startsWith(cache + sep))
    return (
      differs(
        `full`,
        `scratch`,
        buildOk,
        true,
        `the build depends on the temporary directory: ${threw}`,
      ) ??
      differs(
        `indexes`,
        `scratch`,
        underCache,
        true,
        `a git index is outside the cache`,
      ) ??
      differs(
        `tmp`,
        `scratch`,
        seen(trace, `tmp`),
        [],
        `the temporary directory was written to`,
      ) ??
      differs(
        `scratch left`,
        `scratch`,
        seen(trace, `scratch left`),
        [],
        `the build left its scratch folder`,
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `a scratch index in the temporary directory`,
      law: `scratch`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `indexes`
            ? { ...o, value: [`/tmp/elsewhere/index`] }
            : o,
        ),
    },
  ],
})
