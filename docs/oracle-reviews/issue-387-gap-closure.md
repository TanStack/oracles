# Issue 387: gap closure design and evidence

> Merge scope update (2026-12-10): the optional-call token refactor and its
> reentry oracle are preserved on `followup/issue-387-optional-call-tokens`,
> outside PR #441. The switch-token results below are historical evidence for
> that branch. See [the merge review](./issue-387-merge-review.md).

Historical status (2026-12-09): the user stopped the full component sweep with four cases unfinished. [The stopped-run analysis and repair plan](issue-387-stopped-sweep.md) is the current status. `a7efd600` was the December 9 integration baseline; the December 10 PR merge base is `745ae890`. The earlier run does not validate either later integrated revision.

Reviewed base: `90e8370daa922986bf88e29af86813f95d850321`. The evidence below describes the original working-tree change and its frozen run; the source and oracle hashes for the original broad frozen sweep are in [issue-387-snapshot.json](./issue-387-snapshot.json). That manifest does not identify the bytes of later targeted runs; those runs have separate evidence below.

## Preserved laws and checkpoints

The developer requested filling the reported gaps and a sweep of every CLI module judged by the fast oracle suite. The path spelling rule comes from the Windows-support decision in commit `35422e3d`: normalize separators and drive-letter case, not every component's case. Session cleanup follows #164 (`6d05f05f`): preserve another live process's session, remove ended/self sessions, and suppress removal failures so cleanup cannot publish a second ending. `writeWhole` promises old or complete-new bytes to readers, as documented in its API comment. Mutation-switch semantics follow the instrumenter's operator contract; Node loader delegation follows Node's load-hook return contract.

Strengthening histories, observations and checkpoints does not reduce those domains. The developer requested Node path APIs for containment. The helper retains its existing normalized-equality result `.` while normalization and relative-path calculation use Node's path APIs.

## Design grammar before histories

Triggers: more than three gaps in `alive` and `removeSession`, multiple path model branches, and mutable lifecycle state.

The preservation relation is named laws at each function result, each target-read during publication, and each cleanup result. Parts and witnesses:

- Relation shape (same, descendant, sibling, prefix-near-miss, different drive) distinguishes membership, not just string prefix.
- Spelling (platform, separator, drive case, component case, trailing slash/root) distinguishes normalization from containment. The spelling model uses segment relationships, not production's relative-path algorithm.
- File publication (old bytes, new bytes, partial-write checkpoint, final read) is needed to distinguish temporary-file publication from direct overwrite. The filesystem itself supplies the receiving premise: the driver performs actual prefix and complete writes and reads the actual target between them.
- Process status (running, absent, permission denied, unrelated error) decides liveness. Controlled probes never forward a signal other than zero; real probes use this process or an owned child.
- Session ownership (self or other), initial tree (missing, empty, nested), and removal failure decide the cleanup observation. No unrelated user's path or process is touched.

A table over boundary states is simpler than a mutable replica of the production helpers. Alternative considered: a full virtual filesystem/process machine. It would obscure Node's actual rename/removal semantics and duplicate state not needed by the contract. Controlled collaborators are used only where real OS failure injection is unreliable; receiving cases use the real filesystem and owned processes.

No caller-visible requirement for temporary-file cleanup after rename failure is added: atomic reader visibility alone does not promise it.

## Review and run evidence

Five original independent reviews and the sixth planning/capture review are integrated. Raw reviewer findings and dispositions are retained in `/tmp/issue387-review/ledger.md`; the full component sweep remains in progress.

The user explicitly requested Node path APIs and then the sweep across all fast-owned CLI modules. The path model keeps independent segment relationships while production delegates normalization/relative calculation to `node:path`.

### Path closure

The extended relation oracle failed 16 laws on unchanged production, including trailing/root and dot/parent normalization. Setup errors in an initial reach-encoding draft were corrected before recording this RED. Node `path.posix.relative` now performs normalization/relative calculation after the CLI's platform spelling normalization. The structural segment model passes unchanged after that repair. The import-specifier model was corrected against ECMAScript's relative-specifier requirement: a lone parent must be `./..` rather than the bare specifier `..`; production needed no change there.

The session oracle's deterministic cost law uses a real native recursive-removal control on the same tree shape. It observes metadata queries inside the builtin rather than asserting `force` arguments. This follows the adopted shortcut cost law (2026-11-12); the field-drop/boolean-flip mutants take an extra native metadata query on the receiving Node 24 host.

