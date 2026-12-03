# Standard argument parsing

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-01:

> Use Node's built-in argument parser, print a clear error and exit 2 for
> malformed commands, and use --out only after parsing succeeds.

This revises the earlier requirement to recover a report destination from a
malformed command. Argument refusals now leave earlier report files untouched.
Once argument resolution has succeeded, later refusals still use the resolved
report directory. Unknown `--only` targets therefore retain their existing
report-shaped refusal before baseline tests.

The manual token loop, partial-argument problem state and output-recovery helper
are removed. `node:util.parseArgs` owns option boundaries, types, unknown options,
positionals and equals splitting. The wrapper retains the declared option names,
repeated source collection and existing semantic validation. No dependency is
added. Source flags still accumulate, comma lists still work, canonical aliases
still collapse, and inline values retain embedded equals signs.

Values beginning with a dash use inline syntax when Node requires it:
`--seed=-1`, `--source=--filename.ts`. A missing value before another option is
an actionable syntax refusal; no separate recovery grammar guesses which later
tokens were meant as `--out`. Node syntax errors become `Refusal`; unexpected
runtime failures retain their internal-error category.

## Oracle-first evidence

Evidence is in
`/Users/kyle.mathews/oracle-research/2026-12-01-close-cli-gaps-nv_1dzsu`.
The base is `0175017bf0fbae54441bbf58474ebe2e330768d7`; these are uncommitted
working-tree changes. The earlier gap ledger and parser snapshots are retained.

The approved law delta was recorded in `design.md` and `ledger.jsonl` before
production changed. The revised oracle on the old parser fails 60 of its 127
tests under the intended laws (`standard-parser/red`). The new parser passes
all 678 tests in the focused seven-file baseline (`standard-parser/green`).
That baseline includes source collection, only-selection, option defaults,
argument refusals, native pools, keys/sampling and report classification.

Eleven real malformed-command controls exit 2, name the faulty input and retain
the existing report/error files byte-for-byte. They cover missing/ambiguous
values, unknown options, positionals, bad counts, empty seeds, separated negative
seed syntax and boolean values. Eleven existing target-selection CLI controls
also pass, including unknown targets, unowned targets and stale authored patches.

Four additional real checks preserve repeated and aliased sources, a literal
`--out` filename supplied inline, a filename containing `=`, and `--seed=-1`.
Their receipts are in `standard-parser/cli-preservation.json`. Together these
controls verify that the simpler parser retains the approved source/selection
behavior while malformed commands remain reportless.

The older static oracle's argument cases are updated to assert that malformed
commands leave earlier output untouched. Its unrelated analysis/instrumentation
cases remain in their existing CI shards. Subsequent gap-closing runs and their
remaining inventories are retained separately; no whole-CLI zero-gap claim is
made by this parser decision.
