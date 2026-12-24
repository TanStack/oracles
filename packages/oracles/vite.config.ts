import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import { packageTypescript } from './compiler-package'
import packageJson from './package.json'
import type { Plugin } from 'vite'

/** Ship the compiler API and its libraries as files, without npm executables. */
function privateTypescript(): Plugin {
  return {
    name: `oracles:private-typescript`,
    apply: `build`,
    closeBundle() {
      const require = createRequire(import.meta.url)
      const source = dirname(
        require.resolve(`typescript-for-tanstack-oracles/package.json`),
      )
      const destination = fileURLToPath(
        new URL(`./dist/typescript`, import.meta.url),
      )
      packageTypescript(source, destination)
    },
  }
}

/** The settings a test run uses; the self-oracle's config extends them. */
export const testConfig = defineConfig({
  plugins: [privateTypescript()],
  test: {
    name: packageJson.name,
    dir: `./tests`,
    // The oracleProperty self-oracle spawns real Vitest runs; `pnpm
    // test:oracle-framework` runs it on its own.
    exclude: [
      ...configDefaults.exclude,
      `**/oracle-property-self-oracle*.test.ts`,
    ],
  },
})

// The library build's plugins load the declaration tooling, which was about
// half of each Vitest process's startup, so only a build loads them. The
// self-oracle starts hundreds of child Vitest runs.
export default defineConfig(async ({ command }) =>
  command === `build`
    ? mergeConfig(
        testConfig,
        (await import(`@tanstack/vite-config`)).tanstackViteConfig({
          cjs: false,
          entry: [`./src/index.ts`, `./src/route.ts`],
          srcDir: `./src`,
        }),
      )
    : testConfig,
)
