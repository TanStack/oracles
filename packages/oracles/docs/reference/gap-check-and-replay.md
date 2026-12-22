---
title: Gap check and replay
description: Run the gap check, interpret its output and replay a failure.
---

Command and output reference for the current JavaScript/TypeScript gap-check CLI.

## Map a package

```sh
pnpm exec oracle-gaps map --package .
pnpm exec oracle-gaps map --package . --entry src/index.ts --json > inventory.json
```

Start here before writing an oracle. The mapper reads package metadata and TypeScript sources without loading the package, starting Vitest or requiring an owner. By default it follows the package's export targets, including wildcard subpaths and separate conditions. Use `--entry` to inspect one file, including source for a missing build. Paths for `--entry` and `--tsconfig` are relative to the package.

The command yields to Node's event loop between scan steps and before printing the inventory. Ctrl-C or SIGTERM handled at a yield cancels without inventory output. A synchronous scan step, including TypeScript program creation or analysis of one file, can delay cancellation until it returns.

The version 1 JSON groups operations by subpath, condition path and target file. A route describes a candidate a consumer might use. A single implementation can have multiple public names or overloads. Check `diagnostics` for missing targets, unresolved exports and unsupported files. An empty list of operations can also mean a module has no statically resolvable callables.

- Read the signature and its parameter types before generating values. The mapper lists callbacks, constructors, accessible methods, callable results and methods on the immediate return type. It keeps deeper types as type text.
- Each finite case names a parameter or a shallow field. Keep fields with the same `variant` together when constructing a value of a discriminated union. Combining choices across variants may produce an invalid argument.
- An empty list of choices leaves the domain open. For example, a `string` may admit many more values than those mentioned in the code. Inferred choices do not establish a behavioral promise.

## History coverage

```sh
pnpm exec oracle-gaps --package . --explain-coverage --out .oracle-report
pnpm exec oracle-gaps --package . --explain-coverage --no-mutants --out .oracle-quick
```

Inspect `coverage.json` alongside the usual report. The first unmutated pass supplies this evidence. The option adds no driver runs and gives no mutant a verdict. The quick command uses a single baseline, so its evidence is provisional. A failed or nondeterministic baseline also marks the report provisional. Scoping the run can leave a partial picture. A missing hit only describes this run.

Existing drivers receive the phase `driver`. To distinguish a call the history requests from one the driver makes to inspect state, label the call itself. JavaScript evaluates the arguments to `observe` before invoking it.

```ts
import { oraclePhase } from '@tanstack/oracles'

// Inside the driver
oraclePhase('action', () => a.get({ enabled: true }))
observe(
  'value',
  oraclePhase('observation', () => b.get({ enabled: false })),
)
```

The helper returns the callback's own value or promise and propagates throws. It also accepts `setup`, `continuation` and `cleanup`. The label applies to work within that scope, including calls nested under it. A label records the driver's classification. It cannot prove the caller's intent.

Read the version 1 report in this order.

1. Find the operation in `entries`. In addition to package routes the check includes selected source files. Follow `body` to the matching `bodies[].id` within the same build. A missing link means there was no matching instrumented implementation. Declaration files, native child processes and an alternate build can leave a route unbound.
2. Compare `loaded` with `phases`. A module can load without a single driver call. The example gives A one action hit and B one observation hit. Two aliases of A share that evidence. A hit alone cannot identify the alias, overload, receiver instance or exact call site used.
3. Inspect `fields[].unseen` for finite choices missing across all recorded phases and `unseenInActions` for choices missing in explicitly labeled actions. These are per-field results. Seeing each field separately cannot establish joint coverage. The recorder sees bound identifier parameters after defaults, skips destructured parameters, distinguishes absent own fields from explicit `undefined`, and avoids reading getters or traversing proxies. Unsupported values appear as `unknown` and out-of-domain literals as `other`.
4. Find the relevant property in `tests`. Each event has a phase, a total hit count, a count of distinct histories and the first witness index. For campaign draws use the event's `witnessSeed` with the row's `replayUnit` and zero-based draw path. A fixed or enumerated witness identifies a position in its source list. A row's initial seed can differ from a later draw's seed. Join site and branch numbers to `sites` in this report. Checkpoint hits tell you where the driver observed something. They cannot show that a comparison would reject a wrong value.
5. Check `excluded` before interpreting the evidence. Excluded rows contribute no hits to the body summaries. Shrinking, replay, control runs, work after history completion or abort, and calls outside the driver contribute no ordinary driver evidence. A supplied callback alone contributes no invocation evidence.

