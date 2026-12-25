---
'@tanstack/oracles': minor
---

Add an experimental `@tanstack/oracles/tla` adapter that uses a finite TLA or
`.tla.ts` specification as an oracle's executable model. Preparation has
explicit worker, state and transition budgets; trace checking preserves
nondeterministic paths and uses the existing oracle replay and gap workflow.
