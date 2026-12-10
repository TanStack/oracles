# Issue 387: focused runtime follow-up

The complete CLI sweep remains stopped. This follow-up inventories the current
capture setup (1,146 cases) and native preload (23 cases), then checks an explicit
pilot before committing to another large run. It does not extrapolate the pilot's
detection rate to the complete capture module. The companion JSON records exact
IDs, stable keys, selected routes, report hashes and source snapshots.

## Pilot and clusters

Run `d5ae95fb36c5` completed all 82 selected cases: 59 capture representatives
spanning named functions and distributed module positions, plus all 23 preload
cases. Its two baselines passed 17 selected tests, with no nondeterministic tests.
It used the sequential-scope property and two native value-return histories;
other transport histories were explicitly unselected. This is a partial report.

The outcome was 23 registered detections and 59 gaps: 28 unreached,
20 not distinguished, eight not observed, and three branches never taken.
The preload contributed 17 detections and six gaps; the capture representatives
contributed six detections and 53 gaps. These observations establish that copied
capture/preload source is delivered, but that native value histories alone do
not judge the full capture implementation.

The remaining work clusters by causal boundary:

- **In-process switching and recorded observations.** Native-only fixtures use
  the child runtime, so they miss the Vitest capture's hit, infection, operand,
  branch, matcher and serialization paths. Inline value operations are needed
  beside native children. Boolean-return observations alone do not cover
  arbitrary assertion values, identity/UUID normalization or profiling histories.
- **Clocks and asynchronous ownership.** The pilot lacks Date-construction,
  timer/I/O ownership, background and completed-test schedules that distinguish
  the capture's clock wrappers and attribution decisions. Existing full transport
  histories cover some launch paths; the pilot does not replace them.
- **Startup, globals and input ownership.** Distinguishing injected versus
  fallback state needs different legal states; reset/global-name, filesystem-key
  and own-output cases need actual reset/reuse continuations and input records.
- **Completion and exceptional branches.** Torn closing rows, idle test state,
  service shutdown and absent/private-host APIs require explicit controlled
  schedules. Healthy startup is not evidence for their failure branches.
- **Preload lifecycle/context handoff.** The six gaps are M7 (absent context),
  M10/M23 (registration guard/state), M13 (manifest prevalidation), and M21/M22
  (log/context forwarding). Further checks must observe the affected registration
  or receiving behavior; unchanged return values do not close them.

## Repairs and independent review

An independent Oracle Review found no confirmed delivery defect, and rebuilt a
strict hashbang CommonJS explicit-context observation through actual Node.
It did find that the scope oracle discarded telemetry. A focused run of the
three proposed omissions confirmed all three survived the old scope check:
removing infection records, branch outcome records, or exit flush registration.
The raw review ledger remains task-local under
`/tmp/issue387-runtime-focused/review-ledger.md`.

A new registered native telemetry oracle independently predicts hit/infection
sets, branch outcomes, summed calls, task attribution and fixture-budget cuts.
It executes a real selected runtime copy in Node, reads the completed log, and
compares data at that checkpoint. It generates writable/failed/restored log
locations, fresh registries, explicit/ambient/deferred contexts, default settings,
reused scopes, named/background tasks, probe membership, finite/nonfinite budgets,
and repeat counts on either side of the flush boundary. Its model treats repeated
reach records as sets; no exact append-count law is inferred.

A second independent review prompted explicit NaN, exact-budget and mid-condition
cut constructions, precise source-contract citations, and preserved primary
errors when cleanup also fails. The final ordinary telemetry oracle has 63 passing
tests. The original runtime-source oracle's 72 tests also pass. No production
defect was found by these ordinary histories.

The internal telemetry writer's two explicit false failure returns were removed.
Its only value consumer is a truthiness guard for the cut; other callers discard
the result. Implicit undefined preserves every failure path, including sticky
loss, while removing redundant private result values. The unchanged strengthened
oracle passed on the original implementation before this refactor, and all 135
telemetry/runtime-source tests pass after it. This is refactor evidence, not RED.

The transport oracle retains its original histories and adds four inline value
histories, including both condition outcomes. A first six-case recheck with the
initial two inline histories detected missing-hit and missing-infection cases;
the branch-outcome case remained unreached and motivated the explicit branches.
No gap was closed merely because a line executed.

## Design and checklist evidence

The telemetry design grammar trigger is the multi-branch model and interacting
loss/probe/budget states. Its preservation relation is native event semantics at
completion or an explicit scripted cut. Site ID identifies records; activation
predicts the returned boolean; task and log identify attribution; repeat count
and probes predict work; budget predicts a cut; log state predicts completeness.
Each part has a distinguishing continuation, such as reuse across a one-call
budget or repairing the log after its first failed append. An adjacent design
would observe the same records through a nested full CLI; the direct runtime
copy keeps the real Node/filesystem boundary with lower startup cost.

The laws come from README's native telemetry contract, child-writes' CR-19
noninterference/loss contract comment, and capture-setup's documented probe and
past-budget work contract. Expected sets and counts come only from input scripts.
Zero and exact-budget histories distinguish strict excess from premature cuts;
1023/1024/1025 repetitions test total counts across flush boundaries, without
claiming an exact batching threshold. All required regimes have constructions.

Grammar controls reconstruct the reported infection/outcome/flush omissions;
removing each axis loses its return, attribution, count, boundary or loss witness.
Sites are 1..8, repeat counts are the five declared finite choices, and budgets
include zero, one, three, 1024, Infinity, NaN and the environment default. An
unknown context mode or nonboolean activation is a nearby invalid history rejected
by the record arbitrary. No pre-existing campaign or history was reduced.

