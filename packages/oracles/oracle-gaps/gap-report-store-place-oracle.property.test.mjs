/**
 * Budget: every campaign of this file ends within 10 s (`timeout`), and the
 * file within seconds (AGENTS.md: every feedback loop has a time budget).
 *
 * This oracle owns where a package's evidence store is: which checkouts of a
 * repository share one, checked on `storeKeyOf` and `repositoryOf` over real
 * git repositories, and the cache directory that holds the stores. It owns
 * `oracle-gaps/portable.mjs#repositoryReader`, `#repositoryOf`, `#gitIn` and
 * `#storeKeyOf`, and `oracle-gaps/evidence.mjs#cacheDirectoryOf`.
 *
 * ```js
 * storeKeyOf(`${clone}/packages/app`) === storeKeyOf(`${worktree}/packages/app`) // → true
 * storeKeyOf(`${clone}/packages/app`) === storeKeyOf(`${otherRepository}/packages/app`) // → false
 * repositoryOf(`${worktree}/packages/app`).root // → the worktree's top level
 * cacheDirectoryOf({ env: { XDG_CACHE_HOME: `/c` } }) // → `/c`
 * ```
 *
 * Why would two clones of one repository on one machine miss each other's
 * store? A key of the checkout's path differs for each, and a key of the
 * origin URL as written differs between `git@github.com:o/r.git` and
 * `https://github.com/o/r`. A worktree has no origin of its own: it reads its
 * main repository's.
 *
 * The parts. A repository's identity: its origin remote, normalized; without
 * one, its first root commit by name; without git, the checkout's own path.
 * The root: git's top level, or the package itself without git. The key: the
 * identity and the package's path from the root. The cache directory:
 * `XDG_CACHE_HOME` when it is absolute, else `~/.cache`, and on win32
 * `LOCALAPPDATA`.
 *
 * The laws (store law, decision by Kyle Mathews, GitHub KyleAMathews,
 * 2026-12-21: "The store is keyed by the repository and package, not the
 * checkout's location, so a fresh clone and install at the same commit on the
 * same machine reuses it"; decisions of 2026-12-22: the identity is the
 * normalized origin, else the root commit, else the path, and the store is in
 * the user's cache, ".cache sounds better for more permanent reuses"). Store
 * key: two checkouts' packages share a key exactly when their repositories'
 * identities and the packages' paths from their roots are the same. Cache
 * directory: as the parts say.
 *
 * How it knows. The model reads the plan: how the second checkout was made
 * from the first (a clone, a worktree, another repository, another history
 * with the same origin, a repository without commits, two of those, a copy
 * without git, two copies), whether the first has an origin, and the two
 * package paths. The driver makes both with git in a scratch directory, with
 * fixed commit dates so a clone's root commit is the first one's, and calls
 * the real functions. It compares the root with the checkout's native real
 * path in the CLI's spelling (paths.mjs): forward slashes and a capital drive
 * letter on win32. A launch makes every later test of its file one whose
 * work the gap check does not count, so how often git runs is judged in
 * gap-report-store-law-oracle.property.test.mjs (its one-reading law, over
 * a virtual git).
 *
 * Limits. GitHub-style origins of two spellings; one commit per repository; a
 * shallow clone is not made. The win32 cache directory is judged through its
 * `platform` input on this machine. A daemon keeps the cache directory of the
 * environment that started it, until it restarts (a known limit, 2026-12-23).
 */
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, posix as path } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import { cacheDirectoryOf } from './evidence.mjs'
import { repositoryOf, storeKeyOf } from './portable.mjs'

const KEY = `store key`
const CACHE = `cache directory`
const seenOf = (trace) => (checkpoint) =>
  trace.find((row) => row.checkpoint === checkpoint)?.value
const threw = (law, trace) =>
  differs(`error`, law, seenOf(trace)(`error`) ?? null, null)

// ---------------------------------------------------------------------------
// Store key.

