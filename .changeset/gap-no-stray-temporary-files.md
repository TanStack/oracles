---
'@tanstack/oracles': patch
---

A gap run no longer leaves `undefined.<pid>.tmp` files in the package it checks. A marker write that fails now removes its temporary file before the error goes on. Before, a mutant that turned a marker's path into `undefined` left one such file in the package directory for each process that ran it.
