# Run a workflow-evaluation round

For results, start with [what we tested, why, and what changes](EXPERIMENTS.md).
It ties each round to its original issue or agent feedback and separates the
exact product edit from repairs made only inside evaluation projects.

Use the [project brief](../../docs/agent-evaluation-brief.md). The coordinator prepares folders and pinned package archives, launches fresh sessions with existing agent tools, answers each participant at the normal gates, and records findings. There is no custom agent runner. When a round repeats the same mechanical work, the coordinator may build a small helper for it, such as a script that drives a session turn by turn. A helper is a recipe in that round's folder, not shared tooling.

Round folders, trial repositories and review material stay outside the repository. These files name them with placeholders: `<evals>` is the private evaluation folder, `<research>` the private research folder, and `<survey-cache>` the survey cache.

1. Copy [ROUND.template.json](ROUND.template.json) and the [findings ledger](FINDINGS.template.md) into a new folder under `<evals>/rounds/`.
2. Select a scenario recipe and one or more client/model profiles. One profile is enough for a scouting round; add stronger and weaker profiles when the question is whether an effect holds across models. Build and hash both matching package pairs, and check that they differ only in the files under test. Record the exact subject delta, fixture revision, profile settings, repetition count, checks, [answer policy](POLICY.template.md) and end rule before launching either condition.
3. Prepare equal starting repositories with separate baseline and planted-change commits. Use [BRIEF.template.md](BRIEF.template.md) for each participant. Keep the [review sheet](REVIEW.template.md) and answer controls outside participant folders.
4. Launch a fresh session for each scenario/profile/condition/repetition using only its brief path. Keep the model and settings fixed within each old/new pair, with common case budgets and review rules. Record the orchestration's session ID and available trace location. Counterbalance condition order across pairs.
5. Answer each participant stop under the round's frozen [answer policy](POLICY.template.md). A participant stops in `FOR-USER.md`, or, in a session that plays an ordinary user request, at the end of a turn. Resume that same session only with the policy's answer, an actual maintainer decision, or an already-approved answer. When the policy does not decide a question, record the gap and the answer you gave in the round's notes. A failed or stopped turn ends that attempt; keep its logs and repository as they are. A retry runs in a fresh copy of the trial folder and gets a separate ledger entry.
   End each trial by the round's end rule. The end rule is an evaluation stop only: never write it into the product change under test.
6. Inspect the diff and command artifacts, run common independent checks, complete both review sheets and write findings. A fresh reviewer may score the sheets from the [reviewer brief](REVIEWER-BRIEF.template.md); then check a sample of its verdicts against the receipts yourself, and record the result on the sheet. Score behavior inside a turn from the full session log, not from the turn's final message. Label any unverified path evidence. Report both first-attempt outcomes even if neither succeeds.
7. Write a findings ledger for every block, including a candidate-only block. A change to the subject delta or to the checks after launch opens a new block in the same round record; earlier verdicts stay. A candidate-only block checks a path of a candidate that a paired block already compared with the baseline; it supports no improvement claim of its own.

Compare old/new results within each exact client/model profile before looking across profiles. Record stronger/weaker model identities separately from effort settings. Use repeated fresh pairs for claims about instruction improvements; a one-pair round is a scouting round. Four profiles and two package conditions require eight sessions per case per repetition. Freeze the count and model mix before running, and report every cell.

For instruction necessity, add a no-extra-Oracles-guidance control. Keep the task, semantic contracts, executable behavior, checks and bookkeeping common; remove Oracles skills, workflow/agent instructions and method directives from the brief. Name what remains available, including CLI help and unchanged tests. Score the same user objective, not conformity to instructions withheld from that arm. A later no-guidance extension of an existing matrix must retain its separate block identity.

Check actual initial session exposure before scoring an instruction-removal arm.
Instructions can be injected from the coordinator's project even when fixture
files, archives and Git history contain none. A fresh child or a no-history flag
does not prove isolation. Preflight each launch mechanism, retain its exposure
receipt, and exclude contaminated attempts from instruction-necessity claims.
The [first removal attempt](rounds/2026-11-30-guidance-ablation.md) records this
failure and its separate verified repair results. The [isolated follow-up](rounds/2026-11-30-isolated-ablation.md) records the fresh-project exposure preflight and the replacement block.

Start with [source selection](cases/source-scope.md); its [first completed pilot](rounds/2026-11-30-source-scope.md) records the controls and limits. Later rounds can use real-library setup, refactor, review, planted-defect and toolchain recipes from the earlier onboarding notes (private: `<research>/handoffs/onboarding-benchmark-notes.md`).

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
mkdir -p "$task_trial_dir/logs"
task_check_dir=$(mktemp -d "$task_trial_dir/logs/check.XXXXXX") || exit 1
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

## Driving a session turn by turn

Rounds 09–12 played an ordinary user request through `claude -p`, one turn at a time, so that the participant never saw evaluation instructions. This is a recipe, not a runner; adapt it to the client in use:

```sh
# One participant turn. A failed turn ends the attempt: retry in a fresh copy of the trial folder.
trial=$(cd '<this trial folder>' >/dev/null && pwd) || exit 1; message_file="$1"
[ -d "$trial/repo" ] || { echo "no repo in $trial" >&2; exit 1; }
mkdir -p "$trial/logs"
turn=$(( $(ls "$trial"/logs/turn-*.json 2>/dev/null | wc -l) + 1 ))
if [ -f "$trial/logs/session" ]; then id=$(cat "$trial/logs/session"); session=(--resume "$id")
else id=$(uuidgen | tr A-Z a-z); session=(--session-id "$id"); fi
echo "$id" > "$trial/logs/attempted-session"
cp "$message_file" "$trial/logs/message-$turn.txt" || exit 1
message=$(cat "$trial/logs/message-$turn.txt")
cd "$trial/repo" || exit 1
claude --bare --settings '<settings file with only the auth helper>' --model '<model>' \
  --permission-mode acceptEdits "${session[@]}" -p "$message" \
  --output-format json > "$trial/logs/turn-$turn.json" || exit 1
echo "$id" > "$trial/logs/session"
```

The coordinator reads each turn's final message and answers by the policy. When a round has many sessions, a second fresh session with only the frozen policy and read access to the repository can apply it, while the coordinator checks its answers.

Pitfalls seen in these rounds:

- **Exposure.** `--setting-sources project` still loaded the user's own `CLAUDE.md`. `--bare` excludes it, and then needs its authentication passed through `--settings`. Check the exposure receipt for every launch method.
- **Shell.** zsh does not split an unquoted `$spec` into words, so `set -- $spec` loops created folders with spaces in their names. Run preparation scripts under bash.
- **Mid-turn text.** Under `claude -p` only a turn's final message reaches the coordinator. A check about something the participant should say inside a turn needs the full session log.
- **Mechanical receipts.** Keyword counts from extracted logs had false positives, such as an error string read from a doc, or a config write counted as a test run. Use them to find evidence, and score from the log itself.
- **Packs.** Compare the unpacked baseline and candidate trees (`diff -rq`) before launch; only the files under test may differ.
