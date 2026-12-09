// The judge oracle file alone, for the gap check (`GAPS_CONFIG=tests/oracle/vitest.judge.gaps.config.ts`).
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: fileURLToPath(new URL(`../..`, import.meta.url)),
  test: {
    name: `@tanstack/bug-search judge oracles`,
    include: [`tests/oracle/judge.oracle.property.test.ts`],
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 180_000,
  },
})
