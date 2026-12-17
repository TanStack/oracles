/**
 * This oracle owns the deterministic static surface scanner, API coupling
 * graph builder, Louvain modularity clusterer, and artifact renderers in
 * `src/surface-scan.ts`, checked on the structured AST signals, reconciled
 * surfaces, coupling edges, modularity clusters, and emitted files they return.
 *
 * ```ts
 * analyzeSourceText(`atom.ts`, src) // → exports, modeFlags, throws, mutable globals, redFlags, units, conceptualWeight
 * reconcileSurface({ runtimeExports: [`createAtom`], astFiles, distFiles, devDependencies }) // → publicApis vs internalOnly
 * buildApiCouplingGraph(units) // → typed edges (shared-state: 4, direct-call: 3, shared-helper: 2)
 * clusterApiGraph(apiNodes, edges, { maxClusterWeight: 20 }) // → Louvain clusters + crossBoundaryEdges + modularityQ
 * renderGeneratorsScaffold(spec) // → import-safe ESM guarded by pathToFileURL (0 process.exit, 0 fc.pre)
 * ```
 *
 * Directory layouts hide real coupling, and naive file-count partitioning
 * groups unrelated APIs together while splitting stateful APIs that share a
 * module-level queue; meanwhile unexported `src/` files leak into public API
 * lists when runtime exports are not reconciled.
 *
 * Four pure parts carry the module: **AST analysis** (`analyzeSourceText`)
 * extracts exports, option mode flags, throws, module-level mutable state,
 * nine static red flags, host guards, call-graph units, and conceptual weight;
 * **surface reconciliation** (`reconcileSurface`) pins runtime exports,
 * production bundles, and reference twins; **API coupling & Louvain
 * clustering** (`buildApiCouplingGraph`, `clusterApiGraph`) builds weighted
 * `shared-state`/`direct-call`/`shared-helper` edges and partitions them by
 * Newman–Girvan modularity under a conceptual-weight budget; and **artifact
 * rendering** (`renderGeneratorsScaffold`, `renderSurfaceMap`) emits import-safe
 * scaffolds and Markdown maps.
 *
 * - For every TypeScript/JavaScript source snippet, `analyzeSourceText`
 *   extracts exported symbols, boolean/union option `modeFlags`, `throw`
 *   sites, module-level mutable state with `hasTryFinallyInFile`, all nine
 *   static AST red flags, host guards, call-graph units, and a positive
 *   `conceptualWeight` without executing target code
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every runtime-export list, AST scan list, `dist` file list, and
 *   `devDependencies`, `reconcileSurface` separates shipped public APIs from
 *   internal-only source exports, selects `*.production.*`/`*.prod.*` bundles,
 *   and flags matching reference twins
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every static unit graph, `buildApiCouplingGraph` emits exact typed
 *   undirected edges (`shared-state: +4`, `direct-call: +3`,
 *   `shared-helper: +2`), and `clusterApiGraph` never merges disconnected
 *   components, separates weakly bridged cliques with positive modularity `Q`,
 *   respects `maxClusterWeight` whenever individual nodes fit, computes exact
 *   modularity `Q`, and lists every inter-cluster edge in `crossBoundaryEdges`
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 * - For every scaffold/map input, `renderGeneratorsScaffold` emits syntactically
 *   valid ESM guarded by `pathToFileURL` with zero `process.exit(` and zero
 *   `fc.pre`, and `renderSurfaceMap` includes every public API, mode flag,
 *   cluster, cross-boundary edge, and red flag
 *   (Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-16).
 *
 * Limits: static call extraction resolves direct identifier and property-name
 * calls; dynamic `obj[expr]()` dispatch is outside static call graphs.
 */
import fc from 'fast-check'
import { differs, oracleProperty, pass } from '../src/index.js'
import {
  analyzeSourceText,
  buildApiCouplingGraph,
  clusterApiGraph,
  reconcileSurface,
  renderGeneratorsScaffold,
  renderSurfaceMap,
} from '../src/surface-scan.js'
import type { Observation } from '../src/index.js'
import type {
  ApiCouplingEdge,
  AstRedFlagKind,
  CallGraphUnit,
} from '../src/surface-scan.js'

function readResult<T>(trace: ReadonlyArray<Observation>): T {
  const obs = trace.find((entry) => entry.checkpoint === `result`)
  return obs?.value as T
}

function replaceResult(value: unknown): Array<Observation> {
  return [{ checkpoint: `result`, value }]
}

// ============================================================================
// Law 1: Static TS AST Signal & Conceptual Weight Extraction
// ============================================================================
type AstFeatureFlags = {
  readonly withClassMethod: boolean
  readonly withArrowAndConstExport: boolean
  readonly withOptionsModeFlags: boolean
  readonly withThrow: boolean
  readonly withMutableGlobal: boolean
  readonly withTryFinally: boolean
  readonly withSpreadInCall: boolean
  readonly withShiftInLoop: boolean
  readonly withCloneInLoop: boolean
  readonly withDescriptorCopy: boolean
  readonly withDomPosition: boolean
  readonly withInstanceof: boolean
  readonly withUndefinedGuard: boolean
  readonly withTimer: boolean
  readonly withRecursion: boolean
  readonly withHostWindow: boolean
  readonly withIndirectExports: boolean
}

const astFlagsArb: fc.Arbitrary<AstFeatureFlags> = fc.record({
  withClassMethod: fc.boolean(),
  withArrowAndConstExport: fc.boolean(),
  withOptionsModeFlags: fc.boolean(),
  withThrow: fc.boolean(),
  withMutableGlobal: fc.boolean(),
  withTryFinally: fc.boolean(),
  withSpreadInCall: fc.boolean(),
  withShiftInLoop: fc.boolean(),
  withCloneInLoop: fc.boolean(),
  withDescriptorCopy: fc.boolean(),
  withDomPosition: fc.boolean(),
  withInstanceof: fc.boolean(),
  withUndefinedGuard: fc.boolean(),
  withTimer: fc.boolean(),
  withRecursion: fc.boolean(),
  withHostWindow: fc.boolean(),
  withIndirectExports: fc.boolean(),
})

const ALL_TRUE_AST: AstFeatureFlags = {
  withClassMethod: true,
  withArrowAndConstExport: true,
  withOptionsModeFlags: true,
  withThrow: true,
  withMutableGlobal: true,
  withTryFinally: true,
  withSpreadInCall: true,
  withShiftInLoop: true,
  withCloneInLoop: true,
  withDescriptorCopy: true,
  withDomPosition: true,
  withInstanceof: true,
  withUndefinedGuard: true,
  withTimer: true,
  withRecursion: true,
  withHostWindow: true,
  withIndirectExports: true,
}

const ALL_FALSE_AST: AstFeatureFlags = {
  withClassMethod: false,
  withArrowAndConstExport: false,
  withOptionsModeFlags: false,
  withThrow: false,
  withMutableGlobal: false,
  withTryFinally: false,
  withSpreadInCall: false,
  withShiftInLoop: false,
  withCloneInLoop: false,
  withDescriptorCopy: false,
  withDomPosition: false,
  withInstanceof: false,
  withUndefinedGuard: false,
  withTimer: false,
  withRecursion: false,
  withHostWindow: false,
  withIndirectExports: false,
}

