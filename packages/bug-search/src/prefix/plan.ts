/**
 * The prefix plan: which runs the command makes for a key, each fix's placebo
 * pair, what the judge sees, and the judge's answers as verdicts. Pure; the
 * command resolves commits and trees and runs the jobs. Laws:
 * `tests/oracle/prefix-plan.oracle.property.test.ts`.
 */
import { requestKey } from './score.ts'
import type { Exploration, Failure } from './score.ts'

/** A usable bug: each fix with its parent tree (fix^) and its tree. */
export interface PlanBug {
  id: string
  pairs: ReadonlyArray<{ sha: string; before: string; after: string }>
}

/** Each fix's exploration: the oracle on fix^. */
export function explorations(
  bugs: ReadonlyArray<PlanBug>,
): Array<{ bug: string; sha: string; tree: string }> {
  return bugs.flatMap((b) =>
    b.pairs.map((p) => ({ bug: b.id, sha: p.sha, tree: p.before })),
  )
}

/** Each failure an exploration found, replayed on the snapshot and on its fix. */
export function replays(
  bugs: ReadonlyArray<PlanBug>,
  found: ReadonlyMap<string, Exploration>,
  snapshot: string,
): Array<{
  bug: string
  sha: string
  failure: Failure
  version: `snapshot` | `fix`
  tree: string
}> {
  return bugs.flatMap((b) =>
    b.pairs.flatMap((p) => {
      const e = found.get(`${b.id}\u0000${p.sha}`)
      if (!e || !(`failures` in e)) return []
      return e.failures.flatMap((failure) => [
        {
          bug: b.id,
          sha: p.sha,
          failure,
          version: `snapshot` as const,
          tree: snapshot,
        },
        {
          bug: b.id,
          sha: p.sha,
          failure,
          version: `fix` as const,
          tree: p.after,
        },
      ])
    }),
  )
}

/**
 * Each fix's placebo pair (fix^^, fix^): `confounded` when fix^ is a fix the
 * key names (that pair holds a fix), `no fix^^` when fix^ is a root commit,
 * else the fix^^ tree to explore.
 */
export function placebo(
  fixes: ReadonlyArray<{
    bug: string
    sha: string
    parentSha: string
    grandparent: string | null
  }>,
  keyShas: ReadonlySet<string>,
): Map<string, `confounded` | `no fix^^` | { tree: string }> {
  return new Map(
    fixes.map((f) => [
      `${f.bug}\u0000${f.sha}`,
      keyShas.has(f.parentSha)
        ? (`confounded` as const)
        : f.grandparent === null
          ? (`no fix^^` as const)
          : { tree: f.grandparent },
    ]),
  )
}

/** What the judge sees for one flip: the failure and the bug's key line as the only candidate. */
export function requestText(
  keyLine: string,
  bug: string,
  f: Failure,
): { text: string; finding: string; candidates: Record<string, string> } {
  return {
    text: [
      `Law: ${f.property}`,
      `History: ${f.history}`,
      `Expected: ${f.expected}`,
      `Actual (before the fix): ${f.actual}`,
    ].join(`\n`),
    finding: `oracle | ${f.property}: ${f.history.slice(0, 200)}`,
    candidates: { [bug]: keyLine },
  }
}

/**
 * The judge's answers (by `requestKey`) as verdicts: true when the answer is
 * the bug's id, false for any other answer, and no entry for no answer.
 */
export function verdicts(
  asked: ReadonlyArray<{ bug: string; failure: Failure }>,
  answers: Readonly<Record<string, unknown>>,
): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const r of asked) {
    const k = requestKey(r.bug, r.failure)
    if (Object.hasOwn(answers, k)) out.set(k, answers[k] === r.bug)
  }
  return out
}
