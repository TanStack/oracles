# PR441 review repairs

Reviewed baseline: `9dcb9e1f45b08011f24cd4062a743460aaa2be45`.
CodeRabbit review: `6285986239`. This record starts with its twenty inline findings; the later sections cover
two more reviews and eleven additional findings (31 external findings total).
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

Combined verification and bounded authored results are recorded in the final
verification section below.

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

## Instrumented helper delivery and final verification

The first nine-case registered check killed the original C5/C6/C7/C9/C19
variants but left four C17 cases not-observed. The newer native ownership and
overload drivers loaded original helpers; an inherited preload could cache
those helpers before the selected source hook. This was a driver reach gap,
not evidence that the variants preserved the ownership law.

Those two drivers now copy the runtime kit through copyRuntimeSource and invoke
the copied inputs, preload and runtime. Only the controlled component parent
clears inherited NODE_OPTIONS, keeping its Node reference unwrapped. Source
descriptors still carry the real owning check's telemetry context. The separate
real nested-CLI fixture retains its inherited-preload receiving scenario.
The driver repair preserves all171 ordinary tests and their models, grammars,
budgets and calibrations.

An isolated registered check on Arca ran two108-test baselines with zero
nondeterministic tests. Both deliberately wrong helpers were rejected by
registered assertions: C17 runtime lookup by launch context and C27 null
argument handling by native launch fidelity. There were two kills, zero gaps
and zero unowned sites; no timeout, crash or work-bound cut supplied a verdict.
The later eighteen-case and factory checks are recorded below. These two
results alone do not establish whole-CLI gap closure.

The pushed2301 source snapshot passed267 units and746 selected component tests
on Arca, plus build, root typecheck, CI-path classification and PR shard
accounting. These counts precede the driver-only delivery repair above, whose
171 ordinary tests and two-case registered check are separate results. Actual
Windows CI and latest-head review remain merge gates.

## Third review round and ambient binding driver

Review6287269062 adds C30/C31 on2301. C30 corrects the analysis driver's map
lookup: analyze keys instrumented code by fs.realpathSync, so the observation
uses that native spelling while retaining canonical CLI inputs. Its21 tests
pass; Windows CI remains the receiving gate.

C31 adds an inherited-environment dimension to the paired Node launch relation.
The original wrapper dropped an enumerable prototype field that Node retained.
Three registered assertions failed; the additional calibration also refused
the failing clean history. The repair copies enumerable own and inherited
fields into a null-prototype object before replacing the six runner fields.
A nonenumerable field remains absent, as in Node. The whole native oracle
passes175 tests with fixed/random campaigns, required inherited reach and the
new dropped-field calibration.

A further self-check baseline exposed an unfulfilled ambient-binding premise.
The binding driver set synthetic environment fields inside an explicitly owned
capture; the local capture correctly took precedence. It now binds through the
copied real helper inside an isolated child without a local capture, then
switches to a foreign manifest before loading. The explicit, ambient and
deferred laws/models/histories are unchanged. Final registered verification with this driver passes both 292-test baselines
and rejects the affected authored variants, as detailed below.

## Final focused verification and loss audit

The final eighteen-case check (`a5a8f5c92a7f`, seed20261210) passed both
292-test baselines in94.6/94.7 seconds, with zero nondeterministic tests. Its
actual outcome was17 killed, zero gaps and one unowned warning. The warning
was the C29 local-context factory variant: the anonymous module assignment
was outside the named-function ownership boundary. It was not an accepted
survival and is not counted as a kill in that run.

The factory now has the name `childContext`, and the child-ownership property
owns that function. Its model observes all six runner fields against distinct
ambient decoys, including absent/present manifest, active/null mutation,
configured probes, and default/configured/zero budgets. The complete capture
file passes133 tests. Native ownership now includes direct local and direct
inherited launches as well as descendants; the native file passes181 tests.

The final narrow check (`cd5fcf2aa3ac`, seed20261210) selected all13 generated
operators inside `childContext` and three authored variants: the missing C29
factory case and repeated C29-runtime/C17-worker cases. Both88-test baselines
passed (39.8/44.8 seconds), with zero nondeterministic tests. All16 variants
were killed by registered launch-ownership/context assertions: zero gaps,
zero unowned warnings, and zero spin/idle/work-budget cuts. Together the two
runs reject all eighteen distinct authored defects; repeated cases are not
counted as new unique defects. This was a function-scoped check, not a
restarted exhaustive CLI sweep.

The final stage also passes its selected ordinary child/native tests, nine
native units, root typecheck and PR shard accounting. Separately, the repaired
ambient binding driver passes91 tests, analysis passes21, and the complete
capture file passes133. The earlier pushed2301 integration snapshot passes
267 units and746 selected components plus build, typecheck, CI paths and PR
shards. These are separate snapshots and must not be summed or represented
as one final full-suite run.

