import { spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as oracles from '../src/index'
import * as route from '../src/route'

// The public surface, as a consumer imports it. An added or removed export
// changes this list on purpose.
describe(`@tanstack/oracles`, () => {
  const sourcePackage = dirname(dirname(fileURLToPath(import.meta.url)))
  const repository = dirname(dirname(sourcePackage))
  let buildScratch: string | undefined
  let packageDirectory: string
  const workspaceOutput = () => {
    const files: Array<readonly [string, number, number]> = []
    const visit = (directory: string) => {
      if (!existsSync(directory)) return
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) visit(path)
        else {
          const { size, mtimeMs } = statSync(path)
          files.push([relative(sourcePackage, path), size, mtimeMs])
        }
      }
    }
    visit(join(sourcePackage, `dist`))
    return files.sort(([left], [right]) => left.localeCompare(right))
  }
  let originalOutput: ReturnType<typeof workspaceOutput> | undefined

  // Other workers import the workspace build during collection. Build a
  // private copy, including any existing output, so integration checks retain
  // incremental-build coverage without replacing another worker's modules.
  beforeAll(() => {
    originalOutput = workspaceOutput()
    buildScratch = mkdtempSync(join(tmpdir(), `oracles-package-build-`))
    const fixtureRepository = join(buildScratch, `repo`)
    packageDirectory = join(fixtureRepository, `packages/oracles`)
    mkdirSync(packageDirectory, { recursive: true })
    const local = createRequire(import.meta.url)
    const manifest = local(`../package.json`) as { files: Array<string> }
    for (const entry of [
      ...manifest.files.filter((file) => !file.startsWith(`!`)),
      ...readdirSync(sourcePackage).filter(
        (file) =>
          /^(?:readme|licen[cs]e|copying|notice)(?:\.|$)/i.test(file) ||
          [`.npmignore`, `.gitignore`, `npm-shrinkwrap.json`].includes(file),
      ),
      `compiler-package.ts`,
      `vite.config.ts`,
      `package.json`,
      `tsconfig.json`,
    ]) {
      const source = join(sourcePackage, entry)
      if (entry === `dist` && !existsSync(source)) continue
      cpSync(source, join(packageDirectory, entry), {
        recursive: true,
        filter: (path) =>
          !relative(sourcePackage, path)
            .split(sep)
            .some(
              (part) => part === `node_modules` || part.startsWith(`.scratch-`),
            ),
      })
    }
    cpSync(
      join(repository, `tsconfig.json`),
      join(fixtureRepository, `tsconfig.json`),
    )
    const { packageManager } = local(`../../../package.json`) as {
      packageManager: string
    }
    writeFileSync(
      join(fixtureRepository, `package.json`),
      JSON.stringify({ private: true, type: `module`, packageManager }),
    )
    for (const [from, to] of [
      [repository, fixtureRepository],
      [sourcePackage, packageDirectory],
    ])
      symlinkSync(
        join(from!, `node_modules`),
        join(to!, `node_modules`),
        `junction`,
      )
    const vite = join(
      dirname(local.resolve(`vite/package.json`)),
      `bin/vite.js`,
    )
    const build = spawnSync(process.execPath, [vite, `build`], {
      cwd: packageDirectory,
      encoding: `utf8`,
      timeout: 60_000,
    })
    expect(build.status, build.error?.message ?? build.stderr).toBe(0)
  }, 60_000)

  afterAll(() => {
    try {
      // A rebuild at the workspace path can reproduce identical bytes and
      // still remove modules during collection. Timestamps catch that write.
      if (originalOutput !== undefined)
        expect(workspaceOutput()).toEqual(originalOutput)
    } finally {
      if (buildScratch !== undefined)
        rmSync(buildScratch, { recursive: true, force: true })
    }
  })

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

  it(`offers the main and route entries as ES modules only`, async () => {
    const { default: manifest } = await import(`../package.json`, {
      with: { type: `json` },
    })
    for (const entry of [`.`, `./route`] as const)
      expect(Object.keys(manifest.exports[entry])).toEqual([`import`])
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

  // The tarball is what a consumer installs: every library module must load
  // as ESM, no CommonJS build ships, and every export target must ship.
  // The private package builds first, so the check reads this commit's build.
  it(`packs only loadable ES modules and every export target`, () => {
    const local = createRequire(import.meta.url)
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
    const original = spawnSync(
      `npm`,
      [`pack`, `--dry-run`, `--json`, `--ignore-scripts`],
      {
        cwd: sourcePackage,
        encoding: `utf8`,
        shell: process.platform === `win32`,
      },
    )
    expect(original.status, original.stderr).toBe(0)
    const [source] = JSON.parse(original.stdout) as [
      { files: Array<{ path: string }> },
    ]
    // The fixture preserves npm's complete source inputs, including metadata
    // npm includes implicitly. Generated dist files are checked below.
    const sourceFiles = (paths: Array<string>) =>
      paths.filter((path) => !path.startsWith(`dist/`)).sort()
    expect(sourceFiles(packed)).toEqual(
      sourceFiles(source.files.map(({ path }) => path)),
    )
    // A generated package.json would be discovered by the workspace's
    // packages/** glob. The private compiler uses .cjs without a manifest.
    expect(packed).not.toContain(`dist/typescript/package.json`)
    expect(packed).toContain(`dist/typescript/lib/typescript.cjs`)
    const compilerDirectory = dirname(
      local.resolve(`typescript-for-tanstack-oracles/package.json`),
    )
    const libraries = readdirSync(join(compilerDirectory, `lib`)).filter(
      (file) => file.startsWith(`lib.`) && file.endsWith(`.d.ts`),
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
    // Receiving witness for the component oracle's byte-preservation law:
    // use the actual compiler, notices and every shipped standard library.
    for (const [from, to] of [
      [`lib/typescript.js`, `lib/typescript.cjs`],
      [`LICENSE.txt`, `LICENSE.txt`],
      [`ThirdPartyNoticeText.txt`, `ThirdPartyNoticeText.txt`],
      ...libraries.map((file) => [`lib/${file}`, `lib/${file}`]),
    ])
      expect(
        readFileSync(join(packageDirectory, `dist/typescript`, to!)).equals(
          readFileSync(join(compilerDirectory, from!)),
        ),
        from,
      ).toBe(true)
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
    expect(
      packed.filter(
        (path) => path.startsWith(`dist/cjs/`) || path.endsWith(`.d.cts`),
      ),
    ).toEqual([])
    // The CLI's private compiler is loaded by the installed-tarball test below.
    const modules = packed.filter((path) => /^dist\/esm\/.*\.js$/.test(path))
    // One Node process imports every library module and prints any failures.
    const load = spawnSync(
      process.execPath,
      [
        `--input-type=module`,
        `-e`,
        `const failed = []
for (const path of ${JSON.stringify(modules)}) {
  try {
    await import('./' + path)
  } catch (error) {
    failed.push(path + ': ' + String(error.message).split('\\n')[0])
  }
}
console.log(JSON.stringify(failed))`,
      ],
      { cwd: packageDirectory, encoding: `utf8` },
    )
    expect(load.status, load.stderr).toBe(0)
    expect(JSON.parse(load.stdout)).toEqual([])
  }, 60_000)

  // Test the installed tarball: npm must neither add compiler commands nor
  // replace an existing project's commands, including incremental installs.
  it(`installs with npm without exposing a compiler, preserving project commands`, () => {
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
      // Distinct comparison answers make the equality boundary observable.
      // Block bodies expose a return mutation in both module formats.
      const writeFixture = (directory: string, commonjs = false) => {
        mkdirSync(join(directory, `src`), { recursive: true })
        mkdirSync(join(directory, `tests`), { recursive: true })
        writeFileSync(
          join(directory, commonjs ? `src/order.cjs` : `src/order.ts`),
          commonjs
            ? `exports.larger = (a, b) => { return a > b ? 1 : 0 }\n`
            : `export function larger(a: number, b: number): number {\n  return a > b ? 1 : 0\n}\n`,
        )
        writeFileSync(
          join(
            directory,
            commonjs
              ? `tests/order-oracle.test.mts`
              : `tests/order-oracle.test.ts`,
          ),
          [
            `import fc from 'fast-check'`,
            `import { differs, oracleProperty, pass } from '@tanstack/oracles'`,
            `import { larger } from '../src/order${commonjs ? `.cjs` : ``}'`,
            `oracleProperty({`,
            `  id: 'scratch.larger',`,
            `  owns: ['src/order.${commonjs ? `cjs` : `ts`}'],`,
            `  law: { statement: 'larger returns one exactly when the first argument is larger, and zero otherwise.', authority: 'arithmetic', limits: 'integers from -3 to 3' },`,
            `  histories: {`,
            `    arbitrary: fc.tuple(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -3, max: 3 })), runs: 20, fixedSeeds: [1],`,
            `    states: ['equal arguments', 'larger first argument'],`,
            `    constructed: [`,
            `      { name: 'equal arguments', enters: ['equal arguments'], build: ([a]: [number, number]) => [a, a] },`,
            `      { name: 'larger first argument', enters: ['larger first argument'], build: ([a]: [number, number]) => [Math.min(a, 2) + 1, Math.min(a, 2)] },`,
            `    ],`,
            `  },`,
            `  model: ([a, b]: [number, number]) => Number(Math.sign(a - b) === 1),`,
            `  driver: ([a, b]: [number, number], observe) => observe('larger', larger(a, b)),`,
            `  reached: ([a, b]: [number, number]) => a === b ? ['equal arguments'] : a > b ? ['larger first argument'] : [],`,
            `  check: (_plan, trace, expected) => differs('larger', 'larger', trace[0]?.value, expected) ?? pass,`,
            `})`,
            ``,
          ].join(`\n`),
        )
      }
      const analyze = (
        directory: string,
        name: string,
        source = `src/order.ts`,
      ) => {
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
            source,
            `--contexts`,
            `1`,
            `--out`,
            out,
          ],
          directory,
        )
        const { results, baseline } = JSON.parse(
          readFileSync(join(out, `results.json`), `utf8`),
        ) as {
          results: Array<{ outcome: string; laws?: Array<string> }>
          baseline: Array<{ passed: number; failed: number }>
        }
        expect(results.length).toBeGreaterThan(0)
        expect(new Set(results.map(({ outcome }) => outcome))).toEqual(
          new Set([`killed`]),
        )
        expect(results.every(({ laws }) => laws?.includes(`larger`))).toBe(true)
        expect(baseline.length).toBeGreaterThan(0)
        expect(
          baseline.every((file) => file.passed > 0 && file.failed === 0),
        ).toBe(true)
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

      // Public ESM exports must still support an installed CommonJS project,
      // its native .cjs config, and a CommonJS production source.
      const manifestPath = join(bare, `package.json`)
      const manifest = JSON.parse(readFileSync(manifestPath, `utf8`)) as Record<
        string,
        unknown
      >
      writeFileSync(
        manifestPath,
        JSON.stringify({ ...manifest, type: `commonjs` }),
      )
      writeFixture(bare, true)
      writeFileSync(
        join(bare, `vitest.config.cjs`),
        `module.exports = { test: { name: require('node:path').basename(__dirname), include: ['tests/**/*.test.mts'] } }\n`,
      )
      analyze(bare, `commonjs-out`, `src/order.cjs`)

      // The alias used to change these commands after the incremental install,
      // despite leaving the project's TypeScript package version alone.
      for (const version of [`5.4.5`, `6.0.3`]) {
        const owned = project(
          `owned-${version.replaceAll(`.`, `-`)}`,
          `typescript@${version}`,
          `vitest@${versionOf(`vitest`)}`,
          `fast-check@${versionOf(`fast-check`)}`,
          `vite@${versionOf(`vite`)}`,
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
