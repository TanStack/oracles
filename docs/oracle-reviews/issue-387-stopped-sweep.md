# Issue 387: stopped sweep and repair plan

The user stopped the frozen `fast-ancestry` component sweep on 2026-12-09 at approximately 22:33 UTC. SIGINT propagated through the runner, the exit marker is 130, and its processes exited. No replacement sweep was started. There is no normal final report: the following analysis uses the retained terminal ledger, not an inferred successful completion.

The ledger contains 5,352 of 5,356 cases from 15 selected production modules. Four cases did not finalize. The companion `issue-387-stopped-summary.json` records the counts, every function/class cluster, representative IDs, unfinished sites, and the raw ledger's SHA-256. The original 869,068,225-byte ledger is preserved locally under `/tmp/issue387-review/live-ancestry/results.jsonl`, and a compressed archive with the stop marker and logs is retained under `/tmp/issue387-review/stopped-fast/stopped-ledger.tar.gz`. The remote workspace and its raw captures remain intact.

## What the evidence establishes

| Frozen sweep outcome              | Count |
| --------------------------------- | ----: |
| Reproducible registered detection | 2,468 |
| Survived                          |   716 |
| Unreached                         | 1,341 |
| Production/driver crash           |   158 |
| Framework error                   |     3 |
| Random-campaign-only detection    |    11 |
| Setup error                       |    17 |
| No registered owner               |   638 |
| Unfinished                        |     4 |

The separately recorded follow-up detected 146 of those 158 crashing cases through registered laws and retained 12 previously detected controls. Combining those historical results without counting the controls twice gives **2,614 detected cases, 2,100 unresolved owned cases, 638 ownership warnings, and four unfinished cases**. This combination describes the frozen sweep and its documented follow-up; it is not a fresh check of the subsequently merged branch.

## Clusters and repair order

### 1. Repair execution wiring before adding more histories

Of the 1,341 unreached cases, **1,216 are concentrated in two runtime files**: `capture-setup.mjs` (1,146) and `child-schemata.cjs` (70). This concentration is evidence of a source-delivery problem, not 1,216 established missing input cases. `check.mjs` copies the capture setup and native preload into its harness directory. Those copies can bypass the original paths selected for source instrumentation. The previous open R15 question therefore remains a priority.

Repair the original-to-copy source identity and active-case handoff together. Use one source-delivery boundary for direct imports, copied templates, CommonJS preloads, native children, and worker threads. Bootstrap the observation transport independently so selecting the capture implementation itself does not require that implementation to have finished installing its own observers.

Before broadening the grammar, require a receiving witness: the original source key reaches the copied file with its case inactive and active, the active change alters a public capture result, and a registered law rejects that result. Cover initialization, rendering, child folding, test completion, and closing-row delivery. Keep the real native process/worker path beside controlled host observations. Do not mark these cases closed from ownership declarations, successful raw-copy execution, or an increased reach counter alone.

The runtime-delivery implementation and focused receiving evidence are now
recorded in [issue-387-runtime-delivery.md](issue-387-runtime-delivery.md).
Its scoped inventory and remaining clusters are recorded in
[issue-387-runtime-focused.md](issue-387-runtime-focused.md).
The exhaustive sweep remains stopped; this follow-up does not subtract all
1,216 historical cases from the unresolved total.

### 2. Give the ownership warnings behavioral owners

The **638 warnings** are `evidence.mjs` (393), `inputs.mjs` (229), and `authored.mjs` (16). They are not successful checks.

- For evidence storage, register generated write/read, replacement, reuse, invalidation, and cleanup histories over the existing storage contract. Compare returned units and stored facts with an independent state model. Existing ordinary cold-store tests are receiving witnesses, not registered ownership.
- For input tracking, vary synchronous, callback, promise, stream, directory, child, and worker reads; then change content, metadata, environment, or outputs in controlled schedules and check invalidation/reuse. Preserve upstream's newly merged content-based stat behavior.
- For authored changes, generate valid and malformed definitions, applicability, duplicate identities, and ownership resolution, judging the existing refusal and application contracts.

Own functions only after the law observes their behavior. A whole-file entry by itself does not repair missing judgment.

### 3. Make observed behavior reach the checks

**228 survivors** are observation/check gaps: 139 `not-judged` and 89 `not-observed`. A useful first target is `report.mjs#renderReport`, with 37 `not-judged` cases. Other examples include analysis source facts and refusal-path spellings.

Follow each directive from the changed value to its promised checkpoint. Record currently discarded intermediate/public facts, then compare their semantics with the existing model. For reports, check the promised messages, owner/replay information, counts, and retained change text; a successful summary parse is insufficient. For analysis and paths, preserve source hashes, presence/type distinctions, and relative/absolute relationships. Normalize temporary identities without erasing structural errors. Where no adopted clause decides a distinction, retain the case and present the precise law question rather than inventing an expected answer.

