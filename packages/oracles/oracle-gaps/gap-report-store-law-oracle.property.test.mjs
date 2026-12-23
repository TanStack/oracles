/**
 * Budget: every campaign of this file ends within 10 s (`timeout`), and the
 * file within seconds (AGENTS.md: every feedback loop has a time budget).
 *
 * This oracle owns the store law: what the evidence store keeps of a run in
 * one checkout, and whether another checkout of the same repository reuses
 * it. It owns `oracle-gaps/portable.mjs`'s decisions, checked on the stored
 * text, on that text read back in the second checkout, on its reuse verdict
 * there, on the store's key, and on the lockfile pins.
 *
 * ```js
 * codecB.decode(codecA.encode(`fs:/home/u/a/repo/src/a.ts`)) // → `fs:/w/clone/src/a.ts`
 * reused(B, stored(A, reads))                // → true when no repository file, installed package, find-up file or variable it read changed
 * reused(B, …) after `pnpm up` of a package it loaded  // → false
 * reused(B, …) after an edit inside that package that keeps its version // → true
 * storeKeyFor(A) === storeKeyFor(B)          // → true for one repository and package path
 * lockfileIndex('pnpm-lock.yaml', text).get('foo@1.0.0') // → its integrity
 * ```
 *
 * Why does a fresh worktree of the same commit compute everything again? A
 * run reads more than the repository's files: Vite looks for a workspace
 * root in every directory above the repository (`../lerna.json`,
 * `../../lerna.json`, ...), a shell names the checkout in PWD, a worktree's
 * `.git` is a file where a clone's is a directory. Each of those names the
 * checkout's place, so a store keyed by them is never shared.
 *
 * The parts. The roots: the repository, this CLI's package, and the package's
 * state directory, whose paths the stored text names by placeholders. The
 * counted inputs: a repository file by its path relative to the root and its
 * content, a package the lockfile pins by its name, version and pin (any
 * other by its files' text), each file of a name read above the root by its
 * rank among the ancestors that have it, a
 * variable by its value with repository paths relative, and `.git` by its
 * existence. The check: a daemon keeps its view across checks, and each check
 * starts the view's answers again. The repository identity: its origin
 * remote, normalized, else its root commit, else its root's path.
 *
 * The laws (store law, decision by Kyle Mathews, GitHub KyleAMathews,
 * 2026-12-21: "A stored run is reused when every repository file it read has
 * the same content, named by its path relative to the repository root, and
 * every dependency package it loaded has the same lockfile version and
 * integrity. A change inside node_modules that the lockfile does not show may
 * be reused stale. The store is keyed by the repository and package, not the
 * checkout's location"; with his decisions of 2026-12-22 on reads above the
 * root, variables, and the rules this oracle states). Same place: a path
 * under a root, stored in one checkout, reads back at the same place under
 * the other's root, and nothing else changes. Reuse: the second checkout
 * reuses a run exactly when no counted input it read changed, also in a
 * daemon's next check. Stale allowed: an edit inside an installed package
 * that keeps its version and pin is reused. Store key: one store for one
 * repository identity and package path. Lockfile pins: the pin of each
 * `name@version` is its lockfile integrity, else its resolution. Lockfile
 * walk: a package's lockfile is the nearest one from its directory up to
 * the file system's root, also on a win32 drive, never the current
 * directory's. One
 * reading: each lookup gives the package's repository (its root and
 * identity), and a package read again costs no more git (a speed promise,
 * owed a cost law: maintainer decision, 2026-11-12). Shared sets (decision
 * by Kyle Mathews, 2026-12-22): a unit's variables and node_modules files go
 * to one set when there are two or more, and units in any checkout that read
 * them alike name one set. A caller
 * who breaks one sees a store that never shares, or a stale result after a
 * change the law counts.
 *
 * How it knows. Each model reads only the plan: the two checkouts' places,
 * which inputs the run read, and the one change made before the second
 * checkout's next check. The driver builds one virtual machine that holds
 * both checkouts (files, links, installed packages, ancestors), runs the real
 * `storeView`, `pathCodec`, `identityOf`, `storeKeyFor`, `packagePathIn` and
 * `lockfileIndex` over it, and records the decoded text, the reuse verdicts,
 * the key equality and the pins. The second checkout finds a run when its own
 * reads give the same stored text (the run's identity), and reuses it when
 * every stored input still holds there. The one-reading law runs
 * `repositoryReader` over a virtual git: in a file that launches git, the
 * gap check counts no test's work.
 *
 * Limits. Which reads a run makes is the read watch's (inputs.mjs) and the
 * end-to-end oracle's; here they are an input. Win32 is judged through the
 * codec's platform and drive-letter roots on a posix machine. One installed
 * package in pnpm's layout, one at the machine's root, one workspace link,
 * one folder without a manifest, one unversioned manifest, and one find-up
 * name. Lockfiles of the formats named, at most three packages.
 */
import { posix as path } from 'node:path'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  ancestorsAbove,
  globalKeyOf,
  identityOf,
  lockfileFor,
  lockfileIndex,
  packagePathIn,
  pathCodec,
  repositoryReader,
  sharedSet,
  storeKeyFor,
  storeView,
  unitIdOf,
  worldOf,
} from './portable.mjs'

const SAME_PLACE = `same place`
const REUSE = `reuse`
const STALE = `stale allowed`
const KEY = `store key`
const PINS = `lockfile pins`

const seenOf = (trace) => (checkpoint) =>
  trace.find((row) => row.checkpoint === checkpoint)?.value
// An error production throws is an observation, and no law owes one.
const guarded = (driver) => (plan, observe) => {
  try {
    driver(plan, observe)
  } catch (error) {
    observe(`error`, error instanceof Error ? error.message : String(error))
  }
}
const threw = (law, trace) =>
  differs(`error`, law, seenOf(trace)(`error`) ?? null, null)

// ---------------------------------------------------------------------------
// Two checkouts of one repository on one machine.

// The two checkouts' roots: beside each other, at two depths, one with a
// space in its name (a file URL escapes it), first or second, under another
// top directory, or
// one whose name holds a quote and a backslash (JSON escapes them), first or
// second. A win32 name holds neither: those two are posix only.
const PLACES = {
  beside: [`/home/u/a/repo`, `/home/u/b/repo`],
  deeper: [`/home/u/a/repo`, `/home/u/b/c/clone`],
  shallower: [`/home/u/x/y/repo`, `/home/u/clone`],
  spaced: [`/home/u/a/my repo`, `/home/u/b/c/clone`],
  spacedSecond: [`/home/u/a/repo`, `/home/u/b/my clone`],
  elsewhere: [`/home/u/a/repo`, `/w/clone`],
  quotedFirst: [`/home/u/a/my"re\\po`, `/home/u/b/c/clone`],
  quotedSecond: [`/home/u/a/repo`, `/home/u/b/it"s\\clone`],
}
const QUOTED = [`quotedFirst`, `quotedSecond`]
// The reuse law's machine: the same places, but a root's name JSON escapes
// holds a quote and no backslash. Its view takes the CLI's path rule of the
// host it runs on, where a backslash is a separator on win32; the codec's
// own law judges a backslash on every host, through its platform.
const REUSE_PLACES = {
  ...PLACES,
  quotedFirst: [`/home/u/a/my"repo`, `/home/u/b/c/clone`],
  quotedSecond: [`/home/u/a/repo`, `/home/u/b/it"s clone`],
}
// On win32 the same places on drives, as the CLI spells them.
const onWin32 = (at) =>
  at.replace(/^\/home\/u/, `C:/Users/u`).replace(/^\/w/, `D:/w`)
const placesArbitrary = fc.record({
  places: fc.constantFrom(...Object.keys(PLACES)),
  cliInside: fc.boolean(),
})
const win32PlacesArbitrary = fc.record({
  places: fc.constantFrom(
    ...Object.keys(PLACES).filter((places) => !QUOTED.includes(places)),
  ),
  cliInside: fc.boolean(),
})
// A checkout's roots: the repository, this CLI (inside it, or one install
// outside both), and the package's state directory.
function checkoutOf(
  { places, cliInside },
  which,
  platform = `posix`,
  table = PLACES,
) {
  const spell = platform === `win32` ? onWin32 : (at) => at
  const root = spell(table[places][which === `a` ? 0 : 1])
  return {
    root,
    pkg: `${root}/packages/app`,
    cli: cliInside
      ? `${root}/packages/oracles`
      : platform === `win32`
        ? `C:/opt/cli`
        : `/opt/cli`,
    state:
      platform === `win32`
        ? `C:/tmp/oracle-gaps-${which}`
        : `/tmp/oracle-gaps-${which}`,
  }
}
const rootsOf = (co) => [
  [co.root, `repo`],
  [co.cli, `cli`],
  [co.state, `state`],
]

// ---------------------------------------------------------------------------
// Same place.

// A path in the text: under a root, a root right after a root (Vite's
// `root + absolute id`), a root after a path that began at a root, a path
// that only begins with a root's name, one that holds a root inside, and one
// outside every root; written plain, as a key, as a file URL, as a whole
// JSON string, or in win32's native spelling inside JSON.
const PIECES = [
  `repo`,
  `cli`,
  `state`,
  `doubled`,
  `nested`,
  `near miss`,
  `inside`,
  `outside`,
]
const WRAPS = [`plain`, `key`, `url`, `json`, `native`]
// A near miss's continuation of the root's name: characters a file name may
// hold, so each names a sibling of the root, never a path under it.
const SIBLINGS = [`-2`, ` copy`, `#backup`, `.bak`]
// What separates the pieces: prose, or a JSON string's escapes (a captured
// message with a path on its next line).
const SEPARATORS = [` | `, `\\n`, `\\t`]
const pieceArbitrary = fc.record({
  kind: fc.constantFrom(...PIECES),
  rel: fc.constantFrom(`src/a.ts`, `x`, `node_modules/foo/index.js`),
  wrap: fc.constantFrom(...WRAPS),
  sibling: fc.constantFrom(...SIBLINGS),
})
/**
 * @param {string} platform
 * @param {typeof placesArbitrary} layout
 */
const placeOn = (platform, layout) =>
  fc.record({
    layout,
    platform: fc.constant(platform),
    pieces: fc.array(pieceArbitrary, { minLength: 1, maxLength: 6 }),
    separator: fc.constantFrom(...SEPARATORS),
  })
const placeArbitrary = fc.oneof(
  placeOn(`posix`, placesArbitrary),
  placeOn(`win32`, win32PlacesArbitrary),
)
// The path a piece names in a checkout: the model's rule, written from the
// law (the same place under the checkout's own roots; any other path as it
// is, taken from the first checkout).
function pieceIn(co, first, piece, platform) {
  const { kind, rel } = piece
  if (kind === `repo`) return `${co.root}/${rel}`
  if (kind === `cli`) return `${co.cli}/${rel}`
  if (kind === `state`) return `${co.state}/${rel}`
  if (kind === `doubled`) return `${co.root}${co.root}/${rel}`
  if (kind === `nested`) return `${co.cli}/oracle-gaps${co.cli}/${rel}`
  if (kind === `near miss`)
    return `${first.root}${piece.sibling ?? `-2`}/${rel}`
  if (kind === `inside`)
    return platform === `win32`
      ? `C:/x${first.root.slice(2)}/${rel}`
      : `/x${first.root}/${rel}`
  return platform === `win32` ? `D:/other/${rel}` : `/opt/other/${rel}`
}
// A piece as the text writes it. The text is JSON, as every text a store
// keeps is, so a path is spelled as JSON escapes it. The native spelling
// names a root only on win32: on posix a backslash is a name's character, so
// it is no path under a root and reads back as it was.
const inJson = (at) => JSON.stringify(at).slice(1, -1)
const wrapped = (wrap, at, platform) =>
  wrap === `key`
    ? `fs:${inJson(at)}`
    : wrap === `url`
      ? `file://${platform === `win32` ? `/` : ``}${encodeURI(at)}`
      : wrap === `json`
        ? JSON.stringify(at)
        : wrap === `native`
          ? JSON.stringify(at.replaceAll(`/`, `\\`))
          : inJson(at)
const textIn = (co, first, plan) =>
  plan.pieces
    .map((piece) => {
      const stays = piece.wrap === `native` && plan.platform !== `win32`
      return wrapped(
        piece.wrap,
        pieceIn(stays ? first : co, first, piece, plan.platform),
        plan.platform,
      )
    })
    .join(plan.separator ?? ` | `)
const resolvePlace = (h) => ({
  ...h,
  a: checkoutOf(h.layout, `a`, h.platform),
  b: checkoutOf(h.layout, `b`, h.platform),
})
const placeModel = (plan) => ({
  // The first checkout's text, read back in the second: each piece at the
  // same place under the second's roots.
  inB: textIn(plan.b, plan.a, plan),
  // Read back where it was stored, the text itself.
  inA: textIn(plan.a, plan.a, plan),
})
// The checkout whose root holds a quote and a backslash.
const QUOTED_STATES = {
  quotedFirst: `the first checkout's root with a character JSON escapes`,
  quotedSecond: `the second checkout's root with a character JSON escapes`,
}
const quotedReach = (plan) =>
  QUOTED.includes(plan.layout.places) ? [QUOTED_STATES[plan.layout.places]] : []
