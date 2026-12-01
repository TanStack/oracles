/**
 * This oracle owns the bench runner's commands as a user runs them:
 * `snapshot`, `verify` and `prefix` wired over their parts, and what the CLI
 * does with a command line it does not accept. It owns `src/cli.ts` and
 * `src/prefix/command.ts`; their run cache is cli-cache.oracle.property.test.ts's.
 *
 * ```ts
 * main(['snapshot', 'lib', …dirs]) // → "lib: created (…/snap)"; again → "lib: up-to-date"; with --force → "lib: created"
 * main(['verify', 'lib', …dirs]) // → "B1 OK …", "B2 FAIL no fix sha found in the key line", exit 1
 * main(['prefix', 'lib', '--oracle', dir, '--judge', 'none', '--placebo', …dirs]) // → "B1 CAUGHT flips=2 …", "placebo: … B1 …", "unusable B2: …"
 * main(['prefix', 'lib', '--oracle', dir, '--judge', 'claude', …dirs]) // → "B1 CAUGHT flips=2 judged=2/2 …"
 * main(['nope']) // → "unknown command", exit 2
 * ```
 *
 * Does the command really score what its parts decide? Only when the key's
 * fix reaches the plan, each exploration's failures reach their replays, the
 * replays reach the scorer under the right fix and side, and the judge is
 * shown what the plan wrote: a command that lost any one of these would still
 * print a report.
 *
 * Laws. The commands, end to end over their parts' approved laws (cli), and
 * what the CLI does with a command line it does not accept (usage); each
 * property states its law.
 *
 * How the oracle knows. The bench (cli-bench.ts) has a placebo pair that
 * holds a real flip, a broken manifest beside the good one, and a bug whose
 * fix is not in the clone. The scenario also makes a second key state whose
 * extra bugs make B1's fix^ a key fix and give another fix a root parent, an
 * oracle folder with no oracle file outside node_modules, and a fake `claude`
 * first on PATH that confirms a request only when it is shown the law, the
 * history, the values, a finding and the bug's line. The model is the
 * expected output of each command. This is the commands' integration run;
 * their parts are judged by their own oracles.
 *
 * Limits: one repo of four commits and two key states; the Claude judge is a
 * fake (the judge's own laws are in judge.oracle.property.test.ts).
 */
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { differs, oracleProperty, pass } from '@tanstack/oracles'
import {
  COMMAND_MS,
  SCENARIO_TIMEOUT_MS,
  WARNED,
  has,
  report,
  withBench,
} from './cli-bench.ts'
import type { Observation } from '@tanstack/oracles'
import type { Bench, Observe, Run } from './cli-bench.ts'

// A fake `claude` (a node script first on PATH): it confirms a request's one candidate only when the request shows
// the judge what the law promises it sees: the law, the history, the expected and actual values, a finding, the bug's line.
const FAKE_CLAUDE = [
  `#!/usr/bin/env node`,
  `const fs = require('node:fs')`,
  `const prompt = process.argv[process.argv.indexOf('-p') + 1]`,
  `const inPath = prompt.match(/Read (.+?)\\. For each/)[1]`,
  `const outPath = prompt.match(/Write (.+?) as a JSON object/)[1]`,
  `fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, 'call\\n')`,
  `const out = {}`,
  `for (const e of JSON.parse(fs.readFileSync(inPath, 'utf8'))) {`,
  `  const [c] = Object.keys(e.candidates)`,
  // The request's text is the one its finding names: the same law and history.
  `  const f = e.finding.match(/oracle \\| (lib\\.clamp\\.\\S+): (.*) \\|$/)`,
  `  const shown = f && [\`Law: \${f[1]}\\n\`, \`History: \${f[2]}\`, 'Expected: ', 'Actual (before the fix): '].every((t) => e.repro.includes(t))`,
  `  out[e.id] = shown && (e.candidates[c] ?? '').includes('clamp is wrong') ? c : 'none'`,
  `}`,
  `fs.writeFileSync(outPath, JSON.stringify(out))`,
  `console.log(JSON.stringify({ total_cost_usd: 0 }))`,
  ``,
].join(`\n`)