const MADE = [
  `clone`,
  `worktree`,
  `another repository`,
  `another history with the origin`,
  `a repository without commits`,
  `two repositories without commits`,
  `local clone`,
  `a clone of a local clone`,
  `a local clone whose source is gone`,
  `copy without git`,
  `two copies without git`,
]
const PACKAGES = [`packages/app`, `packages/lib`, `.`]
const keyArbitrary = fc.record({
  made: fc.constantFrom(...MADE),
  origin: fc.boolean(),
  // The second checkout's origin as written: one repository, another form.
  spelling: fc.constantFrom(`https`, `scp`),
  pathA: fc.constantFrom(...PACKAGES),
  pathB: fc.constantFrom(...PACKAGES),
  // The CLI runs where git set the first checkout's location (a git hook):
  // GIT_DIR and GIT_WORK_TREE name it while the second is looked up.
  inherited: fc.boolean(),
})
// The model: the repository each checkout names. A clone and a worktree name
// the first one's (a clone keeps its root commit, and its origin is the first
// one's in either spelling); another repository names its own; a copy
// without git names its own path.
const named = (plan) => {
  if (plan.made === `two copies without git`)
    return { first: `the first copy's path`, second: `the second copy's path` }
  const first = plan.origin ? `origin TanStack/oracles` : `root commit of A`
  const second =
    plan.made === `clone` || plan.made === `worktree`
      ? first
      : plan.made === `another repository`
        ? plan.origin
          ? `origin TanStack/db`
          : `root commit of B`
        : plan.made === `another history with the origin`
          ? plan.origin
            ? first
            : `root commit of B`
          : plan.made === `a repository without commits`
            ? plan.origin
              ? first
              : `the checkout's path`
            : `the copy's path`
  // A local clone names the checkout it came from, back through local
  // clones; one whose source is gone names its own first commit, which a
  // clone keeps (decision by Kyle Mathews, 2026-12-22).
  if (plan.made === `local clone` || plan.made === `a clone of a local clone`)
    return { first, second: first }
  if (plan.made === `a local clone whose source is gone`)
    return { first, second: `root commit of A` }
  // Two repositories without commits: each names its origin, else its path.
  if (plan.made === `two repositories without commits`)
    return plan.origin
      ? { first, second: first }
      : { first: `the first checkout's path`, second: `the checkout's path` }
  return { first, second }
}
const keyModel = (plan) => {
  const { first, second } = named(plan)
  return {
    same: first === second && plan.pathA === plan.pathB,
    // A copy without git is its package's own root.
    rootB:
      plan.made.includes(`without git`) && plan.pathB !== `.`
        ? `the package`
        : `the checkout`,
  }
}
const keyReach = (plan) => [
  `made: ${plan.made}`,
  plan.origin ? `an origin` : `no origin`,
  ...(keyModel(plan).same ? [`one store`] : [`two stores`]),
  ...(plan.pathA !== plan.pathB ? [`another package path`] : []),
  ...(plan.inherited === true ? [`git's location of the first checkout`] : []),
]
// Git with fixed names and dates, so equal trees make equal commits.
const GIT_ENV = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith(`GIT_`)),
  ),
  GIT_AUTHOR_NAME: `t`,
  GIT_AUTHOR_EMAIL: `t@t`,
  GIT_COMMITTER_NAME: `t`,
  GIT_COMMITTER_EMAIL: `t@t`,
  GIT_AUTHOR_DATE: `2026-01-01T00:00:00Z`,
  GIT_COMMITTER_DATE: `2026-01-01T00:00:00Z`,
  // No user or system config: no hook runs, and no template.
  GIT_CONFIG_GLOBAL: `/dev/null`,
  GIT_CONFIG_NOSYSTEM: `1`,
}
const git = (dir, ...args) =>
  execFileSync(`git`, [`-C`, dir, ...args], {
    env: GIT_ENV,
    stdio: [`ignore`, `pipe`, `ignore`],
  })