const placeReach = (plan) => [
  ...new Set(plan.pieces.map((piece) => `a path ${piece.kind}`)),
  ...new Set(plan.pieces.map((piece) => `written ${piece.wrap}`)),
  `on ${plan.platform}`,
  ...(plan.layout.places === `spaced` ? [`a root with a space`] : []),
  ...(plan.layout.places === `spacedSecond`
    ? [`the second checkout's root with a space`]
    : []),
  ...quotedReach(plan),
  ...(plan.layout.cliInside ? [`the CLI inside the repository`] : []),
  ...new Set(
    plan.pieces
      .filter((piece) => piece.kind === `near miss`)
      .map((piece) => `a sibling named with ${piece.sibling ?? `-2`}`),
  ),
  ...(plan.pieces.length > 1 ? [`pieces after ${plan.separator}`] : []),
]
// A win32 history keeps no quoted root: no win32 name holds one.
const layoutOn = (platform, layout) =>
  platform === `win32` && QUOTED.includes(layout.places)
    ? { ...layout, places: `deeper` }
    : layout
const placeOf = (overrides) => (base) => ({
  ...base,
  ...overrides,
  layout: layoutOn(overrides.platform ?? base.platform, {
    ...base.layout,
    ...(overrides.layout ?? {}),
  }),
  pieces: (overrides.pieces ?? base.pieces).map((piece) => ({
    sibling: `-2`,
    ...piece,
  })),
})

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.same-place`,
  owns: [`oracle-gaps/portable.mjs#pathCodec`],
  law: {
    statement: `For every JSON text a check holds in one checkout, the stored text read back in another checkout of the repository names each path under one of the first checkout's roots (the repository, this CLI, the state directory) at the same place under the second's, also where a root follows a root or a path that began at a root, as a key, a file URL, a whole JSON string, or on win32 in its native spelling, and leaves every other character as it was, also where a root's name holds a quote or a backslash, which JSON escapes; read back in the first checkout, it is the text itself.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: a repository file is named by its path relative to the repository root, so a fresh clone at the same commit reuses the store. Decision of 2026-12-22: the roots match only as whole paths, and a root after a path that began at a root is named too. Decision of 2026-12-23 (review CR-4): a root that holds a quote or a backslash is matched and written back as JSON escapes it.`,
    limits: `Up to six pieces from the fixed kinds above; win32 through the codec's platform and drive-letter roots. A root ends only before a slash, a backslash, a quote or the end of the text: a root followed by a space, a period or another character of prose, as in a sentence, reads back as it was, since it may name a sibling (\`repo copy\`, \`repo.bak\`). A text that already holds a placeholder is not generated. The text is JSON, as every text a store keeps is: a root holding a quote or a backslash inside a string escaped twice (JSON inside a JSON string) reads back as it was.`,
  },
  histories: {
    arbitrary: placeArbitrary,
    fixedSeeds: [20261222],
    runs: 200,
    states: [
      ...PIECES.map((kind) => `a path ${kind}`),
      ...WRAPS.map((wrap) => `written ${wrap}`),
      `on posix`,
      `on win32`,
      `a root with a space`,
      `the second checkout's root with a space`,
      ...Object.values(QUOTED_STATES),
      `the CLI inside the repository`,
      ...SIBLINGS.map((sibling) => `a sibling named with ${sibling}`),
      ...SEPARATORS.map((separator) => `pieces after ${separator}`),
    ],
    measured: [],
    constructed: [
      ...SIBLINGS.map((sibling) => ({
        name: `a sibling named with ${sibling}`,
        enters: [
          `a sibling named with ${sibling}`,
          `a path near miss`,
          `written key`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          pieces: [{ kind: `near miss`, rel: `x`, wrap: `key`, sibling }],
        }),
      })),
      ...SEPARATORS.map((separator) => ({
        name: `pieces after ${separator}`,
        enters: [
          `pieces after ${separator}`,
          `a path outside`,
          `a path repo`,
          `written plain`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          separator,
          // A root after the separator, with no root before it.
          pieces: [
            { kind: `outside`, rel: `x`, wrap: `plain`, sibling: `-2` },
            { kind: `repo`, rel: `src/a.ts`, wrap: `plain`, sibling: `-2` },
          ],
        }),
      })),
      ...PIECES.map((kind) => ({
        name: `a path ${kind}`,
        enters: [`a path ${kind}`, `written key`, `on posix`],
        build: placeOf({
          platform: `posix`,
          pieces: [{ kind, rel: `src/a.ts`, wrap: `key` }],
        }),
      })),
      ...[`posix`, `win32`].flatMap((platform) =>
        WRAPS.map((wrap) => ({
          name: `written ${wrap} on ${platform}`,
          enters: [`written ${wrap}`, `a path repo`, `on ${platform}`],
          build: placeOf({
            platform,
            pieces: [{ kind: `repo`, rel: `x`, wrap }],
          }),
        })),
      ),
      {
        name: `a root with a space`,
        enters: [
          `a root with a space`,
          `written url`,
          `a path repo`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          layout: { places: `spaced` },
          pieces: [{ kind: `repo`, rel: `src/a.ts`, wrap: `url` }],
        }),
      },
      {
        // A file URL stored where the root needs no escape, read back
        // where it needs one.
        name: `the second checkout's root with a space`,
        enters: [
          `the second checkout's root with a space`,
          `written url`,
          `a path repo`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          layout: { places: `spacedSecond` },
          pieces: [{ kind: `repo`, rel: `src/a.ts`, wrap: `url` }],
        }),
      },
      // A root whose name JSON escapes, in either checkout: its paths
      // as a whole JSON string, as a key, and inside a doubled root.
      ...QUOTED.map((places) => ({
        name: QUOTED_STATES[places],
        enters: [
          QUOTED_STATES[places],
          `a path repo`,
          `a path cli`,
          `a path doubled`,
          `written json`,
          `written key`,
          `written plain`,
          `written url`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          layout: { places, cliInside: true },
          pieces: [
            { kind: `repo`, rel: `src/a.ts`, wrap: `json` },
            { kind: `cli`, rel: `x`, wrap: `key` },
            { kind: `doubled`, rel: `x`, wrap: `plain` },
            { kind: `repo`, rel: `x`, wrap: `url` },
          ],
        }),
      })),
      {
        name: `the CLI inside the repository`,
        enters: [
          `the CLI inside the repository`,
          `a path nested`,
          `written plain`,
          `on posix`,
        ],
        build: placeOf({
          platform: `posix`,
          layout: { cliInside: true },
          pieces: [{ kind: `nested`, rel: `x`, wrap: `plain` }],
        }),
      },
    ],
  },
  resolve: resolvePlace,
  model: placeModel,
  driver: guarded((plan, observe) => {
    const codecOf = (co) => pathCodec(rootsOf(co), { platform: plan.platform })
    const stored = codecOf(plan.a).encode(textIn(plan.a, plan.a, plan))
    observe(`in B`, codecOf(plan.b).decode(stored))
    observe(`in A`, codecOf(plan.a).decode(stored))
    for (const state of placeReach(plan)) observe(`reach`, state)
  }),
  check: (_plan, trace, expected) =>
    threw(SAME_PLACE, trace) ??
    differs(`in B`, SAME_PLACE, seenOf(trace)(`in B`), expected.inB) ??
    differs(`in A`, SAME_PLACE, seenOf(trace)(`in A`), expected.inA) ??
    pass,
  calibrations: [
    {
      // No relocation: the second checkout reads the first one's paths.
      name: `the first checkout's paths`,
      history: { constructed: `a path repo` },
      law: SAME_PLACE,
      corrupt: (trace, plan) =>
        trace.map((row) =>
          row.checkpoint === `in B`
            ? { ...row, value: textIn(plan.a, plan.a, plan) }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Reuse, and stale allowed: one machine with both checkouts.

// The inputs a run may read.
const READS = [
  `a bundle in the state directory`,
  `a repository file`,
  `the kind of a repository path`,
  `a module`,
  `the repository root`,
  `an installed package`,
  `a package directory stat`,
  `a package lookup`,
  `a scoped package`,
  `an absent package`,
  `a package at the machine's root`,
  `a workspace package`,
  `a fixture under node_modules`,
  `a folder without a manifest`,
  `an unversioned manifest`,
  `.git`,
  `PWD`,
  `a variable`,
  `a child's variable`,
  `a copy of the environment`,
  `a file outside the repository`,
  `the find-up search`,
  `a file read above the repository`,
  `a cascade above the repository`,
]
// The one change made before the second checkout's next check, and the
// reads it touches. A find-up file is judged by the find-up rule instead.
const CHANGES = {
  'no change': [],
  // The package's config, which every check hashes (its global key).
  "an edit to the package's config": [],
  'an edit to a file it read': [`a repository file`],
  'a file it read replaced by a directory': [
    `a repository file`,
    `the kind of a repository path`,
  ],
  'an edit to a module it loaded': [`a module`],
  'an edit to a file it did not read': [],
  'a new version of a package it loaded': [
    `an installed package`,
    `a package directory stat`,
    `a package lookup`,
  ],
  'a new lockfile pin of a package it loaded': [
    `an installed package`,
    `a package directory stat`,
    `a package lookup`,
  ],
  // Stale allowed for the packages the lockfile pins (their versions and
  // pins stay); the one at the machine's root is pinned by no lockfile, so
  // it counts by its files' text (decision by Kyle Mathews, 2026-12-22).
  'an edit inside a package it loaded': [`a package at the machine's root`],
  'an install of a package it looked for': [`an absent package`],
  'an edit to a workspace package': [`a workspace package`],
  'an edit to a fixture under node_modules': [`a fixture under node_modules`],
  'an edit to a folder without a manifest': [`a folder without a manifest`],
  'an edit to an unversioned package': [`an unversioned manifest`],
  'an edit to a file outside the repository': [`a file outside the repository`],
  'a change to a variable it read': [`a variable`],
  'a change to a variable a child read': [`a child's variable`],
  'a change to a variable it did not read': [],
  'an edit to a farther cascade file': [`a cascade above the repository`],
  // A file appears where the run looked and found none, nearer than one it
  // did not read.
  'a file where the run looked above the repository': [
    `a file read above the repository`,
  ],
  'a new VITE_ variable': [`a copy of the environment`],
  'a find-up file nearer than any': [],
  'a find-up file farther than one found': [],
}
// The lockfiles a checkout's root may hold, one of each package manager's.
const LOCKFILE_FORMATS = [`pnpm 9`, `npm 3`, `yarn 1`, `none`]
// A find-up file both checkouts may see, and where each change adds one.
const SHARED_FIND_UP = `/home/lerna.json`
const reuseArbitrary = fc.record({
  layout: placesArbitrary,
  // The package in `packages/`, or itself installed under a node_modules.
  pkgPlace: fc.constantFrom(`packages`, `node_modules`),
  // A worktree's `.git` is a file; a clone's, a directory; an export has none.
  gitA: fc.constantFrom(`directory`, `missing`),
  gitB: fc.constantFrom(`directory`, `file`, `missing`),
  findUp: fc.constantFrom(`none`, `shared`),
  reads: fc.subarray(READS, { minLength: 1 }),
  change: fc.constantFrom(...Object.keys(CHANGES)),
  // The second checkout reads in the first one's order, or the other way
  // round, as two runs' parallel copies may.
  orderB: fc.constantFrom(`same`, `reversed`),
  // The lockfile at each checkout's root.
  lockfile: fc.constantFrom(...LOCKFILE_FORMATS),
  // Where the reads a context makes as it warms are kept: in the check's
  // global key, or in the log a later check replays (a config's hook).
  configIn: fc.constantFrom(`warm`, `log`),
  // A new version of a package installed in the first checkout while its
  // run read it, before the run is stored.
  duringRun: fc.boolean(),
  // Whether the checkouts' lockfile pins the package installed at the
  // machine's root (a version the repository also locks).
  pinRoot: fc.boolean(),
})
const resolveReuse = (h) => {
  const place = (which) => {
    const co = checkoutOf(h.layout, which, `posix`, REUSE_PLACES)
    return h.pkgPlace === `node_modules`
      ? { ...co, pkg: `${co.root}/node_modules/app` }
      : co
  }
  return { ...h, a: place(`a`), b: place(`b`) }
}
// The ancestors of a directory, nearest first.
const ancestorsOf = (dir) => {
  const out = []
  for (let at = path.dirname(dir); ; at = path.dirname(at)) {
    out.push(at)
    if (at === `/`) return out
  }
}
// The model's rule for reads above the repository: every file of the name
// that the ancestors of a root hold, nearest first (decision by Kyle
// Mathews, 2026-12-22: each counts by its rank among the ancestors that have
// it), among the files of that name on the machine.
const ranked = (root, name, files) =>
  ancestorsOf(root)
    .map((dir) => path.join(dir, name))
    .filter((file) => files.includes(file))
// A cascade's files: a config read in every directory above the repository,
// one in each checkout's parent (equal in content, at different paths) and
// one both share.
const FARTHER_CASCADE = `/home/.editorconfig`
// A tsconfig the checkouts share, farther up than where a run looks for one.
const SHARED_TSCONFIG = [`/home/tsconfig.base.json`]
const cascadeOf = (plan) => [
  ...new Set([
    path.join(path.dirname(plan.a.root), `.editorconfig`),
    path.join(path.dirname(plan.b.root), `.editorconfig`),
    FARTHER_CASCADE,
  ]),
]
// The find-up files on the machine before and after the change.
function findUpFiles(plan) {
  const before = plan.findUp === `shared` ? [SHARED_FIND_UP] : []
  const added =
    plan.change === `a find-up file nearer than any`
      ? [path.join(path.dirname(plan.b.root), `lerna.json`)]
      : plan.change === `a find-up file farther than one found`
        ? [`/lerna.json`]
        : []
  return { before, after: [...before, ...added] }
}
// The model: a check in the second checkout reuses the run exactly when no
// counted input it read differs from what the first checkout read: a read
// the change touched, `.git`'s existence, or the files of a name it read
// above the repository, by their rank.
function reuseModel(plan) {
  const { before, after } = findUpFiles(plan)
  const reads = (read) => plan.reads.includes(read)
  // Every find-up file holds one content, so the ranks agree exactly when
  // the counts do.
  const sameAbove = (files) =>
    ranked(plan.a.root, `lerna.json`, before).length ===
    ranked(plan.b.root, `lerna.json`, files).length
  // A look for the shared tsconfig names the nearest holder at or above it.
  const sameLook =
    ranked(plan.a.root, `tsconfig.base.json`, SHARED_TSCONFIG).length > 0 ===
    ranked(plan.b.root, `tsconfig.base.json`, SHARED_TSCONFIG).length > 0
  // Each file counts by its rank and its content, never its path: equal
  // files at other paths name one input.
  const sameCascade =
    ranked(plan.a.root, `.editorconfig`, cascadeOf(plan)).length ===
    ranked(plan.b.root, `.editorconfig`, cascadeOf(plan)).length
  const agrees = (files, touched) =>
    !touched.some(reads) &&
    !(
      reads(`.git`) && (plan.gitA === `missing`) !== (plan.gitB === `missing`)
    ) &&
    !(reads(`the find-up search`) && !sameAbove(files)) &&
    !(reads(`a cascade above the repository`) && !sameCascade) &&
    !(reads(`a file read above the repository`) && !sameLook)
  // Without a lockfile there is no pin to change, and every package counts
  // by its files' text, so a read of its directory alone finds a directory
  // whatever version it holds; with one, the package at the machine's root
  // counts by its pin when the lockfile pins its version.
  const pinnedRoot = plan.pinRoot === true && plan.lockfile !== `none`
  const touched =
    plan.lockfile !== `none`
      ? CHANGES[plan.change].filter(
          (read) => !(pinnedRoot && read === `a package at the machine's root`),
        )
      : plan.change === `a new lockfile pin of a package it loaded`
        ? []
        : plan.change === `an edit inside a package it loaded`
          ? [
              ...CHANGES[plan.change],
              `an installed package`,
              `a scoped package`,
            ]
          : CHANGES[plan.change].filter(
              (read) => read !== `a package directory stat`,
            )
  // A run that read a pinned package installed again before it was stored
  // is no run to reuse (law 9: an input that moved during its run); one the
  // lockfile does not pin is kept by the text the run read.
  const installedDuring = plan.duringRun === true && plan.lockfile !== `none`
  const moved =
    installedDuring && [`an installed package`, `a package lookup`].some(reads)
  // A read of the package's directory alone did not change: its input names
  // the version installed when the run was stored (1.1.0), which the second
  // checkout has only after it installs that version too.
  const storedNewer =
    installedDuring && !moved && reads(`a package directory stat`)
  const newVersion = plan.change === `a new version of a package it loaded`
  return {
    // The daemon's check before the change.
    first: !moved && !storedNewer && agrees(before, []),
    // Its next check, after the change: a config edit is always seen.
    reused:
      !moved &&
      (!storedNewer || newVersion) &&
      plan.change !== `an edit to the package's config` &&
      agrees(
        after,
        storedNewer
          ? touched.filter((read) => read !== `a package directory stat`)
          : touched,
      ),
  }
}
const reuseReach = (plan) => [
  `change: ${plan.change}`,
  ...plan.reads.map((read) => `read: ${read}`),
  ...(plan.layout.places !== `beside` ? [`checkouts at different depths`] : []),
  ...(plan.layout.places === `elsewhere`
    ? [`a checkout under another top directory`]
    : []),
  ...quotedReach(plan),
  ...(plan.gitB === `file` ? [`a worktree's .git file`] : []),
  ...(plan.gitB === `missing` ? [`an export without .git`] : []),
  ...(plan.gitA === `missing` && plan.gitB === `missing`
    ? [`two exports without .git`]
    : []),
  ...(plan.findUp === `shared` ? [`a find-up file on the machine`] : []),
  ...(plan.pkgPlace === `node_modules`
    ? [`the package under a node_modules`]
    : []),
  ...(plan.orderB === `reversed` ? [`reads in another order`] : []),
  `lockfile: ${plan.lockfile}`,
  `config reads: ${plan.configIn}`,
  ...(plan.pinRoot === true &&
  plan.lockfile !== `none` &&
  plan.reads.includes(`a package at the machine's root`)
    ? [`a pinned package at the machine's root`]
    : []),
  ...(plan.duringRun === true &&
  plan.lockfile !== `none` &&
  [`an installed package`, `a package lookup`].some((read) =>
    plan.reads.includes(read),
  )
    ? [`a package installed during the run`]
    : []),
  ...(plan.reads.filter((read) => SHARED_READS.includes(read)).length > 1
    ? [`inputs many units read alike`]
    : []),
]

// The virtual machine: absolute path → `{ file: text }`, `{ dir: true }`, or
// `{ link: target }`. It is the driver's environment, not a model: it stands
// for the file system that both checkouts share.
function machineOf(plan) {
  const machine = new Map()
  const put = (at, node) => {
    for (const dir of ancestorsOf(at))
      if (!machine.has(dir)) machine.set(dir, { dir: true })
    machine.set(at, node)
  }
  const pnpm = (root, name, version) =>
    `${root}/node_modules/.pnpm/${name}@${version}/node_modules/${name}`
  for (const [co, git] of [
    [plan.a, plan.gitA],
    [plan.b, plan.gitB],
  ]) {
    put(`${co.root}/package.json`, { file: `{"name":"root"}` })
    if (git === `file`)
      put(`${co.root}/.git`, {
        file: `gitdir: ${plan.a.root}/.git/worktrees/b`,
      })
    if (git === `directory`) put(`${co.root}/.git`, { dir: true })
    put(`${co.pkg}/package.json`, { file: `{"name":"app","version":"1.0.0"}` })
    put(`${co.pkg}/vitest.config.ts`, { file: `export default {}` })
    for (const name of [`a`, `b`, `c`])
      put(`${co.pkg}/src/${name}.ts`, { file: `export const ${name} = 1` })
    const foo = pnpm(co.root, `foo`, `1.0.0`)
    put(`${foo}/package.json`, { file: `{"name":"foo","version":"1.0.0"}` })
    put(`${foo}/index.js`, { file: `export default 1` })
    put(`${co.pkg}/node_modules/foo`, { link: foo })
    const bar = `${co.root}/node_modules/.pnpm/@scope+bar@1.0.0/node_modules/@scope/bar`
    put(`${bar}/package.json`, {
      file: `{"name":"@scope/bar","version":"1.0.0"}`,
    })
    put(`${bar}/index.js`, { file: `export default 1` })
    put(`${co.pkg}/node_modules/@scope/bar`, { link: bar })
    put(`${co.root}/packages/lib/package.json`, {
      file: `{"name":"lib","version":"0.0.0"}`,
    })
    put(`${co.root}/packages/lib/index.js`, { file: `export const lib = 1` })
    put(`${co.pkg}/node_modules/lib`, { link: `${co.root}/packages/lib` })
    put(`${co.root}/node_modules/bare/gate.json`, { file: `{"gate":"open"}` })
    put(`${co.root}/test/fixtures/node_modules/fake/package.json`, {
      file: `{"name":"fake","version":"1.0.0"}`,
    })
    put(`${co.root}/test/fixtures/node_modules/fake/index.js`, {
      file: `export default 1`,
    })
    put(`${co.root}/node_modules/unversioned/package.json`, {
      file: `{"name":"unversioned"}`,
    })
    put(`${co.root}/node_modules/unversioned/index.js`, {
      file: `export default 1`,
    })
    put(`${co.cli}/index.mjs`, { file: `cli` })
    put(`${co.state}/bundles/x.mjs`, { file: `bundle` })
  }
  put(`/node_modules/g/package.json`, {
    file: `{"name":"g","version":"1.0.0"}`,
  })
  put(`/node_modules/g/index.js`, { file: `export default 1` })
  put(`/etc/gap.conf`, { file: `gate=open` })
  for (const file of cascadeOf(plan)) put(file, { file: `root = false` })
  // A holder farther up than where a run looks for a shared tsconfig.
  for (const file of SHARED_TSCONFIG) put(file, { file: `{}` })
  for (const file of findUpFiles(plan).before) put(file, { file: `{}` })
  // A checkout's lockfile, as its package manager writes it for the pins.
  const lock = (co, pins) =>
    plan.lockfile !== `none` &&
    put(`${co.root}/${fileOf(plan.lockfile)}`, {
      file: lockText({
        format: plan.lockfile,
        packages: [...pins].map(([key, value]) => {
          const at = key.lastIndexOf(`@`)
          return {
            name: key.slice(0, at),
            version: key.slice(at + 1),
            pin: `integrity`,
            value,
            peers: false,
            multiline: false,
          }
        }),
      }),
    })
  return { machine, put, pnpm, lock }
}
// The real path of `at`, links followed, or undefined.
function realIn(machine, at) {
  let done = `/`
  for (const part of at.split(`/`).filter(Boolean)) {
    let next = path.join(done, part)
    for (let hops = 0; machine.get(next)?.link !== undefined; hops += 1) {
      if (hops > 8) return undefined
      next = machine.get(next).link
    }
    if (!machine.has(next)) return undefined
    done = next
  }
  return done
}
const KEY_KIND = /^(fs|stat|statx):/
// An input's raw hash in the machine, as the read watch takes it: a file read
// by its text, a stat by its kind, a metadata stat by its text, a module by
// its text.
function hashIn(machine, key) {
  const kind = KEY_KIND.exec(key)?.[1] ?? `module`
  const at = kind === `module` ? key : key.slice(kind.length + 1)
  const real = realIn(machine, at)
  const node = real === undefined ? undefined : machine.get(real)
  if (node === undefined) return `missing`
  if (node.dir) return kind === `fs` ? `not a file` : `directory`
  return kind === `stat` ? `file` : `${kind}:${node.file}`
}
// The reads a run makes in a checkout, each a key, for the plan's reads.
// Each key comes with the read that made it.
function readsIn(co, reads) {
  const keys = []
  const read = (name, ...list) => {
    if (reads.includes(name)) keys.push(...list.map((key) => [name, key]))
  }
  read(`a bundle in the state directory`, `stat:${co.state}/bundles/x.mjs`)
  read(`a repository file`, `fs:${co.pkg}/src/a.ts`)
  read(`the kind of a repository path`, `stat:${co.pkg}/src/a.ts`)
  read(`a module`, `${co.pkg}/src/b.ts`)
  read(`the repository root`, `stat:${co.root}`)
  read(`an installed package`, `${co.pkg}/node_modules/foo/index.js`)
  // The package's directory, after its file: one stored input with it.
  read(`a package directory stat`, `stat:${co.pkg}/node_modules/foo`)
  read(
    `a package lookup`,
    `stat:${co.pkg}/node_modules/foo`,
    `fs:${co.pkg}/node_modules/foo/package.json`,
  )
  read(`a scoped package`, `${co.pkg}/node_modules/@scope/bar/index.js`)
  // A lookup that passes a package that is not installed.
  read(
    `an absent package`,
    `stat:${co.pkg}/node_modules/nope`,
    `fs:${co.pkg}/node_modules/nope/package.json`,
  )
  read(
    `a package at the machine's root`,
    `fs:/node_modules/g/package.json`,
    `/node_modules/g/index.js`,
  )
  read(`a workspace package`, `fs:${co.pkg}/node_modules/lib/index.js`)
  // A package committed in the repository, with a version the lockfile does
  // not pin (a test fixture).
  read(
    `a fixture under node_modules`,
    `fs:${co.root}/test/fixtures/node_modules/fake/index.js`,
  )
  read(
    `a folder without a manifest`,
    `fs:${co.root}/node_modules/bare/gate.json`,
  )
  read(
    `an unversioned manifest`,
    `fs:${co.root}/node_modules/unversioned/index.js`,
  )
  read(`.git`, `stat:${co.root}/.git`, `fs:${co.root}/.git`)
  read(`PWD`, `env:PWD`)
  read(`a variable`, `env:GATE`)
  // A variable a child process read: its log names it, with no hash.
  read(`a child's variable`, `env:CHILD`)
  // A listing of the environment: the names it saw under a prefix.
  read(`a copy of the environment`, `env:VITE_*`)
  read(`a file outside the repository`, `fs:/etc/gap.conf`)
  // Vite's search for a workspace root: every directory above the
  // repository, and the directory above it itself.
  read(
    `the find-up search`,
    `stat:${path.dirname(co.root)}`,
    ...ancestorsOf(co.root).map(
      (dir) => `stat:${path.join(dir, `lerna.json`)}`,
    ),
  )
  // One read of a file above the repository, such as a shared tsconfig.
  read(
    `a file read above the repository`,
    `fs:${path.join(path.dirname(co.root), `tsconfig.base.json`)}`,
  )
  // A config read in every directory above the repository (.editorconfig,
  // a legacy ESLint config), each one by its rank.
  read(
    `a cascade above the repository`,
    ...ancestorsOf(co.root).map(
      (dir) => `fs:${path.join(dir, `.editorconfig`)}`,
    ),
  )
  return keys
}
// The change, made to the second checkout (and to the machine around it).
function change(plan, { machine, put, pnpm }, envB, pinsB) {
  const b = plan.b
  switch (plan.change) {
    case `an edit to a file it read`:
      return put(`${b.pkg}/src/a.ts`, { file: `export const a = 2` })
    case `a file it read replaced by a directory`:
      return put(`${b.pkg}/src/a.ts`, { dir: true })
    case `an edit to a module it loaded`:
      return put(`${b.pkg}/src/b.ts`, { file: `export const b = 2` })
    case `an edit to the package's config`:
      return put(`${b.pkg}/vitest.config.ts`, {
        file: `export default { test: {} }`,
      })
    case `an edit to a file it did not read`:
      return put(`${b.pkg}/src/c.ts`, { file: `export const c = 2` })
    case `a new version of a package it loaded`: {
      const next = pnpm(b.root, `foo`, `1.1.0`)
      put(`${next}/package.json`, { file: `{"name":"foo","version":"1.1.0"}` })
      put(`${next}/index.js`, { file: `export default 2` })
      pinsB.set(`foo@1.1.0`, `sha512-foo-1.1.0`)
      return put(`${b.pkg}/node_modules/foo`, { link: next })
    }
    case `a new lockfile pin of a package it loaded`:
      return pinsB.set(`foo@1.0.0`, `sha512-another`)
    case `an edit inside a package it loaded`:
      put(`${pnpm(b.root, `foo`, `1.0.0`)}/index.js`, {
        file: `export default 3`,
      })
      put(
        `${b.root}/node_modules/.pnpm/@scope+bar@1.0.0/node_modules/@scope/bar/index.js`,
        { file: `export default 3` },
      )
      return put(`/node_modules/g/index.js`, { file: `export default 3` })
    case `an install of a package it looked for`: {
      const nope = pnpm(b.root, `nope`, `1.0.0`)
      put(`${nope}/package.json`, { file: `{"name":"nope","version":"1.0.0"}` })
      return put(`${b.pkg}/node_modules/nope`, { link: nope })
    }
    case `an edit to a fixture under node_modules`:
      return put(`${b.root}/test/fixtures/node_modules/fake/index.js`, {
        file: `export default 2`,
      })
    case `an edit to a workspace package`:
      return put(`${b.root}/packages/lib/index.js`, {
        file: `export const lib = 2`,
      })
    case `an edit to a folder without a manifest`:
      return put(`${b.root}/node_modules/bare/gate.json`, {
        file: `{"gate":"shut"}`,
      })
    case `an edit to an unversioned package`:
      return put(`${b.root}/node_modules/unversioned/index.js`, {
        file: `export default 2`,
      })
    case `an edit to a file outside the repository`:
      return put(`/etc/gap.conf`, { file: `gate=shut` })
    case `a change to a variable it read`:
      envB.GATE = `shut`
      return undefined
    case `a change to a variable a child read`:
      envB.CHILD = `off`
      return undefined
    case `an edit to a farther cascade file`:
      return put(FARTHER_CASCADE, { file: `root = true` })
    case `a file where the run looked above the repository`:
      return put(path.join(path.dirname(b.root), `tsconfig.base.json`), {
        file: `{"extends": "x"}`,
      })
    case `a change to a variable it did not read`:
      envB.OTHER = `changed`
      return undefined
    case `a new VITE_ variable`:
      envB.VITE_NEW = `on`
      return undefined
    default:
      for (const file of findUpFiles(plan).after)
        if (!machine.has(file)) put(file, { file: `{}` })
      return undefined
  }
}
// A checkout's view, over the machine as the CLI's file system (`worldOf`).
const viewIn = (co, machine, env) =>
  storeView({
    pkg: co.pkg,
    root: co.root,
    roots: rootsOf(co),
    world: worldOf({
      pkg: co.pkg,
      fs: {
        realpath: (at) => realIn(machine, at),
        text: (at) => machine.get(realIn(machine, at) ?? at)?.file,
      },
      hash: (key) => hashIn(machine, key),
      env: (name) => env[name],
      names: () => Object.keys(env),
    }),
  })
// A run's reads in a checkout, in order, each with the hash taken as it
// read: a variable's is the view's at the read, as the CLI takes it, and a
// child's read logs none (null), which the runner's value fills.
const readsWithHashes = (machine, co, reads, reversed = false, view) => {
  const keys = readsIn(co, reads)
  const hashOf = (name, key) =>
    name === `a child's variable`
      ? null
      : key.startsWith(`env:`)
        ? view.now(key)
        : hashIn(machine, key)
  return (reversed ? keys.reverse() : keys).map(([name, key]) => ({
    name,
    input: [key, hashOf(name, key)],
  }))
}
// The reads that Vite and Vitest make while a context warms, which the CLI
// keeps in the check's global key, and those the config's hooks make, which
// it keeps as the session's log (the hook log): neither is a unit's input.
const WARM_READS = [
  `a bundle in the state directory`,
  `.git`,
  `the find-up search`,
  `a file read above the repository`,
]
const HOOK_READS = [`PWD`]
// A unit's reads that many units make alike: a variable, and files under
// node_modules, which the store keeps in one shared set.
const SHARED_READS = [
  `a variable`,
  `a child's variable`,
  `a copy of the environment`,
  `an installed package`,
  `a package directory stat`,
  `a package lookup`,
  `a scoped package`,
  `an absent package`,
  `a package at the machine's root`,
  `a workspace package`,
  `a fixture under node_modules`,
  `a folder without a manifest`,
  `an unversioned manifest`,
]
const CONFIG_READS = [...WARM_READS, ...HOOK_READS]
// What the store keeps of a run in a checkout, as the CLI keeps it: the
// unit's id (its check's global key over the package's manifest and config,
// and the config's reads as the contexts warmed), its inputs with those many
// units read alike in one shared set, and the log of the config's reads that
// a later check replays, each as stored text.
const storedOf = (view, read, co, machine, configIn) => {
  const warmIn = (name) => WARM_READS.includes(name) && configIn === `warm`
  const of = (names) =>
    read.filter(({ name }) => names(name)).map(({ input }) => input)
  const { codec } = view
  const { inputs, set } = sharedSet(
    codec,
    view.stored(of((name) => !CONFIG_READS.includes(name))),
  )
  const globalKey = globalKeyOf({
    codec,
    files: [`${co.pkg}/vitest.config.ts`, `${co.pkg}/package.json`].map(
      (file) => [file, hashIn(machine, `fs:${file}`)],
    ),
    warm: view.stored(of(warmIn)),
    rest: [`v24.0.0`, null],
  })
  return {
    id: unitIdOf({
      codec,
      globalKey,
      file: `${co.pkg}/tests/a.oracle.test.ts`,
      spec: `a`,
      select: null,
      ignore: [],
    }),
    inputs: codec.encode(JSON.stringify(inputs)),
    set:
      set === undefined
        ? undefined
        : { path: set.path, inputs: codec.encode(JSON.stringify(set.inputs)) },
    log: codec.encode(
      JSON.stringify(
        view.storedLog(
          of((name) => CONFIG_READS.includes(name) && !warmIn(name)),
        ),
      ),
    ),
  }
}
const reuseDriver = guarded((plan, observe) => {
  const world = machineOf(plan)
  const { machine } = world
  const envA = { PWD: plan.a.pkg, GATE: `open`, CHILD: `on`, OTHER: `x` }
  const envB = { PWD: plan.b.pkg, GATE: `open`, CHILD: `on`, OTHER: `x` }
  const pinsA = new Map([
    [`foo@1.0.0`, `sha512-foo-1.0.0`],
    [`@scope/bar@1.0.0`, `sha512-bar-1.0.0`],
  ])
  if (plan.pinRoot === true) pinsA.set(`g@1.0.0`, `sha512-g-1.0.0`)
  const pinsB = new Map(pinsA)
  world.lock(plan.a, pinsA)
  world.lock(plan.b, pinsB)
  const viewA = viewIn(plan.a, machine, envA)
  const readA = readsWithHashes(machine, plan.a, plan.reads, false, viewA)
  if (plan.duringRun === true) {
    const next = world.pnpm(plan.a.root, `foo`, `1.1.0`)
    world.put(`${next}/package.json`, {
      file: `{"name":"foo","version":"1.1.0"}`,
    })
    world.put(`${next}/index.js`, { file: `export default 2` })
    world.put(`${plan.a.pkg}/node_modules/foo`, { link: next })
    pinsA.set(`foo@1.1.0`, `sha512-foo-1.1.0`)
    world.lock(plan.a, pinsA)
    // The run read the variable before it changed: it keeps that value.
    envA.GATE = `shut`
  }
  const runA = storedOf(viewA, readA, plan.a, machine, plan.configIn)
  // The second checkout's daemon keeps one view across its checks.
  const viewB = viewIn(plan.b, machine, envB)
  // A check finds the run by its unit's id, and reuses it when every stored
  // input (a shared set's, by the set the run named), and every read of its
  // log, still holds.
  const holds = (text) =>
    JSON.parse(viewB.codec.decode(text)).every(([key, hash]) =>
      key.startsWith(`shared:`)
        ? key === runA.set?.path && holds(runA.set.inputs)
        : viewB.now(key) === hash,
    )
  const check = () =>
    storedOf(
      viewB,
      readsWithHashes(
        machine,
        plan.b,
        plan.reads,
        plan.orderB === `reversed`,
        viewB,
      ),
      plan.b,
      machine,
      plan.configIn,
    ).id === runA.id &&
    holds(runA.inputs) &&
    holds(runA.log)
  observe(`first`, check())
  viewB.forget()
  change(plan, world, envB, pinsB)
  world.lock(plan.b, pinsB)
  observe(`reused`, check())
  for (const state of reuseReach(plan)) observe(`reach`, state)
})
const reuseCheck = (law) => (_plan, trace, expected) =>
  threw(law, trace) ??
  differs(`first`, law, seenOf(trace)(`first`), expected.first) ??
  differs(`reused`, law, seenOf(trace)(`reused`), expected.reused) ??
  pass
const reuseOf = (overrides) => (base) => ({
  ...base,
  duringRun: false,
  pinRoot: false,
  ...overrides,
  layout: { ...base.layout, ...(overrides.layout ?? {}) },
})
const LAYOUTS = [
  ...Object.values(QUOTED_STATES),
  `two exports without .git`,
  `checkouts at different depths`,
  `a checkout under another top directory`,
  `a worktree's .git file`,
  `an export without .git`,
  `a find-up file on the machine`,
  `the package under a node_modules`,
  `reads in another order`,
]
// The read each change is seen by, for its constructed history.
const witnessOf = (name) =>
  name.startsWith(`a find-up file`)
    ? `the find-up search`
    : (CHANGES[name][0] ?? `an installed package`)

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.reuse`,
  owns: [
    `oracle-gaps/portable.mjs#storeView`,
    `oracle-gaps/portable.mjs#pathOfKey`,
    `oracle-gaps/portable.mjs#worldOf`,
    `oracle-gaps/portable.mjs#lockfileFor`,
    `oracle-gaps/portable.mjs#globalKeyOf`,
    `oracle-gaps/portable.mjs#unitIdOf`,
    `oracle-gaps/portable.mjs#sharedSet`,
  ],
  // Each check takes what is installed, each package's hash and each
  // find-up answer once: a speed promise, owed a cost law (maintainer
  // decision, 2026-11-12).
  work: { ratio: 1 },
  law: {
    statement: `For every run in one checkout of a repository and every change made before another checkout's next check, at any place on the machine, that check reuses the run exactly when no input the run read differs: a repository file, by its path relative to the root and its content; a package the lockfile pins, by its name, version and pin, and any other package under a node_modules (a committed fixture, one outside the repository), by its files' text; each file of a name read above the repository, by its rank among the ancestors that have it (a look past the last one, by finding none); a variable, by its value with repository paths relative; .git, by its existence. A workspace link, a folder without a versioned manifest, the package's own files, and a file outside the repository count by their text. A daemon's next check judges the change as a fresh one does.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21 ("A stored run is reused when every repository file it read has the same content, named by its path relative to the repository root, and every dependency package it loaded has the same lockfile version and integrity ... so a fresh clone and install at the same commit on the same machine reuses it"). Decisions of 2026-12-22: a read above the root counts as the nearest ancestor that has the name, and then (decision of 2026-12-22) each file of a name read above the root counts by its rank among the ancestors that have it; only a variable read by name is an input; an installed package needs a versioned manifest that the lockfile pins (decision of 2026-12-22: a package the lockfile does not pin counts by its files' text); .git counts by existence.`,
    limits: `The reads are an input (the read watch's law); one change per history; the fixed machine above.`,
  },
  histories: {
    arbitrary: reuseArbitrary,
    fixedSeeds: [20261222],
    runs: 200,
    states: [
      ...Object.keys(CHANGES).map((name) => `change: ${name}`),
      ...READS.map((read) => `read: ${read}`),
      ...LAYOUTS,
      ...LOCKFILE_FORMATS.map((format) => `lockfile: ${format}`),
      `config reads: warm`,
      `config reads: log`,
      `inputs many units read alike`,
      `a package installed during the run`,
      `a pinned package at the machine's root`,
    ],
    measured: [],
    constructed: [
      {
        // Walks from two depths that each find one file of the name, one of
        // them at the top directory: they store one set, in the global key.
        name: `walks from two depths, one ending at the top`,
        enters: [
          `a checkout under another top directory`,
          `read: the find-up search`,
          `config reads: warm`,
          `change: a find-up file farther than one found`,
        ],
        build: reuseOf({
          layout: { places: `elsewhere` },
          findUp: `shared`,
          configIn: `warm`,
          reads: [`the find-up search`],
          change: `a find-up file farther than one found`,
        }),
      },
      {
        // A variable the run read, which changed before the run was stored:
        // the run keeps the value it read, which the second checkout has.
        name: `a variable that changed during the run`,
        enters: [`read: a variable`, `change: no change`],
        build: reuseOf({
          duringRun: true,
          lockfile: `pnpm 9`,
          reads: [`a variable`],
          change: `no change`,
        }),
      },
      {
        // The package's file, then its directory: one stored input, which
        // the file's change marks moved whatever the directory read finds.
        name: `a package file and its directory during the run`,
        enters: [
          `a package installed during the run`,
          `read: an installed package`,
          `read: a package directory stat`,
          `change: a new version of a package it loaded`,
        ],
        build: reuseOf({
          duringRun: true,
          lockfile: `pnpm 9`,
          reads: [`an installed package`, `a package directory stat`],
          change: `a new version of a package it loaded`,
        }),
      },
      {
        // A walk from under another top directory, whose checkout finds the
        // shared file at its second rank once a nearer one appears.
        name: `a find-up file nearer than any, under another top directory`,
        enters: [
          `a checkout under another top directory`,
          `a find-up file on the machine`,
          `read: the find-up search`,
          `change: a find-up file nearer than any`,
        ],
        build: reuseOf({
          layout: { places: `elsewhere`, cliInside: false },
          findUp: `shared`,
          lockfile: `pnpm 9`,
          configIn: `warm`,
          reads: [`the find-up search`],
          change: `a find-up file nearer than any`,
        }),
      },
      {
        // Without a lockfile, the package's directory alone, beside a look
        // above the repository: a new version moves the link it names.
        name: `a package directory without a lockfile`,
        enters: [
          `lockfile: none`,
          `read: a package directory stat`,
          `read: a file read above the repository`,
          `change: a new version of a package it loaded`,
        ],
        build: reuseOf({
          layout: { places: `beside`, cliInside: false },
          pkgPlace: `packages`,
          gitA: `directory`,
          gitB: `directory`,
          findUp: `none`,
          lockfile: `none`,
          orderB: `same`,
          configIn: `warm`,
          reads: [
            `a package directory stat`,
            `a file read above the repository`,
          ],
          change: `a new version of a package it loaded`,
        }),
      },
      {
        name: `a pinned package at the machine's root`,
        enters: [
          `a pinned package at the machine's root`,
          `read: a package at the machine's root`,
          `change: an edit inside a package it loaded`,
        ],
        build: reuseOf({
          pinRoot: true,
          lockfile: `pnpm 9`,
          reads: [`a package at the machine's root`],
          change: `an edit inside a package it loaded`,
        }),
      },
      {
        // The second checkout installs the same version: the stored run
        // read the version before it.
        name: `a package installed during the run`,
        enters: [
          `a package installed during the run`,
          `read: an installed package`,
          `change: a new version of a package it loaded`,
        ],
        build: reuseOf({
          duringRun: true,
          lockfile: `pnpm 9`,
          reads: [`an installed package`],
          change: `a new version of a package it loaded`,
        }),
      },
      {
        // A variable and a file under node_modules: a unit's inputs that
        // the store keeps in one shared set.
        name: `inputs many units read alike`,
        enters: [
          `inputs many units read alike`,
          `read: a variable`,
          `read: a workspace package`,
          `change: a change to a variable it read`,
        ],
        build: reuseOf({
          reads: [`a variable`, `a workspace package`],
          change: `a change to a variable it read`,
        }),
      },
      {
        // Reads under the root and under the state directory, which sort
        // apart by absolute path where the second checkout is elsewhere.
        name: `config reads in the global key, elsewhere`,
        enters: [
          `config reads: warm`,
          `a checkout under another top directory`,
          `read: .git`,
          `read: a bundle in the state directory`,
          `change: no change`,
        ],
        build: reuseOf({
          configIn: `warm`,
          layout: { places: `elsewhere` },
          gitA: `directory`,
          gitB: `directory`,
          reads: [`.git`, `a bundle in the state directory`],
          change: `no change`,
        }),
      },
      ...LOCKFILE_FORMATS.map((format) => ({
        name: `lockfile: ${format}`,
        enters: [
          `lockfile: ${format}`,
          `read: an installed package`,
          `change: a new lockfile pin of a package it loaded`,
        ],
        build: reuseOf({
          lockfile: format,
          reads: [`an installed package`],
          change: `a new lockfile pin of a package it loaded`,
        }),
      })),
      ...Object.keys(CHANGES).map((name) => ({
        name: `change: ${name}`,
        enters: [
          `change: ${name}`,
          `read: ${witnessOf(name)}`,
          ...(name === `a find-up file farther than one found`
            ? [`a find-up file on the machine`]
            : []),
        ],
        build: reuseOf({
          change: name,
          reads: [witnessOf(name)],
          ...(name === `a find-up file farther than one found`
            ? { findUp: `shared`, layout: { places: `deeper` } }
            : {}),
        }),
      })),
      ...READS.map((read) => ({
        name: `read: ${read}`,
        enters: [`read: ${read}`, `change: no change`, `config reads: log`],
        build: reuseOf({ reads: [read], change: `no change`, configIn: `log` }),
      })),
      {
        name: `checkouts at different depths`,
        enters: [
          `checkouts at different depths`,
          `read: the find-up search`,
          `read: PWD`,
          `change: no change`,
        ],
        build: reuseOf({
          layout: { places: `deeper` },
          reads: [`PWD`, `the find-up search`],
          change: `no change`,
        }),
      },
      {
        name: `a checkout under another top directory`,
        enters: [
          `a checkout under another top directory`,
          `checkouts at different depths`,
          `read: a repository file`,
          `read: a file outside the repository`,
          `change: no change`,
        ],
        build: reuseOf({
          layout: { places: `elsewhere` },
          reads: [`a repository file`, `a file outside the repository`],
          change: `no change`,
        }),
      },
      // A root whose name JSON escapes, in either checkout: its paths in
      // the stored text, PWD and the state directory's bundle are named
      // by the root's placeholder too.
      ...QUOTED.map((places) => ({
        name: QUOTED_STATES[places],
        enters: [
          QUOTED_STATES[places],
          `read: a repository file`,
          `read: a module`,
          `read: PWD`,
          `read: a bundle in the state directory`,
          `change: no change`,
        ],
        build: reuseOf({
          layout: { places },
          reads: [
            `a bundle in the state directory`,
            `a repository file`,
            `a module`,
            `PWD`,
          ],
          change: `no change`,
        }),
      })),
      {
        name: `a worktree's .git file`,
        enters: [`a worktree's .git file`, `read: .git`, `change: no change`],
        build: reuseOf({ gitB: `file`, reads: [`.git`], change: `no change` }),
      },
      {
        name: `two exports without .git`,
        enters: [
          `two exports without .git`,
          `an export without .git`,
          `read: .git`,
          `change: no change`,
        ],
        build: reuseOf({
          gitA: `missing`,
          gitB: `missing`,
          reads: [`.git`],
          change: `no change`,
        }),
      },
      {
        name: `an export without .git`,
        enters: [`an export without .git`, `read: .git`, `change: no change`],
        build: reuseOf({
          gitB: `missing`,
          reads: [`.git`],
          change: `no change`,
        }),
      },
      {
        name: `a find-up file on the machine`,
        enters: [
          `a find-up file on the machine`,
          `read: the find-up search`,
          `checkouts at different depths`,
          `change: no change`,
        ],
        build: reuseOf({
          layout: { places: `deeper` },
          findUp: `shared`,
          reads: [`the find-up search`],
          change: `no change`,
        }),
      },
      {
        name: `reads in another order`,
        enters: [
          `reads in another order`,
          `read: a repository file`,
          `read: a file outside the repository`,
          `checkouts at different depths`,
          `a checkout under another top directory`,
          `change: no change`,
        ],
        build: reuseOf({
          layout: { places: `elsewhere` },
          orderB: `reversed`,
          reads: [`a repository file`, `a file outside the repository`],
          change: `no change`,
        }),
      },
      {
        name: `the package under a node_modules`,
        enters: [
          `the package under a node_modules`,
          `read: a repository file`,
          `change: an edit to a file it read`,
        ],
        build: reuseOf({
          pkgPlace: `node_modules`,
          reads: [`a repository file`],
          change: `an edit to a file it read`,
        }),
      },
    ],
  },
  resolve: resolveReuse,
  model: reuseModel,
  driver: reuseDriver,
  check: reuseCheck(REUSE),
  calibrations: [
    {
      // A store that never shares: the other checkout computes again.
      name: `no reuse between checkouts`,
      history: { constructed: `change: no change` },
      law: REUSE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reused` ? { ...row, value: false } : row,
        ),
    },
    {
      // A stale result after a counted change.
      name: `reused after an edit it read`,
      history: { constructed: `change: an edit to a file it read` },
      law: REUSE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reused` ? { ...row, value: true } : row,
        ),
    },
  ],
})

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.stale-allowed`,
  owns: [`oracle-gaps/portable.mjs#storeView`],
  work: { ratio: 1 },
  law: {
    statement: `For every run that loaded a package the lockfile pins, an edit to that package's files that changes neither its version nor its pin leaves the run reused in another checkout of the repository: the package is judged by its name, version and pin, and its files are not hashed again.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: "A change inside node_modules that the lockfile does not show may be reused stale"; not hashing node_modules files again ("That's very expensive").`,
    limits: `Packages in pnpm's layout, pinned by the checkout's lockfile; the edit is to one file of each.`,
  },
  histories: {
    arbitrary: reuseArbitrary.map(
      (h) => ({
        ...h,
        change: `an edit inside a package it loaded`,
        // A lockfile pins the packages; the package at the machine's root
        // is pinned by none (the reuse law judges it).
        lockfile: h.lockfile === `none` ? `pnpm 9` : h.lockfile,
        reads: READS.filter(
          (read) =>
            read === `an installed package` ||
            (h.reads.includes(read) &&
              read !== `a package at the machine's root`),
        ),
      }),
      (/** @type {any} */ value) => {
        if (value?.change !== `an edit inside a package it loaded`)
          throw new Error(`not this law's history`)
        return value
      },
    ),
    fixedSeeds: [20261222],
    runs: 50,
    states: [
      `change: an edit inside a package it loaded`,
      `read: a scoped package`,
      `checkouts at different depths`,
    ],
    // The reads, layouts and lockfiles this law's histories also enter.
    measured: [
      ...LOCKFILE_FORMATS.map((format) => `lockfile: ${format}`),
      `config reads: warm`,
      `config reads: log`,
      `inputs many units read alike`,
      `a package installed during the run`,
      `a pinned package at the machine's root`,
      ...READS.filter(
        (read) =>
          read !== `a package at the machine's root` &&
          read !== `a scoped package`,
      ).map((read) => `read: ${read}`),
      `lockfile: none`,
      ...LAYOUTS.filter((layout) => layout !== `checkouts at different depths`),
    ],
    constructed: [
      {
        name: `an edit inside two packages, at another depth`,
        enters: [
          `change: an edit inside a package it loaded`,
          `read: a scoped package`,
          `checkouts at different depths`,
        ],
        build: reuseOf({
          layout: { places: `deeper` },
          lockfile: `pnpm 9`,
          reads: [`an installed package`, `a scoped package`],
        }),
      },
    ],
  },
  resolve: resolveReuse,
  model: reuseModel,
  driver: reuseDriver,
  check: reuseCheck(STALE),
  calibrations: [
    {
      // Hashing the packages' files: the edit is seen.
      name: `files hashed again`,
      history: { constructed: `an edit inside two packages, at another depth` },
      law: STALE,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `reused` ? { ...row, value: false } : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Store key.

// A repository's identity, as one of the forms a clone's origin takes, or
// its root commits, or no git at all.
const REPOS = [`TanStack/oracles`, `TanStack/db`]
const REMOTE_FORMS = [
  `https`,
  `token`,
  `scp`,
  `ssh port`,
  `upper host`,
  `lower path`,
  `trailing`,
  `local`,
  `file url`,
  `local lower`,
  `another host`,
]
const identityArbitrary = fc.oneof(
  fc.record({
    kind: fc.constant(`remote`),
    repo: fc.constantFrom(...REPOS),
    form: fc.constantFrom(...REMOTE_FORMS),
  }),
  fc.record({
    kind: fc.constant(`commits`),
    commits: fc.subarray([`a1`, `b2`, `c3`], { minLength: 1 }),
  }),
  fc.record({
    kind: fc.constant(`no git`),
    root: fc.constantFrom(`/home/u/a/repo`, `/home/u/b/clone`),
  }),
)
const PACKAGE_PATHS = [`packages/app`, `packages/lib`, `.`]
const keyArbitrary = fc.record({
  a: identityArbitrary,
  b: identityArbitrary,
  pathA: fc.constantFrom(...PACKAGE_PATHS),
  pathB: fc.constantFrom(...PACKAGE_PATHS),
})
// The origin URL a form spells: a hosted repository, or one in a directory
// on this machine.
const remoteOf = ({ repo, form }) =>
  ({
    https: `https://github.com/${repo}`,
    token: `https://user:secret@github.com/${repo}.git`,
    scp: `git@github.com:${repo}.git`,
    'ssh port': `ssh://git@github.com:22/${repo}.git`,
    'upper host': `https://GitHub.com/${repo}`,
    'lower path': `https://github.com/${repo.toLowerCase()}`,
    trailing: `https://github.com/${repo}.git/`,
    local: `/srv/git/${repo}.git`,
    'file url': `file:///srv/git/${repo}`,
    'local lower': `/srv/git/${repo.toLowerCase()}.git`,
    'another host': `https://gitlab.com/${repo}`,
  })[form]
const identityIn = (spec) =>
  spec.kind === `remote`
    ? { root: `/home/u/a/repo`, remote: remoteOf(spec), rootCommits: [`a1`] }
    : spec.kind === `commits`
      ? { root: `/home/u/a/repo`, rootCommits: spec.commits }
      : { root: spec.root }
// The model: which repository an identity names. Every form of one hosted
// origin names one repository, whatever its case (decision by Kyle Mathews,
// 2026-12-22); a directory on this machine names it by its path, whose case
// counts; without a remote, the
// first root commit by name; without git, the root itself.
const repositoryNamed = (spec) => {
  if (spec.kind === `commits`) return `commit ${[...spec.commits].sort()[0]}`
  if (spec.kind === `no git`) return `path ${spec.root}`
  if (spec.form === `local lower`)
    return `directory /srv/git/${spec.repo.toLowerCase()}`
  if (spec.form === `local` || spec.form === `file url`)
    return `directory /srv/git/${spec.repo}`
  if (spec.form === `another host`)
    return `hosted gitlab.com ${spec.repo.toLowerCase()}`
  return `hosted github.com ${spec.repo.toLowerCase()}`
}
const keyModel = (plan) => ({
  same:
    repositoryNamed(plan.a) === repositoryNamed(plan.b) &&
    plan.pathA === plan.pathB,
})
const oneOrigin = (plan) =>
  plan.a.kind === `remote` &&
  plan.b.kind === `remote` &&
  plan.a.repo === plan.b.repo &&
  plan.a.form !== plan.b.form
const keyReach = (plan) => [
  ...(keyModel(plan).same ? [`one store`] : [`two stores`]),
  ...(oneOrigin(plan) ? [`two forms of one origin`] : []),
  ...([plan.a, plan.b].some(
    (spec) => spec.kind === `remote` && spec.form.startsWith(`local`),
  )
    ? [`a remote on this machine`]
    : []),
  ...(plan.a.kind === `commits` && plan.b.kind === `commits`
    ? [`root commits`]
    : []),
  ...(plan.a.kind === `no git` || plan.b.kind === `no git` ? [`no git`] : []),
  ...(plan.pathA !== plan.pathB ? [`another package path`] : []),
]
const keyOf = (overrides) => (base) => ({ ...base, ...overrides })

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.store-key`,
  owns: [
    `oracle-gaps/portable.mjs#identityOf`,
    `oracle-gaps/portable.mjs#storeKeyFor`,
    `oracle-gaps/portable.mjs#normalizeRemote`,
    `oracle-gaps/portable.mjs#packagePathIn`,
  ],
  law: {
    statement: `For every two checkouts, the store's key is the same exactly when they name one repository and one package path in it: every spelling of one hosted origin (protocol, user and token, scp colon, port, the case of its host and path, .git suffix, trailing slash) names one repository; a remote in a directory on this machine names it by that path, whose case counts; without a remote, the first root commit by name; without git, the root's own path.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: "The store is keyed by the repository and package, not the checkout's location". Decision of 2026-12-22: the identity is the normalized origin, else the root commit, else the path; decision of 2026-12-22: a hosted origin is compared without case.`,
    limits: `GitHub-style remotes and /srv/git directories of two repositories; three root commits; three package paths.`,
  },
  histories: {
    arbitrary: keyArbitrary,
    fixedSeeds: [20261222],
    runs: 200,
    states: [
      `one store`,
      `two stores`,
      `two forms of one origin`,
      `a remote on this machine`,
      `root commits`,
      `no git`,
      `another package path`,
    ],
    measured: [],
    constructed: [
      {
        name: `two forms of one origin`,
        enters: [`two forms of one origin`, `one store`],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `scp` },
          b: { kind: `remote`, repo: `TanStack/oracles`, form: `token` },
          pathA: `packages/app`,
          pathB: `packages/app`,
        }),
      },
      {
        name: `one origin with the host in capitals`,
        enters: [`two forms of one origin`, `one store`],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `upper host` },
          b: { kind: `remote`, repo: `TanStack/oracles`, form: `https` },
          pathA: `packages/app`,
          pathB: `packages/app`,
        }),
      },
      {
        name: `one origin with its path in another case`,
        enters: [`two forms of one origin`, `one store`],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `lower path` },
          b: { kind: `remote`, repo: `TanStack/oracles`, form: `scp` },
          pathA: `packages/app`,
          pathB: `packages/app`,
        }),
      },
      {
        name: `one repository on another host`,
        enters: [`two forms of one origin`, `two stores`],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `another host` },
          b: { kind: `remote`, repo: `TanStack/oracles`, form: `https` },
          pathA: `packages/app`,
          pathB: `packages/app`,
        }),
      },
      {
        name: `two stores`,
        enters: [`two stores`],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `https` },
          b: { kind: `remote`, repo: `TanStack/db`, form: `https` },
        }),
      },
      {
        name: `a remote on this machine`,
        enters: [
          `a remote on this machine`,
          `two forms of one origin`,
          `two stores`,
        ],
        build: keyOf({
          a: { kind: `remote`, repo: `TanStack/oracles`, form: `local` },
          b: { kind: `remote`, repo: `TanStack/oracles`, form: `local lower` },
          pathA: `.`,
          pathB: `.`,
        }),
      },
      {
        name: `root commits`,
        enters: [`root commits`, `one store`],
        build: keyOf({
          a: { kind: `commits`, commits: [`a1`, `b2`] },
          b: { kind: `commits`, commits: [`a1`] },
          pathA: `.`,
          pathB: `.`,
        }),
      },
      {
        name: `no git`,
        enters: [`no git`, `two stores`],
        build: keyOf({
          a: { kind: `no git`, root: `/home/u/a/repo` },
          b: { kind: `no git`, root: `/home/u/b/clone` },
        }),
      },
      {
        name: `another package path`,
        enters: [`another package path`, `two stores`, `root commits`],
        build: keyOf({
          a: { kind: `commits`, commits: [`a1`] },
          b: { kind: `commits`, commits: [`a1`] },
          pathA: `packages/app`,
          pathB: `packages/lib`,
        }),
      },
    ],
  },
  model: keyModel,
  driver: guarded((plan, observe) => {
    // The package's path, as the CLI names it from the repository's root.
    const key = (spec, packagePath) => {
      const identity = identityIn(spec)
      const pkg =
        packagePath === `.` ? identity.root : `${identity.root}/${packagePath}`
      return storeKeyFor({
        identity: identityOf(identity),
        packagePath: packagePathIn(identity.root, pkg),
      })
    }
    observe(`same`, key(plan.a, plan.pathA) === key(plan.b, plan.pathB))
    for (const state of keyReach(plan)) observe(`reach`, state)
  }),
  check: (_plan, trace, expected) =>
    threw(KEY, trace) ??
    differs(`same`, KEY, seenOf(trace)(`same`), expected.same) ??
    pass,
  calibrations: [
    {
      // A key of the URL as written: two spellings, two stores.
      name: `the origin as written`,
      history: { constructed: `two forms of one origin` },
      law: KEY,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `same` ? { ...row, value: false } : row,
        ),
    },
  ],
})

