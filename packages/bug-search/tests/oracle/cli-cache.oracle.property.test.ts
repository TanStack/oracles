/**
 * This oracle owns the prefix command's run cache as a user meets it: which
 * oracle runs a `prefix` command takes from the cache and which it runs. It
 * owns `src/prefix/command.ts`; the cache key's own law is in
 * prefix-run.oracle.property.test.ts.
 *
 * ```ts
 * prefix lib --oracle dir; prefix lib --oracle dir // → the second runs nothing and prints the same report
 * (oracle file changed) prefix lib --oracle dir   // → runs again, the same report
 * prefix lib --oracle dir --timeout-s 30          // → runs again, the same report
 * prefix lib --oracle dir --seed 2                // → runs again
 * prefix lib --oracle hang --timeout-s 0.5        // → B1 couldn't run, and no run record is kept
 * ```
 *
 * Does the command keep and find each run under its own key? Only when every
 * job's key reaches the record it reads and writes: a command that read no
 * record, or one record for two jobs, would still print a report.
 *
 * Laws. For every prefix command, a repeated run comes whole from the cache
 * with the same report, a changed oracle file, setting or seed runs again,
 * and a run stopped by the time limit is never kept (cache).
 *
 * How the oracle knows. The scenario's oracle file holds one law about the
 * bench's `clamp` that holds on every version (so each command is one batch
 * of explorations, with nothing to replay) and appends a line to a log each
 * time a run loads it, so the check counts the runs each command made, and
 * the check counts the run records the cache keeps. A second oracle folder holds a test that never ends, whichever
 * limit stops it first: the test's own or the batch's. The model is the runs
 * each command owes (none, or some), the report it owes, and the records a
 * stopped run leaves (none).
 *
 * Limits: one repo, one usable bug; runs are compared as none or some.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import { report, withBench } from './cli-bench.ts'
import type { Observation } from '@tanstack/oracles'
import type { Bench, Observe, Run } from './cli-bench.ts'

// One law that holds on every version of the bench: each command explores and finds nothing to replay.
const holds = (loads: string) =>
  [
    `import { appendFileSync } from 'node:fs'`,
    `import fc from 'fast-check'`,
    `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
    `import { clamp } from '../src/clamp.mjs'`,
    `appendFileSync(${JSON.stringify(loads)}, 'load\\n')`,
    `oracleProperty({`,
    `  id: 'lib.clamp.number',`,
    `  law: { statement: 'clamp returns a number', authority: 'probe', limits: 'integers' },`,
    `  histories: { arbitrary: fc.record({ x: fc.integer(), lo: fc.integer({ max: 0 }), hi: fc.integer({ min: 0 }) }), runs: 20, fixedSeeds: [3] },`,
    `  model: () => 'number',`,
    `  driver: ({ x, lo, hi }, observe) => { observe('type', typeof clamp(x, lo, hi)) },`,
    `  check: (_h, trace, owed) => differs('type', 'type', trace[0]?.value, owed) ?? pass,`,
    `})`,
    ``,
  ].join(`\n`)
const neverEnds = (loads: string) =>
  [
    `import { appendFileSync } from 'node:fs'`,
    `import { test } from 'vitest'`,
    `appendFileSync(${JSON.stringify(loads)}, 'load\\n')`,
    `test('never ends', () => new Promise(() => {}))`,
    ``,
  ].join(`\n`)

async function runs(b: Bench, observe: Observe) {
  await b.call([`snapshot`, `lib`])
  const dir = join(b.root, `holds`)
  const file = join(dir, `test`, `holds.oracle.property.test.ts`)
  mkdirSync(join(dir, `test`), { recursive: true })
  writeFileSync(file, holds(b.loads))
  const prefix = (...a: Array<string>) =>
    b.call([`prefix`, `lib`, `--oracle`, dir, `--judge`, `none`, ...a])
  observe(`first`, await prefix())
  const started = b.batched()
  observe(`again`, await prefix())
  // A run taken whole from the cache starts no vitest batch.
  observe(`again started a batch`, b.batched() !== started)
  writeFileSync(file, `${holds(b.loads)}// changed\n`)
  observe(`changed file`, await prefix())
  observe(`changed setting`, await prefix(`--timeout-s`, `30`))
  observe(`changed seed`, await prefix(`--seed`, `2`))
  const hang = join(b.root, `hang`)
  mkdirSync(join(hang, `test`), { recursive: true })
  writeFileSync(
    join(hang, `test`, `hang.oracle.property.test.ts`),
    neverEnds(b.loads),
  )
  const kept = b.records()
  const stopped = await b.call([
    `prefix`,
    `lib`,
    `--oracle`,
    hang,
    `--judge`,
    `none`,
    `--timeout-s`,
    `0.5`,
  ])
  observe(`timed out`, { report: report(stopped), kept: b.records() - kept })
  // The snapshot built again at another cutoff (the fix itself): the runs on its trees are not the old ones.
  const manifest = join(b.root, `bench`, `lib`, `manifest.json`)
  const m = JSON.parse(readFileSync(manifest, `utf8`)) as { cutoff: string }
  writeFileSync(manifest, JSON.stringify({ ...m, cutoff: b.fix }))
  await b.call([`snapshot`, `lib`, `--force`])
  observe(`rebuilt snapshot`, await prefix())
}

const at = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value as Run | undefined
const STEPS = [
  `first`,
  `again`,
  `changed file`,
  `changed setting`,
  `changed seed`,
  `rebuilt snapshot`,
] as const
const B1 = `B1\tmissed\tflips=0 judged=0/0 not_on_snapshot=0 still_fail_on_fix=0`

oracleProperty({
  id: `bug-search.cli.cache`,
  law: {
    statement: `For every prefix command, a repeated run comes whole from the cache with the same report, a changed oracle file, setting or seed, or a snapshot built again, runs again, and a run stopped by the time limit is never kept.`,
    authority: `packages/bug-search/README.md, prefix, The run cache: "The same command again runs nothing; a changed oracle file, setting or seed runs again. A run is not kept when it was stopped by a time limit" and "a snapshot built again runs everything again". Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: the cache key is the oracle contents, settings, version and seed or replay, and the snapshot build.`,
    limits: `One repo, one usable bug, an oracle that finds nothing (replays are the cli law's and the cache key law's); each command's runs are compared as none or some.`,
  },
  owns: [`src/cli.ts#run`, `src/cli.ts#main`, `src/prefix/command.ts`],
  histories: { enumerated: [`an oracle that holds on every version`] },
  label: (s) => s,
  timeout: 60_000,
  model: () => ({
    runs: {
      first: true,
      again: false,
      'changed file': true,
      'changed setting': true,
      'changed seed': true,
      'rebuilt snapshot': true,
    },
    report: [
      B1,
      `oracle catches 0/1 bugs (stable flips, unjudged)`,
      `caught -`,
      `unusable B2: no fix sha found in the key line`,
    ],
    // Stopped by a limit: B1 couldn't run, and its run is not kept.
    timedOut: {
      report: [
        `B1\tmissed\tflips=0 judged=0/0 not_on_snapshot=0 still_fail_on_fix=0 couldnt_run`,
        `oracle catches 0/1 bugs (stable flips, unjudged)`,
        `caught -`,
        `unusable B2: no fix sha found in the key line`,
      ],
      kept: 0,
    },
  }),
  driver: (_s, observe) => withBench(observe, (b) => runs(b, observe)),
  check: (_s, trace, owed) =>
    differs(
      `threw`,
      `cache`,
      trace.find((o) => o.checkpoint === `threw`)?.value,
      undefined,
    ) ??
    differs(
      `runs`,
      `cache`,
      Object.fromEntries(STEPS.map((s) => [s, (at(trace, s)?.loads ?? 0) > 0])),
      owed.runs,
    ) ??
    differs(`first`, `cache`, report(at(trace, `first`)), owed.report) ??
    // The same report; a warning from a tree setup comes only with the run that built the tree.
    differs(
      `again`,
      `cache`,
      report(at(trace, `again`)),
      report(at(trace, `first`)),
    ) ??
    differs(
      `again started a batch`,
      `cache`,
      trace.find((o) => o.checkpoint === `again started a batch`)?.value,
      false,
    ) ??
    differs(
      `changed file`,
      `cache`,
      report(at(trace, `changed file`)),
      owed.report,
    ) ??
    differs(
      `changed setting`,
      `cache`,
      report(at(trace, `changed setting`)),
      owed.report,
    ) ??
    differs(
      `changed seed`,
      `cache`,
      report(at(trace, `changed seed`)),
      owed.report,
    ) ??
    differs(
      `timed out`,
      `cache`,
      trace.find((o) => o.checkpoint === `timed out`)?.value,
      owed.timedOut,
    ) ??
    pass,
  calibrations: [
    {
      name: `a repeated run runs again`,
      law: `cache`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `again`
            ? { ...o, value: { ...(o.value as Run), loads: 5 } }
            : o,
        ),
    },
  ],
})
