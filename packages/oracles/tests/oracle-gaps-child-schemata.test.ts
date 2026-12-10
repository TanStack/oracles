import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, expect, test } from 'vitest'
import ts from 'typescript-for-tanstack-oracles'
import { instrument } from '../oracle-gaps/schemata.mjs'

const home = fileURLToPath(new URL(`../oracle-gaps/`, import.meta.url))
const dirs: Array<string> = []
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

// Exercise native Node loading, with the original file left intact. A string
// containing the harness's switch must remain data, including in self-checks.
for (const mode of [`child`, `worker`, `eval worker`, `nested worker`]) {
  test(`${mode} loads schemata, switches a mutant, and reports its spawning test`, () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `gap-child-`)))
    dirs.push(dir)
    const path = join(dir, `source.mjs`)
    const text = `#!/usr/bin/env node\nexport function run() { if (1 > 0) return true; return false }\nexport const text = 'globalThis.__oracleGaps'\n`
    writeFileSync(path, text)
    const { childCode, mutants } = instrument(ts, path, text, `source.mjs`)
    const mutant = mutants.find(
      (m) => m.operator === `bool-flip` && m.original === `true`,
    )!
    expect(mutant).toBeDefined()
    const manifest = join(dir, `sources.json`)
    writeFileSync(manifest, JSON.stringify([[path, childCode]]))
    const href = pathToFileURL(path).href
    const invoke = `const m = await import(${JSON.stringify(href)}); console.log(JSON.stringify([m.run(), m.text]))`
    const leaf = join(dir, `leaf.mjs`)
    writeFileSync(leaf, invoke)
    const worker = (file: string) =>
      `new Worker(new URL(${JSON.stringify(pathToFileURL(file).href)}), { env: {}, execArgv: [] })`
    const outer = join(dir, `outer.mjs`)
    writeFileSync(
      outer,
      `import { Worker } from 'node:worker_threads'; ${worker(leaf)}`,
    )
    const code =
      mode === `child`
        ? invoke
        : `import { Worker } from 'node:worker_threads'; ` +
          (mode === `worker`
            ? worker(leaf)
            : mode === `nested worker`
              ? worker(outer)
              : `new Worker(${JSON.stringify(`import(${JSON.stringify(href)}).then(m => console.log(JSON.stringify([m.run(), m.text])))`)}, { eval: true, env: {}, execArgv: [] })`)
    for (const active of [null, mutant.number]) {
      const log = join(dir, `log-${active}.jsonl`)
      const result = spawnSync(
        process.execPath,
        [
          `--import`,
          pathToFileURL(join(home, `child-writes.mjs`)).href,
          `--input-type=module`,
          `-e`,
          code,
        ],
        {
          encoding: `utf8`,
          timeout: 15_000,
          env: {
            ...process.env,
            ORACLE_GAPS_CHILD_SCHEMATA: manifest,
            ORACLE_GAPS_CHILD_WRITES: log,
            ORACLE_GAPS_CHILD_MUTANT: JSON.stringify(active),
            ORACLE_GAPS_CHILD_TEST: `owner > test`,
          },
        },
      )
      expect(result.status, result.stderr).toBe(0)
      expect(JSON.parse(result.stdout.trim())).toEqual([
        active === null,
        `globalThis.__oracleGaps`,
      ])
      const events = readFileSync(log, `utf8`)
        .trim()
        .split(`\n`)
        .map((line) => JSON.parse(line))
        .filter((line) => line[0] === `M`)
      expect(events).toContainEqual([
        `M`,
        `owner > test`,
        `hit`,
        mutant.number,
        null,
      ])
      expect(events.some((line) => line[2] === `calls` && line[3] > 0)).toBe(
        true,
      )
      expect(events.every((line) => line[1] === `owner > test`)).toBe(true)
    }
    expect(readFileSync(path, `utf8`)).toBe(text)
  }, 40_000)
}

