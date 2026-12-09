# Resolve every targeted mutant request

This is a deterministic CLI experiment, with no agent comparison. Kyle approved
the behavior before oracle authoring and production edits. It follows the
selection investigation and [PR #236](https://github.com/TanStack/oracles/pull/236).

## The practical problem

`--only` asks the gap checker to judge specific mutants. A typo previously
selected nothing and still printed a successful zero-gap result. Mixing a known
ID with a typo silently dropped the typo. Explicit `--only=` instead ran the
whole check. None of these outcomes tells the caller what was requested.

## Exact change

The parser preserves an explicit empty selector. The shared pure selector
recognizes requested IDs against generated mutants and explicitly loaded
authored mutants, and refuses the whole request if any selector is unknown or
empty. The refusal names the unmatched selectors and gives a recovery action.
The runner supplies the loaded authored catalog before running the baseline.

Known IDs retain their outcomes: generated and applicable authored targets run
their owners, known unowned targets remain warnings, and a loaded stale authored
patch remains `does-not-apply`. This is recognition, not a claim that a target is
owned or applicable. Repeated `--only`, stable keys and ambiguous display IDs are
outside this approved product change.

## Evidence

The new oracle failed on unchanged production: 12 of its initial 62 tests
reported the intended selector violation. A prior reserved test-name setup
failure is retained separately and is not RED. After the repair, the oracle was
strengthened to include empty generated catalogs and authored IDs that were not
loaded. Fixed and random campaigns use the same driver, model and budget.

All six authored regressions are law-killed: dropping unknown IDs, accepting a
mixed known/unknown request, forgetting loaded authored IDs, treating empty as a
full run, dropping known generated IDs, and omitting unmatched names.

All eleven real CLI controls pass. Five refusal controls exit 2, write a refused
report, and execute zero test drivers. The other controls cover a full run,
known generated, known unowned, stale authored, applicable authored and mixed
generated/authored selections. Positive controls establish that the driver
marker works. An earlier fixture attempt could not resolve `@tanstack/oracles`;
its blocked result is retained, followed by the corrected linked fixture.

A separate fixed-seed sample calls the before and after parser/selector on the
same 1,000 generated requests. All 466 invalid requests were accepted before
and refuse afterward; all 534 valid requests preserve their generated selection.
That share describes this bounded grammar, not the frequency of user mistakes.

The [product decision and final verification](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/packages/oracles/docs/decisions/only-selection.md)
record baseline totals, full mutation inventory, exact file identities and
checklist evidence. The neighboring extra-work/classification baseline also
passes all 326 tests. Lint, package typecheck and build pass.

## What the result supports

The approved refusal behavior and known-target controls pass. This is no
measurement of instruction quality or agent performance, and it is not a
whole-CLI coverage claim. Other parser responsibilities, key assignment,
sampling and runner ownership retain open mutation evidence. Those gaps remain
review work; stating a limit does not close them.

The proposed [initial PR scope](https://github.com/TanStack/oracles/blob/ce50102308bd94598dda46233873f07abcae7a4e/docs/initial-pr-scope.md) is concrete.
Merge readiness remains unproven pending the coverage review and a review tied
to the final commit. No commit, publication or merge is part of this experiment.

Artifacts, including every setup attempt, PID, command, report and self-review
finding: `<research>/2026-12-01-only-selection-uz9cr3zf`.