The report retains test and checkpoint names, declared literals and witness coordinates. It does not serialize arbitrary input objects. Keep reports local when names or literals contain sensitive data. Treat IDs as local to this build and rerun after changes.

## Run a check

```sh
pnpm exec oracle-gaps --package <package-dir> --source <src/file.ts> --seed <n>
```

- With no `--source`, the run runs every oracle file and tests their coverage of every file an `owns` entry names. `--no-mutants` runs the oracles once and judges no mutants. An option that selects mutants then selects nothing.
- Source paths and `--config` are relative to the selected package.
- Include configuration discovery, environment prefix, daemon use and report location.
- Document the main flags with defaults and links to less common controls.

## Read the baseline first

- The result of each test file that ran, its failing law, counterexample and replay command. With `--source`, only the oracle files that own code of those files run, and with `--only`, only the owners of the selected mutants; the ordinary test files run only with `--ordinary`.
- A failing law is left out of judging; passing tests in the same file still judge mutants. A broken owner file judges nothing.
- Mutants reached only by failing laws or broken owner files are blocked, and the report is provisional.
- Distinguish setup refusal, an oracle disagreement and a production defect.

## Interpret gaps

- An unnoticed fault starts an investigation. Check whether the histories reach it, the driver observes its consequences and the comparison recognizes the violation; strengthen the oracle and run again.
- Enforcement gaps are not waived. If a gap exposes undecided behavior, resolve the design question; if the tooling is wrong, report the evidence and fix the tooling.
- Explain the reported classes and the observation each asks the author to investigate.
- Separate reproducible law verdicts from crashes, timeouts, ordinary-test results and uncovered code.
- Link the relevant design/review instructions without copying the full workflow here.

## Replay a failure

- Every failure prints a command of one form: `<launcher> oracle-replay <test file> -t '<pattern>'`. The file is relative to the repository's root. The launcher is the package manager that ran the tests: `pnpm exec` under pnpm, `yarn run` under yarn, and `npx --no --` under npm or an unknown package manager. `--no` stops npx from downloading a package, and `--` passes every argument on to the command.
- A failing campaign unit prints it as its `Replay:` line, after the seed, path, property and unit under the configured environment prefix. That line replays the counterexample. Every other failure prints it as its `Rerun:` line, without these variables: an enumerated history, a fixed history and a fixed-seed unit. That line reruns the test.
- Run the line as printed, from any directory of the repository where the package manager finds the package's bin. That is a project that depends on `@tanstack/oracles`. `oracle-replay` uses the nearest Vitest config file, from the test file's directory up, that includes the file. `--config` names another config.
- A replay exits 0 only when that law ran at that seed and path in that file and passed. A rerun exits 0 only when at least one test that the pattern selects ran in that file and none failed. A run that ran nothing exits nonzero and says `never ran`. A wrong or renamed id gives this result. So does a law that moved to another file, or a config that the failing run did not use.
- `oracle-replay` does not replay a Playwright test.
- Copy the exact replay line before changing expectations.
- Keep a useful counterexample as a regression history after diagnosis.

## Reports and exit statuses

- `summary.md`, structured results and diagnostic logs.
- **Exit 0 means the run completed; gaps may remain.**
- Refused, internal-error and stopped outcomes, with their diagnostic paths.
- The final `oracle-gaps: done` line and progress/heartbeat output.

## Troubleshoot a run

- Wrong package/config, incompatible environment, blocked owners and resource limits.
- Report framework problems with evidence; keep the law intact while investigating.
- Link [Writing an oracle](./writing-an-oracle.md) and [adoption](../guides/adopt-oracles.md).

<!-- Sources: actual CLI --help, gap-check entry, setup skill, README replay/output guidance. -->
