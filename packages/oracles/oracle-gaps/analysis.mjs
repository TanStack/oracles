// The static half of a check: what the report owes before any test runs
// (check.mjs). It instruments each source file (schemata.mjs), reads every
// oracle file's `owns` declaration and refuses a broken one, resolves each
// function's owners through the type checker (owners.mjs), and names the
// function each mutant belongs to. It reads only files, so the CLI's own
// oracle checks it in-process.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { packagePath } from './args.mjs'
import { posix, relativeWithin } from './paths.mjs'
import { Refusal } from './ending.mjs'
import { ownership, readOwns, splitEntry } from './owners.mjs'
import { instrument } from './schemata.mjs'

/**
 * Whether a path is a runner copy of a test file (check.mjs, runBatch), this
 * process's or one that a check which died left behind. Discovery skips
 * copies: a copy is never a test file.
 */
export const isRunnerCopy = (path) => basename(path).startsWith(`.oracle-gaps-`)

// One compiler host per TypeScript copy, and the last analysis of each
// package. The host keeps every file it parsed: the declarations under
// node_modules, such as the standard library's, until the package's
// dependencies change, and a package's own file until its text changes or
// a program no longer holds it. A later program then reuses the parsed and
// bound file instead of parsing it again, which makes each later program
// several times faster to build; through the daemon, a check after an edit
// parses only the files the edit touched. The last analysis keeps the
// package's program, for TypeScript to reuse its structure from, and the
// ownership read from it, with the key of what it was read from: the `owns`
// declarations, the text of every package file in the program, and the
// package's manifest and lockfile. Resolving the reference trees through the
// type checker is the analysis's cost (27 s on TanStack DB's `db` package,
// where the program itself builds in 0.3 s), and an edit to a test file
// changes none of those inputs. The ownership closes over its program, so
// one program per package stays in memory, never two.
const hosts = new WeakMap()
const analyses = new WeakMap()
const compilerOptions = (ts) => ({
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowJs: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
})
const inDependencies = (name) => name.includes(`/node_modules/`)
function hostFor(ts) {
  if (!hosts.has(ts)) {
    const base = ts.createCompilerHost(compilerOptions(ts))
    const kept = new Map()
    hosts.set(ts, {
      ...base,
      kept,
      getSourceFile(name, language, onError, fresh) {
        // A dependency's file is kept as parsed; a package's file is parsed
        // again only when its text changed.
        const text = inDependencies(name) ? undefined : base.readFile(name)
        const known = kept.get(name)
        if (known && (text === undefined || known.text === text))
          return known.file
        const file = base.getSourceFile(name, language, onError, fresh)
        kept.set(name, { text, file })
        return file
      },
    })
  }
  return hosts.get(ts)
}
/** The lockfile that pins the package's dependencies, if any. */
function lockfileOf(pkg) {
  for (let dir = pkg; ; dir = dirname(dir)) {
    for (const name of [`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`])
      if (existsSync(join(dir, name))) return join(dir, name)
    if (dirname(dir) === dir) return undefined
  }
}
const textOf = (path) => {
  try {
    return readFileSync(path, `utf8`)
  } catch {
    return ``
  }
}
/**
 * The program over `roots` and the ownership read from it and
 * `declarations`, or the package's last ownership when it was read from the
 * same declarations, the same text of every program file outside
 * node_modules, and the same manifest and lockfile. A changed manifest or
 * lockfile also drops the host's kept dependency files, so the next program
 * reads the installed dependencies again.
 */
function analysisOf(ts, pkg, roots, declarations) {
  if (!analyses.has(ts)) analyses.set(ts, new Map())
  const host = hostFor(ts)
  const last = analyses.get(ts).get(pkg)
  const lockfile = lockfileOf(pkg)
  const dependencies = createHash(`sha1`)
    .update(textOf(join(pkg, `package.json`)))
    .update(`\0`)
    .update(lockfile ? textOf(lockfile) : ``)
    .digest(`hex`)
  if (last && last.dependencies !== dependencies)
    for (const name of host.kept.keys())
      if (inDependencies(name)) host.kept.delete(name)
  const program = ts.createProgram(
    roots,
    compilerOptions(ts),
    host,
    last?.program,
  )
  // A package file the program no longer holds (renamed, deleted) leaves
  // the host's memory.
  const held = new Set(program.getSourceFiles().map((file) => file.fileName))
  for (const name of host.kept.keys())
    if (!inDependencies(name) && !held.has(name)) host.kept.delete(name)
  const hash = createHash(`sha1`)
  hash.update(dependencies)
  hash.update(JSON.stringify([...declarations].sort()))
  for (const file of program.getSourceFiles())
    if (!inDependencies(file.fileName)) {
      hash.update(`\0${file.fileName}\0`)
      hash.update(file.text)
    }
  const key = hash.digest(`hex`)
  const owned =
    last?.key === key ? last.owned : ownership(ts, program, pkg, declarations)
  analyses.get(ts).set(pkg, { program, owned, key, dependencies })
  return owned
}

