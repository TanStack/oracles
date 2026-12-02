# Native worker-pool cache reuse

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01:

> Repeated parsing with unchanged dependency metadata reuses the worker-pool
> decision without rereading package manifests.

The gap inventory found mutations that removed cache reuse while retaining the
correct worker pool. The earlier functional oracle checked pool selection and
invalidation; it did not promise a cost for repeated parsing. This decision adds
that focused promise. It does not change the pool-selection or invalidation laws.

The new `oracle-gaps.native-pool-cache` property in
[`gap-report-native-pool-oracle.property.test.mjs`](../../oracle-gaps/gap-report-native-pool-oracle.property.test.mjs)
performs two parses without changing the fixture between them. The second must
return the same pool and make zero `readFileSync` calls on fixture `package.json`
files. A scoped forwarding mock counts actual filesystem calls and preserves
their real contents and failures. Metadata `stat` calls and the number of cold
manifest reads remain unconstrained. The existing property independently checks
that relevant changes invalidate the decision.

The histories cover ordinary and native dependencies, direct/dev/peer/deep edges,
scoped/hoisted/linked packages, cycles, absent packages and ignored optional or
transitive-dev edges. A calibration adds one warm manifest read, which the law
must reject. The production implementation already fulfills the decision; this
is oracle strengthening, so no production RED or repair is claimed.

This is a filesystem-read promise, not an elapsed-time promise or an
instrumentation-site ratio. Its driver observes the current synchronous manifest
read boundary; it does not claim coverage of arbitrary alternative filesystem
APIs or native-binary loading. The bounded real-filesystem probe and mutation
results are retained with the [gap-closure record](gap-closure.md).
