import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [`oracle-gaps/gap-report-source-args-oracle.property.test.mjs`],
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
