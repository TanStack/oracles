# Resolve every --only selector

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01, following the
selection investigation and [PR #236](https://github.com/TanStack/oracles/pull/236).
A misspelled target must not finish with zero gaps after checking nothing.

For every explicit `--only` request containing unknown or empty selectors, the
CLI refuses the whole request before baseline tests, names each unmatched
selector, and gives a recovery action. This includes a valid ID mixed with a
typo and explicit `--only=`. Refusal uses the existing exit code 2.

For every request whose IDs are known, generated and explicitly loaded authored
targets retain their existing selection behavior. Ownership and applicability
do not decide whether an ID exists: a known unowned target remains an unowned
warning, and a loaded stale authored patch remains `does-not-apply`. Omitting
`--only` retains the full run. Existing sampling and full-list key assignment
are preserved.

This change covers the existing single-option comma-list syntax. Repeated
`--only`, stable-key selection and ambiguous display IDs are separate decisions.

## Oracle-first verification

The working tree is based on `0175017bf0fbae54441bbf58474ebe2e330768d7`.
Evidence is under
`/Users/kyle.mathews/oracle-research/2026-12-01-only-selection-uz9cr3zf`.
`verification-summary.json` pins the exact uncommitted production, oracle and
config bytes, command artifacts and report hashes. A final-commit review remains
necessary; this is self-review, not an independent review verdict.

- **RED:** `red-law-report` records 12 of the initial oracle's 62 tests failing
  with `OracleViolation` on unchanged production. `red-report` is an earlier
  reserved-name setup failure and is not counted as RED.
- **GREEN:** `verified-report` passes 74 selector tests and the 58 neighboring
  source-argument tests. `neighbor-report` passes 282 classification tests and
  44 extra-work message tests: 458 passing baseline tests across the runs.
- **Mutants:** all six authored regressions are rejected under their intended
  laws. All fifteen generated mutations on the selector's recognition/filter
  decisions are killed. These totals do not include setup failures as kills.
- **CLI:** `cli/r2/receipts.json` records eleven passing controls. Five refusal
  controls exit 2 with zero driver invocations; positive controls prove that
  marker observation works. Known unowned and stale targets retain their
  distinct results. The failed first fixture setup remains in `cli/` and logs.
- **Generated inputs:** seed 20261201, 1,000 requests. All 466 invalid requests
  violate the law before the change and none do afterward. All 534 valid
  requests retain their generated selection. This is a measured share of the
  bounded grammar, not an estimate of user error frequency.
- **Reach:** all ten declared selector states are entered in each fixed/random
  campaign of both properties. `reach.json` retains counts by history and
  campaign. Each critical state has a constructed history; no increased random
  run count substitutes for reach.

The full scan covers all three changed source files without `--only` or
`--sample`: 2,760 mutants including six authored, 121 law-killed, 216 open gaps
(70 survivors and 146 unreached), and 2,423 unowned warnings. The open gaps
include 195 in other parser responsibilities and 21 in key assignment/sampling.
The unowned warnings include 2,158 runner mutations and 265 other report
mutations. `gap-inventory.json` retains every open key and unowned row. The
CLI integration verifies wiring; it does not supply mutation ownership for
the runner. These are open coverage findings, not closed by this record's limits.

## Checklist assessment

This is a bounded self-assessment against checklist v1. It does not claim a
complete parser, renderer or runner audit.

| Requirement | Evidence and limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ORC-001     | The decision above supplies the adopted refusal/preservation laws. Bounded ID catalogs, single-option syntax and separate sampling/key contracts are explicit limits.                                                                                                                                                                                                                                                                                                                                             |
| ORC-002     | The model decides membership from logical catalog sizes; production performs lookup in actual ID sets. No production output supplies an expected answer.                                                                                                                                                                                                                                                                                                                                                          |
| ORC-003     | The opening contract, membership model, argv driver, selection observation and separate law checks are stated beside their code.                                                                                                                                                                                                                                                                                                                                                                                  |
| ORC-004     | Counts distinguish existing from absent IDs; request identities distinguish full, valid, unknown and mixed requests; inline form reaches explicit empty parsing. Constructions rebuild these cases, including zero generated candidates. Range: zero to six generated, zero to four authored, one to twelve requests. An empty request array is excluded by the grammar's minimum length; explicit empty text is represented by one empty selector. Removing `explicit` would conflate full and empty selections. |
| ORC-005     | The driver calls real parseArgs/keyAndSelect and records accepted IDs or a structured refusal at `selection`. The CLI controls check actual baseline ordering and exit status.                                                                                                                                                                                                                                                                                                                                    |
| ORC-006     | Four bound calibrations reject dropped selection, accepted unknowns, unidentified unknowns and refused known authored IDs. Six authored regressions and fifteen decision-site operator mutants are law-killed.                                                                                                                                                                                                                                                                                                    |
| ORC-007     | Seed 20261201 and random campaigns share histories, driver, check and two-second campaign budget; RED includes direct replay evidence.                                                                                                                                                                                                                                                                                                                                                                            |
| ORC-008     | Not applicable: the model is a stateless membership rule; no lifecycle states are merged.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ORC-009     | Logical integers map to generated/authored ID strings in one named function; the mapping and catalog ranges are documented.                                                                                                                                                                                                                                                                                                                                                                                       |
| ORC-010     | Parser and selector refusals are recorded consistently; other exceptions remain errors; fixture cleanup runs in `finally`. The self-review removed an unnecessary restriction on where refusal could occur.                                                                                                                                                                                                                                                                                                       |
| ORC-011     | No unresolved shared semantic fault requiring a second model formulation was identified. The separate real-CLI controls address the catalog/wiring boundary.                                                                                                                                                                                                                                                                                                                                                      |
| ORC-012     | This versioned record identifies the base and exact-byte manifest. Open inventories are retained. Review at the eventual final commit remains outstanding.                                                                                                                                                                                                                                                                                                                                                        |
| ORC-013     | Unknown-only, known-plus-unknown and empty requests have nearby accepted generated/authored controls; the calibration and regression mutants distinguish the boundaries.                                                                                                                                                                                                                                                                                                                                          |
| ORC-014     | The real CLI supplies generated analysis and loaded authored catalogs, confirming the controlled selector's premise, including stale authored and unowned targets.                                                                                                                                                                                                                                                                                                                                                |
| ORC-015     | All ten required states have constructed histories and retained fixed/random reach counts.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ORC-016     | Tests register only through oracleProperty; fixed constructions and calibrations use the same model and check.                                                                                                                                                                                                                                                                                                                                                                                                    |

Lint, package build, package typecheck, formatting and diff checks pass. The new
oracle is JavaScript; the package TypeScript check does not claim to typecheck
its `.mjs` oracle bodies. The append-only `self-review.jsonl` retains two fixed
test restrictions and three open coverage findings. Design grammar parts,
preservation relation and post-gap analysis are retained in `design.md`.
