import { fileURLToPath } from 'node:url'

// The inventory and history evidence owners run through the gap CLI in CI.
export default {
  test: {
    root: fileURLToPath(new URL('./', import.meta.url)),
    include: [
      'gap-report-map*-oracle.property.test.mjs',
      'gap-report-public-body-oracle.property.test.mjs',
      'gap-report-coverage*-oracle.property.test.mjs',
      'gap-report-history-coverage-oracle.property.test.mjs',
      'gap-report-judge-schedule-oracle.property.test.mjs',
      'gap-report-child-log-oracle.property.test.mjs',
      'gap-report-pr-shards-oracle.property.test.mjs',
    ],
    environment: 'node',
    coverage: { enabled: false },
    maxWorkers: 1,
  },
}
