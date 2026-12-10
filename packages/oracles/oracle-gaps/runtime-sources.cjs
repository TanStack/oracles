// Copied locations retain original source identity. The pure telemetry
// bootstrap also binds the right runtime in fresh workers and loader realms.
const {
  copyFileSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} = require('node:fs')
const { join } = require('node:path')
const { contextFor } = require('./native-runtime.cjs')
function bindRuntimeSource(entry, manifest, options = {}) {
  if (typeof entry === 'string') return entry
  const { code, binding, at } = entry
  const context = options.context ?? contextFor(manifest)
  const bootstrap = JSON.stringify(join(__dirname, 'native-runtime.cjs'))
  const call = context
    ? `scopeFor(${JSON.stringify(context)})`
    : `scopeForManifest(${JSON.stringify(manifest)})`
  const read =
    (options.format ?? entry.format) === 'commonjs'
      ? `require(${bootstrap})`
      : `${binding}Require(import.meta.url)(${bootstrap})`
  // Hoisted exports can run through an ESM cycle before this module body.
  // Initialize lazily, then retain the owning runtime in a private closure.
  const declaration = `\n${(options.format ?? entry.format) === 'commonjs' ? '' : `import { createRequire as ${binding}Require } from 'node:module';\n`}function ${binding}() { const runtime = ${read}.${call}.runtime; ${binding} = () => runtime; return runtime; }\n`
  if ((options.format ?? entry.format) === 'commonjs') {
    // User declarations belong to Node's module wrapper scope. Keep them in
    // an equivalent inner wrapper so a hoisted user `require` (or `module`)
    // cannot replace the loader binding used by our outer bootstrap.
    const header =
      /^#![^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029]|$)/.exec(code)?.[0] ??
      ''
    return `${header}${declaration}(function(exports,require,module,__filename,__dirname){\n${code.slice(header.length)}\n}).call(this,exports,require,module,__filename,__dirname);\n`
  }
  return code.slice(0, at) + declaration + code.slice(at)
}
function copyRuntimeSource(
  source,
  target,
  manifest = process.env.ORACLE_GAPS_CHILD_SCHEMATA,
) {
  const sources =
    manifest === undefined
      ? undefined
      : new Map(JSON.parse(readFileSync(manifest, 'utf8')))
  const entry = sources?.get(realpathSync(source))
  if (entry === undefined) copyFileSync(source, target)
  else writeFileSync(target, bindRuntimeSource(entry, manifest))
}
module.exports = { bindRuntimeSource, copyRuntimeSource }
