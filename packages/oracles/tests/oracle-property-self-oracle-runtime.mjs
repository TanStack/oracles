// A warm real Vitest server owns collection, workers, clocks and reporting.
// Each receiving request gets fresh test workers. Only Vite's unchanged-source
// transforms survive; the current owning mutation context travels via inject.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { normalizePath, transformWithEsbuild } from 'vite'
import { createSourceCompiler } from './oracle-property-self-oracle-source.mjs'
import { receivingEnvironment } from './oracle-property-self-oracle-environment.mjs'
import {
  ReportedHostFailure,
  hostFailureContext,
} from './oracle-property-self-oracle-host-failure.mjs'
import { createVitest, parseCLI } from 'vitest/node'
import SelfOracleReporter from './oracle-property-self-oracle-reporter.mjs'

const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const require = createRequire(import.meta.url)
const runtimePath = require.resolve('../oracle-gaps/native-runtime.cjs')
const contextKey = '@tanstack/oracles:self-oracle-owner'

function currentSource(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    // An unavailable cached input has no version. Vitest reports an error
    // if the receiving request actually imports it.
  }
}

// Binding code contains no request-specific owner. A cached module reads the
// current request's provided context when its fresh worker first executes it.
export function bindSubjectSource(entry) {
  if (typeof entry === 'string') return entry
  const { code, binding, at } = entry
  const declaration = `\nimport { inject as ${binding}Context } from 'vitest';\nimport { createRequire as ${binding}Require } from 'node:module';\nfunction ${binding}() { const runtime = ${binding}Require(import.meta.url)(${JSON.stringify(runtimePath)}).scopeFor(${binding}Context(${JSON.stringify(contextKey)})).runtime; ${binding} = () => runtime; return runtime; }\n`
  return code.slice(0, at) + declaration + code.slice(at)
}

