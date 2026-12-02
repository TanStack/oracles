# CLI gap-closure verification

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

The approved parser revision is implemented. Cache reuse now has its own
approved oracle. The broader initial PR still has open coverage findings; this
record does not certify the whole CLI or runner for merge.

This inventory precedes the subsequent
[framework return-validity repair](framework-return-validity.md). That record
owns the newer framework-generation changes and their verification; the counts
below retain the earlier application-boundary scope.

This is a self-review of uncommitted working-tree changes based on
`0175017bf0fbae54441bbf58474ebe2e330768d7`. The adjacent
[`gap-closure-findings.json`](gap-closure-findings.json) records source/oracle
SHA-256 hashes, exact remaining keys, authored-regression results and shared-key
comparisons. Earlier source, selection and agent-experiment receipts remain
historical evidence; this record supersedes their inventories for these bytes.

## Standard argument parsing

**Problem.** Recovering a report directory from an invalid command required a
custom token loop and partial-argument recovery. The earlier loop also silently
discarded a repeated `--source`. Kyle approved standard Node parsing and a clear
exit-2 error for malformed commands.

**Change.** `node:util.parseArgs` handles option boundaries, unknown options,
positionals, booleans and inline values. The CLI retains semantic validation,
repeated/comma source collection and canonical deduplication. A malformed
command has no resolved output directory and leaves existing reports untouched.
After argument resolution succeeds, later refusals still use normal reports.
`--out` names that report directory; it has no special recovery role.

**Evidence.** Before production changed, the revised option oracle failed 60 of
127 tests. The final baseline and authored results are recorded below. Eleven
real malformed-command controls exit 2 with named causes and recovery actions;
eleven target-selection controls retain their approved outcomes. Four additional
checks preserve repeated/aliased sources, a literal `--out` filename supplied as
`--source=--out`, embedded `=` and `--seed=-1`.

**Limits.** Node is the trusted tokenizer. Controlled Node-parser faults check
that unexpected errors retain their internal-error category; they are not a
reproduction of a Node defect. The real CLI controls check process wiring.
See the [parser decision](standard-argument-parser.md).

## Native worker-pool cache

**Problem.** Removing the native-addon cache could preserve the chosen worker
pool while rereading dependency manifests on every parse. The earlier law
protected correct selection and invalidation, without promising reuse.

**Change.** Kyle adopted the focused rule that an unchanged repeated parse
reuses the decision without manifest rereads. A new property counts real
`readFileSync` calls on fixture `package.json` files during a second parse and
requires zero, with the same pool decision. The independent functional oracle
continues to check invalidation after dependency or native-marker changes.
Production already implements this promise; no production repair was needed.

**Evidence.** All seven cache-removal mutations that survived the earlier
functional oracle are rejected by `reuse native pool decision`. A calibration
adds one warm manifest read and must be rejected. An isolated real-filesystem
probe also distinguishes current reuse from a cache-disabled specimen.

**Limits.** The counter observes the current synchronous manifest-read boundary.
Metadata stat calls and cold-read counts are unconstrained. Native marker files
are not loaded as binaries. This is a filesystem-call promise, separate from
the CLI's instrumented site-evaluation count and from elapsed time. See the
[cache decision](native-pool-cache.md).

## Other coverage repairs

The direct option oracle checks effective settings and defaults, refusals,
command requests, output namespaces and path containment. Filesystem histories
cover direct/dev/peer/deep, scoped/hoisted/linked, missing and cyclic dependency
graphs, ignored edges, marker kinds and individual invalidation paths.

Key and selection checks preserve full-catalog identities and eligible per-source
counts without pinning one shuffle. Three-source histories reject complement
filtering that a two-source catalog could only expose as swapped buckets.

Report checks observe published evidence, first-law counts and valid baseline
enclosure. A generic operator directive cannot invent boolean operand premises.
Ending checks cover absent/new/blocked/existing destinations and absent/partial
earlier artifacts. They retain diagnostic log locations as well as final lines.
These strengthen existing laws over correct production, so they do not claim
production RED.

