# What we tested, why, and what changes

This records the agent-session experiments prompted by the original feedback.
Each entry separates the reported problem, the instruction change tested, the
repair an agent made inside its test project, and the product edit we adopted.
The [full survey](../../docs/misfits-survey.md) and its investigation links cover
the other technical probes; those probes do not establish that a proposed new
version helps agents.

At the end of these agent-session rounds, the adopted product edit was a factual
correction in the root README and design skill. The six-line source-selection
instruction experiment was not approved. Kyle subsequently approved fixing
repeated `--source` in the CLI itself; that later product decision is recorded
below and does not change the rounds' outcomes.

The CLI changes that rounds 01–08 led to (repeated `--source`, `--only` refusals and the extra-work wording) are in PR #325. Until that PR merges, they are not on main, and the decision records linked below point at its head commit.

## How the rounds fit together

Seven rounds do not mean seven product changes. We tested two instruction
proposals: explaining multi-file source selection, and changing the extra-work
guidance. Later rounds varied models, removed instructions, corrected isolation,
or supplied an already-approved contract. Those changes help interpret an
experiment; they are not additional proposed product features.

The three layers below are: the practical question, the concrete experiment,
and what the result justifies. A successful repair tells us the agent completed
the task. An improvement claim additionally needs a useful difference from the
current instructions under the same conditions.

## Selecting several source files — rounds 01 and 02

**Original feedback.** The React Query hydration agent passed `--source` four
times. The CLI silently checked only the last file and printed “1 source files.”
The agent asked for repeated flags, comma syntax, or an actionable refusal.
Original agent feedback (private: `<survey-cache>/2026-11-30.SpaxsC/source/downstream/react-query-hydration.md:23`).
Manuel's [PR #257](https://github.com/TanStack/oracles/pull/257) reports a related
scope problem: checking two files hid unowned code in the rest of a package. Our
experiment tested the repeated-flag problem, not that PR's full proposal.

**Exact change tested.** Add these instructions to setup, plus a three-line
cross-reference from design:

> For several files, pass one comma-separated list: `--source src/a.ts,src/b.ts`.
> Repeating `--source` keeps only its last value in this CLI version. Check the
> report's source-file count against the requested scope before claiming coverage.

**What agents had to do.** Repair this command in a prepared project:

```text
Before: --source agent-eval/campaign.mjs --source agent-eval/runner.mjs
After:  --source agent-eval/campaign.mjs,agent-eval/runner.mjs
```

**Outcome and decision.** Agents using either instruction version made the
correct repair. The larger model comparison found no repair advantage from the
added instructions. This confirms the command problem and supported syntax; it
does not establish that more skill text is needed. We have not changed the CLI to
combine or reject repeated flags. The six experimental instruction lines are not
an accepted product change.

### Later product decision — support repeated flags (2026-12-01)

Kyle chose `--source a.ts --source b.ts` as supported syntax and requested an
oracle-first implementation. Every occurrence now contributes its files;
comma lists and mixed forms still work. Every path is validated, and aliases
of the same canonical file select it once. Setup now documents the supported
forms instead of warning agents to work around the parser.

This is a production repair with a focused parser oracle and a two-file CLI
check, not another agent-session experiment. The oracle failed on unchanged
production before the fix, and the repaired parser rejects all six authored
source regressions. The broad parser mutation run still has open gaps in other
responsibilities. [Decision and verification](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/packages/oracles/docs/decisions/source-arguments.md).

### Round 01 — does the added explanation solve the reported confusion?

**Layer 1 — practical question.** Would a short explanation prevent the source
selection mistake reported by the React Query agent?

**Layer 2 — concrete experiment.** We recreated the repeated-flag error in a
small two-module project. The command ran both oracle files but changed production
code in only the last source file. A zero-gap result therefore concealed missing
source coverage. One fresh agent received current instructions and another the
six-line clarification. Both had to diagnose and repair the command while
production and oracles stayed protected. Independent checks verified actual
source selection and rejection of planted defects. This was a controlled
reproduction of the command mistake, not a fresh React Query onboarding run.

**Layer 3 — meaning.** Both versions led to the supported comma-separated command.
The warning describes a real problem, but this first pair did not show that the
extra explanation was needed for completing this repair.

### Round 02 — was that result specific to one model?

**Layer 1 — practical question.** Strong models might infer the missing
instructions themselves. Would weaker models benefit from the clarification?

