// What makes a stored run portable between checkouts: the store law
// (decision by Kyle Mathews, KyleAMathews, 2026-12-21):
//
//   A stored run is reused when every repository file it read has the same
//   content, named by its path relative to the repository root, and every
//   dependency package it loaded has the same lockfile version and
//   integrity. A change inside node_modules that the lockfile does not show
//   may be reused stale. The store is keyed by the repository and package,
//   not the checkout's location, so a fresh clone and install at the same
//   commit on the same machine reuses it.
//
// Inside a check every path stays absolute. Three things make the stored text
// the same in two checkouts:
//   - `repositoryOf` and `storeKeyOf`: the store's key is the repository's
//     identity and the package's path relative to its root;
//   - `pathCodec`: the stored text names each known root (the repository,
//     this CLI's package, the package's state directory) by a placeholder,
//     which a read gives back as the current checkout's root;
//   - `storeView`: what a stored input is and what it holds now, over a
//     `world` that answers for the file system and the environment. An input
//     under an installed package is one input, the package
//     (`dep:<its directory>`), hashed by its name, version, and lockfile
//     integrity, so no file of the package is hashed to judge it; a `.git`
//     entry is judged by its existence; a variable's value names repository
//     paths relative to the root; and inputs are kept in the order of their
//     stored keys.
// The key decides only which runs share a store, never a verdict: every
// lookup still judges every input that a stored run names.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { posix as pathPosix, relative } from 'node:path'
import { posix } from './paths.mjs'

const sha1 = (text) => createHash(`sha1`).update(text).digest(`hex`)

// The variables that tie git to one repository (`git rev-parse
// --local-env-vars`): a CLI that a git hook starts inherits the hook's, which
// would make every directory read as that repository.
const GIT_LOCATION = new Set([
  `GIT_ALTERNATE_OBJECT_DIRECTORIES`,
  `GIT_CONFIG`,
  `GIT_CONFIG_PARAMETERS`,
  `GIT_CONFIG_COUNT`,
  `GIT_OBJECT_DIRECTORY`,
  `GIT_DIR`,
  `GIT_WORK_TREE`,
  `GIT_IMPLICIT_WORK_TREE`,
  `GIT_GRAFT_FILE`,
  `GIT_INDEX_FILE`,
  `GIT_NO_REPLACE_OBJECTS`,
  `GIT_REPLACE_REF_BASE`,
  `GIT_PREFIX`,
  `GIT_SHALLOW_FILE`,
  `GIT_COMMON_DIR`,
])

/** The output of a git command in `dir`, trimmed, or undefined. */
const gitIn = (dir, args) => {
  try {
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !GIT_LOCATION.has(name)),
    )
    const run = spawnSync(`git`, [`-C`, dir, ...args], {
      encoding: `utf8`,
      env,
    })
    const text = run.status === 0 ? run.stdout.trim() : ``
    return text === `` ? undefined : text
  } catch {
    return undefined
  }
}

/**
 * A remote URL with what differs between two clones of one repository taken
 * out: the protocol, the user and any token, an scp-style `host:` colon, a
 * port, the `.git` suffix, a trailing slash, and, for a hosted one, case.
 * `git@github.com:TanStack/oracles.git` and `https://github.com/TanStack/oracles`
 * name one repository. A remote that is a path on this machine (`/srv/git/x`,
 * `file:///srv/git/x`) names it by that path, whose case counts.
 */
export function normalizeRemote(url) {
  let text = url.trim()
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ``)
  text = text.replace(/^[^@/]*@/, ``)
  // A port names no other repository.
  text = text.replace(/^([^/:]+):\d+(?=\/|$)/, `$1`)
  // scp-style `host:path`, not a `host:port/` and not a drive letter.
  text = text.replace(/^([^/:]{2,}):(?!\d+(\/|$))/, `$1/`)
  text = text.replace(/\/+$/, ``).replace(/\.git$/, ``)
  // A hosted origin is compared without case (decision by Kyle Mathews,
  // 2026-12-22: hosts treat a repository's path so); a path on this machine
  // (no host before its first slash) keeps its case.
  return text.startsWith(`/`) ? text : text.toLowerCase()
}

