import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import {
  cliTypeScript,
  declarationsOf,
} from '../../packages/oracles/oracle-gaps/declarations.mjs'

const ignored = new Set([
  'node_modules',
  'coverage',
  'dist',
  'build',
  '__pycache__',
  'target',
  'out',
])
const tests = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const sources = /\.(?:[cm]?[jt]sx?|py|rs|go|html|json)$/
function walk(dir, visit) {
  let files
  try {
    files = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const f of files) {
    if (f.name.startsWith('.') || ignored.has(f.name)) continue
    const path = join(dir, f.name)
    if (f.isDirectory()) walk(path, visit)
    else if (f.isFile() && sources.test(f.name)) visit(path)
  }
}

// A project may be a package or the worktree that contains it. Reading the
// catalog never loads its test modules, config, or dependencies.
export function inventory(roots, match) {
  const ts = cliTypeScript()
  const previous = new Map()
  let started = false
  return () => {
    const changed = new Set()
    const seen = new Set()
    const files = []
    for (const root of roots) {
      const packages = new Set([root])
      const paths = []
      walk(root, (path) => {
        paths.push(path)
        if (path.endsWith(sep + 'package.json')) packages.add(dirname(path))
      })
      const ordered = [...packages].sort((a, b) => b.length - a.length)
      for (const path of paths) {
        if (seen.has(path)) continue
        const stat = statSync(path, { throwIfNoEntry: false })
        if (!stat) continue
        seen.add(path)
        const old = previous.get(path)
        const stamp = stat.mtimeMs + ' ' + stat.size
        const edit = old?.stamp !== stamp
        if (started && edit) changed.add(path)
        let declaration = old?.declaration
        if (edit && tests.test(path)) {
          try {
            const text = readFileSync(path, 'utf8')
            declaration = /oracleProperty|\bowns\b/.test(text)
              ? declarationsOf(path, text, ts)
              : null
          } catch {
            declaration = null
          }
        }
        previous.set(path, { stamp, declaration })
        if (!declaration?.oracleFile) continue
        const cwd = ordered.find((dir) => path.startsWith(dir + sep)) ?? root
        const file = relative(cwd, path).replaceAll('\\', '/')
        if (!match || match.test(file))
          files.push({
            path,
            cwd,
            file,
            owns: [...new Set(declaration.entries)],
            problem: declaration.problem,
          })
      }
    }
    for (const path of previous.keys())
      if (!seen.has(path)) {
        previous.delete(path)
        changed.add(path)
      }
    const html = [...seen].filter((p) => p.endsWith('.html'))
    for (const f of files) {
      const folder = f.path + '.views' + sep
      f.views = html
        .filter((p) => p.startsWith(folder))
        .map((p) => relative(folder, p))
    }
    started = true
    return { files, changed }
  }
}
