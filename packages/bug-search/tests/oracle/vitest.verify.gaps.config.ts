// The verify and repro oracle files alone, for the gap check (`--config
// tests/oracle/vitest.verify.gaps.config.ts`). The package's own config also
// runs them with the rest of the suite.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL(`../..`, import.meta.url)),
  test: {
    name: `@tanstack/bug-search verify oracles`,
    include: [
      `tests/oracle/verify.oracle.property.test.ts`,
      `tests/oracle/repro.oracle.property.test.ts`,
      `tests/oracle/proc.oracle.property.test.ts`,
    ],
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 180_000,
  },
})
