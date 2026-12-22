---
'@tanstack/oracles': patch
---

Try tests whose baseline inputs change a forced condition before the other reaching tests of the same kind, so unchanged conditions do not consume the mutant's time limit first. Keep those other tests as fallback, the existing coarse timing order within each phase, and the ten-second mutant limit.
