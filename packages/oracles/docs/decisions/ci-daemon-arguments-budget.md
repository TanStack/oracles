# Daemon argument witness budgets

The two failed checks on PR #325 at
`74a1eacfca9698b673329521dbfea7a279f8b476` timed out in
`oracle-gaps.daemon-arguments > determinism` after 12 seconds:
[Linux shard 4](https://github.com/TanStack/oracles/actions/runs/46985744159/job/143842023185)
and [Windows](https://github.com/TanStack/oracles/actions/runs/46985744159/job/143842023215).
Both jobs had the same sole failing test.

The oracle enumerates cold and daemon commands, each with and without Node's
end-of-options marker. The framework gives an enumerated property one
aggregate determinism test. All four histories therefore ran twice inside
one 12-second test. A direct Linux probe measured each command, including
cleanup, at 1.16–1.48 seconds. Eight such commands already approach the limit
on that machine; the CI logs demonstrate the timeout on slower runners.

Each command shape now registers the same adopted argument-meaning law
separately. The four histories and eight determinism driver executions stay
in place. Each determinism test runs one history twice within the unchanged
12-second limit. Each registration retains its required states and gets a
refusal calibration, so there are four calibrations instead of one. The
model, check, observation checkpoint, ownership, process budget, fixture
creation and daemon cleanup remain the same. This partitions the work; it
does not reduce CLI startup cost or claim a faster whole-file run.

A wrong daemon-forwarding control exposed another driver defect: a refusal
report has no `options` object. Optional access now records absent source and
output fields so that the argument-meaning check can reject them. The driver
previously threw while reading that report. Correct reports produce the same
observations.

The preservation relation is the same argument-meaning observations for all
four command shapes. No model state, rule, history axis, checkpoint, or
expected value changes. The registration IDs change to name each shape.
The design-grammar triggers do not fire: this changes registration boundaries
and strengthens refusal observation, without changing the model or adding a
law. The alternative of splitting the framework's enumerated determinism
unit would change its documented registration contract and affect other
oracles; this repair stays within the receiving witness.

The [verification record](ci-daemon-arguments-budget.json) records source
hashes, the exact tested command set, baseline results and hostile controls.
The focused gap check judges the existing argument-composition regression.
The forwarding controls physically restore wrong CLI code in a disposable
snapshot because the existing subprocess mutation-transport limit remains
open. They establish that the real-process check rejects those wrong paths;
they do not establish mutation coverage for subprocess code. Their selective
runs leave the separately supplied argument-composition mutant not observed
and are not gap-closure evidence.

This repair does not complete the separate CI-007 static-owned verification
attempt or the independent final-head review. Linux and Windows CI must verify
the new registration boundaries on the pushed head.

## Main integration

After the repair was pushed, PR CI could not start because main advanced to
`7ad4013eb84b989c23eb51c9739c5e0f05c6a087` (PR #326). The only merge
conflict contains the report oracle's law metadata. The resolution retains
this branch's approved malformed-argument statement and authority, and main's
updated limits. The executable oracle and fixture changes merge automatically.

The merged oracle pair passes lint and formatting. Both shard partition
checks pass. The saved `outsideSource` and `setupThrows` replays also pass
through the gap checker with their original seed, property, unit and path.
Their sampled formatter mutation is unowned, so these two runs establish
baseline compatibility only. The verification record includes the merged
source hashes and replay results.
