// Static discovery has no owner, test runner or mutation prerequisite.
import { parseArgs } from 'node:util'
import { packagePath } from './args.mjs'
import { mapPackage } from './map.mjs'
import { realPathOf } from './paths.mjs'

export function runMap(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      package: { type: 'string', default: '.' },
      entry: { type: 'string' },
      tsconfig: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log(
      'Usage: oracle-gaps map [--package <dir>] [--entry <file>] [--tsconfig <file>] [--json]',
    )
    return
  }
  const pkg = realPathOf(values.package)
  const local = (name) =>
    name === undefined ? undefined : packagePath(pkg, name)
  const map = mapPackage(pkg, {
    entry: local(values.entry),
    tsconfig: local(values.tsconfig),
  })
  if (values.json) {
    console.log(JSON.stringify({ version: 1, ...map }, null, 2))
    return
  }
  for (const { subpath, conditions, file, operations } of map.entries) {
    console.log(
      `${subpath} [${conditions.join(', ')}] ${file} (${operations.length} signatures)`,
    )
    for (const op of operations) {
      console.log(
        `  ${op.kind} ${op.name}${op.signature} — ${op.file} @${op.start}${op.implementation ? '' : ' (declaration)'}`,
      )
      for (const arg of op.parameters) {
        for (const callback of arg.callbacks)
          console.log(`    ${arg.name} callback ${callback}`)
        const variants = arg.cases.some((c) => c.variant > 0)
        for (const c of arg.cases) {
          const path = [arg.name, ...c.path].join('.')
          console.log(
            `    ${variants ? '[arm ' + c.variant + '] ' : ''}${path}${c.optional ? '?' : ''} = ${[...c.values, ...c.callbacks].join(' | ')}`,
          )
        }
      }
    }
  }
  for (const message of map.diagnostics) console.log('  ! ' + message)
}