/**
 * A repository's identity, which every clone of it shares: its origin remote,
 * normalized; without one, its root commit (the first of its root commits by
 * name), which a clone keeps too; without git, its root's own path, so its
 * store is shared by no other checkout.
 *
 * @param {{ root?: string, remote?: string, rootCommits?: ReadonlyArray<string> }} repository
 */
export const identityOf = ({ root, remote, rootCommits = [] }) =>
  remote !== undefined
    ? `remote:${normalizeRemote(remote)}`
    : rootCommits.length > 0
      ? `commit:${[...rootCommits].sort()[0]}`
      : `path:${posix(root)}`

/**
 * The directories above `root`, nearest first, to the file system's root:
 * `/`, or a drive's root (`C:/`) for a win32 path.
 */
export function ancestorsAbove(root) {
  const found = []
  for (let at = pathPosix.dirname(root); ; at = pathPosix.dirname(at)) {
    if (/^[A-Za-z]:$/.test(at)) return [...found, `${at}/`]
    found.push(at)
    if (pathPosix.dirname(at) === at) return found
  }
}

/** A store's key: a repository's identity and the package's path in it. */
export const storeKeyFor = ({ identity, packagePath }) =>
  sha1(JSON.stringify([identity, packagePath])).slice(0, 16)

/** The path of `pkg` relative to `root`, `.` for the root itself. */
export const packagePathIn = (root, pkg) =>
  posix(relative(posix(root), posix(pkg))) || `.`

/** The directory a local origin names (`/x`, `file:///x`, `C:\\x`), or undefined. */
const localOrigin = (remote) =>
  remote.startsWith(`file://`)
    ? decodeURI(remote.slice(`file://`.length))
    : /^(\/|[A-Za-z]:[\\/])/.test(remote)
      ? remote
      : undefined

/**
 * A reader of the repository that holds a package (a real path): its root,
 * the top level of its git work tree (the package itself without git), and
 * its identity (`identityOf`). An origin that is a local repository (a clone
 * of a checkout on this machine) names that repository's identity, back
 * through local clones; one whose repository is gone names the clone's own
 * first root commit (decision by Kyle Mathews, 2026-12-22). It asks
 * `git(dir, args)` (the command's trimmed output, or undefined) once per
 * package, and names the top level by `realpath`, as the CLI names the
 * package.
 */
export function repositoryReader({ git, realpath }) {
  const repositories = new Map()
  // A repository's identity from its own git (also a bare one): its origin,
  // followed while it is a local repository not yet passed; else its first
  // root commit; else undefined (no repository there).
  const identityAt = (dir, passed) => {
    const remote = git(dir, [`config`, `--get`, `remote.origin.url`])
    const local = remote === undefined ? undefined : localOrigin(remote)
    if (local === undefined && remote !== undefined)
      return identityOf({ remote })
    if (local !== undefined && !passed.has(local)) {
      const named = identityAt(local, new Set([...passed, local]))
      if (named !== undefined) return named
    }
    const rootCommits =
      git(dir, [`rev-list`, `--max-parents=0`, `HEAD`])?.split(/\s+/) ?? []
    return rootCommits.length > 0 ? identityOf({ rootCommits }) : undefined
  }
  return (pkg) => {
    const known = repositories.get(pkg)
    if (known) return known
    const top = git(pkg, [`rev-parse`, `--show-toplevel`])
    const root = top === undefined ? posix(pkg) : posix(realpath(top))
    const found = {
      root,
      identity:
        (top === undefined ? undefined : identityAt(pkg, new Set([root]))) ??
        identityOf({ root }),
    }
    repositories.set(pkg, found)
    return found
  }
}

/** The repository that holds `pkg`, read with this machine's git. */
export const repositoryOf = repositoryReader({
  git: gitIn,
  realpath: (dir) => realpathSync.native(dir),
})

/** A package's store key: its repository's identity and its path in it. */
export function storeKeyOf(pkg) {
  const { identity, root } = repositoryOf(pkg)
  return storeKeyFor({ identity, packagePath: packagePathIn(root, pkg) })
}

