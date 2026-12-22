// The public surface is independent of owns and of the test runner. Do not
// import the package: even its entry point can require a live environment.
import { readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { cliTypeScript } from './declarations.mjs'
import { isWithin, posix } from './paths.mjs'
import { describeEntry } from './map-types.mjs'

// Conditions are paths, including fallback array indices. Keep every
// alternative. The inventory makes no claim about which one Node selects.
function targets(value, conditions = []) {
  if (value === null) return []
  if (typeof value === 'object')
    return Object.entries(value).flatMap(([key, child]) =>
      targets(child, [...conditions, key]),
    )
  return [
    {
      conditions,
      file: typeof value === 'string' ? value : '',
    },
  ]
}

// A subpath has a single capture. A target can substitute it several
// times. Derive the width without interpreting file names as regex.
function capture(pattern, file) {
  const parts = pattern.split('*')
  const width = (file.length - parts.join('').length) / (parts.length - 1)
  const match = file.slice(parts[0].length, parts[0].length + width)
  return match && pattern.replaceAll('*', () => match) === file
    ? match
    : undefined
}

function exportsOf(manifest) {
  const value = manifest.exports
  if (value !== undefined) {
    if (Object.keys(value ?? {}).some((k) => k.startsWith('.'))) return value
    return { '.': value }
  }
  const fields = Object.fromEntries(
    ['source', 'types', 'typings', 'module', 'main']
      .filter((k) => typeof manifest[k] === 'string')
      .map((k) => [k, manifest[k]]),
  )
  return { '.': Object.keys(fields).length ? fields : 'index.js' }
}

// For each wildcard, first discover names across *all* its alternatives.
// A file in just the types view exposes a missing runtime build too.
// An exact subpath or a more specific pattern can block the whole route.
export function manifestEntries(manifest, files) {
  const table = exportsOf(manifest)
  const patterns = Object.keys(table)
    .filter((key) => key.includes('*'))
    .sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length)
  const entries = []
  const diagnostics = []
  const invalidTargets = new Set()
  const add = (subpath, { conditions, file, invalid }) => {
    const row = { subpath, conditions, file }
    entries.push(row)
    if (invalid) invalidTargets.add(row)
  }
  for (const [key, value] of Object.entries(table)) {
    const leaves = targets(value).map(({ conditions, file }) => {
      const invalid = manifest.exports !== undefined && !file.startsWith('./')
      if (invalid) diagnostics.push(`${key}: invalid package target ${file}`)
      return {
        conditions,
        file: invalid ? file : file.replace(/^\.\//, ''),
        invalid,
      }
    })
    if (!patterns.includes(key)) {
      for (const leaf of leaves) add(key, leaf)
      continue
    }
    for (const leaf of leaves) if (leaf.invalid) add(key, leaf)
    const valid = leaves.filter((leaf) => !leaf.invalid)
    const matches = new Set()
    for (const { file } of valid) {
      if (!file.includes('*')) {
        diagnostics.push(`${key}: ${file} does not enumerate subpaths`)
        continue
      }
      for (const candidate of files()) {
        const match = capture(file, candidate)
        if (match !== undefined) matches.add(match)
      }
    }
    if (!matches.size && valid.some((l) => l.file.includes('*')))
      diagnostics.push(`${key}: no matching package files`)
    for (const match of matches) {
      const subpath = key.replace('*', () => match)
      if (
        Object.hasOwn(table, subpath) ||
        patterns.find((p) => capture(p, subpath) !== undefined) !== key
      )
        continue
      for (const { conditions, file } of valid)
        add(subpath, {
          conditions,
          file: file.replaceAll('*', () => match),
        })
    }
  }
  return { entries, diagnostics, invalidTargets }
}

function discover(ts, pkg, entry) {
  if (entry)
    return {
      entries: [{ subpath: './' + entry, conditions: [], file: entry }],
      diagnostics: [],
    }
  const raw = ts.sys.readFile(resolve(pkg, 'package.json'))
  if (raw === undefined)
    return {
      entries: [],
      diagnostics: ['No package.json. Select a source file with --entry.'],
    }
  let manifest
  try {
    manifest = JSON.parse(raw)
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest))
      throw new TypeError('Expected an object')
  } catch {
    return {
      entries: [],
      diagnostics: ['Invalid package.json. Select a source file with --entry.'],
    }
  }
  let files
  return manifestEntries(
    manifest,
    () =>
      (files ??= ts.sys
        .readDirectory(pkg, undefined, ['**/node_modules/**', '**/.git/**'])
        .map((file) => posix(relative(pkg, file)))),
  )
}

