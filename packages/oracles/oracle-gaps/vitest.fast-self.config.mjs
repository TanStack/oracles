import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// All CLI component oracles, excluding only the separate full CLI e2e campaign.
export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [`*.property.test.mjs`],
    exclude: [`gap-report-oracle.property.test.mjs`],
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
