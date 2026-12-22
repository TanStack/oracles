# Public inventory and history coverage

## Cooperative map cancellation, 22 December 2026

Kyle Mathews (GitHub KyleAMathews) approved cooperative cancellation after the
explanation of real event-loop yields and indivisible synchronous work. The
production checkpoint is `a003ebf9`. The command yields between scan steps and
before publication. A stop captured at a yield exits with the existing signal
status and no inventory. A synchronous scan step, including TypeScript program
creation or analysis of one file, may delay reaching a yield. No elapsed-time
bound or immediate-preemption guarantee is added.

The extended CLI owner preserves every loading and stop-file history and adds
six scan histories: normal completion, SIGINT and SIGTERM, each with text or
JSON output. A preload marks the actual source read and queues the Node signal
event from that read. On unchanged production, all four scan-stop histories
publish output: 4/6 of this finite scan source, or 4/18 of the complete command
source. Run `2117a04b5258` fails exactly those four of 31 test units. Repaired
run `91dbd35be13a` passes all 31. The authored `microtask-only` change replaces
the real event-loop yield with `Promise.resolve()` and is rejected by the map
command law in run `c0200f42f79b`.

One synchronous scan iterator now supplies both the existing `mapPackage`
callers and the asynchronous CLI. Synchronous callers drain it directly; the
CLI gives Node a `setImmediate` turn between steps. Compiler work and returned
inventories remain shared. The moved compiler body has an explicit owner in
addition to every existing owner. Text and selection drivers await the command
and retain their complete previous observations. The approved mapper work
ratio remains 1.

Native receiving probes on macOS and Linux deliver real SIGINT/SIGTERM from
the actual entry read. They observe exits 130/143 and no inventory. Their
no-signal neighbors read the same source and publish normally with exit 0.
The controlled event histories remain the Windows signal evidence; no native
Windows SIGTERM-delivery claim is made.

The design-grammar trigger fires because this boundary already has more than
five laws and the CLI observation adds a source-read premise. The parts are
that read, a queued stop, scan steps, an event-loop opportunity and publication.
The preservation relation keeps inventory values, source non-execution,
loading cancellation, text/JSON formats, existing signal codes and synchronous
callers. The model predicts public results and the source-read premise from
inputs, without inspecting the iterator. The declared finite source reaches
complete in four histories, SIGINT in eight, SIGTERM in six, stop-file in two
and scan in six. All previous histories and calibrations remain.

The existing checklist account extends ORC-001/003 with the approved
cooperative promise and its synchronous-step limit, ORC-004/013/015 with the
six scan histories and passing neighbors, and ORC-005/014 with the marked read
and native receiving probes. ORC-006 separates unchanged-code RED, repaired
GREEN and the authored microtask defect. ORC-002/008/009 retain the independent
result model and glossary terms. ORC-007 uses finite enumeration for this
extension. ORC-010 releases native children and temporary fixtures. ORC-011
uses native delivery as the receiving formulation, rather than only synthetic
Node events. ORC-012 records the exact checkpoints and runs here; ORC-016
retains law-only oracle files.