// Lockfile pins.

const FORMATS = [
  `pnpm 9`,
  `pnpm 6`,
  `pnpm 5`,
  `npm 3`,
  `npm 1`,
  `yarn 1`,
  `yarn berry`,
  // A lockfile the store does not read, and one cut short.
  `bun`,
  `npm cut short`,
]
const PINNED_NOTHING = [`bun`, `npm cut short`]
const lockArbitrary = fc.record({
  format: fc.constantFrom(...FORMATS),
  packages: fc.uniqueArray(
    fc.record({
      name: fc.constantFrom(`foo`, `@scope/bar`, `baz-qux`),
      version: fc.constantFrom(`1.0.0`, `2.3.4`, `0.0.1-beta.1`),
      pin: fc.constantFrom(`integrity`, `tarball`),
      peers: fc.boolean(),
      multiline: fc.boolean(),
      // Installed from the registry, or from a tarball file, which pnpm
      // keys by the tarball and gives its version beside it.
      source: fc.constantFrom(`registry`, `tarball file`),
      // npm installs the same version a second time under another package,
      // with another integrity (another source).
      twice: fc.boolean(),
    }),
    { minLength: 1, maxLength: 3, selector: (p) => `${p.name}@${p.version}` },
  ),
})
const pinValue = (p) =>
  p.value ??
  (p.pin === `integrity`
    ? `sha512-${p.name.replace(/\W/g, ``)}${p.version.replace(/\W/g, ``)}`
    : `https://registry.example/${p.name}/-/${p.version}.tgz`)
