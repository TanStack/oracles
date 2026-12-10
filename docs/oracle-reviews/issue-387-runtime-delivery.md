# Issue 387: runtime source delivery

The runtime delivery repair is implemented on the worktree based on `a7efd600`.
These changes are uncommitted. The companion
`issue-387-runtime-delivery-evidence.json` records focused results and source
hashes. The stopped exhaustive sweep remains stopped; its totals describe the
older frozen sources, not this implementation.

## Behavior and design

A selected original runtime source now reaches the runner's copied harness and
preload before execution. Analysis carries a native-source descriptor through
the analysis thread. The descriptor holds generated code, a fresh lexical
runtime name, its insertion offset, and its JavaScript module format.
`copyRuntimeSource` resolves the original file identity and either delivers the
selected descriptor or preserves the raw file. Legacy string entries still work.

`native-runtime.cjs` contains the telemetry bootstrap formerly embedded in the
preload. It installs no loader hooks. A scope captures its manifest, test, active
case, probes, log and work budget. The preload installs the loader once for that
scope; modules capture its runtime lexically. Loading a second manifest cannot
replace the first module's captured switch. Loader realms and fresh workers can
bind a scope without recursively registering another loader. Nonfinite budgets
retain their string spelling across source serialization.

The model predicts boolean results directly from selection and activation,
JavaScript strictness from format/directives, and original bytes from the input.
It reads neither generated source nor telemetry to predict those results.
The source generator preserves hashbangs, directive prologues and string data.
Decoded syntax-tree names protect against escaped identifiers that collide with
either the runtime binding or the ESM `createRequire` alias.

The adopted law is the existing native source-delivery and selection identity
contract, strengthened by the user's instruction to implement runtime source
delivery. No new work limit, law exception, filter or campaign reduction was
introduced. The design grammar trigger was interacting ownership and nested
state. The preserved observations are executed values and unchanged original
bytes. A manifest identifies selection; a copied location identifies execution.
A second scope is necessary: the continuation that loads it and then calls the
first module distinguishes the two identities. A single global runtime cannot
represent that continuation. Adjacent implementations could pass an explicit
runtime object through every caller or isolate every check in a separate process;
the lexical descriptor keeps existing module APIs and process structure.

## Evidence

The original raw-copy/singleton implementation failed 20 of the original 45
runtime-source tests, at the runtime identity comparison. The frozen reproduction
and logs remain under `/tmp/issue387-runtime-delivery/red-package` and
`verified-red.log`. The extended escaped-name histories were run before the
allocator repair and failed at the same registered executed-value comparison:
Node reported duplicate runtime/import-alias identifiers. The stable RED log is
`/tmp/issue387-runtime-delivery/escaped-red-stable.log`.

Run `6327d3f0e053` on the existing VM detected **36/36 selected cases** through
reproducible registered laws, with no gaps or nondeterministic tests in that
selection. Both baselines passed: 60 runtime-source tests and two selected
transport-certainty tests. The selection comprised:

- All 34 generated cases in `runtime-sources.cjs`.
- `capture-setup.mjs:M818`, forcing the verdict recorder's `if (!inTest) return`
  condition true, rejected by **native verdict certainty**.
- `child-schemata.cjs:M11`, disabling native-loader installation, rejected by
  **runtime identity**.

These are assertion detections at registered checkpoints. Setup failures,
timeouts, native work-cut exits and random-only findings are not credited.
The two real runtime cases establish that selected capture/preload code reaches
receiving execution; helper-copy success alone would not establish that fact.

That run preceded the escaped-name refinement and extraction of `native-source`.
A saved before/after comparison found byte-for-byte identical normal code and
generated case inventories for all five instrumented runtime modules. Four
native descriptors are identical; the capture descriptor now uses a shorter
fresh binding because a longer property name no longer reserves its prefix.
The current oracle passes 72 tests with plain/escaped identifiers, fixed seed `20261209`, random campaigns,
25 runs per campaign and one constructed base. No prior budget was reduced.
The first generator check, `9c95099d1f6a`, detected 23/25 cases. Its two gaps
were the redundant raw-text check and missing no-hashbang history. The former
was removed and the latter was added, together with a following-expression
history; no gap was dismissed. Workspace typechecking and lint, 24 native child/worker and analysis-thread tests,
CI path classification, and PR/end-to-end partition checks pass. Earlier runtime
validation also passed 32 transport tests and 274 component tests; those are
supporting evidence from before the final name refinement.

The final run, `9122b8766aa5`, detected **25/25 selected cases** on the
latest implementation: all 23 generated cases in `native-source.mjs` and the
same real capture/preload receiving cases. Both baselines passed all 74 selected
tests, with zero nondeterministic tests. There are no gaps in that selection.
The removed raw-text branch is absent from the new inventory; the former
optional-chain gap is rejected by the no-hashbang history. This is still a
partial six-source run, not a renewed exhaustive sweep.

