/**
 * This oracle owns the callable inventory at a public entry. It checks the
 * routes, source sites and input choices returned by describeEntry in
 * oracle-gaps/map-types.mjs before anyone writes a driver.
 *
 * ```ts
 * describeEntry(ts, program, twoClasses) // → A.get and B.get each have an enabled option
 * describeEntry(ts, program, barrel) // → a renamed value keeps its implementation site
 * describeEntry(ts, program, overloads) // → two public signatures can designate one body
 * ```
 *
 * Why keep two identical option lists? Calling A.get with a true flag
 * tells us nothing about B.get. Conversely a barrel can give A a second
 * spelling without creating a second body. A declaration alone supplies
 * a choice but cannot prove a body executed.
 *
 * For every entry in the finite grammar, each public callable and its
 * shallow input choices keep their own route, signature and source site.
 * Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, public
 * inventory for oracle construction. Choices belonging to different arms
 * of a union stay together with the discriminator that admits them.
 * Kyle Mathews (GitHub KyleAMathews), 2026-12-21, also approved
 * "no extra counted mapper work (`work.ratio: 1`)". The gap check compares
 * instrumented work with the unchanged implementation on the same test.
 *
 * The complete signature, parameter types and return type of every
 * operation are compared as type tokens; whitespace is presentation.
 * The input table specifies the routes. A renderer builds TypeScript
 * sources with position markers for the driver. The model needs only the
 * names, option policy and expected public interface. The driver replaces
 * offsets with their marker labels so whitespace and declaration order
 * are free. Reach counts the actual signatures observed.
 *
 * The fixtures exercise ordinary TypeScript callables, declared overloads,
 * one level of returned methods, and JavaScript CommonJS assignments.
 * They do not test runtime dispatch, package resolution or display spelling
 * of recursively expanded types.
 */
import { basename } from 'node:path'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import { describeEntry } from './map-types.mjs'

// Cross a renamed option with both write policies. Declaration order
// changes the offsets, while the publicly callable paths stay the same.
const histories = [false, true].flatMap((exact) =>
  [`enabled`, `active`].map((flag) => ({ exact, flag })),
)

function sources({ exact, flag }) {
  const receivers = [`A`, `B`].map(
    (name) => `
    /*${name}*/export class ${name} {
      /*${name}.get*/get(o: { ${flag}?: boolean }) {}
      private hidden() {}
      protected child() {}
      #internal() {}
    }`,
  )
  return {
    '/entry.ts': `
      ${(exact ? receivers : receivers.reverse()).join(`\n`)}
      export { A as Alias }
      export type { B as TypeOnly }
      export class C extends B {
        /*ctor*/constructor() { super() }
        /*static*/static build() {}
      }
      export function pick(x: 1 | 2): string
      export function pick(x: false): number
      /*pick*/export function pick(x: unknown) { throw x }
      /*launch*/export function launch(o: { mode: 'on', ${flag}: true } | { mode: 'off', ${flag}: false }) {}
      export const make = /*make*/(done?: (x: number) => void) => ({
        /*stop*/stop() {},
      })
      /*declared*/export declare function ambient(...args: string[]): void
      export const data = 42
      export enum Toggle { Off=0, On=1 }
      export enum Side { Left='l', Right='r' }
      /*toggle*/export function set(toggle: Toggle, side: Side, defaulted: number = 0) {}
      /*merged*/export class Merged {}
      export namespace Merged { export const mode = 42 }
      export type Marker = () => void
      export declare const unknown: any
      export class Private { private constructor(){} }
      export abstract class Abstract {}
      /*derived*/export class Derived extends C {}
      /*listen*/export function listen(o: { ready?: (x: string) => void }) {return /*dispose*/()=>{}}
      /*mapping*/export function mapped(x: {[K in 'mode']: boolean}) {}
      export namespace Tools { /*open*/export function open() {} }
      export * as First from './lib'
      export * as Second from './lib'
      export { missing } from './absent'
      throw new Error('never import')
    `,
    '/standard.d.ts': `/// <reference no-default-lib="true"/>
      interface String { trim(): string }
      interface Number { toFixed(): string }
      interface Array<T> { [index: number]: T; length: number }
      interface IArguments { [index: number]: any; length: number }`,
    '/lib.ts': `export * as self from './lib'
      /*read*/export function read() {}`,
    '/variadic.cjs': `exports.readAll = /*arguments*/function () { return arguments }`,
    '/legacy.cjs': `module.exports = /*legacy*/() => 1`,
    '/script.ts': `const unexported = 42`,
  }
}

