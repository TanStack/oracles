/**
 * This oracle owns map command output and cancellation at mapCommand and
 * runMap, and command selection at dispatchCommand. A kept stop must prevent the scan from publishing success.
 *
 * ```js
 * mapCommand(['--help']) // → map usage, exit 0
 * mapCommand(['--json']) // → the package inventory, exit 0
 * mapCommand(['--json']) // → exit 130 when SIGINT arrives during loading
 * ```
 *
 * For every map invocation, a stop captured during loading or a cooperative
 * scan yield ends the command before it publishes an inventory. Without a stop, help and
 * JSON describe the requested command. Command selection sends map and
 * background arguments to their handlers, and otherwise starts the check. The CLI's documented stop protocol
 * in index.mjs and the Map a package reference supply these promises.
 *
 * A child preload delivers the actual Node signal event after the CLI's
 * started marker. The CLI's controlled loading hold keeps that event before
 * dispatch on every platform. A second schedule delivers the event when
 * the terminating listener is registered, after the early-stop checkpoint.
 * The stop-file schedule runs the registered timer callback before module
 * loading completes; it does not depend on a fifty-millisecond race.
 * A scan-time schedule queues the signal from the real entry read. Normal scans
 * remain passing neighbors. The model knows only the requested mode, signal
 * and source-read premise. Scans yield between compiler steps and before
 * publication. An individual synchronous compiler operation may delay a yield.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: cooperative
 * cancellation suffices; immediate interruption of compiler work is not promised.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { differs, oracleProperty, pass } from '../src/index.js'
import { dispatchCommand } from './commands.mjs'

const cli = fileURLToPath(new URL('./index.mjs', import.meta.url))
const histories = [
  ...[null, 'SIGINT', 'SIGTERM'].flatMap((signal) =>
    [false, true].map((json) => ({ signal, json, late: false, scan: true })),
  ),
  ...[null, 'SIGINT', 'SIGTERM'].flatMap((signal) =>
    (signal ? [false, true] : [false]).flatMap((late) =>
      [false, true].map((json) => ({ signal, json, late })),
    ),
  ),
  ...[false, true].map((json) => ({
    signal: 'SIGINT',
    json,
    late: false,
    fileStop: true,
  })),
]
const model = ({ signal, json, scan }) => ({
  code: signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 0,
  payload: signal ? '' : json || scan ? 'read' : 'usage',
  scanned: !!scan,
  stderr: '',
  timeout: false,
})

async function driver({ signal, json, late, fileStop, scan }, observe) {
  const pkg = mkdtempSync(join(tmpdir(), 'oracle-map-cli-'))
  let child, timer
  try {
    writeFileSync(
      join(pkg, 'package.json'),
      '{"type":"module","exports":"./entry.ts"}',
    )
    writeFileSync(
      join(pkg, 'tsconfig.json'),
      '{"compilerOptions":{"noLib":true}}',
    )
    writeFileSync(
      join(pkg, 'entry.ts'),
      'export const read = (value: boolean) => value; throw Error("never import")',
    )
    const marker = join(pkg, 'started')
    const stop = join(pkg, 'stop')
    const scanned = join(pkg, 'scanned')
    if (fileStop) writeFileSync(stop, '')
    const preload = join(pkg, 'signal.mjs')
    writeFileSync(
      preload,
      scan
        ? `import fs from 'node:fs';import{syncBuiltinESMExports}from'node:module';const read=fs.readFileSync;let marked=false;fs.readFileSync=function(file,...args){const text=Reflect.apply(read,this,[file,...args]);if(!marked&&String(file).replaceAll(String.fromCharCode(92),'/').endsWith('/entry.ts')){marked=true;fs.writeFileSync(${JSON.stringify(scanned)},'read');${signal ? `setImmediate(()=>process.emit(${JSON.stringify(signal)},${JSON.stringify(signal)}));` : ''}}return text};syncBuiltinESMExports()`
        : fileStop
          ? `const interval=globalThis.setInterval;globalThis.setInterval=function(callback,ms,...args){const timer=Reflect.apply(interval,this,[callback,ms,...args]);if(ms===50)queueMicrotask(()=>callback(...args));return timer}`
          : late
            ? `const on=process.on;process.on=function(name,listener){const result=Reflect.apply(on,this,[name,listener]);if(name===${JSON.stringify(signal)}&&this.listenerCount(name)>1)queueMicrotask(()=>process.emit(name,name));return result}`
            : `import {watch,existsSync} from 'node:fs';const watcher=watch(${JSON.stringify(pkg)},()=>{if(existsSync(${JSON.stringify(marker)})){watcher.close();process.emit(${JSON.stringify(signal)},${JSON.stringify(signal)})}});`,
    )
    child = spawn(
      process.execPath,
      [
        ...(signal || scan ? ['--import', pathToFileURL(preload).href] : []),
        cli,
        'map',
        '--package',
        pkg,
        ...(json ? ['--json'] : scan ? [] : ['--help']),
      ],
      {
        env: {
          ...process.env,
          ORACLE_GAPS_TEST_STARTED:
            signal && !scan && !fileStop ? marker : undefined,
          ORACLE_GAPS_TEST_PAUSE_AFTER_STARTED:
            signal && !scan && !late && !fileStop ? '1' : undefined,
          ORACLE_GAPS_TEST_STOP: fileStop ? stop : undefined,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let stdout = '',
      stderr = '',
      timeout = false
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    timer = setTimeout(() => {
      timeout = true
      child.kill('SIGKILL')
    }, 10000)
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('close', resolve)
    })
    let payload = stdout.trim()
    if (payload.startsWith('Usage: oracle-gaps map')) payload = 'usage'
    else if (scan && !json && payload.includes(' read(')) payload = 'read'
    else if (payload) {
      const report = JSON.parse(payload)
      payload = report.entries
        .flatMap((e) => e.operations.map((op) => op.name))
        .join(',')
    }
    observe('command', {
      code,
      payload,
      scanned: existsSync(scanned),
      stderr,
      timeout,
    })
  } catch (error) {
    observe('command', { error: error.name, message: error.message })
  } finally {
    clearTimeout(timer)
    if (child?.exitCode === null) child.kill('SIGKILL')
    rmSync(pkg, { recursive: true, force: true })
  }
}

oracleProperty({
  id: 'oracle-gaps.map.cli',
  owns: ['oracle-gaps/index.mjs#mapCommand', 'oracle-gaps/map-cli.mjs#runMap'],
  law: {
    statement:
      'For every map invocation, a stop captured during loading or a cooperative scan yield ends with its signal status before publishing success; otherwise the command publishes its requested help or inventory.',
    authority:
      'index.mjs stop protocol; docs/reference/gap-check-and-replay.md, Map a package. Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-22: cooperative scan cancellation is sufficient; one synchronous compiler operation may delay a yield.',
    limits:
      'Help and a source package with one Boolean callable; Node signal events during loading or queued from the actual source read, plus a registered stop-file callback. Native OS receiving is checked separately; synchronous compiler work is not preempted and no latency bound is promised.',
  },
  histories: {
    enumerated: histories,
    states: ['complete', 'SIGINT', 'SIGTERM', 'stop file', 'scan'],
  },
  model,
  driver,
  reached: (h) => [
    h.signal ?? 'complete',
    ...(h.fileStop ? ['stop file'] : []),
    ...(h.scan ? ['scan'] : []),
  ],
  check: (_, trace, expected) =>
    differs('command', 'map command', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'successful cancellation',
      history: { enumerated: 8 },
      law: 'map command',
      corrupt: ([row]) => [{ ...row, value: { ...row.value, code: 0 } }],
    },
  ],
})

// A finite command grammar includes flag-first and absent commands, which
// both belong to the ordinary check. Handlers expose routing as plain data.
const commands = [
  undefined,
  '--help',
  '--package',
  'map',
  'start',
  'watch',
  'stop',
  'mapping',
]
oracleProperty({
  id: 'oracle-gaps.command-dispatch',
  owns: ['oracle-gaps/commands.mjs#dispatchCommand'],
  law: {
    statement:
      'For every CLI argument vector, map selects inventory, start/watch/stop select the background command with its remaining arguments, and every other vector selects the ordinary check.',
    authority:
      'docs/reference/gap-check-and-replay.md, Map a package and Run a check; watch.mjs public start/watch/stop contract and AGENTS.md background workflow.',
    limits:
      'Documented command names, absent command, flags and an unknown name; handlers are controlled and real map delivery is judged above.',
  },
  histories: { enumerated: commands.map((command) => ({ command })) },
  model: ({ command }) =>
    command === 'map'
      ? [['map', ['--package', 'fixture']]]
      : ['start', 'watch', 'stop'].includes(command)
        ? [['background', command, ['--package', 'fixture']]]
        : [['check']],
  async driver({ command }, observe) {
    const calls = []
    await dispatchCommand(
      command === undefined ? [] : [command, '--package', 'fixture'],
      {
        map: async (args) => {
          await Promise.resolve()
          calls.push(['map', args])
        },
        background: async (name, args) => {
          await Promise.resolve()
          calls.push(['background', name, args])
        },
        check: async () => {
          await Promise.resolve()
          calls.push(['check'])
        },
      },
    )
    observe('dispatch', calls)
  },
  check: (_, trace, expected) =>
    differs('dispatch', 'command selection', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'map runs a check',
      history: { enumerated: 3 },
      law: 'command selection',
      corrupt: () => [{ checkpoint: 'dispatch', value: [['check']] }],
    },
  ],
})
