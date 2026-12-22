// Executes the source subject with the installed Vitest runner. Module graphs,
// configuration and clocks belong to each receiving file; the oracle's model
// and check remain in the trusted outer process. Native schemata retain the
// gap run's source identity, active mutant and owning test across this port.
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve, join } from 'node:path'
import vm from 'node:vm'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { AsyncResource } from 'node:async_hooks'
import { createSourceCompiler } from './oracle-property-self-oracle-source.mjs'
const packageDirectory = dirname(dirname(fileURLToPath(import.meta.url)))
const repository = dirname(dirname(packageDirectory))
const require = createRequire(join(packageDirectory, 'package.json'))
const ts = require('typescript-for-tanstack-oracles')
const vitestRequire = createRequire(require.resolve('vitest/package.json'))
const runnerApi = await import(
  pathToFileURL(vitestRequire.resolve('@vitest/runner')).href
)
const { setSafeTimers } = await import(
  pathToFileURL(vitestRequire.resolve('@vitest/utils/timers')).href
)
const { withGlobal } = require('@sinonjs/fake-timers')
const nativeRuntime = require('./oracle-gaps/native-runtime.cjs')
const scripts = new Map()
const transpile = createSourceCompiler(
  (_file, text) =>
    ts.transpileModule(text, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        esModuleInterop: true,
      },
    }).outputText,
)
function compile(file, sources) {
  const entry = sources?.get(file)
  const text =
    typeof entry === 'string'
      ? entry
      : (entry?.code ?? readFileSync(file, 'utf8'))
  return (
    transpile(file, text) +
    (entry?.binding
      ? `\nfunction ${entry.binding}(){return __subjectRuntime}\n`
      : '')
  )
}
const nativeImmediate = () => new Promise(setImmediate)
const serialize = (error, type) =>
  error == null
    ? undefined
    : typeof error !== 'object'
      ? { message: String(error), type }
      : {
          name: error.name,
          message: error.message,
          type,
          cause: serialize(error.cause),
        }