// Each row names the public path, calling form, body marker (or declaration
// marker with no body), overload, and input paths relative to the argument.
const model = ({ exact, flag }) => {
  const values = exact ? [`false`, `true`] : [`false`, `true`, `undefined`]
  const get = (owner, site) => [
    `${owner}.get`,
    `method`,
    site,
    true,
    0,
    [[`o`, false, false, [], [[[flag], 0, true, values, []]]]],
  ]
  const choice = (field, variant, ...values) => [
    [field],
    variant,
    false,
    values,
    [],
  ]
  const required = (name, ...cases) => [[name, false, false, [], cases]]
  const pick = (i, ...values) => [
    `pick`,
    `function`,
    `pick`,
    true,
    i,
    required(`x`, [[], 0, false, values, []]),
  ]
  const rows = [
    [`A`, `constructor`, `A`, false, 0, []],
    get(`A`, `A.get`),
    [`B`, `constructor`, `B`, false, 0, []],
    get(`B`, `B.get`),
    [`Alias`, `constructor`, `A`, false, 0, []],
    get(`Alias`, `A.get`),
    [`C`, `constructor`, `ctor`, true, 0, []],
    get(`C`, `B.get`),
    [`C.build`, `static`, `static`, true, 0, []],
    [`Merged`, `constructor`, `merged`, false, 0, []],
    [
      `set`,
      `function`,
      `toggle`,
      true,
      0,
      [
        ...required(`toggle`, [[], 0, false, [`0`, `1`], []]),
        ...required(`side`, [[], 0, false, [`"l"`, `"r"`], []]),
        [`defaulted`, true, false, [], []],
      ],
    ],
    [`Derived`, `constructor`, `derived`, false, 0, []],
    get(`Derived`, `B.get`),
    [`Derived.build`, `static`, `static`, true, 0, []],
    [
      `listen`,
      `function`,
      `listen`,
      true,
      0,
      required(`o`, [[`ready`], 0, true, [], [`(x: string): void`]]),
    ],
    [`listen()`, `returned`, `dispose`, true, 0, []],
    [
      `mapped`,
      `function`,
      `mapping`,
      true,
      0,
      required(`x`, choice(`mode`, 0, `false`, `true`)),
    ],
    [`Tools.open`, `function`, `open`, true, 0, []],
    [`First.read`, `function`, `read`, true, 0, []],
    [`Second.read`, `function`, `read`, true, 0, []],
    pick(0, `1`, `2`),
    pick(1, `false`),
    [
      `launch`,
      `function`,
      `launch`,
      true,
      0,
      required(
        `o`,
        choice(`mode`, 0, `"on"`),
        choice(flag, 0, `true`),
        choice(`mode`, 1, `"off"`),
        choice(flag, 1, `false`),
      ),
    ],
    [
      `make`,
      `function`,
      `make`,
      true,
      0,
      [[`done`, true, false, [`(x: number): void`], []]],
    ],
    [`make().stop`, `returned`, `stop`, true, 0, []],
    [
      `ambient`,
      `function`,
      `declared`,
      false,
      0,
      [[`args`, false, true, [], []]],
    ],
    [`default`, `function`, `legacy`, true, 0, []],
    [
      `readAll`,
      `function`,
      `arguments`,
      true,
      0,
      [[`args`, false, true, [], []]],
    ],
  ].sort()
  // These type descriptions come from the fixture's declared public surface,
  // not the mapper. Whitespace is presentation; every type token is checked.
  const option = `{ ${flag}?: boolean${exact ? '' : ' | undefined'}; }`
  const union = `{ mode: "on"; ${flag}: true; } | { mode: "off"; ${flag}: false; }`
  const ready = `{ ready?: ${exact ? '(x: string) => void' : '((x: string) => void) | undefined'}; }`
  const typeRow = (name, signature, types, returns) => [
    name,
    compact(signature),
    types.map(compact),
    compact(returns),
  ]
  const metadata = rows
    .map(([name, kind, marker, , overload]) => {
      if (kind === `constructor`) {
        const type = name === `Alias` ? `A` : name
        return typeRow(name, `(): ${type}`, [], type)
      }
      if (marker === `A.get` || marker === `B.get`)
        return typeRow(name, `(o: ${option}): void`, [option], `void`)
      const specs = {
        static: [`(): void`, [], `void`],
        toggle: [
          `(toggle: Toggle, side: Side, defaulted?: number): void`,
          [`Toggle`, `Side`, `number`],
          `void`,
        ],
        launch: [`(o: ${union}): void`, [union], `void`],
        make: [
          `(done?: ((x: number) => void) | undefined): { stop(): void; }`,
          [`((x: number) => void) | undefined`],
          `{ stop(): void; }`,
        ],
        stop: [`(): void`, [], `void`],
        declared: [`(...args: string[]): void`, [`string[]`], `void`],
        legacy: [`(): number`, [], `number`],
        arguments: [`(...args: any[]): IArguments`, [`any[]`], `IArguments`],
        listen: [`(o: ${ready}): () => void`, [ready], `() => void`],
        dispose: [`(): void`, [], `void`],
        mapping: [
          `(x: { mode: boolean; }): void`,
          [`{ mode: boolean; }`],
          `void`,
        ],
        open: [`(): void`, [], `void`],
        read: [`(): void`, [], `void`],
        pick:
          overload === 0
            ? [`(x: 1 | 2): string`, [`1 | 2`], `string`]
            : [`(x: false): number`, [`false`], `number`],
      }
      return typeRow(name, ...specs[marker])
    })
    .sort()
  return {
    rows,
    metadata,
    issues: [
      `First.self: circular namespace`,
      `No static module exports`,
      `Second.self: circular namespace`,
      `missing: unresolved export`,
      `unknown: unbounded type`,
    ],
    picks: [
      [`(x: 1 | 2): string`, `1 | 2`, `string`],
      [`(x: false): number`, `false`, `number`],
    ],
  }
}