// The placeholder of a root in stored text. No path holds `<` and `>` around
// this name, and JSON keeps them as they are.
const tokenOf = (name) => `<oracle-gaps:${name}>`

/**
 * The codec between the JSON text a check holds and the text a store keeps.
 * Every text it takes is JSON, so a root is spelled as JSON escapes it (a
 * quote or a backslash in its name), and a placeholder reads back in that
 * spelling in every checkout. `roots` are [absolute path, name] pairs.
 * `encode` names every path under a
 * root by the root's placeholder (`<oracle-gaps:repo>/src/a.ts`). A root is
 * taken only as a whole path: at the start of a path (after a character that
 * no path holds, a JSON escape such as `\\n`, or `file://`, or `file:///`
 * before a drive letter), and before a separator, a quote or the end of the
 * text, so `/w/repo` names nothing in `/w/repo-2`, `/w/repo copy` or
 * `/x/w/repo`. Where roots follow each other (Vite looks for an absolute id
 * under its root, `/w/repo/w/repo/src/a.ts`), each is taken, and so is a root
 * later in a path that began at a root (`/w/repo/x/w/repo/x`, when Vite's
 * root is the directory `x` below a root). At one place the
 * longest root is taken, so a root inside another (this CLI inside the
 * repository) is named the same in every checkout where it is inside. A root
 * is also matched as a file URL's path with escapes (after `file://`, by its
 * URL placeholder, which reads back with the escapes the current root needs)
 * and, on win32
 * (`platform`), in its native spelling as JSON escapes it. `roots` holds at
 * least one root, none of them the file system's root. `decode` gives each placeholder the
 * current root. In one checkout, `decode(encode(text))` is `text` for any
 * JSON text that holds no placeholder.
 */
export function pathCodec(roots, { platform = process.platform } = {}) {
  // What encode looks for, and what decode gives back: every spelling of each
  // root decodes in every checkout, also one this checkout's root never takes
  // (a file URL's escapes, when only the other checkout's root has a space).
  /** @type {Array<[string, string]>} */
  const pairs = []
  /** @type {Array<[string, string]>} */
  const spellings = []
  // A root in a file URL's path, by its URL placeholder, also where its
  // spelling needs no escape: in a checkout whose root a URL escapes (a
  // space), it reads back escaped.
  /** @type {Array<[string, string]>} */
  const urls = []
  const inJson = (text) => JSON.stringify(text).slice(1, -1)
  for (const [path, name] of roots) {
    const root = posix(path, platform).replace(/\/+$/, ``)
    const json = inJson(root)
    const url = encodeURI(root)
    const native = inJson(root.replaceAll(`/`, `\\`))
    spellings.push(
      [json, tokenOf(name)],
      [url, tokenOf(`${name}:url`)],
      [native, tokenOf(`${name}:native`)],
    )
    pairs.push([json, tokenOf(name)])
    urls.push([url, tokenOf(`${name}:url`)])
    if (platform === `win32`) pairs.push([native, tokenOf(`${name}:native`)])
  }
  const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, `\\$&`)
  const toToken = new Map(pairs)
  const toUrl = new Map(urls)
  const toLiteral = new Map(
    spellings.map(([literal, token]) => [token, literal]),
  )
  /** @param {Iterable<string>} literals */
  const alternativesOf = (literals) =>
    [...literals]
      .sort((a, b) => b.length - a.length)
      .map(escape)
      .join(`|`)
  const alternatives = alternativesOf(toToken.keys())
  const urlAlternatives = alternativesOf(toUrl.keys())
  // Where a root ends: before a separator, a quote, or the end of the text.
  // Any other character (a space, `#`, `.`) may continue a sibling's name
  // (`repo copy`, `repo.bak`), which is no path under the root.
  const end = `(?=[/\\\\"'\`]|$)`
  const roots_ = new RegExp(
    `(?<=^|[^\\w.~+@%/-]|\\\\[nrt])(?:${alternatives})+${end}`,
    `g`,
  )
  const inUrl = new RegExp(`(?<=file:///?)(?:${urlAlternatives})+${end}`, `g`)
  // A root inside a path that began at a root: Vite looks for an absolute id
  // under its root, which may be a directory below a root
  // (`<cli>/oracle-gaps` and then `/w/repo/packages/oracles/oracle-gaps`).
  // The path goes on through names and separators, a win32 one as JSON
  // writes it (two backslashes); a JSON escape (`\\n`) ends it. In a file
  // URL's path, the root is named by its URL placeholder.
  const nestedAfter = (token, choices) =>
    new RegExp(
      `(?<=<oracle-gaps:${token}>(?:[\\w.~+@%/-]|\\\\\\\\)*)(?:${choices})+${end}`,
      `g`,
    )
  const nested = nestedAfter(`\\w+(?::native)?`, alternatives)
  const nestedInUrl = nestedAfter(`\\w+:url`, urlAlternatives)
  const one = new RegExp(alternatives, `g`)
  const oneUrl = new RegExp(urlAlternatives, `g`)
  const tokens = new RegExp([...toLiteral.keys()].map(escape).join(`|`), `g`)
  const named = (run) => run.replace(one, (literal) => toToken.get(literal))
  const namedInUrl = (run) =>
    run.replace(oneUrl, (literal) => toUrl.get(literal))
  const encode = (text) => {
    let next = text.replace(inUrl, namedInUrl).replace(roots_, named)
    for (let before = ``; before !== next && next.includes(`<oracle-gaps:`);) {
      before = next
      next = next.replace(nested, named).replace(nestedInUrl, namedInUrl)
    }
    return next
  }
  const decode = (text) =>
    text.includes(`<oracle-gaps:`)
      ? text.replace(tokens, (token) => toLiteral.get(token))
      : text
  return { encode, decode }
}