Two small production cleanups retain their own reconstruction evidence: removing
three unused private legend fields leaves complete renderings unchanged for all
19 directive kinds, and dependency discovery no longer records a redundant
search-directory watch. Shared previously killed keys remain checked in the
machine-readable comparison; disappearing keys are not counted as new kills.

## Open findings and readiness

The final full run checks all four changed production sources with ten oracle
files, without `--only` or `--sample`. All 985 baseline tests pass, with no
nondeterministic tests reported. Of 2,787 generated mutations plus 13 authored
regressions, 611 are law-killed (including all 13 authored), 26 survive, five
time out and 2,158 are unowned warnings. The 31 raw gaps are the survivors plus
timeouts; unowned code is a separate unresolved ownership finding.
The five synchronous loop timeouts are open framework breakage-judging bugs.
Their timeout status is retained; none is counted as a kill or exempted.

### Continuation: report enclosure and classification

The earlier formatting category was too broad. A shorter fence can close inside
a replay command when its legal POSIX config filename contains a newline and a
backtick-only line. An omitted warning heading moves unowned records into the
Gaps section. A forced empty-list claim prints "None." beside actual gaps. These
change what the report communicates under its existing laws.

The report-evidence oracle now generates those replay paths, checks that all
baseline text stays inside its literal fence, separates warnings from the gap
section and rejects a false zero-gap claim. It still accepts any safe fence,
optional empty sections and an omitted "None." line for a genuinely empty list.
Production is unchanged. M199, M202, M205, M207 and M239 now fail `published
evidence`; all 606 previously killed keys remain killed. Bound calibrations
exercise early enclosure closure, false zero claims and misplaced warnings.

The raw before/after records, probes and reach data are in
`/Users/kyle.mathews/oracle-research/2026-12-01-more-cli-gaps-8mf8jpgy`.
The private-return exception proposal is withdrawn. The case is a
[framework validity bug](../../../../docs/cli-mutant-validity-bug.md) under the
existing prohibition on undetectable generated mutants. No finding is closed by
this reclassification, and no user-oracle exemption is adopted.

The exact remaining inventory is adjacent. None of these findings is excluded,
declared closed or treated as a law kill:

- **Sampling and report choices.** Some mutations choose a different repeatable
  sample or change optional zero-count sections, whitespace, wording, output-name
  text or fence width. Current laws preserve freedoms here. Other report
  metadata/template changes still need investigation. When the adopted contract
  already permits a result, demanding its rejection is a framework bug. It
  requires a framework repair, with its key, clause and history retained; it
  does not justify an oracle exemption or a new promise that pins current bytes.
- **Private falsy results.** `args.mjs:M244` and `ending.mjs:M46/M67` change
  private `false` returns to `undefined`; their callers use truthiness.
  `ending.mjs:M44` skips a guard and reaches the same caught failure. Paired
  public probes match on four pool fixtures and 24 ending cases. This is a
  suspected framework problem, not an invalid-mutant ruling or a closed gap.
- **Synchronous loop failures.** Five mutations remove dependency-walk
  termination guards. They time out instead of producing a registered law
  verdict. The timeout evidence is retained; no internal polling or driver
  cutoff was added to turn it into a nominal kill.
- **Runner ownership.** `check.mjs` retains 2,158 unowned mutations. Its changed
  line passes the authored catalog to the validated selector. Pure-selector and
  real CLI controls exercise that wiring, but they do not mutation-protect the
  whole execution engine. Closing this requires an approved design for its
  decision boundaries and ownership, before another implementation experiment.

Readiness is **not ready under the repository's gap-closure rule**. The parser
revision and cache law are verified within their stated bounds. No new agent
matrix, deployment, publication, push or merge is claimed by this record.

## Checklist self-assessment