function synthesizeSource(f: AstFeatureFlags): string {
  const lines: Array<string> = []
  if (f.withOptionsModeFlags) {
    lines.push(
      `export interface RunOptions { (): void; 'str-key'?: boolean; strict?: boolean; mode?: 'fast' | 'safe' | undefined; count?: number; mixed?: 'a' | 1; onlyUndef?: undefined | undefined }`,
    )
    // A mode flag is a switch a caller sets through the public call surface:
    // a boolean or string-union member of an option object passed to an
    // exported function or constructor, the argument of an exported one-flag
    // setter, or an exported zero-argument toggle. An exported type that no
    // exported callable takes (AliasOpts, InternalState) sets nothing.
    lines.push(`export type AliasOpts = { eager?: boolean }`)
    lines.push(`export type InterOpts = RunOptions & { carry?: boolean }`)
    lines.push(`export type SimpleAlias = string`)
    lines.push(
      `export interface InternalState { modified_: boolean; finalized_: boolean }`,
    )
    lines.push(`export function configure(opts: InterOpts): void {}`)
    lines.push(
      `export function createThing(config?: { fast?: boolean; tier?: 'a' | 'b'; size?: number }) {}`,
    )
    lines.push(`export function setDebugMode(on: boolean) {}`)
    lines.push(`export function setPair(a: boolean, b: boolean) {}`)
    lines.push(`export function enablePlugins() {}`)
    lines.push(`export function enableWith(x: number) {}`)
    lines.push(`function setHidden(on: boolean) {}`)
    // Each owner kind and each type form carries its own flag, so no path can
    // stand in for another: a parenthesized/optional named bag (tuned), a
    // self-referencing alias (loopFlag), a disable toggle, an exported arrow's
    // bag (compact). An imported type, an untyped setter argument, and every
    // unexported owner (setHidden, quietArrow, Quiet) set nothing.
    lines.push(`interface TuneOpts { tuned?: boolean }`)
    lines.push(`export function tune(opts?: (TuneOpts) | undefined) {}`)
    lines.push(`type LoopA = LoopB & { loopFlag?: boolean }`)
    lines.push(`type LoopB = LoopA`)
    lines.push(`export function loop(o: LoopA) {}`)
    lines.push(`export function useExternal(o: ExternalOpts) {}`)
    lines.push(`export function setLoose(v) {}`)
    lines.push(`export function disableCache() {}`)
    lines.push(`export const makeWidget = (o: { compact?: boolean }) => o`)
    lines.push(`const quietArrow = (o: { secretFlag?: boolean }) => o`)
    lines.push(`class Quiet { constructor(o: { quiet?: boolean }) {} }`)
  }
  if (f.withMutableGlobal) {
    lines.push(`const queue = new Map<string, number>()`)
    lines.push(`const bag = new Set<string>()`)
    lines.push(`const buf: number[] = []`)
    lines.push(`declare const extNum: number`)
    lines.push(`let { destructured } = { destructured: 1 }`)
    // A `let` is mutable state only when the module assigns it after its
    // declaration: `depth++` and `reassignedLater = 1` do, `uninit` and a
    // function held in `fnLike` never change.
    lines.push(`let uninit`)
    lines.push(`let depth = 0`)
    lines.push(`let fnLike = () => 1`)
    lines.push(`let reassignedLater = 0`)
    lines.push(`let preInc = 0`)
    lines.push(`let postDec = 5`)
    lines.push(`let xorred = 1`)
    lines.push(`let negatedOnly = 1`)
    // Destructuring assignment assigns every name in its pattern.
    lines.push(`let swapA = 1`)
    lines.push(`let swapB = 2`)
    lines.push(`let fromObj = 0`)
    lines.push(`let restLet: number[] = []`)
    lines.push(`let shortLet = 0`)
    lines.push(`let spreadLet = {}`)
    // The parser recovers from a method in an assignment pattern (a syntax
    // error): it assigns nothing, and the scan still reads the file.
    lines.push(`;({ m() {} } = {})`)
    // Weak containers are state like Map and Set. An object literal is state
    // when the module writes or deletes one of its properties; a config
    // object only read (frozenConfig) is not.
    lines.push(`const cache = new WeakMap<object, number>()`)
    lines.push(`const seen = new WeakSet<object>()`)
    lines.push(`const registry: Record<string, number> = {}`)
    lines.push(`const tally: Record<string, number> = {}`)
    lines.push(`const purged: { a?: number } = { a: 1 }`)
    lines.push(`const frozenConfig = { a: 1 }`)
    lines.push(`const nested = { inner: { k: 0 } }`)
  }
  lines.push(`function helper(x: number) { return x + 1 }`)
  lines.push(`export function run(x: any, items: any[]) {`)
  lines.push(`  let out = helper(1) + (() => 0)() + Math.min(1, 2)`)
  lines.push(
    `  const outside = new Map(); [1].shift(); if (x === 0 || x !== 1) out += outside.size`,
  )
  if (f.withMutableGlobal) {
    lines.push(
      `  depth++; reassignedLater = 1; ++preInc; postDec--; xorred ^= 1; out -= -negatedOnly; queue.set('a', depth); bag.add('a'); buf.push(1); cache.set(items, 1); seen.add(items); registry.k = 1; tally[String(x)] += 2; delete purged.a; nested.inner.k = 3; [swapA, swapB] = [swapB, swapA]; ({ v: fromObj } = { v: 1 }); [, ...restLet] = [1, 2]; ({ shortLet, ...spreadLet } = { shortLet: 1, z: 2 }); out += frozenConfig.a`,
    )
  }
  if (f.withThrow) lines.push(`  if (x < 0) throw new RangeError('neg')`)
  if (f.withTryFinally) lines.push(`  try { out += 1 } finally { out += 2 }`)
  else lines.push(`  try { out += 0 } catch {}`)
  if (f.withSpreadInCall) lines.push(`  out += Math.min(...items)`)
  if (f.withShiftInLoop) {
    lines.push(`  while (items.length > 0) { items.shift() }`)
  }
  if (f.withCloneInLoop) {
    lines.push(`  for (const it of items) { new Set(it); new Map(it) }`)
  }
  if (f.withDescriptorCopy) {
    lines.push(`  Object.getOwnPropertyDescriptors(x)`)
  }
  if (f.withDomPosition) {
    lines.push(`  x.compareDocumentPosition(x)`)
  }
  if (f.withInstanceof) {
    lines.push(`  if (x instanceof Date) out++`)
  }
  if (f.withUndefinedGuard) {
    lines.push(`  if (undefined === x || x !== undefined) return out`)
  }
  if (f.withTimer) {
    lines.push(`  setTimeout(() => {}, 0)`)
  }
  if (f.withRecursion) {
    lines.push(`  if (x > 10) return run(x - 1, items)`)
  }
  if (f.withHostWindow) {
    lines.push(
      `  if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') { const h = __REACT_DEVTOOLS_GLOBAL_HOOK__; const s = 'select'; jsx(s); hydrateRoot(); renderToReadableStream(); new Worker('w'); indexedDB.open('db'); WebAssembly.compile(x); const it = Symbol.asyncIterator; out += Number(Boolean(h || it)) }`,
    )
  }
  lines.push(`  return out`)
  lines.push(`}`)
  if (f.withClassMethod) {
    lines.push(`class InternalBox { ping() { return 1 } }`)
    lines.push(`export default class { anon() { return 0 } }`)
    lines.push(
      `export class Store { #buf: number[] = []; prop = 1; constructor(config?: { autoFreeze?: boolean; ctorOnly?: boolean }) {} 'str-m'() {} set(v: number) { this.#buf.push(v + this.prop); this.prot(); return run(v, []) } setAutoFreeze(value: boolean) {} setStrictMode(value: boolean) {} configureLater = (o: { lazyFlag?: boolean }) => o; legacyConfigure = function (o: { legacyFlag?: boolean }) { return o }; protected prot() {} private hidden() {} }`,
    )
  }
  if (f.withArrowAndConstExport) {
    // A destructuring export publishes every name it binds, nested or
    // renamed; a hole binds nothing.
    lines.push(`export const VERSION = 1, { skip } = { skip: 0 }`)
    lines.push(`export const [head, , tail] = [1, 2, 3]`)
    lines.push(
      `export const { deep: { inner: nestedName }, ...restOf } = { deep: { inner: 1 }, more: 2 }`,
    )
    lines.push(`export const quick = () => helper(2)`)
    lines.push(`export const fnExpr = function() { return helper(3) }`)
    lines.push(`export declare function ambient(): void`)
  }
  if (f.withIndirectExports) {
    // A declaration exported through a later `export { … }` list is as public
    // as one with an `export` modifier, under the name the list gives it
    // (`aliasedImpl as publicName`). A type-only specifier publishes no value;
    // an interface or type alias is published by a type-only list too. A
    // re-export (`export … from`) names another module's binding, even when a
    // local declaration shares its name. Accessors and function-valued
    // properties are callable members of the class surface; a getter and
    // setter of one name are one member. `this.m()` inside a class and
    // `Gauge.m()` name the member they call; elsewhere a call keeps its bare name.
    lines.push(
      `function inner() { return helper(4) + other.compute() }`,
      `function detached() { return this.ping() }`,
      `function aliasedImpl() { return 1 }`,
      `function remote() { return 0 }`,
      `function typeOnlyFn() { return 0 }`,
      `function typeSpecFn() { return 0 }`,
      `interface ListedOpts { listedFlag?: boolean }`,
      `type ListedAlias = { aliasFlag?: boolean }`,
      `interface HiddenOpts { hiddenFlag?: boolean }`,
      `class Gauge { lvl = 0; get level() { return helper(5) } set level(v: number) { this.lvl = v } tick = () => this.bump(); legacy = function () { return helper(8) }; bump() { this.lvl++ } static create() { return Gauge.reset() } static reset() { return 0 } private hiddenArrow = () => 1; pending?: () => void }`,
      `class Meter { read() { return 1 } }`,
      `class Hidden { peek() { return 0 } }`,
      `const viaArrow = () => inner()`,
      `export { inner, Gauge, inner as innerAlias, aliasedImpl as publicName, Meter as PublicMeter, type typeSpecFn }`,
      `export { remote } from './remote'`,
      `export { far as nearAlias, type FarType } from './far'`,
      `export type { RemoteType } from './types'`,
      `export type { typeOnlyFn, ListedOpts, ListedAlias }`,
      `export * from './all'`,
      `export * as ns from './ns'`,
    )
  }
  return lines.join(`\n`)
}

const MUTABLE_GLOBALS = [
  `bag`,
  `buf`,
  `cache`,
  `depth`,
  `fromObj`,
  `nested`,
  `postDec`,
  `preInc`,
  `purged`,
  `queue`,
  `reassignedLater`,
  `registry`,
  `restLet`,
  `seen`,
  `shortLet`,
  `spreadLet`,
  `swapA`,
  `swapB`,
  `tally`,
  `xorred`,
]