### 4. Generate histories that distinguish decisions

**407 survivors** need distinguishing histories: 356 `not-distinguished`, 36 `branch-never-taken`, and 15 `not-infected`. Concentrations include `args.mjs#optionsOf`, `analysis.mjs#analysisOf`, `schemata.mjs#emitNode`, and `schemata.mjs#inPattern`.

For each function, first apply the design grammar review required by three or more gaps. State the causal condition that separates the original decision from the changed one. Generate adjacent legal values and syntax forms around it, and construct the necessary state explicitly. Keep fixed and random campaigns, existing budgets, and nearby passing controls. Derive expected answers from the contract, not from the implementation's branches or recorded snapshots.

The remaining **125 unreached cases outside the runtime-copy cluster** need the same entry-point analysis before histories are added. Examples are schemata call/binding traversal, argument location/revision handling, owner resolution, and input worker/preload paths.

### 5. Isolate and observe deterministic work

**81 survivors** are `extra-work`. Preserve their shortcuts and enforce the adopted work law through deterministic site/operation counts. Use smaller behavioral owners where an owner-wide baseline obscures a local shortcut. Where work lives inside a builtin, expose the contractual cost as an observation instead of treating the builtin as many instrumented sites. Do not substitute a wall-clock limit or invent a numeric I/O cap without authority.

The four unfinished cases are `schemata.mjs:M427` through `M430` in the frozen inventory. Regenerating that inventory identifies `collect(file)`, the helper-discovery loop's condition/initial value, and its `grew = false` reset. M430 changes that reset to true, so the loop cannot finish. The runner retained the whole batch without finalizing these four results; stopping it detects none of them. Add a focused finite-source helper-discovery/totality owner with small generated helper graphs, exact probe/enumeration observations, and the framework's existing work laws. Verify M430 and all neighboring cases there before another broad run. The earlier single-source pilot did not establish a general speedup, so source sharding alone is not the proposed repair.

### 6. Turn the remaining diagnostics into behavioral evidence

There are **43 unresolved diagnostic cases** after the 146 repaired crashes:

- Twelve crashes: `analysis.mjs#textOf` and schemata's `add`, `valuesOf`, `localBinding`, and `emitNode`. Capture production errors at the real call boundary, let existing completion/behavior laws reject them, and retain errors in oracle helpers as driver failures.
- Seventeen setup errors, in schemata's `isHook`, `isGuardDeclarator`, and `constantReceiver`. Establish whether the selected module cannot load or generated code cannot transform. Add load/transform receiving observations at the corresponding registered checkpoint; a setup failure is not a detection.
- Eleven random-only results, across classification, directives, and schemata's `forbidden`. Retain/reconstruct the causal counterexample as a fixed or constructed history, verify declared reach, and rerun the same stable key on a reproducible route.
- Three framework errors. The diagnostic-normalization follow-up has before/after repeatability probes, but not registered rejection of those three changes. Their behavioral gaps remain open until focused registered rechecks establish the result.

## Origin/main integration

`origin/main` was fetched and fast-forwarded from `90e8370d` to `a7efd600`. Local work was backed up, stashed, and reapplied. Two textual conflicts were resolved:

- Keep upstream's move of the slow Windows end-to-end campaign to its weekly workflow while retaining the new component checks.
- Keep upstream's asynchronous analysis thread and forward this branch's dedicated native-child source map through that thread into the checker.

The latter was also a semantic integration issue: the thread explicitly serialized selected fields and omitted the new map. An added assertion first failed on the unmodified thread bridge, then passed after the map was forwarded. All 41 selected analysis-thread, native-child, selection, stat-content, and ownership regression tests pass. The merged classification oracle passes all 313 tests; workspace typechecking, lint, and the 27-sample CI path check pass. The original stash and filesystem backup are retained. No work was pushed, and the task changes remain uncommitted.

Upstream added `analysis-thread.mjs`, `typecheck.mjs`, and new behavior in existing modules. The old 15-source sweep does not cover that new scope. Its numeric IDs are historical identities; use stable keys and a fresh inventory for follow-up selection. Upstream's new key selection and `--gaps-of` support can reduce rerun scope once a compatible report is available; do not silently feed the interrupted ledger to an option that expects a finalized report.

After each repaired family, run its focused registered check with neighboring controls, preserve exact hashes and routes, review the evidence, and then widen to the module. Reconsider a full sweep only after source delivery and the very large owner budgets are addressed. The slow end-to-end campaign remains unrun in this task.
