/**
 * Literate oracle for `src/repo-root.ts`: where a package's repository
 * begins, so the scan reads the monorepo's docs, benchmarks and twins.
 *
 * ```ts
 * findRepoRoot(`/r/packages/lib`, readText) // → `/r` (pnpm-workspace.yaml)
 * ```
 *
 * The law: the root is the nearest directory, from the package directory up
 * to and including the filesystem root, that holds `.git`,
 * `pnpm-workspace.yaml` or `lerna.json`, or a `package.json` with a
 * `workspaces` field (one that does not parse marks nothing); with none,
 * the package directory itself. A tree without git history (an archive, a
 * blind evaluation copy) still finds its workspace root (Redact r2 T1).
 *
 * The model walks a generated chain of directories; the driver gives the
 * module the same files through its injected reader.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/oracle-property'
import { findRepoRoot } from '../src/repo-root'
import type { Observation } from '../src/oracle-property'

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  return trace.find((entry) => entry.checkpoint === `result`)?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

/** What one directory holds. */
type Marker =
  | `none`
  | `git`
  | `pnpm-workspace`
  | `lerna`
  | `package-workspaces`
  | `package-plain`
  | `package-broken`

interface Plan {
  /** Directories from the filesystem root's child (index 0) down to the package. */
  readonly chain: ReadonlyArray<Marker>
  /** Whether the filesystem root itself holds `.git`. */
  readonly rootGit: boolean
}

const planArb: fc.Arbitrary<Plan> = fc.record({
  chain: fc.array(
    fc.constantFrom<Marker>(
      `none`,
      `none`,
      `package-plain`,
      `git`,
      `pnpm-workspace`,
      `lerna`,
      `package-workspaces`,
      `package-broken`,
    ),
    { minLength: 1, maxLength: 8 },
  ),
  rootGit: fc.boolean(),
})

const dirOf = (i: number): string =>
  `/` + Array.from({ length: i + 1 }, (_, k) => `d${k}`).join(`/`)

function filesOf({ chain, rootGit }: Plan): Map<string, string> {
  const files = new Map<string, string>()
  if (rootGit) files.set(`/.git`, ``)
  chain.forEach((m, i) => {
    const dir = dirOf(i)
    if (m === `git`) files.set(`${dir}/.git`, ``)
    if (m === `pnpm-workspace`) {
      files.set(`${dir}/pnpm-workspace.yaml`, `packages: []`)
    }
    if (m === `lerna`) files.set(`${dir}/lerna.json`, `{}`)
    if (m === `package-workspaces`) {
      files.set(
        `${dir}/package.json`,
        JSON.stringify({ workspaces: [`packages/*`] }),
      )
    }
    if (m === `package-plain`) {
      files.set(`${dir}/package.json`, JSON.stringify({ name: `x` }))
    }
    if (m === `package-broken`) {
      files.set(`${dir}/package.json`, `{ "workspaces": [`)
    }
  })
  return files
}

const marks = (m: Marker): boolean =>
  m !== `none` && m !== `package-plain` && m !== `package-broken`

/** The nearest marked directory, the root included; else the package. */
function predict({ chain, rootGit }: Plan): string {
  for (let i = chain.length - 1; i >= 0; i--) {
    if (marks(chain[i]!)) return dirOf(i)
  }
  return rootGit ? `/` : dirOf(chain.length - 1)
}

const STATES = [
  `workspace-above-package`,
  `no-marker`,
  `deep-chain`,
  `broken-package-json`,
  `filesystem-root`,
]

oracleProperty({
  id: `repo-root.nearest-workspace`,
  owns: [`src/repo-root.ts`],
  law: {
    statement: `For every directory chain, findRepoRoot returns the nearest directory at or above the package, up to and including the filesystem root, that holds .git, pnpm-workspace.yaml, lerna.json, or a package.json with a workspaces field (a plain or unparseable package.json does not mark a root), with no depth limit; with none, the package directory.`,
    authority: `cartography-scan.mjs header ("walks up to the repo root so monorepo docs/benchmarks/scripts/examples are never missed"); Redact r2 blind run T1 (a tree without .git stopped at packages/redact and missed the repo docs and benchmarks)`,
    limits: `Paths are POSIX absolute paths.`,
  },
  histories: {
    arbitrary: planArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: STATES,
    constructed: [
      {
        name: `redact-layout`,
        enters: [`workspace-above-package`, `deep-chain`],
        build: (): Plan => ({
          chain: [
            `none`,
            `pnpm-workspace`,
            `none`,
            `none`,
            `none`,
            `none`,
            `package-plain`,
          ],
          rootGit: false,
        }),
      },
      {
        name: `archive-without-markers`,
        enters: [`no-marker`, `broken-package-json`],
        build: (): Plan => ({
          chain: [`none`, `package-broken`, `package-plain`],
          rootGit: false,
        }),
      },
      {
        name: `git-at-filesystem-root`,
        enters: [`filesystem-root`, `workspace-above-package`],
        build: (): Plan => ({
          chain: [`none`, `package-plain`],
          rootGit: true,
        }),
      },
    ],
  },
  reached: (plan) => {
    const st: Array<string> = []
    const root = predict(plan)
    const pkg = dirOf(plan.chain.length - 1)
    if (root !== pkg) st.push(`workspace-above-package`)
    if (!plan.rootGit && !plan.chain.some(marks)) st.push(`no-marker`)
    // The old scan checked the package and 4 parents: 5 levels up was out of reach.
    const levels =
      root === `/`
        ? plan.chain.length
        : pkg.split(`/`).length - root.split(`/`).length
    if (levels >= 5) st.push(`deep-chain`)
    if (plan.chain.includes(`package-broken`)) st.push(`broken-package-json`)
    if (root === `/`) st.push(`filesystem-root`)
    return st
  },
  model: (plan) => ({ crashed: false, root: predict(plan) }),
  driver: (plan, observe) => {
    const files = filesOf(plan)
    try {
      observe(`result`, {
        crashed: false,
        root: findRepoRoot(
          dirOf(plan.chain.length - 1),
          (p) => files.get(p) ?? null,
        ),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_plan, trace, expected) =>
    differs(`result`, `repo-root`, readResult(trace), expected) ?? pass,
  calibrations: [
    {
      name: `stops-at-package`,
      history: { constructed: `redact-layout` },
      law: `repo-root`,
      corrupt: () => replaceResult({ crashed: false, root: dirOf(6) }),
    },
  ],
})