function predictAst(f: AstFeatureFlags) {
  const expectedExports: Array<string> = [`function:run`]
  if (f.withClassMethod) {
    expectedExports.push(
      `class:Store`,
      `method:Store.configureLater`,
      `method:Store.legacyConfigure`,
      `method:Store.set`,
      `method:Store.setAutoFreeze`,
      `method:Store.setStrictMode`,
    )
  }
  if (f.withOptionsModeFlags) {
    expectedExports.push(
      `function:configure`,
      `function:createThing`,
      `function:disableCache`,
      `function:enablePlugins`,
      `function:enableWith`,
      `function:loop`,
      `function:setDebugMode`,
      `function:setLoose`,
      `function:setPair`,
      `function:tune`,
      `function:useExternal`,
      `value:makeWidget`,
    )
  }
  if (f.withArrowAndConstExport) {
    expectedExports.push(
      `function:ambient`,
      `value:VERSION`,
      `value:fnExpr`,
      `value:head`,
      `value:nestedName`,
      `value:quick`,
      `value:restOf`,
      `value:skip`,
      `value:tail`,
    )
  }
  if (f.withIndirectExports) {
    expectedExports.push(
      `function:inner`,
      `function:innerAlias`,
      `function:publicName`,
      `class:Gauge`,
      `class:PublicMeter`,
      `method:Gauge.bump`,
      `method:Gauge.create`,
      `method:Gauge.legacy`,
      `method:Gauge.level`,
      `method:Gauge.reset`,
      `method:Gauge.tick`,
      `method:PublicMeter.read`,
    )
  }
  expectedExports.sort()
  // configure(InterOpts) reaches RunOptions through the intersection;
  // createThing's inline bag adds fast and tier; setDebugMode is a one-flag
  // setter; enablePlugins a toggle. Store's constructor bag and its setter
  // name the same switch, autoFreeze, once.
  const expectedFlags = [
    ...(f.withOptionsModeFlags
      ? [
          `boolean:carry`,
          `boolean:compact`,
          `boolean:debugMode`,
          `boolean:fast`,
          `boolean:loopFlag`,
          `boolean:strict`,
          `boolean:tuned`,
          `toggle:disableCache`,
          `toggle:enablePlugins`,
          `union:mode`,
          `union:tier`,
        ]
      : []),
    // autoFreeze arrives twice (constructor bag and setter) and is one flag.
    ...(f.withClassMethod
      ? [
          `boolean:autoFreeze`,
          `boolean:ctorOnly`,
          `boolean:lazyFlag`,
          `boolean:legacyFlag`,
          `boolean:strictMode`,
        ]
      : []),
  ].sort()
  const expectedRedFlags: Array<AstRedFlagKind> = []
  if (f.withSpreadInCall) expectedRedFlags.push(`spread-in-call`)
  if (f.withShiftInLoop) expectedRedFlags.push(`shift-in-loop`)
  if (f.withCloneInLoop) expectedRedFlags.push(`clone-in-loop`)
  if (f.withDescriptorCopy) expectedRedFlags.push(`descriptor-copy`)
  if (f.withDomPosition) expectedRedFlags.push(`dom-position-scan`)
  if (f.withInstanceof) expectedRedFlags.push(`instanceof-check`)
  if (f.withUndefinedGuard) expectedRedFlags.push(`undefined-equality-guard`)
  if (f.withTimer) expectedRedFlags.push(`timer-or-microtask`)
  if (f.withRecursion) expectedRedFlags.push(`recursive-call`)
  expectedRedFlags.sort()
  const expectedUnits = [`helper`, `run`]
  if (f.withClassMethod) {
    expectedUnits.push(
      `InternalBox.ping`,
      `Store.configureLater`,
      `Store.legacyConfigure`,
      `Store.set`,
      `Store.setAutoFreeze`,
      `Store.setStrictMode`,
    )
  }
  if (f.withOptionsModeFlags) {
    expectedUnits.push(
      `configure`,
      `createThing`,
      `disableCache`,
      `enablePlugins`,
      `enableWith`,
      `loop`,
      `makeWidget`,
      `quietArrow`,
      `setDebugMode`,
      `setHidden`,
      `setLoose`,
      `setPair`,
      `tune`,
      `useExternal`,
    )
  }
  if (f.withMutableGlobal) expectedUnits.push(`fnLike`)
  if (f.withArrowAndConstExport) {
    expectedUnits.push(`ambient`, `fnExpr`, `quick`)
  }
  if (f.withIndirectExports) {
    expectedUnits.push(
      `Gauge.bump`,
      `Gauge.create`,
      `Gauge.legacy`,
      `Gauge.level`,
      `Gauge.reset`,
      `Gauge.tick`,
      `Hidden.peek`,
      `Meter.read`,
      `aliasedImpl`,
      `detached`,
      `inner`,
      `remote`,
      `typeOnlyFn`,
      `typeSpecFn`,
      `viaArrow`,
    )
  }
  expectedUnits.sort()
  return {
    crashed: false,
    file: `src/sample.ts`,
    exports: expectedExports,
    modeFlags: expectedFlags,
    throwCount: f.withThrow ? 1 : 0,
    mutableGlobals: f.withMutableGlobal ? MUTABLE_GLOBALS : [],
    // A re-export publishes another module's value binding under a name:
    // public <- imported @ module (`*` for a namespace or star re-export).
    reexports: f.withIndirectExports
      ? [
          `*<-*@./all`,
          `nearAlias<-far@./far`,
          `ns<-*@./ns`,
          `remote<-remote@./remote`,
        ]
      : [],
    hasTryFinally: f.withTryFinally,
    redFlags: expectedRedFlags,
    undefGuardCount: f.withUndefinedGuard ? 2 : 0,
    cloneInLoopCount: f.withCloneInLoop ? 2 : 0,
    hostGuards: f.withHostWindow ? [`window`] : [],
    runtimeModes: f.withHostWindow
      ? // The source also names React's devtools hook, jsx, hydrateRoot and
        // renderToReadableStream: framework APIs, not runtime modes.
        [
          `async-iterator`,
          `form-controls`,
          `node-env-dev`,
          `storage`,
          `wasm`,
          `worker`,
        ]
      : [],
    unitIds: expectedUnits,
    helperWeight: 2,
    helperExported: false,
    quickExported: f.withArrowAndConstExport ? true : null,
    allUnitsWellFormed: true,
    runCallsHelper: true,
    storeTouchesBuf: f.withClassMethod ? [`Store.#buf`, `Store.prop`] : [],
    runTouchesGlobals: f.withMutableGlobal ? MUTABLE_GLOBALS : [],
    positiveWeight: true,
    allLocationsValid: true,
    indirect: f.withIndirectExports
      ? {
          allExported: true,
          noneExported: true,
          levelCalls: [`helper`],
          levelTouches: [`Gauge.lvl`],
          tickCalls: [`Gauge.bump`],
          createCalls: [`Gauge.reset`],
          legacyCalls: [`helper`],
          innerCalls: [`compute`, `helper`],
          detachedCalls: [`ping`],
        }
      : null,
  }
}

