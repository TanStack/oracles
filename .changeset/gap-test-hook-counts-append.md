---
'@tanstack/oracles': patch
---

The gap CLI's test hooks for its own oracle (`ORACLE_GAPS_TEST_TORN_ROWS` and `ORACLE_GAPS_TEST_SAMPLES`) now raise their counts by appending one byte, and the count is the file's size. Before, each raise wrote a temporary file and renamed it onto the count. On Windows that rename fails while another process has the file open, so the torn-row witness and a bounded-retention check failed there at random. The readers of a count now fail loudly when the file is replaced or cannot be read. A missing file still reads as 0. A run without these hooks behaves as before.
