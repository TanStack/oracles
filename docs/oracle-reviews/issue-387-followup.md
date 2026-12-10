# Issue 387: fixes from the running component sweep

The 2026-12-08 follow-up repairs two oracle drivers. Production remains unchanged. The full `fast-ancestry` sweep continues against the original hashes in `issue-387-snapshot.json`; its findings must not be presented as a sweep of these repaired oracles. `issue-387-followup-snapshot.json` records the two changed hashes and every targeted before/after result against base `90e8370daa922986bf88e29af86813f95d850321`.

## Classification and report errors

The completed portion of the frozen sweep reported 146 crashes in `classify.mjs` and `report.mjs`. Most production calls escaped the oracle driver when they threw. Other calls returned malformed values that caused a later driver exception or an undeclared reach state. Neither was a registered law failure.

The driver now tags errors at synchronous production call boundaries and records them for the existing completion check. It verifies the required data shape before deriving reach or report observations. Oracle helper errors remain untagged and escape; the repair does not turn arbitrary driver errors into detections. The independent outcome model and existing comparisons continue to judge successful results. No production behavior or allowed outcome was changed.

The first targeted pass removed 117 of those crashes through reproducible law failures. A second pass, including malformed-result handling, left three detections confined to the random campaign. Those cases exposed a missing constructed family: authored copies with indeterminate cuts.

Four constructed histories now exercise authored clock-sensitive count cuts, flaky-test idle cuts, failing-law idle cuts beside passing laws, and clocked idle cuts that still judge. `authored indeterminate` moves from measured to required reach. The original fixed seed, generated budget of 300, existing histories, and random campaign are retained.

The excluded idle histories also exposed an oracle-model defect. The adopted C 2026-11-24 rule excludes every cut by an excluded test, including no progress. The old model applied this only to count cuts, and the driver's synthetic built-in records omitted the real test key. The driver now supplies that key; the independent plan model applies exclusion to both cut causes and both operator/authored classifications. A direct receiving probe of `judgeAuthored` on the same keyed idle-cut record returns a reproducible no-progress verdict without exclusion and `survived/indeterminate` with exclusion. The new histories failed before this correction; unchanged production passes after it.

The design-grammar trigger fired for the model correction. Preservation is the adopted exclusion law, rather than the old mistaken model. The parts retain separate jobs: cause selects the diagnostic; exclusion decides whether a test can judge; clock sensitivity disqualifies count cuts; owner and route decide who judges; authored/operator decides available observations. An unexcluded clocked idle cut still judges, distinguishing exclusion from clock sensitivity. No model state or grammar range was added.

Final targeted run `3e0b7f2441a4` instruments all 15 production modules and selects the 146 former crashes plus 12 controls previously detected on the classification oracle's fixed-seed route. Both 313-test baselines pass, with zero nondeterministic tests. All 158 cases are detected on reproducible registered routes: 144 under completion and 14 under existing classification, message, ordering, or report laws. This is a partial check, not complete classification/report closure.

## Stable diagnostic observations

The three completed framework errors were `analysis.mjs:M157`, `analysis.mjs:M158`, and `args.mjs:M213`. Analysis refusals retained the random scratch-package directory. Default-output normalization matched only a complete valid timestamp/nonce pair, so removing the timestamp exposed the remaining random nonce to the repeatability comparison.

The analysis observation replaces the scratch directory with `<package>`, preserving the distinction between relative text and an absolute package spelling. Output normalization replaces the varying timestamp and nonce separately. A malformed component remains visible; only the complete valid shape becomes the existing `<default out>` token. Causes, directives, and surrounding text remain observed.

Focused scratch runs reproduce a determinism failure with each of the three original changes and pass the same determinism test with the repaired driver. A separate probe executes the real normalization callback over 64 varying values for each of four name shapes (valid, missing timestamp, missing nonce, wrong literal). Each shape normalizes consistently, all four remain distinct, and different causes remain distinct. These probes establish repeatability and observation fidelity within those families. They do not establish registered rejection of the three changes, so their behavioral gaps remain open.

## Validation and limits

- The two affected oracle files pass 531 tests: 218 static and 313 classification tests. Fixed and random campaigns, constructed reach, determinism, and calibrations run through their existing properties.
- The completion calibration rejects a production-error observation. The targeted check rejects real throwing and malformed-return changes. The 12 fixed-route controls remain detected.
- Both changed files pass ESLint and Prettier. No TypeScript files, production files, installation overrides, or lockfiles changed in this follow-up.
- Raw reports and logs are retained under `/tmp/issue387-followup/`; the lossless local ledger is `ledger.md`. The final report is `evidence-v4/classify-errors/`, and exact stable keys/outcomes are versioned in the companion JSON.
- The full sweep is still incomplete. The remaining analysis crash, unreached and undistinguished cases, unowned warnings, native copied-template instrumentation question, and other randomized-only findings remain open. The separate slow end-to-end oracle was not run.

## Self-review against checklist v1

This is a self-review; no new independent reviewer is claimed.

| Requirement | Outcome                                                                                                                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Existing classification/completion/report and excluded-cut authorities retained; no new product law. Probe and partial-run limits are explicit.                                                                |
| ORC-002     | Expected outcomes still come from plans. Exclusion uses the adopted rule; no production classifier is imported into the model. Shape validation only enables safe observation of returned data.                |
| ORC-003     | Opening and adjacent prose explain production errors, malformed returns, cut exclusion, and observations.                                                                                                      |
| ORC-004     | Existing grammar and budgets retained. New histories reconstruct existing clock, exclusion, owner, and authored dimensions; malformed inputs are deliberate production results rather than filtered histories. |
| ORC-005     | Real classification/report functions run; production failures reach the completion check before downstream derivation. Diagnostic normalization preserves malformed shape and cause distinctions.              |
| ORC-006     | Bound completion calibration and 158 registered detections pass. The three diagnostic probes are not credited as registered detections.                                                                        |
| ORC-007     | Existing fixed seed and random campaign share the unchanged 300-run budget and direct replay. Static campaign settings remain unchanged.                                                                       |
| ORC-008     | No model state changed. Cut cause, exclusion, and clock sensitivity retain distinct predictions, witnessed by adjacent constructed histories.                                                                  |
| ORC-009     | Production result, authored copy, excluded test, cut, and checkpoint keep their existing meanings. Production-error is explicitly a driver observation.                                                        |
| ORC-010     | Only tagged production-call failures become observations; unrelated helper errors escape. No new processes or persistent resources are created by the repaired drivers. Existing fixture cleanup is retained.  |
| ORC-011     | The direct keyed-record probe independently tests the exclusion premise that the old model and synthetic records missed.                                                                                       |
| ORC-012     | This record and the companion JSON preserve hashes, all 158 keys, before/after classifications, evidence, and remaining gaps.                                                                                  |
| ORC-013     | Excluded and unexcluded idle cuts, clock-sensitive count cuts, and clocked idle cuts distinguish the adopted boundaries.                                                                                       |
| ORC-014     | The real keyed-record receiving probe confirms the excluded-idle premise. This does not establish the complete native process/capture handoff.                                                                 |
| ORC-015     | Authored indeterminate is required and reached by constructed histories in both campaigns. No prior reach obligation was removed.                                                                              |
| ORC-016     | All checked-in tests remain registered law campaigns and calibrations; exploratory scripts remain outside oracle files.                                                                                        |