| Checkpoint and selection                                   | Result                                                                                                                                                      |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a003ebf9`, twenty changed CLI sources, run `c75d494ffbac` | All 915 tests pass. 1115 mutants: 1016 law kills, 99 scoped warnings and zero gaps. Six keys have budget cuts: four already killed and two module warnings. |
| Same production, Windows run `41e52168d4f6`                | All 915 tests pass under Node 24.8.0 ARM64, CRLF source and an actual 8.3 temp root.                                                                        |
| Cooperative-yield challenge, run `c0200f42f79b`            | The microtask-only defect fails the map command law.                                                                                                        |

All 887 exact shared previously killed keys remain killed. After explicitly
mapping the moved compiler body's `mapPackage` function name to
`mapPackageSteps`, all 109 comparable relocated keys also remain killed.
Those sets are disjoint. Keys whose expression changed are judged by the
new check, rather than counted as exact shared keys. The warning set remains
56 check-orchestration, fifteen analysis-worker, eleven daemon, ten entry and
seven capture sites. The two module budget warnings remain `inTest` and
`clocked`; the existing separate background-site owner rejects `inTest` in
run `d1ac132c28fd`. Full surrounding orchestration mutation coverage remains
unproven. These scoped reports are not summed as distinct keys.

Build, changed-file lint, configured workspace typecheck, CI path classification
and the package file list pass. The package contains no task scratch files.
The installed consumer retains eleven ordinary histories and the same seven
mutant verdicts with coverage on and off. The Windows VM was shut down after
its results were collected.

The two daemon findings remain deferred under the recorded maintainer scope
decision. Cooperative cancellation resolves the separate standalone map choice.
The final audit retains 89 leaves: 65 fixed-now, thirteen duplicates, eight
accepted-design, one stale and two agreed deferrals. There is no pending law
question in this scope. CI is reported separately for the published head.

## Scope decision, 22 December 2026

Kyle Mathews (GitHub KyleAMathews) deferred the remaining daemon findings
because he plans to remove daemon support. PR #482 does not implement framed
replies or change the daemon queue. The oversized aggregate-reply defect and
non-draining receiver dependency below remain recorded, not repaired. Their
risks apply to daemon-backed checks; cold checks do not use that transfer.
Kyle owns the planned removal. Reopen these findings if daemon support is
retained or daemon work is requested again. Existing completed repairs remain.

The audit now retains 89 leaves: 64 fixed-now, thirteen duplicates, eight
accepted-design, one stale, one design-decision and two agreed deferrals.
The independent native map cancellation proposal remains unapproved. Earlier
sections retain their original decisions and evidence as historical checkpoints.
All 38 CI checks passed for published head `443b5497`; later local commits are
not covered by that result.

## Follow-up review decisions, 21 December 2026

CodeRabbit review `6452811733` covers `443b5497`. The diagnostic-check repair
is `973c5675`; the daemon protocol is unchanged. The earlier measurements below
remain tied to their original commits.

An authored defect that erases both conflict-refusal strings survives the
original artifact check. The repaired driver retains the public cause and
corrective directive, and the check requires the conflicting entry and an
alternative path. All 247 artifact tests pass. The defect then fails its
intended law in run `b91ca0872328`. The affected helper check
`ad96fd45eba5` retains all 55 previous law kills, eleven scoped daemon warnings
and zero gaps over 66 mutations. Windows Node 24.8.0 ARM64 also passes all
247 tests with CRLF source and an actual 8.3 temp root (run
`966b205a2fdd`). No earlier history or ownership is removed.

A separate Arca probe executes the exact daemon reply function with native
Promise and JSON primitives. Two actual files of 268436482 and 268436468 bytes
write successfully. Their combined reply rejects with `RangeError: Invalid
string length` before calling the connection's `end`, under the native
536870888-character string bound. This confirms an open representation defect
at the reply boundary; it is not a full large-package oracle campaign.
A task-local bounded-frame prototype preserves both complete report strings
and an astral/combining payload exactly, in 8201 frames with a maximum encoded
frame of 120176 bytes. The internal wire-protocol change awaits review before
production changes.

The same production reply function, given a controlled real Writable whose
callback is held, also holds its queued continuation until that callback is
released. This proves the component dependency. It does not claim a native
arbitrary-client receiving run. Releasing the daemon queue at computation
completion, rather than delivery completion, needs a decision about that
checkpoint and graceful stop. The existing silent-daemon cold fallback is
separate and remains unchanged.

A native macOS immutable-file probe reproduces `EPERM` for removal of
`coverage.json`, while a neighboring path remains writable. Ordinary and
ending publication leave the earlier report. The artifact law already limits
its claim to successful filesystem operations and retains best-effort ending
behavior for permission failures. No new permission fallback or stale-evidence
rule is adopted. The fixture's flag and files are cleaned after the probe.

The loss audit retains 89 leaves: 64 fixed-now, thirteen duplicates, eight
accepted-design, one stale, two design-decisions and one confirmed-open.
The open items are the oversized-reply repair choice, queue completion and
native synchronous map cancellation. CI status alone cannot close them.

## Daemon ownership and text fidelity, 21 December 2026

CodeRabbit review `6452161836` covered `06e39487`. The ownership and
filesystem repairs are at `348ff868`; the UTF-8 repair is at `2fc6d6dd`.
`28d2fd08` changes only the transport calibration's representation. Earlier
sections retain their original selections and measurements.

A real daemon probe held its producer immediately before final store flush,
stopped the claiming client through its existing stop-file path, and completed
a cold successor in the same directory. Before repair, the late producer
could publish after ownership ended. The producer now collects serialized
artifacts without a directory; only the client holding the output claim writes
them. The session also checks caller liveness after the store flush. A later
request receives coverage, and its identical warm request reuses one unit while
preserving the build identity and complete history evidence.

A directory named `coverage.json` previously prevented an ordinary check and
its ending writer from replacing earlier reports. File-only cleanup now
preserves user directory contents. Ordinary mode completes normally; requesting
coverage at that path produces an actionable refusal. An arbitrary non-Refusal
object with `reportless: true` previously bypassed the output claim but still
wrote internal-error files. Only a reportless `Refusal` can now waive the claim.
The extended artifact owner failed 17/118 tests on unchanged behavior, including
calibration clean premises, before these three repairs.

The new relay exposed a separate text-fidelity defect. Concatenating Buffer
chunks decoded each chunk separately, replacing a UTF-8 scalar divided between
chunks. A real daemon reply with three long astral-character checkpoint labels
contained replacement characters. Both socket endpoints now use Node's stream
UTF-8 decoder. The owning model predicts the original JSON text and connection
identity, without implementing a decoder. The driver waits for flowing mode
before writing two byte chunks. It enumerates every byte split of six ASCII,
accented, astral and combining payloads. All ten inside-scalar histories failed
before repair: 10/109 histories in this finite source. The twelve whole-message
and 87 between-scalar histories are passing neighbors. The complete artifact
file failed 10/246 tests before the decoder change, then passed all 246.

| Checkpoint and selection                                        | Result                                                                                                                                                                                       |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `348ff868`, twenty changed CLI sources, run `0dfd0ca34bcc`      | All 796 tests pass. 1098 mutants: 1003 law kills, 95 scoped warnings, zero gaps. Four keys have budget cuts, two already killed and two module warnings.                                     |
| `2fc6d6dd`, twenty changed CLI sources, run `e2e435ea9d70`      | All 908 tests pass. 1104 mutants: 1005 law kills, 99 scoped warnings and zero gaps. Five keys have budget cuts: three already killed and two module warnings.                                |
| `2fc6d6dd`, four artifact/transport sources, run `481a7891b88c` | All 246 tests pass. 66 mutants: 55 law kills, eleven scoped daemon-wiring warnings and zero gaps. Both decoder-helper mutations fail exact text.                                             |
| `28d2fd08`, five authored challenges, run `2a6a89d50fca`        | All five fail their intended laws: foreign reportless flag, directory cleanup, producer publication, dropped relay coverage and raw UTF-8 chunk decoding.                                    |
| Windows `28d2fd08`, run `e7313185b31b`                          | All 246 artifact tests pass under Node 24.8.0 ARM64, CRLF source and an actual 8.3 temp root. Real ownership, directory, caller-close, daemon successor, Unicode and warm-reuse probes pass. |

All 1003 shared previously killed keys from run `0dfd0ca34bcc` remain
killed in `e2e435ea9d70`. All 53 shared helper kills remain killed in
`481a7891b88c`. These selections overlap and are not summed as distinct keys.
The final broad warning set is 56 check-orchestration, fifteen analysis-worker,
eleven daemon, ten entry and seven capture sites. The two module budget warnings
are still `inTest` and `clocked`; the separate existing background-site owner
rejects `inTest` in run `d1ac132c28fd`. These are scoped warnings, not proof of
global non-ownership. Complete surrounding orchestration mutation coverage
remains unproven. The completed review audit retains 85 leaves: 63 fixed-now,
thirteen duplicates, seven accepted-design, one stale and one design-decision.

The macOS and Windows native receiving probes both retain the successor's exact
result bytes, publish no stopped producer's coverage, preserve user directory
data, receive all three Unicode labels exactly, and retain that evidence during
warm reuse. The installed consumer still retains eleven ordinary histories and
the same seven mutant verdicts with coverage on and off. The package file list
contains the command dispatcher, coverage cleanup, report artifacts and daemon
modules. Build, changed-file lint, configured workspace typecheck and CI path
classification pass. An additional `checkJs` assay reports 149 diagnostics in
the existing JavaScript surface and none in the added transport property. This
record does not claim whole-CLI JavaScript type safety.

The existing claim and same-invocation laws are strengthened, without a new
threshold or a changed file format. Artifact ownership has more than five laws,
so its design-grammar parts distinguish the error class, claim, file kind,
producer, owning publisher, candidate, completion, caller close and successor.
Each part changes a promised observation. The allowed result/summary write
orders remain unchanged. The text extension adds one stateless identity relation
and leaves the artifact model unchanged. No earlier history, owner or check is
removed.

ORC-001/002 reuse the adopted output ownership, completed-report and
incremental-equals-cold promises with independent presence and identity models.
ORC-003 keeps their laws, limits and mechanics beside the properties.
ORC-004/013/015 cover claim availability, reportless error classes, filesystem
entry kinds, detached/local publication and every finite byte split, including
nearby passing histories. Invalid UTF-8 and multiple request frames are outside
the one-line valid-JSON transport. ORC-005/014 pair direct component observations
with native daemon and Windows receiving probes. ORC-006 separates owning RED,
helper mutations, authored defects and repaired GREEN. ORC-007 uses bounded
enumeration here, so no random-campaign claim is made. ORC-008/009 retain only
distinctions visible at publication or receipt and use the glossary terms.
ORC-010 releases streams, restores filesystem collaborators and stops the
fixture daemons. ORC-011's independent relation is original text equals received
text, rather than agreement between two decoders. ORC-012 records these exact
commits, selections, outcomes and limits. ORC-016 retains law-only oracle files.
The existing cumulative copy budget per mutant is unchanged.

One law decision remains outside these repairs. The actual synchronous mapper
can receive native SIGTERM during its entry read, then print inventory and exit
0 because JavaScript signal callbacks cannot run until the event loop turns.
The current map law explicitly excludes OS delivery and synchronous preemption.
A candidate that removes both active and early signal handlers before the scan
terminates with SIGTERM and prints no inventory. That extension is proposed,
not adopted. Import-time captured-stop behavior remains unchanged. No new
per-file time budget is part of this work.

## Artifact ownership and publication, 21 December 2026

CodeRabbit review `6451786237` covered `c3c34204`. The production repair is
`f1a4600c`; `c2bc3971` adds a faster worker boundary witness without removing
any existing history. The final claim-selector extraction is `004dfc53`. The sections below retain their original measurements.

A real argument-refusal probe with a live `run.pid` claim deleted the active
owner's coverage and replaced its results. A second probe delivered a controlled
SIGTERM at the coverage write: exit 143 left fresh coverage next to an older
result. Both defects reproduced before repair and after a behavior-preserving
extraction of the existing writes. The extended owning artifact file then
failed 14/38 tests, including calibration clean premises.

Unclaimed ending writers now acquire the CLI's existing atomic output claim.
A failed claim makes that ending reportless. An already claimed writer, including
a supervised child using its parent's claim, retains the existing path.
No claim is taken over, and argument refusals still write no stream log.
The artifact writer clears old coverage at check start and holds a first-pass
candidate in memory. Completion writes its current results and summary before
publishing that candidate. Collection still uses the first unmutated pass.
There is no extra driver run or new file format.

The artifact grammar crosses fresh/reused output, coverage on/off, completed/
interrupted candidates, explicit/argument-error output paths, reportless endings
and available/unavailable claims. A separate allowed set checks every observed
write: results and summary may appear in either order, but published coverage
requires both current files. Primitive undefined/null/string rejections retain
the existing internal-error diagnostic and log, including the temporary fallback.
The first 63 artifact tests pass. All 28 changed-source helper mutations fail their
laws in run `e35d8daae90e`. Three authored mutations fail in run `c2474b63b3f5`:
unclaimed output writes, candidate publication, and coverage preceding results.

Real CLI probes on macOS and Windows preserve an active owner's files after
an argument refusal. A stop at coverage publication now leaves the same run's
results. Coverage-off and refusal cleanup, both-pass owner exclusions, and
the installed consumer's eleven histories and seven mutant verdicts still pass.

The first broad review-3 run passed all 720 tests, then found two budget cuts
in listed capture delivery: removing the optional site or outcome guard did
not reach coverage-off before the existing per-mutant budget. It was stopped
by its recorded PID. The worker file now starts with two small enumerated
coverage selections using its unchanged real driver, complete model and
observation. The full generated campaign remains. Both mutations fail
`worker evidence` in 3.16/3.11 seconds, without a cut (run `43fb720f05bb`).

The earlier feature-only startup cut has separate owning evidence. Native-log
startup controls alone did not reject `inTest=true`; their channel is different.
The existing inline background-site history does reject it under `capture
record fidelity` (run `d1ac132c28fd`). No initializer or guard was removed. The final selector is a pure function of
local and supervised claim presence, with a direct calibrated owner. Empty and
nonempty supplied identities distinguish presence from truthiness. All 73
artifact tests and 32 helper mutations pass/reject respectively (run
`bf4931b2ec15`).

| Checkpoint and selection                                                                | Result                                                                                                                                                                       |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `c2bc3971`, eighteen changed CLI sources, run `82b824ee6755`                            | All 725 feature tests pass. 1064 mutants: 978 law kills, 86 scoped warnings and zero gaps. Six keys have budget cuts: four already killed and two module warnings.           |
| `004dfc53`, affected entry/ending sources after selector extraction, run `3fafb3e1577c` | All 181 affected tests pass. 37 mutants: 29 law kills and eight entry-wiring warnings. Zero gaps or cuts. All 25 shared keys previously killed in these files remain killed. |
| Same source, artifact helpers, run `bf4931b2ec15`                                       | All 73 tests pass and all 32 helper mutations fail their laws.                                                                                                               |
| Original artifact challenges, run `c2474b63b3f5`                                        | All three fail their intended laws; earlier review-2 run `7866b7aec645` rejects its sixteen challenges.                                                                      |
| Installed consumer and packaging                                                        | Eleven ordinary histories and the same seven mutant verdicts in both modes. The package file list contains the dispatcher, ending and report-artifact modules.               |

All 938 shared previously killed keys from run `41593b35664f` retain a law kill across the broad run, final extraction and separate background-site owner. The feature-only report still lists `inTest` as cut; the separate owner supplies its rejection. These scoped reports are not summed as distinct mutant keys.
The broad warning set is 54 check-orchestration, fifteen analysis-worker, ten entry and seven capture module/clock sites. It includes the two cut module keys. The final selector extraction moves the claim decision into an owning law and leaves eight entry-wiring warnings in its two-source selection. These are scoped warnings, not proof of global non-ownership. Complete surrounding orchestration mutation coverage remains unproven.

Windows Node 24.8.0 ARM64 passes the full 720-test feature baseline at
`f1a4600c` (run `9c411a6892b3`) with CRLF files and an actual 8.3 temp root,
plus the updated 44-test worker file at `c2bc3971` (run `b92c03ef64da`).
The updated artifact file also passes all 73 tests at `004dfc53` (run
`70df47cbcf7a`). The earlier full run includes 39 worker and 63 artifact tests,
so the reruns replace those files; they do not add 117 distinct tests. The Windows receiving probes also
preserve claimed artifacts and pair published coverage with current results.
The workspace typecheck, changed-file lint and build pass.

The final broad reproduction uses the source list below plus
`oracle-gaps/report-artifacts.mjs`. All oracle evidence uses the gap check.
The checklist account below is extended at ORC-004/013/015 by the claim and
publication schedules, and at ORC-005/014 by real CLI and Windows receiving
probes. ORC-006 separates baseline RED, 28 generated helper kills and three
authored kills. The lifecycle parts are the output claim, prior artifacts,
candidate, completion and cancellation. The allowed set preserves either
result/summary order. A candidate lacks the completed result, so it cannot
publish a coherent pair at that checkpoint. No new threshold, ownership
narrowing, removed history or revised public format is part of this repair.

## Second review and Windows CI repairs, 21 December 2026

CodeRabbit review `6451000129` covered `642ce217a44faf1b44194586785bbf17a7f57378`.
The repaired production checkpoints are `debe2e22` and `09670eff`.
Main remains merged through `30ccd1cb`, including PR #484.
The sections below retain earlier evidence with its original scope.

### Preserved promises and repaired histories

The public-body grammar now distinguishes accessors from returned callables,
class declarations from expressions and wrappers, explicit from inherited
constructors, and concrete from abstract aliases. An accessor's own body
cannot stand for the callable it returns. The resolved class determines
inherited and abstract construction. Full public signatures and return text
remain observations. A new wrapped-class expectation initially used the wrong
TypeScript display name. Correcting that added expectation is a model repair,
not product RED, and removed no prior check or history.

Coverage entry access is hoisted and lazy, so an ESM peer can call an
instantiated export before its defining module evaluates. Eight real two-module
graphs vary evaluation order and callable form. The recorder captures its
finite-field primitives before user code replaces them. Count and throw
histories cover descriptors, own-property checks, proxy checks, JSON, String
and membership. The String assay restores only the outer gap harness's
operand formatter during `cmp`; real comparison, hits, mutation selection and
argument evaluation remain. The recorder still sees the replaced String.
A native Node assay and an authored String mutation check that distinction.
This does not repair the harness's separate operand-preview contract.

Report histories exclude both a test's full key and an exact owner-file key,
while retaining a similarly named neighboring file. Failures in either
unmutated pass mark coverage provisional and exclude that owner's rows.
A run that writes a report clears earlier coverage, including coverage-off
runs and early refusals with the same output directory. A reportless refusal
retains another run's files. The existing generic gap-report provisional
flag is separate: its second-pass-only behavior is not repaired here.

The worker owner observes raw returned sites independently of inventory.
A shared `analysisOptions` function directly owns coverage and holdability
selection on both Boolean axes. Real worker histories remain as receiving
evidence. Async Vitest discovery releases the test event loop, and its child
is terminated after each test. The existing deadline can now interrupt it.
No new elapsed-time threshold is added.

### RED, neighboring histories and generated shares

The extended oracles ran before their respective production repairs.
The first review-2 run failed artifact tests (2/11), cyclic imports (9/10),
file exclusions (3/151) and builtin recording (23/98). These counts include
calibration clean premises and are not input-prevalence measurements.
A later extension for second-pass failures failed 22/191 report tests.
After repair, the report, recorder and shared-source body files pass
191, 98 and 78 tests respectively.

A deterministic sample with seed 20261222 measured 194 failures before repair
and zero after repair among 256 public-body histories. It includes getters,
setters, wrapped and inherited class expressions, explicit constructors,
class declarations and abstract aliases. The native builtin assay failed
20 of its 24 cells before repair and zero after repair. These shares describe
the stated finite grammars, not package prevalence.

Windows CI run `50933727381`, job `157232510702`, used Node 24.8.0 x64 and a
CRLF checkout. A real Windows 11 ARM64 receiving run with Node 24.8.0
reproduced its exact mode (5/21), worker (22/39) and map-argument (4/11)
failures by using an 8.3 temporary root. JavaScript realpath retained
`C:\work\PR482-~2`, while native realpath returned the long directory name.
The CLI now canonicalizes its package root with the existing native path
helper. The mode and worker fixtures use the same canonical identity as
analysis and Vite caches. An owning package/entry/compiler × alias-root
property failed its two divergent-root selections before repair, then passed
all 20 tests in that file. The control retains the same selections when
JavaScript and native resolution agree.

A separate CRLF reproduction failed to load the map CLI oracle in Vite,
while native Node imported the same bin successfully. A Vite SSR assay on
macOS also distinguished LF success from CRLF hashbang parse failure.
The unchanged pure dispatcher now lives in `commands.mjs`, which the oracle
imports and owns. Native CLI children still exercise the original hashbang
entry. This is an oracle setup repair, not semantic RED.

### Verification at the repaired source

All oracle runs use the gap check. Final broad Linux and authored-challenge
runs each allocate two cores on a Linux worker. The broad run
selects every changed CLI source below, including the added ending,
command-dispatch and CI-partition modules. It does not use `--only`.

| Source checkpoint and selection                             | Result                                                                                                                                                                                    |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `09670eff`, full feature baseline, run `cec80704b4a6`       | All 668 tests in sixteen files pass, with zero nondeterministic tests.                                                                                                                    |
| Same source, seventeen changed CLI sources, same run        | 1035 mutants: 954 law kills, 81 scoped warnings, zero gaps or crashes. Six keys have time cuts, four already killed and two warnings.                                                     |
| Same source, quiet follow-up, run `964d61fcbebc`            | {'uncovered': 2, 'killed': 4}; 6 time cuts. Source, histories, seed and per-mutant budget unchanged.                                                                                      |
| Same source, original-defect challenges, run `7866b7aec645` | All sixteen authored mutations fail their intended laws.                                                                                                                                  |
| Same source, Windows Node 24.8.0 ARM64, run `f8f228b15e9c`  | All 668 tests pass with CRLF files and an actual 8.3 temporary root.                                                                                                                      |
| Same source, workspace and receiving checks                 | Build, lint, workspace typecheck, eight CI partitions, five e2e shards and path checks pass. The installed consumer retains eleven histories and all seven mutant verdicts in both modes. |
| Same source, reused-output and failed-owner CLI probes      | Coverage on creates the artifact; coverage off and report-writing refusal clear it. Either-pass failure yields provisional coverage and no credited body phases.                          |

The first authored review-2 run killed fourteen mutations and reported the
worker-mode mutation as uncovered. That result is not counted as fifteen
kills. The final challenge targets the same option construction inside its
new directly owned helper. Historical scoped runs are not summed as distinct
keys. Of 938 shared previously killed keys, 937 remain killed. The key `oracle-gaps/capture-setup.mjs#inTest:bool-flip:let inTest = false` remains unjudged under the unchanged budget. Keys that moved with extracted code are distinct and are not counted as shared.