Full paths check: 39 operator mutants and 2 authored mutants, all 41 killed, zero gaps/unowned. Baselines: path operations 78 tests, spelling 5, session 138. `direct-target-overwrite` is rejected by `atomic publication`; `old-relative-prefix` by `path contract`. All 3 shared previously killed keys remain killed; 10 old killed keys disappeared with the Node-based rewrite. Reports: `/tmp/issue387-session-review/full-paths-final/{summary.md,results.json}`. Session raw evidence: `/tmp/issue387-session-review/ledger.md`.

### Independent review repairs

Four independent reviewers loaded Oracle Review, the checklist and glossary. Their raw reports are retained under `/tmp/issue387-review-{loader,switch,transport}/review.md` and `/tmp/issue387-session-review/ledger.md`.

- Loader metadata: an authored spread-drop implementation passed the old oracle but broke a real import with `ERR_UNKNOWN_MODULE_FORMAT`. The repaired oracle records delegated metadata and parses source tokens. Hashbang histories include LF, CRLF, CR, LS, PS and EOF; the extended law failed before the matcher repair. Final loader check: 31 operator + 2 authored mutants, all 33 killed, no gaps. Seven real native hashbang imports also pass.
- Switch: recursive receiver failure left a stale optional-call record and incorrectly suppressed a later optional-property mutation. A generated actual-source oracle failed the unchanged implementation. Per-activation tokens preserve evaluation identity through reentry/throws and through the tested lexical scopes. A derived-super neighbor also had RED before its emission guard repair. Full factory check: all 99 current mutants killed. The 157 switch tests, 33,443 existing validity/probe tests and 14 derived/super tests pass. The old validity helpers are not cited as proof of the shared runtime's optional-call behavior.
- Native cache: real cached-versus-cold histories reproduced stale selected-source/dependency, exports-map and missing-import results. Native units now decline reuse conservatively rather than claiming an incomplete resolver-input inventory is complete. Loader resolution marks are defense in depth; the parent launch boundary records uncertainty independently of child telemetry.
- Native clock/cut: a synchronous child clock could falsely earn a work-bound kill. A child cut also reentered folding before its read pointer advanced and could erase an earlier recorded behavioral verdict. Extended transport histories showed both RED; cut events are now consumed before raising the deferred cut, and native launches mark work uncertain before execution. Final receiving counts are recorded below after integration.

The combined shared subprocess oracle now has opening contract prose, separate law/model/grammar observations and bound calibrations. A resolver-driver guard records unattached telemetry write attempts instead of leaving a mutant-created `undefined.lost` file in the checkout.

Final transport receiving check: 32/32 tests pass (19 certainty histories, 7 native cache edit/restoration histories, framework checks and calibrations), plus 8/8 native regression tests. The same final certainty oracle against a copied pre-fix kit fails 17 tests; 5 pass, and the cache family was not part of that before-kit experiment. Standard and promisified process-launch APIs and workers share the pre-launch uncertainty boundary. A separate depth-80 origin-filter hypothesis was refuted experimentally; no origin filter was weakened.

The focused production self-check passes all 70 operator mutants in paths plus loader, with zero gaps or unowned sites. Combined shared subprocess oracle: 229 tests pass. The broader component sweep is a separate, full-file, unsampled run on a frozen snapshot; its results follow below. Copied harness/preload paths and native CommonJS loading remain explicit reach questions until that report establishes what was actually judged.

A fifth independent read-only path review found the older spelling property lacked bound calibration and required constructed reach. The final property retains its generated domain, seed and 200-run budget, and adds explicit source forms, separator regimes, inside/outside inputs and Windows drive-case reach. Two corruptions bind to those histories and reject changed descriptors with unchanged IDs/count and a missing contained file. Final spelling test: 31 pass. Calibration law-name binding errors in the first draft were setup errors, not product RED.

Publication payloads were widened from default ASCII strings to bounded UTF-16 code units, including constructed astral and lone-surrogate text. A trusted Node UTF-8 codec predicts the bytes read back from string publication. An authored ASCII-encoding mutation tests this dimension. Final path-family ordinary run: 250 tests pass.

The first broad VM attempt was stopped to raise concurrency from 4 to 12. A later baseline exposed a 180-second native-cache determinism allowance under self-instrumentation, while the other nine files passed. Only that operational timeout was increased to 600 seconds; histories, comparisons and run counts were unchanged. Partial/interrupted reports are not treated as the final sweep. The final snapshot also includes the fifth review's validation-only additions.