function driver(history, observe) {
  const files = sources(history)
  const options = {
    noLib: true,
    types: [],
    allowJs: true,
    strict: true,
    exactOptionalPropertyTypes: history.exact,
    target: ts.ScriptTarget.Latest,
  }
  const program = ts.createProgram(Object.keys(files), options, {
    ...ts.createCompilerHost(options),
    fileExists: (file) => Object.hasOwn(files, file),
    getSourceFile: (file) =>
      Object.hasOwn(files, file)
        ? ts.createSourceFile(file, files[file], options.target, true)
        : undefined,
  })
  const rows = [],
    issues = [],
    picks = [],
    metadata = []
  try {
    for (const file of program.getSourceFiles()) {
      if (file.fileName === `/lib.ts` || file.fileName === `/standard.d.ts`)
        continue
      const { operations, diagnostics } = describeEntry(ts, program, file)
      issues.push(...diagnostics)
      for (const item of operations) {
        if (item.name === `pick`)
          picks.push([item.signature, item.parameters[0].type, item.returns])
        const { name, kind, start, implementation, overload, parameters } = item
        metadata.push([
          name,
          compact(item.signature),
          parameters.map((p) => compact(p.type)),
          compact(item.returns),
        ])
        const marker = files[`/${basename(item.file)}`]
          .slice(0, start)
          .match(/\/\*([^*]+)\*\/$/u)?.[1]
        rows.push([
          name,
          kind,
          marker,
          implementation,
          overload,
          parameters.map((p) => [
            p.name,
            p.optional,
            p.rest,
            p.callbacks,
            p.cases.map((c) => [
              c.path,
              c.variant,
              c.optional,
              c.values,
              c.callbacks,
            ]),
          ]),
        ])
        if (kind) observe(`reach`, kind)
      }
      if (file.fileName === `/script.ts` && diagnostics.length)
        observe(`reach`, `unresolved`)
    }
  } catch (error) {
    observe(`operations`, { error: error.name })
    return
  }
  observe(`operations`, {
    rows: rows.sort(),
    metadata: metadata.sort(),
    issues: issues.sort(),
    picks,
  })
}

const compact = (text) => text.replace(/\s+/g, '')
const law = `public input occurrences`
oracleProperty({
  owns: [`oracle-gaps/map-types.mjs`],
  work: { ratio: 1 },
  id: `oracle-gaps.map-types`,
  law: {
    statement: `For every generated module, its callable inventory preserves the public paths, overloads and the shallow choices belonging to each input, with a body location only for an implementation.`,
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, independent public inventory for oracle construction; no extra counted mapper work (`work.ratio: 1`).',
    limits: `In-memory source modules with one level of options, constructors, inherited and returned methods, overloads, aliases, callbacks and plain CommonJS. No runtime imports or package lookup.`,
  },
  histories: {
    enumerated: histories,
    states: [
      `function`,
      `method`,
      `constructor`,
      `returned`,
      `static`,
      `unresolved`,
    ],
  },
  label: ({ flag, exact }) => `${flag}, exact optional properties ${exact}`,
  model,
  driver,
  check: (_, trace, expected) =>
    differs(`operations`, law, trace.at(-1)?.value, expected) ?? pass,
  calibrations: [
    {
      name: `wrong returned-callable type`,
      history: { enumerated: 0 },
      law,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `operations`
            ? {
                ...row,
                value: {
                  ...row.value,
                  metadata: row.value.metadata.map((entry) =>
                    entry[0] === `listen()`
                      ? [...entry.slice(0, 3), `number`]
                      : entry,
                  ),
                },
              }
            : row,
        ),
    },
    {
      name: `loses the second receiver`,
      history: { enumerated: 0 },
      law,
      corrupt: (trace) =>
        trace.map((row) =>
          row.checkpoint === `operations`
            ? {
                ...row,
                value: {
                  ...row.value,
                  rows: row.value.rows.filter(([name]) => name !== `B.get`),
                },
              }
            : row,
        ),
    },
  ],
})
