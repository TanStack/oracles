# Initial workflow-evaluation PR

The initial draft PR contains the small reusable evaluation workflow and the
approved CLI changes. It does not introduce an agent-process runner.

- **Evaluation workflow:** project brief, trial/round/review templates, scenario
  recipes, a pinned source-selection fixture, and the findings from completed
  Claude/Codex rounds. Existing agent tools execute sessions; manifests retain
  settings, package identities, attempts, failures, interventions and limits.
- **Repeated `--source`:** accumulate repeated and comma-separated values,
  validate every path, and select each canonical file once. This fixes the
  silent loss of one source seen in the onboarding feedback.
- **Extra-work advice:** retain the measured site counts and affected test,
  describe only the observations tried, direct a later public observation,
  and use an adopted cost law when applicable. This addresses Manuel's
  registration example without inventing a performance threshold.
- **`--only` validation:** refuse unknown, mixed-known/unknown and empty
  selectors before baseline tests; preserve known target outcomes. This
  addresses the false zero-gap success investigated alongside PR #236.
- **Standard argument parsing:** use Node's built-in parser. Malformed commands
  print a clear error, exit 2 and leave existing reports untouched. Successful
  argument resolution still enables normal report output. This removes the
  custom output-recovery grammar Kyle questioned.

The gap-fixing work also strengthens effective-option/default, native-pool,
cache-reuse, key/sampling, report-evidence and error-ending oracles. Cache reuse
has its own approved law: an unchanged second parse reads no package manifests.
These are deterministic product checks, not additional agent comparisons.

The [framework return-validity repair](../packages/oracles/docs/decisions/framework-return-validity.md)
addresses generated return mutations with no observable effect. It follows the
existing validity guarantee; no exception to the application oracles is adopted.

Each fix includes its approved decision, oracle-first evidence, authored
regressions and CLI controls. Help, setup guidance and CI discovery follow the
new behavior. The experiments do not establish a general instruction advantage.

Merge readiness is **not ready under the repository's gap-closure rule**.
Focused behavior checks pass, but the broader inventory still retains report
and implementation-choice questions, synchronous loop timeouts and unowned
runner code. The [gap-closure record](../packages/oracles/docs/decisions/gap-closure.md)
supersedes the earlier inventories and retains the remaining keys. Their
presence does not show a parser failure, and the parser controls do not close
them. The initial integration record identifies the tested code commit and all 26
selected regression controls. An independent final-head review remains open.
The [integration record](../packages/oracles/docs/decisions/initial-pr-review.json)
also records all 1,298 passing baseline tests across the 12 selected oracle files.

Before merging: resolve the coverage findings under the repository rules,
review the complete proposed diff at its final commit, add the release note,
and run the required PR checks. The initial PR is for review. Merging has not been requested.

## Follow-ups after the initial PR

Subprocess mutation transport and new performance work remain separate. The
initial PR preserves the merged runtime and evidence-store changes from main.
It does not add the proposed copying-cost law or apply its candidate speedup.
Known gaps remain recorded; opening this draft does not close them.
