import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: `@tanstack/bug-search`,
    dir: `./tests`,
    environment: `node`,
    maxWorkers: 2,
    testTimeout: 60_000,
  },
})