/**
 * The instrumented sources, the mutants (each with its function), the
 * oracle files' declarations, and the ownership. `testFiles` are the
 * absolute paths of every test file the package's config includes. A
 * declaration that names nothing, a list that is not a literal, or an entry
 * that names a missing file or function throws, because it would hide gaps.
 * A run with no oracle file, or in which no function of a selected source
 * has an owner through the call trees, throws too.
 */
export function analyze(ts, pkg, sources, testFiles) {
  const relative = (file) => relativeWithin(pkg, file) ?? posix(file)
  // An oracle file is a test file that calls `oracleProperty`, or passes a
  // literal `owns` list to any call, such as a wrapper's (owners.mjs).
  const declarations = new Map()
  for (const file of testFiles) {
    const declared = readOwns(ts, file, readFileSync(file, `utf8`))
    if (!declared.declares) continue
    if (declared.problem)
      throw new Refusal(
        `${relative(file)}: ${declared.problem}`,
        `Write the owns list as a literal array of strings, such as owns: ['src/x.ts#run'].`,
      )
    // Each entry's file as the package names it, as `--source` is.
    const entries = declared.entries.map((entry) => {
      const [source, fn] = splitEntry(entry)
      let named
      try {
        named = packagePath(pkg, source)
      } catch (error) {
        throw new Refusal(
          `${relative(file)}: owns entry ${entry}: ${error.message}`,
          `Name a file inside the package in this owns entry.`,
        )
      }
      if (!existsSync(join(pkg, named)))
        throw new Refusal(
          `${relative(file)}: owns entry ${entry} names a missing file, ${source}`,
          `Correct the file in this owns entry, relative to the package.`,
        )
      return fn === undefined ? named : `${named}#${fn}`
    })
    declarations.set(file, entries)
  }
  // A run that owns nothing would read every mutant as unowned, so it is
  // refused here, once (maintainer decision, 2026-11-10).
  if (declarations.size === 0)
    throw new Refusal(
      `no oracle file: no test file calls oracleProperty, so no file owns any selected source`,
      `Declare owns: ['src/x.ts#fn'] in the oracleProperty call of the oracle that judges these sources.`,
    )
  const instrumented = new Map()
  const mutants = []
  for (const source of sources) {
    const path = realpathSync(join(pkg, source))
    const result = instrument(
      ts,
      path,
      readFileSync(path, `utf8`),
      source,
      mutants.length,
    )
    instrumented.set(path, result.code)
    mutants.push(...result.mutants)
  }
  // A function's owners are the oracle files whose `owns` reference trees
  // contain it; only their tests judge its mutants. The type checker reads
  // the package from the sources and the files owns names.
  const owned = analysisOf(
    ts,
    pkg,
    [
      ...new Set([
        ...sources,
        ...[...declarations.values()]
          .flat()
          .map((entry) => splitEntry(entry)[0]),
      ]),
    ].map((source) => posix(join(pkg, source))),
    declarations,
  )
  // A bad entry is named before the run's lack of an owner, which it can
  // cause: the entry is what the author must fix.
  for (const [file, entries] of declarations)
    for (const entry of entries) {
      const [source, fn] = splitEntry(entry)
      if (fn !== undefined && !owned.has(source, fn))
        throw new Refusal(
          `${relative(file)}: owns entry ${entry} names no function in ${source}`,
          `Name a function or module-level variable that ${source} defines in this owns entry, such as ${source}#run, ${source}#Class.method, or ${source}#TABLE.`,
        )
    }
  // Owned through the call trees, which may reach a selected source from an
  // entry in another file.
  if (!sources.some((source) => owned.ownsAny(source)))
    throw new Refusal(
      `no file owns any selected source: no function of a --source file has an owner`,
      `Add an owns entry for a function of a --source file to the oracle that judges it.`,
    )
  // Each mutant belongs to the innermost unit (a function or module data)
  // whose text holds its site; its key reads that unit's name, and its
  // owners are that unit's.
  for (const mutant of mutants)
    mutant.function = owned.at(mutant.source, mutant.position).name
  return { instrumented, mutants, declarations, owned }
}
