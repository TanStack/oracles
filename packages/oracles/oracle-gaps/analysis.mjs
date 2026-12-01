// The static half of a check: what the report owes before any test runs
// (check.mjs). It instruments each source file (schemata.mjs), reads every
// oracle file's `owns` declaration and refuses a broken one, resolves each
// function's owners through the type checker (owners.mjs), and names the
// function each mutant belongs to. It reads only files, so the CLI's own
// oracle checks it in-process.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, join } from 'node:path'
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

// One compiler host per TypeScript copy. Every file it parses is kept with
// the text it parsed: the declarations under node_modules, such as the
// standard library's, for good, and a package's own file until its text
// changes. A later program then reuses the parsed and bound file instead of
// parsing it again, which makes each later program several times faster to
// build; through the daemon, a check after an edit parses only the files the
// edit touched. The last program of each package is kept too (`programs`),
// so TypeScript can reuse its structure where the imports are unchanged.
const hosts = new WeakMap()
const programs = new WeakMap()
// The last ownership of each package, with the key of what it was read
// from: the `owns` declarations and the text of every package file in the
// program. Resolving the reference trees through the type checker is the
// analysis's cost (27 s on TanStack DB's `db` package, where the program
// itself builds in 0.3 s), and an edit to a test file changes none of its
// inputs: only the production sources and the declarations do.
const ownerships = new WeakMap()
const compilerOptions = (ts) => ({
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowJs: true,
  noEmit: true,
  skipLibCheck: true,
  types: [],
})
function hostFor(ts) {
  if (!hosts.has(ts)) {
    const base = ts.createCompilerHost(compilerOptions(ts))
    const kept = new Map()
    hosts.set(ts, {
      ...base,
      getSourceFile(name, language, onError, fresh) {
        const known = kept.get(name)
        if (name.includes(`/node_modules/`)) {
          if (known) return known.file
        } else {
          // A file of the package is parsed again only when its text changed.
          const text = base.readFile(name)
          if (known && known.text === text) return known.file
          const file = base.getSourceFile(name, language, onError, fresh)
          kept.set(name, { text, file })
          return file
        }
        const file = base.getSourceFile(name, language, onError, fresh)
        kept.set(name, { file })
        return file
      },
    })
  }
  return hosts.get(ts)
}
/** The last program built over a package, for TypeScript to reuse from. */
function programsFor(ts) {
  if (!programs.has(ts)) programs.set(ts, new Map())
  return programs.get(ts)
}
/**
 * The ownership read from `program` and `declarations`, or the last one of
 * the package when it was read from the same declarations and the same text
 * of every file in the program outside node_modules.
 */
function ownershipOf(ts, program, pkg, declarations) {
  if (!ownerships.has(ts)) ownerships.set(ts, new Map())
  const hash = createHash(`sha1`)
  hash.update(JSON.stringify([...declarations].sort()))
  for (const file of program.getSourceFiles())
    if (!file.fileName.includes(`/node_modules/`))
      hash.update(`\0${file.fileName}\0${file.text}`)
  const key = hash.digest(`hex`)
  const known = ownerships.get(ts).get(pkg)
  if (known?.key === key) return known.owned
  const owned = ownership(ts, program, pkg, declarations)
  ownerships.get(ts).set(pkg, { key, owned })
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
  const program = ts.createProgram(
    [
      ...new Set([
        ...sources,
        ...[...declarations.values()]
          .flat()
          .map((entry) => splitEntry(entry)[0]),
      ]),
    ].map((source) => posix(join(pkg, source))),
    compilerOptions(ts),
    hostFor(ts),
    programsFor(ts).get(pkg),
  )
  programsFor(ts).set(pkg, program)
  const owned = ownershipOf(ts, program, pkg, declarations)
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
