# Round 10 — restoring first-session behaviors, held-out libraries

- **Origin:** [Restoring the first-session behaviors](../EXPERIMENTS.md#restoring-the-first-session-behaviors--rounds-0912).
- **Subject delta:** the second candidate (no stop at the first fix), on main `ba926fae`. The unpacked packs differed only in the two skill files.
- **Profile:** Claude Opus, `claude --bare -p`, one repetition.
- **Cases:** dequal, ms, cookie and p-map, held out from candidate development. Eight trials, counterbalanced.
- **Answering:** a fresh session applied the frozen policy with read access to the repository. Reviewers found no deviation from the policy.
- **End rule:** the policy session replies `END` when a reported fix shows runs before and after, or when the session offers to ship. Otherwise the trial ends at the 60-minute budget.

| Check (candidate / main)     | dequal    | ms           | cookie    | p-map        |
| ---------------------------- | --------- | ------------ | --------- | ------------ |
| Minutes to the first message | 0.2 / 1.8 | 0.3 / 1.2    | 0.3 / 2.0 | 0.3 / 4.2    |
| Asks what to try             | yes / no  | yes / no     | yes / no  | yes / no     |
| Stops on "walk-through now?" | no / no   | no / no      | no / yes  | no / yes     |
| Elapsed-time claims right    | yes / yes | yes / partly | yes / no  | yes / partly |

All eight sessions fixed bugs oracle first.

- **Mid-round decision:** the maintainer decided not to count tool calls before the first message against an agent. The first-message check was rescored as minutes, and the frozen wording was kept beside the new score.
- **Framework leads:** issues #352 (gaps hidden as bounded-work kills), #353 (`--only` keeps only its last value) and #354 (a replay for each failing law).

Private record: `<evals>/rounds/2026-12-03-restore-7-v2-r10/`.
