import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import {
  closeSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, stripVTControlCharacters } from 'node:util'
import { StringDecoder } from 'node:string_decoder'
import { inventory } from './scan.mjs'

const str = { type: 'string' },
  bool = { type: 'boolean' }
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    help: bool,
    port: str,
    seed: str,
    samples: str,
    match: str,
    once: bool,
    inputs: bool,
    'no-watch': bool,
    property: str,
    sweep: str,
    projection: { type: 'string', multiple: true },
  },
})
if (values.help || !positionals.length) {
  console.log(`node scripts/devtools/index.mjs [options] <trusted worktree or package> [...]
  --match REGEX    List and immediately sample matching test paths
  --property ID    Preview only this exact property within matching files
  --projection TS  Load a trusted, standalone chart projection (repeatable)
  --sweep FILE     Run a trusted local .mjs history generator after native samples
  --samples N      Generated draws or enumeration prefix (default 24, max 500)
  --seed N         Signed 32-bit preview seed (default 42)
  --inputs         Initially only generate inputs
  --port N         Local port (default 4317, 0 for a free port)
  --no-watch       Manual sampling only
  --once           Sample listed files, print summaries as JSON lines and exit`)
  process.exit(values.help ? 0 : 1)
}
function valid(n, min, max) {
  return Number.isInteger(n) && n >= min && n <= max
}
const port = Number(values.port ?? 4317)
const defaults = {
  seed: Number(values.seed ?? 42),
  samples: Number(values.samples ?? 24),
  inputs: !!values.inputs,
  only: values.property,
}
const validRun = (s) =>
  valid(s.seed, -2147483648, 2147483647) &&
  valid(s.samples, 1, 500) &&
  typeof s.inputs === 'boolean'
if (!validRun(defaults) || !valid(port, 0, 65535))
  throw new Error('Invalid seed, sample count or port. See --help.')
const roots = positionals.map((p) => realpathSync(p))
const sweep =
  values.sweep === undefined ? undefined : realpathSync(values.sweep)
if (sweep && (!sweep.endsWith('.mjs') || !statSync(sweep).isFile()))
  throw new Error('--sweep expects a trusted local .mjs file.')
let sweepTime
const scan = inventory(
  roots,
  values.match ? new RegExp(values.match, 'i') : null,
)
const cache = mkdtempSync(join(tmpdir(), 'oracle-devtools-'))
const records = new Map()
const queue = new Map()
const subscribers = new Set()
let sequence = 0,
  active,
  version = 0
const notify = () => {
  version++
  for (const res of subscribers) res.write('data: ' + version + '\n\n')
}
const keyFor = (p) => join(cache, String(p))
// Share a single immutable string between all properties from a run. Symbols
// keep source out of the SSE catalog and --once summaries.
const testSource = Symbol('test source')
const priorSource = Symbol('previous test source')
function snapshot(path) {
  try {
    if (realpathSync(path) === path && statSync(path).size <= 1024 * 1024)
      return readFileSync(path, 'utf8')
  } catch {
    // A worktree edit may have removed the file between scan and preview.
  }
}
const watch = !values.once && !values['no-watch']

// Only ship modules from this checkout or paths explicitly supplied by the
// caller. Never discover executable browser modules in scanned worktrees.
const examples = join(import.meta.dirname, 'projections')
const modules = [
  ...(values.projection ?? []).map((p) => realpathSync(p)),
  ...readdirSync(examples)
    .filter((p) => p.endsWith('.ts'))
    .sort()
    .map((p) => join(examples, p)),
]
let projections = []

function schedule(record, settings) {
  queue.set(record, settings)
  record.settings = settings
  record.status = 'queued'
  notify()
}

function refresh() {
  const nextSweepTime =
    sweep && statSync(sweep, { throwIfNoEntry: false })?.mtimeMs
  const editedSweep = nextSweepTime !== sweepTime
  sweepTime = nextSweepTime
  const next = modules.map((path, i) => {
    const stamp = statSync(path, { throwIfNoEntry: false })?.mtimeMs
    return '/projections/' + i + '.mjs?v=' + stamp
  })
  if (next.some((url, i) => url !== projections[i])) {
    projections = next
    notify()
  }
  const { files, changed } = scan()
  const paths = new Set(files.map((f) => f.path))
  for (const [path, record] of records) {
    if (!paths.has(path)) {
      records.delete(path)
      queue.delete(record)
      notify()
    }
  }
  for (const f of files) {
    let record = records.get(f.path)
    if (!record) {
      record = { ...f, key: ++sequence, status: 'idle', properties: [] }
      records.set(f.path, record)
      notify()
      if (values.match || values.once) schedule(record, defaults)
    } else {
      const editedView = [...changed].some((p) =>
        p.startsWith(f.path + '.views' + sep),
      )
      Object.assign(record, f)
      if (editedView) {
        record.viewTime = Date.now()
        notify()
      }
      if (editedSweep && record.settings) {
        schedule(record, record.settings)
        continue
      }
    }
    if (!changed.size) continue
    const ownEdit = changed.has(f.path)
    const related =
      record.settings &&
      [...changed].some((p) => {
        if (modules.includes(p)) return false
        const rel = relative(f.cwd, p)
        return (
          !rel.startsWith('..') &&
          !p.includes('.views' + sep) &&
          (!/\.(?:test|spec)\./.test(p) ||
            f.owns.some((s) => resolve(f.cwd, s.split('#')[0]) === p))
        )
      })
    if (ownEdit || related) schedule(record, record.settings ?? defaults)
  }
  pump()
}

