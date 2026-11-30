---
'@tanstack/oracles': patch
---

Change how `oracle-gaps` ends a run whose ending is interrupted. A stop that the supervisor has received ends the run stopped, even when the run's refusal had begun, with one `done stopped` line on each stream and exit 128 plus the signal. A child that dies before its ending is written ends the run with one `done error` line and exit 3, instead of an internal error or no line. A child whose supervisor is killed while it awaits the supervisor's answer is ended by its process group's kill, with no done line, as a supervised child is when its supervisor is killed.