The VM results were copied to `/tmp/issue387-runtime-delivery/vm-final/final`
and `/tmp/issue387-runtime-delivery/vm-final-names/final-names`.
The compact versioned evidence retains IDs, stable keys, operators, laws and
routes, and the full report's SHA-256. Temporary replay configuration was moved
out of the package to `/tmp/issue387-runtime-delivery/replay.config.mjs`.

## Checklist v1 self-review

This runtime change has self-review only. The prior delegate's provider failure
was not retried or replaced. Earlier independent reviews covered earlier work,
not this runtime implementation.

| Requirement | Outcome                                                                                                                                                                                                                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | Existing source-delivery/selection contract; explicit user instruction; bounded domain and limits stated in each property.                                                                                                                                                                                                                                                          |
| ORC-002     | Input-only boolean/strictness model and original-input bytes; Node is the trusted evaluator.                                                                                                                                                                                                                                                                                        |
| ORC-003     | Law prose, independent model note, grammar, drivers, checkpoints and checks remain distinguishable.                                                                                                                                                                                                                                                                                 |
| ORC-004     | Reconstructs selected/unselected/absent manifests, legacy/descriptor, ESM/CJS, worker, strict, optional hashbang, following expression, nested and three binding modes. Each axis changes selection, execution, syntax or identity. Threshold range is -3..3. Unknown format or spelling and nonboolean activation are nearby invalid histories rejected by the record arbitraries. |
| ORC-005     | Real copy/bind APIs, actual Node import/require/worker execution, returned values and original bytes observed. Real CLI capture and preload cases supply receiving evidence.                                                                                                                                                                                                        |
| ORC-006     | Corrupted-value calibrations, original-design RED, escaped-name RED and reproducible focused detections. Timeouts/setup errors remain failures rather than credited detections.                                                                                                                                                                                                     |
| ORC-007     | Fixed seed and random campaigns share the same grammar, driver, model and budget; runner provides replay.                                                                                                                                                                                                                                                                           |
| ORC-008     | Two manifests must stay distinct after installing the second and recalling the first module. No stateful expected-runtime implementation is copied into the model.                                                                                                                                                                                                                  |
| ORC-009     | Manifest is selection identity; copy is execution location; checkpoints are executed values and original bytes. These mappings are explicit above.                                                                                                                                                                                                                                  |
| ORC-010     | Synchronous environment changes restore in finally; temporary directories are removed; subprocesses are awaited; driver timeouts/work cuts throw. Temporary paths in child diagnostic observations are normalized without changing the error.                                                                                                                                       |
| ORC-011     | The concrete shared-error concern is the singleton switch; sequential execution and later first-module recall independently distinguish it. No additional semantic fault requiring a second model was identified in self-review.                                                                                                                                                    |
| ORC-012     | This versioned record and compact report state scope, source identity, evidence and remaining gaps; no whole-CLI closure claim.                                                                                                                                                                                                                                                     |
| ORC-013     | Active/inactive and selected/unselected histories distinguish source substitution. Inputs on both sides of the generated threshold expose changed boolean returns; this is not a claim to audit every numeric comparison boundary.                                                                                                                                                  |
| ORC-014     | Real Node supplies module/worker semantics; the real CLI capture and preload changes are registered receiving witnesses. Deferred binding supplies scope presence through the real telemetry bootstrap.                                                                                                                                                                             |
| ORC-015     | Required selection, format, worker, strictness, nested-scope, escaped-name and binding-mode states have constructed histories; ordinary runs verify reach.                                                                                                                                                                                                                          |
| ORC-016     | All tests in the new oracle are registered properties, generated/constructed histories or runner calibrations; no ordinary example tests added.                                                                                                                                                                                                                                     |

## Remaining scope

This repairs the delivery mechanism and proves selected receiving paths. It does
not close all 1,216 historically unreached runtime cases, every telemetry-bootstrap case,
or the remaining clusters in the stopped-sweep plan. Arbitrary native CommonJS
imports still delegate unchanged; the selected CommonJS support here is for the
runner's copied runtime files. Native TypeScript, custom-loader formats,
concurrent selection in one realm and long-lived children changing test identity
are not established. The exhaustive and slow end-to-end campaigns were not
restarted. No push or task commit was made, and no VM lifecycle change was made.

The next scoped follow-up, including independent review and strengthened native
telemetry observations, is recorded in [issue-387-runtime-focused.md](issue-387-runtime-focused.md).
Its newer source hashes identify the subsequent telemetry-writer refactor; the
evidence in this delivery record remains the earlier snapshot.
