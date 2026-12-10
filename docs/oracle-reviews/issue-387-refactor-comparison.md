# Issue 387: comparison after origin/main integration

This check uses the merged `745ae890` baseline and reverses only the
`stateOf`/`beginTest` naming refactor in its before reconstruction. The reset
and hook bodies otherwise match byte for byte. No production code changed in
this follow-up. Source snapshots, site pairs and complete result rows are in
[the evidence record](./issue-387-refactor-comparison.json).

## Frozen comparison

The before check selected all 42 cases in the old initialization regions:
34 detected and eight gaps. The after check selected 43 changed-unit cases
plus the earlier 12 detections (four overlap): 51 cases, 42 detected and nine
gaps. Both reports have 96 passing baseline tests and zero nondeterminism.

Naming changes all affected stable keys. Rather than treat those keys as
removed behavior, the comparison matches 41 body sites by their complete
operator, anchor, original and replacement; duplicate anchors retain their
unchanged source order. There are two new state-construction sites, both
detected. A separate check through the existing transport oracle detects
removal of `beforeEach(beginTest)`. That registration is outside the smaller
component's named-function ownership, but the transport oracle owns it.

One matched clock case differs: before M878 was detected by the fixed-seed
array-value history, while after M879 survived. Running that same history
alone leaves the case alive on both versions. This does not establish the
cause of the difference. The original full-run detection and both isolated
survivals are retained; the refactor has no clean preservation verdict yet.

## Gap repair

The agreed gaps group into test selection, property-task continuation and
optional host metadata. The source already promises that unselected tests do
not execute and that property iterations retain their test's state and row.
The extended oracle adds independent selection and one/three-iteration axes
through real Vitest and `@fast-check/vitest`; every old construction, seed
and run budget remains. Host-generated seed suffixes stay in selection and
expected test keys.

The selection probe showed that Vitest may omit an excluded test's finish
callback. The model preserves that freedom: no row or an empty skip row is
legal, while a count, work, site or verdict attributed to that excluded test
is rejected. Non-selection histories still have exactly their original row
expectation. Missing-package and mandatory-skip-row setup failures were
oracle development errors, not production RED.

The identical strengthened component passes all 108 tests on both the before
reconstruction and current production, with the same fixed seed. Registered
run `127daf24e245` then checks the six targeted gaps plus the earlier 12
detections: **18 detected, zero gaps**, with zero nondeterminism. This partial
run selects the continuation, exclusion, assertion-verdict and array/record
hash constructions, including fixed and random-seed routes: 15 baseline
tests pass and 93 other tests are explicitly unselected. It does not replace
a complete component mutation run. All six new detections occur on fixed-seed
constructed histories under capture-record fidelity.

Independent reviewers confirmed the reconstruction, all 41 site pairs,
existing transport ownership, authority, host-label handling and the skipped
row allowed set. They independently reconstructed the three-iteration probe
history's counts, sites, outcomes, returns and excluded assertion behavior.
Additional count-reset and nonempty-excluded-row calibrations remain useful;
the actual registered mutations already reject both fault families.

## Remaining work

- Clock initialization M879: resolve the full-run versus isolated-history
  discrepancy with retained observations and controlled history order.
- Optional `task.file` guards M860/M871: current real-host histories always
  provide file metadata. Establish the supported missing-metadata boundary
  before changing production or inventing an expectation.
- Broader capture clocks, asynchronous attribution, input/reuse and
  shutdown/torn-row families remain outside this comparison. Existing native
  periodic-delivery and byte-saving policy questions are still pending.

The expanded ordinary component takes about 194 seconds on the laptop. Real
property hooks increase its cost; the partial VM check's selected baseline
runs take about 51 seconds. No fast full-module mutation sweep is claimed.
The exhaustive CLI campaign remains stopped. No dependencies were installed,
no commits or pushes were made, and no VM lifetime changed.