/** Command lines the CLI does not accept: each names its problem, exits non-zero, and runs nothing. */
async function usage(b: Bench, observe: Observe) {
  // An oracle folder with no oracle file: a README, and an oracle file only inside node_modules.
  const empty = join(b.root, `no-oracles`)
  mkdirSync(join(empty, `node_modules`, `x`), { recursive: true })
  writeFileSync(join(empty, `README.md`), `not an oracle\n`)
  writeFileSync(
    join(empty, `node_modules`, `x`, `x.oracle.property.test.ts`),
    `throw new Error('a dependency file')\n`,
  )
  const { call } = b
  const seedLine = (seed: string) => [
    `prefix`,
    `lib`,
    `--oracle`,
    b.oracle,
    `--judge`,
    `none`,
    `--seed=${seed}`,
  ]
  const lines = {
    none: await call([], false),
    help: await call([`help`], false),
    dashH: await call([`-h`], false),
    commandHelp: await call([`verify`, `--help`], false),
    commandH: await call([`verify`, `-h`], false),
    unknown: await call([`nope`], false),
    noRepo: await call([`verify`]),
    noOracle: await call([`prefix`, `lib`]),
    badSeed: await call([`prefix`, `lib`, `--oracle`, b.oracle, `--seed`, `x`]),
    // A campaign seed is a safe integer (the framework's ORACLE_SEED rule): a fraction and a number past 2^53 are not.
    fractionSeed: await call(seedLine(`1.5`)),
    hugeSeed: await call(seedLine(`1e20`)),
    // An empty or blank seed is no number, though Number reads it as 0.
    emptySeed: await call(seedLine(``)),
    blankSeed: await call(seedLine(` `)),
    // Zero and a negative seed are campaign seeds: the command gets past them, to the unfinished snapshot.
    zeroSeed: await call(seedLine(`0`)),
    negativeSeed: await call(seedLine(`-3`)),
    badTimeout: await call([
      `prefix`,
      `lib`,
      `--oracle`,
      b.oracle,
      `--timeout-s`,
      `0`,
    ]),
    badJudge: await call([
      `prefix`,
      `lib`,
      `--oracle`,
      b.oracle,
      `--judge`,
      `gpt`,
    ]),
    badFlag: await call([`verify`, `lib`, `--bogus`]),
    otherCommandsFlag: await call([`verify`, `lib`, `--force`]),
    noOracleFiles: await call([`prefix`, `lib`, `--oracle`, empty]),
    brokenRepo: await call([`verify`, `bad`]),
    unknownRepo: await call([`verify`, `no-such-repo`]),
    // No --bench: the package's own bench, whose repos the error lists.
    defaultBench: await call(
      [
        `verify`,
        `no-such-repo`,
        `--keys`,
        join(b.root, `keys`),
        `--cache`,
        b.cache,
      ],
      false,
    ),
  }
  observe(
    `usage`,
    Object.fromEntries(
      Object.entries(lines).map(([k, r]) => [
        k,
        { code: r.code, out: r.out.join(`\n`) },
      ]),
    ),
  )
  // The installed command, as a process: its exit codes and its error line.
  const bin = fileURLToPath(new URL(`../../src/bin.ts`, import.meta.url))
  const binary = (args: Array<string>) => {
    const r = spawnSync(process.execPath, [bin, ...args], {
      encoding: `utf8`,
      cwd: b.root,
      timeout: COMMAND_MS,
    })
    return { code: r.status, stderr: r.stderr.trim().split(`\n`).at(-1) }
  }
  // An error line past a pipe's 64 KB buffer: the process must not end before all of it is written.
  const longName = `x`.repeat(100_000)
  const long = binary([
    `verify`,
    longName,
    `--bench`,
    join(b.root, `bench`),
    `--keys`,
    join(b.root, `keys`),
    `--cache`,
    b.cache,
  ])
  observe(`binary`, {
    help: binary([`--help`]).code,
    unknown: binary([`nope`]).code,
    noRepo: binary([`verify`]),
    long: {
      code: long.code,
      whole:
        long.stderr ===
        `bug-search: unknown repo "${longName}" (known: held, lib)`,
    },
  })
  observe(`ran nothing`, {
    snapshot: existsSync(join(b.cache, `repos`)),
    prefix: existsSync(join(b.cache, `prefix`)),
    loads: existsSync(b.loads),
  })
  // `--quiet` outside train, on a repo whose snapshot is finished: refused before any tree, oracle run or judge.
  const snapped = await call([`snapshot`, `held`])
  const quiet = {
    alone: await call([`prefix`, `held`, `--oracle`, b.oracle, `--quiet`]),
    placebo: await call([
      `prefix`,
      `held`,
      `--oracle`,
      b.oracle,
      `--quiet`,
      `--placebo`,
      `--judge`,
      `none`,
    ]),
  }
  observe(`quiet refused`, {
    snapshot: snapped.code,
    lines: Object.fromEntries(
      Object.entries(quiet).map(([k, r]) => [
        k,
        { code: r.code, out: r.out.join(`\n`) },
      ]),
    ),
    trees: existsSync(join(b.cache, `trees`)),
    prefix: existsSync(join(b.cache, `prefix`)),
    loads: existsSync(b.loads),
  })
}