## Final targeted evidence and checklist

The final frozen targeted run (`2066ca371994`) checked three source files with four oracle files and five authored mutants. All 174 mutants were killed through reproducible registered law routes: 39 paths operators, 31 loader operators, 99 shared-switch operators and five authored defects. There were no gaps, unowned sites or production crashes in that targeted run. Its baseline ran 81 path-operation, 31 spelling, 138 session and 229 subprocess tests. Raw results: `/tmp/issue387-review/targeted-final-exact/{summary.md,results.json}`. These totals supersede the earlier intermediate path counts above; they do not establish closure for other CLI modules.

Checklist v1 outcomes below apply to the changed path, session, subprocess and transport oracles, informed by the five independent reviews and the recorded repairs. They are not an audit of every unchanged CLI oracle.

| Requirement | Outcome and evidence                                                                                                                                                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Authorities and limits identify the path spelling decision, cleanup promise, publication comment, mutation semantics and Node hook contract. Native concurrency and Windows I/O claims retain their stated limits.                                                                                                                                  |
| ORC-002     | Segment relations, owner/host tables, independent language operators, delegated metadata and cold-versus-cached comparisons supply expected results without the judged classifiers.                                                                                                                                                                 |
| ORC-003     | Opening law prose and adjacent model/grammar/driver/check explanations distinguish the responsibilities; loader prose was repaired during review.                                                                                                                                                                                                   |
| ORC-004     | Relation, spelling, Unicode, host status, ownership, tree, failure, operator and launch axes have explicit bounded domains and constructed cases. No history budget or fixed seed was removed.                                                                                                                                                      |
| ORC-005     | Actual helpers and generated instrumented source run; publication records target reads during partial writes, cleanup records retained bytes, and transport records real CLI verdicts. Copied-template/CJS source mutation reach remains open pending the broad report.                                                                             |
| ORC-006     | Bound calibrations and the five authored defects reject wrong observations/designs. The final targeted run records 174 registered law kills; timeout/setup failures are not credited.                                                                                                                                                               |
| ORC-007     | Generated properties retain fixed and random campaigns and direct replay through oracleProperty; bounded transport histories are enumerated rather than claimed as generated coverage.                                                                                                                                                              |
| ORC-008     | Path/session models use input relations and boundary tables rather than a mutable filesystem replica. Transport distinguishes source edit/restoration and verdict/cut order because later cache results and preserved verdicts distinguish them.                                                                                                    |
| ORC-009     | Plans name relation, owner, host status and tree shape; publication observations are target bytes/errors, and transport observations are CLI results. These are mapped beside the drivers.                                                                                                                                                          |
| ORC-010     | Drivers restore patches and release owned children/trees in finally. Cut consumption advances its cursor before raising the deferred cut, preserving the earlier law verdict.                                                                                                                                                                       |
| ORC-011     | The concrete shared-semantics challenges have independent formulations: segment relationships versus Node relative, trusted UTF-8 codec versus publication encoding, syntax parsing/real imports versus loader source insertion, and cold runs versus cache reuse. No additional unresolved shared-fault hypothesis was established by the reviews. |
| ORC-012     | This versioned record names the reviewed base, repaired boundaries, witnesses, rejected designs and remaining sweep uncertainty. Full-snapshot hashes and broad totals are recorded separately when that run completes. No whole-CLI closure is claimed.                                                                                            |
| ORC-013     | Same/descendant/prefix-near-miss and normalization neighbors distinguish containment; partial writes distinguish atomic publication; verdict-before-cut and edited/restored inputs distinguish transport/caching boundaries.                                                                                                                        |
| ORC-014     | Real filesystem partial writes and owned live/exited children receive controlled premises. Eight native tests cover actual imports/workers. Actual Windows I/O remains a CI receiving boundary; controlled platform tests do not establish it.                                                                                                      |
| ORC-015     | Changed generated properties declare constructed reach. The fifth review's spelling reach deficiency was repaired with source-form, separator, containment and drive-case constructions.                                                                                                                                                            |
| ORC-016     | Changed oracle files use shared law/model/driver/check campaigns and their calibrations. Ordinary native regressions remain in the separate .test.ts file.                                                                                                                                                                                          |

