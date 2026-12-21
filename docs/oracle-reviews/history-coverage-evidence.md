# Public inventory and history coverage

Reviewed against `442421d` on main. The production change is `12f5ac3`. The entry and history design follows the public inventory and first-pass reach work requested by Kyle Mathews on 21 December 2026. The experiment on `feat/cartography-and-perf-oracles` at `9acedd0` supplied the questions and adversarial examples. This implementation uses the existing owner analysis, gap instrumentation, registration and evidence store.

## What the evidence means

A route is a subpath, condition path, target file and public spelling. A signature adds its overload position. A body is a source file and start offset within a build. These identities have different cardinalities. Two aliases can share one body, two methods called `get` can have distinct bodies, and declarations alone can describe no instrumented body.

A history belongs to one property, source, unit and draw. Each entry, argument observation, branch outcome, checkpoint or site belongs to a phase inside that history. The record keeps the first draw and its seed, total occurrences and distinct histories. Repeated calls in the same draw increment only the occurrence count. A later draw in a fixed-seed unit can use the random seed. Work after close or abort cannot contribute. Recording the checkpoint alone makes no assertion about what a comparison checks.

| Boundary          | Independent expectation and a way to break it                                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package discovery | For every generated manifest, the expected routes come from a table before writing any patterns. An exact exclusion can block a wildcard. Swapping condition order cannot merge aliases. The package contains an entry that would throw on import.                    |
| Checker           | For every generated public surface, operation identity and literal choices come from the input table and marker positions. Overloads share a body. Distinct receivers can have identical names. Removing a discriminator arm loses the choices belonging to that arm. |
| Entry probes      | For every call sequence, outcomes, work and native child source agree with the uninstrumented control. Substituting the same method name on another receiver must fail. Enabling a single baseline cannot turn probes on implicitly.                                  |
| History boundary  | For every phase and completion mode, entering the scope preserves the callback result and errors. Interleaved, delayed, aborted and out-of-history work tests attribution. Replacing an action with an observer changes the expected record.                          |
| Reduction         | For every combination of aliases, excluded tests and phases, only the matching file and offset receive evidence. Argument index separates two identically named fields. A read can remove a value from `unseen` while leaving it in `unseenInActions`.                |

## Reproduction

Build with `pnpm --filter @tanstack/oracles build`. From `packages/oracles`, run the installed API exercise with `node scripts/check-history-coverage.mjs --full`. Omit `--full` for the single-pass case. The fixture compares coverage on and off and checks the package with zero oracles before adding its owner.

For the focused gap checks, use `node oracle-gaps/index.mjs --package . --config oracle-gaps/vitest.fast-self.config.mjs --source <files> --contexts 1 --seed 41`. The framework helper uses the package's normal config. Use `--diff-base 442421d` when checking changed lines in existing modules. The counts below are separate focused selections. A broader owner set or a different revision can change the site numbers and the work required.

| Scope                                                              | Mutants caught | Selection                                                 |
| ------------------------------------------------------------------ | -------------: | --------------------------------------------------------- |
| `oracle-gaps/map.mjs`                                              |      226 / 226 | Package paths and entry resolution                        |
| `oracle-gaps/map-types.mjs`                                        |      161 / 161 | Public signatures, seed 20261221                          |
| `oracle-gaps/schemata.mjs`                                         |        57 / 57 | Changed entry probes                                      |
| `oracle-gaps/history-coverage.mjs,oracle-gaps/coverage-report.mjs` |      198 / 198 | Phase recording, finite values and join                   |
| `src/oracle-history.ts`                                            |        15 / 15 | History and phase helper                                  |
| `oracle-gaps/analysis.mjs,oracle-gaps/args.mjs`                    |          6 / 6 | Analysis M192, M193 and M269, arguments M217 through M219 |

The public scanner originally failed on a CommonJS function returning `arguments`. TypeScript can supply a rest parameter with no declaration. A regression fixture now checks the signature. The first reduced CLI campaign also let changes to the two analysis defaults survive. The coverage mode property now arms an already released daemon hold and checks both defaults along with the actual entry table.

The six new oracle files together passed 230 tests in a single baseline with coverage enabled (seed 41). The report counted 774 ordinary histories, 130 entered bodies and zero explicitly labeled action bodies. The consumer exercise had 15 baseline tests and 11 ordinary histories across all four sources. All seven production mutants were caught in both modes. The observer-only method had zero action hits. Import-only work and the unused callback had no driver hits. Packed consumers ran on Node 20 and 24. The sandbox refused daemon sockets, so the warm comparison used the session API and a cold CLI run after an edit.

## Limits of this review

The full local changed-line self-check was killed before completion. Its nested capture fixture exceeded 120 seconds in the generated unit with fixed seed 20261209. The same unit timed out on unchanged main in this environment. The focused framework run that included `oracle-property.ts` with just the new helper's owner reported 1,557 unlisted mutations, four in `ordinaryHistory`. The consumer exercises the dispatch paths. The focused counts above make no claim of full mutation coverage for the surrounding CLI or framework.

The mapping uses a fresh compiler program per request. Public aliases share descriptions within one scan. Evidence covers in-process bodies and shallow finite values. It cannot determine a dynamic caller's export spelling, establish joint coverage for a union, or certify that an assertion detects a missing callback. See the [command reference](../../packages/oracles/docs/reference/gap-check-and-replay.md).
