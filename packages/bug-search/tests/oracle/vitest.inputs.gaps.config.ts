// The bench-input oracle files alone, for the gap check (`GAPS_CONFIG=
// tests/oracle/vitest.inputs.gaps.config.ts`). It covers the loader, paths,
// knobs, and the key reader; the package's own config runs them with the rest.
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL(`../..`, import.meta.url)),
  test: {
    name: `@tanstack/bug-search oracles`,
    include: [
      `tests/oracle/bench-manifest.oracle.property.test.ts`,
      `tests/oracle/bench-key.oracle.property.test.ts`,
    ],
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 180_000,
  },
})
