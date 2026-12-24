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
let driver, bounded, model, check, sorted
function visit(n) {
  if (ts.isVariableDeclaration(n) && n.name.getText(source) === 'sorted')
    sorted = n.initializer.getText(source)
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
assert.ok(driver && bounded && model && check && sorted)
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
const modes = [
  'fixture-setup-rejection',
  'runtime-source-copy-failure',
  'missing-current-module',
  'stale-only-modules',
  'deadline',
  'host-rejection',
  'capture-failure',
  'stale-modules',
  'eacces-capture',
  'eacces-state',
  'eio-capture',
  'missing-capture',
  'missing-state',
  'malformed-capture',
  'readable-current-error',
  'readable-host-error',
  'mixed-readable-host-error',
  'mixed-missing-host-error',
  'mirrored-capture-error',
  'mixed-mirrored-host-error',
  'same-message-host-error',
  'excess-mirror-pair',
  'excess-mirror-triple',
  'clean',
]
const assertOwnershipViolation = (verdict) => {
  assert.equal(verdict?.kind, 'violation')
  assert.equal(verdict.law, 'launch ownership')
}
// A passing checker is a wrong result for a capture failure, even though pass
// is a truthy object. This control proves the probe's assertion rejects it.
assert.throws(() => assertOwnershipViolation(pass), { code: 'ERR_ASSERTION' })
for (const mode of modes) {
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
 const {fs,dir,control,join,differs,pass,h}=deps;
 const {writeFileSync,rmSync}=fs;
 const readFileSync=(path,...args)=>{
  const target=String(path).endsWith('children.jsonl')?'capture':'state';
  if(control.mode==='eacces-'+target||control.mode==='eio-'+target)
   throw Object.assign(new Error('host read failed'),{code:control.mode.startsWith('eacces')?'EACCES':'EIO'});
  return fs.readFileSync(path,...args);
 };
 const posix=x=>process.platform==='win32'?x.replaceAll(String.fromCharCode(92),'/'):x;
 const sorted=${sorted};
 const runtimeFiles=control.mode==='runtime-source-copy-failure'?['capture-setup.mjs']:[];
 const here=dir;
 const module=(name,errors=[],testErrors=[])=>({moduleId:posix(join(dir,name)),errors:()=>errors,children:{allTests:()=>[{result:()=>({errors:testErrors})}]}});
 const context={invalidateFile(){},getRootProject(){return {provide(){}}},runTestSpecifications(){
  if(control.mode==='deadline')return new Promise(()=>{});
  if(control.mode==='host-rejection')return Promise.reject(new Error('nested host rejected'));
  if(control.mode==='missing-current-module')return Promise.resolve({unhandledErrors:[],testModules:[]});
  if(control.mode==='stale-only-modules')return Promise.resolve({unhandledErrors:[],testModules:[module('fixture-b.test.mjs',[new Error('stale module error')])]});
  const current=['capture-failure','stale-modules','readable-current-error','mixed-readable-host-error','mixed-missing-host-error','mirrored-capture-error','mixed-mirrored-host-error','same-message-host-error','excess-mirror-pair','excess-mirror-triple'].includes(control.mode)?[new ReferenceError('current capture initialization failed')]:[];
  const modules=[module('fixture-a.test.mjs',current)];
  if(control.mode==='stale-modules')modules.push(module('fixture-b.test.mjs',[new Error('stale module error')],[new Error('stale test error')]));
  const unhandledErrors=['readable-host-error','mixed-readable-host-error','mixed-missing-host-error'].includes(control.mode)?[new Error('unhandled host error')]:[];
  if(['mirrored-capture-error','mixed-mirrored-host-error','same-message-host-error'].includes(control.mode)){
   const mirrored=new ReferenceError(current[0].message);
   mirrored.stack=current[0].stack.split('\\n').slice(0,2).join('\\n')+'\\n    at a different host continuation';
   unhandledErrors.push(mirrored);
   if(control.mode==='mixed-mirrored-host-error')unhandledErrors.push(new Error('unhandled host error'));
   if(control.mode==='same-message-host-error')unhandledErrors.push(new ReferenceError(current[0].message));
  }
  if(control.mode.startsWith('excess-mirror-')){
   for(let i=0;i<(control.mode==='excess-mirror-pair'?2:3);i++){
    const mirrored=new ReferenceError(current[0].message);
    mirrored.stack=current[0].stack.split('\\n').slice(0,2).join('\\n')+'\\n    at continuation '+i;
    unhandledErrors.push(mirrored);
   }
  }
  if(!['capture-failure','stale-modules','missing-capture','mixed-missing-host-error'].includes(control.mode)){
   const rows=[{state:'pass',hits:[h.id],infected:[],calls:0,outcomes:[]},{state:'pass',hits:[h.id+200],infected:[],calls:0,outcomes:[]}];
   writeFileSync(join(dir,'children.jsonl'),control.mode==='malformed-capture'?'not-json\\n':rows.map(x=>JSON.stringify(x)).join('\\n')+'\\n');
   if(control.mode!=='missing-state'){
    const fields=['ORACLE_GAPS_CHILD_SCHEMATA','ORACLE_GAPS_CHILD_MUTANT','ORACLE_GAPS_CHILD_PROBES','ORACLE_GAPS_CHILD_BUDGET','ORACLE_GAPS_CHILD_TEST','ORACLE_GAPS_CHILD_WRITES'];
    const contexts=Array.from({length:2},()=>Object.fromEntries(fields.map(key=>[key,true])));
    writeFileSync(join(dir,'children-state.json'),JSON.stringify({before:[false,false],contexts}));
   }
  }
  return Promise.resolve({unhandledErrors,testModules:modules});
 }};
 let lab={dir,context,specs:[{moduleId:posix(join(dir,'fixture-a.test.mjs'))}]};
 async function fixture(){if(control.mode==='fixture-setup-rejection')throw new Error('fixture setup failed');return lab}
 async function closeLab(){control.cleanup++;lab=undefined}
 function setTimeout(callback){control.timer=callback;control.ready();return 1}
 function clearTimeout(){}
 ${bounded}
 ${driver}
 return {driver:childDriver,model:${model},check:${check}};
 `,
  )
  try {
    const api = factory({ fs, dir, control, join, differs, pass, h })
    let thrown
    const pending = api
      .driver(h, (checkpoint, value) =>
        control.observations.push({ checkpoint, value }),
      )
      .catch((error) => {
        thrown = error
      })
    await Promise.race([scheduled, pending])
    if (mode === 'deadline' && control.timer) control.timer()
    await pending
    const violation = control.observations.length
      ? api.check(h, control.observations, api.model(h))
      : null
    const nested = control.observations
      .flatMap((row) => row.value.nested ?? [])
      .map((error) => error.message)
    console.log(
      JSON.stringify({
        mode,
        cleanup: control.cleanup,
        thrown: thrown?.message ?? null,
        thrownErrors: thrown?.errors?.map((error) => error.message) ?? [],
        observations: control.observations.length,
        kind: violation?.kind ?? null,
        law: violation?.law ?? null,
        error: control.observations[0]?.value.error ?? null,
        nested,
      }),
    )
    if (process.argv.includes('--expect-fixed')) {
      const hostFault = [
        'missing-current-module',
        'stale-only-modules',
        'deadline',
        'host-rejection',
        'eacces-capture',
        'eacces-state',
        'eio-capture',
        'readable-host-error',
        'mixed-readable-host-error',
        'mixed-missing-host-error',
        'mixed-mirrored-host-error',
        'same-message-host-error',
        'excess-mirror-pair',
        'excess-mirror-triple',
      ].includes(mode)
      if (
        ['fixture-setup-rejection', 'runtime-source-copy-failure'].includes(
          mode,
        )
      ) {
        assert.ok(thrown, mode)
        assert.equal(control.observations.length, 0, mode)
        assert.equal(control.cleanup, 0, mode)
      } else if (hostFault) {
        assert.ok(thrown, mode)
        assert.equal(control.observations.length, 0, mode)
        assert.equal(control.cleanup, 1, mode)
        if (mode.includes('host-error') && mode !== 'same-message-host-error') {
          assert.ok(
            thrown.errors.some(
              (error) => error.message === 'unhandled host error',
            ),
            mode,
          )
        }
        if (mode === 'same-message-host-error') {
          assert.equal(thrown.errors.length, 2, mode)
        }
        if (mode.startsWith('excess-mirror-')) {
          assert.equal(
            thrown.errors.length,
            mode === 'excess-mirror-pair' ? 2 : 3,
            mode,
          )
        }
      } else if (mode === 'clean') {
        assert.equal(thrown, undefined, mode)
        assert.equal(violation?.kind, 'pass', mode)
        assert.equal(control.cleanup, 0, mode)
      } else {
        assert.equal(thrown, undefined, mode)
        assert.equal(control.observations.length, 1, mode)
        assertOwnershipViolation(violation)
        assert.equal(control.cleanup, 1, mode)
        if (mode === 'stale-modules') {
          assert.ok(nested.some((message) => message.includes('current')))
          assert.ok(nested.every((message) => !message.includes('stale')))
        }
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
