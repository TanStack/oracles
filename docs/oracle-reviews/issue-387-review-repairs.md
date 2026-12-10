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

The first review-repair snapshot passed 266 units, 645 selected component tests, build, root typecheck, CI-path classification and PR shard accounting on Arca. The focused authored check was refused before execution because a test definition used an empty replacement; no kill result is claimed from that attempt. The definition is corrected for the final bounded run.
Earlier verification of the scoped baseline passed266 units and34871 component
tests, build, root typecheck, CI-path classification and PR shard accounting.
Those earlier totals do not validate the review repairs. No exhaustive CLI
mutation sweep was restarted and no whole-CLI gap closure is claimed.

## Second review round

Review `6286724565` covers `cfff73cfabb9adea9a522f98972e0bb100ec175e`
and adds nine findings (C21–C29). The raw review is preserved separately from
the first round. Verification below must distinguish the first snapshot's
passing integration results from the subsequent repairs.

C21/C22 extend capture framing and scan observations: strict reads must retain
a flushed incomplete UTF-8 tail, and a UTF-16 search count needs a decoded-unit
budget. Repeating strict reads rejects the unchanged reader in ten final-oracle
tests; the repaired oracle passes73 tests. A multibyte/empty-poll calibration
rejects repeated searches that the old byte-denominated budget accepted.

C29 has a real nested-CLI receiving witness. Under an outer preload and manifest,
the inner thread-pool check completed with both selected operator cases
`unreached` where the same fixture requires both `killed`. This is an assertion
RED on the actual CLI, separate from the component driver's explicit local
capture control. The same real nested-CLI test passes with the ownership repair on Arca.

| Item | Repair and distinguishing evidence                                                                                                                                                                                                                                                      |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C21  | Retain decoder.end() tails before strict rejection. Repeated strict reads of incomplete UTF-8 reject the original reader; final capture oracle73/73 passes.                                                                                                                             |
| C22  | Compare search ranges with independently decoded UTF-16 units. A globe prefix scanned twice passes the old byte bound and fails the new calibration.                                                                                                                                    |
| C23  | Retire the nested Vitest lab after deadline rejection and preserve primary/cleanup failures. Actual-driver control checks retirement before reuse; successful histories retain their wrapper.                                                                                           |
| C24  | Put fixture executable/leaf paths in environment variables and quote shell expansions. Literal dollar, backtick, apostrophe and space path histories preserve ownership.                                                                                                                |
| C25  | Compare the complete first hashbang line or its absence. Wrong suffix and unrequested-header calibrations pass only after the check repair; subprocess oracle170/170 passes.                                                                                                            |
| C26  | Require the selected result ID whenever a history expects a kill. Wrong-ID value and verdict-before-cut traces formerly passed and now fail. Intentional cut outcomes remain distinct.                                                                                                  |
| C27  | Preserve third-position options after null/undefined argument slots. Paired unwrapped Node controls observe cwd/environment rather than wrapper argument shapes.                                                                                                                        |
| C28  | Forward invalid options for Node's own validation. The paired control preserves host-specific error codes and accepted values.                                                                                                                                                          |
| C29  | Prefer an explicitly installed lexical local capture over inherited context for runtime lookup, processes and Workers. Ordinary SHARE_ENV descendants still use their immutable launch snapshot. Actual harness ambient-decoy checks and the real nested CLI supply receiving evidence. |

The corrected final before-run for launch fidelity and ownership records45
registered assertion failures and60 passing neighbors on exact cfff production
copies. Earlier counts containing a probe stdin stall are superseded. The
repaired telemetry/ownership/overload file passes171 tests. Node's unwrapped
functions are the independent reference; no handwritten option-validity table
is used. Fixed/random campaigns, required states and calibrations remain.

A separately discovered options neighbor also failed: falsy env values use
Node's fallback to process.env. Nullish fallback lost that environment. The
same registered relation rejected the intermediate implementation in two
histories; the repaired falsy fallback passes the final file.

Combined verification and bounded authored results for this round remain pending.

## Windows CI receiving fixes

Run48623892347 exposed native-driver portability defects. Six child-schemata
unit cases and runtime-source histories failed with ERR_UNSUPPORTED_ESM_URL_SCHEME
because --import received a Windows drive path. Those arguments now use
pathToFileURL(...).href. Windows CI is the final receiving gate.

The analysis-termination fixture passed a JavaScript realpath spelling while
the CLI contract uses native canonical paths. Windows temporary roots can have
an8.3 spelling that JavaScript realpath preserves. A real filesystem alias
probe reproduced the exact outside-package refusal with an uncanonical package
root and correct ownership with the canonical root. The driver now canonicalizes
its root natively and uses CLI path spelling for package/source/owner map keys;
its21 tests pass. Production path rules were unchanged.

The capture fixture likewise used a JavaScript realpath root with Vite's native
module identity, leaving stale histories after source invalidation on Windows.
Its root, runtime-source fixture roots and direct native unit roots now use
native realpath. The Windows trace distinguished this from value semantics:
a previous three-iteration, seeded test body remained during a one-iteration
history. Actual Windows GREEN is still required before merge.
