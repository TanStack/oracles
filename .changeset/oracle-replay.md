---
'@tanstack/oracles': patch
---

Every failure now prints one form of command: `npx --no -- oracle-replay <test file> -t '…'`, with the file relative to the repository's root. A campaign unit's `Replay:` line sets the seed and path before it, and every other failure's `Rerun:` line has no variables. The command uses the nearest Vitest config file that includes the test file. A replay exits 0 only when that law ran in that file and passed. A rerun exits 0 only when a test that the pattern selects ran in that file and passed. A run that ran nothing exits nonzero with `never ran`: a wrong or renamed id, or a law that moved to another file, gives this result. So a project no longer needs a list of its law ids to catch a replay that selects nothing. An `oracleProperty` id now names one law in its file: a second law with the same id in one file fails that file's load. Two files may share an id.