async function commands(b: Bench, observe: Observe) {
  const brief = (r: Run) => ({ code: r.code, out: r.out })
  // Before any snapshot: prefix names the command that makes it.
  observe(`no snapshot`, brief(await b.prefix(`--judge`, `none`)))
  observe(`snapshot`, {
    first: brief(await b.call([`snapshot`, `lib`])),
    again: brief(await b.call([`snapshot`, `lib`])),
    force: brief(await b.call([`snapshot`, `lib`, `--force`])),
  })
  observe(`verify`, {
    one: brief(await b.call([`verify`, `lib`])),
    two: brief(await b.call([`verify`, `lib`, `lib`])),
  })
  // A snapshot file changed since the seal: prefix refuses it and names the file; put back, prefix runs.
  const snapped = join(b.cache, `repos`, `lib`, `snap`, `src`, `clamp.mjs`)
  const original = readFileSync(snapped, `utf8`)
  chmodSync(snapped, 0o644)
  writeFileSync(snapped, `${original}// edited\n`)
  observe(`changed snapshot`, brief(await b.prefix(`--judge`, `none`)))
  writeFileSync(snapped, original)
  chmodSync(snapped, 0o444)
  observe(`prefix`, await b.prefix(`--judge`, `none`, `--placebo`))

  // The judges. Before Claude has answered, the cache-only judge has no answer; Claude, through a fake `claude` first on
  // PATH, then confirms; its answers are cached, so neither another Claude run nor the cache-only judge calls it again.
  observe(`cache-only first`, await b.prefix(`--judge`, `cache-only`))
  const bin = join(b.root, `bin`)
  mkdirSync(bin)
  writeFileSync(join(bin, `claude`), FAKE_CLAUDE, { mode: 0o755 })
  const log = join(b.root, `claude.log`)
  writeFileSync(log, ``)
  const calls = () =>
    readFileSync(log, `utf8`).split(`\n`).filter(Boolean).length
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path ?? ``}`
  process.env.FAKE_CLAUDE_LOG = log
  try {
    observe(`judged`, await b.prefix(`--judge`, `claude`))
    const n = calls()
    observe(`judged again`, {
      run: await b.prefix(`--judge`, `claude`, `--quiet`),
      calls: n,
      more: calls() - n,
    })
    observe(`cache-only after`, {
      run: await b.prefix(`--judge`, `cache-only`),
      more: calls() - n,
    })
  } finally {
    process.env.PATH = path
    delete process.env.FAKE_CLAUDE_LOG
  }

  // The second key state: B3's fix is the cutoff (its fix^ is the root commit); B4's is the docs commit (B1's fix^),
  // so B1's placebo pair is confounded and B4's, (cutoff, upper fix), holds a flip without B4's fix.
  writeFileSync(
    b.keyFile,
    `${b.key}B3 | clamp is wrong on both sides | clamp(6, 0, 0) is -1 | ${b.cutoff.slice(0, 8)} | 2024\nB4 | clamp is wrong well above the range | clamp(6, 0, 0) is -1 | ${b.docs.slice(0, 8)} | 2024\n`,
  )
  observe(`more bugs`, await b.prefix(`--judge`, `none`, `--placebo`))
}

const at = (trace: ReadonlyArray<Observation>, c: string) =>
  trace.find((o) => o.checkpoint === c)?.value
type Usage = Record<string, { code: number; out: string }>
// Each rejected command line: its exit code and the text that names its problem.
const owedUsage: Record<string, [number, string | Array<string>]> = {
  none: [2, `usage: bug-search`],
  help: [0, `usage: bug-search`],
  dashH: [0, `usage: bug-search`],
  commandHelp: [0, `usage: bug-search`],
  commandH: [0, `usage: bug-search`],
  unknown: [2, `unknown command "nope"`],
  noRepo: [1, `verify takes repo names`],
  noOracle: [1, `prefix takes one repo name and --oracle DIR`],
  badSeed: [1, `--seed must be a safe integer, got x`],
  fractionSeed: [1, `--seed must be a safe integer, got 1.5`],
  hugeSeed: [1, `--seed must be a safe integer, got 1e20`],
  emptySeed: [1, `--seed must be a safe integer, got `],
  blankSeed: [1, `--seed must be a safe integer, got  `],
  zeroSeed: [1, `lib: its snapshot is not finished`],
  negativeSeed: [1, `lib: its snapshot is not finished`],
  badTimeout: [1, `--timeout-s must be a positive number, got 0`],
  badJudge: [1, `--judge must be claude, cache-only or none, got gpt`],
  badFlag: [1, `Unknown option '--bogus'`],
  otherCommandsFlag: [1, `Unknown option '--force'`],
  noOracleFiles: [1, `no *.oracle.property.test.* file under`],
  brokenRepo: [1, `bad:`],
  unknownRepo: [1, `unknown repo "no-such-repo" (known: held, lib)`],
  defaultBench: [1, [`unknown repo "no-such-repo" (known: `, `charts`]],
}

/** `--quiet` on the held-out repo: exit 1, naming the split. */
const QUIET = { code: 1, named: true }
const quietOf = (trace: ReadonlyArray<Observation>) => {
  const q = at(trace, `quiet refused`) as
    | (Record<string, unknown> & {
        lines: Record<string, { code: number; out: string }>
      })
    | undefined
  if (!q) return q
  const named = (r: { code: number; out: string } | undefined) => ({
    code: r?.code,
    named:
      r?.out.includes(`--quiet is for train repos only (this repo is test)`) ??
      false,
  })
  return {
    ...q,
    lines: { alone: named(q.lines.alone), placebo: named(q.lines.placebo) },
  }
}

const flips = (bug: string, caught: boolean, judged: string) =>
  `${bug}\t${caught ? `CAUGHT` : `missed`}\tflips=2 judged=${judged} not_on_snapshot=0 still_fail_on_fix=0`
const placeboLine = (
  flipped: string,
  pairs: number,
  skipped: number,
  noGrandparent: number,
) =>
  `placebo: bugs that flip without their fix: ${flipped} (from ${pairs} pairs, 0 of which couldn't run; ${skipped} skipped: fix^ is another bug's fix; ${noGrandparent} without fix^^: fix^ is a root commit)`
const UNUSABLE = `unusable B2: no fix sha found in the key line`

oracleProperty({
  id: `bug-search.cli`,
  law: {
    statement: `For every bench repo, snapshot creates its snapshot, finds it up to date the next time, and rebuilds it with --force, and every command passes on the setup's and the tree setup's warnings; verify reports each bug whose repro shows it OK, an unusable one FAIL, and heads each repo with its name when it checks several; prefix reports each bug whose replays flip as caught, with no judge and with a judge shown each flip as the plan wrote it, counts the requests a judge did not answer, lists the unusable bugs, reports the placebo pairs with their skipped ones, and reports no key text when quiet, before a snapshot names the command that makes it, and refuses a snapshot changed since its seal, naming the changed files; and a named repo whose manifest is broken fails alone.`,
    authority: `The approved laws of the commands' parts (bench inputs I1-I9, snapshot S1-S7, verify V1-V4, prefix plan X1-X5, the prefix runner and scorer, the judge J1-J3), end to end; packages/bug-search/README.md, commands, and its "snapshot NAME... [--force]". Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: the PR-1 commands are snapshot, verify and prefix; prefix checks the snapshot's digest, as verify does.`,
    limits: `One repo of four commits and two key states; the Claude judge is a fake on PATH.`,
  },
  owns: [`src/cli.ts#run`, `src/cli.ts#main`, `src/prefix/command.ts`],
  histories: { enumerated: [`a bench with a placebo flip`] },
  label: (s) => s,
  timeout: SCENARIO_TIMEOUT_MS,
  model: (s: string) => s,
  driver: (_s, observe) => withBench(observe, (b) => commands(b, observe)),
  check: (_s, trace) => {
    const snap = at(trace, `snapshot`) as
      Record<`first` | `again` | `force`, Run> | undefined
    const verify = at(trace, `verify`) as Record<`one` | `two`, Run> | undefined
    const first = at(trace, `prefix`) as Run | undefined
    const judgedAgain = at(trace, `judged again`) as
      { run: Run; calls: number; more: number } | undefined
    const after = at(trace, `cache-only after`) as
      { run: Run; more: number } | undefined
    return (
      differs(`threw`, `cli`, at(trace, `threw`), undefined) ??
      differs(`no snapshot`, `cli`, at(trace, `no snapshot`), {
        code: 1,
        out: [
          `bug-search: lib: its snapshot is not finished; run: bug-search snapshot lib`,
        ],
      }) ??
      differs(
        `snapshot`,
        `cli`,
        [
          snap?.first.code,
          has(snap?.first, `lib: created`),
          has(snap?.again, `lib: up-to-date`),
          has(snap?.force, `lib: created`),
          has(snap?.first, WARNED.setup),
        ],
        [0, true, true, true, true],
      ) ??
      differs(
        `verify`,
        `cli`,
        [
          verify?.one.code,
          has(verify?.one, `B1\tOK`),
          has(verify?.one, `B2\tFAIL\tno fix sha found in the key line`),
          has(verify?.one, `# lib`),
          verify?.two.out.filter((l) => l === `# lib`).length,
          // The trees verify builds run the tree setup, whose pnpm stand-in warns.
          verify?.one.out.some(
            (l) =>
              l.startsWith(`lib: tree setup in `) && l.includes(WARNED.tree),
          ),
        ],
        [1, true, true, false, 2, true],
      ) ??
      differs(
        `changed snapshot`,
        `cli`,
        [
          (at(trace, `changed snapshot`) as Run | undefined)?.code,
          has(
            at(trace, `changed snapshot`) as Run | undefined,
            `changed since its setup finished`,
          ),
          has(
            at(trace, `changed snapshot`) as Run | undefined,
            `src/clamp.mjs`,
          ),
        ],
        [1, true, true],
      ) ??
      differs(`prefix`, `cli`, first?.code, 0) ??
      // B1's placebo pair (upper fix, docs) changes no behavior: nothing flips without the fix.
      differs(`prefix`, `cli`, report(first), [
        flips(`B1`, true, `0/0`),
        `oracle catches 1/1 bugs (stable flips, unjudged)`,
        `caught B1`,
        placeboLine(`-`, 1, 0, 0),
        UNUSABLE,
      ]) ??
      differs(
        `cache-only first`,
        `cli`,
        report(at(trace, `cache-only first`) as Run | undefined),
        [
          // Both flips asked, neither answered.
          flips(`B1`, false, `0/2`),
          `oracle catches 0/1 bugs (judge-confirmed stable flips, 2 unanswered)`,
          `caught -`,
          UNUSABLE,
        ],
      ) ??
      differs(`judged`, `cli`, report(at(trace, `judged`) as Run | undefined), [
        flips(`B1`, true, `2/2`),
        `oracle catches 1/1 bugs (judge-confirmed stable flips, 0 unanswered)`,
        `caught B1`,
        UNUSABLE,
      ]) ??
      differs(
        `judged again`,
        `cli`,
        {
          calls: judgedAgain?.calls,
          more: judgedAgain?.more,
          report: report(judgedAgain?.run),
          keyText: has(judgedAgain?.run, `clamp is wrong`),
        },
        // Quiet: counts and bug ids, no key text.
        {
          calls: 1,
          more: 0,
          report: [
            `oracle catches 1/1 bugs (judge-confirmed stable flips, 0 unanswered)`,
            `caught B1`,
            UNUSABLE,
          ],
          keyText: false,
        },
      ) ??
      differs(
        `cache-only after`,
        `cli`,
        { more: after?.more, report: report(after?.run) },
        { more: 0, report: report(at(trace, `judged`) as Run | undefined) },
      ) ??
      differs(
        `more bugs`,
        `cli`,
        report(at(trace, `more bugs`) as Run | undefined),
        [
          flips(`B1`, true, `0/0`),
          `B3\tmissed\tflips=0 judged=0/0 not_on_snapshot=0 still_fail_on_fix=0`,
          // B4's fix changes only the docs: what its fix^ fails, its fix fails too.
          `B4\tmissed\tflips=0 judged=0/0 not_on_snapshot=0 still_fail_on_fix=2`,
          `oracle catches 1/3 bugs (stable flips, unjudged)`,
          `caught B1`,
          // B1's fix^ is B4's fix (skipped), B3's fix^ is the root commit; B4's pair flips without B4's fix.
          placeboLine(`B4`, 1, 1, 1),
          UNUSABLE,
        ],
      ) ??
      pass
    )
  },
  calibrations: [
    {
      name: `prefix misses the bug`,
      law: `cli`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `prefix`
            ? {
                ...o,
                value: {
                  code: 0,
                  out: [`oracle catches 0/1 bugs`, `caught -`],
                  loads: 1,
                },
              }
            : o,
        ),
    },
  ],
})