// The lockfile text a package manager writes for the packages: the driver's
// input, rendered per format (yarn berry always has a checksum).
function lockText(plan) {
  const { format, packages } = plan
  if (format === `bun`)
    return JSON.stringify({
      lockfileVersion: 1,
      packages: Object.fromEntries(
        packages.map((p) => [
          p.name,
          [`${p.name}@${p.version}`, ``, {}, pinValue(p)],
        ]),
      ),
    })
  if (format === `npm cut short`)
    return lockText({ ...plan, format: `npm 3` }).slice(0, -20)
  // npm writes each further version of a name under the one before it: in
  // its own node_modules (version 3), or its dependencies (version 1).
  const npmPin = (p) =>
    p.pin === `integrity`
      ? { integrity: pinValue(p) }
      : { resolved: pinValue(p) }
  const versions = new Map()
  for (const p of packages)
    versions.set(p.name, [...(versions.get(p.name) ?? []), p])
  if (format === `npm 3`)
    return JSON.stringify({
      lockfileVersion: 3,
      // The root, a workspace link, and a bundled package pin nothing.
      packages: Object.fromEntries([
        [``, { name: `root`, version: `1.0.0` }],
        [`node_modules/lib`, { resolved: `packages/lib`, link: true }],
        [`node_modules/bundled`, { version: `1.0.0`, inBundle: true }],
        ...[...versions.values()].flatMap((list) =>
          list.map((p, depth) => [
            Array.from(
              { length: depth + 1 },
              () => `node_modules/${p.name}`,
            ).join(`/`),
            { version: p.version, ...npmPin(p) },
          ]),
        ),
        ...packages
          .filter((p) => p.twice === true)
          .map((p) => [
            `node_modules/other-${p.version.replace(/\W/g, ``)}/node_modules/${p.name}`,
            { version: p.version, integrity: `sha512-another-source` },
          ]),
      ]),
    })
  if (format === `npm 1`) {
    /** @param {Array<any>} chain */
    const entryOf = ([p, ...rest]) => ({
      version: p.version,
      ...npmPin(p),
      ...(rest.length > 0 ? { dependencies: { [p.name]: entryOf(rest) } } : {}),
    })
    return JSON.stringify({
      lockfileVersion: 1,
      // A bundled package pins nothing.
      dependencies: Object.fromEntries([
        ...[...versions].map(([name, list]) => [name, entryOf(list)]),
        [`bundled`, { version: `1.0.0`, bundled: true }],
      ]),
    })
  }
  if (format === `yarn 1`)
    return [
      `# yarn lockfile v1`,
      ``,
      // A file: package pins nothing.
      `"lib@file:./lib":`,
      `  version "0.0.0"`,
      ``,
      ...packages.flatMap((p) => [
        `"${p.name}@^${p.version}", "${p.name}@~${p.version}":`,
        `  version "${p.version}"`,
        ...(p.pin === `integrity`
          ? [
              `  resolved "https://registry.example/x.tgz"`,
              `  integrity ${pinValue(p)}`,
            ]
          : [`  resolved "${pinValue(p)}"`]),
        `  dependencies:`,
        `    other "^1.0.0"`,
        ``,
      ]),
    ].join(`\n`)
  if (format === `yarn berry`)
    return [
      `__metadata:`,
      `  version: 8`,
      ``,
      ...packages.flatMap((p) => [
        `"${p.name}@npm:^${p.version}":`,
        `  version: ${p.version}`,
        `  resolution: "${p.name}@npm:${p.version}"`,
        `  dependencies:`,
        `    other: "npm:^1.0.0"`,
        `  checksum: ${pinValue({ ...p, pin: `integrity` })}`,
        ``,
      ]),
    ].join(`\n`)
  const keyOf = (p) => {
    const peer = p.peers
      ? format === `pnpm 5`
        ? `_react@18.0.0`
        : `(react@18.0.0)`
      : ``
    if (format === `pnpm 9`)
      return p.source === `tarball file`
        ? `'${p.name}@file:${p.name.replace(/\W/g, ``)}-${p.version}.tgz${peer}':`
        : `'${p.name}@${p.version}${peer}':`
    if (format === `pnpm 6`) return `/${p.name}@${p.version}${peer}:`
    return `/${p.name}/${p.version}${peer}:`
  }
  const resolution = (p) => {
    const field = p.pin === `integrity` ? `integrity` : `tarball`
    return p.multiline
      ? [`    resolution:`, `      ${field}: ${pinValue(p)}`]
      : [`    resolution: {${field}: ${pinValue(p)}}`]
  }
  return [
    `lockfileVersion: '${format === `pnpm 9` ? `9.0` : format === `pnpm 6` ? `6.0` : `5.4`}'`,
    ``,
    `importers:`,
    `  .:`,
    `    dependencies: {}`,
    ``,
    `packages:`,
    ``,
    ...packages.flatMap((p) => [
      `  ${keyOf(p)}`,
      ...resolution(p),
      ...(format === `pnpm 9` && p.source === `tarball file`
        ? [`    version: ${p.version}`]
        : []),
      `    engines: {node: '>=18'}`,
      ``,
    ]),
    // pnpm 9 lists each package again under snapshots, with no resolution.
    ...(format === `pnpm 9`
      ? [
          `snapshots:`,
          ``,
          ...packages.flatMap((p) => [
            `  ${keyOf(p)}`,
            `    dependencies:`,
            `      other: 1.0.0`,
            ``,
          ]),
        ]
      : []),
  ].join(`\n`)
}
const fileOf = (format) =>
  format === `bun`
    ? `bun.lock`
    : format.startsWith(`pnpm`)
      ? `pnpm-lock.yaml`
      : format.startsWith(`npm`)
        ? `package-lock.json`
        : `yarn.lock`
