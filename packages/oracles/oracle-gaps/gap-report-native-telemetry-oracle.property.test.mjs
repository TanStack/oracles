/**
 * Native telemetry preserves the scripted site's reach, infection, branch
 * outcomes and counted work under its owning task. The checkpoint is the
 * child's completed log, including a deliberate fixture-budget cut.
 *
 * scope.runtime.m(site) // → selected boolean plus site telemetry
 * scope.runtime.cond(yes, no, value) // → value plus branch telemetry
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
import { fileURLToPath } from 'node:url'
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
