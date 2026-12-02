import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [
      `oracle-gaps/gap-report-daemon-arguments-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-options-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-parser-errors-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-return-validity-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-native-pool-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-selection-identity-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-source-args-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-only-selection-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-classify-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-extra-work-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-evidence-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-ending-oracle.property.test.mjs`,
    ],
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