// The model: each package's pin is its integrity, else its resolution; yarn
// berry's is its checksum. A version installed twice with two pins has none:
// the lockfile does not say which one a test loaded.
const pinsModel = (plan) => ({
  pins: PINNED_NOTHING.includes(plan.format)
    ? {}
    : Object.fromEntries(
        plan.packages
          .filter((p) => !(p.twice === true && plan.format === `npm 3`))
          .map((p) => [
            `${p.name}@${p.version}`,
            plan.format === `yarn berry`
              ? pinValue({ ...p, pin: `integrity` })
              : pinValue(p),
          ]),
      ),
})
const pinsReach = (plan) => [
  `format: ${plan.format}`,
  ...(plan.packages.some((p) => p.name.startsWith(`@`))
    ? [`a scoped name`]
    : []),
  ...(plan.packages.some((p) => p.peers) && plan.format.startsWith(`pnpm`)
    ? [`peers in the key`]
    : []),
  ...(plan.packages.some((p) => p.pin === `tarball`) &&
  plan.format !== `yarn berry`
    ? [`a tarball resolution`]
    : []),
  ...(plan.format === `pnpm 9` &&
  plan.packages.some((p) => p.source === `tarball file`)
    ? [`a package from a tarball file`]
    : []),
  ...(plan.format === `npm 3` && plan.packages.some((p) => p.twice === true)
    ? [`one version with two pins`]
    : []),
]

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.lockfile-pins`,
  owns: [
    `oracle-gaps/portable.mjs#lockfileIndex`,
    `oracle-gaps/portable.mjs#readPnpm`,
    `oracle-gaps/portable.mjs#readNpm`,
    `oracle-gaps/portable.mjs#readYarn`,
    `oracle-gaps/portable.mjs#nameOf`,
  ],
  law: {
    statement: `For every lockfile that pnpm (lockfile versions 5 to 9), npm (versions 1 to 3) or yarn (classic and berry) writes, the pin of each name@version it lists is its integrity, else its resolution (a tarball or registry URL), and yarn berry's is its checksum; a scoped name, the peers in a pnpm key, a resolution on its own lines, and a pnpm key that names a tarball file (whose version is beside it) do not change it; a version installed twice with two pins has no pin; a lockfile of another format, or one that does not parse, pins nothing.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: a dependency package is judged by "the same lockfile version and integrity".`,
    limits: `Up to three packages of three names and versions; one key form per format; a lockfile cut short is npm's.`,
  },
  histories: {
    arbitrary: lockArbitrary,
    fixedSeeds: [20261222],
    runs: 200,
    states: [
      ...FORMATS.map((format) => `format: ${format}`),
      `a scoped name`,
      `peers in the key`,
      `a tarball resolution`,
      `a package from a tarball file`,
      `one version with two pins`,
    ],
    measured: [],
    constructed: [
      {
        name: `one version with two pins`,
        enters: [`one version with two pins`, `format: npm 3`],
        build: (base) => ({
          ...base,
          format: `npm 3`,
          packages: [
            {
              name: `foo`,
              version: `1.0.0`,
              pin: `integrity`,
              peers: false,
              multiline: false,
              source: `registry`,
              twice: true,
            },
          ],
        }),
      },
      {
        name: `a package from a tarball file`,
        enters: [`a package from a tarball file`, `format: pnpm 9`],
        build: (base) => ({
          ...base,
          format: `pnpm 9`,
          packages: [
            {
              name: `foo`,
              version: `1.0.0`,
              pin: `integrity`,
              peers: false,
              multiline: false,
              source: `tarball file`,
              twice: false,
            },
          ],
        }),
      },
      ...FORMATS.map((format) => ({
        name: `format: ${format}`,
        enters: [`format: ${format}`, `a scoped name`],
        build: (base) => ({
          ...base,
          format,
          packages: [
            {
              name: `@scope/bar`,
              version: `2.3.4`,
              pin: `integrity`,
              peers: false,
              multiline: false,
              source: `registry`,
              twice: false,
            },
          ],
        }),
      })),
      {
        name: `peers in the key`,
        enters: [`peers in the key`, `format: pnpm 5`],
        build: (base) => ({
          ...base,
          format: `pnpm 5`,
          packages: [
            {
              name: `foo`,
              version: `1.0.0`,
              pin: `integrity`,
              peers: true,
              multiline: true,
              source: `registry`,
              twice: false,
            },
          ],
        }),
      },
      {
        name: `a tarball resolution`,
        enters: [`a tarball resolution`, `format: pnpm 9`],
        build: (base) => ({
          ...base,
          format: `pnpm 9`,
          packages: [
            {
              name: `foo`,
              version: `1.0.0`,
              pin: `tarball`,
              peers: true,
              multiline: false,
              source: `registry`,
              twice: false,
            },
          ],
        }),
      },
    ],
  },
  model: pinsModel,
  driver: guarded((plan, observe) => {
    observe(
      `pins`,
      Object.fromEntries(lockfileIndex(fileOf(plan.format), lockText(plan))),
    )
    for (const state of pinsReach(plan)) observe(`reach`, state)
  }),
  check: (_plan, trace, expected) =>
    threw(PINS, trace) ??
    differs(`pins`, PINS, seenOf(trace)(`pins`), expected.pins) ??
    pass,
  calibrations: [
    {
      // The peers kept in the version: `1.0.0_react@18.0.0`.
      name: `peers in the version`,
      history: { constructed: `peers in the key` },
      law: PINS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `pins`
            ? { ...row, value: { 'foo@1.0.0_react@18.0.0': `x` } }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// One reading per package.

// A virtual machine's git: each repository by its top level, with its
// origin and root commits; a top level reached through a link; a directory
// without git.
// Local clones: of /v/a, of that clone (as a file URL), of a checkout since
// removed, and two that name each other.
const VIRTUAL = [
  { top: `/v/a`, remote: `https://github.com/o/r`, commits: [`c2`, `c1`] },
  { top: `/v/b`, commits: [`c3`] },
  { top: `/v/c`, commits: [] },
  { top: `/v/link`, real: `/v/real`, commits: [`c4`] },
  { top: `/v/local`, remote: `/v/a`, commits: [`c1`] },
  { top: `/v/again`, remote: `file:///v/local`, commits: [`c1`] },
  { top: `/v/orphan`, remote: `/v/removed`, commits: [`c5`] },
  { top: `/v/p`, remote: `/v/q`, commits: [] },
  { top: `/v/q`, remote: `/v/p`, commits: [] },
]
const VIRTUAL_PACKAGES = [
  `/v/a`,
  `/v/a/pkg`,
  `/v/b/pkg`,
  `/v/c`,
  `/v/link/pkg`,
  `/v/none/pkg`,
  `/v/local/pkg`,
  `/v/again/pkg`,
  `/v/orphan/pkg`,
  `/v/p/pkg`,
]
const holderOf = (dir) =>
  VIRTUAL.find((repo) => dir === repo.top || dir.startsWith(`${repo.top}/`))
const virtualGit = (dir, args) => {
  const repo = holderOf(dir)
  if (repo === undefined) return undefined
  if (args[0] === `rev-parse`) return repo.top
  if (args[0] === `config`) return repo.remote
  return repo.commits.length > 0 ? repo.commits.join(`\n`) : undefined
}
const virtualRealpath = (dir) =>
  VIRTUAL.find((repo) => repo.top === dir)?.real ?? dir
const readingArbitrary = fc.record({
  lookups: fc.array(fc.constantFrom(...VIRTUAL_PACKAGES), {
    minLength: 1,
    maxLength: 16,
  }),
})
// The model: each lookup names the holder's real top level and its origin,
// else its first root commit by name, else its root's path; without git, the
// package itself.
// A repository's name: its hosted origin; else, for an origin that is a
// local repository not yet passed, that repository's name; else its first
// root commit by name; else none.
const nameOf = (top, passed) => {
  const repo = VIRTUAL.find((each) => each.top === top)
  if (repo === undefined) return undefined
  const local = repo.remote?.replace(/^file:\/\//, ``)
  if (repo.remote !== undefined && !local.startsWith(`/`))
    return `remote:github.com/o/r`
  const named =
    local === undefined || passed.includes(local)
      ? undefined
      : nameOf(local, [...passed, local])
  return (
    named ??
    (repo.commits.length > 0
      ? `commit:${[...repo.commits].sort()[0]}`
      : undefined)
  )
}
const readingModel = (plan) => ({
  found: plan.lookups.map((pkg) => {
    const repo = holderOf(pkg)
    if (repo === undefined) return { root: pkg, identity: `path:${pkg}` }
    const root = repo.real ?? repo.top
    return { root, identity: nameOf(repo.top, [root]) ?? `path:${root}` }
  }),
})
const readingReach = (plan) => [
  ...new Set(
    plan.lookups.map((pkg) => {
      const repo = holderOf(pkg)
      return repo === undefined
        ? `no git`
        : repo.real !== undefined
          ? `a linked top level`
          : repo.remote?.includes(`/v/`)
            ? `a local origin`
            : repo.remote !== undefined
              ? `an origin`
              : repo.commits.length > 0
                ? `root commits`
                : `no commits`
    }),
  ),
  ...(new Set(plan.lookups).size < plan.lookups.length
    ? [`a package read again`]
    : []),
]
const READING = `one reading`

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.one-reading`,
  // A package's repository is read once per process: git is the cost of a
  // store's key, a speed promise owed a cost law (maintainer decision,
  // 2026-11-12).
  work: { ratio: 1 },
  owns: [`oracle-gaps/portable.mjs#repositoryReader`],
  law: {
    statement: `For every sequence of lookups of packages on one machine, each lookup gives the package's repository: its root (git's top level by its real path, or the package itself without git) and its identity (the origin, where an origin that is a local repository names that repository's identity, back through local clones; else the first root commit by name; else the root's path); and a package read again costs no more git.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21 and 2026-12-22 (the identity); a speed promise is owed a cost law (maintainer decision, 2026-11-12).`,
    limits: `A virtual git of nine repositories (four of them local clones, two naming each other) and a directory without git; up to sixteen lookups; local origins as absolute paths and file URLs.`,
  },
  histories: {
    arbitrary: readingArbitrary,
    fixedSeeds: [20261222],
    runs: 40,
    states: [
      `no git`,
      `a linked top level`,
      `an origin`,
      `a local origin`,
      `root commits`,
      `no commits`,
      `a package read again`,
    ],
    measured: [],
    constructed: [
      {
        name: `every package, each read again`,
        enters: [
          `no git`,
          `a linked top level`,
          `an origin`,
          `a local origin`,
          `root commits`,
          `no commits`,
          `a package read again`,
        ],
        build: () => ({
          lookups: [...VIRTUAL_PACKAGES.slice(0, 6), ...VIRTUAL_PACKAGES],
        }),
      },
    ],
  },
  model: readingModel,
  driver: (plan, observe) => {
    // A fresh reader: one process's lookups.
    const read = repositoryReader({
      git: virtualGit,
      realpath: virtualRealpath,
    })
    try {
      observe(
        `found`,
        plan.lookups.map((pkg) => ({ ...read(pkg) })),
      )
    } catch (error) {
      observe(`error`, error instanceof Error ? error.message : String(error))
    }
    for (const state of readingReach(plan)) observe(`reach`, state)
  },
  check: (_plan, trace, expected) =>
    threw(READING, trace) ??
    differs(`found`, READING, seenOf(trace)(`found`), expected.found) ??
    pass,
  calibrations: [
    {
      // The link's own path: a package named through it is no root.
      name: `the top level as git spelled it`,
      history: { constructed: `every package, each read again` },
      law: READING,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `found`
            ? {
                ...row,
                value: /** @type {Array<{ root: string }>} */ (row.value).map(
                  (found) =>
                    found.root === `/v/real`
                      ? { ...found, root: `/v/link` }
                      : found,
                ),
              }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Shared sets.

// A unit's inputs, each a key in a checkout (`{root}` its repository root)
// and a hash: variables and files under node_modules, which many units read
// alike, and the unit's own files.
const SHARED_POOL = [
  `env:GATE`,
  `env:HOME`,
  `fs:{root}/node_modules/lib/index.js`,
  `dep:{root}/node_modules/.pnpm/foo@1.0.0/node_modules/foo`,
  `fs:{root}/src/a.ts`,
  `{root}/src/b.ts`,
  `stat:/etc/gap.conf`,
]
const SHARED_ROOTS = { a: `/home/u/a/repo`, b: `/w/clone` }
const sharedArbitrary = fc.record({
  units: fc.array(
    fc.record({
      checkout: fc.constantFrom(`a`, `b`),
      inputs: fc.uniqueArray(
        fc.record({
          key: fc.constantFrom(...SHARED_POOL),
          hash: fc.constantFrom(`1`, `2`),
        }),
        { maxLength: 6, selector: (input) => input.key },
      ),
    }),
    { minLength: 1, maxLength: 3 },
  ),
})
const isShared = (key) =>
  key.startsWith(`env:`) || key.includes(`/node_modules/`)
// The model: each unit keeps its own inputs, in order; its variables and
// node_modules files go to one set when there are two or more, and two
// units' sets are one exactly when they hold the same inputs, wherever the
// checkouts are.
function sharedModel(plan) {
  const names = []
  return {
    units: plan.units.map((unit) => {
      const all = unit.inputs.map(({ key, hash }) => [key, hash])
      const common = all.filter(([key]) => isShared(key))
      if (common.length < 2) return { own: all, set: null }
      const text = JSON.stringify(common)
      if (!names.includes(text)) names.push(text)
      return {
        own: all.filter(([key]) => !isShared(key)),
        set: { inputs: common, name: names.indexOf(text) },
      }
    }),
  }
}
const sharedReach = (plan) => {
  const counts = plan.units.map(
    (unit) => unit.inputs.filter(({ key }) => isShared(key)).length,
  )
  const model = sharedModel(plan).units
  const sets = model.filter((unit) => unit.set !== null)
  const checkouts = new Set(
    plan.units
      .filter((_, i) => model[i].set !== null)
      .map((unit) => unit.checkout),
  )
  return [
    ...(counts.includes(1) ? [`one shared input`] : []),
    ...(counts.includes(2) ? [`two shared inputs`] : []),
    ...(new Set(sets.map((unit) => unit.set.name)).size < sets.length
      ? [`one set for two units`]
      : []),
    ...(new Set(sets.map((unit) => unit.set.name)).size > 1
      ? [`two sets`]
      : []),
    ...(checkouts.size > 1 && sets.length > 1 ? [`sets in two checkouts`] : []),
  ]
}
const SHARED = `shared sets`

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.shared-sets`,
  owns: [`oracle-gaps/portable.mjs#sharedSet`],
  law: {
    statement: `For every unit's stored inputs, the variables and files under node_modules that it read go to one shared set when there are two or more, and the unit keeps the rest in order; two units, in any checkouts of the repository, name one set exactly when their sets hold the same inputs, by their location-free text; a unit with fewer than two such inputs keeps them itself.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: units that read the same variables and node_modules files, in any checkout, point to one set named by its location-free text; a unit with fewer than two such inputs keeps them itself.`,
    limits: `Up to three units of up to six inputs from a fixed pool, in two checkouts.`,
  },
  histories: {
    arbitrary: sharedArbitrary,
    fixedSeeds: [20261222],
    runs: 80,
    states: [
      `one shared input`,
      `two shared inputs`,
      `one set for two units`,
      `two sets`,
      `sets in two checkouts`,
    ],
    measured: [],
    constructed: [
      {
        name: `one set across checkouts, beside another`,
        enters: [
          `two shared inputs`,
          `one set for two units`,
          `two sets`,
          `sets in two checkouts`,
        ],
        build: () => ({
          units: [
            {
              checkout: `a`,
              inputs: [
                { key: `fs:{root}/src/a.ts`, hash: `1` },
                { key: `env:GATE`, hash: `1` },
                { key: `fs:{root}/node_modules/lib/index.js`, hash: `1` },
              ],
            },
            {
              checkout: `b`,
              inputs: [
                { key: `env:GATE`, hash: `1` },
                { key: `fs:{root}/node_modules/lib/index.js`, hash: `1` },
                { key: `{root}/src/b.ts`, hash: `2` },
              ],
            },
            {
              checkout: `a`,
              inputs: [
                { key: `env:HOME`, hash: `2` },
                { key: `env:GATE`, hash: `1` },
                { key: `stat:/etc/gap.conf`, hash: `1` },
              ],
            },
          ],
        }),
      },
      {
        name: `one shared input`,
        enters: [`one shared input`],
        build: () => ({
          units: [
            {
              checkout: `b`,
              inputs: [
                { key: `env:GATE`, hash: `1` },
                { key: `fs:{root}/src/a.ts`, hash: `1` },
              ],
            },
          ],
        }),
      },
    ],
  },
  model: sharedModel,
  driver: guarded((plan, observe) => {
    const sets = []
    observe(
      `units`,
      plan.units.map((unit) => {
        const root = SHARED_ROOTS[unit.checkout]
        const codec = pathCodec([[root, `repo`]])
        // Back to the pool's form, wherever the checkout is.
        const template = (key) => codec.decode(key).replaceAll(root, `{root}`)
        const { inputs, set } = sharedSet(
          codec,
          unit.inputs.map(({ key, hash }) => [
            key.replaceAll(`{root}`, root),
            hash,
          ]),
        )
        const own = inputs
          .filter(([key]) => !key.startsWith(`shared:`))
          .map(([key, hash]) => [template(key), hash])
        if (set === undefined) return { own, set: null }
        if (!sets.includes(set.path)) sets.push(set.path)
        return {
          own,
          set: {
            inputs: set.inputs.map(([key, hash]) => [template(key), hash]),
            name: inputs.some(([key]) => key === set.path)
              ? sets.indexOf(set.path)
              : -1,
          },
        }
      }),
    )
    for (const state of sharedReach(plan)) observe(`reach`, state)
  }),
  check: (_plan, trace, expected) =>
    threw(SHARED, trace) ??
    differs(`units`, SHARED, seenOf(trace)(`units`), expected.units) ??
    pass,
  calibrations: [
    {
      // A set named by the checkout's own paths: a second worktree stores a
      // copy of every set.
      name: `a set per checkout`,
      history: { constructed: `one set across checkouts, beside another` },
      law: SHARED,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `units`
            ? {
                ...row,
                value: /** @type {Array<{ set: any }>} */ (row.value).map(
                  (unit, i) =>
                    unit.set === null
                      ? unit
                      : { ...unit, set: { ...unit.set, name: i } },
                ),
              }
            : row,
        ),
    },
  ],
})

// ---------------------------------------------------------------------------
// Ancestors.

// A repository root: posix, or a win32 path on a drive, as the CLI spells it
// (forward slashes), at some depth.
const ancestorArbitrary = fc.record({
  drive: fc.constantFrom(``, `C:`, `d:`),
  parts: fc.array(fc.constantFrom(`home`, `u`, `my repo`, `a.b`), {
    minLength: 1,
    maxLength: 4,
  }),
})
// The model: every directory above the root, nearest first, down to the
// file system's root (`/`, or the drive's root `C:/`).
const ancestorsModel = (plan) => ({
  above: plan.parts
    .slice(0, -1)
    .map(
      (_, i, all) => `${plan.drive}/${all.slice(0, all.length - i).join(`/`)}`,
    )
    .concat([`${plan.drive}/`]),
})
const ANCESTORS = `ancestors`

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.ancestors`,
  owns: [`oracle-gaps/portable.mjs#ancestorsAbove`],
  law: {
    statement: `For every repository root, posix or on a win32 drive, the directories above it are each directory between it and the file system's root, nearest first, ending at that root (\`/\`, or the drive's root such as \`C:/\`), and nothing else (no \`.\`, no bare \`C:\`).`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: a read above the root counts by its rank among the directories above it that have the name; the review of #489 (CodeRabbit): the walk must stop at the drive's root.`,
    limits: `Up to four path parts; drives C: and d:.`,
  },
  histories: {
    arbitrary: ancestorArbitrary,
    fixedSeeds: [20261222],
    runs: 60,
    states: [`a posix root`, `a drive root`],
    measured: [],
    constructed: [
      {
        name: `a root on a drive`,
        enters: [`a drive root`],
        build: () => ({ drive: `C:`, parts: [`home`, `u`, `my repo`] }),
      },
      {
        name: `a posix root`,
        enters: [`a posix root`],
        build: () => ({ drive: ``, parts: [`home`, `u`] }),
      },
    ],
  },
  model: ancestorsModel,
  driver: guarded((plan, observe) => {
    observe(`above`, ancestorsAbove(`${plan.drive}/${plan.parts.join(`/`)}`))
    observe(`reach`, plan.drive === `` ? `a posix root` : `a drive root`)
  }),
  check: (_plan, trace, expected) =>
    threw(ANCESTORS, trace) ??
    differs(`above`, ANCESTORS, seenOf(trace)(`above`), expected.above) ??
    pass,
  calibrations: [
    {
      // The walk past a drive's root: `C:` and `.` as directories above it.
      name: `the walk past the drive`,
      history: { constructed: `a root on a drive` },
      law: ANCESTORS,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `above`
            ? {
                ...row,
                value: [
                  .../** @type {Array<string>} */ (row.value).slice(0, -1),
                  `C:`,
                  `.`,
                ],
              }
            : row,
        ),
    },
  ],
})
// ---------------------------------------------------------------------------
// The lockfile walk.