// Each request resolves afresh. In particular a manifest, path mapping,
// added module or declaration file can change an otherwise identical scan.
// Keep the ownership program's bundler defaults and caches independent.
export function mapPackage(pkg, options) {
  const scan = mapPackageSteps(pkg, options)
  let step = scan.next()
  while (!step.done) step = scan.next()
  return step.value
}

// The CLI gives Node an event-loop turn between these compiler steps. Other
// callers drain the same iterator synchronously and get the same inventory.
export function* mapPackageSteps(pkg, { entry, tsconfig, sources = [] } = {}) {
  yield
  const ts = cliTypeScript()
  const relativeFile = (file) => posix(relative(pkg, file))
  const local = (file) => relativeFile(resolve(pkg, file))
  const {
    entries,
    diagnostics,
    invalidTargets = new Set(),
  } = discover(ts, pkg, entry && local(entry))
  const roots = new Set()
  for (const source of sources) {
    const file = local(source)
    if (!entries.some((e) => e.file === file))
      entries.push({ subpath: './' + file, conditions: ['source'], file })
  }
  for (const row of entries) {
    if (invalidTargets.has(row)) continue
    const path = posix(resolve(pkg, row.file))
    if (!isWithin(pkg, path) || !row.file)
      diagnostics.push(`${row.subpath}: invalid package target ${row.file}`)
    else if (!ts.sys.fileExists(path))
      diagnostics.push(
        `${row.subpath}: missing ${row.file}. Select its source with --entry.`,
      )
    else if (!/\.[cm]?[jt]sx?$/.test(row.file))
      diagnostics.push(`${row.subpath}: unsupported ${row.file}`)
    else {
      row.file = relativeFile(path)
      roots.add(path)
    }
  }
  if (!roots.size) {
    yield
    return {
      entries: entries.map((row) => ({ ...row, operations: [] })),
      diagnostics,
    }
  }
  const config = resolve(pkg, tsconfig ?? 'tsconfig.json')
  const report = (d) =>
    diagnostics.push(ts.flattenDiagnosticMessageText(d.messageText, ' '))
  const parsed =
    tsconfig || ts.sys.fileExists(config)
      ? ts.getParsedCommandLineOfConfigFile(
          config,
          {},
          { ...ts.sys, onUnRecoverableConfigFileDiagnostic: report },
        )
      : undefined
  parsed?.errors.forEach(report)
  const options = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    types: [],
    ...parsed?.options,
    allowJs: true,
  }
  // Keep original source offsets, including a byte-order mark. The default
  // TypeScript system reader strips it, unlike the instrumenter's reader.
  const host = ts.createCompilerHost(options)
  host.readFile = (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return undefined
    }
  }
  host.getSourceFile = (path, language) => {
    const text = host.readFile(path)
    return text === undefined
      ? undefined
      : ts.createSourceFile(path, text, language)
  }
  yield
  const program = ts.createProgram([...roots], options, host)
  const operations = new Map()
  for (const path of roots) {
    yield
    const file = program.getSourceFile(path)
    if (!file) {
      diagnostics.push(`Cannot resolve ${relativeFile(path)}`)
      continue
    }
    for (const diagnostic of program.getSyntacticDiagnostics(file))
      diagnostics.push(
        relativeFile(path) +
          ': ' +
          ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
      )
    for (const node of file.statements) {
      if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        !program.getTypeChecker().getSymbolAtLocation(node.moduleSpecifier)
      )
        diagnostics.push(
          `${relativeFile(path)}: unresolved export ${node.moduleSpecifier.text}`,
        )
    }
    const result = describeEntry(ts, program, file)
    diagnostics.push(
      ...result.diagnostics.map((d) => relativeFile(path) + ': ' + d),
    )
    operations.set(
      relativeFile(path),
      result.operations.map((op) => ({ ...op, file: relativeFile(op.file) })),
    )
  }
  for (const row of entries)
    row.operations = invalidTargets.has(row)
      ? []
      : (operations.get(row.file) ?? [])
  const compiler = {
    target: ts.ScriptTarget[options.target],
    module: ts.ModuleKind[options.module],
    moduleResolution: ts.ModuleResolutionKind[options.moduleResolution],
    strict: options.strict,
    types: options.types,
    allowJs: options.allowJs,
  }
  yield
  return { entries, diagnostics: [...new Set(diagnostics)], compiler }
}
