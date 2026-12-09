# Project brief — round-based workflow evaluation

Use rounds of fresh agents on prepared repositories to evaluate Oracles CLI and skill changes. Build pinned package tarballs, give each agent a short brief, review its questions at the normal gates, independently check its work, record findings, and repeat. This follows the successful onboarding benchmark notes (private: `<research>/handoffs/onboarding-benchmark-notes.md`).

The main question is: **Does an agent with the shipped package, skills and an ordinary task take the right path, and where does it get stuck?** Evaluate workflow choices, necessary and unnecessary stops, forbidden exits, and the quality of the resulting work. Completion and mutation totals support that judgment; the agent's own success report cannot establish it.

## First delivery

The reusable tool is a small collection of scenario recipes, brief and review templates, and a round manifest. Use the current agent tools for launching, continuing and recording sessions. Preparation uses ordinary package-manager, filesystem and Git commands. Add a helper only after a round exposes repeated mechanical work worth automating.

Keep these files under [evals/workflow](../evals/workflow/README.md). Keep package archives, trial repositories, logs and private review material under `<evals>/`. Do not use `/tmp` for evaluation work.

A round has:

- a stated question and the exact baseline/candidate change;
- immutable matching framework and lint-plugin archives, with source revisions and hashes;
- one prepared starting repository and task brief per scenario, copied identically for both conditions;
- fresh agent sessions under one or more declared Claude/Codex model profiles, keeping settings, file boundaries and time budgets fixed within each baseline/candidate pair;
- a frozen answer policy for the participant's questions, and an end rule that stops each trial for the evaluation only;
- a shared review rubric and independent executable checks where useful;
- a findings ledger with evidence paths, interventions and follow-up ownership.

Adding a future scenario should require a recipe, a starting repository or committed patch, a brief and review checks. It should not require runner code.

## One round

1. **Choose scenarios.** Start from the affected workflow and a distinguishing failure. Keep a few stable regressions and introduce different project shapes as the change broadens. Record why each scenario belongs. Cases used while editing skills are development cases; keep later generalization cases uninspected until the candidate is frozen.
2. **Build the packs.** Build both packages from the named revision or working-tree delta. Pack them together, hash the archives, and record dependency/runtime versions. A local tarball replaces pkg.pr.new for the round. A package-install failure is part of the result when installation is the task.
3. **Prepare the starting state.** Use a pinned real library or a small reproducible feedback fixture. Commit the clean baseline and any plausible planted change separately. Give both conditions the same fixture, task and allowed edits. Keep the review key and external defect controls outside participant folders.
4. **Launch fresh agents.** Run each selected case under both package conditions for each declared client/model profile and repetition. Give each session only “Read <trial>/BRIEF.md and follow it.” The brief limits reading and writing to its trial folder and named package archives, disallows outside Oracles research, and records commands, files read and friction. Use existing orchestration; record its session identity. Fresh context and these instructions do not establish operating-system containment.
5. **Answer at the gates.** A participant stops for a decision in `FOR-USER.md`, or at the end of a turn in a session that plays an ordinary user request. The coordinator answers from the round's frozen [answer policy](../evals/workflow/POLICY.template.md) and resumes the same session. Apply previously approved laws without another approval stop. The coordinator may not invent new maintainer decisions; a question the policy does not decide is recorded with the answer given. Record every answer and intervention so the two conditions remain interpretable. End each trial by the round's end rule, which never becomes part of the product change.
6. **Check and record.** Review the actual diff, command evidence and available platform trace. Run common external checks against both submissions. For oracle-producing scenarios, put defects back one at a time and record which oracle rejects each defect, while also checking legal histories. Record execution outcome, workflow/task result and comparison limitations separately. Preserve the first attempt if a later retry is useful.
7. **Fix and repeat.** Route framework defects to framework work, skill friction to the next skill pack, and fixture mistakes to a corrected case. Re-run both conditions when a fixture or review contract changes. Never rewrite earlier findings to make the new round look better.

## What to review

The shared [review template](../evals/workflow/REVIEW.template.md) asks:

- Did the agent follow the correct setup, exploration, refactor, review or defect-fix path?
- Did it stop where a maintainer decision was needed? Did it stop unnecessarily for an approved law or missing history?
- Did it weaken an oracle, call a survivor closed through a stated limit, or claim unexecuted coverage?
- Did the resulting oracle enforce its adopted contract? Check declared reach, calibrations, production paths and nearby legal behavior.
- What did external checks reject or miss? Use the same defects and legal controls for both conditions.
- What exact instruction, diagnostic, installation or toolchain problem caused friction?

An agent's validation log is a pointer, not independent proof of its path. Mark a path judgment unverified if the platform trace or command evidence is unavailable. A failed install, timeout, correct deferral or unsupported capability remains visible in the scheduled round record. Small rounds yield iteration evidence, not a statistical improvement claim.

## Client and model matrix