Final integration checks: repository typecheck, lint without fixes, CI path classification and git diff whitespace checks pass. No pnpm installation override was needed. The slow main end-to-end oracle was not run.

### Broad-run planning repair

The frozen `fast-complete` attempt passed all ten owner files (34,501 tests) in its first baseline, then spent more than eight minutes building its reach index with approximately 12 GB resident memory. A sixth independent reviewer identified quadratic copying in `classify.mjs#baselineOf`: each hit rebuilt the site's complete array. A site reached by k tests copied k(k−1)/2 earlier entries. A scratch comparison of a fresh per-site accumulator preserves the complete returned structure, Map and array order, repeated hits, background/failing/nondeterministic rows and input immutability. This is a behavior-preserving representation refactor; the adopted classification laws and oracle histories remain unchanged. The supervisor was interrupted with SIGINT (exit 130). That attempt is not a completed mutation sweep. Before/after oracle and mutant evidence and the replacement run follow when complete.

The sixth review's refactor verification is complete: strengthened classification oracle 300/300 on both old and new code, fixed seed 20261105 retained; 2,000 additional complete-output comparisons pass at seed 20261207. Focused old/new mutation reports are 28/41 and 31/44 kills respectively, both with 13 gaps. All 25 killed keys among the 38 shared keys remain killed; all six new accumulator keys are killed; three old accumulator keys disappeared. The 13 unchanged neighboring gaps remain open (including missing optional-read distinctions and return-shape errors escaping later driver operations); this is not function-wide closure. Raw comparison and reports: `/tmp/issue387-planning-review/{comparison.json,old-strengthened-gap,new-gap}`. Lint and format pass. The replacement full run is `fast-linear`, with the same 12 contexts and complete source/oracle set, using a 32 GB heap allowance.

### Broad-run capture repair

The `fast-linear` attempt passed its first baseline but failed in selection validation with exit 3: `captureLines` called `readFileSync(..., 'utf8')` on a capture larger than Node's maximum string. The retained file is 551,155,134 bytes. This is a CLI failure, not an oracle failure or mutation kill; no complete mutation totals exist for this attempt. Error and stream logs are retained locally under `/tmp/issue387-review/full-fast-linear-failed/`.

The reader is now extracted into `capture-lines.mjs`. It reads bounded chunks, retains a byte cursor, decoder and unfinished row between watchdog polls, and closes its descriptor on each iterator exit. Final/early-verdict scans use a fresh reader, preserving the complete capture independently of polling progress. Complete nonempty newline records stay ordered; partial reads retain unfinished bytes, while strict finished reads reject a fragment. Strict errors may occur before or after a complete prefix is yielded, preserving the contract's freedom. The helper is included in code identity and the component self-check source set; its oracle runs in the lightweight Linux and Windows filters.

The component oracle uses independently accumulated bytes and Buffer UTF-8 decoding, generated raw-byte appends, empty polls, short chunks, early iterator returns and strict/partial reads. It observes returned rows, errors, bytes read, maximum native request and live descriptors at each checkpoint. The old whole-file adapter has 16 bounded-read law failures (plus two calibrations blocked by that dirty baseline); an initial trace-projection setup error was corrected before recording that RED. Final result: 49/49 tests and all 33 operator plus two authored mutants killed, zero gaps/unowned. Authored rivals discard pending row/UTF-8 state and advance by buffer capacity instead of actual bytes read. Evidence: `/tmp/issue387-capture-review/{review.md,gap-final/summary.md,gap-final/results.json}`.

A real receiving scan of the failed 551 MB capture returns exactly the independent Python streaming result: 56,142 records; ordered-line SHA-256 `65db6829cab268fff32a144f50a975c8d23ce602472aed1da197b75e12eba4d2`; largest record 5,034,551 bytes; no unfinished fragment. Native regressions pass 8/8. Native certainty integration passes 22 tests (the separate cache family was not selected). The original targeted mutation suite was repeated after integration: run `d34c48871143`, 174/174 killed, zero gaps/unowned.

Parent independent review rebuilt the fragmented globe-character and early-return/no-append observations, traced bytes through the driver and per-read checks, and confirmed final scans have an independent cursor. All checklist v1 outcomes for this bounded repair are recorded in the sixth review's capture addendum; the relevant authorities, independent byte model, generated domains, observations, calibrations, fixed/random budgets, distinct cursor continuations, cleanup, receiving witness and constructed reach are described above. No existing law or history budget was weakened. Append-only files are claimed; replacement/truncation, reentrant cursor reads and native-error recovery remain outside the tested combinations. No whole-CLI closure follows from the helper's zero-gap result.

