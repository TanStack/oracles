#!/usr/bin/env node
/**
 * Thin CLI wrapper over `src/atlas-render.ts` (`renderAtlasHtml`).
 *
 * Usage:
 *   node scripts/render-atlas.mjs <atlas-input.json> <out.html>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { renderAtlasHtml } from '../src/atlas-render.ts'

const [inArg, outArg] = process.argv.slice(2)
if (!inArg || !outArg) {
  console.error(
    `Usage: node scripts/render-atlas.mjs <atlas-input.json> <out.html>`,
  )
  process.exit(1)
}

const data = JSON.parse(readFileSync(resolve(inArg), `utf8`))
const html = renderAtlasHtml(data)
writeFileSync(resolve(outArg), html)
console.log(
  `Rendered ${resolve(outArg)} (${(html.length / 1024).toFixed(1)} KB)`,
)