function summary(p) {
  const draws = p.rows.filter((r) => r.source === 'generated')
  const hits = new Set(draws.flatMap((r) => r.reached))
  const all = new Set(p.rows.flatMap((r) => r.reached))
  return {
    id: p.id,
    count: p.rows.length,
    draws: draws.length,
    sweeps: p.rows.filter((r) => r.source === 'sweep').length,
    required: p.states.length,
    drawnStates: p.states.filter((s) => hits.has(s)).length,
    seen: p.states.filter((s) => all.has(s)).length,
    issues: p.rows.filter(
      (r) =>
        ['violation', 'error'].includes(r.verdict.kind) || r.missed?.length,
    ).length,
    error: p.error,
    limit: p.limit,
  }
}

// Follow the worker's append-only stream without parsing a partial JSON line.
// Only two revisions per property are needed to compare successive edits.
function pump() {
  if (active || !queue.size) return
  const [record, settings] = queue.entries().next().value
  queue.delete(record)
  const out = keyFor(++sequence)
  const fd = openSync(out, 'wx+')
  const prior = record.properties
  const source = values.once ? undefined : snapshot(record.path)
  const results = []
  Object.assign(record, {
    status: 'running',
    error: undefined,
    started: Date.now(),
  })
  notify()
  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('./worker.mjs', import.meta.url)),
      JSON.stringify({ ...settings, sweep, file: record.file, out }),
    ],
    {
      cwd: record.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    },
  )
  active = child
  const decoder = new StringDecoder('utf8')
  let buffer = '',
    log = '',
    failure
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => {
      log = (log + chunk).slice(-6000)
    })
  child.on('error', (e) => {
    failure = e.message
  })
  const consume = () => {
    try {
      const chunk = Buffer.allocUnsafe(65536)
      let read
      while ((read = readSync(fd, chunk, 0, chunk.length, null)) > 0) {
        buffer += decoder.write(chunk.subarray(0, read))
        let end
        while ((end = buffer.indexOf('\n')) !== -1) {
          const { begin, property } = JSON.parse(buffer.slice(0, end))
          buffer = buffer.slice(end + 1)
          if (begin !== undefined) record.current = begin
          if (property) {
            if (property.error)
              console.error(record.file, property.id, property.error)
            const key = ++sequence
            const prev = prior.find((p) => p.id === property.id)
            const serialized = JSON.stringify(property)
            const item = {
              [testSource]: source,
              [priorSource]: prev?.[testSource],
              priorTime: prev?.time,
              priorSettings: prev?.settings,
              sourceChanged:
                prev?.[testSource] !== undefined &&
                source !== undefined &&
                prev[testSource] !== source,
              updated: prev
                ? readFileSync(keyFor(prev.key), 'utf8') !== serialized
                : prior.length > 0,
              ...summary(property),
              key,
              previous: prev?.key,
              settings,
              time: Date.now(),
            }
            writeFileSync(keyFor(key), serialized)
            results.push(item)
            record.properties = [
              ...results,
              ...prior.filter((old) => !results.some((r) => r.id === old.id)),
            ]
            if (values.once)
              console.log(JSON.stringify({ file: record.file, ...item }))
          }
          notify()
        }
      }
    } catch (e) {
      failure = e.message
    }
  }
  const timer = setInterval(consume, 350)
  const timeout = setTimeout(() => {
    failure = 'File exceeded 10 minutes. Narrow the property or reduce draws.'
    stop(child)
  }, 600000)
  child.once('close', (code) => {
    clearTimeout(timeout)
    clearInterval(timer)
    consume()
    closeSync(fd)
    rmSync(out, { force: true })
    if (buffer) failure ??= 'Incomplete preview stream'
    if (code !== 0 || !results.length)
      failure ??=
        stripVTControlCharacters(log.trim()) || 'No preview registrations'
    if (!results.length)
      failure =
        'No samples received. Check imports, file filters and the installed Oracles version.\n' +
        failure
    if (results.length) {
      record.properties = results
      record.removed = failure
        ? []
        : prior
            .filter((p) => !results.some((q) => q.id === p.id))
            .map((p) => p.id)
    }
    if (results.length)
      for (const p of prior) {
        if (p.previous) rmSync(keyFor(p.previous), { force: true })
        if (!results.some((q) => q.previous === p.key))
          rmSync(keyFor(p.key), { force: true })
      }
    record.error = failure
    record.current = null
    record.status = queue.has(record) ? 'queued' : failure ? 'error' : 'ready'
    if (values.once) {
      if (failure) console.error(record.file, failure)
      if (failure || results.some((p) => p.issues || p.error))
        process.exitCode = 1
    }
    active = null
    notify()
    pump()
  })
}
function stop(child) {
  if (!child?.pid) return
  try {
    if (process.platform === 'win32') child.kill()
    else process.kill(-child.pid, 'SIGTERM')
  } catch {
    /* already finished */
  }
}
process.on('exit', () => {
  stop(active)
  rmSync(cache, { recursive: true, force: true })
})
for (const sig of ['SIGINT', 'SIGTERM'])
  process.once(sig, () => process.exit(0))
