# Issue 387: final merge review

The user requested publication and merge. No pull request existed for the
branch. Independent production and packaging reviews found two source
regressions and one runtime-helper gap. The branch is not ready to merge.

## Findings and evidence

1. Escaped identifiers bypassed the raw-text optional-call token allocator.
   The generated scope oracle failed on the unchanged implementation with a
   parameter spelled `__oracle\u004fptionalCall0`. The allocator now reserves
   decoded AST identifiers as well as raw source text. Plain and escaped
   source-binding constructions pass after the repair.
2. The optional-call arrow wrapper in a default parameter changes sloppy
   direct-eval scope. A variable declared by that eval becomes invisible to
   a later parameter. The new scope oracle still reports this defect. Its
   current result is 14 passing tests and four failing tests. No scope
   exclusion, altered expected value or disabled test hides this finding.
3. A hoisted user-defined CommonJS `require` replaced the binding used by
   the injected native bootstrap. An added copied-source construction failed
   on the unchanged bootstrap. A module wrapper now isolates original user
   declarations from the bootstrap while preserving the five CommonJS
   arguments, receiver, source header and original directive prologue. All
   75 runtime-source oracle tests pass after the repair.

The packaging reviewer checked the dry-run package manifest: all seven new
runtime/helper files ship, and property-test files and self configs stay
excluded. The reviewer found no worthwhile mechanical simplification. The
CI selectors cover the component and transport oracles, but CI must still
establish the Windows time budget.

## Design decision before merge

Preserving `this`, `arguments`, `super` and `new.target` with an arrow does
not preserve direct-eval variable declarations. Another local rename cannot
repair that scope change. Removing those histories or excluding valid
parameter defaults would hide the defect.

Two concrete scopes are available: retain this PR's complete optional-call
refactor and redesign its parameter handling, or separate that refactor into
a follow-up while shipping runtime source delivery. The latter requires a
coordinated split of schemata, the shared switch and their oracle claims,
with the existing recursive-call work preserved for the follow-up. No such
split was performed without the user's decision.

The pull request remains a draft. Earlier comparison and gap reports retain
their original source hashes and do not establish readiness of the final
merge-review snapshot. No exhaustive mutation sweep was restarted.
