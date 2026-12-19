---
'@tanstack/oracles': patch
---

`oracleProperty` now records only the state probes that the running property's declared or measured states bind (#475). A call of any other probe, such as a probe in a shared package that another oracle binds, is ignored. So a determinism test no longer fails when two runs differ only in which unbound probes they call, which can happen over a network backend. An unbound probe called after its history ended no longer raises an error. A property that binds no probe, such as one with an enumerated source, therefore reports no late probe call. A bound probe called after its history ended still fails the run, one uncaught error for each such call. The error is now thrown from the real microtask queue, which the package captures when it loads, and not at the probe call. So production's own work is not unwound, a `catch` in production cannot hide the error, and a test that fakes `queueMicrotask` cannot drop it.
