---
'@tanstack/oracles': patch
---

gap CLI: a test's `stat` of a file is now an input by the file's size, mode, and content, not by its times or inode. A checkout, a branch switch, or `touch` that leaves a file's content unchanged no longer reruns the tests that stat it. A test whose result depends on a file's times or inode is no longer rerun when only those change. On TanStack DB, reverting an edit took 20 s instead of 215 s.
