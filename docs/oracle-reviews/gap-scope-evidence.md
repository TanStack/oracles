# Gap check scope: optional `--source`, `--no-mutants`, directory owns entries

Reviewed base: `53086aa5` (origin/main, after #467). The branch is `feat/gap-scope-v2`.

## What changed

- `--source` is optional. With none, the check judges every file an `owns` entry names (`plan.mjs#judgedSources`) and runs every oracle file.
- With `--source`, the first pass runs every oracle file that owns code of a `--source` file, also when that code has no mutant. With `--only` or `--gaps-of`, it runs only the owners of the selected mutants (`plan.mjs#firstPassOwners`, `plan.mjs#sourceOwnersOf`). Before, a `--source` file's owner ran only when one of its mutants was selected, and `--only` with no `--source` ran every oracle file.
- `--no-mutants` runs the oracles once and judges no mutant. The stream and `summary.md` say so, and `results.json` records the judged sources.
- An `owns` entry that names a directory refuses the run with exit 2 and names the entry (`analysis.mjs#analyze`).

## Laws and authority

| Oracle property                        | Law                                                                                                                                                                                                                                                                       | Authority                                                                                                                                                                                                                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oracle-gaps.plan.first-owners`        | With `--only` (or `--gaps-of`), the first pass runs exactly the owners of the selected mutants; otherwise, with `--source`, every oracle file that owns code of a `--source` file and the owners of the selected mutants; with neither, every oracle file.                | Decisions by Kyle Mathews (GitHub KyleAMathews), 2026-12-15: with no `--source` a run runs every oracle and tests their coverage of all the code they own; `--source` runs only the owners of those files. The documented `--only` and `--gaps-of` contract (oracles-setup step 7). |
| `oracle-gaps.plan.judged-sources`      | The run judges the `--source` files as given, or with none every file an `owns` entry names, each once, sorted by name.                                                                                                                                                   | The same decisions, 2026-12-15.                                                                                                                                                                                                                                                     |
| `oracle-gaps.report-static` (extended) | An `owns` entry that names a directory refuses the run and names the entry. With no `--source`, the analysis judges every file an `owns` entry names, with the mutants, keys and owners that a run naming them gives, and reads `--no-mutants` as its own option.         | Decision by Kyle Mathews, 2026-12-15: refuse a directory entry with exit 2; the scope decisions above.                                                                                                                                                                              |
| `oracle-gaps.report` (extended)        | A run with no `--source` judges the owned files' mutants as a run that names them does, and runs every oracle file that run ran. A run with `--no-mutants` runs the same baseline, judges no mutant, and says so. An `owns` entry that names a directory refuses the run. | The same decisions.                                                                                                                                                                                                                                                                 |

## Before and after

- **RED, first-pass owners:** the gap check over `plan.mjs` with `--no-mutants`, with `firstPassOwners` holding the ported rule (`--source` gives the selected mutants' owners, no `--source` gives every oracle file), failed `first-pass owners` (11 of 83 tests). The failing histories were `--only with no --source`, `an owner with no selected mutant` and `a whole-file owner`.
- **GREEN, first-pass owners:** after the fix, the gap check over `plan.mjs` ran 2 of the 7 oracle files of the self config and killed all 139 mutants (0 gaps).
- **RED, directory entry:** on an Arclet, the static oracle's baseline at `fceb3dc1` (the oracle side, before the fix) failed `a declaration fault: directoryEntry` (fixed and random seed): the analysis refused the run with "no file owns any selected source", which does not name the entry.
- **GREEN, end to end:** at `75ac34ff`, on Classic Arca, the 13 new end-to-end units pass: `a run with no --source`, `a run with --no-mutants` and `a declaration fault: directoryEntry` in the fixed-seed, random and determinism kinds, and the four calibrations of the two new runs.

## Gap check

- `plan.mjs`, from the repository root: `node packages/oracles/oracle-gaps/index.mjs --package packages/oracles --config oracle-gaps/vitest.self.config.mjs --source oracle-gaps/plan.mjs`: 139 mutants, 139 killed, 0 gaps.
- `analysis.mjs` and `args.mjs`, on an Arclet at `0b0dbe23`: `node oracle-gaps/index.mjs --package . --config oracle-gaps/vitest.fast-self.config.mjs --source oracle-gaps/analysis.mjs,oracle-gaps/args.mjs --diff-base 53086aa5` from `packages/oracles`, with `--no-store`. Of the 29 mutants on changed lines, 16 were judged before the run was stopped: 13 killed, 2 gaps and 1 crashed.
  - `analysis.mjs:M215` and `M216` (gaps): a `statSync` that throws for a missing `owns` file crashed the analysis, and the static oracle took the crash's message for the refusal. The static driver now records whether the analysis refused, and an owed refusal must be one. With M216 applied by hand, the fixed-seed and random `a declaration fault: missingSource` units fail ("the analysis threw an error, not a refusal"), and they pass on the real code. M215 drops the same option, so `statSync` throws as it does under M216.
  - `analysis.mjs:M266` (crashed): the anchor-scope driver let the analysis's `TypeError` escape. It now records the error, and its check rejects it. With M266 applied by hand, the 13 fixed-seed anchor-scope units fail with a law violation, not a crash.
  - The run was stopped after 2 h 20 min, with 13 mutants not yet judged. Their copies ran for up to 1 h 50 min each: each copy reruns the whole static oracle file (about 9 minutes unmutated), whose argument histories start real CLI runs, and its backstop for a file of that time is about 37 hours. Selecting only the tests that reach a mutant (L3) and a time limit per test (L15) are the open speed laws for this.

## Review of #472 (three model families)

Claude Opus 5.5, GPT-6.1-Sol and Gemini 4 Neon reviewed `f8bf6ded`. The changes that followed, each checked by a hand mutant that now fails:

- `analysis.mjs:M263` (drop `sources` from the result): the static oracle rejects an analysis that gives no judged files.
- `analysis.mjs:M225` and `M220` (drop the oracle file from the directory and missing-file refusals): the owed refusal names `tests/b.test.ts` and its entry.
- `check.mjs`, `sourced: true`: the end-to-end run with no `--source` must run exactly every oracle file, and file b owns nothing in its history.
- `check.mjs`, `sourceOwners: new Set()`: the end-to-end model's baseline is every oracle file that owns code of a `--source` file; a history gives file b only module data, which has no mutant.
- `check.mjs`, a second unmutated pass under `--no-mutants`, and no judged sources in `results.json`: the end-to-end check now reads the pass count, each file's verdict, the summary's note and the results' sources.
- The analysis-thread unit test that relied on a missing `--source` to throw now breaks the analysis another way, and a new test runs a request with no sources across the thread.
- The directory entry is the missing entry's other form (`missingAs`), drawn after every recorded field, so the recorded draws of the fixed seed stay as they were (`history-fingerprint.json`), and the new constructed histories come last.

On Classic Arca and an Arclet at `29775365`, the end-to-end units of the scope runs, the directory and missing-file faults, the owner of mutant-free code, the generated units and `every outcome class` (fixed seed, random, determinism and calibrations: 36 tests) pass. With each of the four `check.mjs` hand mutants applied, its history fails: `sourced: true` and no judged sources in `results.json` fail `a run with no --source`; `sourceOwners: new Set()` fails `a baseline runs an oracle file that owns only mutant-free code`; a second pass under `--no-mutants` fails both `--no-mutants` histories.

## Checklist (ORC) outcomes

- ORC-001 contract authority and limits: each new or changed law names its authority (the table above) and its limits.
- ORC-002 independent judgment: the plan models read only the history; the end-to-end and static models read the plan, not production.
- ORC-003 distinguishable responsibilities: one law per new `oracleProperty`; the plan oracle's opening prose covers its five functions.
- ORC-004 grammar controls: `ownersArbitrary` draws any subset of four oracle files as unit and whole-file owners over three sources; `sourcesArbitrary` draws up to six entries over four names that sort differently. Constructed histories cover each declared state.
- ORC-005 production path: the plan drivers call the exported functions the check calls; the static driver calls `parseArgs` and `analyze`; the end-to-end driver runs the CLI.
- ORC-006 calibration: every new rule has a calibration that its own law rejects (plan: 6, static: 6, end to end: 10).
- ORC-007 fixed and random campaigns: each property has a fixed seed and a random campaign.
- ORC-008 stateful-model minimality: not applicable; the models are functions of the history.
- ORC-009 vocabulary: owner, mutant, baseline, judged source as the glossary uses them.
- ORC-010 failure fidelity: the plan drivers and the anchor-scope driver record a production error as an observation that the checks reject.
- ORC-011 second formulation: not applicable; no law claims one.
- ORC-012 evidence record: this file.
- ORC-013 distinguishing witness: not applicable.
- ORC-014 controlled-premise handoff: the ownership is an input of `firstPassOwners` and `sourceOwnersOf`; which files own a unit is owners.mjs's law.
- ORC-015 declared reach: every declared state has a constructed history; the selection histories of the plan oracle take their base.
- ORC-016 law-only files: the oracle files hold `oracleProperty` calls and their helpers.

## Limits and open items

- The static oracle's determinism units fail on Linux on main too: #466 records owners as absolute scratch paths (a separate fix is in progress). They make the static baseline provisional, so a mutant that only those units reach is blocked, not judged.
- `check.mjs` is owned only by the end-to-end oracle, which cannot finish a gap check; it runs weekly in CI. Its new constructed histories, with the hand mutants above, judge the wiring of `--no-mutants` and of a run with no `--source`. No `owns` entry names `analysis-thread.mjs`, so its changed lines are uncovered: a unit test runs a request with no sources across the thread, and #474 tracks an oracle for it (decision by Kyle Mathews, 2026-12-16).
- Each static history that completes now runs the analysis twice (with and without `--source`). The static baseline took 677 s on one Arclet before the change and 571 s on another after it; the difference between hosts is larger than the added work.
- The end-to-end check of a run with no `--source` compares mutants only on files that both runs judge; the static oracle judges the full set of judged files.
- `--no-mutants` together with `--only`, `--gaps-of`, `--sample`, `--diff-base` or `--mutants` refuses the run with exit 2 (decision by Kyle Mathews, 2026-12-16). The static oracle's argument kind `noMutantsSelection` failed on the unchanged parser and passes now.
- The 13 unjudged mutants of `analysis.mjs` and `args.mjs`, and the new refusal's lines in `args.mjs`, stay open until a per-mutant time limit (L15) makes the static oracle's copies short; then they are judged (decision by Kyle Mathews, 2026-12-16).
- The static oracle file breaks AGENTS.md's budget of seconds, on main as here. This does not block #472; the speed work that follows fixes it (decision by Kyle Mathews, 2026-12-16).