The scoped warnings are 15 in `oracle-gaps/analysis-thread.mjs`, 7 in `oracle-gaps/capture-setup.mjs`, 54 in `oracle-gaps/check.mjs`, 5 in `oracle-gaps/index.mjs`. They describe only this selected owner set, not global ownership. The two time-cut warnings are `capture-setup.mjs#inTest` and `capture-setup.mjs#clocked`; both stop before all worker histories run. A second run on an idle worker reached the same limit and closed no additional gap. These keys remain unjudged by this selection.
No ownership list was narrowed. Complete CLI, worker-lifecycle and module
orchestration mutation coverage remains unproven. Windows receiving evidence
uses ARM64; CI supplies x64 evidence separately.

For the final broad check, use the feature config and `--diff-base origin/main`
with these package-relative sources:

```text
oracle-gaps/analysis-thread.mjs,oracle-gaps/analysis.mjs,oracle-gaps/args.mjs,oracle-gaps/capture-setup.mjs,oracle-gaps/check.mjs,oracle-gaps/commands.mjs,oracle-gaps/coverage-report.mjs,oracle-gaps/ending.mjs,scripts/pr-shards.mjs,oracle-gaps/history-coverage.mjs,oracle-gaps/index.mjs,oracle-gaps/map-cli.mjs,oracle-gaps/map-types.mjs,oracle-gaps/map.mjs,oracle-gaps/paths.mjs,oracle-gaps/plan.mjs,oracle-gaps/schemata.mjs
```

