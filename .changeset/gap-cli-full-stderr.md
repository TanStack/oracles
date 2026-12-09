---
'@tanstack/oracles': patch
---

gap CLI: the CLI now exits only after its stderr has received everything the run wrote. Before, when a program read the CLI's stderr slowly, a line longer than the pipe's buffer (such as a long refusal) could lose its end on stderr, while `stream.log` kept the whole line.
