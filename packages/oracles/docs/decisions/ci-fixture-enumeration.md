# CLI fixture enumeration and argument refusals

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-02: export the
generated `devBuild` helper so its exact return remains public. The proposal
was a private-to-exported fixture change; the response was “continue”.

The shared static and end-to-end fixture previously declared a private
helper. When every reference demanded only a Boolean value, the return-validity
proof withheld its `false` to `undefined` mutation. The enumeration model
still expected that mutation. Exporting the helper makes the two exact return
values distinguishable without changing production or deleting an expected
site. The private-helper domain remains in the return-validity oracle.

## Preservation and parts

The design-grammar trigger is the change to an existing model's fixture
domain. The preservation relation is named laws: keep enumeration, ownership,
probe classification, and key checks over the generated fixture. Checkpoints
remain the static analysis and the real CLI report. Every history label,
operator expectation, seed, and run budget remains in place.

The relevant parts are the rendered helper, its export, and its return-site
observations. The helper supplies the old probe form. The export exposes its
exact return even where generated calls use only truthiness. The model's
site list predicts source, function, line, operator, and order independently
of the instrumenter. The witness is a helper returning `false` after its
environment lookup throws: replacing that value with `undefined` changes
the exported result, while both are false in a Boolean context.

The domain delta replaces the private shared helper with an exported helper.
It does not claim that the two domains allow the same observations. The
alternative was to keep the helper private and expand the independent model
to express return-value validity. The selected form preserves the existing
site list with one fixture declaration change.

The static oracle now declares ownership of `analyze`, `keyAndSelect`,
`parseArgs`, and `instrument`, which its existing laws describe. Without
that metadata the gap checker refused the attempted verification before
running a baseline.

## Refusal checkpoint

The existing decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01
requires a clear error for malformed commands without report recovery.
The end-to-end check still required report files for an argument-resolution
refusal, despite its law statement already containing the approved rule.
The check now requires output artifacts only after argument resolution.
It retains exit-code, cause, recovery-action, stack-trace, stdout, and
done-line checks. Refusals after argument resolution still owe their report.

## Evidence boundary

CI on `0e77bbc5869f90c8966e24ebb13e4a9d88bd173e` supplies the failing
enumeration and refusal counterexamples. The two saved static enumeration
counterexamples and the saved `outsideSource` and `setupThrows` end-to-end
counterexamples pass on Arca. Each replay invokes the gap checker with the
printed seed, property, unit, and path. They establish baseline compatibility
for those histories; their sampled formatter mutation is unowned and supplies
no mutation-coverage evidence.

The full static attempt stopped at its unchanged 590-second bound before a
complete report. It supplies no passing full-suite or mutation-closure claim.
The [verification record](ci-fixture-enumeration.json) preserves source hashes,
replay outcomes, the public-return probe, and the incomplete attempt.
These are compatibility checks, not a full module-gap inventory. The Windows
daemon determinism timeout and subprocess mutation transport remain separate
open findings. No timeout or test budget changes are part of this repair.