const LOCKFILE_NAMES = [`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`]
// A package: posix, or on a win32 drive as the CLI spells it, at some depth;
// one lockfile in one of the directories from it up to the file system's
// root (by its index, nearest first; -1 for none), and maybe one in the
// process's current directory, which is no directory of the package.
const lockfileWalkArbitrary = fc.record({
  drive: fc.constantFrom(``, `C:`),
  parts: fc.array(fc.constantFrom(`home`, `u`, `pkg`), {
    minLength: 1,
    maxLength: 3,
  }),
  at: fc.integer({ min: -1, max: 3 }),
  name: fc.constantFrom(...LOCKFILE_NAMES),
  inCwd: fc.boolean(),
})
// The directories from the package up to the file system's root, nearest
// first, and a file's path in one of them.
const walkDirsOf = (plan) =>
  plan.parts
    .map(
      (_, i, all) => `${plan.drive}/${all.slice(0, all.length - i).join(`/`)}`,
    )
    .concat([`${plan.drive}/`])
const inDir = (dir, name) =>
  dir.endsWith(`/`) ? `${dir}${name}` : `${dir}/${name}`
const lockAtOf = (plan) => {
  const dirs = walkDirsOf(plan)
  return plan.at < 0
    ? undefined
    : inDir(dirs[Math.min(plan.at, dirs.length - 1)], plan.name)
}
// The model: the lockfile is the one in the nearest of those directories
// that holds one, else none; no path outside them is asked.
const lockfileWalkModel = (plan) => ({
  found: lockAtOf(plan) ?? null,
  outside: [],
})
const LOCKFILE_WALK = `lockfile walk`

