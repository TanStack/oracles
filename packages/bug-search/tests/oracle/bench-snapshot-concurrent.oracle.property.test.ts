/**
 * This oracle owns what two snapshot runs of one repo do when they overlap:
 * `snapshotRepo` takes the repo's lock (`<cache>/locks/<name>.snapshot.lock`),
 * so each run sees an up-to-date snapshot or builds its own, never a half-built
 * one. It owns `src/snapshot.ts#snapshotRepo`.
 *
 * ```ts
 * snapshotRepo(r, { force }) ‖ snapshotRepo(r, { force }) // → both `created`: the second rebuilds after the first
 * snapshotRepo(r, { force }) ‖ snapshotRepo(r)            // → `created`, then `up-to-date`
 * snapshotRepo(r) ‖ snapshotRepo(r)                       // → one `created`, one `up-to-date` (either order)
 * snapshotRepo(r) over a lock a dead run left              // → `created`, without waiting
 * snapshotRepo(r) as the holder gives its lock back          // → `created`
 * ```
 *
 * What does an up-to-date check see while another run rebuilds? Without a
 * lock, the marker is gone and the snapshot half built, so it refuses a
 * snapshot that is about to be finished.
 *
 * The lock is the one part: a run creates it with its pid, another run waits
 * (and says so, once) while a live run holds it, and takes over one whose
 * holder is gone: a pid that names no process, or this process's own pid when
 * no run of this process holds it (a pid comes back). Every run gives it back.
 *
 * Law. For every two snapshot runs of one repo, concurrent or not, the snapshot
 * each leaves is one complete, sealed build, and each sees either up-to-date or
 * its own rebuild (concurrent). Decision by Kyle Mathews (GitHub KyleAMathews),
 * 2026-12-01.
 *
 * How the oracle knows. Two runs in one process; the overlap is made with a
 * setup that waits on a file the driver writes once the second run has either
 * started its own setup or said it waits. Every run is bounded, so a run that
 * waits forever is an error the check sees. The model is each run's outcome in
 * start order (an allowed set where the order is the scheduler's).
 *
 * Limits: one machine; a lock left by a run on another machine that shares the
 * cache is not judged, nor two processes taking over one dead lock at once.
 * The law sits in a file of its own so that its kills are judged apart from the
 * other snapshot laws, which a lock never given back makes wait.
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  watch,
  writeFileSync,
} from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { dirname, join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { checkSnapshotIntact, readSnapDone } from '../../src/seal.ts'
import {
  COMMITS,
  NAME,
  byPath,
  ensureScratch,
  listSnap,
  release,
  repoFor,
  snapshotRepo,
  upstreamsOnce,
} from './bench-snapshot-fixture.ts'

const DECIDED_CONCURRENT = `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01`
type ConcurrentKind =
  | `a forced rebuild while another run sets up`
  | `an up-to-date check while another run rebuilds`
  | `two first runs at once`
  | `a lock left by a run that died`
  | `a lock held by another user's live run`
  | `a lock held by a live run of this user`
  | `a lock naming this process that no run of it holds`
  | `a lock its holder gives back as the run reads it`
const concurrentKinds: Array<ConcurrentKind> = [
  `a forced rebuild while another run sets up`,
  `an up-to-date check while another run rebuilds`,
  `two first runs at once`,
  `a lock left by a run that died`,
  `a lock held by another user's live run`,
  `a lock held by a live run of this user`,
  `a lock naming this process that no run of it holds`,
  `a lock its holder gives back as the run reads it`,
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
    statement: `For every two snapshot runs of one repo, concurrent or not, the snapshot each leaves is one complete, sealed build, and each sees either up-to-date or its own rebuild, never a half-built snapshot; a run that waits says so; a lock left by a run that died does not stop the next (one naming this very process included, when no run of it holds it), and one a live run holds (another user's included) is waited for.`,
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
        k !== `a lock held by another user's live run` &&
        k !== `a lock held by a live run of this user` &&
        k !== `a lock naming this process that no run of it holds` &&
        k !== `a lock its holder gives back as the run reads it`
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
      // A run's lock is gone when it ends: the other run takes it only from a timer, never between the end and this
      // look. A lock it kept is counted, then removed, so that the other run goes on (and a kept lock fails fast).
      let kept = 0
      const lookAtEnd = () => {
        if (!existsSync(lock)) return
        kept++
        rmSync(lock, { force: true })
      }
      // The run, or an error once it has waited longer than any history needs: every run here has one.
      const bounded = (run: Promise<string>) =>
        Promise.race([
          run.finally(lookAtEnd),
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
      if (
        k === `a lock left by a run that died` ||
        k === `a lock naming this process that no run of it holds`
      ) {
        // A run that died holding the lock: its pid names no process now, or names this one (a pid comes back after a
        // while), which holds no such lock.
        const stale =
          k === `a lock left by a run that died`
            ? spawnSync(`true`).pid
            : process.pid
        mkdirSync(dirname(lock), { recursive: true })
        writeFileSync(lock, String(stale))
        const run = bounded(snapshotRepo(repo, { cache, log }))
        // A run that waits instead (the check rejects it) goes on once the driver removes the lock.
        const settled = run.then(
          () => {},
          () => {},
        )
        await Promise.race([said, settled])
        rmSync(lock, { force: true })
        const only = await Promise.allSettled([run])
        observe(`outcomes`, only.map(outcomeOf))
      } else if (
        k === `a lock held by another user's live run` ||
        k === `a lock held by a live run of this user`
      ) {
        // A live holder: a process of another user (pid 1, the system's first), which this one may not signal, or a
        // process of this user (a child that sleeps), which it may. Either lives, so the run waits.
        const holder =
          k === `a lock held by a live run of this user`
            ? spawn(`sleep`, [`30`], { stdio: `ignore` })
            : undefined
        mkdirSync(dirname(lock), { recursive: true })
        writeFileSync(lock, String(holder?.pid ?? 1))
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
        holder?.kill(`SIGKILL`)
        const only = await Promise.allSettled([run])
        observe(`outcomes`, only.map(outcomeOf))
      } else if (k === `a lock its holder gives back as the run reads it`) {
        // A live holder gives its lock back between the run's create, which finds it, and the run's read of it: the
        // read of that file first removes it, at that instant, with no timer.
        const holder = spawn(`sleep`, [`30`], { stdio: `ignore` })
        mkdirSync(dirname(lock), { recursive: true })
        writeFileSync(lock, String(holder.pid))
        // The builtin module itself, whose exports production's import sees after the sync.
        const fs = process.getBuiltinModule(`node:fs`)
        const read = fs.readFileSync
        let given = false
        fs.readFileSync = ((path: unknown, ...rest: Array<unknown>) => {
          if (!given && path === lock) {
            given = true
            rmSync(lock, { force: true })
          }
          return (read as (...a: Array<unknown>) => unknown)(path, ...rest)
        }) as typeof fs.readFileSync
        syncBuiltinESMExports()
        try {
          const only = await Promise.allSettled([
            bounded(snapshotRepo(repo, { cache, log })),
          ])
          observe(`outcomes`, only.map(outcomeOf))
        } finally {
          fs.readFileSync = read
          syncBuiltinESMExports()
          holder.kill(`SIGKILL`)
        }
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
      // Every run gives its lock back, at its end and after both.
      observe(`locks kept by a run that ended`, kept)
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
        `locks kept by a run that ended`,
        `concurrent`,
        trace.find((o) => o.checkpoint === `locks kept by a run that ended`)
          ?.value,
        0,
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
        : k === `a lock held by another user's live run` ||
            k === `a lock held by a live run of this user`
          ? differs(
              `times it said so`,
              `concurrent`,
              trace.find((o) => o.checkpoint === `times it said so`)?.value,
              1,
            )
          : k === `a lock left by a run that died` ||
              k === `a lock naming this process that no run of it holds`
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
