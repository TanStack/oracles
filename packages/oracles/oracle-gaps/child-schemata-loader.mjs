// Installed only by the gap-check harness. Never rewrites production files.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import runtimeSources from './runtime-sources.cjs'
const { bindRuntimeSource } = runtimeSources
let manifest
let ownerContext
let sources
let runtime
let log
export function initialize(data) {
  manifest = data.manifest
  ownerContext = data.context
  sources = new Map(JSON.parse(readFileSync(manifest, `utf8`)))
  runtime = pathToFileURL(data.runtime).href
  log = data.log
}
export async function load(url, context, nextLoad) {
  if (url.startsWith(`file:`)) {
    const path = fileURLToPath(new URL(url))
    const source = sources.get(path)
    if (source !== undefined) {
      const loaded = await nextLoad(url, context)
      // Native ESM only. CommonJS and non-JavaScript loaders keep their own semantics.
      if (loaded.format === `module`)
        return {
          ...loaded,
          source: bindRuntimeSource(source, manifest, {
            context: ownerContext,
            format: loaded.format,
          }).replace(
            /^(#![^\r\n\u2028\u2029]*)?/,
            (header) =>
              `${header}${header ? `\n` : ``}import ${JSON.stringify(runtime)};\n`,
          ),
        }
      return loaded
    }
  }
  return nextLoad(url, context)
}

// A native resolver can consult package maps and absent files before load()
// sees a URL. Until all those inputs are observable, this unit must be
// recomputed. Either channel can carry the mark without altering the import.
export async function resolve(specifier, context, nextResolve) {
  if (log && !isBuiltin(specifier)) {
    try {
      appendFileSync(
        log,
        `${JSON.stringify([`U`, `native module resolution`])}\n`,
      )
    } catch {
      // The marker remains a second channel if the log cannot be appended.
    }
    try {
      writeFileSync(`${log}.lost`, ``)
    } catch {
      // A complete U row still prevents reuse if marker creation fails.
    }
  }
  return nextResolve(specifier, context)
}
