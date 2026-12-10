---
'@tanstack/oracles': patch
---

gap CLI: `--audit-reuse <fraction>` checks the evidence store. A check judges that fraction of the operator mutants whose runs came from the store again, from fresh runs that look up nothing, and gives the fresh outcome in its report. A note names each mutant whose stored runs gave another outcome, which means that the store missed one of its inputs, and `results.json` counts the audited mutants in its `evidence`. `--audit-reuse 1` audits every such mutant.
