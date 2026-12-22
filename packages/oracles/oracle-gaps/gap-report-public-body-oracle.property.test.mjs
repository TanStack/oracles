/**
 * This oracle owns the public inventory's connection to an implementation.
 * It maps and instruments the same source bytes, then checks the body's
 * finite choices and recorded hits in the coverage report.
 *
 * ```ts
 * mapPackage(annotated) // → a typed arrow keeps its public type and body
 * mapPackage(withBom) // → the same body, at its original source offset
 * mapPackage(unionReturn) // → methods from each immediate return variant
 * ```
 *
 * A type declaration describes a call but does not identify its body. A
 * byte-order mark is source text even though a compiler's file reader can
 * discard it. For every generated public surface, signatures keep their
 * declared choices, and implementations join the instrumented declaration
 * from the same file. This is the public inventory decision by Kyle Mathews
 * (GitHub KyleAMathews), 2026-12-21, and the History coverage contract in
 * docs/reference/gap-check-and-replay.md.
 *
 * The model reads a list of public names, types and declaration forms.
 * The renderer independently marks source positions. The driver compares
 * mapper positions with those marks and feeds actual instrumented sites
 * into the report. Aliases share a body; declaration-only return methods
 * remain unbound. Compiler display text is checked for these finite types.
 * Static initializer wrappers, local/imported value edges, cycles without
 * a body, accessors returning callables, inherited class expressions, and
 * shared union members vary separately from public type aliases.
 * A parenthesized class expression has no TypeScript-inferred class name;
 * its constructor return text is `(Anonymous class)`. Finite choices are sets; the comparison sorts them without constraining
 * the order contributed by separate overloads.
 * Recursive return expansion and runtime export selection are not judged.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import fc from 'fast-check'
import ts from 'typescript-for-tanstack-oracles'
import { differs, oracleProperty, pass } from '../src/index.js'
import { coverageFields, coverageReport } from './coverage-report.mjs'
import { mapPackage } from './map.mjs'
import { instrument } from './schemata.mjs'

const forms = [
  'function',
  'inferred',
  'inline',
  'alias',
  'declared',
  'paren',
  'as',
  'satisfies',
  'non-null',
  'identifier',
  'imported',
  'cycle',
  'unresolved',
  'constructor',
  'getter',
  'getter-inferred',
  'setter',
  'derived',
  'class-expression',
  'class-expression-wrapped',
  'class-expression-explicit',
  'abstract-alias',
]
const arbitrary = fc.record({
  names: fc.uniqueArray(fc.constantFrom('read', 'open', 'close'), {
    minLength: 1,
    maxLength: 3,
  }),
  form: fc.constantFrom(...forms),
  bom: fc.boolean(),
  aliases: fc.boolean(),
  union: fc.boolean(),
})

function render({ names, form, bom, aliases, union }) {
  let text = bom ? '\uFEFF' : ''
  const marks = new Map()
  let inner = ''
  const append = (prefix, label, body) => {
    text += prefix
    marks.set('entry.ts:' + text.length, label)
    text += body + '\n'
  }
  text += 'type Handler = (value: boolean) => boolean;\n'
  for (const name of names) {
    if (form === 'abstract-alias') {
      text += `abstract class ${name}Base { constructor(value: boolean) {} } export const ${name} = ${name}Base;\n`
    } else if (['getter', 'getter-inferred', 'setter'].includes(form)) {
      text += `export const ${name} = { `
      marks.set('entry.ts:' + text.length, name + '.accessor')
      if (form === 'setter') text += 'set run(value: Handler) {} };\n'
      else {
        text += `get run()${form === 'getter' ? ': Handler' : ''} { return `
        marks.set('entry.ts:' + text.length, name)
        text += '(value: boolean) => value } };\n'
      }
    } else if (
      [
        'derived',
        'class-expression',
        'class-expression-wrapped',
        'class-expression-explicit',
      ].includes(form)
    ) {
      text += `class ${name}Base { `
      append('', name + '.base', 'constructor(value: boolean) {} }')
      text +=
        form === 'derived'
          ? `export class ${name} extends ${name}Base {}`
          : `export const ${name} = ${form === 'class-expression-wrapped' ? '(' : ''}class extends ${name}Base { `
      if (form === 'class-expression-explicit')
        append('', name, 'constructor(value: boolean) { super(value) }')
      if (form !== 'derived')
        text += `}${form === 'class-expression-wrapped' ? ')' : ''};`
      text += '\n'
    } else if (form === 'constructor') {
      text += `export class ${name} { constructor(value: true); constructor(value: false); `
      append('', name, 'constructor(value: boolean) {} }')
    } else if (form === 'unresolved') {
      text += `export const ${name}: Handler = missing${name};\n`
    } else if (form === 'cycle') {
      text += `const ${name}Left: Handler = ${name}Right; const ${name}Right: Handler = ${name}Left; const ${name}: Handler = ${name}Left; export {${name}};\n`
    } else if (form === 'identifier' || form === 'imported') {
      const prefix = `const ${name}Local = `
      const body = '(value: boolean) => value;\n'
      if (form === 'identifier') append(prefix, name, body)
      else {
        inner += 'export ' + prefix
        marks.set('inner.ts:' + inner.length, name)
        inner += body
        text += `import {${name}Local} from './inner';\n`
      }
      text += `export const ${name}: Handler = ${name}Local;\n`
    } else if (['paren', 'as', 'satisfies', 'non-null'].includes(form)) {
      append(
        `export const ${name}: Handler = (`,
        name,
        '(value: boolean) => value' +
          {
            paren: ');',
            as: ') as Handler;',
            satisfies: ') satisfies Handler;',
            'non-null': ')!;',
          }[form],
      )
    } else if (form === 'function' || form === 'declared')
      append(
        '',
        name,
        `export ${form === 'declared' ? 'declare ' : ''}function ${name}(value: boolean): boolean${form === 'declared' ? ';' : ' { return value }'}`,
      )
    else
      append(
        `export const ${name}${form === 'inline' ? ': (value: boolean) => boolean' : form === 'alias' ? ': Handler' : ''} = `,
        name,
        '(value: boolean) => value;',
      )
    if (aliases) text += `export { ${name} as ${name}Alias };\n`
  }
  if (union) {
    append('', 'choose', 'export declare function choose(): { kind: "a";')
    append('', 'choose.a', 'a(): void; } | { kind: "b";')
    append('', 'choose.b', 'b(): void; };')
    text +=
      'interface Shared { same(): void }\nexport declare function shared(): Shared | (Shared & { tag: "b" });\n'
  }
  return { text, inner, marks }
}

const model = ({ names, form, aliases, union }) => {
  const accessor = ['getter', 'getter-inferred', 'setter'].includes(form)
  const inherited = [
    'derived',
    'class-expression',
    'class-expression-wrapped',
  ].includes(form)
  const implementation =
    !['declared', 'cycle', 'unresolved', 'getter', 'setter'].includes(form) &&
    !inherited
  const rows =
    form === 'abstract-alias'
      ? []
      : form === 'constructor'
        ? names.flatMap((name) =>
            [name, ...(aliases ? [name + 'Alias'] : [])].flatMap((publicName) =>
              ['true', 'false'].map((type) => [
                publicName,
                name,
                true,
                `(value: ${type}): ${name}`,
                [type],
                name,
                ['false', 'true'],
                1,
              ]),
            ),
          )
        : inherited || form === 'class-expression-explicit'
          ? names.flatMap((name) =>
              [name, ...(aliases ? [name + 'Alias'] : [])].map((publicName) => [
                publicName,
                implementation ? name : null,
                implementation,
                `(value: boolean): ${form === 'class-expression-wrapped' ? '(Anonymous class)' : name}`,
                ['boolean'],
                form === 'class-expression-wrapped'
                  ? '(Anonymous class)'
                  : name,
                implementation ? ['false', 'true'] : [],
                implementation ? 1 : null,
              ]),
            )
          : names.flatMap((name) =>
              [name, ...(aliases ? [name + 'Alias'] : [])].map((publicName) => [
                publicName + (accessor ? '.run' : ''),
                implementation ? name : null,
                implementation,
                '(value: boolean): boolean',
                ['boolean'],
                'boolean',
                implementation ? ['false', 'true'] : [],
                implementation ? 1 : null,
              ]),
            )
  if (union)
    rows.push(
      [
        'choose',
        null,
        false,
        '(): { kind: "a"; a(): void; } | { kind: "b"; b(): void; }',
        [],
        '{ kind: "a"; a(): void; } | { kind: "b"; b(): void; }',
        [],
        null,
      ],
      ['choose().a', null, false, '(): void', [], 'void', [], null],
      ['choose().b', null, false, '(): void', [], 'void', [], null],
      [
        'shared',
        null,
        false,
        '(): Shared | (Shared & { tag: "b"; })',
        [],
        'Shared | (Shared & { tag: "b"; })',
        [],
        null,
      ],
      ['shared().same', null, false, '(): void', [], 'void', [], null],
    )
  return rows.sort()
}

function driver(plan, observe) {
  const pkg = mkdtempSync(join(tmpdir(), 'oracle-public-body-'))
  try {
    const { text, inner, marks } = render(plan)
    writeFileSync(join(pkg, 'package.json'), '{"exports":"./entry.ts"}')
    writeFileSync(
      join(pkg, 'tsconfig.json'),
      '{"compilerOptions":{"noLib":true}}',
    )
    const file = join(pkg, 'entry.ts')
    writeFileSync(file, text)
    if (inner) writeFileSync(join(pkg, 'inner.ts'), inner)
    const inventory = mapPackage(pkg)
    const sites = []
    instrument(ts, file, readFileSync(file, 'utf8'), 'entry.ts', 0, sites)
    if (inner)
      instrument(ts, join(pkg, 'inner.ts'), inner, 'inner.ts', 0, sites)
    const fields = coverageFields(inventory, sites)
    const rows = new Map([
      [
        'test',
        {
          coverage: {
            histories: 1,
            loaded: ['entry.ts', ...(inner ? ['inner.ts'] : [])],
            events: sites.map((s) => ({
              kind: 'entry',
              body: `${s.file}:${s.start}`,
              phase: 'action',
              hits: 1,
            })),
          },
        },
      ],
    ])
    const report = coverageReport({
      inventory,
      sites,
      fields,
      rows,
      leftOut: new Set(),
    })
    observe(
      'inventory',
      report.entries[0].operations
        .map((op) => {
          const body = report.bodies.find((b) => b.id === op.body)
          return [
            op.name,
            op.body ? (marks.get(body.id) ?? 'wrong offset') : null,
            op.implementation,
            op.signature,
            op.parameters.map((p) => p.type),
            op.returns,
            body?.fields[0]?.values.toSorted() ?? [],
            body?.phases.action ?? null,
          ]
        })
        .sort(),
    )
  } catch (error) {
    observe('inventory', { error: error.name, message: error.message })
  } finally {
    rmSync(pkg, { recursive: true, force: true })
  }
}

oracleProperty({
  id: 'oracle-gaps.public-body',
  owns: [
    'oracle-gaps/map-types.mjs#describeEntry',
    'oracle-gaps/map.mjs#mapPackage',
    'oracle-gaps/map.mjs#mapPackageSteps',
    'oracle-gaps/coverage-report.mjs',
  ],
  law: {
    statement:
      'For every generated public surface, callable signatures preserve their declared input choices and implementations join the instrumented body from the same original source.',
    authority:
      'Decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-21, public inventory for oracle construction; docs/reference/gap-check-and-replay.md, History coverage.',
    limits:
      'Finite Boolean signatures, aliases and immediate discriminated-union return methods in source modules. No runtime dispatch or recursive type expansion.',
  },
  histories: {
    arbitrary,
    runs: 25,
    fixedSeeds: [20261221],
    bases: 1,
    states: [...forms, 'BOM', 'union'],
    constructed: [
      ...forms.map((form) => ({
        name: form,
        enters: [form],
        build: (h) => ({ ...h, form, bom: false, union: false }),
      })),
      {
        name: 'BOM',
        enters: ['BOM'],
        build: (h) => ({ ...h, bom: true, form: 'function', union: false }),
      },
      {
        name: 'union',
        enters: ['union'],
        build: (h) => ({ ...h, bom: false, form: 'function', union: true }),
      },
    ],
  },
  reached: (h) => [
    h.form,
    ...(h.bom ? ['BOM'] : []),
    ...(h.union ? ['union'] : []),
  ],
  model,
  driver,
  check: (_, trace, expected) =>
    differs('inventory', 'public bodies', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      name: 'lose a body',
      law: 'public bodies',
      history: { constructed: 'function' },
      corrupt: ([row]) => [
        { ...row, value: row.value.map((op) => [op[0], null, ...op.slice(2)]) },
      ],
    },
  ],
})