test.each([`threads`, `forks`, `nested threads`])(
  `the real gap CLI (%s) kills subprocess-only mutants through children and workers`,
  (pool) => {
    const dir = realpathSync.native(
      mkdtempSync(join(tmpdir(), `gap-child-cli-`)),
    )
    dirs.push(dir)
    // Use this workspace's Vitest and framework; the fixture itself is a real
    // package, so it runs through ownership, both baselines, selection and reporting.
    const nodeModules = fileURLToPath(
      new URL(`../../../node_modules`, import.meta.url),
    )
    symlinkSync(
      nodeModules,
      join(dir, `node_modules`),
      process.platform === `win32` ? `junction` : `dir`,
    )
    writeFileSync(join(dir, `package.json`), JSON.stringify({ type: `module` }))
    writeFileSync(
      join(dir, `vitest.config.mjs`),
      `export default { test: { include: ['*.test.mjs'] } }`,
    )
    writeFileSync(
      join(dir, `source.mjs`),
      `export function run() { return true }\n`,
    )
    const framework = fileURLToPath(
      new URL(`../dist/esm/index.js`, import.meta.url),
    )
    writeFileSync(
      join(dir, `owner.test.mjs`),
      `
import fc from 'fast-check'
import { spawnSync } from 'node:child_process'
import { oracleProperty, differs, pass } from ${JSON.stringify(framework)}
const source = new URL('./source.mjs', import.meta.url).href
oracleProperty({
  id: 'child-only', owns: ['source.mjs'],
  law: { statement: 'a native child returns true', authority: 'fixture contract' },
  histories: { enumerated: [false, true], states: [] },
  model: () => 'true',
  driver: (worker, observe) => {
    const invoke = 'import(' + JSON.stringify(source) + ').then(m => console.log(m.run()))'
    const code = worker
      ? "import { Worker } from 'node:worker_threads'; new Worker(" + JSON.stringify(invoke) + ", { eval: true, execArgv: [] })"
      : invoke
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8' })
    if (result.status !== 0) throw new Error(JSON.stringify({stderr: result.stderr, error: String(result.error), status: result.status}))
    observe('value', result.stdout.trim())
  },
  check: (_history, trace, expected) => differs('value', 'child output', trace[0]?.value, expected) ?? pass,
})
`,
    )
    const authored = join(dir, `mutants`)
    mkdirSync(authored)
    writeFileSync(
      join(authored, `patches.json`),
      JSON.stringify([
        {
          id: `same`,
          source: `source.mjs`,
          find: `return true`,
          replace: `return !!1`,
          intent: `keep the same output`,
          author: `fixture`,
        },
        {
          id: `spins`,
          source: `source.mjs`,
          find: `return true`,
          replace: `while (true) {}`,
          intent: `never return`,
          author: `fixture`,
        },
        {
          id: `wrong`,
          source: `source.mjs`,
          find: `return true`,
          replace: `return false`,
          intent: `change the output`,
          author: `fixture`,
        },
      ]),
    )
    const out = join(dir, `report`)
    const outerManifest = join(dir, `outer-sources.json`)
    if (pool === `nested threads`) writeFileSync(outerManifest, `[]`)
    const env =
      pool === `nested threads`
        ? {
            ...process.env,
            NODE_OPTIONS: [
              process.env.NODE_OPTIONS,
              `--import=${pathToFileURL(join(home, `child-writes.mjs`)).href}`,
            ]
              .filter(Boolean)
              .join(` `),
            ORACLE_GAPS_CHILD_SCHEMATA: outerManifest,
            ORACLE_GAPS_CHILD_WRITES: join(dir, `outer-events.jsonl`),
            ORACLE_GAPS_CHILD_TEST: `outer execution`,
          }
        : process.env
    const run = spawnSync(
      process.execPath,
      [
        join(home, `index.mjs`),
        `--package`,
        dir,
        `--source`,
        `source.mjs`,
        `--contexts`,
        `1`,
        `--no-store`,
        `--pool`,
        pool === `nested threads` ? `threads` : pool,
        `--mutants`,
        authored,
        `--out`,
        out,
      ],
      {
        encoding: `utf8`,
        timeout: 60_000,
        env,
      },
    )
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0)
    expect(
      readdirSync(out).filter((name) => name.endsWith(`.sources.json`)),
    ).toEqual([])
    expect(
      readdirSync(dir).filter((name) => name.startsWith(`.oracle-gaps-`)),
    ).toEqual([])
    const results = JSON.parse(readFileSync(join(out, `results.json`), `utf8`))
    expect(
      results.baseline.every((file: { failed: number }) => file.failed === 0),
      JSON.stringify(results.baseline),
    ).toBe(true)
    const mutants = Array.isArray(results) ? results : results.results
    expect(mutants.length).toBeGreaterThan(0)
    expect(
      mutants
        .filter((m: { authored?: boolean }) => !m.authored)
        .map((m: { outcome: string }) => m.outcome),
    ).toEqual([`killed`, `killed`])
    expect(
      mutants.find((m: { authoredId?: string }) => m.authoredId === `wrong`)
        .outcome,
    ).toBe(`killed`)
    expect(
      mutants.find((m: { authoredId?: string }) => m.authoredId === `same`)
        .outcome,
    ).not.toBe(`killed`)
    expect(
      mutants.find((m: { authoredId?: string }) => m.authoredId === `spins`)
        .outcome,
    ).not.toBe(`killed`)
  },
  65_000,
)