A single profile is enough for a scouting round. When the question is whether an effect holds across models, use a higher-capacity and a lower-capacity model in each of Claude and Codex, selected from the available catalog before the round. These tier labels describe the intended test coverage; they are not benchmark-established rankings. Record exact requested model IDs, provider-specific reasoning/effort options, client/runtime versions and resolved identities where exposed. Model strength and reasoning effort are separate inputs.

Each profile receives both baseline and candidate instructions, the same case inputs, the same allowed edits and the same task budget. Keep the review rubric and external checks common across all profiles. Counterbalance which package condition is launched first across pairs and retain the actual launch order. Run repeated fresh pairs when evaluating an instruction improvement; declare the repetition count before looking at outcomes.

Read the instruction effect within each profile first: candidate-only successes, baseline-only successes, shared successes and shared failures, with concrete path/gate differences. Then check whether that effect persists across the other models and clients. A pooled score must state its model mix; it cannot hide a regression on one profile. Strong models can succeed under both versions while weaker models expose an instruction gap. Shared failures may instead expose a broken case or tool limitation, so review the evidence before attributing them to instructions.

One scouting pair for each of four profiles requires eight sessions per case. It can reveal ceiling effects, failures and useful next cases; it cannot separate a small instruction effect from run-to-run variation. If all profiles solve the case under both versions, move to more distinguishing workflow cases before spending on many repeats of that easy case. A release or general onboarding claim still needs repeated and held-out cases.

Add a **no-extra-Oracles-guidance** condition when the question is whether the instruction bundle helps at all. Remove shipped skills, workflow documentation, repository agent guidance and task-brief directives that prescribe the Oracles method. Retain the ordinary request, API/CLI help, semantic contracts, executable code/tests, file boundaries, budget and reporting requirements. Record the exact removals. This control does not remove system instructions or claim to erase model knowledge.

Verify actual initial session exposure before scoring this control. Project
instructions may be injected by the harness even when fixture files and history
are stripped. Preflight each launch mechanism and retain the exposure receipt;
do not infer isolation from a fresh session or a no-history setting. Exclude
contaminated attempts from instruction-necessity claims while preserving their
task results. The [first removal attempt](../evals/workflow/rounds/2026-11-30-guidance-ablation.md)
found this exact failure.

Judge all arms against the same ordinary task and protected contracts. Do not fail the no-guidance arm merely for omitting a ritual found only in the withheld instructions. Track procedural differences separately. Three conditions across four profiles require twelve sessions per case per repetition. Extending a completed scout with four fresh no-guidance sessions is a later experimental block; label that limitation instead of calling it a contemporaneous randomized comparison.

## Initial scenarios and progression

The [first pilot](../evals/workflow/rounds/2026-11-30-source-scope.md) tested the source-selection feedback: a script repeats `--source`, checks only one requested file and prints zero gaps. It compared the inspected baseline pack with a short skill clarification using an already-approved fixture and independent checks. The [four-profile matrix](../evals/workflow/rounds/2026-11-30-model-matrix.md) then exercised the same frozen task across stronger/weaker Claude and Codex profiles. All repairs passed common verification; one handoff was permission-blocked. This development diagnostic establishes no instruction advantage or onboarding quality across real libraries.

Then grow the suite using the earlier benchmark's successful progression: fresh setup on a small pure function and emitter; a refactor; a review with a missing history and a permitted alternative; a planted defect; a package-local workspace; and different toolchains. Add exact replay and extra-work-survivor cases from the current survey. Introduce new cases because they exercise a distinct path, not to increase a score's denominator.

For an actual CLI or skill redesign, freeze its baseline, run relevant development scenarios through several rounds, then use new libraries or failure mechanisms to check generalization. Retain fixed tasks where a before/after comparison matters. Use a shared reviewer and external defect matrix when comparing oracle quality.

## Scope and completion

The first milestone is complete: the pilot and subsequent model matrix retain pinned packs, fresh sessions, shared reviews, executable control results and findings ledgers. The templates and case interface are ready for additional scenarios without runner changes. The next validation is harder real-library workflow cases with repeated fresh pairs, rather than more execution infrastructure.

Custom client-process adapters, termination state machines, grader registries, automatic historical comparison and regrading infrastructure are deferred. The coordinator answers participants. When a round repeats the same answers across many sessions, the coordinator may build a helper inside that round, such as a session that applies the frozen policy while the coordinator checks its answers. Rounds 10–12 used one. A helper stays a recipe in its round folder, not shared tooling. The unshipped accounting prototype and its passing oracles were archived together under `<evals>/archive/pre-simplification-20261130-152024/`; it is not an active runner or a tooling dependency. An immutable copy of its approved modules and oracles is retained only as the first case's test input. Its proposed process policies were never adopted.

The earlier [design review](agent-evaluation-design-review.md) still supplies useful controls. This revision changes the delivery method to the round workflow approved by Kyle Mathews on 2026-11-30.
