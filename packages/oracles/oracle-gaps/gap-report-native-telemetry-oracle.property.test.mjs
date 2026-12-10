/**
 * Native telemetry preserves the scripted site's reach, infection, branch
 * outcomes and counted work under its owning task. The checkpoint is the
 * child's completed log, including a deliberate fixture-budget cut.
 *
 * ```ts
 * scope.runtime.m(site) // → selected boolean plus site telemetry
 * scope.runtime.cond(yes, no, value) // → value plus branch telemetry
 * ```
 *
 * Repeating a site need not repeat a reach event, but every non-probe call
 * contributes work. A final short batch must survive process exit. A probe
 * consumes no work; a failed log marks loss and preserves ordinary results.
 * The model interprets an input script, without importing the runtime or its
 * switch. Node supplies real exit and filesystem behavior. Generated repeats
 * straddle the 1024-call flush boundary; budgets include zero and nonfinite
 * spellings. The fixture budget is distinct from the owning runner's bound.
 *
 * The observation compares semantic event sets and summed calls, allowing
 * repeated reach records. It does not establish an exact append-count bound,
 * replacement with a different context or concurrent writers. A failed log
 * stays unlogged even if its destination becomes writable again.
 * Launch wrappers also preserve Node user-option conversion: Worker object
 * environments copy own enumerable fields, while subprocesses include inherited
 * enumerable fields. Separate unwrapped Node launches supply the reference.
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const histories = fc.record({
  id: fc.integer({ min: 1, max: 8 }),
  reuse: fc.boolean(),
  fresh: fc.boolean(),
  mode: fc.constantFrom(`explicit`, `ambient`, `deferred`),
  repeats: fc.constantFrom(1, 2, 1023, 1024, 1025),
  active: fc.boolean(),
  value: fc.boolean(),
  probe: fc.boolean(),
  budget: fc.constantFrom(`0`, `1`, `3`, `1024`, `Infinity`, `NaN`, `default`),
  lost: fc.boolean(),
  repairLog: fc.boolean(),
  task: fc.constantFrom(null, `native > one`, `native > two 🌍`),
})
const numeric = (values) => [...values].sort((a, b) => a - b)

// Interpret site calls as an abstract event script. Reach/infection/outcomes
// are sets; work is a sum. The cut occurs before recording the over-budget hit.
function model(h) {
  const hits = new Set()
  const infected = new Set()
  let calls = 0
  let cut = false
  function hit(id) {
    if (!(h.probe && id === h.id)) calls++
    if (
      !h.lost &&
      calls >
        (h.budget === `default` ? Number.MAX_SAFE_INTEGER : Number(h.budget))
    ) {
      cut = true
      return false
    }
    hits.add(id)
    return true
  }
  for (let i = 0; i < h.repeats; i++) {
    if (!hit(h.id)) break
    infected.add(h.id)
  }
  if (!cut && hit(h.id + 100) && hit(h.id + 200))
    infected.add(h.id + (h.value ? 200 : 100))
  return {
    status: cut ? 86 : 0,
    cut: !h.lost && cut,
    values: cut ? null : [h.active, h.value, true],
    hits: h.lost ? [] : numeric(hits),
    infected: h.lost ? [] : numeric(infected),
    outcomes: h.lost || cut ? [] : [[h.id + 100, h.value]],
    calls: h.lost ? 0 : calls,
    tasks: h.lost ? [] : [h.task],
    lost: h.lost,
  }
}

async function driver(h, observe) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `gap-native-telemetry-`)))
  let primary
  try {
    // Selected source must reach this real copy, using the same delivery API
    // as the runner. No alternate in-test telemetry implementation is called.
    try {
      const { default: delivery } = await import('./runtime-sources.cjs')
      for (const name of [`native-runtime.cjs`, `mutation-switch.cjs`])
        delivery.copyRuntimeSource(join(here, name), join(dir, name))
    } catch (error) {
      observe(`completed`, {
        error: String(error).replaceAll(dir, `<fixture>`),
      })
      return
    }
    const log = join(dir, `events.jsonl`)
    if (h.lost) mkdirSync(log)
    const context = {
      manifest: join(dir, `fixture-manifest.json`),
      log,
      active: h.active ? h.id : null,
      task: h.task,
      probes: h.probe ? [h.id] : [],
      budget:
        h.budget === `default` ? String(Number.MAX_SAFE_INTEGER) : h.budget,
    }
    const env = {
      ORACLE_GAPS_CHILD_SCHEMATA: context.manifest,
      ORACLE_GAPS_CHILD_WRITES: context.log,
      ORACLE_GAPS_CHILD_MUTANT: h.active ? JSON.stringify(h.id) : undefined,
      ORACLE_GAPS_CHILD_TEST: h.task === null ? undefined : h.task,
      ORACLE_GAPS_CHILD_PROBES: h.probe ? JSON.stringify([h.id]) : undefined,
      ORACLE_GAPS_CHILD_BUDGET: h.budget === `default` ? undefined : h.budget,
    }
    const script = `const {scopeFor,contextFor,scopeForManifest} = require(${JSON.stringify(join(dir, `native-runtime.cjs`))});
if (${h.fresh}) delete globalThis.__oracleGapsChildScopes;
for (const [key,value] of Object.entries(${JSON.stringify(env)})) process.env[key] = value;
${Object.entries(env)
  .filter(([, value]) => value === undefined)
  .map(([key]) => `delete process.env[${JSON.stringify(key)}];`)
  .join(`\n`)}
const absent = contextFor(${JSON.stringify(context.manifest + `-absent`)}) === undefined;
${h.mode === `deferred` ? `scopeFor(${JSON.stringify(context)}); process.env.ORACLE_GAPS_CHILD_SCHEMATA = ${JSON.stringify(context.manifest + `-foreign`)}; delete process.env.ORACLE_GAPS_CHILD_WRITES;` : ``}
const getScope = () => ${h.mode === `explicit` ? `scopeFor(${JSON.stringify(context)})` : h.mode === `ambient` ? `scopeFor(contextFor())` : `scopeForManifest(${JSON.stringify(context.manifest)})`};
let runtime = getScope().runtime;
let result;
for (let i = 0; i < ${h.repeats}; i++) {
  if (${h.reuse} && i === 1) runtime = getScope().runtime;
  result = runtime.m(${h.id});
  if (${h.lost && h.repairLog} && i === 0) {
    require('node:fs').rmSync(${JSON.stringify(log)}, {recursive:true});
    require('node:fs').writeFileSync(${JSON.stringify(log)}, '');
  }
}
const condition = runtime.cond(${h.id + 100}, ${h.id + 200}, ${h.value});
console.log(JSON.stringify([result, condition, absent]));`
    // Keep the owning runner's bootstrap. Timeouts remain driver failures;
    // this finite script's explicit fixture budget is an observed behavior.
    const child = spawnSync(
      process.execPath,
      [`--require`, join(dir, `native-runtime.cjs`), `-e`, script],
      {
        encoding: `utf8`,
        env: { ...process.env },
        timeout: 15_000,
      },
    )
    if (child.error) throw child.error
    const raw =
      !existsSync(log) || !statSync(log).isFile()
        ? ``
        : readFileSync(log, `utf8`)
    try {
      const rows = raw
        .split(`\n`)
        .filter(Boolean)
        .map((line) => JSON.parse(line))
      const events = rows.filter((row) => row[0] === `M`)
      observe(`completed`, {
        status: child.status,
        cut: events.some((r) => r[2] === `cut`),
        values: child.status === 86 ? null : JSON.parse(child.stdout.trim()),
        hits: numeric(
          new Set(events.filter((r) => r[2] === `hit`).map((r) => r[3])),
        ),
        infected: numeric(
          new Set(events.filter((r) => r[2] === `infect`).map((r) => r[3])),
        ),
        outcomes: [
          ...new Map(
            events
              .filter((r) => r[2] === `outcome`)
              .map((r) => [JSON.stringify(r.slice(3)), r.slice(3)]),
          ).values(),
        ],
        calls: events
          .filter((r) => r[2] === `calls`)
          .reduce((sum, r) => sum + r[3], 0),
        tasks: [...new Set(events.map((r) => r[1]))],
        lost: existsSync(`${log}.lost`),
      })
    } catch (error) {
      observe(`completed`, {
        error: String(error).replaceAll(dir, `<fixture>`),
        status: child.status,
        diagnostic: child.stderr.replaceAll(dir, `<fixture>`),
      })
    }
  } catch (error) {
    primary = error
    throw error
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch (cleanup) {
      if (primary)
        throw new AggregateError(
          [primary, cleanup],
          `native telemetry driver and cleanup failed`,
          { cause: primary },
        )
      throw cleanup
    }
  }
}
const constructed = [
  {
    name: `loss remains sticky`,
    enters: [`sticky loss`],
    build: (h) => ({ ...h, lost: true, repairLog: true, repeats: 2 }),
  },
  ...[`explicit`, `ambient`, `deferred`].map((mode) => ({
    name: `context ${mode}`,
    enters: [mode],
    build: (h) => ({ ...h, mode, budget: `Infinity`, lost: false }),
  })),
  {
    name: `fresh registry`,
    enters: [`fresh registry`],
    build: (h) => ({ ...h, fresh: true, budget: `Infinity`, lost: false }),
  },
  {
    name: `environment defaults`,
    enters: [`environment defaults`],
    build: (h) => ({
      ...h,
      mode: `ambient`,
      budget: `default`,
      probe: false,
      task: null,
      active: false,
      lost: false,
    }),
  },
  {
    name: `reused scope retains work`,
    enters: [`reused scope`],
    build: (h) => ({
      ...h,
      reuse: true,
      repeats: 2,
      probe: false,
      budget: `1`,
      lost: false,
    }),
  },
  {
    name: `nonfinite NaN budget`,
    enters: [`NaN budget`],
    build: (h) => ({ ...h, budget: `NaN`, lost: false }),
  },
  {
    name: `exact budget completes`,
    enters: [`exact budget`],
    build: (h) => ({
      ...h,
      repeats: 1,
      probe: false,
      budget: `3`,
      lost: false,
    }),
  },
  {
    name: `condition crosses budget`,
    enters: [`condition cut`],
    build: (h) => ({
      ...h,
      repeats: 1023,
      probe: false,
      budget: `1024`,
      lost: false,
    }),
  },
  {
    name: `background attribution`,
    enters: [`background task`],
    build: (h) => ({ ...h, task: null, budget: `Infinity`, lost: false }),
  },
  {
    name: `named attribution`,
    enters: [`named task`],
    build: (h) => ({
      ...h,
      task: `native > two 🌍`,
      budget: `Infinity`,
      lost: false,
    }),
  },
  {
    name: `exit flush`,
    enters: [`exit flush`],
    build: (h) => ({
      ...h,
      repeats: 1,
      probe: false,
      budget: `Infinity`,
      lost: false,
    }),
  },
  {
    name: `flush boundary`,
    enters: [`flush boundary`],
    build: (h) => ({
      ...h,
      repeats: 1024,
      probe: false,
      budget: `Infinity`,
      lost: false,
    }),
  },
  {
    name: `probe work`,
    enters: [`probe work`],
    build: (h) => ({
      ...h,
      repeats: 1025,
      probe: true,
      budget: `Infinity`,
      lost: false,
    }),
  },
  {
    name: `fixture cut`,
    enters: [`fixture cut`],
    build: (h) => ({ ...h, probe: false, budget: `0`, lost: false }),
  },
  {
    name: `lost telemetry`,
    enters: [`lost telemetry`],
    build: (h) => ({ ...h, lost: true }),
  },
  ...[true, false].map((value) => ({
    name: `branch ${value}`,
    enters: [`branch ${value}`],
    build: (h) => ({ ...h, value, budget: `Infinity`, lost: false }),
  })),
]
oracleProperty({
  id: `oracle-gaps.native-telemetry`,
  owns: [`oracle-gaps/native-runtime.cjs`],
  law: {
    statement: `For every generated native site script, telemetry preserves the owning task's reached and infected sites, branch outcomes and counted non-probe work through completion or its explicit budget cut; a failed log marks telemetry loss and preserves normal site results.`,
    authority: `README.md: child reach, infection, branch outcomes and work counts return to the test that started the process; a child that exhausts its call budget exits and reports a cut. child-writes.mjs's CR-19 contract comment supplies loss marking and noninterference; capture-setup.mjs's documented work contract (probe-only sites count nothing; calls past the budget cut) supplies probe and strict-excess behavior.`,
    limits: `One context in one process, including repeated retrieval of its scope; m and cond scripts; site IDs 1..8 with two distinct branch IDs; repeats 1,2,1023,1024,1025; finite zero/one/three/1024 and Infinity/NaN budget spellings; one probe site; named/background task; writable log or directory collision. Event sets and summed calls are judged, not exact write counts. Explicit, ambient and registry-deferred context discovery and environment defaults are generated. A failed log may become writable again but stays unlogged. Replacement with a different context and concurrent writers are not generated.`,
  },
  histories: {
    arbitrary: histories,
    runs: 25,
    bases: 1,
    fixedSeeds: [20261209],
    constructed,
    states: constructed.flatMap((h) => h.enters),
  },
  model,
  driver,
  reached: (h, trace) =>
    trace.some((r) => r.checkpoint === `completed` && `hits` in r.value)
      ? [
          ...(h.lost && h.repairLog && h.repeats === 2 ? [`sticky loss`] : []),
          ...(!h.lost && h.budget === `Infinity`
            ? [h.mode, ...(h.fresh ? [`fresh registry`] : [])]
            : []),
          ...(!h.lost &&
          h.mode === `ambient` &&
          h.budget === `default` &&
          !h.probe &&
          h.task === null &&
          !h.active
            ? [`environment defaults`]
            : []),
          ...(!h.lost &&
          h.reuse &&
          h.repeats === 2 &&
          !h.probe &&
          h.budget === `1`
            ? [`reused scope`]
            : []),
          ...(!h.lost && h.budget === `NaN` ? [`NaN budget`] : []),
          ...(!h.lost && h.budget === `3` && h.repeats === 1 && !h.probe
            ? [`exact budget`]
            : []),
          ...(!h.lost && h.budget === `1024` && h.repeats === 1023 && !h.probe
            ? [`condition cut`]
            : []),
          ...(!h.lost && h.budget === `Infinity`
            ? [h.task === null ? `background task` : `named task`]
            : []),
          ...(!h.lost && h.budget === `Infinity` && h.repeats === 1 && !h.probe
            ? [`exit flush`]
            : []),
          ...(!h.lost &&
          h.budget === `Infinity` &&
          h.repeats === 1024 &&
          !h.probe
            ? [`flush boundary`]
            : []),
          ...(!h.lost && h.budget === `Infinity` && h.probe
            ? [`probe work`]
            : []),
          ...(!h.lost && h.budget === `0` && !h.probe ? [`fixture cut`] : []),
          ...(h.lost ? [`lost telemetry`] : []),
          ...(!h.lost && h.budget === `Infinity` ? [`branch ${h.value}`] : []),
        ]
      : [],
  check: (_h, trace, expected) =>
    differs(
      `completed`,
      `native telemetry fidelity`,
      trace.find((r) => r.checkpoint === `completed`)?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: `final call count is lost`,
      history: { constructed: `exit flush` },
      law: `native telemetry fidelity`,
      corrupt: (trace) =>
        trace.map((r) =>
          r.checkpoint === `completed`
            ? { ...r, value: { ...r.value, calls: 0 } }
            : r,
        ),
    },
  ],
})

// Deliver the same selected sources that the runner copies into its harness.
// Importing the original paths can reuse an unselected preload module before
// Node's loader hook installs, so a green fixture would judge different code.
async function copyWorkerRuntime(dir) {
  const kit = join(dir, `runtime`)
  mkdirSync(kit)
  const { default: delivery } = await import('./runtime-sources.cjs')
  for (const name of [
    `child-writes.mjs`,
    `inputs.mjs`,
    `paths.mjs`,
    `child-schemata.cjs`,
    `child-schemata-loader.mjs`,
    `mutation-switch.cjs`,
    `runtime-sources.cjs`,
    `native-runtime.cjs`,
  ])
    delivery.copyRuntimeSource(join(here, name), join(kit, name))
  return kit
}

// Worker startup is held before its first context read. The parent advances
// its task while user SHARE_ENV stays shared; launch attribution stays fixed.
const processApis = [
  `spawn`,
  `spawnSync`,
  `exec`,
  `execSync`,
  `execFile`,
  `execFileSync`,
  `fork`,
  `promisifyExec`,
  `promisifyExecFile`,
]
const workerHistories = fc.record({
  api: fc.constantFrom(...processApis),
  undefinedArgs: fc.boolean(),
  localCapture: fc.boolean(),
  nestedWorker: fc.boolean(),
  pathShape: fc.constantFrom(
    `plain`,
    `literal-$HOME`,
    'literal-`pwd`',
    `quote space'`,
  ),
  descendant: fc.boolean(),
  selected: fc.boolean(),
  shared: fc.boolean(),
  eval: fc.boolean(),
  value: fc.integer({ min: 1, max: 8 }),
})
async function workerDriver(h, observe) {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), `gap-worker-owner-`)),
  )
  try {
    const fs = await import('node:fs')
    const kit = await copyWorkerRuntime(dir)
    const preload = join(dir, `preload.cjs`)
    const worker = join(dir, `worker.cjs`)
    fs.writeFileSync(
      preload,
      `const {workerData}=require('node:worker_threads');if(workerData?.gate)Atomics.wait(new Int32Array(workerData.gate),0,0);require(${JSON.stringify(join(kit, `child-writes.mjs`))});`,
    )
    const read = `const {contextFor,environmentFor}=require(${JSON.stringify(join(kit, `native-runtime.cjs`))});console.log(JSON.stringify({task:contextFor()?.task??null,snapshotTask:environmentFor().ORACLE_GAPS_CHILD_TEST,log:environmentFor().ORACLE_GAPS_CHILD_WRITES===${JSON.stringify(join(dir, `events.jsonl`))},user:process.env.OWNERSHIP_USER}));`
    const leaf = join(dir, `${h.pathShape}.cjs`)
    fs.writeFileSync(leaf, read)
    const args = h.undefinedArgs ? `undefined,` : ``
    const options = h.undefinedArgs ? `undefined` : `options`
    const processScript = `const cp=require('node:child_process');const leaf=${JSON.stringify(leaf)};process.env.ORACLE_WORKER_NODE=process.execPath;process.env.ORACLE_WORKER_LEAF=leaf;const command=${JSON.stringify(process.platform === 'win32' ? '"%ORACLE_WORKER_NODE%" "%ORACLE_WORKER_LEAF%"' : '"$ORACLE_WORKER_NODE" "$ORACLE_WORKER_LEAF"')};const options={encoding:'utf8'};const collect=p=>new Promise((resolve,reject)=>{let text='';let err='';p.stdout.on('data',s=>text+=s);p.stderr.on('data',s=>err+=s);p.on('error',reject);p.on('close',code=>code===0?resolve(text):reject(new Error(err)));});`
    const launch = {
      spawn: `await collect(cp.spawn(process.execPath,[leaf],options))`,
      spawnSync: `(()=>{const p=cp.spawnSync(process.execPath,[leaf],options);if(p.status!==0)throw new Error(p.stderr);return p.stdout})()`,
      exec: `await new Promise((resolve,reject)=>cp.exec(command,${options},(e,out)=>e?reject(e):resolve(out)))`,
      execSync: `cp.execSync(command,${options})`,
      execFile: `await new Promise((resolve,reject)=>cp.execFile(process.execPath,[leaf],${options},(e,out)=>e?reject(e):resolve(out)))`,
      execFileSync: `cp.execFileSync(process.execPath,[leaf],${options})`,
      fork: `await collect(cp.fork(leaf,${args}{silent:true}))`,
      promisifyExec: `(await require('node:util').promisify(cp.exec)(command,${options})).stdout`,
      promisifyExecFile: `(await require('node:util').promisify(cp.execFile)(process.execPath,[leaf],${options})).stdout`,
    }[h.api]
    const local = h.localCapture
      ? `globalThis.__oracleGapsLocalContext=()=>(${JSON.stringify({
          ...(h.selected
            ? { ORACLE_GAPS_CHILD_SCHEMATA: join(dir, `manifest.json`) }
            : {}),
          ORACLE_GAPS_CHILD_WRITES: join(dir, `events.jsonl`),
          ORACLE_GAPS_CHILD_TEST: `inner`,
          ORACLE_GAPS_CHILD_MUTANT: `null`,
          ORACLE_GAPS_CHILD_PROBES: `[]`,
          ORACLE_GAPS_CHILD_BUDGET: `999`,
        })});`
      : ``
    const direct = `let result;{const console={log:s=>result=JSON.parse(s)};${read}}`
    const nested = `const {Worker}=require('node:worker_threads');const result=await new Promise((resolve,reject)=>{const w=new Worker(${JSON.stringify(`${direct};require('node:worker_threads').parentPort.postMessage(result);`)},{eval:true,execArgv:[]});w.on('message',resolve);w.on('error',reject)});`
    const code = `(async()=>{const {parentPort,workerData}=require('node:worker_threads');${local}${h.nestedWorker ? nested : h.descendant ? `${processScript}const result=JSON.parse(${launch});` : direct}parentPort.postMessage({...result,value:workerData.value});})();`
    fs.writeFileSync(worker, code)
    const manifest = join(dir, `manifest.json`)
    fs.writeFileSync(manifest, `[]`)
    const script = `const {patchWorkerThreads}=await import(${JSON.stringify(pathToFileURL(join(kit, `inputs.mjs`)).href)});patchWorkerThreads(${JSON.stringify(preload)});const {Worker,SHARE_ENV}=await import('node:worker_threads');process.env.ORACLE_GAPS_CHILD_SCHEMATA=${JSON.stringify(manifest)};process.env.ORACLE_GAPS_CHILD_WRITES=${JSON.stringify(join(dir, `events.jsonl`))};${h.selected ? `` : `delete process.env.ORACLE_GAPS_CHILD_SCHEMATA;`}process.env.ORACLE_GAPS_CHILD_TEST='launch';process.env.OWNERSHIP_USER='before';const gate=new SharedArrayBuffer(4);const w=new Worker(${JSON.stringify(h.eval ? code : worker)},{eval:${h.eval},env:${h.shared ? `SHARE_ENV` : `undefined`},workerData:{gate,value:${h.value}},execArgv:[]});process.env.ORACLE_GAPS_CHILD_SCHEMATA=${JSON.stringify(manifest)};process.env.ORACLE_GAPS_CHILD_MUTANT='999';process.env.ORACLE_GAPS_CHILD_TEST='next';process.env.ORACLE_GAPS_CHILD_WRITES=${JSON.stringify(join(dir, `next.jsonl`))};process.env.OWNERSHIP_USER='after';Atomics.store(new Int32Array(gate),0,1);Atomics.notify(new Int32Array(gate),0);w.on('message',value=>console.log(JSON.stringify(value)));w.on('error',e=>{console.error(e);process.exitCode=1});`
    // The copied kit already carries its owning runtime. A host preload would
    // install original wrappers before the controlled launch under test.
    const child = spawnSync(
      process.execPath,
      [`--input-type=module`, `-e`, script],
      {
        encoding: `utf8`,
        timeout: 15_000,
        env: { ...process.env, NODE_OPTIONS: `` },
      },
    )
    if (child.error) throw child.error
    observe(
      `worker`,
      child.status === 0
        ? JSON.parse(child.stdout.trim())
        : { status: child.status, error: child.stderr },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
oracleProperty({
  id: `oracle-gaps.native-worker-ownership`,
  owns: [
    `oracle-gaps/inputs.mjs#patchWorkerThreads`,
    `oracle-gaps/native-runtime.cjs#contextFor`,
    `oracle-gaps/native-runtime.cjs#environmentFor`,
  ],
  law: {
    statement: `For every worker launch, native telemetry retains the launching task's runner context while preserving user workerData and Node's shared or copied user environment.`,
    authority: `README.md: child reach and work return to the test that started the process; inputs.mjs documents preload propagation for every Worker, including eval workers. Node worker_threads SHARE_ENV contract preserves sharing of process.env.`,
    limits: `One eval or file worker with startup controlled by an Atomics gate, shared or default environment, scalar user workerData, one parent task transition, an optional process or worker descendant, explicit inner capture installation, and shell fixture names containing literal metacharacters. The real capture-records oracle observes the lexical context factory; the nested CLI receiving test checks inner native mutation reach.`,
  },
  histories: {
    arbitrary: workerHistories,
    runs: 5,
    bases: 1,
    fixedSeeds: [20261210],
    constructed: [
      // Direct reads distinguish local precedence from inherited snapshots;
      // descendant launches can propagate the right snapshot independently.
      {
        name: `local capture direct`,
        enters: [`local direct`],
        build: (h) => ({
          ...h,
          shared: true,
          selected: true,
          localCapture: true,
          nestedWorker: false,
          descendant: false,
        }),
      },
      {
        name: `inherited capture direct`,
        enters: [`inherited direct`],
        build: (h) => ({
          ...h,
          shared: true,
          selected: true,
          localCapture: false,
          nestedWorker: false,
          descendant: false,
        }),
      },
      {
        name: `local capture process`,
        enters: [`local capture`, `process descendant`],
        build: (h) => ({
          ...h,
          localCapture: true,
          nestedWorker: false,
          descendant: true,
          selected: true,
          api: `spawnSync`,
        }),
      },
      {
        name: `local capture worker`,
        enters: [`local capture`, `nested worker`],
        build: (h) => ({
          ...h,
          localCapture: true,
          nestedWorker: true,
          selected: true,
        }),
      },
      {
        name: `special shell path`,
        enters: [`special path`],
        build: (h) => ({
          ...h,
          pathShape: `literal-$HOME`,
          api: `exec`,
          descendant: true,
          nestedWorker: false,
        }),
      },
      {
        name: `shared eval launch`,
        enters: [`shared eval`],
        build: (h) => ({ ...h, shared: true, eval: true, selected: true }),
      },
      {
        name: `shared file launch`,
        enters: [`shared file`],
        build: (h) => ({ ...h, shared: true, eval: false }),
      },
      ...processApis.map((api) => ({
        name: `process API ${api}`,
        enters: [`process ${api}`],
        build: (h) => ({
          ...h,
          shared: true,
          descendant: true,
          nestedWorker: false,
          api,
        }),
      })),
      {
        name: `worker process descendant`,
        enters: [`process descendant`],
        build: (h) => ({
          ...h,
          shared: true,
          selected: true,
          descendant: true,
          nestedWorker: false,
        }),
      },
      {
        name: `unselected worker log`,
        enters: [`unselected log`],
        build: (h) => ({ ...h, shared: true, selected: false }),
      },
      {
        name: `copied launch`,
        enters: [`copied`],
        build: (h) => ({ ...h, shared: false }),
      },
    ],
    states: [
      `local direct`,
      `inherited direct`,
      `local capture`,
      `nested worker`,
      `special path`,
      `shared eval`,
      `shared file`,
      `copied`,
      `unselected log`,
      `process descendant`,
      ...processApis.map((api) => `process ${api}`),
    ],
  },
  model: (h) => ({
    task: h.selected ? (h.localCapture ? `inner` : `launch`) : null,
    snapshotTask: h.localCapture ? `inner` : `launch`,
    log: true,
    user: h.shared ? `after` : `before`,
    value: h.value,
  }),
  driver: workerDriver,
  reached: (h) => [
    ...(!h.nestedWorker && !h.descendant
      ? [h.localCapture ? `local direct` : `inherited direct`]
      : []),
    h.shared ? (h.eval ? `shared eval` : `shared file`) : `copied`,
    ...(!h.selected ? [`unselected log`] : []),
    ...(h.descendant && !h.nestedWorker
      ? [`process descendant`, `process ${h.api}`]
      : []),
    ...(h.localCapture ? [`local capture`] : []),
    ...(h.nestedWorker ? [`nested worker`] : []),
    ...(h.pathShape !== `plain` ? [`special path`] : []),
  ],
  check: (_h, trace, expected) =>
    differs(`worker`, `launch context`, trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: `later task steals worker`,
      history: { constructed: `shared eval launch` },
      law: `launch context`,
      corrupt: (trace) =>
        trace.map((r) => ({ ...r, value: { ...r.value, task: `next` } })),
    },
  ],
})

// Node supplies the overload and validation control before this worker installs
// the wrapper. The two calls receive the same argument list; only the wrapped
// call may add runner-owned environment fields.
const overloadApis = [
  `spawn`,
  `spawnSync`,
  `execFile`,
  `execFileSync`,
  `fork`,
  `promisifyExecFile`,
]
const overloadKinds = [
  `valid`,
  `undefined`,
  `null`,
  `boolean`,
  `number`,
  `string`,
  `array`,
]
const overloadHistories = fc.record({
  api: fc.constantFrom(...overloadApis),
  args: fc.constantFrom(`array`, `null`, `undefined`, `omitted`),
  options: fc.constantFrom(...overloadKinds),
  env: fc.constantFrom(
    `object`,
    `inherited`,
    `false`,
    `zero`,
    `empty`,
    `null`,
    `undefined`,
  ),
})
async function overloadDriver(h, observe) {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), `gap-launch-options-`)),
  )
  try {
    const fs = await import(`node:fs`)
    const kit = await copyWorkerRuntime(dir)
    const cwd = join(dir, `cwd`)
    fs.mkdirSync(cwd)
    const leaf = join(dir, `leaf.cjs`)
    fs.writeFileSync(
      leaf,
      `const value={cwd:process.cwd()===${JSON.stringify(cwd)},user:process.env.OVERLOAD_USER,inherited:process.env.OVERLOAD_BASE??null,hidden:process.env.OVERLOAD_HIDDEN??null};if(process.send)process.send(value,()=>process.exit(0));else{console.log(JSON.stringify(value));process.exit(0)}`,
    )
    const env =
      h.env === `object`
        ? `{...process.env,OVERLOAD_USER:'options'}`
        : h.env === `inherited`
          ? `Object.defineProperty(Object.assign(Object.create({OVERLOAD_BASE:'base'}),{...process.env,OVERLOAD_USER:'options'}),'OVERLOAD_HIDDEN',{value:'hidden',enumerable:false})`
          : {
              false: `false`,
              zero: `0`,
              empty: `''`,
              null: `null`,
              undefined: `undefined`,
            }[h.env]
    const options =
      h.options === `valid`
        ? `{cwd:${JSON.stringify(cwd)},env:${env},encoding:'utf8',silent:true}`
        : {
            undefined: `undefined`,
            null: `null`,
            boolean: `false`,
            number: `3`,
            string: `'bad'`,
            array: `[]`,
          }[h.options]
    const args =
      h.args === `omitted`
        ? `[file,options]`
        : `[file,${h.args === `array` ? `[]` : h.args},options]`
    const code = `const {parentPort}=require('node:worker_threads');(async()=>{const cp=require('node:child_process');const original=cp[${JSON.stringify(h.api === `promisifyExecFile` ? `execFile` : h.api)}];process.env.NODE_OPTIONS='--import='+${JSON.stringify(pathToFileURL(leaf).href)};process.env.OVERLOAD_USER='parent';const file=${JSON.stringify(h.api === `fork` ? leaf : process.execPath)};const options=${options};const args=${args};const collect=p=>new Promise(resolve=>{let text='';let value;p.stdout?.on('data',s=>text+=s);p.on('message',m=>value=m);p.on('error',e=>resolve({error:e.code??e.name}));p.stdin?.end();p.on('close',status=>{try{resolve({status,value:value??JSON.parse(text.trim())})}catch{resolve({status,text})}})});const call=async launch=>{try{${h.api === `promisifyExecFile` ? `const pending=require('node:util').promisify(launch)(...args);pending.child?.stdin?.end();const r=await pending;return{status:0,value:JSON.parse(r.stdout.toString().trim())};` : [`spawnSync`, `execFileSync`].includes(h.api) ? (h.api === `spawnSync` ? `const r=launch(...args);if(r.error)return{error:r.error.code??r.error.name};return{status:r.status,value:JSON.parse(r.stdout.toString().trim())};` : `const r=launch(...args);return{status:0,value:JSON.parse(r.toString().trim())};`) : `return await collect(launch(...args));`}}catch(e){return{error:e.code??e.name}}};const reference=await call(original);const {patchWorkerThreads}=await import(${JSON.stringify(pathToFileURL(join(kit, `inputs.mjs`)).href)});patchWorkerThreads(${JSON.stringify(join(dir, `unused-preload.mjs`))});const actual=await call(cp[${JSON.stringify(h.api === `promisifyExecFile` ? `execFile` : h.api)}]);parentPort.postMessage({reference,actual});})();`
    const script = `const {Worker,setEnvironmentData}=require('node:worker_threads');setEnvironmentData('@tanstack/oracles:runner-context',{ORACLE_GAPS_CHILD_TEST:'owner'});const w=new Worker(${JSON.stringify(code)},{eval:true});w.on('message',m=>console.log(JSON.stringify(m)));w.on('error',e=>{console.error(e);process.exitCode=1});`
    const child = spawnSync(process.execPath, [`-e`, script], {
      encoding: `utf8`,
      timeout: 15000,
      env: { ...process.env, NODE_OPTIONS: `` },
    })
    observe(
      `overload`,
      child.status === 0
        ? JSON.parse(child.stdout.trim())
        : { error: child.stderr, status: child.status },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
oracleProperty({
  id: `oracle-gaps.native-launch-overloads`,
  owns: [`oracle-gaps/inputs.mjs#patchWorkerThreads`],
  law: {
    statement: `Native launch wrappers preserve Node's argument-list overloads, user options and validation errors while adding only the runner context.`,
    authority: `Node child_process spawn, spawnSync, execFile, execFileSync and fork API contracts; README native source delivery preserves original behavior.`,
    limits: `Six argument-array or options-only API forms in a preloaded worker; null, undefined, array and omitted argument lists, with representative valid and invalid options. Own and inherited enumerable environment values are compared, with a nonenumerable neighbor; Node's unwrapped call supplies this host version's independent validation control.`,
  },
  histories: {
    arbitrary: overloadHistories,
    runs: 5,
    bases: 1,
    fixedSeeds: [20261210],
    states: [
      `inherited env`,
      ...overloadApis.map((api) => `API ${api}`),
      ...overloadKinds.map((kind) => `options ${kind}`),
      `null arguments`,
      `omitted arguments`,
      `falsy env`,
    ],
    constructed: [
      {
        name: `inherited enumerable env`,
        enters: [`inherited env`],
        build: (h) => ({
          ...h,
          api: `spawnSync`,
          args: `array`,
          options: `valid`,
          env: `inherited`,
        }),
      },
      ...overloadApis.map((api) => ({
        name: `API ${api} null arguments`,
        enters: [`API ${api}`, `null arguments`],
        build: (h) => ({
          ...h,
          api,
          args: `null`,
          options: `valid`,
          env: `object`,
        }),
      })),
      ...overloadKinds.map((options) => ({
        name: `options ${options}`,
        enters: [`options ${options}`],
        build: (h) => ({ ...h, api: `spawnSync`, args: `array`, options }),
      })),
      {
        name: `falsy env`,
        enters: [`falsy env`],
        build: (h) => ({
          ...h,
          api: `spawnSync`,
          args: `array`,
          options: `valid`,
          env: `false`,
        }),
      },
      {
        name: `options only`,
        enters: [`omitted arguments`],
        build: (h) => ({
          ...h,
          args: `omitted`,
          options: `valid`,
          api: `fork`,
        }),
      },
    ],
  },
  reached: (h) => [
    `API ${h.api}`,
    ...(h.options === `valid` && h.env === `inherited`
      ? [`inherited env`]
      : []),
    `options ${h.options}`,
    ...(h.args === `null` ? [`null arguments`] : []),
    ...(h.args === `omitted` ? [`omitted arguments`] : []),
    ...(h.options === `valid` && ![`object`, `inherited`].includes(h.env)
      ? [`falsy env`]
      : []),
  ],
  model: (_h, trace) =>
    trace.find((r) => r.checkpoint === `overload`)?.value.reference,
  driver: overloadDriver,
  check: (_h, trace, expected) =>
    differs(
      `overload`,
      `native launch fidelity`,
      Boolean(
        expected &&
        trace.find((r) => r.checkpoint === `overload`)?.value.actual,
      ),
      true,
    ) ??
    differs(
      `overload`,
      `native launch fidelity`,
      trace.find((r) => r.checkpoint === `overload`)?.value.actual,
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: `drop inherited env`,
      history: { constructed: `inherited enumerable env` },
      law: `native launch fidelity`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: {
            ...r.value,
            actual: {
              ...r.value.actual,
              value: { ...r.value.actual.value, inherited: null },
            },
          },
        })),
    },
    {
      name: `discard supplied cwd`,
      history: { constructed: `API spawnSync null arguments` },
      law: `native launch fidelity`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: {
            ...r.value,
            actual: { status: 0, value: { cwd: false, user: `parent` } },
          },
        })),
    },
  ],
})

// Worker option environments use Node's own-key conversion, unlike the
// subprocess conversion above. The same launch-fidelity law compares each
// patched launch with a fresh unwrapped Node Worker on this host.
// The grammar reconstructs inherited, own and null-prototype objects; removing
// the prototype axis hides the defect. Values1..8 vary payloads, eval/file
// varies startup, and shadowing distinguishes own values from inherited ones.
// Getter mutations delete, hide, replace or add a later field during conversion.
// Each launch creates a fresh environment, so the reference cannot consume the
// actual launch's mutation. Object.entries rechecks fields during getter reads.
// Non-object environment representations are outside this object's conversion
// relation. SHARE_ENV remains in the separate ownership property.
const workerEnvHistories = fc.record({
  kind: fc.constantFrom(`own`, `inherited`, `null prototype`),
  eval: fc.boolean(),
  shadow: fc.boolean(),
  value: fc.integer({ min: 1, max: 8 }),
  mutation: fc.constantFrom(`none`, `delete`, `hide`, `replace`, `add`),
})
async function workerEnvDriver(h, observe) {
  const dir = realpathSync.native(
    mkdtempSync(join(tmpdir(), `gap-worker-env-`)),
  )
  try {
    const fs = await import('node:fs')
    const kit = await copyWorkerRuntime(dir)
    const preload = join(dir, `empty.mjs`)
    fs.writeFileSync(preload, ``)
    const body = `const {parentPort}=require('node:worker_threads');parentPort.postMessage({own:process.env.WORKER_OWN??null,base:process.env.WORKER_BASE??null,hidden:process.env.WORKER_HIDDEN??null,later:process.env.WORKER_LATER??null,added:process.env.WORKER_ADDED??null});`
    const worker = join(dir, `worker.cjs`)
    fs.writeFileSync(worker, body)
    const code = `const threads=await import('node:worker_threads');
const Native=threads.Worker;
const makeEnv=()=>{const env=Object.assign(Object.create(${h.kind === `inherited` ? `{WORKER_BASE:'base'}` : h.kind === `null prototype` ? `null` : `Object.prototype`}),{WORKER_OWN:${JSON.stringify(String(h.value))}${h.shadow ? `,WORKER_BASE:'own'` : ``}});
Object.defineProperty(env,'WORKER_OWN',{enumerable:true,get(){${h.mutation === `delete` ? `delete env.WORKER_LATER;` : h.mutation === `hide` ? `Object.defineProperty(env,'WORKER_LATER',{enumerable:false});` : h.mutation === `replace` ? `env.WORKER_LATER='changed';` : h.mutation === `add` ? `env.WORKER_ADDED='added';` : ``}return ${JSON.stringify(String(h.value))}}});
env.WORKER_LATER='later';
Object.defineProperty(env,'WORKER_HIDDEN',{value:'hidden',enumerable:false});
Object.defineProperty(env,Symbol('ignored'),{enumerable:true,get(){throw new Error('Worker must not read symbol keys')}});return env;};
const launch=Worker=>new Promise((resolve,reject)=>{let value;const w=new Worker(${JSON.stringify(h.eval ? body : worker)},{eval:${h.eval},env:makeEnv(),execArgv:[]});w.on('message',m=>value=m);w.on('error',reject);w.on('exit',status=>resolve({status,value}));});
const reference=await launch(Native);
const {patchWorkerThreads}=await import(${JSON.stringify(pathToFileURL(join(kit, `inputs.mjs`)).href)});
patchWorkerThreads(${JSON.stringify(preload)});
const actual=await launch(threads.Worker);
console.log(JSON.stringify({reference,actual}));`
    const child = spawnSync(
      process.execPath,
      [`--input-type=module`, `-e`, code],
      {
        encoding: `utf8`,
        timeout: 15000,
        env: { ...process.env, NODE_OPTIONS: `` },
      },
    )
    observe(
      `worker environment`,
      child.status === 0
        ? JSON.parse(child.stdout.trim())
        : { error: child.error?.message ?? child.stderr, status: child.status },
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
oracleProperty({
  id: `oracle-gaps.native-worker-environment`,
  owns: [`oracle-gaps/inputs.mjs#patchWorkerThreads`],
  law: {
    statement: `Native launch wrappers preserve Node's argument-list overloads, user options and validation errors while adding only the runner context.`,
    authority: `Node worker_threads Worker options.env contract; README native source delivery preserves original behavior.`,
    limits: `Object-valued Worker environments with own, inherited, shadowed and nonenumerable string fields, ignored enumerable symbol getters, null prototypes, getter deletion/hiding/replacement/addition of a later field and eval/file startup. The independent native Worker supplies this host's conversion reference.`,
  },
  histories: {
    arbitrary: workerEnvHistories,
    runs: 25,
    bases: 1,
    fixedSeeds: [20261210],
    states: [
      `own`,
      `inherited`,
      `null prototype`,
      `getter delete`,
      `getter hide`,
      `getter replace`,
      `getter add`,
    ],
    constructed: [
      ...[`own`, `inherited`, `null prototype`].map((kind) => ({
        name: kind,
        enters: [kind],
        build: (h) => ({ ...h, kind, shadow: false }),
      })),
      ...[`delete`, `hide`, `replace`, `add`].map((mutation) => ({
        name: `getter ${mutation}`,
        enters: [`getter ${mutation}`],
        build: (h) => ({ ...h, mutation }),
      })),
    ],
    fixed: [
      {
        name: `inherited unshadowed file`,
        history: {
          kind: `inherited`,
          eval: false,
          shadow: false,
          value: 1,
          mutation: `none`,
        },
      },
      {
        name: `getter removes later field`,
        history: {
          kind: `own`,
          eval: false,
          shadow: false,
          value: 1,
          mutation: `delete`,
        },
      },
    ],
  },
  reached: (h) => [
    h.kind,
    ...(h.mutation === `none` ? [] : [`getter ${h.mutation}`]),
  ],
  // Node's separate unwrapped launch is the independent relation reference.
  model: (_h, trace) => trace[0]?.value.reference,
  driver: workerEnvDriver,
  check: (_h, trace, expected) =>
    differs(
      `worker environment`,
      `native launch fidelity`,
      Boolean(expected),
      true,
    ) ??
    differs(
      `worker environment`,
      `native launch fidelity`,
      trace[0]?.value.actual,
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: `restore deleted key as undefined string`,
      history: { constructed: `getter delete` },
      law: `native launch fidelity`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: {
            ...r.value,
            actual: {
              ...r.value.actual,
              value: { ...r.value.actual.value, later: `undefined` },
            },
          },
        })),
    },
    {
      name: `leak inherited Worker field`,
      history: { constructed: `inherited` },
      law: `native launch fidelity`,
      corrupt: (trace) =>
        trace.map((r) => ({
          ...r,
          value: {
            ...r.value,
            actual: {
              ...r.value.actual,
              value: { ...r.value.actual.value, base: `base` },
            },
          },
        })),
    },
  ],
})
