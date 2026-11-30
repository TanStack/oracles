// The oracle files of the snapshot, seal, live-fix and tree boundaries, for the
// gap check (`--config tests/oracle/vitest.trees.gaps.config.ts`). Copied from
// vitest.oracle.config.ts, with only these files included.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL(`../..`, import.meta.url)),
  test: {
    name: `@tanstack/bug-search tree oracles`,
    include: [
      `tests/oracle/bench-snapshot.oracle.property.test.ts`,
      `tests/oracle/bench-seal.oracle.property.test.ts`,
      `tests/oracle/bench-live.oracle.property.test.ts`,
      `tests/oracle/bench-trees.oracle.property.test.ts`,
    ],
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 180_000,
  },
})