All31 external findings have dispositions:30 fixed-now and C18 accepted-design
under the adopted CR-19 nonfatal telemetry-loss exception. Six independently
discovered items remain separately recorded: falsy environment fallback,
Windows import URLs, native analysis map identity, native capture fixture
identity, copied-helper driver delivery, and isolated ambient binding. Raw
review bodies, inline comments and footnotes were reconciled against the
item tables and final diff; overlapping details remain attached to their
original items. The final focused results replace earlier pending evidence,
not earlier raw observations or failed attempts.

The reviewer found substantial initialization, lifecycle, launch-fidelity and
observation defects across three rounds. Its concrete claims were useful;
the proposed C18 policy change conflicted with an adopted exception. This is
strong reviewer performance and supports using the reviewer again, with
independent receiving evidence and law checks retained.

Latest-head CI, including Windows receiving checks, remains a merge gate.
The previous2301 Windows analysis failure observed an absent instrumented map
entry and matches C30's repaired native-key lookup. No latest-head Windows
success or whole-CLI gap closure is claimed by this record.

## Fourth review: Worker environment conversion

Review6288412004 covers a03895ea and adds C32. The shared environment copy
included inherited fields in Workers, although native Worker conversion uses
only own enumerable string keys. Subprocesses retain their inherited-key
conversion. This reuses the existing native launch-fidelity law.

The new paired Worker relation varies own/inherited/null-prototype objects,
shadowed fields, payload values and eval/file startup. It also includes a
nonenumerable string and an enumerable symbol getter that native Worker must
ignore. It compares the wrapped launch with an independent unwrapped native
Worker, retaining fixed/random campaigns, three constructed reach states and
a calibration that leaks an inherited field.

On unchanged a03895ea the extended property reports six failures and eleven
passes, including regular assertion failures for the inherited-file regression.
An intermediate uncommitted spread repair exposed a separate neighbor (D7):
spread reads symbol getters. The symbol-extended property rejects that repair
in all seventeen tests. The final copy uses Object.keys for Worker environments
and for-in for subprocess environments, followed by the same runner-field
removal and overlay. The same property and unchanged subprocess overload
relation pass all72 focused tests. The full native file passes198 tests on Arca, with root typecheck and PR
shard checks also passing. Registered run `f19782fc84de` (seed20261210)
passes both72-test baselines in56.9/53.0 seconds with zero nondeterministic
tests. It kills all three authored variants under `native launch fidelity`: a
subprocess copy that drops inherited fields, a Worker copy that includes them,
and a Worker spread that reads symbol getters. There are zero gaps, zero
unowned warnings and zero spin/idle/work-budget cuts. This is a partial,
three-variant check, not a full mutation sweep.

This round brings the raw external total to32 and separately discovered items
to seven. The prior31-item audit above describes the earlier snapshot. The final
32-item disposition total is31 fixed-now plus C18 accepted-design; C32 and D7
are repaired with receiving evidence from real native Workers. The raw fourth
review and its inline finding remain preserved separately. No new model state
or changed model rule was introduced, so the design-grammar triggers did not
fire. The paired Node relation, constructed reach, corrupted-trace calibration,
cleanup and source-delivery controls preserve ORC-001 through ORC-016 as
applicable. Latest-head CI and Windows remain merge gates.

## Fifth review: getter-driven environment changes

Review6288720793 covers c3b0ed09 and adds C33. Reading an early environment
getter can delete or hide a later field. A snapshot from Object.keys kept that
field and copied it as undefined. Native Worker skips the removed or hidden
field. The own-field copy now uses Object.entries, which rechecks each
property's presence and enumerability during conversion.

The existing Worker grammar now varies getters that delete, hide, replace or
add a later field, with constructed histories for each mutation and a fixed
deletion regression. Both independent native and wrapped launches build fresh
environments, so the first launch cannot consume the second launch's mutation.
The trace records the later and added fields. A calibration restores a deleted
field as the string undefined. Existing prototype, shadowing, hidden-field,
symbol-getter and eval/file histories remain, with the same25 generated runs
and fixed/random campaigns. No existing model rule or check was weakened.

The extended property reports eleven failures and21 passes on unchanged
c3b0ed09. After the one-line copy repair, it and the unchanged subprocess
relation pass all87 focused tests. The full native file passes213 tests on
Arca. Both87-test instrumented baselines pass in64.0/63.9 seconds with zero
nondeterministic tests. Registered run `d5734816b9af` kills all four related
authored variants under `native launch fidelity`: dropping inherited subprocess
fields, inheriting Worker fields, reading symbol getters, and copying a deleted
Worker field. It reports zero gaps, zero unowned warnings and zero spin, idle
or work-budget cuts. Root typecheck and PR shard accounting also pass.

The final raw review total is33:32 fixed-now and C18 accepted-design. The seven
independently discovered items remain separate. The fifth review repeats its
single actionable inline item in its action list and repair prompt; those
repetitions do not add findings. The raw33 inline IDs match the final ledger.
The separate evidence snapshots above remain historical. Latest-head CI,
including Windows, remains a merge gate.
