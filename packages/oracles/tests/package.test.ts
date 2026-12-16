import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as oracles from '../src/index'
import * as route from '../src/route'
import { commonJsForRouteOnly } from '../vite.config'

// The public surface, as a consumer imports it. An added or removed export
// changes this list on purpose.
describe(`@tanstack/oracles`, () => {
  it(`exports the framework's parts, configuration, failure fidelity, and replay witness`, () => {
    expect(Object.keys(oracles).sort()).toEqual(
      [
        `OracleCheckpointFailure`,
        `OracleFailureReport`,
        `OracleDataError`,
        `OracleFreedomError`,
        `OracleModelError`,
        `OracleViolation`,
        `assertRegisteredOracleProperty`,
        `atOracleCheckpoint`,
        `configureOracles`,
        `createOracleFailureFidelity`,
        `differs`,
        `forwardCut`,
        `notAllowed`,
        `oracleCalibrationTest`,
        `oracleProperty`,
        `oracleRandomParameters`,
        `oracleReplayRequested`,
        `oracleReplaySkips`,
        `oracleReplayReporter`,
        `oracleReplayTest`,
        `oracleFixedSeed`,
        `oracleRoute`,
        `oracleRouteOf`,
        `oracleRuns`,
        `oraclePropertyOptions`,
        `pass`,
        `readOracleRunConfig`,
        `recordOracleFiniteReplay`,
        `recordOracleReplay`,
        `scheduleFrom`,
        `useOracleClock`,
        `validateOraclePropertyRegistry`,
        `violation`,
        `withOracleFixedHistories`,
        `withinTurns`,
      ].sort(),
    )
  })

  it(`offers the main entry as ES modules only`, async () => {
    // The main entry imports Vitest, which refuses require(), so a CommonJS
    // condition would only advertise a build that cannot load.
    const { default: manifest } = await import(`../package.json`, {
      with: { type: `json` },
    })
    expect(Object.keys(manifest.exports[`.`])).toEqual([`import`])
    expect(manifest.main).toBe(manifest.module)
  })

  // A module bundled into a browser or a native webview registers its routes
  // through this entry.
  it(`exports the route helpers from the browser-safe route entry`, () => {
    expect(Object.keys(route).sort()).toEqual(
      [`oracleFixedSeed`, `oracleRoute`, `oracleRouteOf`].sort(),
    )
    expect(route.oracleRoute).toBe(oracles.oracleRoute)
    expect(route.oracleRouteOf).toBe(oracles.oracleRouteOf)
    expect(route.oracleFixedSeed).toBe(oracles.oracleFixedSeed)
  })

  // Each build of the CommonJS output, including each rebuild in watch mode,
  // holds exactly the modules the route entry reaches in that build.
  // Watch mode is not driven here; two builds call the plugin's hook in turn.
  it(`prunes each CommonJS build by that build's own imports`, () => {
    const plugin = commonJsForRouteOnly()
    const generate = plugin.generateBundle as (
      output: { format: string },
      bundle: Record<string, { type: string; imports?: Array<string> }>,
    ) => void
    const chunk = (...imports: Array<string>) => ({ type: `chunk`, imports })
    const first = {
      'cjs/route.cjs': chunk(`cjs/oracle-route.cjs`),
      'cjs/oracle-route.cjs': chunk(),
      'cjs/index.cjs': chunk(`cjs/oracle-route.cjs`),
    }
    generate({ format: `cjs` }, first)
    expect(Object.keys(first).sort()).toEqual([
      `cjs/oracle-route.cjs`,
      `cjs/route.cjs`,
    ])
    const second = {
      'cjs/route.cjs': chunk(`cjs/oracle-environment.cjs`),
      'cjs/oracle-environment.cjs': chunk(),
      'cjs/oracle-route.cjs': chunk(),
      'cjs/index.cjs': chunk(),
    }
    generate({ format: `cjs` }, second)
    expect(Object.keys(second).sort()).toEqual([
      `cjs/oracle-environment.cjs`,
      `cjs/route.cjs`,
    ])
  })

  // The tarball is what a consumer installs, so every runtime module in it
  // library module must load under its own module system (an ES module by import, a
  // CommonJS module by require()), every CommonJS module must be reachable
  // from a `require` export, and every path the exports map names must ship.
  // The package builds first, so the check reads this commit's build.
  it(`packs only loadable, reachable modules, and every export target`, () => {
    const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
    const local = createRequire(import.meta.url)
    const vite = join(
      dirname(local.resolve(`vite/package.json`)),
      `bin/vite.js`,
    )
    const build = spawnSync(process.execPath, [vite, `build`], {
      cwd: packageDirectory,
      encoding: `utf8`,
    })
    expect(build.status, build.stderr).toBe(0)
    const pack = spawnSync(
      `npm`,
      [`pack`, `--dry-run`, `--json`, `--ignore-scripts`],
      // On Windows npm is an npm.cmd shim, which only a shell runs.
      {
        cwd: packageDirectory,
        encoding: `utf8`,
        shell: process.platform === `win32`,
      },
    )
    expect(pack.status, pack.stderr).toBe(0)
    const [{ files }] = JSON.parse(pack.stdout) as [
      { files: Array<{ path: string }> },
    ]
    const packed = files.map(({ path }) => path)
    // A generated package.json would be discovered by the workspace's
    // packages/** glob. The private compiler uses .cjs without a manifest.
    expect(packed).not.toContain(`dist/typescript/package.json`)
    expect(packed).toContain(`dist/typescript/lib/typescript.cjs`)
    const compilerDirectory = dirname(
      local.resolve(`typescript-for-tanstack-oracles/package.json`),
    )
    const libraries = readdirSync(join(compilerDirectory, `lib`)).filter(
      (file) => file.startsWith(`lib`) && file.endsWith(`.d.ts`),
    )
    expect(
      packed
        .filter(
          (file) =>
            file.startsWith(`dist/typescript/lib/`) && file.endsWith(`.d.ts`),
        )
        .map((file) => file.slice(`dist/typescript/lib/`.length))
        .sort(),
    ).toEqual(libraries.sort())
    // The browser-safe entry's ES module graph imports no Node built-in.
    const builtins: Array<string> = []
    const visit = (file: string, seen = new Set<string>()) => {
      if (seen.has(file)) return
      seen.add(file)
      const text = readFileSync(join(packageDirectory, file), `utf8`)
      for (const [, specifier] of text.matchAll(
        /(?:from|import)\s*['"]([^'"]+)['"]/g,
      ))
        if (specifier!.startsWith(`.`))
          visit(join(dirname(file), specifier!), seen)
        else if (isBuiltin(specifier!)) builtins.push(`${file}: ${specifier}`)
    }
    visit(`dist/esm/route.js`)
    expect(builtins).toEqual([])
    const { exports } = local(`../package.json`) as { exports: unknown }
    const targets = (
      JSON.stringify(exports).match(/"\.\/dist\/[^"]+"/g) ?? []
    ).map((target) => (JSON.parse(target) as string).slice(2))
    expect(targets.filter((target) => !packed.includes(target))).toEqual([])
    // A CommonJS declaration file describes a module that ships.
    expect(
      packed.filter(
        (path) =>
          path.endsWith(`.d.cts`) &&
          !packed.includes(path.replace(/\.d\.cts$/, `.cjs`)),
      ),
    ).toEqual([])
    // The CLI's private compiler is loaded by the installed-tarball test below.
    const modules = packed.filter((path) =>
      /^dist\/(?:esm|cjs)\/.*\.c?js$/.test(path),
    )
    const required = targets.filter((target) => target.endsWith(`.cjs`))
    // One Node process loads every module, then requires the `require`
    // targets alone, and prints the modules that failed and the CommonJS
    // modules those targets never reached.
    const load = spawnSync(
      process.execPath,
      [
        `--input-type=module`,
        `-e`,
        `import { createRequire } from 'node:module'
import { resolve } from 'node:path'
const require = createRequire(import.meta.url)
const failed = []
for (const path of ${JSON.stringify(modules)}) {
  try {
    if (path.endsWith('.cjs')) require('./' + path)
    else await import('./' + path)
  } catch (error) {
    failed.push(path + ': ' + String(error.message).split('\\n')[0])
  }
}
for (const key of Object.keys(require.cache)) delete require.cache[key]
for (const path of ${JSON.stringify(required)}) require('./' + path)
const reached = new Set(Object.keys(require.cache))
const unreached = ${JSON.stringify(modules)}.filter(
  (path) => path.endsWith('.cjs') && !reached.has(resolve(path)),
)
console.log(JSON.stringify({ failed, unreached }))`,
      ],
      { cwd: packageDirectory, encoding: `utf8` },
    )
    expect(load.status, load.stderr).toBe(0)
    expect(JSON.parse(load.stdout)).toEqual({ failed: [], unreached: [] })
  }, 60_000)

  // Test the installed tarball: npm must neither add compiler commands nor
  // replace an existing project's commands, including incremental installs.
  it(`installs with npm without exposing a compiler, preserving project commands`, () => {
    const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
    const local = createRequire(import.meta.url)
    const versionOf = (name: string) =>
      (local(`${name}/package.json`) as { version: string }).version
    const scratch = mkdtempSync(join(tmpdir(), `oracles-npm-install-`))
    // pnpm's own `npm_` variables would configure npm as pnpm runs.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !key.startsWith(`npm_`) && !key.startsWith(`ORACLE_`),
      ),
    )
    const run = (command: string, args: Array<string>, cwd: string) => {
      const ran = spawnSync(command, args, {
        cwd,
        encoding: `utf8`,
        env,
        // npm and pnpm use command shims on Windows.
        shell:
          [`npm`, `pnpm`].includes(command) && process.platform === `win32`,
      })
      expect(ran.status, `${ran.stdout}\n${ran.stderr}`).toBe(0)
      return ran
    }
    try {
      run(
        process.execPath,
        [
          join(dirname(local.resolve(`vite/package.json`)), `bin/vite.js`),
          `build`,
        ],
        packageDirectory,
      )
      run(
        `npm`,
        [`pack`, `--ignore-scripts`, `--pack-destination`, scratch],
        packageDirectory,
      )
      const tarball = join(
        scratch,
        readdirSync(scratch).find((file) => file.endsWith(`.tgz`))!,
      )
      const npm = (
        directory: string,
        command: string,
        ...specs: Array<string>
      ) =>
        run(
          `npm`,
          [
            command,
            `--prefer-offline`,
            `--no-audit`,
            `--no-fund`,
            `--ignore-scripts`,
            ...specs,
          ],
          directory,
        )
      const project = (name: string, ...specs: Array<string>) => {
        const directory = join(scratch, name)
        mkdirSync(directory)
        writeFileSync(
          join(directory, `package.json`),
          JSON.stringify({ name, private: true, type: `module` }),
        )
        npm(directory, `install`, ...specs)
        return directory
      }
      // npm makes symlinks on POSIX and shell shims on Windows.
      const binOf = (directory: string, command: string) => {
        const bin = join(directory, `node_modules/.bin`, command)
        if (process.platform !== `win32`) return readlinkSync(bin)
        const target = /\.\.\/(.+?)\/bin\//.exec(readFileSync(bin, `utf8`))?.[1]
        if (target === undefined)
          throw new Error(`no compiler target in ${bin}`)
        return join(`..`, target, `bin`, command)
      }
      const typescriptOf = (directory: string) =>
        (
          JSON.parse(
            readFileSync(
              join(directory, `node_modules/typescript/package.json`),
              `utf8`,
            ),
          ) as { version: string }
        ).version

      // A project with no TypeScript of its own.
      const bare = project(
        `bare`,
        tarball,
        `vitest@${versionOf(`vitest`)}`,
        `fast-check@${versionOf(`fast-check`)}`,
      )
      expect(existsSync(join(bare, `node_modules/typescript`))).toBe(false)
      expect(
        existsSync(join(bare, `node_modules/typescript-for-tanstack-oracles`)),
      ).toBe(false)
      for (const command of [`tsc`, `tsserver`])
        expect(existsSync(join(bare, `node_modules/.bin`, command))).toBe(false)
      const installed = join(bare, `node_modules/@tanstack/oracles`)
      expect(existsSync(join(installed, `dist/typescript/package.json`))).toBe(
        false,
      )
      for (const file of [
        `LICENSE.txt`,
        `ThirdPartyNoticeText.txt`,
        `lib/typescript.cjs`,
        `lib/lib.esnext.full.d.ts`,
      ])
        expect(existsSync(join(installed, `dist/typescript`, file)), file).toBe(
          true,
        )
      const writeFixture = (directory: string) => {
        mkdirSync(join(directory, `src`))
        mkdirSync(join(directory, `tests`))
        writeFileSync(
          join(directory, `src/order.ts`),
          `export function larger(a: number, b: number): number {\n  return a > b ? a : b\n}\n`,
        )
        writeFileSync(
          join(directory, `tests/order-oracle.test.ts`),
          [
            `import fc from 'fast-check'`,
            `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
            `import { larger } from '../src/order'`,
            `oracleProperty({`,
            `  id: 'scratch.larger',`,
            `  owns: ['src/order.ts'],`,
            `  law: { statement: 'larger returns the larger argument.', authority: 'arithmetic', limits: 'small integers' },`,
            `  histories: { arbitrary: fc.tuple(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -3, max: 3 })), runs: 20, fixedSeeds: [1] },`,
            `  model: ([a, b]: [number, number]) => Math.max(a, b),`,
            `  driver: ([a, b]: [number, number], observe) => observe('larger', larger(a, b)),`,
            `  check: (_plan, trace, expected) => differs('larger', 'larger', trace[0]?.value, expected) ?? pass,`,
            `})`,
            ``,
          ].join(`\n`),
        )
      }
      const analyze = (directory: string, name: string) => {
        const out = join(scratch, name)
        run(
          process.execPath,
          [
            join(
              directory,
              `node_modules/@tanstack/oracles/oracle-gaps/index.mjs`,
            ),
            `--package`,
            directory,
            `--source`,
            `src/order.ts`,
            `--contexts`,
            `1`,
            `--out`,
            out,
          ],
          directory,
        )
        const { results } = JSON.parse(
          readFileSync(join(out, `results.json`), `utf8`),
        ) as { results: Array<unknown> }
        expect(results.length).toBeGreaterThan(0)
      }
      writeFixture(bare)
      analyze(bare, `out`)

      // TypeScript 7 exposes a version but no JavaScript compiler API. The
      // installed CLI must still analyze with its private copy.
      mkdirSync(join(bare, `node_modules/typescript`))
      writeFileSync(
        join(bare, `node_modules/typescript/package.json`),
        JSON.stringify({
          name: `typescript`,
          version: `7.0.2`,
          main: `index.js`,
        }),
      )
      writeFileSync(
        join(bare, `node_modules/typescript/index.js`),
        `module.exports = { version: '7.0.2', versionMajorMinor: '7.0' }\n`,
      )
      analyze(bare, `api-less-out`)

      // The copied compiler needs its standard libraries, not only its parser.
      // Resolve Map through the shipped declarations and ask the real checker.
      writeFileSync(
        join(bare, `library.ts`),
        `export const values = new Map<string, number>()\n`,
      )
      writeFileSync(
        join(bare, `default-library.ts`),
        `export const values: Array<number> = [1]\n`,
      )
      const semantic = run(
        process.execPath,
        [
          `--input-type=commonjs`,
          `-e`,
          `
const ts = require('./node_modules/@tanstack/oracles/dist/typescript/lib/typescript.cjs')
for (const [filename, options] of [['library.ts', { target: ts.ScriptTarget.ESNext }], ['default-library.ts', {}]]) {
const program = ts.createProgram([filename], { ...options, noEmit: true, types: [] })
const diagnostics = ts.getPreEmitDiagnostics(program)
if (diagnostics.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
  getCanonicalFileName: f => f, getCurrentDirectory: () => process.cwd(), getNewLine: () => '\\n'
}))
const file = program.getSourceFile(filename)
const declaration = file.statements[0].declarationList.declarations[0]
console.log(program.getTypeChecker().typeToString(program.getTypeChecker().getTypeAtLocation(declaration.name)))
}
`,
        ],
        bare,
      )
      expect(semantic.stdout.trim().split(/\r?\n/)).toEqual([
        `Map<string, number>`,
        `number[]`,
      ])

      // The alias used to change these commands after the incremental install,
      // despite leaving the project's TypeScript package version alone.
      for (const version of [`5.4.5`, `6.0.3`]) {
        const owned = project(
          `owned-${version.replaceAll(`.`, `-`)}`,
          `typescript@${version}`,
        )
        const unchanged = () => {
          expect(typescriptOf(owned)).toBe(version)
          for (const command of [`tsc`, `tsserver`])
            expect(binOf(owned, command)).toBe(
              join(`..`, `typescript`, `bin`, command),
            )
          const compiler = run(
            process.execPath,
            [join(owned, `node_modules/typescript/bin/tsc`), `--version`],
            owned,
          )
          expect(compiler.stdout.trim()).toBe(`Version ${version}`)
        }
        unchanged()
        npm(owned, `install`, tarball)
        unchanged()
        npm(owned, `install`)
        unchanged()
        npm(owned, `ci`)
        unchanged()
        npm(owned, `uninstall`, `@tanstack/oracles`)
        unchanged()
      }

      // Previews pack with pnpm, whereas the regression above packs with npm.
      const pnpmTarball = join(scratch, `pnpm.tgz`)
      run(`pnpm`, [`pack`, `--out`, pnpmTarball], packageDirectory)
      const preview = project(
        `preview`,
        pnpmTarball,
        `vitest@${versionOf(`vitest`)}`,
        `fast-check@${versionOf(`fast-check`)}`,
      )
      for (const command of [`tsc`, `tsserver`])
        expect(existsSync(join(preview, `node_modules/.bin`, command))).toBe(
          false,
        )
      expect(
        existsSync(
          join(
            preview,
            `node_modules/@tanstack/oracles/dist/typescript/lib/typescript.cjs`,
          ),
        ),
      ).toBe(true)
      writeFixture(preview)
      analyze(preview, `preview-out`)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }, 180_000)
})
