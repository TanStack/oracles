import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [
      'oracle-gaps/gap-report-return-validity-oracle.property.test.mjs',
      'oracle-gaps/gap-report-mutant-validity-oracle.property.test.mjs',
    ],
    environment: 'node',
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
