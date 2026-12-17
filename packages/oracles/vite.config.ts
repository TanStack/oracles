import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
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
      rmSync(destination, { recursive: true, force: true })
      mkdirSync(join(destination, `lib`), { recursive: true })
      copyFileSync(
        join(source, `lib/typescript.js`),
        join(destination, `lib/typescript.cjs`),
      )
      for (const file of readdirSync(join(source, `lib`)))
        if (/^lib(?:\..*)?\.d\.ts$/.test(file))
          copyFileSync(
            join(source, `lib`, file),
            join(destination, `lib`, file),
          )
      for (const file of [`LICENSE.txt`, `ThirdPartyNoticeText.txt`])
        copyFileSync(join(source, file), join(destination, file))
    },
  }
}

/**
 * Only the browser-safe `./route` entry has a CommonJS build. The main
 * entry imports Vitest, which refuses require(), so a CommonJS copy of it
 * could never load. The library build emits every entry in both formats, so
 * this plugin keeps only the CommonJS modules that the route entry
 * reaches, and their declaration files. `tests/package.test.ts` checks the
 * packed result.
 */
export function commonJsForRouteOnly(): Plugin {
  const reached = new Set<string>()
  const commonJsDirectory = fileURLToPath(
    new URL(`./dist/cjs`, import.meta.url),
  )
  return {
    name: `oracles:commonjs-for-route-only`,
    // Tests serve the config, and a dev server's close calls closeBundle too.
    apply: `build`,
    generateBundle(output, bundle) {
      if (output.format !== `cjs`) return
      // Each build, such as each rebuild in watch mode, starts again.
      reached.clear()
      const visit = (file: string) => {
        if (reached.has(file)) return
        reached.add(file)
        const chunk = bundle[file]
        if (chunk?.type === `chunk`) chunk.imports.forEach(visit)
      }
      visit(`cjs/route.cjs`)
      for (const file of Object.keys(bundle))
        if (!reached.has(file.replace(/\.map$/, ``))) delete bundle[file]
    },
    // The declaration plugin writes every module's `.d.cts` after the bundle.
    closeBundle() {
      if (reached.size === 0) return
      for (const file of readdirSync(commonJsDirectory))
        if (
          file.endsWith(`.d.cts`) &&
          !reached.has(`cjs/${file.replace(/\.d\.cts$/, `.cjs`)}`)
        )
          rmSync(join(commonJsDirectory, file))
    },
  }
}

/** The settings a test run uses; the self-oracle's config extends them. */
export const testConfig = defineConfig({
  plugins: [commonJsForRouteOnly(), privateTypescript()],
  test: {
    name: packageJson.name,
    dir: `./tests`,
    // The oracleProperty self-oracle spawns real Vitest runs; `pnpm
    // test:oracle-framework` runs it on its own.
    exclude: [
      ...configDefaults.exclude,
      `**/oracle-property-self-oracle.test.ts`,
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
          entry: [
            `./src/index.ts`,
            `./src/route.ts`,
            `./src/combinators.ts`,
            `./src/perf-analyzer.ts`,
            `./src/influence-model.ts`,
          ],
          srcDir: `./src`,
        }),
      )
    : testConfig,
)
