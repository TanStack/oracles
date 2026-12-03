import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Exercise the static oracle's affected subprocess cases. Its analysis,
// instrumentation and ownership cases still run in the existing CI shards.
export default defineConfig({
  test: {
    root: dirname(fileURLToPath(import.meta.url)),
    include: [
      `oracle-gaps/gap-report-daemon-arguments-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-options-oracle.property.test.mjs`,
      `oracle-gaps/gap-report-static-oracle.property.test.mjs`,
    ],
    testNamePattern:
      /^(?!oracle-gaps\.report-static)|bad arguments:|calibration: a refusal/,
    environment: `node`,
    coverage: { enabled: false },
    maxWorkers: 1,
  },
})