// A repository with both packages, committed once.
function repositoryAt(dir, content) {
  for (const pkg of [`packages/app`, `packages/lib`])
    mkdirSync(join(dir, pkg), { recursive: true })
  writeFileSync(join(dir, `README.md`), content)
  for (const pkg of [`packages/app`, `packages/lib`])
    writeFileSync(join(dir, pkg, `package.json`), `{}`)
  git(dir, `init`, `-q`)
  git(dir, `add`, `-A`)
  git(dir, `commit`, `-q`, `-m`, `x`)
}
const ORIGINS = {
  https: (repo) => `https://github.com/${repo}`,
  scp: (repo) => `git@github.com:${repo}.git`,
}
const keyOf = (overrides) => (base) => ({
  ...base,
  inherited: false,
  ...overrides,
})
// The two checkouts of a layout, made once per process: git is the slow part,
// and a layout's checkouts do not change. The scratch is named by its native
// real path, as the CLI names a root: on win32 the JavaScript `realpathSync`
// keeps an 8.3 short name of the temp directory (`RUNNER~1` on GitHub's
// runners), which the native one expands.
const scratch = realpathSync.native(
  mkdtempSync(join(tmpdir(), `gap-store-place-`)),
)
// A path as the CLI writes it (paths.mjs): on win32 with forward slashes and
// the drive letter in capitals; on POSIX as it is, where a backslash is a
// name's character. The root that `repositoryOf` gives is in this spelling.
const spelled = (at) =>
  process.platform === `win32`
    ? at
        .replaceAll(`\\`, `/`)
        .replace(/^[a-z]:/, (drive) => drive.toUpperCase())
    : at
