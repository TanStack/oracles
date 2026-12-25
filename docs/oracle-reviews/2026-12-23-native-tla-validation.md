# Validate the model before using it as an oracle

The native integration now has independent model-validation evidence as well
as migration evidence. **Sixty finite configurations produce their expected
outcomes with both tla-ts and independently pinned TLC checkers.** Fifteen
positive configurations complete their searches with matching distinct-state
counts. Forty-five negative configurations produce their named counterexample.
A parser, evaluation, resource or different-property failure does not count as
a successful negative control.

The real truncate registration now checks its model's state and action
properties during preparation. An invalid model cannot supply its oracle
graph. This supplements the production refinement check and its calibrations;
neither side substitutes for the other.

## Independent protocol exploration

These checks use the original protocol specifications and configurations,
without the generated oracle-history prefix restriction used by Model D's
migration probe:

- Receipt settlement: three safe configurations, seven formal faults and
  the known handler-own-demand self-wait reachability control.
- IndexedDB retirement and deletion: the existing 21-case manifest, including
  both retirement policies, the deletion queue, checker controls, faults,
  challenged stronger claims, and conditional progress.
- Initial readiness: four safe configurations and nine weakened rules, with
  all configured state and temporal properties retained.

The receipt model exhausts its original 30-state held and 16-state unheld
safe graphs. Retirement exhausts 333,984 states for the finish policy and
386,688 for the suppression policy. The fairness-based progress check
exhausts 3,496 states and passes. Removing its fairness assumptions produces
the intended `CallersEventuallySettle` counterexample. The progressive lazy
readiness configuration exhausts 11,426 states. Each positive graph's distinct
state count agrees between the two engines; matching counts alone are not a
claim of graph identity.

The sources already establish these expectations:
`review-evidence/cache-receipt-tla/evidence.md`,
`review-evidence/deletion-tla/checks.json`, and
`docs/contributing/oracle-reviews/progressive-source-readiness-tla/README.md`
in the DB checkout. No law, fault expectation, fairness assumption or
production implementation was changed to clear a failure.

## Validate the native observation layer too

The truncate observation layer extends the receipt protocol with Collection
status, observation stage, and the existing row/event promises. Its prior
invariants only checked the inherited receipt state. They were insufficient
validation of the added status and observation rules.

`TruncateValidation.tla` states those existing promises separately from the
transition and ALIAS definitions. Its state invariants check boundary types,
replacement rows, the held optimistic row, the later empty replacement,
publication agreement, reentrant entry, exact status sequence, and final
keys. Action properties check terminal loading errors, preservation intent,
readiness intent, final reentrant intent, and a later replacement's inability
to revive an error.

These clauses come from the two existing truncate laws, their checkpoints,
and their fixed payloads. They add no transition, state variable, input-prefix
constraint or fairness assumption. The design-grammar preservation relation
is the same allowed observations and actions, keeping the receipt state,
Collection status, observation stage and authored intent in their existing
roles. Many properties are enforced by the correct transition definitions
by construction; their formal-fault controls demonstrate that a wrong
transition or projection breaks the separately stated property.

The three positive held/unheld/reentrant graphs pass both engines. Twelve
wrong TLA variants must fail their intended property: revive a failed run,
ignore preservation, use the first intent in either family, revive an error
on the later replacement, keep old rows, drop the held row, retain a later
row, disagree at publication, miss reentrant entry, duplicate readiness, or
keep the wrong key. These mutate the formal model itself, separately from
corrupting production observations or mutating production code.

The model-preparation probe establishes a bijection between each original
and validated graph. It preserves every state identity relationship, action
label, edge multiplicity and ALIAS value across all 38 states and 92 edges.
Engine fingerprints differ between root modules; requiring equal fingerprint
strings would confuse engine identity with model behavior. No hidden state
identities are merged by this comparison.

## Compatibility findings

TLC 1.7.4 rejects the `ALIAS` configuration keyword used by the native
models. All 45 original configurations were independently checked with the
original checksum-pinned TLA+ 1.7.4 distribution, revision `5a47802`.
The three native graphs and twelve formal faults were checked with pinned
TLC revision `7c00e6c`, which accepts their configuration unchanged. The
initial three configuration failures are retained in the receipt rather
than counted as successful validation. There is no automatic checker fallback.

The checkers also label action-safety counterexamples differently: TLC
reports an action-property violation, while tla-ts can label it a liveness
violation. Both reject the same named property and provide a counterexample.
This label difference does not establish a progress claim.

The previously observed failed-ALIAS diagnostic remains a separate adapter
limit. A successful exploration status alone must not be described as proof
that every alias evaluation succeeded.

## Reproduce

The [runner](native-tla-validation/run.py) builds scratch copies from the DB
checkout. It does not modify the checkout, install packages, or copy
credentials. Supply the installed `tla@0.0.24` module and both external JARs:

```sh
python3 docs/oracle-reviews/native-tla-validation/run.py \
  --db /path/to/tanstack-db \
  --engine /path/to/tla/dist/index.js \
  --tlc-classic /path/to/tla2tools-1.7.4.jar \
  --tlc-native /path/to/tla2tools-7c00e6c.jar \
  --output /tmp/native-model-validation
```

The output directory must be new. Every checker invocation has a 300-second
external deadline. The runner rejects unfinished positive searches and
requires matching positive distinct-state counts. Both engines permit
terminal states, matching the original TLC `-deadlock` policy; this does
not establish deadlock freedom or add scheduling fairness.

The JAR checksums, exact model/configuration hashes, expected outcomes,
state counts and counterexamples are in the [validation receipt](native-tla-validation/results.json).
The prepared-graph comparison is reproducible with:

```sh
node docs/oracle-reviews/native-tla-validation/compare-prepared-graphs.mjs \
  /path/to/installed/@tanstack/oracles \
  /tmp/native-model-validation/models \
  /tmp/native-model-validation/prepared-graphs.json
```

## Actual registration with model validation enabled

The full same-seed production mutation campaign was repeated after enabling
these model properties. Run `8f6ac829091a` passes all 69 registered tests
and retains all 63 baseline killed keys, with the same one additional kill
as the earlier native migration. It judges the same 1,292 mutant keys and
still reports 813 gaps. The [stable-key comparison](native-tla-validation/registration-comparison.json)
records the final payload hashes and each prior killed key. This confirms
that validating the model did not reduce the existing production checks.

Explicit ESLint, the repository's changed-file oracle lint, and a focused
TypeScript check pass. The scripts' regenerated native model/configuration
payload matches the tested payload. The final versioned runner was also
executed end to end and reproduced all 60 expected outcomes. No production implementation
changed, so there is no production defect RED/GREEN claim.

## Scope

This validates the three protocol families used by the current conversions,
the adjacent deletion/checker controls, and the native truncate observation
layer within their explicit finite bounds. It does not audit every TLA file
in either repository, independently validate every Model D or retirement
row-projection clause, or prove that the stated laws meet every application
need. It establishes no unbounded result and no production liveness under
unstated fairness.

The expanded validation runner is a reproducible prototype stage; it is not
yet a repository CI job. The actual truncate preparation does enforce its
new model properties on every run. Production behavior is still judged by
the ordinary oracle and gap check. No production bug or new unexpected
semantic counterexample was found in this pass.
