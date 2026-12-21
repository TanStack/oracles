/**
 * The map command preserves package, entry and compiler selection in its
 * version 1 JSON. Invalid arguments refuse with a diagnostic and exit 2.
 *
 * ```js
 * map() // → the current package's exported main callable
 * map({entry: 'other.ts'}) // → the selected source's callable
 * map({tsconfig: 'exact.json'}) // → exact optional fields omit undefined
 * ```
 *
 * For every supported selection, the command inventories that source under
 * that compiler policy. The Map a package reference and the CLI's existing
 * package-scoped argument protocol supply this promise. The model is a
 * finite source specification: two public names and an optional Boolean.
 * It never calls the mapper. Real Node children receive relative and absolute
 * paths, and a default-package case starts in the fixture directory.
 *
 * The checkpoint is command completion. Text rendering and OS signal delivery
 * have separate receiving boundaries. No package source executes here.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { differs, oracleProperty, pass } from '../src/index.js'

const cli = fileURLToPath(new URL('./index.mjs', import.meta.url))
const selections = [
  'default',
  'package',
  'entry',
  'entry absolute',
  'compiler',
  'compiler absolute',
  'unknown',
  'outside entry',
  'outside compiler',
]
const invalid = (p) => p === 'unknown' || p.startsWith('outside ')
const model = (p) =>
  invalid(p)
    ? { code: 2, error: true, packet: null }
    : {
        code: 0,
        error: false,
        packet: {
          version: 1,
          route: p.startsWith('entry')
            ? ['./other.ts', [], 'other.ts']
            : ['.', ['import'], 'main.ts'],
          name: p.startsWith('entry') ? 'chosen' : 'main',
          optional: true,
          values: p.startsWith('compiler')
            ? ['false', 'true']
            : ['false', 'true', 'undefined'],
        },
      }

oracleProperty({
  id: 'oracle-gaps.map.arguments',
  owns: ['oracle-gaps/map-cli.mjs#runMap', 'oracle-gaps/index.mjs#mapCommand'],
  law: {
    statement:
      'For every supported map selection, the versioned JSON inventories the requested package, entry and compiler policy; invalid flags and outside paths refuse with a diagnostic.',
    authority:
      'docs/reference/gap-check-and-replay.md, Map a package; the existing package-scoped CLI path and refusal protocol.',
    limits:
      'Two finite source files, an optional Boolean, default or exact compiler policy, and invalid-flag or outside-path refusals. Text layout and signals are separate.',
  },
  histories: { enumerated: selections },
  model,
  driver(p, observe) {
    const pkg = mkdtempSync(join(tmpdir(), 'oracle-map-arguments-'))
    try {
      writeFileSync(
        join(pkg, 'package.json'),
        JSON.stringify({ exports: { import: './main.ts' } }),
      )
      writeFileSync(
        join(pkg, 'tsconfig.json'),
        '{"compilerOptions":{"noLib":true}}',
      )
      writeFileSync(
        join(pkg, 'exact.json'),
        '{"compilerOptions":{"noLib":true,"strict":true,"exactOptionalPropertyTypes":true}}',
      )
      for (const [file, name] of [
        ['main.ts', 'main'],
        ['other.ts', 'chosen'],
      ])
        writeFileSync(
          join(pkg, file),
          `export const ${name} = (options: {enabled?: boolean}) => options.enabled; throw Error('never execute')`,
        )
      const args = [
        'map',
        '--json',
        ...(p === 'default' ? [] : ['--package', pkg]),
      ]
      if (p.startsWith('entry'))
        args.push(
          '--entry',
          p.endsWith('absolute') ? join(pkg, 'other.ts') : 'other.ts',
        )
      if (p.startsWith('compiler'))
        args.push(
          '--tsconfig',
          p.endsWith('absolute') ? join(pkg, 'exact.json') : 'exact.json',
        )
      if (p === 'unknown') args.push('--unknown')
      if (p === 'outside entry') args.push('--entry', '../outside.ts')
      if (p === 'outside compiler') args.push('--tsconfig', '../outside.json')
      const result = spawnSync(process.execPath, [cli, ...args], {
        cwd: pkg,
        encoding: 'utf8',
        timeout: 10000,
      })
      if (result.error) throw result.error
      let packet = null
      if (result.stdout.trim()) {
        const data = JSON.parse(result.stdout),
          entry = data.entries[0],
          op = entry.operations[0],
          field = op?.parameters[0]?.cases[0]
        packet = {
          version: data.version,
          route: [entry.subpath, entry.conditions, entry.file],
          name: op?.name,
          optional: field?.optional,
          values: field?.values,
        }
      }
      observe('command', {
        code: result.status,
        error: !!result.stderr.trim(),
        packet,
      })
    } catch (error) {
      observe('command', { error: error.name, message: error.message })
    } finally {
      rmSync(pkg, { recursive: true, force: true })
    }
  },
  check: (_, trace, expected) =>
    differs('command', 'selected inventory', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose the protocol version',
      law: 'selected inventory',
      history: { enumerated: 0 },
      corrupt: ([row]) => [
        {
          ...row,
          value: { ...row.value, packet: { ...row.value.packet, version: 0 } },
        },
      ],
    },
  ],
})