oracleProperty({
  id: `surface-scan.analyze-source-text`,
  owns: [
    `src/surface-scan.ts#lineOf`,
    `src/surface-scan.ts#hasModifier`,
    `src/surface-scan.ts#isStringLiteralUnion`,
    `src/surface-scan.ts#switchKind`,
    `src/surface-scan.ts#collectWrites`,
    `src/surface-scan.ts#boundNames`,
    `src/surface-scan.ts#MUTABLE_CONTAINERS`,
    `src/surface-scan.ts#isMutableContainerInit`,
    `src/surface-scan.ts#analyzeSourceText`,
  ],
  work: { ratio: 1.0 },
  law: {
    statement: `For every TS/JS source file, analyzeSourceText extracts exported symbols with kinds and locations (excluding private/protected methods), the mode flags a caller sets through the exported call surface (boolean or string-union members of option objects passed to exported functions and constructors, including same-file named and intersected types; the flag of an exported one-argument set<Flag> setter; exported zero-argument enable/disable toggles), throw sites, value re-exports (the public name, the imported binding or * and the module; type-only ones publish nothing), destructured exports (every name a pattern binds), module-level mutable state (a let assigned after its declaration, a Map/Set/WeakMap/WeakSet/array container, or an object literal whose property the module writes or deletes) with hasTryFinallyInFile, all nine static AST red flags, host guards, call-graph units, and a strictly positive conceptualWeight.`,
    authority: `Kyle Mathews, 2026-12-16T19:04Z (turn model-driven work into "a deterministic, sharable script that works across any repo"), 19:21Z (weight by "conceptual overhead", not files) and 19:29Z approval of law L4 (static signal & conceptual-weight extraction) ("You're suggestions look great"); record destructured exports, re-exports and WeakMap/{} module state "as long as they're important dimensions to drive" (2026-12-17T14:51Z); mode flags are what a caller sets through public interfaces, and a let is mutable state only when reassigned, per Kyle Mathews 2026-12-17`,
    limits: `Syntactic call and red-flag detection without whole-program type resolution. A member call resolves to \`Class.method\` only through \`this\` inside the class or through a class declared in the same file. A re-export is recorded by name, not resolved: what \`export *\` publishes is the runtime entry's to say. Object-literal state written only through helpers (Object.assign) is not detected.`,
  },
  model: (f) => predictAst(f),
  histories: {
    arbitrary: astFlagsArb,
    runs: 80,
    fixedSeeds: [20261216],
    states: [
      `all-signals-present`,
      `minimal-clean-source`,
      `unprotected-global`,
      `indirect-exports-and-accessors`,
    ],
    constructed: [
      {
        name: `all-signals-present`,
        enters: [`all-signals-present`],
        build: (): AstFeatureFlags => ({ ...ALL_TRUE_AST }),
      },
      {
        name: `minimal-clean-source`,
        enters: [`minimal-clean-source`],
        build: (): AstFeatureFlags => ({ ...ALL_FALSE_AST }),
      },
      {
        name: `unprotected-global`,
        enters: [`unprotected-global`],
        build: (): AstFeatureFlags => ({
          ...ALL_FALSE_AST,
          withMutableGlobal: true,
          withTryFinally: false,
        }),
      },
      {
        name: `indirect-exports-and-accessors`,
        enters: [`indirect-exports-and-accessors`],
        build: (base: AstFeatureFlags): AstFeatureFlags => ({
          ...base,
          withIndirectExports: true,
        }),
      },
    ],
  },
  reached: (f) => {
    const states: Array<string> = []
    if (
      f.withClassMethod &&
      f.withArrowAndConstExport &&
      f.withOptionsModeFlags &&
      f.withSpreadInCall &&
      f.withShiftInLoop &&
      f.withCloneInLoop &&
      f.withDescriptorCopy &&
      f.withDomPosition &&
      f.withInstanceof &&
      f.withUndefinedGuard &&
      f.withTimer &&
      f.withRecursion &&
      f.withHostWindow &&
      f.withIndirectExports
    ) {
      states.push(`all-signals-present`)
    }
    if (
      !f.withClassMethod &&
      !f.withArrowAndConstExport &&
      !f.withOptionsModeFlags &&
      !f.withThrow &&
      !f.withMutableGlobal &&
      !f.withSpreadInCall &&
      !f.withShiftInLoop &&
      !f.withCloneInLoop &&
      !f.withDescriptorCopy &&
      !f.withDomPosition &&
      !f.withInstanceof &&
      !f.withUndefinedGuard &&
      !f.withTimer &&
      !f.withRecursion &&
      !f.withHostWindow &&
      !f.withIndirectExports
    ) {
      states.push(`minimal-clean-source`)
    }
    if (f.withIndirectExports) states.push(`indirect-exports-and-accessors`)
    if (f.withMutableGlobal && !f.withTryFinally) {
      states.push(`unprotected-global`)
    }
    return states
  },
  driver: (f, observe) => {
    const src = synthesizeSource(f)
    try {
      const res = analyzeSourceText(`src/sample.ts`, src)
      const runUnit = res.units.find((u) => u.id === `run`)
      const storeSetUnit = res.units.find((u) => u.id === `Store.set`)
      const helperUnit = res.units.find((u) => u.id === `helper`)
      const quickUnit = res.units.find((u) => u.id === `quick`)
      const unitById = new Map(res.units.map((u) => [u.id, u]))
      const indirectIds = [
        `inner`,
        `aliasedImpl`,
        `Gauge.bump`,
        `Gauge.create`,
        `Gauge.legacy`,
        `Gauge.level`,
        `Gauge.reset`,
        `Gauge.tick`,
        `Meter.read`,
      ]
      const unpublishedIds = [
        `Hidden.peek`,
        `detached`,
        `remote`,
        `typeOnlyFn`,
        `typeSpecFn`,
        `viaArrow`,
      ]
      const allLocs = [
        ...res.exports.map((e) => e.location),
        ...res.modeFlags.map((m) => m.location),
        ...res.throwLocations,
        ...res.moduleMutableState.map((m) => m.location),
        ...res.redFlags.map((r) => r.location),
      ]
      const allLocationsValid = allLocs.every((loc) =>
        /^src\/sample\.ts:[1-9]\d*$/.test(loc),
      )
      const allUnitsWellFormed = res.units.every(
        (u) =>
          u.file === `src/sample.ts` &&
          typeof u.exported === `boolean` &&
          Number.isInteger(u.weight) &&
          u.weight >= 1 &&
          Array.isArray(u.calls) &&
          u.calls.every((c) => c.length > 0) &&
          Array.isArray(u.touchesState),
      )
      observe(`result`, {
        crashed: false,
        file: res.file,
        exports: res.exports.map((e) => `${e.kind}:${e.name}`).sort(),
        modeFlags: res.modeFlags.map((m) => `${m.kind}:${m.name}`).sort(),
        throwCount: res.throwLocations.length,
        mutableGlobals: res.moduleMutableState.map((m) => m.name).sort(),
        reexports: res.reexports
          .map((r) => `${r.name}<-${r.imported}@${r.from}`)
          .sort(),
        hasTryFinally:
          res.moduleMutableState.length > 0
            ? res.moduleMutableState.every((m) => m.hasTryFinallyInFile)
            : f.withTryFinally,
        redFlags: [...new Set(res.redFlags.map((r) => r.kind))].sort(),
        undefGuardCount: res.redFlags.filter(
          (r) => r.kind === `undefined-equality-guard`,
        ).length,
        cloneInLoopCount: res.redFlags.filter((r) => r.kind === `clone-in-loop`)
          .length,
        hostGuards: [...res.hostGuards].sort(),
        runtimeModes: [...res.runtimeModes],
        unitIds: res.units.map((u) => u.id).sort(),
        helperWeight: helperUnit?.weight ?? -1,
        helperExported: helperUnit?.exported ?? true,
        quickExported: quickUnit ? quickUnit.exported : null,
        allUnitsWellFormed,
        runCallsHelper: Boolean(runUnit?.calls.includes(`helper`)),
        storeTouchesBuf: [...(storeSetUnit?.touchesState ?? [])].sort(),
        runTouchesGlobals: [...(runUnit?.touchesState ?? [])].sort(),
        positiveWeight: res.conceptualWeight >= 1 + res.exports.length,
        allLocationsValid,
        indirect: f.withIndirectExports
          ? {
              allExported: indirectIds.every(
                (id) => unitById.get(id)?.exported === true,
              ),
              noneExported: unpublishedIds.every(
                (id) => unitById.get(id)?.exported === false,
              ),
              levelCalls: [...(unitById.get(`Gauge.level`)?.calls ?? [])],
              levelTouches: [
                ...(unitById.get(`Gauge.level`)?.touchesState ?? []),
              ],
              tickCalls: [...(unitById.get(`Gauge.tick`)?.calls ?? [])],
              createCalls: [...(unitById.get(`Gauge.create`)?.calls ?? [])],
              legacyCalls: [...(unitById.get(`Gauge.legacy`)?.calls ?? [])],
              innerCalls: [...(unitById.get(`inner`)?.calls ?? [])],
              detachedCalls: [...(unitById.get(`detached`)?.calls ?? [])],
            }
          : null,
      })
    } catch {
      observe(`result`, { crashed: true })
    }
  },
  check: (_f, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `ast-signal-extraction`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `missed-shift-in-loop-rejected`,
      history: { constructed: `all-signals-present` },
      law: `ast-signal-extraction`,
      corrupt: (trace) => {
        const cur = readResult<Record<string, unknown>>(trace)
        return replaceResult({ ...cur, redFlags: [] })
      },
    },
  ],
})

// ============================================================================
// Law 2: Runtime-vs-AST Surface Reconciliation
// ============================================================================
type ReconcileHistory = {
  readonly hasRuntimeExports: boolean
  readonly includeUnexportedSignal: boolean
  readonly includeRuntimeOnlyFn: boolean
  readonly hasProdBundle: boolean
  readonly hasReactDomTwin: boolean
  /** Whether the caller names twin candidates; there is no built-in list. */
  readonly twinCandidates: boolean
  readonly bundleSpelling: BundleSpelling
  /**
   * A barrel re-exports `makeAtom as create`: the runtime entry names only
   * `create`, so `makeAtom` and the flags it takes are public through it.
   */
  readonly aliasedBarrel: boolean
}

/** File names of a production build: `.production`/`.prod`, optionally minified. */
type BundleSpelling = `production.mjs` | `production.min.js` | `prod.cjs`

const reconcileArb: fc.Arbitrary<ReconcileHistory> = fc.record({
  hasRuntimeExports: fc.boolean(),
  includeUnexportedSignal: fc.boolean(),
  includeRuntimeOnlyFn: fc.boolean(),
  hasProdBundle: fc.boolean(),
  hasReactDomTwin: fc.boolean(),
  twinCandidates: fc.boolean(),
  bundleSpelling: fc.constantFrom<BundleSpelling>(
    `production.mjs`,
    `production.min.js`,
    `prod.cjs`,
  ),
  aliasedBarrel: fc.boolean(),
})