| Requirement | Assessment and evidence                                                                                                                                                                                                                                                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ORC-001     | Parser and cache decisions supply authority. Existing option, selection, report and ending laws retain their authorities and explicit bounds. Open choices remain open.                                                                                                                                                  |
| ORC-002     | Models derive settings from input tables, native reach from logical edge kinds, keys from preceding identities and report metadata/counts from logical rows. No production output supplies expectations. Node tokenization is an explicit trusted boundary.                                                              |
| ORC-003     | Oracle openings and adjacent prose separate contracts, models, histories, drivers and checks. Cache prose changed with the adopted law.                                                                                                                                                                                  |
| ORC-004     | Record grammars reconstruct inline/separated options, invalid categories, graph/marker edges, duplicate keys, three-source sampling, metadata omissions and destination/artifact states. Constructions force critical cases. Bounds and excluded inputs remain explicit; no filter narrowed a domain to clear a failure. |
| ORC-005     | Drivers call real parseArgs, keyAndSelect, report renderers and endRun, with real filesystem fixtures. The cache observer forwards actual reads. CLI receipts cover argument/selector wiring. Whole-runner ownership remains open.                                                                                       |
| ORC-006     | Bound calibrations reject wrong settings, accepted refusals, a warm manifest read, missing source/key/evidence, missing baseline enclosure and incorrect ending evidence. Authored outcomes and timeouts are retained separately.                                                                                        |
| ORC-007     | Fixed seed 20261201 and random campaigns use the same bounded drivers/checks. Gap runs use seed 1; command files retain replay settings.                                                                                                                                                                                 |
| ORC-008     | Models add no cache state or dependency traversal. The dependency-watch and legend removals have reconstruction/relevance arguments in the evidence design. Allowed sampling choices remain free.                                                                                                                        |
| ORC-009     | Worker pool, manifest reads, canonical sources, mutant keys and report/ending observations keep the codebase's terms. Site evaluations and filesystem calls are distinguished.                                                                                                                                           |
| ORC-010     | Drivers record errors and release fixtures/mocks. Ending histories restore temp environment synchronously and isolate fallback logs. Early failed probe/model attempts remain in the scratch evidence.                                                                                                                   |
| ORC-011     | No independent second semantic formulation is claimed for all boundaries. Cache reuse has a separate real-filesystem probe; renderer cleanup has all-kind reconstruction. Remaining suspected shared assumptions are explicit findings rather than silently accepted.                                                    |
| ORC-012     | This versioned record and adjacent hashes/inventory identify the uncommitted bytes reviewed. It is a bounded self-review; a final-commit independent review remains required.                                                                                                                                            |
| ORC-013     | Constructions distinguish omitted/explicit defaults, duplicate anchors after filtering, three-source complement filtering, absent/partial reports and zero versus one warm read. Current laws do not define a unique shuffled subset or mandatory optional report spelling.                                              |
| ORC-014     | Core-count and parser-fault mocks state controlled premises. Cache mocking forwards real reads; isolated probes and CLI controls supply receiving observations. Native-binary loading and Windows execution are not established locally.                                                                                 |
| ORC-015     | Required edge/marker, argument, selection, metadata and destination states have constructed histories and reach checks. Increasing random runs did not substitute for reach.                                                                                                                                             |
| ORC-016     | Oracle files register through oracleProperty. No ordinary unit tests, skips, quarantines or raw property campaigns were added.                                                                                                                                                                                           |

## Evidence location

Scratch receipts are under
`/Users/kyle.mathews/oracle-research/2026-12-01-close-cli-gaps-nv_1dzsu`:

- `standard-parser/red`, `standard-parser/green` and `standard-parser/static-arguments`;
- `standard-parser/cli-syntax`, `standard-parser/cli-preservation.json` and `cli/standard`;
- `verified-inventory` and `logs/verified-inventory.command.json` (previous full run);
- `open-contract-probes.json`, `private-return-probes.json` and the runnable probes;
- `legend-cleanup-reconstruction.json`, `design.md` and the append-only `ledger.jsonl`;
- final build, typecheck, lint, formatting and CI-selection logs under `logs/`.

The post-resume scans inherited the host OS temporary directory for transient
fixtures; permanent receipts are under the path above. Drivers remove their
fixtures. The continuation's full run is `report-inventory` under its new evidence
root and explicitly places TMPDIR/TMP/TEMP there. These product checks make no
trial-confinement claim. No Windows run was performed locally; both CI filters
discover the added files. The new replay-fence histories are POSIX-only.
