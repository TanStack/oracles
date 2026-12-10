# PR441 review repairs

Reviewed baseline: `9dcb9e1f45b08011f24cd4062a743460aaa2be45`.
CodeRabbit review: `6285986239`. This record covers its twenty inline findings.
The complete raw review and append-only assessment ledger remain in task scratch;
this record preserves the evidence needed to assess the resulting changes.
The optional-call token refactor remains on the separate follow-up branch.

## Repair boundaries

Loader identity and cyclic evaluation share the existing source-delivery law:
a selected source keeps its owning runtime even when another manifest installs,
and instrumentation preserves JavaScript module evaluation semantics. The old
oracle observed exports only after import completed and loaded the earlier
source before installing the later manifest. New histories also load an
earlier-only source afterward and call a hoisted export during an ESM cycle.
The extended oracle failed thirteen tests on unchanged production. Separate
loader URLs and a hoisted, lazily memoized runtime accessor pass91 tests,
including active/inactive cycles, shared/distinct preload locations, escaped
identifier collisions, CommonJS and copied-worker neighbors.

Capture scanning preserves the framing model and observes deterministic search
work in addition to native read work. The old reader repeatedly searched an
unfinished prefix. The final extended oracle rejects it in eighteen tests;
the fragment-based reader passes58 tests. Real-file probes with16/32/64KiB
rows observe139264/540672/2129920 searched units before the repair and
16384/32768/65536 afterward, with identical records. These counts describe
search ranges, not elapsed-time thresholds. The user confirmed this is an
implementation efficiency improvement within existing ownership.

Source manifests now live in the session directory, retaining their cached-run
lifetime until workers stop. Both real CLI pool histories previously completed
successfully but left four manifests in the output directory. The strengthened
integration tests reject those leftovers and pass after the move.

## Item accounting

| Item | Finding and action                                                                  | Decisive evidence                                                                                                                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1   | Identify component oracles and self-check commands as repository-checkout features. | Published file list excludes tests and self-check configs; changeset corrected.                                                                                                                                                                                              |
| C2   | Label the December9 integration baseline as historical.                             | Dec10 merge base745ae890 named; no frozen-run claim extended.                                                                                                                                                                                                                |
| C3   | Link the broad frozen-sweep hash manifest explicitly.                               | Later targeted-run evidence remains separately identified.                                                                                                                                                                                                                   |
| C4   | Rename deduplicated selection arrays as signatures.                                 | Occurrence suffix omission and case-count distinction documented; case correspondence retained.                                                                                                                                                                              |
| C5   | Avoid rescanning unfinished capture prefixes.                                       | Original18 failures; repaired58 passes; deterministic scaling probe above.                                                                                                                                                                                                   |
| C6   | Separate child execution identity from display names.                               | Same-name late-child history rejects original attribution; unique execution token preserves display selection.                                                                                                                                                               |
| C7   | Clear ownership even when final child folding reports a cut.                        | Controlled final-fold cut checks ownership before the next test; cleanup runs in finally.                                                                                                                                                                                    |
| C8   | Remove temporary source manifests with their session.                               | Both CLI pools reject four original leftovers and pass after session-directory placement.                                                                                                                                                                                    |
| C9   | Give each installed loader independent initializer state.                           | Late earlier-only source distinguishes original shared loader from separate loader instances.                                                                                                                                                                                |
| C10  | Give row and byte capture properties distinct replay IDs.                           | Row property now oracle-gaps.capture-test-records; historical reports preserved.                                                                                                                                                                                             |
| C11  | Normalize decoded Windows path fields and loader URLs.                              | Windows-shaped probe rejects original JSON replacement; preload oracle54 passes.                                                                                                                                                                                             |
| C12  | Distinguish manifest source from delegated source.                                  | Wrong-source implementation rejected by15 registered histories;21 neighboring histories pass.                                                                                                                                                                                |
| C13  | Observe cache-safety marks at delegation entry.                                     | Late-mark implementation rejected by20 registered histories;17 neighboring histories pass.                                                                                                                                                                                   |
| C14  | Build the transport fixtures' framework dependency.                                 | Dedicated transport command builds before Vitest; both generated owners use the bundle.                                                                                                                                                                                      |
| C15  | Require the selected completed work result.                                         | Old checker accepts four incomplete/wrong-selection traces; repaired checker rejects all four and accepts completed survival.                                                                                                                                                |
| C16  | Preserve the original failure during evidence collection.                           | Actual catch code retains the primary error with both successful and failed evidence storage.                                                                                                                                                                                |
| C17  | Snapshot runner context for SHARE_ENV workers.                                      | Controlled startup handshake separates runner attribution from live shared user variables and preserves workerData; worker-to-process descendants cover nine launch API forms, including custom promisifiers and absent launch settings. The telemetry file passes111 tests. |
| C18  | Preserve adopted nonfatal telemetry-loss behavior.                                  | Accepted design under CR-19; writable budget1 exits86, failed channel marks loss and continues. Existing parent backstop remains. README clarifies this existing exception.                                                                                                  |
| C19  | Make runtime access available to hoisted exports during cycles.                     | Real cyclic import fails before repair; active/inactive and noncyclic neighbors pass afterward.                                                                                                                                                                              |
| C20  | Make the loss-marker assertion depend on the native runtime.                        | Disable append only after preload starts; removing runtime marker write fails the strengthened test.                                                                                                                                                                         |

## Oracle and review controls

The repairs widen observations and schedules without removing legal histories,
reducing random budgets or excluding production sites. Models retain independent
byte splitting, boolean activation and contract-derived result checks. Fixed
regressions use the same registered model, driver and check. Required reach and
calibrations remain enabled. Cleanup restores wrappers and removes fixtures;
evidence-write failures remain distinct from primary failures.

ORC-001/002: existing authority and independent models retained. ORC-003/004:
prose, grammar axes, reconstruction, ablation and ranges are recorded in the
changed oracles; nearby invalid field types remain rejected. ORC-005/006:
real Node/CLI paths and original-defect or corrupted-trace sensitivity are
identified above. ORC-007: fixed/random campaigns and direct replay retained.
ORC-008/009: additional observations distinguish initialization and completion
states; no model-state consolidation. ORC-010: ownership and diagnostics cleanup
preserve failure fidelity. ORC-011/014: Node module evaluation, real files and
controlled startup handshakes supply independent receiving premises. ORC-012:
this versioned record identifies baseline and decisive evidence. ORC-013/015:
active/inactive, before/after, complete/incomplete and same/distinct identity
neighbors have required constructions. ORC-016: oracle files contain registered
properties; C8/C20 extend the existing ordinary integration tests.

The reviewer identified useful initialization, lifecycle and observation gaps.
Most proposed fixes fit the adopted contracts. C18's proposed policy change
conflicts with the adopted nonfatal-loss exception and was not applied.
The review has strong technical value; its suggestions still require direct
verification, particularly where telemetry and cut policies interact.

## Combined verification

Combined Arca integration and bounded original-defect checks are pending.
Earlier verification of the scoped baseline passed266 units and34871 component
tests, build, root typecheck, CI-path classification and PR shard accounting.
Those earlier totals do not validate the review repairs. No exhaustive CLI
mutation sweep was restarted and no whole-CLI gap closure is claimed.
