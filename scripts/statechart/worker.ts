import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { inspect } from 'node:util'
import { publish } from './publish.ts'
import { checkView } from './compiler/frontends/view.ts'
import { compile } from './compiler/pipeline.ts'
import { check, messageOf } from './compiler/run.ts'

const [stage, specFile, configFile, viewFile, historiesFile] =
  process.argv.slice(2)

try {
  const view = checkView(
    viewFile ? await import(pathToFileURL(path.resolve(viewFile)).href) : {},
    inspect,
  )
  const result = await check(specFile, configFile)
  const compiled = compile(result, view)
  const { files, exit } = compiled
  const draft = path.join(stage, 'draft')
  fs.mkdirSync(draft)
  for (const [name, parts] of files) {
    const fd = fs.openSync(path.join(draft, name), 'wx')
    try {
      for (const part of parts)
        fs.writeSync(fd, typeof part === 'string' ? Buffer.from(part) : part)
      fs.writeSync(fd, '\n')
    } finally {
      fs.closeSync(fd)
    }
  }
  publish(draft, result, compiled, path.basename(configFile), historiesFile)
  fs.renameSync(draft, path.join(stage, 'done'))
  process.exit(exit)
} catch (error) {
  console.error(messageOf(error))
  process.exit(2)
}