The earlier checklist account still applies. ORC-004/013/015 add the new
accessor/class, builtin, alias-root, cycle and exact-file neighbors.
ORC-005/014 distinguish controlled aliases and real Windows receiving paths.
ORC-006 keeps original-defect challenges separate from baseline RED and GREEN.
ORC-008/010 retain callback results, cleanup and directory ownership.
ORC-011 uses the independent native Node and same-source compiler assays.
ORC-012 records these exact checkpoints; ORC-016 remains law-only registration.
No prior law, checkpoint, ownership list or legal history was removed.
The model-change trigger was checked: the existing selection model is reused
unchanged, and public-body roles retain separate signature and body observations.
The recorded parts list is selection, root identity, declaration role, public
signature, implementation body, owner key, lifecycle and public observation.
Each added part has a distinguishing neighbor described above.

## First review repair checkpoint, 21 December 2026

The original review head was `f24aab27bc8d54f0337291c9e8d8374583bd0963`.
The first repair checkpoint is `e2c7646fdcd195f332055123d67924968bea8b85`.
The final partition-owner addition is `89a0f11d`.
It includes main through `30ccd1cb` and PR #484's per-mutant copy budget.
The historical sections below describe earlier checkpoints, not current failures.

The public inventory, clean-pass parity and history-attribution laws now
cover typed and inferred values, BOM offsets, immediate union-return
methods, module-local global shadowing, every phase, overlapping tests and
closed or aborted nested histories. Shared-source histories join the real
mapper, instrumenter and report. Ordinary dispatch has a direct owning law
for inclusion and all replay coordinates. The built framework registers
the judge independently of the mutated source framework.