oracleProperty({
  id: `bug-search.cli.usage`,
  law: {
    statement: `For every command line the CLI does not accept, it names the problem and exits non-zero without running anything; help (or -h, also after a command) prints the usage and exits 0, and no command at all prints it and exits 2.`,
    authority: `Decision by Kyle Mathews (GitHub KyleAMathews), 2026-11-24: adopted as the CLI usage law.`,
    limits: `The command lines in the scenario: no command, help, -h, a command's --help, an unknown command, a missing repo name or --oracle, a bad --seed (not a safe integer: text, empty, blank, a fraction, a number past 2^53; zero and a negative seed pass), --timeout-s or --judge, --quiet for a held-out repo with a finished snapshot (alone, and with --placebo and --judge none), an unknown flag, another command's flag, an oracle folder with no oracle file outside node_modules, a repo whose manifest is broken, and an unknown repo name (with the bench given, and with the package's own bench); the installed command as a process for --help, an unknown command and a missing repo name.`,
  },
  owns: [`src/cli.ts#run`, `src/cli.ts#main`],
  histories: { enumerated: [`a bench with a placebo flip`] },
  label: (s) => s,
  timeout: SCENARIO_TIMEOUT_MS,
  model: (s: string) => s,
  driver: (_s, observe) => withBench(observe, (b) => usage(b, observe)),
  check: (_s, trace) => {
    const lines = (at(trace, `usage`) ?? {}) as Usage
    for (const [k, [code, text]] of Object.entries(owedUsage)) {
      const named = (Array.isArray(text) ? text : [text]).every((t) =>
        lines[k]?.out.includes(t),
      )
      const v = differs(
        `usage`,
        `usage`,
        { line: k, code: lines[k]?.code, named },
        { line: k, code, named: true },
      )
      if (v) return v
    }
    return (
      differs(`threw`, `usage`, at(trace, `threw`), undefined) ??
      differs(`binary`, `usage`, at(trace, `binary`), {
        help: 0,
        unknown: 2,
        noRepo: { code: 1, stderr: `bug-search: verify takes repo names` },
        long: { code: 1, whole: true },
      }) ??
      differs(`ran nothing`, `usage`, at(trace, `ran nothing`), {
        snapshot: false,
        prefix: false,
        loads: false,
      }) ??
      differs(`quiet refused`, `usage`, quietOf(trace), {
        snapshot: 0,
        lines: { alone: QUIET, placebo: QUIET },
        trees: false,
        prefix: false,
        loads: false,
      }) ??
      pass
    )
  },
  calibrations: [
    {
      name: `--quiet outside train refused only after the oracle ran`,
      law: `usage`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `quiet refused`
            ? { ...o, value: { ...(o.value as object), loads: true } }
            : o,
        ),
    },
    {
      name: `an unknown command exits 0`,
      law: `usage`,
      history: { enumerated: 0 },
      corrupt: (trace) =>
        trace.map((o) =>
          o.checkpoint === `usage`
            ? {
                ...o,
                value: { ...(o.value as Usage), unknown: { code: 0, out: `` } },
              }
            : o,
        ),
    },
  ],
})
