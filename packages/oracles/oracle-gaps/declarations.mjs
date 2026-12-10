// Oracle files and their `owns` lists, read from a test file's text. This is
// the one definition that the gap check (`analyze` in analysis.mjs) and the
// lint rules of `@tanstack/eslint-plugin-oracles` (`oracle/owns` and
// `oracle/law-block`, through `@tanstack/oracles/declarations`) share
// (decision by Kyle Mathews (GitHub KyleAMathews), 2026-12-10: one source
// of truth, and an `owns` list in any standard JavaScript form).
//
// A test file is an oracle file when it calls `oracleProperty`, or passes
// an object with an `owns` property to a call outside an assertion's
// arguments (`isAssertion` below). The file is read, never run:
//
// - An expression's value is read through parentheses, `as`, `satisfies`,
//   `!`, and `<T>x`, and through each identifier that a `const` in scope
//   binds, to its initializer. A name that a `const` destructures has no
//   initializer of its own, so it is not read. Scope is block scope: the
//   nearest enclosing block, function, loop, catch clause, or switch that
//   binds the name decides, so a parameter or a `let` hides a `const` of the
//   same name. A constant whose value refers back to itself is not read.
// - An object's properties are its own and those of each object it spreads.
//   A key is `owns` when it is statically that string: an identifier, a
//   quoted string, the shorthand, or a computed key whose value is a string
//   literal; a computed key whose value is another literal, such as `[0]`,
//   is another key. A spread of a value that is not an object, or a
//   computed key whose value is not a literal, may carry `owns` unseen, so
//   the object is opaque: lint does not report it as missing `owns`, and the
//   gap check reads nothing from what it spreads, as for a wrapper's
//   parameter. Its own `owns` lists are still read. An object that several
//   spreads reach is read once, so each list counts once.
// - An `owns` value is a list: an array whose elements are strings, plain
//   template literals, or spreads of such lists. Any other value is a
//   problem, which refuses the gap check's run, because an entry it cannot
//   read would hide gaps. A list with no entries is empty, and an
//   `oracleProperty` call whose every `owns` list is empty names no code, so
//   lint reports it, as registration refuses it.
//
// Limits: a `var` declared in a nested block, an enum, a namespace, an
// `import x = require()`, and the name of a function or class expression
// are not bindings here. A key or entry built by an operator, such as
// `'ow' + 'ns'`, is not a literal. Every `owns` property of an object is
// read, even one that a later property overrides.
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'

// The assertion libraries' names: Vitest's `expect`, `assert`, `chai`,
// `expectTypeOf`, and `assertType`, which Node's `assert` and `chai` share.
const assertionNames = new Set([
  `assert`,
  `assertType`,
  `chai`,
  `expect`,
  `expectTypeOf`,
])

// Node's assertion modules. Every binding that a file imports from one of
// them, named, default, or namespace, is an assertion.
const assertionModules = new Set([
  `assert`,
  `assert/strict`,
  `node:assert`,
  `node:assert/strict`,
])

const LIST_PROBLEM = `its owns list is not a literal list, so the gap report cannot read what it owns`

/**
 * The local names that a file gives the assertion libraries: their own
 * names, any name that an import gives one of them, as `import { expect
 * as check }` does, and every binding imported from Node's `assert`.
 */
function assertionBindings(ts, file) {
  const names = new Set(assertionNames)
  for (const statement of file.statements) {
    const clause = ts.isImportDeclaration(statement)
      ? statement.importClause
      : undefined
    if (clause === undefined) continue
    const fromNodeAssert = assertionModules.has(statement.moduleSpecifier.text)
    if (fromNodeAssert && clause.name) names.add(clause.name.text)
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) {
      if (fromNodeAssert) names.add(bindings.name.text)
    } else
      for (const element of bindings?.elements ?? [])
        if (
          fromNodeAssert ||
          assertionNames.has((element.propertyName ?? element.name).text)
        )
          names.add(element.name.text)
  }
  return names
}

/**
 * Whether a call is an assertion: a call of an assertion library, or a
 * call through one, such as `expect(x).toEqual(y)`, `expect(x)['toEqual'](y)`,
 * `assert.deepEqual(x, y)`, or `chai.expect(x).to.deep.equal(y)`.
 */
function isAssertion(ts, call, names) {
  let callee = call.expression
  while (
    ts.isPropertyAccessExpression(callee) ||
    ts.isElementAccessExpression(callee) ||
    ts.isCallExpression(callee)
  )
    callee = callee.expression
  return ts.isIdentifier(callee) && names.has(callee.text)
}