Direct laws own coverage-pass selection, provisional status, report metadata,
worker request and result payloads, and CLI command selection. Real analysis
and capture workers, map children and the installed consumer supply receiving
evidence. The report comparison retains every test, event and witness field.
This follows AGENTS.md's division between owned decisions and one integration
run for wiring. It does not establish complete mutation coverage of the
surrounding CLI orchestration.

Kyle Mathews (GitHub KyleAMathews), 2026-12-21, approved no extra counted
mapper work (`work.ratio: 1`). Both mapper owners enforce that comparison
against unchanged production on the same test. PR #484's separate ten-second
limit applies to cumulative copy runtime per mutant. No per-file elapsed-time
threshold was adopted.

### Defect and neighbor evidence

The histories ran RED before their production repairs. Refused nested scopes,
for example, failed 39/72 recorder tests before repair. Nineteen historical
authored challenges rejected typed-body and BOM join loss, union omissions,
lexical global lookup, phase leakage, late histories, dispatch coordinates,
lost capture delivery, report evidence and first-pass decisions.

A deterministic sample used seed 20261221 and 256 histories per family.
Original/repaired failure counts were 193/0 for typed-value and BOM joins,
164/0 for immediate union-return methods, 120/0 for module-level global
shadowing and 256/0 for explicit phases outside the driver. In the first
family, inferred exports with a BOM failed 49/49 before repair, and annotated
exports without a BOM failed 79/79. These shares describe the finite grammar,
not the prevalence in packages outside it.

