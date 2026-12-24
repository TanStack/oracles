import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// A bounded starting point for self-checks. The full config includes the
// expensive end-to-end owner; use it explicitly when checking CLI orchestration.
export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [
      `gap-report-path-spelling-oracle.property.test.mjs`,
      `gap-report-subprocess-oracle.property.test.mjs`,
      `gap-report-path-operations-oracle.property.test.mjs`,
      `gap-report-session-oracle.property.test.mjs`,
      `gap-report-schedule-oracle.property.test.mjs`,
      `gap-report-plan-oracle.property.test.mjs`,
      `gap-report-plan-cut-progress-oracle.property.test.mjs`,
      `gap-report-plan-priority-oracle.property.test.mjs`,
      `gap-report-plan-priority-wiring-oracle.property.test.mjs`,
      `gap-report-copies-oracle.property.test.mjs`,
      `gap-report-store-law-oracle.property.test.mjs`,
      `gap-report-environment-reads-oracle.property.test.mjs`,
      `gap-report-store-place-oracle.property.test.mjs`,
      `gap-report-store-generations-oracle.property.test.mjs`,
      `gap-report-count-file-oracle.property.test.mjs`,
    ],
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
