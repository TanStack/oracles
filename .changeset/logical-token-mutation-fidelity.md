---
'@tanstack/oracles': patch
---

Make logical binary swaps match literal token edits, including JavaScript precedence and short-circuiting. Omit edits that would produce invalid JavaScript.

Keep repeated-local mutation evidence sound after regrouping and avoid multiplying nested logical alternatives in generated source. Rerun earlier gap reports containing logical chains: their mutations used the original AST grouping.
