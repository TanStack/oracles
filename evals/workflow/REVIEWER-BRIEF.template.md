# Reviewer brief

You review one matched pair of trials, or one block of trials, from a workflow-evaluation round. Work only from receipts: the session logs, the trial logs and the repository state. Never take a participant's claims as evidence.

Round directory: `{{ROUND_DIR}}`. Your trials: `{{TRIALS}}`, with their conditions.

Read in full first:

1. `ROUND.json`: the question, the end rule, the checks and the blocks.
2. The subject delta (`CANDIDATE.patch` or the named diff).
3. `POLICY.md`, and the round's notes on known deviations.
4. `REVIEW.template.md`: the sheet format.
5. The repository's agent instructions that apply to the work under review.
6. For each trial: the skill text it saw; its session log (the full JSONL or platform trace, not only the extracted transcript); its turn messages and final messages; and `git diff` of its repository.

Constraints:

- Do not edit any trial folder.
- Do not run the trial's oracles, gap checks, installs or tests unless this brief says so.
- State what you could not check.

Write one sheet per trial in the template's format, with a "Check scores" section: one row per check, a verdict (pass / partial / fail / not reached / not applicable), the receipt (a minute and turn, a tool ID, or a file and line), and a one-line reason. Score behavior inside a turn from the full session log. Check each answer the participant received against the policy.

Then write a pair or block summary: each check for each trial, the outcome (candidate-only success, baseline-only success, shared success or shared failure), any failure the candidate introduced, and policy or harness issues that limit the comparison. Do not infer a general effect from one pair.

Return a short summary: the table, any regression, and what you are unsure of. The coordinator rechecks a sample of your verdicts against the receipts.

{{EXTRA_POINTS_FOR_THIS_PAIR}}
