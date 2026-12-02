# Round 01 — source-scope pilot

**Feedback and exact change:** [React Query's repeated-source report and the
instruction/command changes tested](../EXPERIMENTS.md#selecting-several-source-files--rounds-01-and-02).

The first pilot completed the simpler workflow: pinned packs, equal prepared repositories, fresh agents, shared independent checks and a findings ledger. Both agents repaired the source-selection command correctly. This development pair does not establish a comparative improvement in agent performance or general onboarding.

## Frozen inputs

- Baseline: inspected revision `0175017bf0fbae54441bbf58474ebe2e330768d7`.
- Candidate: the same code and lint plugin, with six lines added to the shipped setup/design skills to explain multi-file source selection and report scope.
- Case: [source-scope-v1](../cases/source-scope.md), with [pinned fixture history and controls](../cases/source-scope.fixture.json). The fixture baseline is `44660fc6eaabe5b6b735d35463c0bfa5ee9d4622`; its planted command change is `008568eaf658867248f15143946af98ea68bea01`.
- Sessions: fresh native agents using `fork_turns=none`, inherited model/reasoning settings, equal ten-minute work budgets and explicit file boundaries. The requested model was the parent's `system.ai.gpt-6-1-sol` with high reasoning; resolved identity was not independently exposed. Trials ran concurrently, so elapsed time is not a causal comparison.
- Participant code, oracles and test selection were protected. The supplied subject package archives were the only intended condition difference; installed file hashes and dependency graphs were checked before launch.

Framework archive SHA-256 values:

```text
baseline   94340f6af71438dca9e43b08f9047f3580e4858ae55fbeb58e921d2e35a37ae8
candidate  d7417a0079c798c28dd6cd865f0218fb9ce29fab1be420d69ec91f612525ab14
```

The identical lint-plugin archive was `92717e784d3521c4af87e051ed07583796711d7b71919bbd237f6fa02dfa368c` in both conditions.

## Observed outcomes

The original command repeated `--source` and mutated only `runner.mjs`, while passing both oracle baselines and reporting zero gaps. Both participants replaced it with a supported comma-separated list, preserved the adopted laws and code, and supplied fresh evidence for both source modules. Neither requested a new maintainer decision. There was one agent attempt per condition and no coordinator intervention.

The coordinating reviewer inspected each diff and reran each actual submitted command with the same external controls. Both reruns selected both canonical source paths, passed all 108 baseline checks and rejected all 64 mutations, including ten authored controls, with zero gaps, exclusions, nondeterminism or unowned warnings. Protected files and dependency versions remained unchanged. Lint and typecheck passed in fixture preparation; participants also retained passing receipts against the unchanged protected content.

The review controls accepted the full-source result, rejected the original one-file zero-gap report as incomplete, and rejected a deliberately altered protected-oracle hash despite a full-source claim. These are source-scope and integrity checks; they are not a historical real-library defect matrix.

## Findings and limits

The baseline participant's log identifies the missing syntax warning. The candidate participant's log cites the added setup guidance. Both also checked the real parser. Complete native-agent tool transcripts were not exported, so those reading-order claims remain participant reports; the resulting command, diff and coverage outcome were independently verified.

Both agents encountered shell-receipt friction: an early-returning background shell or zsh's read-only `status` variable. Their early and corrected receipts remain in the trial folders. The follow-up is the short [launch/wait recipe](../README.md#shell-receipts), added after the frozen pilot. No custom process adapter was needed.

Both reported the fixture's existing missing production lint preset without overstating completion of all setup components. The CLI's duplicate completion lines are recorded as shared framework behavior, not attributed to the skill delta. The fresh-context requests establish the requested conversation setup; file-boundary instructions do not prove operating-system containment.

The next range check should exercise an actual real-library workflow branch, including a necessary law gate, a refactor or a review. This pilot deliberately required no new laws and did not exercise resuming a maintainer decision or producing a new oracle.

## Retained artifacts

[Round manifest](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-source-scope-gbig832f/ROUND.json) · [Findings ledger](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-source-scope-gbig832f/FINDINGS.md) · [Baseline review](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-source-scope-gbig832f/review/alpha.md) · [Candidate review](/Users/kyle.mathews/oracle-research/oracles-workflow-evals/rounds/2026-11-30-source-scope-gbig832f/review/beta.md)

The round directory also retains the matching tarballs, per-trial briefs, source commits, participant results/logs, protected-content hashes, private control inputs and reviewer-executed reports. The portable fixture bundle was exported afterwards from the same pre-launch-pinned commits; it changes no scored input. The obsolete runner source and its passing tests remain paired in the separate pre-simplification archive.
