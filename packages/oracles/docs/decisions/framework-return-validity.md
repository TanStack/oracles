# Framework repair: invalid return-value mutations

This record preserves the experiment at the source snapshot and base named below.
Its hashes, test counts and mutation IDs describe that historical run; they do
not identify the current branch. Later parser and review repairs supersede
implementation details here. Current verification is recorded separately in
[review repairs](review-repairs.md).

Kyle Mathews clarified on 2026-12-01: "There are only framework bugs, no
exceptions." The earlier private-return exception proposal is withdrawn.

The existing checklist already requires the framework not to generate a mutation
that no oracle could detect. This repair enforces that requirement. It introduces
no ignore list, accepted survivor, relaxed application oracle or opt-out flag.

## Reproduction and repair

The generator emitted two changes to `write` in `ending.mjs`: evaluate its
returned `false`, then substitute `undefined`. Both callers consume the returned
value only as a Boolean. The same expression still executes, and both values are
falsy, so the generated change cannot alter an observation through those calls.
An exact-value caller, exported helper or escaping helper can expose the change.

The new framework oracle builds programs from independent tables of literal
values and observer capabilities, then calls the real instrumenter. On unchanged
generation it fails 27 of 85 tests under `return mutation validity`. It retains
positive controls for observable values. The subsequent grammar also includes
multiple parentheses and sloppy-script reflection, giving 91 tests.

`return-validity.mjs` now proves when a returned-value candidate has no possible
observable effect through its uses. It reads lexical bindings and runtime
coercion rules, never annotation types. It handles falsy numeric/string/Boolean,
null and bigint literals, follows Boolean demands through wrappers and logical
conditions, and validates every reference to the function. Export, value escape,
reassignment or dynamic scope prevents that proof. Module scope supplies strict
semantics: sloppy-script `arguments.callee` can expose a function without naming
its binding, and the oracle keeps that mutation as a control.

The instrumenter applies the proof before generating the candidate. The normal
`return true` mutation in `write` remains, because replacing it with `undefined`
does change what the caller sees. A direct probe on the actual `ending.mjs`
confirms that the two false-return candidates disappear while the true-return
candidate remains. These are corrected generation results, not law kills.

A regression that restores the old generator condition is rejected by the new
oracle. The original application oracle is unchanged. The CLI's code-identity
inputs include the new validity module so cached evidence cannot outlive changes
to its proof. The new oracle is discovered by the local fast command and both
Linux and Windows CI filters.

## Bounds and remaining work

The final generated grammar covers twenty-one consumer forms, thirteen literal
values, three helper spellings, type wrappers, type-only references, multiple
returns, parameter annotations and their erasure. A second property tests the
unresolved-binding boundary. It checks one selected return per program, with two
bounded public input histories and effects.
It does not decide validity for arbitrary programs. Chained helper flow such as
`holdsAddon` remains a separate framework investigation; it is not exempted.

All eleven fast oracle files pass their latest baseline: 1,130 tests, no
nondeterministic tests reported. All fourteen authored regressions are rejected,
including restoration of invalid generation. The final module sweep kills 187 of
216 mutations and retains 29 open findings; all 164 previously killed module
keys remain killed. The earlier six-source sweep used the preceding 91-test
oracle draft and exposed substantial additional generator coverage work. Their
different scopes and test versions must not be combined as one inventory.

The exhaustive two-observer probe covers 108 programs: the original generator
emits 36 inert candidates, the repaired generator emits none of those, and all
72 observable candidates remain. This is the measured share of that explicit
bounded grammar, not an estimate of real-world frequency.

The 33,395-case existing validity suite passed its initial baseline. Its repeated
instrumented baseline exceeded ten minutes and was stopped by its recorded PID;
that compatibility run is incomplete and is retained as a feedback-loop defect.
No whole-framework zero-gap or merge-readiness claim follows from the focused
repair. The exact scopes, hashes, open findings and controls are in
[`framework-return-validity.json`](framework-return-validity.json).

The first daemon verification attempt also reproduced a socket-path bug: a long
TMPDIR yields `connect EINVAL` instead of a usable daemon. Its error log remains
preserved, and cold runs verify the return-validity repair independently.

Evidence root:
`/Users/kyle.mathews/oracle-research/2026-12-01-framework-return-validity-kmy26jjk`.
It retains RED, the failed daemon attempt, cold GREEN, the authored restoration
regression, the compatibility run, the full inventory, source snapshots, the
design parts and the append-only ledger. The initial test draft preceded the
written parts record; that process deviation is retained in `design.md`.
