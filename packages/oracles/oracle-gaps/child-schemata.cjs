// Native module hooks and telemetry have separate lifetimes. Each manifest
// installs its own loader; generated modules bind a telemetry scope lexically.
const { readFileSync } = require('node:fs')
const { register } = require('node:module')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')
const { contextFor, scopeFor } = require('./native-runtime.cjs')
const context = contextFor()
if (context) {
  const scope = scopeFor(context)
  globalThis.__oracleGapsChild = scope.runtime
  if (!scope.registered) {
    // Validate before registering: the manifest is not loaded through its hook.
    JSON.parse(readFileSync(context.manifest, 'utf8'))
    const loader = pathToFileURL(join(__dirname, 'child-schemata-loader.mjs'))
    // register() reuses module state for an identical URL. Each installation
    // needs an initializer whose manifest cannot be replaced by a later one.
    loader.searchParams.set(
      'oracleGapsScope',
      JSON.stringify([context.manifest, scope.identity]),
    )
    register(loader, {
      data: {
        manifest: context.manifest,
        runtime: __filename,
        log: context.log,
        context,
      },
    })
    scope.registered = true
  }
}