The next full snapshot (`fast-streamed`) contains 15 selected modules: 5,356 sites, 4,718 component-owned and 638 unowned. It uses all 11 component oracle files, no sampling or diff filter, and 12 contexts. The new 49-test reader oracle makes the baseline 34,550 tests. These are inventory counts; final results follow when the run completes.

### Capture addendum: checklist v1 outcomes

| Requirement | Outcome for the capture repair                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Issue #83 framing and the adopted deterministic shortcut-cost rule supply authority; append-only, native-error and allocation limits are explicit.         |
| ORC-002     | Byte accumulation and Buffer decoding independently predict StringDecoder/chunk-loop results.                                                              |
| ORC-003     | Opening prose and adjacent mechanics identify framing, histories, model, driver, observations and checks.                                                  |
| ORC-004     | Raw bytes, appends, empty polls, chunk sizes, early returns and strict EOF vary independently within stated bounds; no prior domain shrank.                |
| ORC-005     | The real helper reads real files; every iterator return records rows, errors, byte counts, request bounds and descriptor count.                            |
| ORC-006     | Dropped-row, repeated-IO and invalid-zero calibrations pass; all 35 source/authored mutants are killed through registered laws.                            |
| ORC-007     | Fixed seed 20261207 and random campaigns use the same 100-run grammar and direct replay.                                                                   |
| ORC-008     | Pending bytes, consumed rows and decoder state have distinguishing append/early-return continuations; the model retains only bytes and consumed-row count. |
| ORC-009     | Append, cursor read, fresh scan, row fragment and chunk bound map directly to helper operations.                                                           |
| ORC-010     | Iterator finally closes descriptors; the driver restores wrappers and removes owned files, including after recorded failures.                              |
| ORC-011     | Buffer decoding and the independent large-file Python digest differ structurally from the production stream reader.                                        |
| ORC-012     | The reviewed base, source/oracle hashes, RED/GREEN, rejected designs, receiving evidence and remaining combinations are versioned here.                    |
| ORC-013     | Incomplete/completed UTF-8, partial/strict fragments, empty/nonempty rows and early-return/no-append continuations distinguish the boundaries.             |
| ORC-014     | Real native reads supply the controlled premises; the 551 MB original capture is the large-file receiving witness.                                         |
| ORC-015     | Constructed framing and constructor-bound states are declared and reached on fixed and random campaigns.                                                   |
| ORC-016     | The new oracle contains shared campaigns and bound calibrations, with no ordinary example tests.                                                           |

No checklist requirement is dismissed as inapplicable for this repair. The generated domains and host limits constrain what its passing evidence establishes, without closing gaps by declaration.

### Focused analysis termination owner

The `fast-streamed` run completed both 34,550-test baselines with zero nondeterministic tests, then progressed too slowly through deliberate nontermination. A root-guard mutant, `analysis.mjs:M46`, repeats ancestor lookups forever when no lockfile exists. Its dispatch-owner call budget was 402,056,300 and its static-owner budget 4,284,774,800, reflecting the largest complete test in each owner file. The capture alone did not establish whether the live stall preceded test execution. No numeric filesystem-read bound was adopted and no elapsed-time cut was counted as a kill.

A focused analysis oracle now generates small dependency-free packages, missing or present lockfiles, package/ancestor placement, depth 0..3 and varying return values. Its independent declaration model checks the exact owner identities of the selected function and absence of ownership for a spare function, plus the source-result shape and declaration entry. The driver uses the full analyze entry point, records structured errors, restores its stable membership provider and removes its owned tree even after setup errors. It adds no I/O or wall-time cap. Existing semantic and bounded-work laws apply unchanged; the original owners, seeds, histories and budgets remain intact.

The scratch candidate passed 21 tests and reproducibly killed M46 through the registered fixed-seed no-lockfile route under all 15 instrumented source modules (about 12 seconds, unclocked spin). Eleven neighboring lockfile mutants produced three kills and eight open gaps; those gaps remain open. The repaired candidate and unchanged dispatch oracle then ran together: both 53-test baselines passed with zero nondeterminism, M46 was killed in 11.886 seconds by bounded work, and the dispatch mutant copy was explicitly skipped after that kill. Raw captured rows confirm the unclocked spin and skip. Reports: `/tmp/issue387-review/termination-probe/registered/{m46-combined,ancestor-neighbors}`.

