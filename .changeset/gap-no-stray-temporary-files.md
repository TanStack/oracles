---
'@tanstack/oracles': patch
---

A gap run no longer leaves `undefined.<pid>.tmp` files in the package it checks. A marker write that fails now removes the temporary file it wrote and throws its own error. Before, a mutant that turned a marker's path into `undefined` left one such file in the package directory for each process that ran it.