oracleProperty({
  id: `surface-scan.reconcile-surface`,
  owns: [`src/surface-scan.ts#reconcileSurface`],
  law: {
    statement: `reconcileSurface classifies exports present in the runtime entry as publicApis, tags src/ exports absent from runtimeExports as internalOnly, treats a source export re-exported under a public name as public (with runtime exports, the name is public when the entry has it; without, every value re-export name is public), falls back to AST exports when runtimeExports is null, keeps exactly the mode flags whose owning API is public, pins *.production.*/*.prod.* bundles, and lists the devDependencies the caller names as reference twin candidates (none when it names none).`,
    authority: `Law L3 (runtime-vs-AST surface reconciliation) approved by Kyle Mathews 2026-12-16T19:29Z ("You're suggestions look great"); production-bundle pinning from skill-retrospective Gap 6 and oracles-performance SKILL.md Phase 0 step 2; reference twins derived from the target's devDependencies, not React-specific defaults, per Kyle Mathews 2026-12-17T14:59Z ("yeah no react-centric stuff")`,
    limits: `Production bundle detection matches *.production.{js,mjs,cjs} and *.prod.* file names, minified (.min.js) or not.`,
  },
  model: (h) => ({
    crashed: false,
    runtimeVerified: h.hasRuntimeExports,
    publicApis: [
      `Store`,
      `Store.set`,
      `createAtom`,
      ...(h.hasRuntimeExports && h.includeRuntimeOnlyFn
        ? [`runtimeOnlyFn`]
        : []),
      ...(!h.hasRuntimeExports && h.includeUnexportedSignal ? [`signal`] : []),
      ...(h.aliasedBarrel ? [`create`, `makeAtom`] : []),
      ...(h.aliasedBarrel && !h.hasRuntimeExports ? [`spawn`] : []),
    ].sort(),
    internalOnly:
      h.hasRuntimeExports && h.includeUnexportedSignal ? [`signal`] : [],
    // A flag belongs to the API that takes it, so `lazy` is public only
    // while `signal` is, and `eager` while the barrel publishes makeAtom.
    modeFlags: [
      `strict`,
      ...(h.includeUnexportedSignal && !h.hasRuntimeExports ? [`lazy`] : []),
      ...(h.aliasedBarrel ? [`eager`] : []),
    ].sort(),
    productionBundle: h.hasProdBundle ? `dist/pkg.${h.bundleSpelling}` : null,
    // A twin is a devDependency the caller names as a candidate; no list is built in.
    referenceTwins: h.hasReactDomTwin && h.twinCandidates ? [`react-dom`] : [],
  }),
  histories: {
    arbitrary: reconcileArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [
      `runtime-verified-with-internal-leak`,
      `ast-fallback-no-runtime`,
      `prod-bundle-and-twin`,
      `minified-prod-bundle`,
      `aliased-barrel`,
    ],
    constructed: [
      {
        name: `aliased-barrel`,
        enters: [`aliased-barrel`, `runtime-verified-with-internal-leak`],
        build: (base: ReconcileHistory): ReconcileHistory => ({
          ...base,
          hasRuntimeExports: true,
          includeUnexportedSignal: true,
          aliasedBarrel: true,
        }),
      },
      {
        name: `runtime-verified-with-internal-leak`,
        enters: [`runtime-verified-with-internal-leak`],
        build: (): ReconcileHistory => ({
          hasRuntimeExports: true,
          includeUnexportedSignal: true,
          includeRuntimeOnlyFn: true,
          hasProdBundle: false,
          hasReactDomTwin: false,
          twinCandidates: false,
          bundleSpelling: `production.mjs`,
          aliasedBarrel: false,
        }),
      },
      {
        name: `ast-fallback-no-runtime`,
        enters: [`ast-fallback-no-runtime`],
        build: (): ReconcileHistory => ({
          hasRuntimeExports: false,
          includeUnexportedSignal: true,
          includeRuntimeOnlyFn: false,
          hasProdBundle: false,
          hasReactDomTwin: false,
          twinCandidates: false,
          bundleSpelling: `production.mjs`,
          aliasedBarrel: false,
        }),
      },
      {
        name: `prod-bundle-and-twin`,
        enters: [`prod-bundle-and-twin`],
        build: (base: ReconcileHistory): ReconcileHistory => ({
          hasRuntimeExports: true,
          includeUnexportedSignal: false,
          includeRuntimeOnlyFn: false,
          hasProdBundle: true,
          hasReactDomTwin: true,
          twinCandidates: true,
          bundleSpelling: base.bundleSpelling,
          aliasedBarrel: base.aliasedBarrel,
        }),
      },
      {
        name: `minified-prod-bundle`,
        enters: [`minified-prod-bundle`, `prod-bundle-and-twin`],
        build: (base: ReconcileHistory): ReconcileHistory => ({
          ...base,
          hasProdBundle: true,
          hasReactDomTwin: true,
          twinCandidates: true,
          bundleSpelling: `production.min.js`,
        }),
      },
    ],
  },
  reached: (h) => [
    ...(h.hasRuntimeExports && h.includeUnexportedSignal
      ? [`runtime-verified-with-internal-leak`]
      : []),
    ...(!h.hasRuntimeExports ? [`ast-fallback-no-runtime`] : []),
    ...(h.hasProdBundle && h.hasReactDomTwin && h.twinCandidates
      ? [`prod-bundle-and-twin`]
      : []),
    ...(h.hasProdBundle && h.bundleSpelling === `production.min.js`
      ? [`minified-prod-bundle`]
      : []),
    ...(h.aliasedBarrel && h.hasRuntimeExports ? [`aliased-barrel`] : []),
  ],
  driver: (h, observe) => {
    const atomScan = analyzeSourceText(
      `src/atom.ts`,
      `export interface Opts { strict?: boolean }\nexport function createAtom(opts?: Opts) {}\nexport class Store { set() {} }`,
    )
    const astFiles = [atomScan]
    if (h.includeUnexportedSignal) {
      astFiles.push(
        analyzeSourceText(
          `src/signal.ts`,
          `export function signal(opts?: { lazy?: boolean }) {}`,
        ),
      )
    }
    if (h.aliasedBarrel) {
      astFiles.push(
        analyzeSourceText(
          `src/make.ts`,
          `export function makeAtom(opts?: { eager?: boolean }) {}`,
        ),
        analyzeSourceText(
          `src/index.ts`,
          `export { makeAtom as create } from './make'\nexport * from './atom'`,
        ),
        // A second barrel the runtime entry does not include.
        analyzeSourceText(
          `src/compat.ts`,
          `export { makeAtom as spawn } from './make'`,
        ),
      )
    }
    const runtimeExports = h.hasRuntimeExports
      ? [
          `createAtom`,
          `Store`,
          ...(h.includeRuntimeOnlyFn ? [`runtimeOnlyFn`] : []),
          ...(h.aliasedBarrel ? [`create`] : []),
        ]
      : null
    try {
      const res = reconcileSurface({
        runtimeExports,
        astFiles,
        distFiles: h.hasProdBundle
          ? [`dist/index.js`, `dist/pkg.${h.bundleSpelling}`]
          : [`dist/index.js`],
        devDependencies: h.hasReactDomTwin
          ? [`vitest`, `react-dom`]
          : [`vitest`],
        ...(h.twinCandidates
          ? { referenceTwinCandidates: [`react-dom`, `lru-cache`] }
          : {}),
      })
      observe(`result`, { crashed: false, ...res })
    } catch {
      observe(`result`, { crashed: true })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult(trace)
    return differs(`result`, `reconcile-surface`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `internal-signal-leaked-as-public-rejected`,
      history: { constructed: `runtime-verified-with-internal-leak` },
      law: `reconcile-surface`,
      corrupt: (trace) => {
        const cur = readResult<Record<string, unknown>>(trace)
        return replaceResult({
          ...cur,
          publicApis: [
            `Store`,
            `Store.set`,
            `createAtom`,
            `runtimeOnlyFn`,
            `signal`,
          ],
          internalOnly: [],
        })
      },
    },
  ],
})

// ============================================================================
// Law 3: API Coupling Graph & Budget-Constrained Louvain Modularity Clustering
// ============================================================================
type ClusterHistory =
  | { readonly shape: `two-disconnected-islands` }
  | { readonly shape: `two-weakly-bridged-cliques` }
  | { readonly shape: `budget-split`; readonly maxWeight: number }
  | { readonly shape: `edgeless-nodes` }
  | { readonly shape: `empty-graph` }
  | { readonly shape: `coupling-reasons` }
  | { readonly shape: `coupling-through-api` }
  | { readonly shape: `unknown-endpoint` }

const clusterHistoryArb: fc.Arbitrary<ClusterHistory> = fc.oneof(
  fc.record({ shape: fc.constant(`two-disconnected-islands` as const) }),
  fc.record({ shape: fc.constant(`two-weakly-bridged-cliques` as const) }),
  fc.record({
    shape: fc.constant(`budget-split` as const),
    maxWeight: fc.integer({ min: 6, max: 12 }),
  }),
  fc.record({ shape: fc.constant(`edgeless-nodes` as const) }),
  fc.record({ shape: fc.constant(`empty-graph` as const) }),
  fc.record({ shape: fc.constant(`coupling-reasons` as const) }),
  fc.record({ shape: fc.constant(`coupling-through-api` as const) }),
  fc.record({ shape: fc.constant(`unknown-endpoint` as const) }),
)

function computeReferenceModularityQ(
  nodes: ReadonlyArray<string>,
  edges: ReadonlyArray<ApiCouplingEdge>,
  communityOf: ReadonlyMap<string, string>,
): number {
  let twoM = 0
  const degree = new Map<string, number>()
  for (const n of nodes) degree.set(n, 0)
  for (const e of edges) {
    twoM += 2 * e.weight
    degree.set(e.from, (degree.get(e.from) ?? 0) + e.weight)
    degree.set(e.to, (degree.get(e.to) ?? 0) + e.weight)
  }
  if (twoM === 0) return 0
  let sum = 0
  for (const e of edges) {
    if (communityOf.get(e.from) === communityOf.get(e.to)) {
      sum += 2 * e.weight
    }
  }
  const commDegree = new Map<string, number>()
  for (const n of nodes) {
    const c = communityOf.get(n)!
    commDegree.set(c, (commDegree.get(c) ?? 0) + (degree.get(n) ?? 0))
  }
  for (const kd of commDegree.values()) {
    sum -= (kd * kd) / twoM
  }
  return sum / twoM
}

oracleProperty({
  id: `surface-scan.api-coupling-and-louvain`,
  owns: [
    `src/surface-scan.ts#buildApiCouplingGraph`,
    `src/surface-scan.ts#computeModularity`,
    `src/surface-scan.ts#clusterApiGraph`,
  ],
  work: { ratio: 1.05 },
  law: {
    statement: `buildApiCouplingGraph computes exact typed coupling weights (shared-state: +4, direct-call: +3, shared-helper: +2) across transitive call cones, which continue through calls into other exported APIs; clusterApiGraph rejects an edge whose endpoint is not a listed API unit with RangeError,  never merges disconnected components, splits weakly bridged dense cliques with positive modularity Q, enforces maxClusterWeight when individual nodes fit, reports exact modularityQ and cluster sharedStates, and lists every inter-cluster edge in crossBoundaryEdges.`,
    authority: `Kyle Mathews, 2026-12-16T19:26Z ("literally construct a api call graph & cluster from that — I'm assuming there's well known algorithms for doing this") and 19:21Z (cluster budget by conceptual overhead, not files); law L5 (typed coupling edges, Louvain modularity clustering, crossBoundaryEdges) approved 19:29Z; RangeError per decision 2026-12-17T14:59Z`,
    limits: `Single-level Louvain Phase 1 over undirected weighted API graphs.`,
  },
  model: (h) => h,
  histories: {
    arbitrary: clusterHistoryArb,
    runs: 60,
    fixedSeeds: [20261216],
    states: [
      `disconnected-islands`,
      `weakly-bridged-cliques`,
      `budget-constrained-split`,
      `edgeless-nodes`,
      `empty-graph`,
      `all-three-coupling-reasons`,
      `coupling-through-api`,
      `unknown-endpoint`,
    ],
    constructed: [
      {
        name: `disconnected-islands`,
        enters: [`disconnected-islands`],
        build: (): ClusterHistory => ({ shape: `two-disconnected-islands` }),
      },
      {
        name: `weakly-bridged-cliques`,
        enters: [`weakly-bridged-cliques`],
        build: (): ClusterHistory => ({ shape: `two-weakly-bridged-cliques` }),
      },
      {
        name: `budget-constrained-split`,
        enters: [`budget-constrained-split`],
        build: (): ClusterHistory => ({ shape: `budget-split`, maxWeight: 8 }),
      },
      {
        name: `edgeless-nodes`,
        enters: [`edgeless-nodes`],
        build: (): ClusterHistory => ({ shape: `edgeless-nodes` }),
      },
      {
        name: `empty-graph`,
        enters: [`empty-graph`],
        build: (): ClusterHistory => ({ shape: `empty-graph` }),
      },
      {
        name: `all-three-coupling-reasons`,
        enters: [`all-three-coupling-reasons`],
        build: (): ClusterHistory => ({ shape: `coupling-reasons` }),
      },
      {
        name: `coupling-through-api`,
        enters: [`coupling-through-api`],
        build: (): ClusterHistory => ({ shape: `coupling-through-api` }),
      },
      {
        name: `unknown-endpoint`,
        enters: [`unknown-endpoint`],
        build: (): ClusterHistory => ({ shape: `unknown-endpoint` }),
      },
    ],
  },
  reached: (h) => {
    switch (h.shape) {
      case `two-disconnected-islands`:
        return [`disconnected-islands`]
      case `two-weakly-bridged-cliques`:
        return [`weakly-bridged-cliques`]
      case `budget-split`:
        return [`budget-constrained-split`]
      case `edgeless-nodes`:
        return [`edgeless-nodes`]
      case `empty-graph`:
        return [`empty-graph`]
      case `coupling-reasons`:
        return [`all-three-coupling-reasons`]
      case `coupling-through-api`:
        return [`coupling-through-api`]
      case `unknown-endpoint`:
        return [`unknown-endpoint`]
    }
  },
  driver: (h, observe) => {
    try {
      if (h.shape === `empty-graph`) {
        const res = clusterApiGraph([], [])
        observe(`result`, {
          crashed: false,
          ok:
            res.clusters.length === 0 &&
            res.crossBoundaryEdges.length === 0 &&
            res.modularityQ === 0,
        })
        return
      }
      if (h.shape === `edgeless-nodes`) {
        const res = clusterApiGraph(
          [
            { id: `z`, weight: 2 },
            { id: `a`, weight: 3 },
          ],
          [],
        )
        observe(`result`, {
          crashed: false,
          ok:
            res.clusters.length === 2 &&
            res.clusters[0]!.id === `cluster-a` &&
            res.clusters[1]!.id === `cluster-z` &&
            res.crossBoundaryEdges.length === 0 &&
            res.modularityQ === 0,
        })
        return
      }
      if (h.shape === `unknown-endpoint`) {
        // An edge to an id outside apiUnits is a caller error, in either slot.
        const mk = (from: string, to: string): ApiCouplingEdge => ({
          from,
          to,
          weight: 1,
          reasons: [`direct-call`],
          sharedStates: [],
        })
        const rejects = [mk(`a`, `ghost`), mk(`ghost`, `a`)].every((edge) => {
          try {
            clusterApiGraph([{ id: `a`, weight: 1 }], [edge])
            return false
          } catch (error) {
            return error instanceof RangeError
          }
        })
        observe(`result`, { crashed: false, ok: rejects })
        return
      }
      if (h.shape === `coupling-through-api`) {
        // `outer` and `side` reach `ledger` and `deepWrite` only through the
        // exported API `middle`. Their cones still contain them, so every pair
        // shares the state and the helper; `middle` itself is an API, never a
        // shared helper of `outer` and `side`.
        const unit = (
          id: string,
          exported: boolean,
          calls: Array<string>,
          touchesState: Array<string>,
        ): CallGraphUnit => ({
          id,
          file: `c.ts`,
          exported,
          weight: 1,
          calls,
          touchesState,
        })
        const edges = buildApiCouplingGraph([
          unit(`side`, true, [`middle`], []),
          unit(`peer`, true, [`deepWrite`], []),
          unit(`outer`, true, [`middle`], []),
          unit(`middle`, true, [`deepWrite`], []),
          unit(`deepWrite`, false, [], [`ledger`]),
        ])
        const shown = edges.map(
          (e) =>
            `${e.from}-${e.to}:${e.weight}:${e.reasons.join(`+`)}:${e.sharedStates.join(`+`)}`,
        )
        observe(`result`, {
          crashed: false,
          ok:
            shown.join(`|`) ===
            [
              `middle-outer:9:shared-state+direct-call+shared-helper:ledger`,
              `middle-peer:6:shared-state+shared-helper:ledger`,
              `middle-side:9:shared-state+direct-call+shared-helper:ledger`,
              `outer-peer:6:shared-state+shared-helper:ledger`,
              `outer-side:6:shared-state+shared-helper:ledger`,
              `peer-side:6:shared-state+shared-helper:ledger`,
            ].join(`|`),
        })
        return
      }
      if (h.shape === `coupling-reasons`) {
        // Deliberately unsorted input (`batch` before `atom`) + external unknown call + transitive state in helper!
        const units: Array<CallGraphUnit> = [
          {
            id: `batch`,
            file: `a.ts`,
            exported: true,
            weight: 4,
            calls: [`internalFlush`, `unknownExt`],
            touchesState: [`queue`],
          },
          {
            id: `atom`,
            file: `a.ts`,
            exported: true,
            weight: 5,
            calls: [`batch`, `internalFlush`],
            touchesState: [`queue`],
          },
          {
            id: `internalFlush`,
            file: `a.ts`,
            exported: false,
            weight: 2,
            calls: [`deepHelper`],
            touchesState: [],
          },
          {
            id: `deepHelper`,
            file: `a.ts`,
            exported: false,
            weight: 1,
            calls: [`internalFlush`],
            touchesState: [`transState`],
          },
          {
            id: `shallow`,
            file: `b.ts`,
            exported: true,
            weight: 2,
            calls: [],
            touchesState: [],
          },
          {
            id: `zebra`,
            file: `b.ts`,
            exported: true,
            weight: 2,
            calls: [`shallow`],
            touchesState: [],
          },
        ]
        const edges = buildApiCouplingGraph(units)
        // atom <-> batch: shared-state(queue, transState)=8 + direct-call=3 + shared-helper(internalFlush,deepHelper)=4 => 15
        // shallow <-> zebra: reverse direct-call only (zebra calls shallow) => weight 3, reasons=['direct-call']
        const e0 = edges[0]
        const e1 = edges[1]
        const ok =
          edges.length === 2 &&
          e0?.from === `atom` &&
          e0.to === `batch` &&
          e0.weight === 15 &&
          e0.reasons.join(`,`) === `shared-state,direct-call,shared-helper` &&
          e0.sharedStates.join(`,`) === `queue,transState` &&
          e1?.from === `shallow` &&
          e1.to === `zebra` &&
          e1.weight === 3 &&
          e1.reasons.join(`,`) === `direct-call` &&
          e1.sharedStates.length === 0
        observe(`result`, { crashed: false, ok })
        return
      }
      if (h.shape === `two-disconnected-islands`) {
        const nodes = [
          { id: `shallow`, weight: 2 },
          { id: `batch`, weight: 4, touchesState: [`q`, `a`] },
          { id: `compareDeep`, weight: 3 },
          { id: `atom`, weight: 2, touchesState: [`z`] },
          { id: `atom`, weight: 2, touchesState: [`r`] },
        ]
        const edges: Array<ApiCouplingEdge> = [
          {
            from: `atom`,
            to: `batch`,
            weight: 7,
            reasons: [`shared-state`, `direct-call`],
            sharedStates: [`q`],
          },
          {
            from: `compareDeep`,
            to: `shallow`,
            weight: 2,
            reasons: [`shared-helper`],
            sharedStates: [],
          },
        ]
        const res = clusterApiGraph(nodes, edges)
        const comm = new Map<string, string>()
        for (const c of res.clusters) for (const a of c.apis) comm.set(a, c.id)
        const refQ = computeReferenceModularityQ(
          [`atom`, `batch`, `compareDeep`, `shallow`],
          edges,
          comm,
        )
        observe(`result`, {
          crashed: false,
          ok:
            res.clusters.length === 2 &&
            res.clusters[0]!.id === `cluster-atom` &&
            res.clusters[0]!.apis.join(`,`) === `atom,batch` &&
            res.clusters[0]!.weight === 8 &&
            res.clusters[0]!.sharedStates.join(`,`) === `a,q,r,z` &&
            res.clusters[1]!.id === `cluster-compareDeep` &&
            res.clusters[1]!.apis.join(`,`) === `compareDeep,shallow` &&
            res.clusters[1]!.sharedStates.length === 0 &&
            res.crossBoundaryEdges.length === 0 &&
            Math.abs(res.modularityQ - refQ) < 1e-9,
        })
        return
      }
      if (h.shape === `two-weakly-bridged-cliques`) {
        // 1) Asymmetric 5-node graph: {a,b,c} weight 9 === maxClusterWeight, {d,e} weight 8 <= 9
        const nodes = [
          { id: `e`, weight: 5 },
          { id: `c`, weight: 3 },
          { id: `a`, weight: 3 },
          { id: `d`, weight: 3 },
          { id: `b`, weight: 3 },
        ]
        const mk = (
          from: string,
          to: string,
          weight: number,
        ): ApiCouplingEdge => ({
          from,
          to,
          weight,
          reasons: [`shared-helper`],
          sharedStates: [],
        })
        const edges: Array<ApiCouplingEdge> = [
          mk(`a`, `b`, 10),
          mk(`a`, `c`, 10),
          mk(`b`, `c`, 10),
          mk(`c`, `d`, 1),
          mk(`d`, `e`, 9),
        ]
        const res = clusterApiGraph(nodes, edges, { maxClusterWeight: 9 })
        const comm = new Map<string, string>()
        for (const c of res.clusters) for (const a of c.apis) comm.set(a, c.id)
        const refQ = computeReferenceModularityQ(
          nodes.map((n) => n.id),
          edges,
          comm,
        )
        // 2) Multi-pass Louvain witness with locked {p,q} pair:
        //    Pass 0: p(2) joins q(2) (comm(q) w=4), r(2) joins comm(q) (w=6, full!), s(2) joins t(2), z(2) blocked!
        //    Pass 1: r(2) leaves comm(q) into {s,t} (freeing commWeight[q] 6->4 & commDeg[q]), so z(2) joins {p,q}!
        const mpNodes = [
          { id: `z`, weight: 2 },
          { id: `y`, weight: 2 },
          { id: `x`, weight: 2 },
          { id: `w`, weight: 5 },
          { id: `t`, weight: 2 },
          { id: `s`, weight: 2 },
          { id: `r`, weight: 2 },
          { id: `q`, weight: 2 },
          { id: `p`, weight: 2 },
        ]
        const mpEdges: Array<ApiCouplingEdge> = [
          mk(`p`, `q`, 20),
          mk(`r`, `q`, 9),
          mk(`r`, `s`, 6),
          mk(`r`, `t`, 6),
          mk(`s`, `t`, 6),
          mk(`z`, `p`, 2),
          mk(`z`, `q`, 2),
          mk(`w`, `p`, 3),
          mk(`x`, `y`, 100),
        ]
        const mp = clusterApiGraph(mpNodes, mpEdges, { maxClusterWeight: 6 })
        // Heavy-hub degree-penalty witness (h1,h2 merge FIRST -> commDeg=204):
        // z1 has raw edge 4 to h1 vs 1 to z2; modularity degree penalty forces {h1,h2} + {z1,z2}!
        const hub = clusterApiGraph(
          [`h1`, `h2`, `z1`, `z2`].map((id) => ({ id, weight: 1 })),
          [mk(`h1`, `h2`, 100), mk(`h1`, `z1`, 4), mk(`z1`, `z2`, 1)],
          { maxClusterWeight: 10 },
        )
        // CommDeg-decrement witness: heavy r leaves {p,q,r} into {s,t} on Pass 1, dropping commDeg[q]
        // so z,z2 join {p,q} instead of staying split!
        const degDec = clusterApiGraph(
          [`p`, `q`, `r`, `s`, `t`, `z`, `z2`].map((id) => ({ id, weight: 1 })),
          [
            mk(`p`, `q`, 40),
            mk(`r`, `q`, 55),
            mk(`r`, `s`, 45),
            mk(`r`, `t`, 45),
            mk(`s`, `t`, 60),
            mk(`z`, `p`, 4),
            mk(`z`, `z2`, 2),
          ],
          { maxClusterWeight: 10 },
        )
        const mpOk =
          mp.clusters.length === 4 &&
          mp.clusters[0]!.id === `cluster-p` &&
          mp.clusters[0]!.apis.join(`,`) === `p,q,z` &&
          mp.clusters[0]!.weight === 6 &&
          mp.clusters[1]!.id === `cluster-r` &&
          mp.clusters[1]!.apis.join(`,`) === `r,s,t` &&
          mp.clusters[1]!.weight === 6 &&
          mp.clusters[2]!.id === `cluster-w` &&
          mp.clusters[2]!.apis.join(`,`) === `w` &&
          mp.clusters[3]!.id === `cluster-x` &&
          mp.clusters[3]!.apis.join(`,`) === `x,y` &&
          hub.clusters.length === 2 &&
          hub.clusters[0]!.apis.join(`,`) === `h1,h2` &&
          hub.clusters[1]!.apis.join(`,`) === `z1,z2` &&
          degDec.clusters.length === 2 &&
          degDec.clusters[0]!.apis.join(`,`) === `p,q,z,z2` &&
          degDec.clusters[1]!.apis.join(`,`) === `r,s,t`
        // 3) Asymmetric edge-direction & exact delta === 0 tie witnesses:
        const dir = clusterApiGraph(
          [
            { id: `a`, weight: 1 },
            { id: `b`, weight: 1 },
            { id: `c`, weight: 1 },
          ],
          [mk(`a`, `b`, 1), mk(`b`, `c`, 10)],
          { maxClusterWeight: 2 },
        )
        const tie = clusterApiGraph(
          [
            { id: `a`, weight: 1 },
            { id: `b`, weight: 1 },
            { id: `c`, weight: 1 },
          ],
          [mk(`a`, `b`, 1), mk(`b`, `c`, 1)],
          { maxClusterWeight: 2 },
        )
        const tieOk =
          dir.clusters.length === 2 &&
          dir.clusters[0]!.apis.join(`,`) === `a` &&
          dir.clusters[1]!.apis.join(`,`) === `b,c` &&
          tie.clusters.length === 2 &&
          tie.clusters[0]!.apis.join(`,`) === `a,b` &&
          tie.clusters[1]!.apis.join(`,`) === `c`
        observe(`result`, {
          crashed: false,
          ok:
            res.clusters.length === 2 &&
            res.clusters[0]!.id === `cluster-a` &&
            res.clusters[0]!.apis.join(`,`) === `a,b,c` &&
            res.clusters[0]!.weight === 9 &&
            res.clusters[1]!.id === `cluster-d` &&
            res.clusters[1]!.apis.join(`,`) === `d,e` &&
            res.clusters[1]!.weight === 8 &&
            res.crossBoundaryEdges.length === 1 &&
            res.crossBoundaryEdges[0]!.from === `c` &&
            res.crossBoundaryEdges[0]!.to === `d` &&
            res.modularityQ > 0.25 &&
            Math.abs(res.modularityQ - refQ) < 1e-9 &&
            mpOk &&
            tieOk,
        })
        return
      }
      const nodes = [`n1`, `n2`, `n3`, `n4`].map((id) => ({ id, weight: 4 }))
      const edges: Array<ApiCouplingEdge> = [
        {
          from: `n1`,
          to: `n2`,
          weight: 6,
          reasons: [`shared-state`],
          sharedStates: [`s`],
        },
        {
          from: `n2`,
          to: `n3`,
          weight: 6,
          reasons: [`shared-state`],
          sharedStates: [`s`],
        },
        {
          from: `n3`,
          to: `n4`,
          weight: 6,
          reasons: [`shared-state`],
          sharedStates: [`s`],
        },
        {
          from: `n1`,
          to: `n4`,
          weight: 6,
          reasons: [`shared-state`],
          sharedStates: [`s`],
        },
      ]
      const res = clusterApiGraph(nodes, edges, {
        maxClusterWeight: h.maxWeight,
      })
      const allWithinBudget = res.clusters.every((c) => c.weight <= h.maxWeight)
      const allCovered =
        res.clusters.reduce((s, c) => s + c.apis.length, 0) === 4
      observe(`result`, {
        crashed: false,
        ok:
          allWithinBudget &&
          allCovered &&
          res.clusters.length >= 2 &&
          res.crossBoundaryEdges.length >= 1,
      })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace) => {
    const obs = readResult<{ crashed: boolean; ok: boolean }>(trace)
    return (
      differs(`result`, `api-coupling-and-louvain`, obs, {
        crashed: false,
        ok: true,
      }) ?? pass
    )
  },
  calibrations: [
    {
      name: `merged-weak-bridge-rejected`,
      history: { constructed: `weakly-bridged-cliques` },
      law: `api-coupling-and-louvain`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
  ],
})

// ============================================================================
// Law 4: Deterministic Import-Safe Scaffold & Surface Map Rendering
// ============================================================================
type RenderHistory = {
  readonly pkgName: string
  readonly apiCount: number
  /** 0, a few, or more than a full hypercube can hold (2^k cells past 8 flags). */
  readonly flagCount: 0 | 2 | 10
  readonly hasSharedStates: boolean
  readonly includeCrossEdge: boolean
  readonly includeRedFlag: boolean
}

const renderHistoryArb: fc.Arbitrary<RenderHistory> = fc.record({
  pkgName: fc.constantFrom(`@tanstack/store`, `p-queue`, `@tanstack/redact`),
  apiCount: fc.integer({ min: 1, max: 4 }),
  flagCount: fc.constantFrom<0 | 2 | 10>(0, 2, 10),
  hasSharedStates: fc.boolean(),
  includeCrossEdge: fc.boolean(),
  includeRedFlag: fc.boolean(),
})

oracleProperty({
  id: `surface-scan.render-artifacts`,
  owns: [
    `src/surface-scan.ts#renderGeneratorsScaffold`,
    `src/surface-scan.ts#renderSurfaceMap`,
  ],
  law: {
    statement: `renderGeneratorsScaffold emits import-safe ESM guarded by pathToFileURL containing zero process.exit( calls, zero fc.pre calls, zero undefined interpolations, and all declared paths and surface lists, with a mode-flag hypercube that covers every flag (a Gray-code hypercube up to 8 flags, a pairwise covering array beyond); renderSurfaceMap emits Markdown containing packageName, entryPath, every public API, mode flag, cluster, conditional cross-boundary and red-flag sections.`,
    authority: `Law L6 (import-safe scaffold and deterministic surface map) approved by Kyle Mathews 2026-12-16T19:29Z ("You're suggestions look great"); scaffold rules in oracles-cartography SKILL.md (pathToFileURL CLI guard, ZERO process.exit(), ZERO fc.pre)`,
    limits: `Checks structural invariants on emitted text.`,
  },
  model: () => ({ crashed: false, ok: true }),
  histories: {
    arbitrary: renderHistoryArb,
    runs: 50,
    fixedSeeds: [20261216],
    states: [`with-cross-edge-and-flag`, `clean-minimal-render`, `many-flags`],
    constructed: [
      {
        name: `with-cross-edge-and-flag`,
        enters: [`with-cross-edge-and-flag`],
        build: (): RenderHistory => ({
          pkgName: `@tanstack/store`,
          apiCount: 3,
          flagCount: 2,
          hasSharedStates: true,
          includeCrossEdge: true,
          includeRedFlag: true,
        }),
      },
      {
        name: `many-flags`,
        enters: [`many-flags`],
        build: (base: RenderHistory): RenderHistory => ({
          ...base,
          flagCount: 10,
        }),
      },
      {
        name: `clean-minimal-render`,
        enters: [`clean-minimal-render`],
        build: (): RenderHistory => ({
          pkgName: `p-queue`,
          apiCount: 1,
          flagCount: 0,
          hasSharedStates: false,
          includeCrossEdge: false,
          includeRedFlag: false,
        }),
      },
    ],
  },
  reached: (h) => [
    ...(h.flagCount > 0 &&
    h.hasSharedStates &&
    h.includeCrossEdge &&
    h.includeRedFlag
      ? [`with-cross-edge-and-flag`]
      : []),
    ...(h.flagCount === 0 &&
    !h.hasSharedStates &&
    !h.includeCrossEdge &&
    !h.includeRedFlag
      ? [`clean-minimal-render`]
      : []),
    ...(h.flagCount > 8 ? [`many-flags`] : []),
  ],
  driver: (h, observe) => {
    const apis = Array.from({ length: h.apiCount }, (_, i) => `api_${i}`)
    const modeFlags =
      h.flagCount === 2
        ? [`strict`, `freeze`]
        : Array.from({ length: h.flagCount }, (_, i) => `flag${i}`)
    const sharedStates = h.hasSharedStates ? [`queue`] : []
    try {
      const scaffold = renderGeneratorsScaffold({
        targetEntryPath: `/abs/dist/index.js`,
        combinatorsPath: `/abs/combinators.ts`,
        cartographyPath: `/abs/cartography.ts`,
        apis,
        modeFlags,
        declaredStates: [`state-0`],
        metamorphicFamilies: [`round-trip-baseline`],
      })
      const md = renderSurfaceMap({
        packageName: h.pkgName,
        entryPath: `/abs/dist/index.js`,
        publicApis: apis,
        modeFlags,
        clusters: [{ id: `cluster-1`, apis, sharedStates, weight: 10 }],
        crossBoundaryEdges: h.includeCrossEdge
          ? [
              {
                from: `api_0`,
                to: `ext_1`,
                weight: 4,
                reasons: [`shared-state`, `direct-call`],
                sharedStates: [`queue`],
              },
            ]
          : [],
        redFlags: h.includeRedFlag
          ? [{ kind: `shift-in-loop`, location: `src/a.ts:12` }]
          : [],
      })
      const scaffoldOk =
        !scaffold.includes(`undefined`) &&
        scaffold.includes(`pathToFileURL`) &&
        scaffold.includes(`"/abs/combinators.ts"`) &&
        scaffold.includes(`"/abs/cartography.ts"`) &&
        scaffold.includes(`"/abs/dist/index.js"`) &&
        scaffold.includes(`export function buildCartographyPackage`) &&
        scaffold.includes(`export function buildDoeGrids`) &&
        !scaffold.includes(`process.exit(`) &&
        !scaffold.includes(`fc.pre`) &&
        // Every flag is covered: a full Gray-code hypercube up to 8 flags, a
        // pairwise covering array beyond (2^10 cells would be 1,024 runs).
        (h.flagCount === 0
          ? scaffold.includes(`hypercube: []`)
          : h.flagCount <= 8
            ? scaffold.includes(
                `grayCodeHypercube(${JSON.stringify(modeFlags)})`,
              )
            : scaffold.includes(
                `coveringArray2(${JSON.stringify(Object.fromEntries(modeFlags.map((f) => [f, [false, true]])))})`,
              ) && /import \{[^}]*\bcoveringArray2\b/.test(scaffold)) &&
        scaffold.includes(`declaredStates: ["state-0"]`) &&
        scaffold.includes(`enters: ["state-0"]`) &&
        scaffold.includes(`metamorphicFamilies: ["round-trip-baseline"]`) &&
        apis.every((a) => scaffold.includes(`"${a}"`))
      const mdOk =
        !md.includes(`undefined`) &&
        md.includes(h.pkgName) &&
        md.includes(`/abs/dist/index.js`) &&
        md.includes(`cluster-1`) &&
        apis.every((a) => md.includes(`\`${a}\``)) &&
        md.includes(`— shared state:`) === h.hasSharedStates &&
        (!h.hasSharedStates || md.includes(`— shared state: queue`)) &&
        md.includes(`## Cross-Boundary Coupling`) === h.includeCrossEdge &&
        md.includes(`shared-state+direct-call`) === h.includeCrossEdge &&
        md.includes(`## Static AST Red Flags`) === h.includeRedFlag &&
        md.includes(`shift-in-loop`) === h.includeRedFlag
      observe(`result`, { crashed: false, ok: scaffoldOk && mdOk })
    } catch {
      observe(`result`, { crashed: true, ok: false })
    }
  },
  check: (_h, trace, expected) => {
    const obs = readResult<{ crashed: boolean; ok: boolean }>(trace)
    return differs(`result`, `render-artifacts`, obs, expected) ?? pass
  },
  calibrations: [
    {
      name: `process-exit-in-scaffold-rejected`,
      history: { constructed: `with-cross-edge-and-flag` },
      law: `render-artifacts`,
      corrupt: () => replaceResult({ crashed: false, ok: false }),
    },
  ],
})