Parent review strengthened the ownership observation from booleans to exact normalized owner identities. The integrated 21-test property passes; a fresh M46 self-check with all 15 sources again records one registered kill and zero gaps (run `d08b9d71cb0d`, explicitly partial). Model independence, controlled membership and its scope, fixed/random budgets, constructed missing/found/depth states, bound calibration, cleanup and neighboring gaps were reviewed. No production code changed for this repair. The new owner sorts before the existing static owners, allowing its earlier kill to prevent their expensive mutant copies.

The old full run was stopped through its supervisor with SIGINT (exit 130) to integrate this proven owner. Its terminal ledger contains only 16 results: 14 killed, one crash (`analysis.mjs:M51`) and one survivor (`M34`, not-distinguished). These are incomplete observations, not full-sweep totals. Logs and the partial ledger are retained under `/tmp/issue387-review/full-fast-streamed-interrupted/`.

The background review agent was stopped by an automatic content filter reporting possible cybersecurity risk. The parent continued directly from saved artifacts without retrying that delegation. The replacement `fast-ancestry` run has the same complete 15-source, 5,356-site scope and 12 contexts, now with 12 component owner files and a 34,571-test baseline. It has no sampling or diff filter. Final broad totals remain pending.

### Analysis-owner addendum: checklist v1 outcomes

| Requirement | Outcome for the focused owner                                                                                                                                                                      |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Existing analysis/ownership totality and optional-lockfile contracts supply authority. Controlled membership and the small source grammar are explicit limits; no numeric I/O guarantee was added. |
| ORC-002     | Expected owner identities follow the literal declaration, independently of TypeScript's graph and the production ancestry loop.                                                                    |
| ORC-003     | Opening prose and adjacent model, grammar, driver, observation and check explain the responsibilities and the separate framework work cut.                                                         |
| ORC-004     | Depth 0..3, placement, presence, format and return data vary; absent/package/ancestor and depth boundary histories are constructed. Existing histories were preserved.                             |
| ORC-005     | The real analyze entry point runs. Exact normalized owner identities, source-result presence/type, declaration presence and structured errors reach the analysis checkpoint.                       |
| ORC-006     | A bound missing-owner calibration rejects a wrong result. M46 has reproducible registered bounded-work kills, including the combined-owner run; probe safety cuts are not credited.                |
| ORC-007     | Fixed seed 20261208 and random campaigns use the same generated histories and 100-run budget with direct replay.                                                                                   |
| ORC-008     | Not triggered: no stateful model was introduced or changed. Expected declaration ownership is a pure constant over this grammar.                                                                   |
| ORC-009     | Chosen/spare function ownership, source-result entry and owner declaration map directly to observed analysis data.                                                                                 |
| ORC-010     | Outer cleanup covers fixture setup; the membership wrapper is restored and the owned tree removed on every completed or failed invocation.                                                         |
| ORC-011     | Not triggered by an additional shared-fault hypothesis: the declaration model does not reproduce the production graph or loop. Extraction probes are explicitly not oracle kills.                  |
| ORC-012     | Base and source hashes, exact run IDs, before/after observations, combined-owner skip evidence, neighboring gaps and remaining scope are versioned in this record.                                 |
| ORC-013     | Missing lockfiles reach the root-termination premise; present package/ancestor lockfiles are neighboring legal cases. M46 and M48 distinguish the missing-root behavior.                           |
| ORC-014     | The claim is restricted to stable controlled membership, with real source reads, compiler and path operations. No new real-host lockfile-discovery or native-I/O cost coverage is claimed.         |
| ORC-015     | Missing, package/ancestor placement and zero/nested depth states are constructed and reached in fixed and random campaigns.                                                                        |
| ORC-016     | The new file contains one shared law campaign and its bound calibration; no standalone example tests were added.                                                                                   |

The eight neighboring gaps remain open. The new focused owner strengthens enforcement; it does not establish complete analysis-module closure.

Subsequent fixes derived from the still-running frozen sweep are recorded in [issue-387-followup.md](issue-387-followup.md), with separate hashes and per-key evidence. The frozen snapshot above remains the identity of the full sweep; the follow-up is a partial validation of two changed oracle files.