/**
 * The integrity of each `name@version` that a lockfile pins: pnpm-lock.yaml
 * (lockfile versions 5 to 9), package-lock.json (versions 1 to 3), and
 * yarn.lock (classic and berry). A package without an integrity (a git or a
 * directory dependency) is pinned by what its resolution names. Another
 * lockfile, or one that does not parse, pins nothing.
 */
export function lockfileIndex(file, text) {
  const index = new Map()
  // A version installed twice with two pins (two sources) has none: the
  // lockfile does not say which one a test loaded.
  const twice = new Set()
  const pins = {
    set: (key, pin) => {
      if (index.has(key) && index.get(key) !== pin) twice.add(key)
      index.set(key, pin)
    },
  }
  const read = readers[file.split(/[\\/]/).at(-1)]
  try {
    read?.(text, pins)
  } catch {
    // A lockfile that does not parse pins nothing it did not reach.
  }
  for (const key of twice) index.delete(key)
  return index
}

// The package name in a spec: what comes before the last `@` that is not a
// scope's (`@scope/bar@^1.0.0`, `foo@npm:^1.0.0`).
const nameOf = (spec) => spec.slice(0, spec.lastIndexOf(`@`))

// pnpm: each entry of the `packages:` section (`  foo@1.0.0:`, quoted,
// `/foo@1.0.0(peer@1):` from version 6, `/foo/1.0.0_peer@1:` before), and the
// integrity or the resolution its own lines give. A lockfile without that
// section, or with an entry it cannot read, throws: it pins nothing more.
function readPnpm(text, index) {
  const [, section] = /^packages:[^\n]*\n((?:(?: [^\n]*)?\n)*)/m.exec(
    `${text}\n`,
  )
  for (const [, key, body] of section.matchAll(
    /^ {2}(\S[^\n]*):[ \t]*\n((?: {4}[^\n]*\n)*)/gm,
  )) {
    const spec = key
      .replace(/^['"]|['"]$/g, ``)
      .replace(/^\//, ``)
      .replace(/\(.*$/, ``)
    const pair =
      /^(@[^/@]+\/[^/@]+|[^/@]+)@(.+)$/.exec(spec) ??
      /^(@[^/]+\/[^/]+|[^/]+)\/(.+)$/.exec(spec)
    const pinned =
      /\bintegrity:\s*([^,}\s]+)/.exec(body) ??
      /\b(?:tarball|commit|directory|repo):\s*([^,}\s]+)/.exec(body)
    // A key that names a tarball file gives the version beside it.
    const version =
      /^ {4}version:\s*['"]?([^'"\s]+)/m.exec(body)?.[1] ??
      pair[2].replace(/_.*$/, ``)
    index.set(`${pair[1]}@${version}`, pinned[1].replace(/^['"]|['"]$/g, ``))
  }
}

// npm: each entry under `packages` (version 2 and 3, by its path) or nested
// under `dependencies` (version 1), with its version and its integrity, else
// its resolution. An entry with no version (a workspace link) or no pin (a
// bundled package) pins nothing.
function readNpm(text, index) {
  const lock = JSON.parse(text)
  const pin = (name, entry) => {
    const value = entry.integrity ?? entry.resolved
    if (entry.version !== undefined && value !== undefined)
      index.set(`${name}@${entry.version}`, value)
  }
  for (const [at, entry] of Object.entries(lock.packages ?? {}))
    pin(entry.name ?? at.split(`node_modules/`).at(-1), entry)
  const walk = (dependencies) => {
    for (const [name, entry] of Object.entries(dependencies ?? {})) {
      pin(name, entry)
      walk(entry.dependencies)
    }
  }
  walk(lock.dependencies)
}

// yarn: each block, named by its header's specs (`"foo@^1.0.0", foo@~1:`),
// with its version and its integrity (classic) or checksum (berry), else its
// resolution. A block with no version or no pin (a `file:` package) pins
// nothing.
function readYarn(text, index) {
  let names = []
  let fields = {}
  const close = () => {
    const pin =
      fields.integrity ??
      fields.checksum ??
      fields.resolved ??
      fields.resolution
    if (fields.version !== undefined && pin !== undefined)
      for (const name of names) index.set(`${name}@${fields.version}`, pin)
  }
  for (const line of `${text}\n`.split(/\r?\n/)) {
    if (/^\S/.test(line) || line === ``) {
      close()
      names = line
        .replace(/:\s*$/, ``)
        .split(`,`)
        .map((spec) => nameOf(spec.trim().replace(/^"|"$/g, ``)))
        .filter(Boolean)
      fields = {}
      continue
    }
    // A block's own fields, two spaces in: `version "1.0.0"` (classic) or
    // `version: 1.0.0` (berry).
    const field = /^ {2}(\w+):?\s+"?([^"\s]+)"?\s*$/.exec(line)
    if (field) fields[field[1]] ??= field[2]
  }
}

// The reader of each lockfile, by its file name.
const readers = {
  'pnpm-lock.yaml': readPnpm,
  'package-lock.json': readNpm,
  'yarn.lock': readYarn,
}

// A path in a key: what follows the key's kind (`fs:`), or the whole key for
// a module, which is named by its absolute path alone.
const KINDS = /^(fs|stat|statx|dir|dirs):/
const pathOfKey = (key) => {
  const kind = KINDS.exec(key)
  return kind ? key.slice(kind[0].length) : key
}

/**
 * The lockfile that pins `pkg`'s dependencies: the nearest `pnpm-lock.yaml`,
 * `package-lock.json` or `yarn.lock` from the package up, by `exists`.
 */
export function lockfileFor(pkg, exists) {
  // The package's directory, then each above it, down to the file system's
  // root: on a drive, `C:/`, never `C:` or the current directory.
  for (const dir of [pkg, ...ancestorsAbove(pkg)]) {
    const name = LOCKFILES.find((file) => exists(pathPosix.join(dir, file)))
    if (name !== undefined) return pathPosix.join(dir, name)
  }
  return undefined
}
const LOCKFILES = [`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`]

/**
 * The world a store's view (`storeView`) reads on a file system: `fs` gives a
 * path's real path and a file's text, each undefined when there is none. A
 * package's manifest is its `package.json`, and its pins are those of the
 * package's lockfile (`lockfileFor`); a manifest or lockfile that does not
 * parse names nothing.
 */
export const worldOf = ({ pkg, fs, hash, env, names }) => ({
  realpath: fs.realpath,
  manifest: (dir) => {
    try {
      return JSON.parse(fs.text(pathPosix.join(dir, `package.json`)))
    } catch {
      return undefined
    }
  },
  pins: () => {
    const file = lockfileFor(pkg, (at) => fs.text(at) !== undefined)
    try {
      return lockfileIndex(file, fs.text(file))
    } catch {
      return new Map()
    }
  },
  hash,
  env,
  names,
})

/**
 * A check's global key, over the stored text (`codec`), so two checkouts of
 * one repository give one key: the files it hashes, each a path and its
 * hash, in the caller's order; the reads its contexts made as they warmed,
 * stored; and the rest of what decides a run.
 */
export const globalKeyOf = ({ codec, files, warm, rest }) =>
  sha1(codec.encode(JSON.stringify([files, warm, ...rest])))

/**
 * A unit's id: its check's global key, its file, spec, select and ignored
 * tests, over the stored text. An absent select or ignore list is `null`.
 */
export const unitIdOf = ({ codec, globalKey, file, spec, select, ignore }) =>
  sha1(codec.encode(JSON.stringify([globalKey, file, spec, select, ignore])))

/**
 * A unit's stored inputs with those that many units read alike (a variable,
 * a file under node_modules) moved into one set, which the unit names by the
 * hash of its stored text, so two checkouts name one set alike. Returns the
 * inputs to store, and the set to store beside them, if any.
 */
export function sharedSet(codec, inputs) {
  const common = []
  const own = []
  for (const input of inputs)
    (input[0].startsWith(`env:`) || input[0].includes(`/node_modules/`)
      ? common
      : own
    ).push(input)
  if (common.length < 2) return { inputs }
  const path = `shared:${sha1(codec.encode(JSON.stringify(common)))}`
  return { inputs: [...own, [path, `held`]], set: { path, inputs: common } }
}

/**
 * What the store keeps of a run's inputs, and what each holds now, for the
 * package `pkg` in the repository at `root`, whose stored text names `roots`
 * by placeholders (`pathCodec`). The `world` answers for the file system and
 * the environment, so the rules are the same whether a check or an oracle asks:
 *
 *   realpath(path)  the real path, or undefined for a missing one
 *   manifest(dir)   the parsed package.json in a real directory, or undefined
 *   pins()          the lockfile's pins (`lockfileIndex`)
 *   hash(key, at)   an input's raw hash now, as the read watch takes it
 *   env(name)       a variable's value now, or undefined
 *   names()         the variables' names now
 *
 * `stored(inputs)` gives a run's `[key, hash]` inputs as the store keeps
 * them, one per stored key, in the order of their stored text;
 * `storedLog(log)` keeps one per read, in its order, as a log needs.
 * `now(key, at)` gives what a stored key holds now. What is installed, each
 * package's hash, and each find-up answer is taken once per check: `forget()`
 * starts the next one, as a daemon does between checks.
 *
 * - An input under `node_modules/<name>` (`@scope/name` for a scope), outside
 *   `pkg`'s own files, is one input, the package (`dep:<dir>`), when an
 *   installed package is there (`installedAt`) or nothing is.
 * - A read of a `.git` entry is judged by its existence: a clone's `.git`
 *   directory and a worktree's `.git` file are the same input.
 * - A variable's value is hashed with its repository paths relative
 *   (`codec.encode` of its JSON), so PWD in one checkout matches PWD in
 *   another.
 * - A read of a file name in a directory above `root` (a find-up search,
 *   such as Vite's for a workspace root) is one input per name and kind,
 *   `above:<kind>:<name>`: the nearest ancestor of `root` where the name
 *   exists, by its path and what it holds, or `missing`. A read of an
 *   ancestor directory itself is no input (`above:ancestor`): it exists
 *   while `root` does. So checkouts at different places on one machine read
 *   the same inputs above their roots (decision by Kyle Mathews, 2026-12-22).
 */
export function storeView({ pkg, root, roots, world }) {
  const codec = pathCodec(roots)
  const found = new Map()
  const hashes = new Map()
  const nearest = new Map()
  let index
  const ownRoot = posix(pkg).replace(/\/+$/, ``)
  const repoRoot = posix(root).replace(/\/+$/, ``)
  const within = (dir, path) => path === dir || path.startsWith(`${dir}/`)
  const ancestors = ancestorsAbove(repoRoot)
  /**
   * What is installed at `dir` now: `missing`, `other` (no installed
   * package), or a `package` with the name and version its manifest gives.
   * An installed package is a directory under a node_modules, by its real
   * path, whose package.json names a name and a version that the lockfile
   * pins, as a package manager installs it. A link to a directory outside
   * every node_modules (a workspace package, or a checkout beside this one),
   * a directory without such a manifest (`.pnpm`, `.bin`, `.vite`), a package
   * the lockfile does not pin (a fixture in the repository, a package outside
   * it: decision by Kyle Mathews, 2026-12-22), and a file are no installed
   * package: their files are judged by their text.
   */
  const installedAt = (dir) => {
    if (found.has(dir)) return found.get(dir)
    const real = world.realpath(dir)
    const manifest = real?.includes(`/node_modules/`)
      ? world.manifest(real)
      : undefined
    const spec = `${manifest?.name}@${manifest?.version}`
    index ??= world.pins()
    const what =
      real === undefined
        ? { kind: `missing` }
        : typeof manifest?.name === `string` &&
            typeof manifest.version === `string` &&
            index.has(spec)
          ? { kind: `package`, spec }
          : { kind: `other` }
    found.set(dir, what)
    return what
  }
  /** The directory of the installed package `path` is in, or undefined. */
  const dirOf = (path) => {
    const at = path.lastIndexOf(`/node_modules/`)
    if (at < 0) return undefined
    // The package's own files, even where the package itself is installed
    // under a node_modules; its own node_modules holds dependencies.
    if (within(ownRoot, path) && at < ownRoot.length) return undefined
    const rest = path.slice(at + `/node_modules/`.length).split(`/`)
    const name = rest.slice(0, rest[0].startsWith(`@`) ? 2 : 1).join(`/`)
    const dir = `${path.slice(0, at)}/node_modules/${name}`
    // An absent package is one input too: a lookup that found nothing there
    // finds a package that an install adds.
    return installedAt(dir).kind === `other` ? undefined : dir
  }
  /** An installed package's hash: its name, version, and lockfile pin. */
  const depHash = (dir) => {
    if (hashes.has(dir)) return hashes.get(dir)
    const what = installedAt(dir)
    const hash =
      what.kind === `package`
        ? sha1(`${what.spec}\0${index.get(what.spec)}`)
        : what.kind
    hashes.set(dir, hash)
    return hash
  }
  /** The ancestors that have the name now, nearest first. */
  const holders = (kind, name, at) => {
    const known = nearest.get(`${kind}:${name}`)
    if (known) return known
    const found = ancestors.filter(
      (dir) =>
        world.hash(`${kind}:${pathPosix.join(dir, name)}`, at) !== `missing`,
    )
    nearest.set(`${kind}:${name}`, found)
    return found
  }
  // A read above the repository, by its rank among the ancestors that have
  // the name (decision by Kyle Mathews, 2026-12-22): `above:<kind>:<name>:<r>`
  // for the r-th nearest that has it. A look that finds none names the next
  // one farther up (none, past the last), so a file that appears where it
  // looked moves the ranks it names. `above:ancestor` for a directory above
  // it; undefined for any other read.
  const aboveOf = (key) => {
    const kind = /^(fs|stat|statx):/.exec(key)?.[1]
    if (kind === undefined) return undefined
    const at = pathPosix.normalize(key.slice(kind.length + 1))
    if (within(repoRoot, at)) return undefined
    if (ancestors.includes(at)) return `above:ancestor`
    const dir = pathPosix.dirname(at)
    if (!ancestors.includes(dir)) return undefined
    const name = pathPosix.basename(at)
    const found = holders(kind, name)
    const rank = found.filter(
      (each) => ancestors.indexOf(each) < ancestors.indexOf(dir),
    ).length
    return `above:${kind}:${name}:${rank}`
  }
  /**
   * For a read of the topmost directory's file of a name that it holds, the
   * key of the rank past it (none there); else undefined.
   */
  const pastTop = (key, above) => {
    const kind = /^(fs|stat|statx):/.exec(key)?.[1]
    if (kind === undefined || !above.startsWith(`above:${kind}:`)) return
    const at = pathPosix.normalize(key.slice(kind.length + 1))
    if (pathPosix.dirname(at) !== ancestors.at(-1)) return
    const rank = Number(above.slice(above.lastIndexOf(`:`) + 1))
    return holders(kind, pathPosix.basename(at))[rank] === ancestors.at(-1)
      ? `${above.slice(0, above.lastIndexOf(`:`))}:${rank + 1}`
      : undefined
  }
  /** The r-th nearest ancestor's file of the name, by its content. */
  const rankHash = (above, at) => {
    const [, kind, ...rest] = above.split(`:`)
    const rank = Number(rest.pop())
    const name = rest.join(`:`)
    const dir = holders(kind, name, at)[rank]
    if (dir === undefined) return `missing`
    return sha1(world.hash(`${kind}:${pathPosix.join(dir, name)}`, at))
  }
  const isGit = (key) =>
    /^(fs|stat|statx):/.test(key) && /(^|\/)\.git$/.test(key)
  // A variable by its value, its repository paths named relative; a prefix
  // (`VITE_*`) by the names the environment holds under it.
  const envHash = (name) => {
    if (name.endsWith(`*`)) {
      const prefix = name.slice(0, -1)
      return sha1(
        world
          .names()
          .filter((each) => each.startsWith(prefix))
          .sort()
          .join(`\0`),
      )
    }
    const value = world.env(name)
    return sha1(
      value === undefined ? `unset` : codec.encode(JSON.stringify(value)),
    )
  }
  /** What a stored key holds now. */
  const now = (key, at) => {
    if (key === `above:ancestor`) return `ancestor`
    if (key.startsWith(`above:`)) return rankHash(key, at)
    if (key.startsWith(`dep:`)) return depHash(key.slice(4))
    if (key.startsWith(`env:`)) return envHash(key.slice(4))
    if (isGit(key))
      return world.hash(key, at) === `missing` ? `missing` : `present`
    return world.hash(key, at)
  }
  /**
   * A read's key and hash as the store keeps them. A package's file or a
   * file above the root that changed since the read is kept as `moved`,
   * which nothing holds: the stored name (a version, the nearest ancestor)
   * no longer says what the run read.
   */
  const storedOne = ([key, hash]) => {
    const path = pathOfKey(key)
    const dir = path === undefined ? undefined : dirOf(path)
    const as = (stored, now) => [
      stored,
      world.hash(key) === hash ? now() : `moved`,
    ]
    if (dir !== undefined) return as(`dep:${dir}`, () => depHash(dir))
    const above = aboveOf(key)
    if (above !== undefined) return as(above, () => now(above))
    // A variable keeps the hash taken at its read; a child's read, which
    // logs none, takes the runner's value.
    if (key.startsWith(`env:`)) return [key, hash ?? envHash(key.slice(4))]
    if (isGit(key)) return [key, hash === `missing` ? `missing` : `present`]
    return [key, hash]
  }
  return {
    codec,
    now,
    // One input per stored key (the inputs under one package are one), in
    // the order of their stored text, which two checkouts share.
    stored: (inputs) => {
      // Reads that one stored input stands for (a package's files) are one,
      // and one that moved since its read keeps it moved.
      const byText = new Map()
      const keep = (kept) => {
        const text = codec.encode(JSON.stringify(kept[0]))
        if (byText.get(text)?.[1] !== `moved`) byText.set(text, kept)
      }
      for (const input of inputs) {
        const kept = storedOne(input)
        keep(kept)
        // A walk that reached the top directory found every file of the name
        // there is: none past its last one, which a walk that saw the top's
        // file holds too, so walks from any depth store one set.
        const past = pastTop(input[0], kept[0])
        if (past !== undefined) keep([past, now(past)])
      }
      return [...byText.keys()].sort().map((text) => byText.get(text))
    },
    storedLog: (log) => log.map(storedOne),
    forget() {
      found.clear()
      hashes.clear()
      nearest.clear()
      index = undefined
    },
  }
}