Windows receiving traces exposed two further causes. A native log could be
folded before capture startup initialized `inTest`. After that repair, reused
PID/counter log names could still retain old background events. Controlled
startup and reused-identity histories reproduced both defects before repair.
Startup state now precedes watcher installation. Each child log now receives
an OS-created directory. The allocation law also checks arbitrary binary
stale bytes, containment, writability and missing-parent errors. Both original
wrong designs fail authored challenges at the intended comparison.

Fast owner chunks now run across files in ready-cost order while preserving
each file's existing sequence and original owner order on ties. The extended
scheduler oracle failed 9/24 tests on concatenation, then passed all 24 after
repair. It rejected all 24 changed-line mutants without increasing the budget.
The final broad run has no time cuts.

### Final verification

All oracle runs used the gap check. Heavy Linux runs used two allocated cores.
The final CI partition check also caught the three new refusal-neighbor units
missing from the Linux and Windows shard lists. Adding each beside its existing
outside-source neighbor makes all eight partitions exact again. The five e2e
shards also partition their selected tests exactly.

| Checkpoint and selection                                                     | Result                                                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `9772bbc6`, fourteen changed CLI sources, feature owners, run `2a29b594a7db` | 963 mutants: 866 law kills, 97 uncovered warnings, zero gaps, timeouts or crashes.                                                                           |
| Metadata/result extraction, same sources and owners, run `3df41af180fd`      | 982 mutants: 903 law kills, 79 uncovered warnings, zero gaps, timeouts or crashes. All 866 shared keys previously killed remain killed.                      |
| `e2c7646f`, command-dispatch extraction, run `8aaef7a4aa4e`                  | 18 changed-line mutants: 13 law kills, including all ten selector mutants, and five orchestration warnings. Zero gaps or crashes.                            |
| `9772bbc6`, changed framework source, run `f6831fd531a1`                     | 179 tests across four owners pass. All 57 mutants rejected by history-coordinate or attribution laws. Framework source is unchanged at the final checkpoint. |
| Entry/shard selection before the new partition owner, run `509d4ca975c1`     | 43 changed-line mutants: 24 entry law kills, five entry wiring warnings and fourteen CI partition-data warnings. Zero gaps or crashes.                       |
| Final Linux feature baseline, run `601d635f7ef7`                             | All 530 tests across fourteen files pass.                                                                                                                    |
| Windows 11 ARM64                                                             | All 519 feature tests pass, then the eleven added partition tests pass. Another 34 native-child tests and three refusal tests pass.                          |
| `e2c7646f`, upstream classify/copies/plan/scheduler baseline                 | All 648 tests pass.                                                                                                                                          |
| Native startup and reused-log authored challenges, run `020e89eb3cf3`        | Both mutants rejected. All 34 receiver tests and twelve allocation tests pass.                                                                               |
| Final workspace and consumer                                                 | Build, changed-file lint and workspace typecheck pass. Coverage off/on retains the same seven mutant verdicts and eleven ordinary histories.                 |

