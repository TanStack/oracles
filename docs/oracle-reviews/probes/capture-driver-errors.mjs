// Reproduce the driver-error boundary without registering the oracle file.
// The clock and nested Vitest host are controlled; the driver, bound, model
// and check bodies come from the current oracle source. Run from repo root.
import assert from 'node:assert/strict'
import ts from 'typescript'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { differs, pass } from '../../../packages/oracles/dist/esm/index.js'
const file = resolve(
  'packages/oracles/oracle-gaps/gap-report-capture-records-oracle.property.test.mjs',
)
const source = ts.createSourceFile(
  file,
  fs.readFileSync(file, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.JS,
)
let driver, bounded, model, check
function visit(n) {
  if (ts.isFunctionDeclaration(n) && n.name?.text === 'childDriver')
    driver = n.getText(source)
  if (ts.isFunctionDeclaration(n) && n.name?.text === 'bounded')
    bounded = n.getText(source)
  if (
    ts.isCallExpression(n) &&
    n.expression.getText(source) === 'oracleProperty' &&
    n.arguments[0] &&
    ts.isObjectLiteralExpression(n.arguments[0])
  ) {
    const props = n.arguments[0].properties
    const get = (name) =>
      props.find(
        (p) => ts.isPropertyAssignment(p) && p.name.getText(source) === name,
      )?.initializer
    if (get('id')?.text === 'oracle-gaps.capture-child-ownership') {
      model = get('model').getText(source)
      check = get('check').getText(source)
    }
  }
  ts.forEachChild(n, visit)
}
visit(source)
assert.ok(driver && bounded && model && check)
driver = driver.replace(
  "'./runtime-sources.cjs'",
  JSON.stringify(
    pathToFileURL(join(dirname(file), 'runtime-sources.cjs')).href,
  ),
)
const h = {
  startup: 'none',
  duplicate: false,
  late: false,
  cut: false,
  id: 1,
  manifest: false,
  active: false,
  probes: false,
  budget: null,
}
for (const mode of ['deadline', 'host-rejection', 'capture-failure']) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'capture-error-probe-'))
  fs.mkdirSync(join(dir, 'harness'))
  let timerReady
  const scheduled = new Promise((r) => (timerReady = r))
  const control = {
    mode,
    cleanup: 0,
    timer: null,
    ready: timerReady,
    observations: [],
  }
  const factory = Function(
    'deps',
    `
 const {fs,dir,control,join,differs,pass}=deps;
 const {writeFileSync,readFileSync,rmSync}=fs;
 const posix=x=>process.platform==='win32'?x.replaceAll('\\\\','/'):x;
 const runtimeFiles=[];
 const here=dir;
 const context={invalidateFile(){},getRootProject(){return {provide(){}}},runTestSpecifications(){
  if(control.mode==='deadline')return new Promise(()=>{});
  if(control.mode==='host-rejection')return Promise.reject(new Error('nested host rejected'));
  return Promise.resolve({unhandledErrors:[{name:'ReferenceError',message:'capture initialization failed'}],testModules:[]});
 }};
 let lab={dir,context,specs:[{moduleId:posix(join(dir,'fixture-a.test.mjs'))}]};
 async function fixture(){return lab}
 async function closeLab(){control.cleanup++;lab=undefined}
 function setTimeout(callback){control.timer=callback;control.ready();return 1}
 function clearTimeout(){}
 ${bounded}
 ${driver}
 return {driver:childDriver,model:${model},check:${check}};
 `,
  )
  try {
    const api = factory({ fs, dir, control, join, differs, pass })
    let thrown
    const pending = api
      .driver(h, (checkpoint, value) =>
        control.observations.push({ checkpoint, value }),
      )
      .catch((error) => {
        thrown = error
      })
    await scheduled
    if (mode === 'deadline') control.timer()
    await pending
    const violation = control.observations.length
      ? api.check(h, control.observations, api.model(h))
      : null
    const result = {
      mode,
      cleanup: control.cleanup,
      thrown: thrown?.message ?? null,
      observations: control.observations.length,
      law: violation?.law ?? null,
    }
    console.log(JSON.stringify(result))
    if (process.argv.includes('--expect-fixed')) {
      assert.equal(control.cleanup, 1)
      if (mode === 'capture-failure') {
        assert.equal(thrown, undefined)
        assert.equal(control.observations.length, 1)
        assert.ok(violation)
      } else {
        assert.ok(thrown)
        assert.equal(control.observations.length, 0)
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
