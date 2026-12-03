# Run a workflow-evaluation round

For results, start with [what we tested, why, and what changes](EXPERIMENTS.md).
It ties each round to its original issue or agent feedback and separates the
exact product edit from repairs made only inside evaluation projects.

Use the [project brief](../../docs/agent-evaluation-brief.md). The coordinator prepares folders and pinned package archives, launches fresh sessions with existing agent tools, reviews at the normal gates, and records findings. There is no custom agent runner.

1. Copy [ROUND.template.json](ROUND.template.json) and the [findings ledger](FINDINGS.template.md) into a new folder under `~/oracle-research/oracles-workflow-evals/rounds/`.
2. Select a scenario recipe and a Claude/Codex model matrix, including stronger and weaker profiles. Build and hash both matching package pairs. Record the exact subject delta, fixture revision, profile settings and repetition count before launching either condition.
3. Prepare equal starting repositories with separate baseline and planted-change commits. Use [BRIEF.template.md](BRIEF.template.md) for each participant. Keep the [review sheet](REVIEW.template.md) and answer controls outside participant folders.
4. Launch a fresh session for each scenario/profile/condition/repetition using only its brief path. Keep the model and settings fixed within each old/new pair, with common case budgets and review rules. Record the orchestration's session ID and available trace location. Counterbalance condition order across pairs.
5. Read `FOR-USER.md` when a session stops. Resume that same session only with an actual decision or an already-approved answer. A retry gets a separate ledger entry.
6. Inspect the diff and command artifacts, run common independent checks, complete both review sheets and write findings. Label any unverified path evidence. Report both first-attempt outcomes even if neither succeeds.

Compare old/new results within each exact client/model profile before looking across profiles. Record stronger/weaker model identities separately from effort settings. Use repeated fresh pairs for claims about instruction improvements; a one-pair matrix is a scouting round. Four profiles and two package conditions require eight sessions per case per repetition. Freeze the count and model mix before running, and report every cell.

For instruction necessity, add a no-extra-Oracles-guidance control. Keep the task, semantic contracts, executable behavior, checks and bookkeeping common; remove Oracles skills, workflow/agent instructions and method directives from the brief. Name what remains available, including CLI help and unchanged tests. Score the same user objective, not conformity to instructions withheld from that arm. A later no-guidance extension of an existing matrix must retain its separate block identity.

Check actual initial session exposure before scoring an instruction-removal arm.
Instructions can be injected from the coordinator's project even when fixture
files, archives and Git history contain none. A fresh child or a no-history flag
does not prove isolation. Preflight each launch mechanism, retain its exposure
receipt, and exclude contaminated attempts from instruction-necessity claims.
The [first removal attempt](rounds/2026-11-30-guidance-ablation.md) records this
failure and its separate verified repair results. The [isolated follow-up](rounds/2026-11-30-isolated-ablation.md) records the fresh-project exposure preflight and the replacement block.

Start with [source selection](cases/source-scope.md); its [first completed pilot](rounds/2026-11-30-source-scope.md) records the controls and limits. Later rounds can use real-library setup, refactor, review, planted-defect and toolchain recipes from the [earlier onboarding notes](/Users/kyle.mathews/oracle-research/handoffs/onboarding-benchmark-notes.md).

The [first four-profile matrix](rounds/2026-11-30-model-matrix.md) records old/new results under stronger and weaker Claude/Codex profiles, including the separate permission-blocked handoff. Use it as an example of retaining outcomes without claiming an improvement from a shared-success scouting case.

The [completed extra-work comparison](rounds/2026-11-30-visible-extra-work.md)
records sixteen direct-child attempts across two diagnosis tasks and the same four
profiles. Both versions produced the core diagnoses; scope, proposal and boundary
findings remain separate. Its missing control is an already-adopted cost promise
with an authorized repair, because diagnosis tasks that withhold approval cannot
test whether agents stop unnecessarily when authority is settled.

The [settled-cost follow-up](rounds/2026-11-30-adopted-cost.md) completed that
control with eight fresh direct-child attempts. Both instruction versions repaired
the oracle at the exact supplied allowance, without another approval request.
The synthetic contract is a task premise, not an upstream adoption receipt.
This option-only repair does not establish a broader instruction advantage.

Keep task artifacts and temporary files under home, not `/tmp`. Never put credentials, private review keys or a participant's sibling results in the brief.

## Shell receipts

The first pilot exposed two avoidable shell mistakes: returning before a background check starts, and assigning zsh's read-only `status` variable. For future rounds, keep the launch shell waiting and use task-specific variable names. This block is a recipe, not a new runner:

```sh
task_trial_dir='<this trial folder>'
task_check_dir=$(mktemp -d "$task_trial_dir/logs/check.XXXXXX")
mkdir -p "$task_check_dir/tmp" "$task_check_dir/cache"
TMPDIR="$task_check_dir/tmp" XDG_CACHE_HOME="$task_check_dir/cache" \
  pnpm oracle:gaps --out "$task_check_dir/report" > "$task_check_dir/run.log" 2>&1 &
task_check_pid=$!
printf '%s\n' "$task_check_pid" > "$task_check_dir/pid"
printf 'pid=%s log=%s/run.log\n' "$task_check_pid" "$task_check_dir"
if wait "$task_check_pid"; then task_check_exit=0; else task_check_exit=$?; fi
printf '%s\n' "$task_check_exit" > "$task_check_dir/exit-code"
```

Read the new log lines through the agent tool while that shell remains active. The original pilot briefs and package packs are frozen; this recipe is a follow-up from their findings.
