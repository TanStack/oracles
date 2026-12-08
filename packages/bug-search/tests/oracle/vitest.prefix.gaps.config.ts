// The prefix oracle files alone, for the gap check (`--config
// tests/oracle/vitest.prefix.gaps.config.ts`). The package's own config also runs
// them with the rest of the suite.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL(`../..`, import.meta.url)),
  test: {
    name: `@tanstack/bug-search prefix oracles`,
    include: [`tests/oracle/prefix-*.oracle.property.test.ts`],
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 180_000,
  },
})
