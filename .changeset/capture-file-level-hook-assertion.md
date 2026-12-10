---
'@tanstack/oracles': patch
---

Fix `oracle-gaps` failing a file whose file-level `afterAll` asserts. The capture harness hashes each assertion into the running test's row, and the row closes when its test ends. An assertion in a file-level hook runs after the last test, outside any test, so the harness updated a closed hash and threw `Digest already called` out of the hook. Vitest then failed a file whose every test passed, and the gap report blocked every mutant the file owns. The harness now records no assertion outside a test. The assertion itself still runs, so a failing hook assertion still fails the file. Under the gap check such an assertion is no verdict: a file whose file-level hook fails judges nothing.