/** The names a binding declares: an identifier, or each name of a pattern. */
const bindingNames = (ts, name) =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : bindingNames(ts, element.name),
      )

// A binding that is not a `const` with a value, such as a parameter.
const OTHER = `other`

/**
 * How a variable declaration list binds `name`: its declaration when it is
 * a `const` that gives the name itself a value, `OTHER` for any other
 * binding (a `let`, or a name that a pattern destructures), or undefined.
 */
function boundBy(ts, list, name) {
  const declaration = list.declarations.find((d) =>
    bindingNames(ts, d.name).includes(name),
  )
  if (declaration === undefined) return undefined
  return list.flags & ts.NodeFlags.Const &&
    declaration.initializer &&
    ts.isIdentifier(declaration.name)
    ? declaration
    : OTHER
}

/**
 * How a statement list binds `name`, as `boundBy` answers. An import binds
 * only at the top of a module, where no `const` may share its name, so an
 * imported name reads as one that nothing binds.
 */
function boundIn(ts, statements, name) {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      const bound = boundBy(ts, statement.declarationList, name)
      if (bound !== undefined) return bound
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name?.text === name
    )
      return OTHER
  }
  return undefined
}

/** How one scope binds `name`, as `boundBy` answers. */
function boundInScope(ts, scope, name) {
  if (ts.isSourceFile(scope) || ts.isBlock(scope))
    return boundIn(ts, scope.statements, name)
  // Every clause of a switch shares one scope.
  if (ts.isCaseBlock(scope))
    return boundIn(
      ts,
      scope.clauses.flatMap((clause) => clause.statements),
      name,
    )
  if (ts.isFunctionLike(scope))
    return scope.parameters.some((parameter) =>
      bindingNames(ts, parameter.name).includes(name),
    )
      ? OTHER
      : undefined
  if (
    (ts.isForStatement(scope) ||
      ts.isForOfStatement(scope) ||
      ts.isForInStatement(scope)) &&
    scope.initializer !== undefined &&
    ts.isVariableDeclarationList(scope.initializer)
  )
    return boundBy(ts, scope.initializer, name)
  if (ts.isCatchClause(scope) && scope.variableDeclaration)
    return bindingNames(ts, scope.variableDeclaration.name).includes(name)
      ? OTHER
      : undefined
  return undefined
}

/** The `const` declaration with a value that an identifier names, or undefined. */
function constOf(ts, identifier) {
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    const bound = boundInScope(ts, scope, identifier.text)
    if (bound !== undefined) return bound === OTHER ? undefined : bound
  }
  return undefined
}

/**
 * An expression's value as the file writes it, and the constants followed
 * to reach it. A constant already on `path` is not followed again, so a
 * constant that refers back to itself reads as its identifier.
 */
function valueOf(ts, node, path) {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    node = node.expression
  const declaration = ts.isIdentifier(node) ? constOf(ts, node) : undefined
  return declaration === undefined || path.has(declaration)
    ? { node, path }
    : valueOf(ts, declaration.initializer, new Set(path).add(declaration))
}

/** Whether a property's key is `owns`, another key, or unknown statically. */
function keyOf(ts, property, path) {
  const { name } = property
  const key = ts.isComputedPropertyName(name)
    ? valueOf(ts, name.expression, path).node
    : name
  if (ts.isComputedPropertyName(name) && !ts.isStringLiteralLike(key))
    return ts.isLiteralExpression(key) ||
      key.kind === ts.SyntaxKind.TrueKeyword ||
      key.kind === ts.SyntaxKind.FalseKeyword ||
      key.kind === ts.SyntaxKind.NullKeyword
      ? `other`
      : `unknown`
  return key.text === `owns` ? `owns` : `other`
}

/**
 * The `owns` properties of an object, through the objects it spreads, each
 * object once, with the constants followed to reach it, and whether the
 * object is opaque: it spreads a value that is not an object, or has a
 * computed key whose value is not a literal.
 */
function ownsOf(ts, object, path, found = { owns: [], seen: new Set() }) {
  found.seen.add(object)
  for (const property of object.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spread = valueOf(ts, property.expression, path)
      if (!ts.isObjectLiteralExpression(spread.node)) found.opaque = true
      // An object that another spread already reached adds nothing new.
      else if (!found.seen.has(spread.node))
        ownsOf(ts, spread.node, spread.path, found)
    } else {
      const key = keyOf(ts, property, path)
      if (key === `owns`) found.owns.push({ property, path })
      else if (key === `unknown`) found.opaque = true
    }
  }
  return found
}

