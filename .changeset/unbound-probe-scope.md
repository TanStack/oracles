---
'@tanstack/oracles': patch
---

Record only probes bound to a property's declared or measured states, so unrelated probes no longer cause determinism failures. Compare reached and entered bound probes as sets, and ignore unbound late calls. Report each late bound call as one Unhandled Rejection through a native Promise job, preserving production's continuation even with fake timers installed before import.