Checklist v1: ORC-001/002 use the cited contracts and independent input model;
003 separates law/model/driver/check with prose; 004 controls are above;
005 uses real selected copies and completed logs; 006 has a lost-final-count
calibration, before-check survivors and the completed 92-case report below;
007 retains seed 20261209 and random campaigns at 25 runs and one constructed base;
008/009 assign sets/counters only their observable roles; 010 preserves cleanup
failure distinctions and awaits children; 011 had no additional shared semantic
fault identified by either reviewer; 012 uses this versioned record and source
hashes; 013/015 have explicit boundary and attribution constructions; 014 receives
through actual Node and filesystem behavior; 016 uses registered properties only.

## Limits and current status

The first 96-case telemetry check was stopped after 52 terminal rows (19 detected,
24 unreached, nine survived). The replacement run `80ef27503c05` completed all
92 cases in its frozen native-runtime snapshot: 77 detected and 15 survived,
with 63 passing baseline tests and no nondeterminism. All three omissions that
survived the old scope-only check were rejected by the telemetry fidelity law.
The remaining gaps include context forwarding, initialization representation,
duplicate-record shortcuts, periodic/eager delivery and diagnostics.

A later representation cleanup removes redundant private values, cloning of
immutable caller contexts and explicit false initialization. The actual CLI
callers do not mutate supplied contexts; arbitrary mutable private inputs do
not retain the old snapshot-isolation behavior. The completed 92-case report
belongs to the earlier source, not to a full sweep of the cleaned source.

Run `53a6b2ebc9b5` checked all 23 preload cases plus the native context-manifest
forwarding case: 23 detected, one gap (preload M13 manifest prevalidation),
54 passing baseline tests, no nondeterminism. This repairs five of the six
initial preload gaps. Inline value run `0c7ac782fcd6` detected four of six
selected capture cases; state fallback and stack attribution remained gaps.
The native drivers subsequently load telemetry before inherited write tracking;
ordinary checks pass after this order correction, while the cited VM results
precede it.

The current neighboring runtime-source, telemetry and preload components pass
189 tests together after the capture refactor; typecheck, focused lint and diff
whitespace checks pass.

The new direct capture-records component passes 96 tests through a warm real
Vitest API. It models scripts independently and observes records, returns,
background sites, batch resets, value hashes and getter reads. An independent
review found and prompted repairs for function ownership, immediate verdict
checkpoints and primary-error preservation. The driver now reads the capture
inside the failing fixture test before that test finishes. Static analysis
accepts every literal ownership entry. The final strengthened component also passed all 96 tests against a scratch
reconstruction before the stateOf/beginTest ownership refactor, with the same
fixed seed; no production defect or RED is claimed.
Run `65477b164724` completed the 12 selected capture cases: all 12 were
rejected through registered laws, with 96 baseline tests passing on both runs
and zero nondeterminism. These cases cover state fallback, batch reset/state
construction, hit/infection/outcome data, array/record rendering, early verdicts
and test completion. Full changed-function key comparison remains necessary
for complete refactor evidence.
The existing `gap-report-capture` selector already selects this component on
both CI platforms and in the fast package script.

Three proposed byte-cost properties remain outside the runnable tree. Their
mixed preliminary run was stopped; none of those results is adopted-law
evidence. The native 1,024-call delivery bound and duplicate-record byte-saving
policy remain pending developer decisions. Malformed manifest behavior,
concurrent writers, clocks/async ownership, input/reuse, torn rows/shutdown and
exotic serialization remain open clusters. Complete capture-module and CLI
closure are not established. The original exhaustive campaign stays stopped.
No commit, push, VM creation or VM lifetime change was made.

## Next repair order

1. The selected capture-records check is complete: all 12 cases detected.
   Preserve this focused receiving evidence while extending the remaining
   capture families.
2. Complete changed-function key comparison for state construction and test
   initialization. The current representative check is insufficient for a
   full refactor verdict.
3. Build controlled event schedules for asynchronous ownership and clocks,
   then independent input/reuse and completion/torn-row components. Keep each
   component small enough that checking it per generated case is practical.
4. Resolve the two native delivery/cost policy questions separately from
   enforcement work. Malformed-manifest expectations also need a concrete
   contract before they become expected results.

Readiness remains unproven: the ordinary checks are green, but current-source
full mutation coverage and the refactor comparison are incomplete.

## origin/main integration, 2026-12-10

Fast-forwarded the branch to `745ae890` and restored the uncommitted work.
Resolved the paths import conflict by retaining upstream append/stat counter
helpers and this branch's Node POSIX path API. All 34 stashed untracked files
were restored byte for byte. Upstream changes to capture/check remain present.

After integration, 208 path/capture oracle tests and 23 upstream regression
tests pass, as do typecheck, focused lint, syntax and diff checks. Earlier
mutation reports above remain tied to their recorded pre-integration source
hashes; they are not a new mutation comparison against this merged baseline.
The next step remains the changed-function comparison before broader capture
families. The exhaustive sweep stays stopped.

## Refactor comparison follow-up

The merged-baseline comparison and selection/continuation repair are recorded
in [the follow-up](./issue-387-refactor-comparison.md). The expanded component
passes 108 ordinary tests, and its targeted registered check detects all six
newly covered cases plus the earlier 12 detections. A clock-initialization
outcome discrepancy and two optional metadata guards remain open; this is
not a clean full-refactor or full-module closure verdict.
