/**
 * Literate oracle for `src/repo-root.ts`: where a package's repository
 * begins, so the scan reads the monorepo's docs, benchmarks and twins.
 *
 * ```ts
 * findRepoRoot(`/r/packages/lib`, readText) // → `/r` (pnpm-workspace.yaml)
 * ```
 *
 * The law: the root is the nearest directory, from the package directory up
 * to the filesystem root, that holds `.git`, `pnpm-workspace.yaml` or
 * `lerna.json`, or a `package.json` with a `workspaces` field; with none,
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

/** Directories from the filesystem root's child (index 0) down to the package. */
const chainArb = fc.array(
  fc.constantFrom<Marker>(
    `none`,
    `none`,
    `package-plain`,
    `git`,
    `pnpm-workspace`,
    `lerna`,
    `package-workspaces`,
  ),
  { minLength: 1, maxLength: 8 },
)

const dirOf = (i: number): string =>
  `/` + Array.from({ length: i + 1 }, (_, k) => `d${k}`).join(`/`)

function filesOf(chain: ReadonlyArray<Marker>): Map<string, string> {
  const files = new Map<string, string>()
  chain.forEach((m, i) => {
    const dir = dirOf(i)
    if (m === `git`) files.set(`${dir}/.git`, ``)
    if (m === `pnpm-workspace`)
      files.set(`${dir}/pnpm-workspace.yaml`, `packages: []`)
    if (m === `lerna`) files.set(`${dir}/lerna.json`, `{}`)
    if (m === `package-workspaces`) {
      files.set(
        `${dir}/package.json`,
        JSON.stringify({ workspaces: [`packages/*`] }),
      )
    }
    if (m === `package-plain`)
      files.set(`${dir}/package.json`, JSON.stringify({ name: `x` }))
  })
  return files
}

/** The nearest marked directory at or above the package; else the package. */
function predict(chain: ReadonlyArray<Marker>): string {
  for (let i = chain.length - 1; i >= 0; i--) {
    if (chain[i] !== `none` && chain[i] !== `package-plain`) return dirOf(i)
  }
  return dirOf(chain.length - 1)
}

const STATES = [`workspace-above-package`, `no-marker`, `deep-chain`]

oracleProperty({
  id: `repo-root.nearest-workspace`,
  owns: [`src/repo-root.ts`],
  law: {
    statement: `For every directory chain, findRepoRoot returns the nearest directory at or above the package that holds .git, pnpm-workspace.yaml, lerna.json, or a package.json with a workspaces field (a plain package.json does not mark a root), with no depth limit; with none, the package directory.`,
    authority: `cartography-scan.mjs header ("walks up to the repo root so monorepo docs/benchmarks/scripts/examples are never missed"); Redact r2 blind run T1 (a tree without .git stopped at packages/redact and missed the repo docs and benchmarks)`,
    limits: `A package.json that cannot be parsed marks nothing.`,
  },
  histories: {
    arbitrary: chainArb,
    runs: 100,
    fixedSeeds: [20261217],
    states: STATES,
    constructed: [
      {
        name: `redact-layout`,
        enters: [`workspace-above-package`, `deep-chain`],
        build: (): ReadonlyArray<Marker> => [
          `none`,
          `pnpm-workspace`,
          `none`,
          `none`,
          `none`,
          `none`,
          `package-plain`,
        ],
      },
      {
        name: `archive-without-markers`,
        enters: [`no-marker`],
        build: (): ReadonlyArray<Marker> => [`none`, `package-plain`],
      },
    ],
  },
  reached: (chain) => {
    const st: Array<string> = []
    const root = predict(chain)
    if (root !== dirOf(chain.length - 1)) st.push(`workspace-above-package`)
    if (chain.every((m) => m === `none` || m === `package-plain`))
      st.push(`no-marker`)
    if (
      // The old scan checked the package and 4 parents: 5 levels up was out of reach.
      chain.length - 1 - (root.split(`/`).length - 2) >=
      5
    )
      st.push(`deep-chain`)
    return st
  },
  model: (chain) => ({ crashed: false, root: predict(chain) }),
  driver: (chain, observe) => {
    const files = filesOf(chain)
    try {
      observe(`result`, {
        crashed: false,
        root: findRepoRoot(
          dirOf(chain.length - 1),
          (p) => files.get(p) ?? null,
        ),
      })
    } catch (error) {
      observe(`result`, { crashed: true, error: String(error) })
    }
  },
  check: (_chain, trace, expected) =>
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