refresh()
if (values.once && !records.size) throw new Error('No matching oracle files')
if (watch) setInterval(refresh, 1800)

if (!values.once) {
  const assets = new Map([
    ['/', 'index.html'],
    ['/app.mjs', 'app.mjs'],
    ['/app.css', 'app.css'],
    ['/trace-chart.mjs', 'trace-chart.mjs'],
    ['/charts.mjs', 'charts.mjs'],
    ['/experiments.mjs', 'experiments.mjs'],
    ['/infer.mjs', 'infer.mjs'],
    ['/browse.mjs', 'browse.mjs'],
    ['/review.mjs', 'review.mjs'],
    ['/source-diff.mjs', 'source-diff.mjs'],
    ['/coverage.mjs', 'coverage.mjs'],
  ])
  const server = createServer((req, res) => {
    const host = '127.0.0.1:' + server.address().port
    const reject = (code) => {
      res.writeHead(code)
      res.end()
    }
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return reject(403)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    )
    const send = (body, type = 'application/json') => {
      res.setHeader('Content-Type', type + '; charset=utf-8')
      res.end(body)
    }
    try {
      const { pathname, searchParams: q } = new URL(req.url, 'http://' + host)
      const record = [...records.values()].find(
        (r) => String(r.key) === q.get('file'),
      )
      if (req.method === 'POST' && pathname === '/run' && record) {
        if (req.headers['x-oracle-preview'] !== '1') return reject(403)
        const settings = {
          seed: Number(q.get('seed')),
          samples: Number(q.get('samples')),
          inputs: q.get('mode') === 'inputs',
          only: defaults.only,
        }
        if (!validRun(settings)) return reject(400)
        schedule(record, settings)
        pump()
        return send('{}')
      }
      if (req.method !== 'GET') return reject(405)
      if (pathname === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: ' + version + '\n\n')
        subscribers.add(res)
        res.on('close', () => subscribers.delete(res))
        return
      }
      if (pathname === '/catalog')
        return send(
          JSON.stringify({
            roots,
            watch,
            defaults,
            projections,
            files: [...records.values()],
          }),
        )
      const projection = projections.indexOf(req.url)
      if (projection !== -1) {
        const path = modules[projection]
        if (realpathSync(path) !== path) return reject(403)
        return send(
          stripTypeScriptTypes(readFileSync(path, 'utf8')),
          'text/javascript',
        )
      }
      if (pathname === '/data' && record) {
        const id = Number(q.get('id'))
        const property = record.properties.find(
          (p) => p.key === id || p.previous === id,
        )
        if (!property) return reject(404)
        const bytes = readFileSync(keyFor(id))
        if (q.get('source') !== '1') return send(bytes)
        const source = property[property.key === id ? testSource : priorSource]
        return send(
          JSON.stringify({ ...JSON.parse(bytes), sourceText: source }),
        )
      }
      if (pathname === '/view' && record) {
        const view = q.get('name')
        if (!record.views.includes(view)) return reject(404)
        const path = join(record.path + '.views', view)
        if (realpathSync(path) !== path) return reject(403)
        res.setHeader(
          'Content-Security-Policy',
          "sandbox allow-scripts; default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
        )
        return send(readFileSync(path), 'text/html')
      }
      if (assets.has(pathname)) {
        const type =
          pathname === '/'
            ? 'text/html'
            : pathname.endsWith('css')
              ? 'text/css'
              : 'text/javascript'
        return send(
          readFileSync(new URL(assets.get(pathname), import.meta.url)),
          type,
        )
      }
      reject(404)
    } catch {
      reject(500)
    }
  })
  server.listen(port, '127.0.0.1', () =>
    console.log(
      'Oracle devtools · ' +
        records.size +
        ' files · http://127.0.0.1:' +
        server.address().port,
    ),
  )
}