The new partition owner rejects all fourteen partition-data mutants on Linux
(run `209e01c5bcbe`) and Windows (run `867000768521`). An authored mutant
that removes just one new history assignment also fails `exact membership`
(run `02b1b454f107`). It checks all eight published partitions against actual
Vitest-discovered names under both supported name joins, without prescribing
shard assignment or balance. Both missing and duplicate membership calibrations
fail the same law.

The metadata extraction campaign ran against the exact metadata/result source
later committed in `e2c7646f`. The subsequent changes were command dispatch
and release metadata. Its separate dispatch run and final combined Linux and
Windows baselines cover that integration. Counts from these selections must
not be summed as distinct mutant keys.

The 79 warnings are in the selected feature owner set: 55 in check
orchestration, thirteen in analysis-worker orchestration, six in capture
module/clock wiring and five in entry dispatch. They are not kills or proof
that every warned site is globally unowned. The broad report oracle outside
this config lists check, capture and entry files. The final dispatch extraction
retains five entry warnings while directly owning the selector. The final
entry/shard run also reports fourteen partition-data warnings: mutations drop
existing partition or shard containers around the six added names. The direct
CI partition checker first verified membership; the added property now owns it.
The new owning law subsequently rejects all fourteen on both platforms,
including the one-assignment authored challenge. The five entry wiring warnings
remain explicit coverage limits. No ownership
list was narrowed. Full orchestration mutation coverage remains unproven.