export async function controlledRun(
  files,
  env = {},
  pattern,
  oneProcess = false,
  subjectContext,
) {
  const sources = subjectContext
    ? new Map(JSON.parse(readFileSync(subjectContext.manifest, 'utf8')))
    : undefined
  const subjectRuntime = subjectContext
    ? nativeRuntime.scopeFor(subjectContext).runtime
    : undefined
  const reports = []
  const unhandled = []
  const warnings = []
  let stdout = ''
  const reject = (error) =>
    unhandled.push(serialize(error, 'Unhandled Rejection'))
  const exception = (error) =>
    unhandled.push(serialize(error, 'Uncaught Exception'))
  process.on('unhandledRejection', reject)
  process.on('uncaughtException', exception)
  let runtime
  function makeRuntime() {
    let file, globals, context, fakeClock
    const modules = new Map()
    const consoleByTask = new Map()
    const output = (level, args) => {
      const text = args
        .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
        .join(' ')
      if (text.includes('transitional candidate search')) warnings.push(text)
      const current = runnerApi.getCurrentTest()
      if (current)
        consoleByTask.set(current, (consoleByTask.get(current) ?? '') + text)
    }
    globals = {
      process: {
        ...process,
        env: { ...env },
        cwd: () => `${repository}/packages/oracles`,
        stdout: {
          write: (text) => {
            stdout += text
            return true
          },
        },
        stderr: {
          write: (text) => {
            stdout += text
            return true
          },
        },
      },
      console: Object.fromEntries(
        ['log', 'warn', 'info', 'error'].map((level) => [
          level,
          (...args) => output(level, args),
        ]),
      ),
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      setImmediate,
      clearImmediate,
      queueMicrotask,
      performance,
      AbortController,
      DOMException,
      URL,
      structuredClone,
      TextEncoder,
      TextDecoder,
    }
    context = vm.createContext(globals)
    globals.Date = vm.runInContext('Date', context)
    globals.Promise = vm.runInContext('Promise', context)
    const clock = withGlobal(globals).install({
      now: 0,
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'performance',
      ],
    })
    for (const key of ['setTimeout', 'setInterval', 'setImmediate']) {
      const timer = globals[key]
      globals[key] = (callback, ...args) =>
        timer(AsyncResource.bind(callback), ...args)
    }
    const userTimers = withGlobal(globals)
    let restore = []
    const vi = {
      isFakeTimers: () => Boolean(fakeClock),
      useFakeTimers: ({ toFake } = {}) => {
        if (fakeClock) return vi
        fakeClock = userTimers.createClock(clock.now, 10000)
        restore = (
          toFake ?? [
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'Date',
          ]
        ).map((key) => [key, globals[key]])
        for (const [key] of restore) globals[key] = fakeClock[key]
        return vi
      },
      useRealTimers: () => {
        for (const [key, value] of restore) globals[key] = value
        restore = []
        fakeClock = undefined
        return vi
      },
      advanceTimersByTimeAsync: (ms) => fakeClock.tickAsync(ms),
      getTimerCount: () => fakeClock?.countTimers() ?? 0,
    }
    const vitest = {
      ...runnerApi,
      vi,
      expect: {
        getState: () => ({
          testPath: file.path,
          currentTestName: runnerApi.getCurrentTest()
            ? nameOf(runnerApi.getCurrentTest())
            : undefined,
        }),
      },
    }
    function load(filePath, async = false) {
      if (modules.has(filePath)) return modules.get(filePath).exports
      const module = { exports: {} }
      modules.set(filePath, module)
      const code = `(${async ? 'async ' : ''}function(require,module,exports,__filename,__dirname,__subjectRuntime){${compile(filePath, sources)}\n})`
      let script = scripts.get(code)
      if (!script) {
        script = new vm.Script(code, { filename: filePath })
        scripts.set(code, script)
      }
      const wrapper = script.runInContext(context)
      const value = wrapper(
        (specifier) => {
          if (specifier === 'vitest') return vitest
          if (specifier.startsWith('.') || specifier.startsWith('/')) {
            let target = resolve(dirname(filePath), specifier)
            if (!existsSync(target)) target = target.replace(/\.js$/, '.ts')
            return load(target)
          }
          return require(specifier)
        },
        module,
        module.exports,
        filePath,
        dirname(filePath),
        subjectRuntime,
      )
      return async
        ? Promise.resolve(value).then(() => module.exports)
        : module.exports
    }
    const nameOf = (test) => {
      const names = []
      for (let at = test; at; at = at.suite) names.unshift(at.name)
      return names.join(' > ')
    }
    async function pump(promise) {
      let done = false,
        value,
        failure
      Promise.resolve(promise).then(
        (x) => {
          done = true
          value = x
        },
        (e) => {
          done = true
          failure = e
        },
      )
      while (!done) {
        await nativeImmediate()
        if (!done && clock.countTimers()) clock.next()
      }
      if (failure !== undefined) throw failure
      return value
    }
    return {
      async run(path) {
        file = { path }
        const saved = Object.fromEntries(
          [
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'setImmediate',
            'clearImmediate',
            'queueMicrotask',
          ].map((key) => [key, globalThis[key]]),
        )
        Object.assign(
          globalThis,
          Object.fromEntries(
            Object.keys(saved).map((key) => [key, globals[key]]),
          ),
        )
        setSafeTimers()
        Object.assign(globalThis, saved)
        const runner = {
          config: {
            root: `${repository}/packages/oracles`,
            setupFiles: [],
            name: '@tanstack/oracles',
            passWithNoTests: true,
            testNamePattern: pattern ? new RegExp(pattern) : undefined,
            allowOnly: true,
            sequence: { seed: 1, hooks: 'stack', setupFiles: 'list' },
            maxConcurrency: 1,
            testTimeout: 5000,
            hookTimeout: 10000,
            retry: 0,
            includeTaskLocation: false,
            tags: [],
            strictTags: false,
          },
          importFile: (path) => load(path, true),
          onTaskUpdate: async () => {},
        }
        const actual = (await pump(runnerApi.startTests([path], runner)))[0]
        const tests = []
        const errors = []
        const visit = (node) => {
          if (node.type === 'test')
            tests.push({
              name: nameOf(node),
              state:
                {
                  pass: 'passed',
                  fail: 'failed',
                  skip: 'skipped',
                  todo: 'pending',
                }[node.result?.state ?? node.mode] ??
                node.result?.state ??
                node.mode,
              errors: (node.result?.errors ?? []).map((error) =>
                serialize(error),
              ),
              console: consoleByTask.get(node) ?? '',
            })
          else {
            errors.push(
              ...(node.result?.errors ?? []).map((error) => serialize(error)),
            )
            for (const task of node.tasks ?? []) visit(task)
          }
        }
        visit(actual)
        return { file: path, errors, tests }
      },
      dispose() {
        vi.useRealTimers()
        clock.uninstall()
      },
    }
  }
  try {
    for (const file of files) {
      if (!oneProcess || !runtime) runtime = makeRuntime()
      reports.push(await runtime.run(file))
      if (!oneProcess) {
        runtime.dispose()
        runtime = undefined
      }
    }
    await nativeImmediate()
    return {
      files: reports,
      stdout,
      warnings,
      unhandled,
      exit:
        reports.some(
          (file) =>
            file.errors.length ||
            file.tests.some((test) => test.state === 'failed'),
        ) || unhandled.length
          ? 1
          : 0,
      signal: null,
    }
  } finally {
    runtime?.dispose()
    process.removeListener('unhandledRejection', reject)
    process.removeListener('uncaughtException', exception)
  }
}
