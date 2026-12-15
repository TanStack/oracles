import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// A reproducible feedback loop for logical mutation semantics and evidence.
export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [
      `gap-report-logical-*-oracle.property.test.mjs`,
      `gap-report-subprocess-oracle.property.test.mjs`,
    ],
    testNamePattern:
      /oracle-gaps\.(logical-|subprocess-(switch|optional-program|optional-protocol))/,
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