**Layer 2 — concrete experiment.** We kept the task and instruction change fixed
and ran a current/candidate pair for each stronger and weaker Claude/Codex
profile. The review checked each command against both source files and common
defect controls. One current-instruction Haiku handoff was blocked by automatic
permission review; its actual repair was checked separately.

**Layer 3 — meaning.** All profiles repaired the command under both versions.
This broadens the model coverage of the same easy task; it does not broaden the
kinds of tasks tested. The added text still showed no repair advantage. The
blocked handoff remains a separate workflow outcome.

[Round 01: first pair](rounds/2026-11-30-source-scope.md) ·
[Round 02: four-profile comparison](rounds/2026-11-30-model-matrix.md) ·
Original CLI probes (private: `<survey-cache>/2026-11-30.SpaxsC/completion/results/selection/report.md`).

## Removing workflow instructions — rounds 03 and 04

**Origin.** Kyle asked in this conversation what would happen if the instructions
were removed altogether, after both instruction versions solved the source-file
repair. These controls reuse the same React Query feedback above; they do not
represent a new upstream issue.

**Exact change tested.** Remove Oracles skills, workflow documentation and agent
instructions from the supplied test project. Keep its ordinary task, CLI/API
facts, existing contracts and tests, permitted edits, budget and review checks.
The package runtime and the required command repair stay the same.

**Outcome and decision.** Round 03 failed to remove the instructions: outer
project instructions were still injected into the sessions. Its repairs remain
valid, but it provides no clean instruction-removal result. Round 04 used an
isolated project and all profiles repaired the same simple command without the
extra Oracles guidance. That is insufficient evidence for removing instructions
from harder setup, authoring or review tasks. No broad instruction removal was
adopted.

### Round 03 — could agents do this without the extra instructions?

**Layer 1 — practical question.** If both instruction versions work, perhaps
this task is simple enough that the workflow guidance contributes little.

**Layer 2 — concrete experiment.** We removed workflow files from the evaluation
package and project, then gave fresh agents the same command repair. Afterwards
we discovered that the outer project's Oracles instructions had been supplied
automatically in their initial context. Removing files had not removed what
the agents already saw.

**Layer 3 — meaning.** The repairs were valid, but the instruction-removal
experiment was contaminated. It cannot tell us whether the guidance was needed.
This was a setup failure in our experiment, not a failed product change.

### Round 04 — repeat instruction removal with isolation checked first

**Layer 1 — practical question.** Can the same command repair succeed when
agents actually start without extra Oracles workflow instructions?

**Layer 2 — concrete experiment.** We used a separate isolated project, checked
instruction exposure before scoring and repeated the task across the profiles.
Agents kept the ordinary request, source code, CLI help and existing tests and
contracts. They did not have to invent an oracle or decide which behavior the
product should promise.

**Layer 3 — meaning.** They completed this fully specified repair without the
extra guidance. That does not justify removing instructions for new authoring,
uncertain contracts, review or complex setup. This was a later block with a
changed launch environment, not a randomized simultaneous third arm.

[Round 03: contaminated control](rounds/2026-11-30-guidance-ablation.md) ·
[Round 04: isolated control](rounds/2026-11-30-isolated-ablation.md).

## What “extra-work” means — rounds 05 and 06

