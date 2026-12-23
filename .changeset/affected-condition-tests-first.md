---
'@tanstack/oracles': patch
---

Prioritize deterministic reaching tests when baseline evidence shows that forcing the condition changes its truth value. Retain other reaching tests as fallback within each test kind, with the existing coarse timing rules and ten-second mutant limit. Count completed tests in interrupted copies and run enumerated determinism checks after generated units.