process.on(`exit`, () => rmSync(scratch, { recursive: true, force: true }))
const layouts = new Map()
function layoutOf(plan) {
  const name = `${plan.made}-${plan.origin ? `origin` : `none`}-${plan.spelling}${plan.inherited === true ? `-inherited` : ``}`
  if (layouts.has(name)) return layouts.get(name)
  const a = join(scratch, name, `a`, `repo`)
  const b = join(scratch, name, `b`, `c`, `clone`)
  mkdirSync(a, { recursive: true })
  if (plan.made === `two copies without git`) {
    for (const dir of [a, b])
      for (const pkg of [`packages/app`, `packages/lib`])
        mkdirSync(join(dir, pkg), { recursive: true })
    const layout = { a, b }
    layouts.set(name, layout)
    return layout
  }
  if (plan.made === `two repositories without commits`) {
    for (const dir of [a, b]) {
      for (const pkg of [`packages/app`, `packages/lib`])
        mkdirSync(join(dir, pkg), { recursive: true })
      git(dir, `init`, `-q`)
      if (plan.origin)
        git(
          dir,
          `remote`,
          `add`,
          `origin`,
          ORIGINS[plan.spelling](`TanStack/oracles`),
        )
    }
    const layout = { a, b }
    layouts.set(name, layout)
    return layout
  }
  repositoryAt(a, `one`)
  if (plan.origin)
    git(a, `remote`, `add`, `origin`, ORIGINS.https(`TanStack/oracles`))
  mkdirSync(path.dirname(b), { recursive: true })
  if (plan.made === `clone`) {
    execFileSync(`git`, [`clone`, `-q`, a, b], {
      env: GIT_ENV,
      stdio: `ignore`,
    })
    if (plan.origin)
      git(
        b,
        `remote`,
        `set-url`,
        `origin`,
        ORIGINS[plan.spelling](`TanStack/oracles`),
      )
    else git(b, `remote`, `remove`, `origin`)
  } else if (plan.made === `local clone`)
    // Its origin is the first checkout's path, as `git clone <path>` sets it.
    execFileSync(`git`, [`clone`, `-q`, a, b], {
      env: GIT_ENV,
      stdio: `ignore`,
    })
  else if (
    plan.made === `a clone of a local clone` ||
    plan.made === `a local clone whose source is gone`
  ) {
    const middle = join(scratch, name, `m`, `middle`)
    mkdirSync(path.dirname(middle), { recursive: true })
    execFileSync(`git`, [`clone`, `-q`, a, middle], {
      env: GIT_ENV,
      stdio: `ignore`,
    })
    execFileSync(`git`, [`clone`, `-q`, middle, b], {
      env: GIT_ENV,
      stdio: `ignore`,
    })
    if (plan.made === `a local clone whose source is gone`)
      rmSync(middle, { recursive: true, force: true })
  } else if (plan.made === `worktree`) git(a, `worktree`, `add`, `-q`, b)
  else if (plan.made === `another history with the origin`) {
    mkdirSync(b, { recursive: true })
    repositoryAt(b, `another history`)
    if (plan.origin)
      git(
        b,
        `remote`,
        `add`,
        `origin`,
        ORIGINS[plan.spelling](`TanStack/oracles`),
      )
  } else if (plan.made === `a repository without commits`) {
    mkdirSync(join(b, `packages`, `app`), { recursive: true })
    mkdirSync(join(b, `packages`, `lib`), { recursive: true })
    git(b, `init`, `-q`)
    if (plan.origin)
      git(
        b,
        `remote`,
        `add`,
        `origin`,
        ORIGINS[plan.spelling](`TanStack/oracles`),
      )
  } else if (plan.made === `another repository`) {
    mkdirSync(b, { recursive: true })
    repositoryAt(b, `two`)
    if (plan.origin)
      git(b, `remote`, `add`, `origin`, ORIGINS[plan.spelling](`TanStack/db`))
  } else
    cpSync(a, b, {
      recursive: true,
      filter: (at) => !at.split(/[\\/]/).includes(`.git`),
    })
  const layout = { a, b }
  layouts.set(name, layout)
  return layout
}

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-place.store-key`,
  owns: [
    `oracle-gaps/portable.mjs#repositoryReader`,
    `oracle-gaps/portable.mjs#repositoryOf`,
    `oracle-gaps/portable.mjs#gitIn`,
    `oracle-gaps/portable.mjs#storeKeyOf`,
  ],
  law: {
    statement: `For every two checkouts on one machine (a clone, a local clone of a checkout or of a local clone, a worktree, another repository, a copy without git), their packages' stores have one key exactly when the checkouts' repositories have one identity (the origin remote, normalized, where an origin that is a local repository names that repository's identity; else the first root commit by name; else the checkout's path) and the packages have one path from their roots (git's top level, or the package itself without git).`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: "The store is keyed by the repository and package, not the checkout's location". Decision of 2026-12-22: the identity is the normalized origin, else the root commit, else the path; decision of 2026-12-22: a local clone follows its origin back to the repository it names, and one whose source is gone falls back to its own first commit.`,
    limits: `One commit per repository; two spellings of one GitHub origin; no shallow clone.`,
  },
  histories: {
    arbitrary: keyArbitrary,
    fixedSeeds: [20261222],
    runs: 5,
    // Git is the cost, and most constructed histories fix every field: one
    // base each.
    bases: 1,
    states: [
      `git's location of the first checkout`,
      ...MADE.map((made) => `made: ${made}`),
      `an origin`,
      `no origin`,
      `one store`,
      `two stores`,
      `another package path`,
    ],
    measured: [],
    constructed: [
      {
        name: `git's location of the first checkout`,
        enters: [
          `git's location of the first checkout`,
          `made: another repository`,
          `two stores`,
        ],
        build: keyOf({
          made: `another repository`,
          origin: true,
          spelling: `https`,
          pathA: `packages/app`,
          pathB: `packages/app`,
          inherited: true,
        }),
      },
      ...MADE.flatMap((made) =>
        [true, false].map((origin) => ({
          name: `made: ${made}, ${origin ? `an origin` : `no origin`}`,
          enters: [`made: ${made}`, origin ? `an origin` : `no origin`],
          build: keyOf({
            made,
            origin,
            spelling: `scp`,
            pathA: `packages/app`,
            pathB: `packages/app`,
          }),
        })),
      ),
      {
        name: `one store`,
        enters: [`one store`, `made: clone`, `an origin`],
        build: keyOf({
          made: `clone`,
          origin: true,
          spelling: `scp`,
          pathA: `.`,
          pathB: `.`,
        }),
      },
      {
        name: `two stores`,
        enters: [`two stores`, `made: copy without git`, `no origin`],
        build: keyOf({ made: `copy without git`, origin: false }),
      },
      {
        name: `another package path`,
        enters: [`another package path`, `made: worktree`, `two stores`],
        build: keyOf({
          made: `worktree`,
          pathA: `packages/app`,
          pathB: `packages/lib`,
        }),
      },
    ],
  },
  model: keyModel,
  driver: (plan, observe) => {
    try {
      const { a, b } = layoutOf(plan)
      const pkgA = plan.pathA === `.` ? a : join(a, plan.pathA)
      const pkgB = plan.pathB === `.` ? b : join(b, plan.pathB)
      const keyA = storeKeyOf(pkgA)
      const saved = [process.env.GIT_DIR, process.env.GIT_WORK_TREE]
      if (plan.inherited === true) {
        process.env.GIT_DIR = join(a, `.git`)
        process.env.GIT_WORK_TREE = a
      }
      let keyB
      let rootB
      try {
        keyB = storeKeyOf(pkgB)
        rootB = repositoryOf(pkgB).root
      } finally {
        for (const [name, value] of [
          [`GIT_DIR`, saved[0]],
          [`GIT_WORK_TREE`, saved[1]],
        ])
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
      }
      observe(`same`, keyA === keyB)
      observe(
        `root B`,
        rootB === spelled(b)
          ? `the checkout`
          : rootB === spelled(pkgB)
            ? `the package`
            : rootB,
      )
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    }
    for (const state of keyReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(KEY, trace) ??
    differs(`same`, KEY, seenOf(trace)(`same`), expected.same) ??
    differs(`root B`, KEY, seenOf(trace)(`root B`), expected.rootB) ??
    pass,
  calibrations: [
    {
      // A key of the checkout's path: a worktree shares nothing.
      name: `a key of the checkout`,
      history: { constructed: `made: worktree, an origin` },
      law: KEY,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `same` ? { ...row, value: false } : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Cache directory.

// Where the environment comes from: given; the CLI's own unwatched copy
// (`globalThis.__oracleGapsEnv`, which inputs.mjs sets); or the process's,
// when that copy is absent. The last two are the CLI's own call, on this
// machine's platform and home.
const SOURCES = [`given`, `the CLI's copy`, `the process`]
const cacheArbitrary = fc.record({
  platform: fc.constantFrom(`darwin`, `linux`, `win32`),
  xdg: fc.constantFrom(`unset`, `absolute`, `relative`),
  localAppData: fc.boolean(),
  from: fc.constantFrom(...SOURCES),
})
const platformOf = (plan) =>
  plan.from === `given` ? plan.platform : process.platform
const HOME = { darwin: `/Users/u`, linux: `/home/u`, win32: `C:\\Users\\u` }
const XDG = {
  darwin: `/x/cache`,
  linux: `/x/cache`,
  win32: `C:\\x\\cache`,
}
const envOf = (plan) => ({
  ...(plan.xdg === `absolute` ? { XDG_CACHE_HOME: XDG[platformOf(plan)] } : {}),
  ...(plan.xdg === `relative` ? { XDG_CACHE_HOME: `cache` } : {}),
  ...(plan.localAppData
    ? { LOCALAPPDATA: `C:\\Users\\u\\AppData\\Local` }
    : {}),
})
// The model: win32's LOCALAPPDATA when set; else XDG_CACHE_HOME when it is
// absolute; else the home's .cache.
const cacheModel = (plan) => {
  const platform = platformOf(plan)
  const home = plan.from === `given` ? HOME[platform] : homedir()
  return {
    dir:
      platform === `win32` && plan.localAppData
        ? `C:\\Users\\u\\AppData\\Local`
        : plan.xdg === `absolute`
          ? XDG[platform]
          : platform === `win32`
            ? `${home}\\.cache`
            : `${home}/.cache`,
  }
}
const cacheReach = (plan) => [
  `on ${platformOf(plan)}`,
  `environment: ${plan.from}`,
  `XDG_CACHE_HOME ${plan.xdg}`,
  ...(plan.localAppData ? [`LOCALAPPDATA set`] : []),
]

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-place.cache-directory`,
  owns: [`oracle-gaps/evidence.mjs#cacheDirectoryOf`],
  law: {
    statement: `For every environment and platform, the stores are in the user's cache directory: on win32 LOCALAPPDATA when it is set; else XDG_CACHE_HOME when it is an absolute path; else the home directory's .cache.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: ".cache sounds better for more permanent reuses"; XDG Base Directory specification (XDG_CACHE_HOME, absolute paths only).`,
    limits: `Fixed home directories; the platform is an input. A daemon opens its store once, in the cache directory of the environment that started it: a later check whose XDG_CACHE_HOME or LOCALAPPDATA names another cache uses the daemon's until the daemon restarts (decision by Kyle Mathews, 2026-12-23, review R2-A1: a known limit).`,
  },
  histories: {
    arbitrary: cacheArbitrary,
    fixedSeeds: [20261222],
    runs: 60,
    states: [
      ...SOURCES.map((from) => `environment: ${from}`),
      `on darwin`,
      `on linux`,
      `on win32`,
      `XDG_CACHE_HOME unset`,
      `XDG_CACHE_HOME absolute`,
      `XDG_CACHE_HOME relative`,
      `LOCALAPPDATA set`,
    ],
    measured: [],
    constructed: [
      ...[`darwin`, `linux`, `win32`].flatMap((platform) =>
        [`unset`, `absolute`, `relative`].map((xdg) => ({
          name: `on ${platform}, XDG_CACHE_HOME ${xdg}`,
          enters: [
            `environment: given`,
            `on ${platform}`,
            `XDG_CACHE_HOME ${xdg}`,
          ],
          build: () => ({ platform, xdg, localAppData: false, from: `given` }),
        })),
      ),
      ...SOURCES.slice(1).flatMap((from) =>
        [`unset`, `absolute`].map((xdg) => ({
          name: `${from}, XDG_CACHE_HOME ${xdg}`,
          enters: [`environment: ${from}`, `XDG_CACHE_HOME ${xdg}`],
          build: () => ({
            platform: process.platform,
            xdg,
            localAppData: false,
            from,
          }),
        })),
      ),
      {
        name: `LOCALAPPDATA set`,
        enters: [`LOCALAPPDATA set`, `on win32`, `XDG_CACHE_HOME absolute`],
        build: () => ({
          platform: `win32`,
          xdg: `absolute`,
          localAppData: true,
          from: `given`,
        }),
      },
    ],
  },
  model: cacheModel,
  driver: (plan, observe) => {
    if (plan.from === `given`)
      try {
        observe(
          `dir`,
          cacheDirectoryOf({
            env: envOf(plan),
            platform: plan.platform,
            home: HOME[plan.platform],
          }),
        )
      } catch (error) {
        observe(`error`, error instanceof Error ? error.message : String(error))
      }
    else {
      const names = [`XDG_CACHE_HOME`, `LOCALAPPDATA`]
      const saved = {
        copy: globalThis.__oracleGapsEnv,
        ...Object.fromEntries(names.map((name) => [name, process.env[name]])),
      }
      const env = envOf(plan)
      const put = (name, value) => {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      try {
        if (plan.from === `the CLI's copy`) {
          globalThis.__oracleGapsEnv = env
          // The process's own environment names another directory.
          for (const name of names) put(name, XDG[process.platform])
        } else {
          delete globalThis.__oracleGapsEnv
          for (const name of names) put(name, env[name])
        }
        observe(`dir`, cacheDirectoryOf())
      } catch (error) {
        observe(`error`, error instanceof Error ? error.message : String(error))
      } finally {
        globalThis.__oracleGapsEnv = saved.copy
        for (const name of names) put(name, saved[name])
      }
    }
    for (const state of cacheReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(CACHE, trace) ??
    differs(`dir`, CACHE, seenOf(trace)(`dir`), expected.dir) ??
    pass,
  calibrations: [
    {
      // The OS temp directory, which a reboot cleans.
      name: `the temp directory`,
      history: { constructed: `on linux, XDG_CACHE_HOME unset` },
      law: CACHE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `dir` ? { ...row, value: `/tmp` } : row,
        ),
    },
  ],
})