/**
 * Reads one `owns` list's entries into `result`, or records its problem.
 * Returns whether the list reads as a list with no entries: a value that is
 * no list returns nothing, so it reads as not empty.
 */
function readList(ts, file, expression, path, result) {
  const list = valueOf(ts, expression, path)
  if (!ts.isArrayLiteralExpression(list.node)) {
    result.problem = LIST_PROBLEM
    return
  }
  let empty = true
  for (const element of list.node.elements)
    if (ts.isSpreadElement(element))
      empty = readList(ts, file, element.expression, list.path, result) && empty
    else {
      empty = false
      const entry = valueOf(ts, element, list.path).node
      if (ts.isStringLiteralLike(entry)) result.entries.push(entry.text)
      else
        result.problem = `its owns entry ${element.getText(file)} is not a literal string`
    }
  return empty
}

/** The list a property gives as its value: a method or accessor gives itself. */
const listOf = (ts, property) =>
  ts.isPropertyAssignment(property)
    ? property.initializer
    : ts.isShorthandPropertyAssignment(property)
      ? property.name
      : property

/**
 * A test file's declarations: whether it is an oracle file, the union of
 * its `owns` entries, the last problem found in a list, and each
 * `oracleProperty` call, with its start and end and its `list`: whether its
 * options name `owns` (`named`), name only lists with no entries in an
 * object that is not opaque (`empty`), show that they do not name it
 * (`missing`: no argument, or an object that is not opaque and has no
 * `owns`), or cannot be read (`unknown`). The field is not named `owns`, so
 * that a test that compares a call's record does not pass an `owns` key to
 * a call. `file` is a TypeScript source file with parent nodes.
 */
export function readDeclarations(ts, file) {
  const calls = []
  const result = { oracleFile: false, entries: [], calls }
  const assertions = assertionBindings(ts, file)
  // `compared` is true inside an assertion's arguments.
  const visit = (node, compared) => {
    if (ts.isCallExpression(node)) {
      const property =
        ts.isIdentifier(node.expression) &&
        node.expression.text === `oracleProperty`
      if (property) result.oracleFile = true
      compared ||= isAssertion(ts, node, assertions)
      const objects = node.arguments.map((argument) => {
        const value = valueOf(ts, argument, new Set())
        return ts.isObjectLiteralExpression(value.node)
          ? ownsOf(ts, value.node, value.path)
          : undefined
      })
      // For each object, whether each of its owns lists reads as empty. A
      // list inside an assertion's arguments is data: it is read aside.
      const into = compared ? { entries: [] } : result
      const empties = objects.map((found) =>
        (found?.owns ?? []).map(({ property: owned, path }) =>
          readList(ts, file, listOf(ts, owned), path, into),
        ),
      )
      if (!compared && empties.some((lists) => lists.length))
        result.oracleFile = true
      if (property) {
        const [options] = objects
        calls.push({
          start: node.getStart(file),
          end: node.end,
          list:
            node.arguments.length === 0
              ? `missing`
              : options?.owns.length
                ? empties[0].every(Boolean) && !options.opaque
                  ? `empty`
                  : `named`
                : options && !options.opaque
                  ? `missing`
                  : `unknown`,
        })
      }
    }
    ts.forEachChild(node, (child) => visit(child, compared))
  }
  visit(file, false)
  return result
}

/**
 * The TypeScript the CLI and the lint rules read with: the compiler and
 * standard libraries copied into dist by the build, without executable
 * metadata or a runtime dependency. An unbuilt source checkout uses the
 * development alias. Neither path resolves the target package's TypeScript.
 * check.mjs refuses a copy with no compiler API before starting the
 * analysis worker.
 */
export const cliTypeScript = () =>
  createRequire(import.meta.url)(
    existsSync(
      new URL(`../dist/typescript/lib/typescript.cjs`, import.meta.url),
    )
      ? `../dist/typescript/lib/typescript.cjs`
      : `typescript-for-tanstack-oracles`,
  )

let typescript
let last

/**
 * `readDeclarations` for a file's path and text, parsed with `ts`, the CLI's
 * TypeScript (`cliTypeScript`) unless another is given. The lint rules and
 * the gap check call this. The two lint rules read each file one after the
 * other, so the last reading is kept: the same path and text, read with the
 * same TypeScript, parse once.
 */
export function declarationsOf(
  path,
  text,
  ts = (typescript ??= cliTypeScript()),
) {
  if (last?.path !== path || last.text !== text || last.ts !== ts)
    last = {
      path,
      text,
      ts,
      declared: readDeclarations(
        ts,
        ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true),
      ),
    }
  return last.declared
}