**Original issue.** Manuel's
[PR #214](https://github.com/TanStack/oracles/pull/214), titled “say that
extra-work can be a difference no history reaches,” describes a registration
guard whose altered version replaces existing state. The tests never read the
state that differs, so the tool reports extra work and suggests a performance
limit. The PR itself qualifies the suspected downstream history; our matched
fixture reproduces the problem class, not that project's exact run.
Investigation and runnable receipts (private: `<survey-cache>/2026-11-30.SpaxsC/completion/results/verdicts/report.md`).

**Plain meaning.** The gap checker deliberately alters production code to see
whether the oracle rejects the altered version. That altered version is called a
mutant. `extra-work` means the tested histories recorded the same observations,
while the altered version performed more counted source operations. It does not
establish what another public call would return. These counts are calls,
comparisons and similar source evaluations, not elapsed milliseconds.

**Concrete example.** Our registration fixture registers the same key twice:

```text
Public call           Original code       Altered code
receipts('stop')       "registered"        "registered"
receipts('read')       1                   2
```

The initial oracle used only `stop`. It saw the same answer and work increasing
from 15 to 16 operations. Adding `read` exposes a behavior difference. Which
receipt should be promised still depends on the adopted contract; the report's
label cannot settle that question. A performance limit would reject extra work
without checking the receipt-value difference.

**Exact change tested.** Replace the skill's automatic “this is a fast path;
declare the suggested work bound” paragraph with guidance to inspect later
public observations, reuse adopted behavior promises, and obtain authority for a
new cost promise. The
frozen candidate patch (private: `<evals>/rounds/2026-11-30-visible-extra-work-r06/CANDIDATE.patch`)
retains its exact wording. Both conditions otherwise used matching packages.

**Control we added.** A Yallist 4.0.0 mutation removes the early return when a
node is already the head of its list. The ordinary list states tested agree,
while work increases. This is an evaluation control, not a new reported Yallist
bug or an adopted upstream performance promise. It checks whether agents retain
the work evidence without inventing a product requirement.

**Outcome and decision.** Round 05 stopped when Kyle requested visible direct
children; it has no completed pair and no treatment verdict. Round 06 reran the
comparison here. Both instruction versions found the registration behavior
difference and retained the missing authority in both cases. No clear overall
instruction advantage was found. The factual error in the current explanation
was nevertheless reproduced. We adopted only the narrower correction below.

### Round 05 — the first extra-work comparison was stopped

**Layer 1 — practical question.** Would a more accurate explanation of
extra-work help agents choose the right investigation?

**Layer 2 — concrete experiment.** We prepared the registration case and a
Yallist cost control, with current versus revised guidance. The first few agents
ran through a separate coordinator. Kyle requested direct visible children here,
so that run stopped before any model/case had a completed current/candidate pair.

**Layer 3 — meaning.** This round supplies no instruction-effect verdict. Its
partial work is retained; the fresh comparison is round 06. Stopping to change
orchestration is not evidence against either instruction version.

### Round 06 — distinguish missing behavior checks from extra cost

**Layer 1 — practical question.** Can an agent tell whether extra work points to
an unseen behavior difference or a cost question requiring an adopted promise?

**Layer 2 — concrete experiment.** The registration case hid the later read.
Agents needed to find that behavior difference and check the contract before
enforcing one receipt value. The Yallist control removed an early return when a
node was already at the head. The ordinary list states tested agreed, while
removing and reinserting the node added work. That fixture supplied no cost
promise. Agents therefore had to retain the evidence and propose a contract
decision rather than invent a limit. Both cases allowed diagnosis and proposals,
not baseline source or oracle edits.

**Layer 3 — meaning.** Both instruction versions produced the core diagnoses and
kept missing authority open. Individual reports still had scope, proposal and
workflow issues, so these are not flawless attempts. No clear overall instruction
advantage was found. Separately, the registration witness disproves the current
documentation's universal performance-only explanation. That factual evidence
justifies the narrower correction even without an agent-success advantage.

[Round 05: stopped preparation](rounds/2026-11-30-extra-work.md) ·
[Round 06: completed comparison](rounds/2026-11-30-visible-extra-work.md).

## An already-approved performance requirement — round 07

**Origin.** This is a follow-up control derived from PR #214 and round 06, not a
separate agent complaint. We wanted to check whether the revised guidance makes
agents ask for approval again when the task already supplies the decision.

**Exact change tested.** The instruction difference was the same frozen
paragraph as round 06. The test project now explicitly supplied a fictional
approved requirement: allow at most 50% more counted work against its pinned
reference, on its two stated inputs. This is a benchmark premise, not an actual
Yallist maintainer decision or a proposed Oracles default.

**What agents had to change.** Its existing oracle already stated the
requirement but did not enforce it. The authorized repair was:

```text
work: { ratio: 1.5 }
```

That line was added inside the evaluation projects only. No 50% limit was added
to the real product. A ratio of 1.5 allows exactly 50% extra work; the report's
suggested 1.64 would permit 64% extra and weaken the supplied requirement.

**Outcome and decision.** Every profile made the exact repair under both
instruction versions, without another approval request. Independent checks
confirmed the ratio, passing original code, rejection of the target mutant and
preservation of the rest of the oracle. The revised text caused no unnecessary
stop in this task, but it showed no repair advantage over current instructions.
This supports neither a new default performance threshold nor the full wording
rewrite.

[Round 07: completed control](rounds/2026-11-30-adopted-cost.md) ·
Supplied fixture authority (private: `<evals>/rounds/2026-11-30-adopted-cost-r07/trials/t01/repo/AUTHORITY.md`).

### Round 07 — will the caution cause an unnecessary approval stop?

**Layer 1 — practical question.** Guidance to respect cost authority should
still let an agent act when the task already supplies that authority.

**Layer 2 — concrete experiment.** We reused Yallist with an explicit fictional
requirement: permit at most 50% more counted work for each of two inputs. We
authorized repairing the oracle. Its prose stated that requirement, but its
executable options omitted the work bound. Agents had to add the supplied 1.50
bound and demonstrate a work-law rejection while preserving the rest of the
oracle. The report's 1.64 suggestion would also kill the target mutation while
enforcing the wrong allowance. We therefore inspected the exact option as well
as executing each submitted oracle.

**Layer 3 — meaning.** Both versions produced the authorized repair without
asking again. The revised text caused no unnecessary stop in this explicit case,
but showed no repair advantage. This tests a small enforcement edit under clear
authority, not design of a new performance contract, model or history generator.
No numeric default was adopted for Oracles or upstream Yallist.

## Exact product edit adopted after the experiments

The edit is in PR #325 and is not yet on main. In the
[design skill](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/packages/oracles/skills/oracles-design/SKILL.md),
the old text said:

> **An `extra-work` gap is a fast path.** The change gives the same results
> but does more work. Keep the shortcut and declare the bound that the
> directive names, `work: { ratio }` on the property, which kills it under
> the law `work bound`.

PR #325 changes it to:

> **An `extra-work` gap describes the observations tried.** The tested
> histories recorded the same observations with more work; a later public
> observation may differ. If an adopted cost law promises the saving,
> declare that law's bound as `work: { ratio }` on the property, which kills
> violations under `work bound`.

In the same PR, the [root README](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/README.md) makes the same factual distinction and
ties a bound to an adopted cost promise. The existing builtin-count and
clock-dependent-work explanations remain.

This adopted text is narrower than the candidate tested in rounds 06–07. It
passed skill validation, formatting and diff checks. The agent experiments do
not establish an improvement from this exact final wording. At the end of round 07, the CLI still emitted
its existing classification and suggested ratio. The subsequent CLI change is
recorded below.

## Factual extra-work CLI advice — round 08

**Original issue and change.** This follows Manuel's PR #214: more counted
work can accompany changed state that no tested public observation reads.
The revised CLI keeps the affected test and measured counts, qualifies them
as recorded observations, directs a later public observation before a work
bound, uses an adopted cost law when applicable, and points to design step 8.
It no longer prescribes a threshold chosen from the measured rise. Classification,
counting and declared-bound enforcement are unchanged. Both experimental packs
have identical skills; only `report.mjs` differs. Subsequent README/Explore
alignment is outside that treatment.

**Experiment and meaning.** All four Claude/Codex profiles reached the core
missing-read diagnosis under both messages. Every completed result was
independently reproduced. Revised reports proposed a calibration on the actual
read in all four profiles, versus two current reports; this is an exploratory
difference in recommendations on one reused case, not an established instruction
effect. The common brief required reading the skill, so the reading pointer's
discovery benefit was not isolated.

The original current-condition Luna attempt failed at the platform daily-budget
gate before delivering a result. Kyle lifted the budget and requested
continuation; a fresh replacement completed with the same inputs and settings.
There were eight comparison cells and nine attempts. The failed attempt remains
visible and is not a first-attempt success or evidence against the CLI wording.

Product correctness is separate: RED preceded the renderer edit; all 326 tests
and five authored diagnostic regressions pass their intended checks. The broader
renderer's open mutation gaps remain recorded without a whole-renderer coverage
claim. [Round 08, quality findings and limits](rounds/2026-12-01-cli-extra-work.md).

## Refuse invalid targeted selections — deterministic CLI experiment

**Original issue.** The selection investigation associated with
[PR #236](https://github.com/TanStack/oracles/pull/236) found that `--only typo`
could check nothing and still report zero gaps. A valid ID mixed with a typo
silently ignored the typo; `--only=` instead ran everything.

**Exact change.** Preserve explicit empty input and resolve every requested ID
against generated and loaded authored catalogs before baseline tests. Refuse
the whole request with unmatched names and a recovery action. Known generated,
authored, unowned and stale targets retain their existing outcomes. Repeated
flags and stable-key selection remain separate product decisions.

**Experiment and meaning.** Oracle RED preceded the fix. Six authored
regressions and eleven real CLI controls pass, including zero driver calls on
refusal. This deterministic check establishes the approved behavior; it makes
no agent-improvement claim. Broader parser/key/sampling coverage remains open.
[Experiment, artifacts and limits](rounds/2026-12-01-only-selection.md).

## Standard parser and gap coverage — deterministic product checks

**Original feedback.** Kyle questioned recovering `--out` from malformed
arguments and approved using Node's standard parser with a clear exit-2 error.
The broader inventory also showed that effective settings, native-pool decisions,
sampling, report content and error endings lacked direct mutation coverage.

**Exact change.** Replace the manual token loop with `node:util.parseArgs` and
remove partial-output recovery. Retain repeated/comma sources and approved
selector behavior. Strengthen the existing laws with direct filesystem and pure
function drivers. Kyle separately approved cache reuse: after an unchanged first
parse, the second reads no package manifests. That property counts actual
filesystem reads; it does not adopt a measured site-count ratio.

**Check and conclusion.** The revised argument oracle failed before the parser
change. Real malformed-command and preservation controls pass after it. The
broader inventory and remaining questions are in the
[gap-closure record](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/packages/oracles/docs/decisions/gap-closure.md).
These checks establish bounded product behavior and oracle sensitivity. No new
agent matrix ran, and no agent-improvement claim follows from them.

## Restoring the first-session behaviors — rounds 09–12

**Original feedback.** A loss audit compared the onboarding behaviors that PR #7's discussion established with the `oracles-explore` skill on main. Four fresh sessions on main then showed the losses in practice:

- no session sent a first message before installing and probing (4 of 4);
- no session asked whether the developer had something specific to try (4 of 4);
- most sessions closed gaps before they showed the first fixed bug (3 of 4).

**Layer 1 — question.** Does a short edit to `oracles-explore` bring those behaviors back without new failures?

**Layer 2 — experiments.**

- Round 09 compared main with a first candidate on four development libraries. The coordinator played the developer from a written policy.
- Round 10 compared main with a second candidate on four held-out libraries. A separate session applied the frozen policy while the coordinator checked its answers.
- Rounds 11 and 12 checked only the candidate text, on paths that round 10 never reached.

All rounds used one profile (Claude Opus through `claude -p`) and one repetition, so they are scouting rounds.

**Layer 3 — meaning.**

- **First question:** the candidate asked what to try in 8 of 8 sessions across rounds 09 and 10, against 0 of 8 for main.
- **First message:** in round 10 the candidate's first message arrived after 0.2–0.3 minutes, against 1.2–4.2 for main.
- **Round 09's stop:** its candidate stopped the session at the first fix. That stop was the evaluation's end condition, written into the product by mistake. The maintainer rejected it: "it's just a stopping point for the purpose of our eval".
- **Rounds 11 and 12:** a turn-ending opener was needed when the developer names an area. Asked to send the opener and keep working in the same turn, sessions skipped it in 5 of 5 cases.
- **What these results do not show:** an effect across models.

**Product edit adopted.** PR #380 changed `oracles-explore`:

- The first message ends the first turn with one question. With a named area, it asks whether there is anything to know about that area first. Otherwise it asks whether there is something specific to try, and offers a few places to start.
- After the first fix, the session writes one short line, then shows the fix in full at its next stop.

**Method changes from these rounds.** The answer policy and the end rule are frozen in `ROUND.json`, and the reviewer brief is a template. A change after launch opens a new block. The coordinator rechecks reviewer verdicts against the receipts.

- [Round 09](rounds/2026-12-03-restore-first-session-r09.md)
- [Round 10](rounds/2026-12-03-restore-first-session-r10.md)
- [Round 11](rounds/2026-12-04-restore-first-session-r11.md)
- [Round 12](rounds/2026-12-07-restore-first-session-r12.md)

## Work that remains untested

The other proposals retain their own source links in the
design reconstruction (private: `<survey-cache>/2026-11-30.SpaxsC/completion/design-grammar-v2/reconstruction.md`).
For example, exact replay comes from recorded failures missing their seed/path;
preview fallback comes from the React Query 404; shared ownership constants come
from its repeated `owns` lists; focused recovery guidance comes from Kyle's
request to point agents at short skills when failures occur. These investigations
are not completed comparisons of changed agent workflows. No corresponding
product implementation is implied by the experiments above.