A real warm-cache witness reused ten units and retained all seven ordinary
history units with their complete entries/bodies/tests. A source-prefix edit
recomputed ten; edited warm and no-store cold results matched, with changed
body offsets. This establishes receiving/storage wiring, not an extra law.

### Reproduce

Build with `pnpm --filter @tanstack/oracles build`, then:

```sh
node packages/oracles/oracle-gaps/index.mjs start --package packages/oracles --config oracle-gaps/vitest.history-coverage.config.mjs --no-mutants --contexts 1 --seed 41 --out <out>
node packages/oracles/oracle-gaps/index.mjs watch --log <printed-log> --pid <printed-pid>
```

For the broad changed-line check, replace `--no-mutants` with
`--diff-base origin/main --contexts 2 --source` and these comma-separated
paths under the package:

```text
oracle-gaps/analysis-thread.mjs,oracle-gaps/analysis.mjs,oracle-gaps/args.mjs,oracle-gaps/capture-setup.mjs,oracle-gaps/check.mjs,oracle-gaps/coverage-report.mjs,oracle-gaps/history-coverage.mjs,oracle-gaps/index.mjs,oracle-gaps/map-cli.mjs,oracle-gaps/map-types.mjs,oracle-gaps/map.mjs,oracle-gaps/paths.mjs,oracle-gaps/plan.mjs,oracle-gaps/schemata.mjs
```

For framework evidence, use the normal package config with
`--source src/oracle-property.ts,src/oracle-history.ts --diff-base origin/main`.
Run the installed consumer after building with
`node packages/oracles/scripts/check-history-coverage.mjs --full`.

### Checklist account and limits

ORC-001/003 use recorded authorities and law prose. ORC-002/009 use independent
source specifications, marker identities and history plans. ORC-004/013/015
retain grammar controls, boundary neighbors and constructed reach.
ORC-005/014 use real worker and consumer receiving paths. Native OS signal
delivery and Windows x64 remain outside the controlled-signal/ARM64 evidence.
ORC-006/007 have calibrations and fixed/random campaigns, with assertion kills
kept separate from warnings and historical time cuts. ORC-008/010 use per-test
state and controlled continuations while preserving callback failures.
ORC-011 adds the shared-source join and warm/cold relation. ORC-012/016 have
this pinned record and law-only registration. No checklist requirement is
waived, and this is not a full orchestration-audit claim.

The model-change/design-grammar trigger fired for the scheduler. Its parts
are owner, next ready chunk, predecessor, baseline cost and original order.
Every part has a distinguishing history. The ready-chunk merge preserves
precedence that sorting all chunks could violate. Whole-file ordering cannot
prevent a slow tail from starving another file. Metadata and dispatch additions
strengthen observations without changing or simplifying an existing model.

Mapping remains shallow and compiler-static. Public aliases do not identify
the runtime spelling used. Bound parameters lose omitted/default distinctions.
Native children and alternate builds can lack body links. Per-field finite
reach does not establish joint input coverage or assertion sensitivity.

## Historical original implementation evidence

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
