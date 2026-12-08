/**
 * Live fixes: fixes for bugs that are still present upstream, written for the
 * benchmark so that a live bug can be a key class like a historical one.
 *
 * A manifest lists them under `live`: a base commit (usually the upstream
 * HEAD) and class ids, in order. Each id has a patch,
 * `<keys>/<name>/live/<ID>.patch`, in the private keys folder. The snapshot step applies the patches as a
 * chain of commits in the full clone's ref `refs/bug-search/live`: the first on
 * the base, each later one on the one before. Every commit has a fixed author,
 * committer, date and message, and no user or system git configuration takes
 * part, so a commit's sha depends only on the base, the patches and their
 * order. The key lines name those shas like any other fix commit.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { runCapture } from './proc.ts'

/** The ref that holds the live fix commits: the benchmark's own, never a branch of the clone. */
export const LIVE_REF = `refs/bug-search/live`

/**
 * The identity and date of every live fix commit. Changing them changes every
 * live sha, and then every key line that names one.
 */
export const LIVE_IDENTITY = {
  name: `bug-search`,
  email: `bug-search@invalid`,
  /** 2026-11-14T00:00:00Z, in git's raw date format. */
  date: `1794614400 +0000`,
} as const

export interface LivePatch {
  id: string
  /** The patch file, `<keys>/<name>/live/<id>.patch`. */
  file: string
}

export interface LiveFixes {
  /** The full sha the first fix is applied on. */
  base: string
  patches: Array<LivePatch>
}

/** The environment of every git command here: no user or system config (and see PINNED for the clone's own). */
function isolatedEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith(`GIT_`)) delete env[k]
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: `1`,
    GIT_CONFIG_GLOBAL: `/dev/null`,
    ...extra,
  }
}

/**
 * The clone's own config could still change a sha: a whitespace policy that
 * rewrites a patch's lines, a looser hunk match, a commit encoding header.
 * Each git command of the build sets them to git's defaults.
 */
const PINNED = [
  `-c`,
  `apply.whitespace=nowarn`,
  `-c`,
  `apply.ignoreWhitespace=no`,
  `-c`,
  `i18n.commitEncoding=UTF-8`,
]

async function gitOk(
  full: string,
  args: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const r = await runCapture(`git`, [`-C`, full, ...PINNED, ...args], { env })
  if (r.code !== 0)
    throw new Error(
      `git ${args.join(` `)} failed in ${full}: ${(r.stderr || r.stdout).trim()}`,
    )
  return r.stdout.trim()
}

/** Removes the live chain's ref, when the clone has it: a manifest without live fixes leaves no chain to list. */
export async function clearLive(full: string): Promise<void> {
  const env = isolatedEnv()
  // Read first: deleting a ref that is not there still writes to the clone, and an up-to-date snapshot writes nothing.
  const has = await runCapture(
    `git`,
    [`-C`, full, `rev-parse`, `--verify`, `--quiet`, LIVE_REF],
    { env },
  )
  if (has.code === 0) await gitOk(full, [`update-ref`, `-d`, LIVE_REF], env)
}

/** The commit message of a live fix. */
export function liveMessage(id: string): string {
  return `live fix ${id}`
}

/**
 * Builds the live chain in `full` and points `refs/bug-search/live` at its
 * last commit; an empty list removes the ref. The base must already be in the
 * clone. Rebuilding gives the same shas, so this is safe to run every time.
 */
export async function buildLive(full: string, live: LiveFixes): Promise<void> {
  if (!live.patches.length) return clearLive(full)
  // The scratch folder lies beside the clone, under the cache.
  const scratch = mkdtempSync(join(dirname(full), `.live-`))
  const env = isolatedEnv({
    GIT_INDEX_FILE: join(scratch, `index`),
    GIT_AUTHOR_NAME: LIVE_IDENTITY.name,
    GIT_AUTHOR_EMAIL: LIVE_IDENTITY.email,
    GIT_AUTHOR_DATE: LIVE_IDENTITY.date,
    GIT_COMMITTER_NAME: LIVE_IDENTITY.name,
    GIT_COMMITTER_EMAIL: LIVE_IDENTITY.email,
    GIT_COMMITTER_DATE: LIVE_IDENTITY.date,
  })
  try {
    let parent = await gitOk(
      full,
      [`rev-parse`, `--verify`, `--quiet`, `${live.base}^{commit}`],
      env,
    ).catch(() => {
      throw new Error(`live base ${live.base} is not in ${full}`)
    })
    for (const p of live.patches) {
      // git runs in the clone, so the patch is named by its absolute path.
      const file = resolve(p.file)
      await gitOk(full, [`read-tree`, parent], env)
      await gitOk(full, [`apply`, `--cached`, file], env).catch((e) => {
        throw new Error(
          `live patch ${p.id} (${file}) does not apply on ${parent}: ${(e as Error).message}`,
        )
      })
      const tree = await gitOk(full, [`write-tree`], env)
      parent = await gitOk(
        full,
        [
          `commit-tree`,
          `--no-gpg-sign`,
          tree,
          `-p`,
          parent,
          `-m`,
          liveMessage(p.id),
        ],
        env,
      )
    }
    await gitOk(full, [`update-ref`, LIVE_REF, parent], env)
  } finally {
    rmSync(scratch, { recursive: true })
  }
}
