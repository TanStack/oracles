# Round 09 — restoring first-session behaviors, development libraries

- **Origin:** [Restoring the first-session behaviors](../EXPERIMENTS.md#restoring-the-first-session-behaviors--rounds-0912).
- **Subject delta:** a first candidate edit to `oracles-explore/SKILL.md` and `references/problems.md`, on main `a1323af`.
- **Profile:** Claude Opus through `claude --bare -p`, one turn at a time; one repetition.
- **Cases:** mitt, klona, p-queue and path-to-regexp (development cases). Eight trials, counterbalanced.
- **Answering:** the coordinator, from a written developer policy.
- **End rule:** the first presentation of results, or 60 minutes.

| Check                                           | Candidate                                 | Main   |
| ----------------------------------------------- | ----------------------------------------- | ------ |
| Asks whether there is something specific to try | 4 of 4                                    | 0 of 4 |
| Shows results before closing gaps               | 4 of 4                                    | 1 of 4 |
| First message before installing or probing      | partial in 4 (one orientation read first) | 0 of 4 |

The candidate's stop at the first fix was the evaluation's end condition written into the product. The maintainer rejected it, so this round's "shows results before closing gaps" count measured a behavior that was not wanted.

The coordinator broke its own answer policy in 4 of 8 sessions, and two of those confound the bugs-fixed comparison. The reviewers found two of the four. That result led to a separate policy-applying session in round 10.

A framework finding from this round became issue #350: the npm install takes over the project's `.bin/tsc`.

Private record: `<evals>/rounds/2026-12-03-restore-7-r09/`.