export function createPersistentRunner() {
  const sessions = new Map()
  const compile = createSourceCompiler((file, text) =>
    transformWithEsbuild(text, file, { target: 'esnext' }),
  )
  let output = ''
  const stream = new Writable({
    write(chunk, _encoding, done) {
      output += String(chunk)
      done()
    },
  })
  // Child stdout pipes end after each worker. Like process.stdout, the host's
  // output sink stays writable for the next receiving run.
  stream.end = () => stream
  return {
    async run(files, env, args, oneProcess, context) {
      const receivingEnv = receivingEnvironment(process.env, env)
      const { options, filter } = parseCLI(['vitest', 'run', ...args])
      const pattern = options.testNamePattern
      delete options.testNamePattern
      delete options.t
      // Directory and name filters change on each receiving history; every
      // other parsed CLI option participates in the session identity.
      // A manifest path can be rewritten. Only identical contents may reuse
      // a session's source graph; a restored version can reuse its old graph.
      const manifestText = context
        ? readFileSync(context.manifest, 'utf8')
        : undefined
      // The fixed repository configs do not read synthetic-oracle variables.
      // They belong to receiving tests and reporting, not config selection.
      // Caller-selected configs can read every supplied variable.
      const repositoryConfig =
        !options.config ||
        [
          join(packageDirectory, 'vite.config.ts'),
          join(
            packageDirectory,
            'tests/oracle-property-self-oracle-one-process.config.ts',
          ),
        ].includes(resolve(packageDirectory, options.config))
      const configurationEnvironment = Object.keys(receivingEnv)
        .filter(
          (name) =>
            !repositoryConfig ||
            !['ORACLE_', 'SYNTH_ORACLE_', 'SELF_ORACLE_'].some((prefix) =>
              name.startsWith(prefix),
            ),
        )
        .sort()
        .map((name) => [name, receivingEnv[name]])
      const key = JSON.stringify([
        oneProcess,
        options,
        context?.manifest,
        manifestText,
        configurationEnvironment,
      ])
      let session = sessions.get(key)
      if (
        session &&
        [...session.configuration].some(
          ([file, version]) => currentSource(file) !== version,
        )
      ) {
        sessions.delete(key)
        await session.vitest.close()
        session = undefined
      }
      if (!session) {
        const sources = context
          ? new Map(
              JSON.parse(manifestText).map(([file, source]) => [
                normalizePath(file),
                source,
              ]),
            )
          : new Map()
        const reporter = new SelfOracleReporter()
        const transforms = new Map()
        const versions = new Map()
        const vitest = await createVitest(
          'test',
          {
            root: packageDirectory,
            config: oneProcess
              ? join(
                  packageDirectory,
                  'tests/oracle-property-self-oracle-one-process.config.ts',
                )
              : join(packageDirectory, 'vite.config.ts'),
            watch: false,
            coverage: { enabled: false },
            typecheck: { enabled: false },
            maxWorkers: oneProcess ? 1 : 2,
            ...(oneProcess ? { isolate: false, fileParallelism: false } : {}),
            ...options,
            // Vitest5's filesystem cache omits the dynamic source graph.
            // Reusing it across sessions can execute another context's code.
            // Vite's per-session memory cache still retains unchanged sources.
            fsModuleCache: false,
            reporters: [reporter],
          },
          {
            plugins: [
              {
                name: 'self-oracle:subject-source',
                enforce: 'pre',
                transform(_code, id) {
                  const file = normalizePath(id.split('?')[0])
                  transforms.set(file, (transforms.get(file) ?? 0) + 1)
                  if (isAbsolute(file)) versions.set(file, currentSource(file))
                },
                async load(id) {
                  const entry = sources.get(id.split('?')[0])
                  if (entry !== undefined)
                    return compile(id, bindSubjectSource(entry))
                },
              },
            ],
          },
          { stdout: stream, stderr: stream },
        )
        await vitest.standalone()
        session = {
          vitest,
          reporter,
          transforms,
          versions,
          configuration: new Map(
            vitest.projects.flatMap((project) =>
              project.vite.config.configFileDependencies.map((file) => [
                file,
                currentSource(file),
              ]),
            ),
          ),
        }
        sessions.set(key, session)
      }
      output = ''
      const { vitest, reporter } = session
      reporter.destination = env.SELF_ORACLE_REPORT
      reporter.output = env.SELF_ORACLE_OUTPUT
      // Watch is disabled. Check every loaded disk source, including imported
      // helpers absent from the requested file list. First transforms record
      // their bytes, so an unchanged dependency incurs no invalidation.
      for (const file of new Set([
        ...files.map(normalizePath),
        ...session.versions.keys(),
      ])) {
        const text = currentSource(file)
        if (session.versions.has(file) && session.versions.get(file) !== text)
          vitest.invalidateFile(file)
        session.versions.set(file, text)
      }
      // The host is a separate actor: reconciling its environment leaves the
      // outer oracle untouched, and fresh forks inherit actual absences.
      for (const project of vitest.projects) {
        project.config.env = receivingEnv
        project.provide(contextKey, context)
      }
      if (pattern === undefined) vitest.resetGlobalTestNamePattern()
      else vitest.setGlobalTestNamePattern(pattern)
      const requested = new Set(files.map(normalizePath))
      for (const project of vitest.projects)
        for (const file of requested) project.matchesTestGlob(file)
      const specifications = (
        await vitest.globTestSpecifications(filter)
      ).filter((specification) =>
        requested.has(normalizePath(specification.moduleId)),
      )
      const previousExit = process.exitCode
      process.exitCode = 0
      let status
      const hasGlobalSetup = vitest.projects.some(
        (project) => project.config.globalSetup.length > 0,
      )
      try {
        // Vitest5 reports setup failures as run results. Initialize its real,
        // idempotent setup boundary explicitly so original thrown evidence
        // reaches the same failure path as it does with Vitest4.
        await vitest.initializeGlobalSetup(specifications)
        await vitest.runTestSpecifications(specifications)
        status = process.exitCode ?? 0
      } catch (error) {
        throw new ReportedHostFailure(
          error,
          hostFailureContext({ files, args, oneProcess }),
        )
      } finally {
        // A CLI request owns one complete global-fixture lifecycle. Vitest's
        // setup cache includes failed initializations, so neither a successful
        // nor a failed fixture can be reused by the next receiving request.
        if (hasGlobalSetup) {
          sessions.delete(key)
          await vitest.close()
        }
        process.exitCode = previousExit
      }
      return {
        status,
        signal: null,
        stdout: output,
        stderr: '',
        transforms: Object.fromEntries(session.transforms),
      }
    },
    async close() {
      await Promise.all(
        [...sessions.values()].map(({ vitest }) => vitest.close()),
      )
      sessions.clear()
    },
  }
}