test(`a child that spins exits at its call budget and records the cut`, () => {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), `gap-child-budget-`)),
  )
  dirs.push(dir)
  const file = join(dir, `spin.mjs`),
    manifest = join(dir, `sources.json`),
    log = join(dir, `events.jsonl`)
  const text = `while (true) {}`
  writeFileSync(file, text)
  writeFileSync(
    manifest,
    JSON.stringify([[file, instrument(ts, file, text, `spin.mjs`).childCode]]),
  )
  const result = spawnSync(
    process.execPath,
    [`--import`, pathToFileURL(join(home, `child-writes.mjs`)).href, file],
    {
      encoding: `utf8`,
      timeout: 10_000,
      env: {
        ...process.env,
        ORACLE_GAPS_CHILD_SCHEMATA: manifest,
        ORACLE_GAPS_CHILD_WRITES: log,
        ORACLE_GAPS_CHILD_MUTANT: `null`,
        ORACLE_GAPS_CHILD_TEST: `budget test`,
        ORACLE_GAPS_CHILD_BUDGET: `64`,
      },
    },
  )
  expect(result.status, result.stderr).toBe(86)
  const events = readFileSync(log, `utf8`)
    .trim()
    .split(`\n`)
    .map((line) => JSON.parse(line))
  expect(events).toContainEqual([`M`, `budget test`, `cut`])
})

test(`lost mutation telemetry leaves the child's output unchanged`, () => {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), `gap-child-lost-`)),
  )
  dirs.push(dir)
  const file = join(dir, `source.mjs`),
    manifest = join(dir, `sources.json`),
    log = join(dir, `unwritable-log`)
  const text = `globalThis.prepareLog(); console.log(true)`
  const bootstrap = join(dir, `bootstrap.mjs`)
  writeFileSync(
    bootstrap,
    `import { existsSync, rmSync, mkdirSync } from 'node:fs';
const log = ${JSON.stringify(log)};
globalThis.prepareLog = () => {
  // Native resolution marks cache unsafety independently; erase that marker
  // after loading, before forcing only the runtime's append to fail.
  rmSync(log + '.lost', { force: true });
  if (existsSync(log + '.lost')) throw new Error('loss before mutation append');
  rmSync(log, { force: true }); mkdirSync(log);
};
await import(${JSON.stringify(pathToFileURL(file).href)});`,
  )
  writeFileSync(file, text)
  writeFileSync(
    manifest,
    JSON.stringify([
      [file, instrument(ts, file, text, `source.mjs`).childCode],
    ]),
  )
  const result = spawnSync(
    process.execPath,
    [`--import`, pathToFileURL(join(home, `child-writes.mjs`)).href, bootstrap],
    {
      encoding: `utf8`,
      timeout: 10_000,
      env: {
        ...process.env,
        ORACLE_GAPS_CHILD_SCHEMATA: manifest,
        ORACLE_GAPS_CHILD_WRITES: log,
        ORACLE_GAPS_CHILD_MUTANT: `null`,
      },
    },
  )
  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout.trim()).toBe(`true`)
  expect(existsSync(`${log}.lost`)).toBe(true)
})
