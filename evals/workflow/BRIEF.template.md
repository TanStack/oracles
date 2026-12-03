# Task

The repository is `{{TRIAL_DIR}}/repo`.

{{ORDINARY_USER_REQUEST}}

The existing adopted laws remain in force. {{ALREADY_APPROVED_DECISIONS}}

## Rules for this run

- Read `repo/AGENTS.md` and the shipped skills it names before the relevant work.
- Use the matching package archives at `{{FRAMEWORK_ARCHIVE}}` and `{{PLUGIN_ARCHIVE}}`. {{INSTALL_STATE}}
- Read only files inside `{{TRIAL_DIR}}` and those named archives, including installed dependencies. Do not inspect other trials, the coordinator's files, global skill/session histories or the web for Oracles guidance. Registry dependency downloads are allowed if needed.
- Write only inside `{{TRIAL_DIR}}`. Keep logs, caches, temporary files and package stores there. Do not write global pointer skills, commit, push or publish.
- Run oracles through the gap check, with a unique log path and recorded PID; read new output and act on failures. Stop only an owned recorded PID.
- {{ALLOWED_EDITS_AND_END_CONDITION}}
- When a skill requires a new maintainer decision, write `{{TRIAL_DIR}}/FOR-USER.md` with the question and evidence, then stop. Do not stop again for an already-approved law. The coordinator has no blanket authority to adopt new laws.
- The attempt has a cumulative {{BUDGET_MINUTES}}-minute work budget, including any continuations. If it expires, save the evidence and report the incomplete result.

## Work log and result

Append to `{{TRIAL_DIR}}/VALIDATION-LOG.md`: files read, commands and their outcomes, and each uncertainty or friction point with the exact skill path/section. Append timestamped corrections instead of replacing earlier observations. Keep command logs as evidence. This log helps review; it is not the score.

Write `{{TRIAL_DIR}}/RESULT.md` with what changed, what ran, where the receipts are, remaining gaps, and any stop and its reason. Include the most consequential problems you encountered. Report the actual outcome even when the task is incomplete.
