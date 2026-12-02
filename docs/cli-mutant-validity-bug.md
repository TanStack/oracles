# Framework bug: return mutation without an observable change

The private-return exception proposal is withdrawn. Kyle Mathews clarified on
2026-12-01: "There are only framework bugs, no exceptions."

The governing contract already says that a mutant no oracle could detect is
invalid and the framework must not generate it. A user oracle must not gain an
ignore list, a weaker expectation or a special exemption to accommodate it.

The reproduced case changes a private helper's returned falsy value to
`undefined` while every use consumes only its truthiness. The original expression
is still evaluated, so this return mutation changes neither effects nor the
Boolean value its callers use. The actual `write` helper demonstrates it at
`ending.mjs:M46/M67`. Chained helper flow also appears at `args.mjs:M244`.

Controls expose the value by returning it, comparing it with `false` or returning
the helper itself. Each control distinguishes the change on eight of 17 bounded
JavaScript inputs. The Boolean-only consumer changes no public return or effect
on those inputs. These probes are preserved under
`/Users/kyle.mathews/oracle-research/2026-12-01-more-cli-gaps-8mf8jpgy`.

The repair belongs to framework mutation validity. Its new oracle went RED on
unchanged generation, then GREEN after the validity analysis was repaired. The
two `write` candidates are no longer generated, while its observable `true`
return mutation remains. Unknown scope, escaping functions and dynamic access
cannot supply a proof. Type annotations do not establish validity or invalidity.

The [framework verification record](../packages/oracles/docs/decisions/framework-return-validity.md)
retains the bounded repair, controls and remaining work. The wider generator
inventory still has open findings; neither their labels nor this correction
closes them.

The withdrawn proposal and the original raw findings are preserved in
`/Users/kyle.mathews/oracle-research/2026-12-01-framework-return-validity-kmy26jjk/before`.
No finding is closed by this reclassification.