oracleProperty({
  // The feedback loop's budget: each campaign ends within 10 s.
  timeout: 10_000,
  id: `oracle-gaps.store-law.lockfile-walk`,
  owns: [`oracle-gaps/portable.mjs#lockfileFor`],
  law: {
    statement: `For every package, posix or on a win32 drive, the lockfile that pins its packages is the one in the nearest directory, from the package's own up to the file system's root (\`/\`, or the drive's root such as \`C:/\`), that holds one, else none; no path outside those directories is asked, so a lockfile in the process's current directory pins nothing.`,
    authority: `Store law, decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21: a dependency package counts by "the same lockfile version and integrity", the checkout's lockfile; the review of #489 (CodeRabbit): a walk up stops at the drive's root. Found on Windows, 2026-12-23: the walk asked \`C:\` and then the current directory.`,
    limits: `Up to three path parts; drive C:; one lockfile of one format above the package, so which of two formats in one directory wins is not judged.`,
  },
  histories: {
    arbitrary: lockfileWalkArbitrary,
    fixedSeeds: [20261222],
    runs: 60,
    states: [
      `a posix package`,
      `a package on a drive`,
      `no lockfile above`,
      `a lockfile at the file system's root`,
      `a lockfile in the current directory`,
    ],
    measured: [],
    constructed: [
      {
        // A win32 package with no lockfile above it, run from a directory
        // that holds one.
        name: `a lockfile in the current directory`,
        enters: [
          `a package on a drive`,
          `no lockfile above`,
          `a lockfile in the current directory`,
        ],
        build: () => ({
          drive: `C:`,
          parts: [`home`, `pkg`],
          at: -1,
          name: `pnpm-lock.yaml`,
          inCwd: true,
        }),
      },
      {
        name: `a lockfile at the drive's root`,
        enters: [
          `a package on a drive`,
          `a lockfile at the file system's root`,
        ],
        build: () => ({
          drive: `C:`,
          parts: [`home`, `pkg`],
          at: 3,
          name: `yarn.lock`,
          inCwd: false,
        }),
      },
      {
        name: `a posix package`,
        enters: [`a posix package`, `a lockfile at the file system's root`],
        build: () => ({
          drive: ``,
          parts: [`pkg`],
          at: 3,
          name: `package-lock.json`,
          inCwd: true,
        }),
      },
    ],
  },
  model: lockfileWalkModel,
  driver: guarded((plan, observe) => {
    const dirs = walkDirsOf(plan)
    const lockAt = lockAtOf(plan)
    const inside = new Set(
      dirs.flatMap((dir) => LOCKFILE_NAMES.map((name) => inDir(dir, name))),
    )
    const asked = []
    const found = lockfileFor(dirs[0], (path) => {
      asked.push(path)
      return path === lockAt || (plan.inCwd && path === plan.name)
    })
    observe(`found`, found ?? null)
    observe(
      `outside`,
      asked.filter((path) => !inside.has(path)),
    )
    observe(
      `reach`,
      plan.drive === `` ? `a posix package` : `a package on a drive`,
    )
    if (lockAt === undefined) observe(`reach`, `no lockfile above`)
    else if (lockAt === inDir(dirs.at(-1), plan.name))
      observe(`reach`, `a lockfile at the file system's root`)
    if (plan.inCwd) observe(`reach`, `a lockfile in the current directory`)
  }),
  check: (_plan, trace, expected) =>
    threw(LOCKFILE_WALK, trace) ??
    differs(`found`, LOCKFILE_WALK, seenOf(trace)(`found`), expected.found) ??
    differs(
      `outside`,
      LOCKFILE_WALK,
      seenOf(trace)(`outside`),
      expected.outside,
    ) ??
    pass,
  calibrations: [
    {
      // The current directory's lockfile pins a package with none above it.
      name: `the current directory's lockfile`,
      history: { constructed: `a lockfile in the current directory` },
      law: LOCKFILE_WALK,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `found`
            ? { ...row, value: `pnpm-lock.yaml` }
            : row,
        ),
    },
  ],
})
