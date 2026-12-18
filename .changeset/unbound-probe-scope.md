---
'@tanstack/oracles': patch
---

`oracleProperty` now records only the state probes that the running property's declared states bind. A call of any other probe, such as a probe in a shared package that another oracle binds, is ignored. So a different internal path between two runs, which can happen over a network backend, no longer fails a determinism test, and an unbound probe that is called after its history ended no longer raises an error (#475). A bound probe that is called after its history ended still fails the run. The error is now thrown from a microtask, not at the probe call: production's own work is not unwound, and a `catch` in production can no longer hide the error.
