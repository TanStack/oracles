import { nativeSourceOf } from './native-source.mjs'
// Mutant switching: compile every mutant of a source file into one copy.
//
// Each mutation site becomes a call into `globalThis.__oracleGaps`, which the
// test setup defines. The call evaluates the original expression unless its
// mutant is the active one, and it records that the current test reached the
// site. One instrumented copy therefore serves every mutant run: switching
// mutants changes a number, not the source, and nothing is written to disk.
//
// Operators, in the order the sites are numbered:
// - `binary-swap`: `===`↔`!==`, `<`↔`<=`, `>`↔`>=`, `&&`↔`||`, `??`→`&&`.
//   Emit only edits that remain syntactically valid: an unparenthesized ??
//   chain cannot mix with &&. Evidence (`evidenceOf`) marks two cases: `dead code`
//   when no input distinguishes the mutant (a repeated local whose edited
//   region keeps the same result, or a pure condition whose ternary or `if` has identical
//   branches), and the hint `boundary: -0` on an ordering swap whose branches
//   are its two operands and whose tie can be zero (never a skip).
// - `drop-not`: `!x` → `x`, with the same evidence as a binary swap.
// - `bool-flip`: a boolean literal `true` ↔ `false` (not a literal type).
// - `arithmetic-swap`: `+` ↔ `-` where one operand is a numeric literal
//   (so `count + 1`, not string concatenation of two values).
// - `field-drop`: a property of an object literal is left out, and its value
//   is not evaluated. Not a spread, method, or accessor, not `__proto__`,
//   and not a destructuring pattern.
// - `value-undefined`: a call whose value is used → `undefined`, and the
//   call does not run. Not a call statement (`delete-call`), and not a
//   callee or the object of a property or element access, where
//   `undefined` would only throw.
// - `if-true` / `if-false`: force an `if` condition.
// - `loop-false`: force the condition of a `for`, `while`, or `do` loop to
//   `false` (a `for` with no condition, `for...of`, and `for...in` have none).
// - `delete-call`: skip a call statement (`switch || call()`).
// - `return-undefined`: a returned expression is evaluated, and `undefined`
//   is returned in its place. A returned call or `import()` is a site too:
//   a test that checks only a call's effect kills `value-undefined`, never
//   this. Not `return undefined` or `return void x`, which already return
//   `undefined` after the same evaluation. A type never removes a site.
// - `optional-chain`: `a?.b` → `a.b` and `a?.[k]` → `a[k]`, which throw where
//   `a` is nullish (an optional call `f?.()` is no site).
//
// No site lies in a derived constructor's super region (see `superGuarded`).
// Types never skip a site or mark it dead (maintainer decision, 2026-11-11).
// A site that no input of its parameters' annotations distinguishes carries
// `outside`, the input class outside them that does (see `outsideOf`), and
// its survivor is reported as `outside-annotation`.
//
// In a Svelte module (`.svelte.ts` or `.svelte.js`), a rune call that Svelte
// allows in one place only (`$state`, `$derived`, `$effect`, `$props`,
// `$bindable`, `$inspect`, and their `.raw`, `.by`, `.pre`, `.id`, and
// `.trace` forms) is no site for `value-undefined` or `delete-call`: either
// would move the rune out of its place, and the module would no longer
// compile (`state_invalid_placement`). The code in its arguments is mutated
// as usual. Elsewhere a `$` name is an ordinary name.
//
// Comparisons and `!` go through helpers that evaluate each operand once.
// Logical swaps mean literal token edits, including changes to precedence.
// `&&` and `||` regions share their nested original forms: only one mutant
// is active, so an outer variant needs no nested logical alternatives.
// Callback-free `is` dispatch selects a variant; evaluated operators record
// reach in that variant. Explicit parentheses end a region. Valid `??` swaps
// use a per-node choice because their parentheses already fix the grouping.
// Every replacement starts with an
// identifier, so it cannot join the previous line under automatic semicolon
// insertion.

const comparisons = new Map([
  [`===`, `!==`],
  [`!==`, `===`],
  [`<`, `<=`],
  [`<=`, `<`],
  [`>`, `>=`],
  [`>=`, `>`],
])
const logical = new Map([
  [`&&`, `||`],
  [`||`, `&&`],
  [`??`, `&&`],
])
const ordering = new Set([`<`, `<=`, `>`, `>=`])
// Evidence a mutant may carry for the report (never a reason to skip it).
const DEAD_CODE = `dead code`
const BOUNDARY_HINT = `boundary: -0`

// A mutant's anchor is the innermost statement or declaration that holds its
// site (parameters, class fields, enum members, decorators, heritage clauses,
// and computed member names included, since TypeScript's statement range
// leaves them out), as its tokens joined by single spaces, so formatting does
// not move it.
function isAnchor(ts, node) {
  return (
    ts.isStatement(node) ||
    ts.isParameter(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isEnumMember(node) ||
    ts.isDecorator(node) ||
    ts.isHeritageClause(node) ||
    (ts.isComputedPropertyName(node) &&
      (ts.isClassElement(node.parent) ||
        ts.isMethodDeclaration(node.parent) ||
        ts.isAccessor(node.parent)))
  )
}

function anchorOf(ts, file, node) {
  let anchor = node
  while (anchor.parent && !isAnchor(ts, anchor)) anchor = anchor.parent
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    anchor.getText(file),
  )
  const tokens = []
  for (
    let token = scanner.scan();
    token !== ts.SyntaxKind.EndOfFileToken;
    token = scanner.scan()
  ) {
    // The scanner splits `>=` and `>>`; the parser rejoins them this way.
    if (token === ts.SyntaxKind.GreaterThanToken) scanner.reScanGreaterToken()
    tokens.push(scanner.getTokenText())
  }
  return tokens.join(` `)
}

// `offset` keeps site numbers unique across every instrumented source file,
// because one switch serves them all. A mutant names no function: the runner
// names it by the function declaration whose lines hold it (owners.mjs), so
// keys and ownership read one source.
import { posix } from './paths.mjs'

const placedRune =
  /^\$(state(\.raw)?|derived(\.by)?|effect(\.pre)?|props(\.id)?|bindable|inspect(\.trace)?)$/

export function instrument(ts, path, text, source, offset = 0) {
  // Keep source literals intact while binding native copies to their owner.
  let G = `globalThis.__oracleGapsGenerated`
  while (text.includes(G)) G += `_`
  // TypeScript keeps a file's name as given and matches it with forward
  // slashes, so the file is named in them (paths.mjs).
  const file = ts.createSourceFile(
    posix(path),
    text,
    ts.ScriptTarget.Latest,
    true,
  )
  // Without the word `super` no site can be in a super region: skip the walk.
  const mentionsSuper = /\bsuper\b/.test(text)
  const svelte = /\.svelte\.[cm]?[jt]s$/.test(path)
  const isRune = (call) =>
    svelte && placedRune.test(call.expression.getText(file))
  const lineOf = (pos) => file.getLineAndCharacterOfPosition(pos).line + 1
  const arithmetic = new Set([
    ts.SyntaxKind.PlusToken,
    ts.SyntaxKind.MinusToken,
  ])
  // Whether an object literal is (part of) a destructuring pattern: the left
  // of an `=`, or a `for...of` or `for...in` target, possibly nested.
  const inPattern = (literal) => {
    let node = literal
    while (
      ts.isObjectLiteralExpression(node.parent) ||
      ts.isArrayLiteralExpression(node.parent) ||
      ts.isPropertyAssignment(node.parent) ||
      ts.isShorthandPropertyAssignment(node.parent) ||
      ts.isSpreadAssignment(node.parent) ||
      ts.isSpreadElement(node.parent) ||
      ts.isParenthesizedExpression(node.parent)
    )
      node = node.parent
    const parent = node.parent
    return (
      (ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        parent.left === node) ||
      ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) &&
        parent.initializer === node)
    )
  }
  const mutants = []
  // Whether a node is a `super(...)` call.
  const isSuperCall = (node) =>
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.SuperKeyword
  // Whether a node holds a `super(...)` call. An arrow inherits `super`, so
  // its body counts; a function, method, accessor, constructor, or class does
  // not, since `super` in it means something else.
  const holdsSuper = (node) =>
    isSuperCall(node) ||
    ((!(
      ts.isFunctionLike(node) ||
      ts.isClassLike(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) ||
      ts.isSetAccessorDeclaration(node)
    ) ||
      ts.isArrowFunction(node)) &&
      (ts.forEachChild(node, (child) =>
        holdsSuper(child) ? true : undefined,
      ) ??
        false))
  // A derived constructor's super region: its parameters and the statements
  // before its first statement that holds a `super(...)` call, and that
  // statement. No mutant site lies in it, so no mutant, when active, can
  // prevent or delay the call: a statement before it may return early or
  // skip it, and the call's own statement may skip it. Statements after it
  // keep their sites. Maintainer decision, 2026-11-09: one rule for every
  // shape of `super`, including an early return before it.
  const superGuarded = (node) => {
    for (let owner = node; owner; owner = owner.parent)
      if (ts.isConstructorDeclaration(owner) && owner.body) {
        const first = owner.body.statements.find(holdsSuper)
        if (first && node.getStart(file) < first.end) return true
      }
    return false
  }
  // `at` is the node whose line the mutant reports: the operator token for a
  // swap and the condition for an `if`, as the earlier runner reported them.
  // `evidence` is a hint for the report, and never changes whether a site is
  // emitted: see `evidenceOf`, and neither does `outside`.
  const add = (at, operator, original, replacement, evidence, outside) => {
    if (mentionsSuper && superGuarded(at)) return undefined
    const probeGuard = guarded
    const local = mutants.length + 1
    const id = offset + local
    mutants.push({
      // The path below src/ keeps labels unique across files with one name.
      id: `${source.replace(/^src\//, ``)}:M${local}`,
      number: id,
      source,
      line: lineOf(at.getStart(file)),
      // The last line of the site: a diff base marks the mutant changed when
      // any line from its line to this one is in the diff (law 16).
      endLine: lineOf(at.getEnd()),
      // Where the site starts, which names its function (owners.mjs).
      position: at.getStart(file),
      operator,
      original,
      replacement,
      anchor: anchorOf(ts, file, at),
      ...(probeGuard ? { probeGuard: true } : {}),
      ...(evidence ? { evidence } : {}),
      ...(outside ? { outside } : {}),
    })
    return id
  }

  // Probe-only code is reported apart from the gaps: a probe compiles to
  // nothing in production builds (the bundle check owns it), and a deleted or
  // misplaced probe is reach agreement's to catch. Probe-only code is, by the
  // syntax tree:
  // - the probe guard, a declaration
  //   `const probing = typeof process === 'undefined' ? false : process.env.NODE_ENV !== 'production'`
  //   in a function (maintainer decision, 2026-11-08: a build folds a
  //   function-local guard to `false`, and the guard does not throw where
  //   there is no `process`);
  // - a probe statement in the decided form,
  //   `probing && globalThis.__oracleProbe?.(name, condition)`, whose
  //   `probing` resolves to that guard in the nearest enclosing function and
  //   whose receiver may be cast with `as`, including its condition;
  // - a call statement to a probe helper, a function declaration whose every
  //   statement is probe-only (found by repeating until no helper is added);
  // - an `if` with no `else` whose branch is probe-only, or a block whose
  //   statements all are.
  // Code beside a probe, and any other probe shape, is production code.
  const helpers = new Set()
  // The probe form is the one that @tanstack/eslint-plugin-oracles's
  // `oracle/probe-form` rule defines, clause by clause, read over TypeScript's tree, in
  // which parentheses are nodes of their own: `bare` removes them where the
  // rule's tree has none.
  const bare = (node) => {
    let inner = node
    while (inner && ts.isParenthesizedExpression(inner))
      inner = inner.expression
    return inner
  }
  const staticText = (node) =>
    node && ts.isStringLiteralLike(node) ? node.text : undefined
  // `process.env.NODE_ENV !== 'production'`, the comparison on the left.
  const isGuard = (node) => {
    const test = bare(node)
    if (
      !ts.isBinaryExpression(test) ||
      test.operatorToken.kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken
    )
      return false
    const env = bare(test.left)
    const object =
      env && ts.isPropertyAccessExpression(env) && bare(env.expression)
    return (
      ts.isPropertyAccessExpression(env) &&
      env.questionDotToken === undefined &&
      ts.isPropertyAccessExpression(object) &&
      object.questionDotToken === undefined &&
      env.name.text === `NODE_ENV` &&
      object.name.text === `env` &&
      ts.isIdentifier(bare(object.expression)) &&
      bare(object.expression).text === `process` &&
      staticText(bare(test.right)) === `production`
    )
  }
  // A probe's name: `package#name`.
  const NAME = /^[a-z][a-z0-9-]*#[a-zA-Z][a-zA-Z0-9.-]*$/
  // What a condition may not hold: an assignment, an update, `new`,
  // `delete`, `await`, `yield`, a function or class expression, or an arrow
  // with a block body.
  const forbidden = (node) =>
    (ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
    ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)) ||
    ts.isNewExpression(node) ||
    ts.isDeleteExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isYieldExpression(node) ||
    ts.isFunctionExpression(node) ||
    ts.isClassExpression(node) ||
    (ts.isArrowFunction(node) && ts.isBlock(node.body)) ||
    (ts.forEachChild(node, (child) => (forbidden(child) ? true : undefined)) ??
      false)
  // `globalThis.__oracleProbe?.(name, condition)`, its receiver `globalThis`
  // or one `as` cast of it.
  const isHook = (node) => {
    const call = bare(node)
    if (
      !ts.isCallExpression(call) ||
      call.questionDotToken === undefined ||
      call.arguments.length !== 2 ||
      call.arguments.some(ts.isSpreadElement)
    )
      return false
    const callee = call.expression
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.questionDotToken !== undefined ||
      callee.name.text !== `__oracleProbe`
    )
      return false
    const receiver = bare(callee.expression)
    const cast = ts.isAsExpression(receiver)
      ? bare(receiver.expression)
      : receiver
    const [name, condition] = call.arguments
    return (
      ts.isIdentifier(cast) &&
      cast.text === `globalThis` &&
      NAME.test(staticText(name) ?? ``) &&
      !forbidden(condition)
    )
  }
  // The guard: a declarator `probing = typeof process === 'undefined' ?
  // false : <guard>` of a `const`, in a function: a module-level guard is not
  // folded in a module with imports, so its probes would ship.
  const isGuardDeclarator = (node) => {
    if (
      node === undefined ||
      !ts.isVariableDeclaration(node) ||
      // A `const`: `await using` sets the Const flag too, with Using.
      (node.parent.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const ||
      !ts.isIdentifier(node.name) ||
      node.name.text !== `probing`
    )
      return false
    let scope = node.parent
    while (scope && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope))
      scope = scope.parent
    const init = bare(node.initializer)
    const test =
      init && ts.isConditionalExpression(init) && bare(init.condition)
    const typeOf = test && ts.isBinaryExpression(test) && bare(test.left)
    return (
      scope !== undefined &&
      ts.isFunctionLike(scope) &&
      init !== undefined &&
      ts.isConditionalExpression(init) &&
      ts.isBinaryExpression(test) &&
      test.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
      ts.isTypeOfExpression(typeOf) &&
      ts.isIdentifier(bare(typeOf.expression)) &&
      bare(typeOf.expression).text === `process` &&
      staticText(bare(test.right)) === `undefined` &&
      bare(init.whenTrue).kind === ts.SyntaxKind.FalseKeyword &&
      isGuard(init.whenFalse)
    )
  }
  // A statement that is only the guard.
  const isGuardDeclaration = (node) =>
    node !== undefined &&
    ts.isVariableStatement(node) &&
    node.declarationList.declarations.length === 1 &&
    isGuardDeclarator(node.declarationList.declarations[0])
  // `probing && hook`, whose `probing` resolves, within its nearest
  // function, to the guard's declaration.
  const isProbeStatement = (node) => {
    const expression = ts.isExpressionStatement(node) && bare(node.expression)
    if (
      !expression ||
      !ts.isBinaryExpression(expression) ||
      expression.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken
    )
      return false
    const guard = bare(expression.left)
    const found = ts.isIdentifier(guard) ? bindingOf(guard) : undefined
    return (
      guard.text === `probing` &&
      isGuardDeclarator(found) &&
      functionOf(found) === functionOf(guard) &&
      isHook(expression.right)
    )
  }
  // A call statement to a probe helper: the callee resolves, lexically, to
  // a function declaration that is a helper, not to any function that
  // shares its name.
  const callsHelper = (node) => {
    const target =
      ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
        ? node.expression.expression
        : undefined
    return (
      target !== undefined &&
      ts.isIdentifier(target) &&
      helpers.has(bindingOf(target))
    )
  }
  const isProbeOnly = (node) =>
    isGuardDeclaration(node) ||
    isProbeStatement(node) ||
    callsHelper(node) ||
    (ts.isIfStatement(node) &&
      node.elseStatement === undefined &&
      isProbeOnly(node.thenStatement)) ||
    (ts.isBlock(node) &&
      node.statements.length > 0 &&
      node.statements.every(isProbeOnly))
  // Scope questions come from TypeScript's binder: which declaration a name
  // resolves to, through every scope boundary JavaScript has (hoisting,
  // blocks, static blocks, catch clauses, patterns, imports). Only symbols
  // and declarations are read, never types (maintainer decisions,
  // 2026-11-11). The program holds this one file, so it binds it alone.
  let checker
  const symbolOf = (identifier) => {
    if (checker === undefined) {
      const named = (name) => ts.normalizePath(name) === file.fileName
      const host = {
        getSourceFile: (name) => (named(name) ? file : undefined),
        fileExists: named,
        readFile: () => undefined,
        writeFile: () => undefined,
        getDefaultLibFileName: () => `lib.d.ts`,
        getCurrentDirectory: () => `/`,
        getCanonicalFileName: (name) => name,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => `\n`,
      }
      checker = ts
        .createProgram(
          [file.fileName],
          { noLib: true, noResolve: true, allowJs: true, noEmit: true },
          host,
        )
        .getTypeChecker()
    }
    return checker.getSymbolAtLocation(identifier)
  }
  // The declaration a name resolves to: a function's implementation over its
  // overload signatures, and otherwise its value's declaration.
  const bindingOf = (identifier) => {
    const symbol = symbolOf(identifier)
    return (
      symbol?.declarations?.find((d) => ts.isFunctionLike(d) && d.body) ??
      symbol?.valueDeclaration ??
      symbol?.declarations?.[0]
    )
  }
  const functionOf = (node) => {
    let n = node.parent
    while (n && !ts.isFunctionLike(n)) n = n.parent
    return n
  }
  const declarations = []
  const collect = (node) => {
    if (ts.isFunctionDeclaration(node) && node.name && node.body)
      declarations.push(node)
    ts.forEachChild(node, collect)
  }
  collect(file)
  for (let grew = true; grew;) {
    grew = false
    for (const node of declarations) {
      if (helpers.has(node)) continue
      if (
        node.body.statements.length > 0 &&
        node.body.statements.every(isProbeOnly)
      ) {
        helpers.add(node)
        grew = true
      }
    }
  }
  const isProbeGuard = (node) =>
    isProbeOnly(node) || helpers.has(node) || isGuardDeclarator(node)
  let guarded = false
  // Each link that a later `?.` site of its chain can name (see
  // `innerLink`), by its node: a `?.` site's id (a number), or, for an
  // optional call, the key of the record by which it passes its
  // short-circuit on (a string).
  const linkIds = new Map()
  let optionalCalls = 0

  // An operand is an identifier or a numeric literal: its text reads the same
  // value wherever it appears. Anything else has no text here.
  const operandText = (expression) => {
    const inner = expression && bare(expression)
    return inner &&
      (ts.isIdentifier(inner) ||
        ts.isNumericLiteral(inner) ||
        ts.isBigIntLiteral(inner))
      ? inner.getText(file)
      : undefined
  }
  // What a name's own annotation declares, for the `outside` label only: the
  // annotation of the parameter that binds it, when it is a plain name, in a
  // TypeScript file. Any unsoundness here mislabels a survivor; it never
  // hides one (maintainer decision, 2026-11-11).
  const typeScript = /\.[cm]?tsx?$/.test(path)
  const annotationOf = (expression) => {
    const inner = bare(expression)
    if (!typeScript || !ts.isIdentifier(inner)) return undefined
    const found = bindingOf(inner)
    return found && ts.isParameter(found) && ts.isIdentifier(found.name)
      ? found.type
      : undefined
  }
  // The type an operand admits: `number` for a number literal or a name
  // annotated `number`, `bigint` likewise, and `other` for anything else.
  const typeOf = (expression) => {
    const inner = bare(expression)
    if (ts.isNumericLiteral(inner)) return `number`
    if (ts.isBigIntLiteral(inner)) return `bigint`
    const kind = annotationOf(inner)?.kind
    if (kind === ts.SyntaxKind.NumberKeyword) return `number`
    if (kind === ts.SyntaxKind.BigIntKeyword) return `bigint`
    return `other`
  }
  // A literal's value, read as JavaScript reads it: `0x0`, `0.0`, `0b0`, and
  // `0x0n` are zeros. Undefined for anything else, or a literal it cannot
  // read.
  const literalValue = (expression) => {
    const inner = bare(expression)
    try {
      if (ts.isNumericLiteral(inner)) return Number(inner.text)
      if (ts.isBigIntLiteral(inner)) return BigInt(inner.text.slice(0, -1))
    } catch {
      return undefined
    }
    return undefined
  }
  // The operand text a branch returns: the value of a `return` statement, or
  // of a block of one such statement. An empty `return` reads `void`, which no
  // operand text equals.
  const returnedText = (statement) => {
    const only =
      statement && ts.isBlock(statement) && statement.statements.length === 1
        ? statement.statements[0]
        : statement
    if (!only || !ts.isReturnStatement(only)) return undefined
    return only.expression ? operandText(only.expression) : `void`
  }
  // The two values of a ternary, or of an `if` (its else, or the statement
  // after an `if` with no `else`, which must return), as operand texts. Any
  // other node has none.
  const valuesOf = (holder) => {
    if (ts.isConditionalExpression(holder))
      return [operandText(holder.whenTrue), operandText(holder.whenFalse)]
    if (ts.isIfStatement(holder)) {
      const siblings = holder.parent.statements
      return [
        returnedText(holder.thenStatement),
        holder.elseStatement
          ? returnedText(holder.elseStatement)
          : returnedText(siblings?.[siblings.indexOf(holder) + 1]),
      ]
    }
    return []
  }
  // The ternary or `if` whose condition is `node`, through parentheses.
  const holderOf = (node) => {
    let test = node
    // Through parentheses and negations: a negated test selects the same
    // branches, with the sense of the test flipped.
    while (
      ts.isParenthesizedExpression(test.parent) ||
      (ts.isPrefixUnaryExpression(test.parent) &&
        test.parent.operator === ts.SyntaxKind.ExclamationToken)
    )
      test = test.parent
    const holder = test.parent
    return (ts.isConditionalExpression(holder) && holder.condition === test) ||
      (ts.isIfStatement(holder) && holder.expression === test)
      ? holder
      : undefined
  }
  // A local binding: a name that resolves to a parameter, a variable, or a
  // caught error of a function (a binding element of one included). The
  // binder resolves no name inside a `with`, which reads names through an
  // object, so a name there is no local binding. A global or a
  // module-level name can read an accessor, so reading it twice is not
  // reading it once. Dead zones, one rule: a parameter, a caught error, a
  // `let`, or a `const` read before its declaration ends (inside its own
  // initializer or pattern, or before it) is in its dead zone, where a read
  // throws. A `let` or `const` read from another function, which may run
  // before the declaration, or from a `switch` case past it, may be too. A
  // `var` has no dead zone.
  const root = (declaration) => {
    let n = declaration
    while (
      ts.isBindingElement(n) ||
      ts.isObjectBindingPattern(n) ||
      ts.isArrayBindingPattern(n)
    )
      n = n.parent
    return n
  }
  const localBinding = (identifier) => {
    const found = bindingOf(identifier)
    if (found === undefined) return false
    const declared = root(found)
    const scope = functionOf(declared)
    if (scope === undefined) return false
    if (ts.isParameter(declared)) return identifier.getStart(file) >= found.end
    if (!ts.isVariableDeclaration(declared)) return false
    const lexical =
      ts.isCatchClause(declared.parent) ||
      (declared.parent.flags & ts.NodeFlags.BlockScoped) !== 0
    // A `for…of` or `for…in` head's iterated value runs in its variables'
    // dead zone too.
    const loop = declared.parent.parent
    const ends =
      ts.isForOfStatement(loop) || ts.isForInStatement(loop)
        ? loop.expression.end
        : found.end
    return (
      !lexical ||
      (identifier.getStart(file) >= ends &&
        functionOf(identifier) === scope &&
        !ts.isCaseClause(declared.parent.parent?.parent))
    )
  }
  // A pure condition reads local names and numbers, and applies comparisons,
  // logical operators, or `!`. Its mutants change which operands are read, but
  // reading a local calls nothing, so the change is invisible.
  const pureOperators = new Set([...comparisons.keys(), ...logical.keys()])
  const pureCondition = (expression) => {
    const inner = bare(expression)
    if (ts.isIdentifier(inner)) return localBinding(inner)
    if (ts.isNumericLiteral(inner) || ts.isBigIntLiteral(inner)) return true
    if (ts.isPrefixUnaryExpression(inner))
      return (
        inner.operator === ts.SyntaxKind.ExclamationToken &&
        pureCondition(inner.operand)
      )
    if (ts.isBinaryExpression(inner))
      return (
        pureOperators.has(inner.operatorToken.getText(file)) &&
        pureCondition(inner.left) &&
        pureCondition(inner.right)
      )
    return false
  }
  // But an ordering comparison coerces an object through `valueOf`,
  // `Symbol.toPrimitive`, or a Proxy, and that runs code. A site's change is
  // unseen only when no ordering comparison runs or not because of it: none
  // in the right operand of a logical operator whose left operand holds the
  // site, nor in the site's own right operand when it is a logical operator
  // (the fifth review, 2026-11-11).
  const coercing = (expression) => {
    const inner = bare(expression)
    if (ts.isPrefixUnaryExpression(inner)) return coercing(inner.operand)
    if (!ts.isBinaryExpression(inner)) return false
    return (
      ordering.has(inner.operatorToken.getText(file)) ||
      coercing(inner.left) ||
      coercing(inner.right)
    )
  }
  // Whether every ordering comparison in a condition compares literals and
  // names whose annotations admit primitives only, which no `valueOf` of
  // theirs can run: the coercion label's claim, that the annotation
  // excludes the distinguishing object.
  const primitive = new Set([
    ts.SyntaxKind.NumberKeyword,
    ts.SyntaxKind.BigIntKeyword,
    ts.SyntaxKind.StringKeyword,
    ts.SyntaxKind.BooleanKeyword,
  ])
  const primitiveType = (type) =>
    type !== undefined &&
    (primitive.has(type.kind) ||
      ts.isLiteralTypeNode(type) ||
      (ts.isUnionTypeNode(type) && type.types.every(primitiveType)))
  const primitiveComparisons = (expression) => {
    const inner = bare(expression)
    if (ts.isPrefixUnaryExpression(inner))
      return primitiveComparisons(inner.operand)
    if (!ts.isBinaryExpression(inner)) return true
    if (!ordering.has(inner.operatorToken.getText(file)))
      return (
        primitiveComparisons(inner.left) && primitiveComparisons(inner.right)
      )
    return [inner.left, inner.right].every(
      (operand) =>
        literalValue(operand) !== undefined ||
        primitiveType(annotationOf(operand)),
    )
  }
  const isLogical = (node) =>
    ts.isBinaryExpression(node) && logical.has(node.operatorToken.getText(file))
  const unseenIn = (node, condition) => {
    if (isLogical(node) && coercing(node.right)) return false
    for (let child = node; child !== condition; child = child.parent)
      if (
        isLogical(child.parent) &&
        child.parent.left === child &&
        coercing(child.parent.right)
      )
        return false
    return true
  }
  // Whether `node` sits in the pure condition of a ternary or `if` whose two
  // values are identical. Both branches then yield the same value, so no change
  // to the condition can show.
  // `dead` when no input distinguishes the change, `coerced` when only an
  // object's coercion does (the label's case), and undefined otherwise.
  const deadUnderHolder = (node) => {
    let child = node
    for (let parent = node.parent; parent; parent = parent.parent) {
      const condition = ts.isConditionalExpression(parent)
        ? parent.condition
        : ts.isIfStatement(parent)
          ? parent.expression
          : undefined
      if (condition === child && pureCondition(condition)) {
        const [yes, no] = valuesOf(parent)
        if (yes !== undefined && yes === no)
          return unseenIn(node, condition)
            ? `dead`
            : primitiveComparisons(condition)
              ? `coerced`
              : undefined
      }
      child = parent
    }
    return undefined
  }
  // An operand that can hold a signed zero: a variable (of a type that admits
  // numbers) or the literal 0. A bigint has no signed zero. 0 and -0 are equal
  // and differ, so two such operands can tie on a signed zero.
  const zeroable = (expression) => {
    if (typeOf(expression) === `bigint`) return false
    const inner = bare(expression)
    return (
      ts.isIdentifier(inner) ||
      (ts.isNumericLiteral(inner) && literalValue(inner) === 0)
    )
  }
  // Whether `node` sits inside a branch of another ternary or `if`. An outer
  // test then decides whether `node` is reached, so a tie may never occur.
  const inBranch = (node) => {
    let child = node
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (
        ts.isConditionalExpression(parent) &&
        (parent.whenTrue === child || parent.whenFalse === child)
      )
        return true
      if (
        ts.isIfStatement(parent) &&
        (parent.thenStatement === child || parent.elseStatement === child)
      )
        return true
      child = parent
    }
    return false
  }
  // Whether a ternary or `if` holder's two values are the two operands of the
  // comparison that is its test, one each, in either order.
  const yieldsOperands = (node, holder) => {
    const [left, right] = [operandText(node.left), operandText(node.right)]
    const [yes, no] = valuesOf(holder)
    return (
      left !== undefined &&
      right !== undefined &&
      ((yes === left && no === right) || (yes === right && no === left))
    )
  }
  // The boundary hint: an ordering swap at a top-level test, whose two branches
  // are its two compared operands, both `number`, where a tie can be zero. Then a
  // signed zero distinguishes the swap from the original on a history of 0 and
  // -0 alone. An operand that admits strings or has no annotation gets no hint:
  // the mutant is valid, and strings distinguish it.
  const boundaryHint = (node) => {
    const holder = holderOf(node)
    if (holder === undefined || inBranch(holder)) return undefined
    if (!yieldsOperands(node, holder)) return undefined
    const numbers =
      typeOf(node.left) === `number` && typeOf(node.right) === `number`
    return numbers && zeroable(node.left) && zeroable(node.right)
      ? BOUNDARY_HINT
      : undefined
  }
  // The ternary or `if` whose condition holds `node` through parentheses, negations,
  // and logical operators. The comparison's value then decides the branch alone
  // (the rest of the condition is not changed by the swap), so at a tie both
  // branches yield the same value: this is the skip's reach, not the hint's.
  // A logical operator's other operand must be a pure condition: at a tie
  // the swap changes whether that operand runs, and only a pure one runs
  // unseen (the third review, 2026-11-11: `a < 1 && check()` calls `check`
  // at the tie in one of the two). This is the `outside` label's reach.
  const conditionHolderOf = (node) => {
    let test = node
    while (
      ts.isParenthesizedExpression(test.parent) ||
      (ts.isPrefixUnaryExpression(test.parent) &&
        test.parent.operator === ts.SyntaxKind.ExclamationToken) ||
      (ts.isBinaryExpression(test.parent) &&
        logical.has(test.parent.operatorToken.getText(file)) &&
        pureCondition(
          test.parent.left === test ? test.parent.right : test.parent.left,
        ))
    )
      test = test.parent
    const holder = test.parent
    return (ts.isConditionalExpression(holder) && holder.condition === test) ||
      (ts.isIfStatement(holder) && holder.expression === test)
      ? holder
      : undefined
  }
  // An ordering swap whose two branches are its two operands, where no input
  // of the annotations can tell the swapped tie from the original: both
  // operands `bigint` (a tie yields equal values), or both `number` with a
  // nonzero literal tie (no signed zero there). The label names the input
  // outside the annotations that does: a number beside a bigint, or a
  // string of the literal's digits. Never a skip.
  const swapOutside = (node) => {
    if (!ordering.has(node.operatorToken.getText(file))) return undefined
    const holder = conditionHolderOf(node)
    if (holder === undefined || !yieldsOperands(node, holder)) return undefined
    if (!annotationOf(node.left) && !annotationOf(node.right)) return undefined
    // Every comparison in the condition compares primitives, or an admitted
    // object's `valueOf` would distinguish the swap (the seventh review).
    const condition = ts.isIfStatement(holder)
      ? holder.expression
      : holder.condition
    if (!primitiveComparisons(condition)) return undefined
    const [left, right] = [typeOf(node.left), typeOf(node.right)]
    // Without strict null checks a bigint admits `null`, which ties with a
    // zero, and the CLI does not know the package's strictness: a bigint
    // label needs a nonzero bigint literal at the tie (the eighth review).
    if (left === `bigint` && right === `bigint`)
      return [node.left, node.right].some((e) => {
        const value = literalValue(e)
        return typeof value === `bigint` && value !== 0n
      })
        ? `a number in place of a bigint`
        : undefined
    return left === `number` &&
      right === `number` &&
      !(zeroable(node.left) && zeroable(node.right))
      ? `a string of the literal's digits`
      : undefined
  }
  // A literal that `===` matches only in its own value: a bigint (it has no
  // signed zero), or a number that is neither zero nor NaN.
  const exactLiteral = (expression) => {
    const value = literalValue(expression)
    return (
      typeof value === `bigint` ||
      (typeof value === `number` && value !== 0 && !Number.isNaN(value))
    )
  }
  // A literal operand that is not zero: its tie can never be a signed zero.
  const nonzeroLiteral = (expression) => {
    const value = literalValue(expression)
    return value !== undefined && value !== 0 && value !== 0n
  }
  // The equality test whose operands must be equal for the condition to have the
  // given truth: `a === b` for a true condition, `a !== b` for a false one. It
  // looks through parentheses and negations, a `&&` (either side when true, both
  // when false) and a `||` (the reverse). Returns that comparison, or undefined.
  const impliedEquality = (expression, truth) => {
    const inner = bare(expression)
    if (
      ts.isPrefixUnaryExpression(inner) &&
      inner.operator === ts.SyntaxKind.ExclamationToken
    )
      return impliedEquality(inner.operand, !truth)
    if (!ts.isBinaryExpression(inner)) return undefined
    const op = inner.operatorToken.getText(file)
    if (op === `===` || op === `!==`)
      return (op === `===`) === truth ? inner : undefined
    if (op !== `&&` && op !== `||`) return undefined
    const left = impliedEquality(inner.left, truth)
    const right = impliedEquality(inner.right, truth)
    // Both sides must imply the tie when the condition's truth needs both.
    return (op === `&&`) !== truth
      ? left && right
        ? left
        : undefined
      : (left ?? right)
  }
  // Forcing a guard's condition to `side` is undetectable when the condition's
  // other truth implies a tie, and the branches yield the tied operands: then the
  // forced branch is the one reached off the tie, and the tie yields the same
  // value on both branches. The forced side is dead code when a literal that
  // `===` matches only in its own value makes the tie, and the other operand
  // is a local name, read the same twice. It is labelled when both
  // operands are annotated bigints: `-0` and `0` in their place tie at two
  // values. Otherwise undefined.
  const forcedOutcome = (node, side) => {
    const eq = impliedEquality(node.expression, side === `false`)
    if (!eq || !yieldsOperands(eq, node)) return undefined
    const local = (e) => ts.isIdentifier(bare(e)) && localBinding(bare(e))
    if (
      (exactLiteral(eq.left) && local(eq.right)) ||
      (exactLiteral(eq.right) && local(eq.left))
    )
      return `dead`
    if (
      typeOf(eq.left) === `bigint` &&
      typeOf(eq.right) === `bigint` &&
      primitiveComparisons(node.expression)
    )
      return `\`-0\` and \`0\` in place of the bigints`
    return undefined
  }
  // The evidence a mutation site carries for the report, never a reason to skip
  // it. Dead code: no input distinguishes the mutant. That holds for a logical
  // operator on one local name, and for a site in a pure condition whose
  // ternary or `if` has identical branches. Otherwise an ordering swap may carry
  // the boundary hint.
  // Whether a returned expression is `undefined` by its syntax alone: `void
  // x`, or the global `undefined`, which the binder resolves to no
  // declaration, in a file whose scopes are static. Its mutant then returns
  // the same `undefined` after the same evaluation. A type proves nothing
  // here. A direct `eval` (a call of the identifier `eval`, through
  // parentheses or a type's wrapper, whatever binding holds it: a sloppy
  // call of a local `eval` that holds the real one is direct too) can
  // declare a `var` at run time, and a `with` reads
  // names through an object, so either one makes the file's scopes dynamic.
  const unwrapped = (node) => {
    let n = node
    while (
      ts.isParenthesizedExpression(n) ||
      ts.isAsExpression(n) ||
      ts.isNonNullExpression(n) ||
      ts.isSatisfiesExpression(n) ||
      ts.isTypeAssertionExpression(n)
    )
      n = n.expression
    return n
  }
  const global = (identifier) =>
    (symbolOf(identifier)?.declarations?.length ?? 0) === 0
  const dynamicScope = { eval: false, with: false }
  const scan = (node) => {
    if (ts.isWithStatement(node)) dynamicScope.with = true
    if (ts.isCallExpression(node)) {
      const callee = unwrapped(node.expression)
      if (ts.isIdentifier(callee) && callee.text === `eval`)
        dynamicScope.eval = true
    }
    ts.forEachChild(node, scan)
  }
  scan(file)
  const staticScopes = () => !dynamicScope.eval && !dynamicScope.with
  const undefinedAlready = (expression) => {
    const inner = bare(expression)
    if (ts.isVoidExpression(inner)) return true
    return (
      ts.isIdentifier(inner) &&
      inner.text === `undefined` &&
      staticScopes() &&
      global(inner)
    )
  }
  // A receiver that is never nullish, whatever the inputs: a string or
  // number literal, or a `const` that holds one and that nothing outside the
  // function can change (not exported by a modifier, whose CommonJS emit
  // reads `exports.s`; an export list keeps the local read), not in a
  // namespace, not ambient, with no `var` of its name in between, and in a
  // file with static scopes. Its site is dead code.
  const constantReceiver = (expression) => {
    const inner = bare(expression)
    if (ts.isStringLiteral(inner) || ts.isNumericLiteral(inner)) return true
    if (!ts.isIdentifier(inner) || !staticScopes()) return false
    const found = bindingOf(inner)
    const statement = found?.parent?.parent
    if (
      !found ||
      !ts.isVariableDeclaration(found) ||
      !ts.isIdentifier(found.name) ||
      (found.parent.flags & ts.NodeFlags.Const) === 0 ||
      !ts.isVariableStatement(statement) ||
      statement.modifiers?.some(
        (m) =>
          m.kind === ts.SyntaxKind.ExportKeyword ||
          m.kind === ts.SyntaxKind.DeclareKeyword,
      ) ||
      !ts.isSourceFile(statement.parent)
    )
      return false
    const init = found.initializer
    return (
      init !== undefined &&
      (ts.isStringLiteral(init) ||
        ts.isNumericLiteral(init) ||
        ts.isBigIntLiteral(init))
    )
  }
  // Logical combinations of one stable local read keep that exact value.
  // Calls, property reads and globals cannot use this identity: reading them
  // again can have an effect or return a different value.
  const localIdentity = (expression) => {
    const inner = bare(expression)
    if (ts.isIdentifier(inner))
      return localBinding(inner) ? inner.text : undefined
    if (
      !ts.isBinaryExpression(inner) ||
      !logical.has(inner.operatorToken.getText(file))
    )
      return
    const left = localIdentity(inner.left)
    return left !== undefined && left === localIdentity(inner.right)
      ? left
      : undefined
  }
  const evidenceOf = (node) => {
    const op = ts.isBinaryExpression(node)
      ? node.operatorToken.getText(file)
      : undefined
    if (op !== undefined && logical.has(op)) {
      const name = localIdentity(node)
      if (name !== undefined) {
        // Lowering && to || can bypass every following && operand until a
        // parenthesis boundary. The identity holds only if those are the
        // same stable local too.
        let tail = node
        while (
          op === `&&` &&
          ts.isBinaryExpression(tail.parent) &&
          tail.parent.operatorToken.kind ===
            ts.SyntaxKind.AmpersandAmpersandToken
        ) {
          if (localIdentity(tail.parent.right) !== name) break
          tail = tail.parent
        }
        if (
          op !== `&&` ||
          !ts.isBinaryExpression(tail.parent) ||
          tail.parent.operatorToken.kind !==
            ts.SyntaxKind.AmpersandAmpersandToken
        )
          return DEAD_CODE
      }
    }
    if (deadUnderHolder(node) === `dead`) return DEAD_CODE
    if (op !== undefined && ordering.has(op)) return boundaryHint(node)
    return undefined
  }
  // The input class outside the annotations that distinguishes a site that
  // no annotated input does, for the `outside` label (never a skip).
  const outsideOf = (node) =>
    deadUnderHolder(node) === `coerced`
      ? `an object whose \`valueOf\` has an effect`
      : ts.isBinaryExpression(node)
        ? swapOutside(node)
        : undefined

  const regroupable = (node) =>
    ts.isBinaryExpression(node) &&
    [`&&`, `||`].includes(node.operatorToken.getText(file))
  // Delayed regions keep a nested operand's alternatives out of an already
  // selected outer variant: only one site can be active. The marker prefix
  // occurs nowhere in source text or its path, including escaped identifiers.
  let regionPrefix = `__oracleLogical_`
  while (text.includes(regionPrefix) || source.includes(regionPrefix))
    regionPrefix += `_`
  const regionPattern = new RegExp(`${regionPrefix}(\\d+)__`, `g`)
  const regions = []

  function binarySite(node) {
    const op = node.operatorToken.getText(file)
    const swap = comparisons.get(op) ?? logical.get(op)
    // ?? cannot mix with &&/|| without parentheses. In a valid source's
    // unparenthesized ?? chain, only a parent or left child can be another ??.
    const nullish = (n) =>
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    if (!swap || (op === `??` && (nullish(node.parent) || nullish(node.left))))
      return undefined
    const evidence = evidenceOf(node)
    return add(
      node.operatorToken,
      `binary-swap`,
      op,
      swap,
      evidence,
      evidence ? undefined : outsideOf(node),
    )
  }

  // Reparse a logical region before wrapping its operands. Swapping a token
  // can change the region's grouping: a || b && c is not (a || b) && c.
  // Atomic operands are already instrumented, and parentheses terminate a
  // region, so explicit grouping and mutations inside those atoms stay intact.
  function logicalText(root) {
    const atoms = []
    const operators = []
    function flatten(node) {
      if (!regroupable(node)) {
        atoms.push(emit(node))
        return
      }
      const op = node.operatorToken.getText(file)
      const id = binarySite(node)
      flatten(node.left)
      operators.push({ id, op })
      flatten(node.right)
    }
    flatten(root)
    const marker = `${regionPrefix}${regions.length}__`
    regions.push({ atoms, operators })
    return marker
  }
  function logicalVariant(operators, selected, atoms) {
    const values = [atoms[0]]
    const pending = []
    const precedence = (op) => (op === `&&` ? 2 : 1)
    function reduce() {
      const { id, op } = pending.pop()
      const right = values.pop()
      const value = `(${values.pop()} ${op} ${right})`
      values.push(`${G}.v((${G}.m(${id}), ${value}))`)
    }
    for (const [i, site] of operators.entries()) {
      const op = site === selected ? logical.get(site.op) : site.op
      // JavaScript's && binds tighter than ||; both associate left.
      while (pending.length && precedence(pending.at(-1).op) >= precedence(op))
        reduce()
      pending.push({ id: site.id, op })
      values.push(atoms[i + 1])
    }
    while (pending.length) reduce()
    return values[0]
  }

  // Emit `node` with its children's instrumented text spliced in, then wrap
  // the node itself if it is a mutation site. Sites are numbered before their
  // children, matching the order of the earlier per-file runner.
  function emit(node) {
    const outer = guarded
    guarded ||= isProbeGuard(node)
    try {
      return emitNode(node)
    } finally {
      guarded = outer
    }
  }
  function emitNode(node) {
    if (regroupable(node))
      return superGuarded(node) ? node.getText(file) : logicalText(node)
    const ids = {}
    if (ts.isBinaryExpression(node)) ids.binary = binarySite(node)
    if (
      ts.isBinaryExpression(node) &&
      arithmetic.has(node.operatorToken.kind) &&
      (ts.isNumericLiteral(node.left) || ts.isNumericLiteral(node.right))
    ) {
      const op = node.operatorToken.getText(file)
      ids.arith = add(
        node.operatorToken,
        `arithmetic-swap`,
        op,
        op === `+` ? `-` : `+`,
      )
    }
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken
    )
      ids.not = add(
        node,
        `drop-not`,
        `!`,
        ``,
        evidenceOf(node),
        evidenceOf(node) ? undefined : outsideOf(node),
      )
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      ts.isObjectLiteralExpression(node.parent) &&
      !inPattern(node.parent) &&
      node.name.getText(file).replace(/^['"`]|['"`]$/g, ``) !== `__proto__`
    )
      ids.drop = add(node, `field-drop`, node.getText(file), ``)
    if (
      (node.kind === ts.SyntaxKind.TrueKeyword ||
        node.kind === ts.SyntaxKind.FalseKeyword) &&
      !ts.isLiteralTypeNode(node.parent)
    ) {
      const literal = node.getText(file)
      ids.bool = add(
        node,
        `bool-flip`,
        literal,
        literal === `true` ? `false` : `true`,
      )
    }
    if (
      ts.isCallExpression(node) &&
      !ts.isExpressionStatement(node.parent) &&
      !(
        (ts.isCallExpression(node.parent) ||
          ts.isPropertyAccessExpression(node.parent) ||
          ts.isElementAccessExpression(node.parent)) &&
        node.parent.expression === node
      ) &&
      !isSuperCall(node) &&
      node.expression.kind !== ts.SyntaxKind.ImportKeyword &&
      !isRune(node)
    )
      ids.value = add(node, `value-undefined`, node.getText(file), `undefined`)
    // The loop's condition: a `for`'s may be absent.
    const loopCondition = ts.isForStatement(node)
      ? node.condition
      : ts.isWhileStatement(node) || ts.isDoStatement(node)
        ? node.expression
        : undefined
    if (loopCondition)
      ids.loop = add(
        loopCondition,
        `loop-false`,
        loopCondition.getText(file),
        `false`,
      )
    if (ts.isIfStatement(node)) {
      const condition = node.expression.getText(file)
      const [yes, no] = valuesOf(node)
      const identical = yes !== undefined && yes === no
      const outcomeTrue = forcedOutcome(node, `true`)
      const outcomeFalse = forcedOutcome(node, `false`)
      const dead = (outcome) =>
        identical || outcome === `dead` ? DEAD_CODE : undefined
      const outside = (outcome) =>
        dead(outcome) || outcome === `dead` ? undefined : outcome
      ids.ifTrue = add(
        node.expression,
        `if-true`,
        condition,
        `true`,
        dead(outcomeTrue),
        outside(outcomeTrue),
      )
      ids.ifFalse = add(
        node.expression,
        `if-false`,
        condition,
        `false`,
        dead(outcomeFalse),
        outside(outcomeFalse),
      )
    }
    if (
      ts.isExpressionStatement(node) &&
      ts.isCallExpression(node.expression) &&
      !isSuperCall(node.expression) &&
      !isRune(node.expression)
    )
      ids.call = add(node, `delete-call`, node.getText(file), `;`)
    if (
      ts.isReturnStatement(node) &&
      node.expression !== undefined &&
      !undefinedAlready(node.expression)
    )
      ids.returned = add(
        node.expression,
        `return-undefined`,
        node.expression.getText(file),
        `undefined`,
      )
    if (
      (ts.isPropertyAccessExpression(node) ||
        ts.isElementAccessExpression(node)) &&
      node.questionDotToken !== undefined
    ) {
      const constant = constantReceiver(node.expression)
      ids.chain = add(
        node,
        `optional-chain`,
        `?.`,
        `.`,
        constant ? DEAD_CODE : undefined,
      )
      linkIds.set(node, ids.chain)
    }

    const children = []
    ts.forEachChild(node, (child) => {
      children.push(child)
    })
    // `emitted` maps each child to its instrumented text and to where that
    // text starts in `out`, so a wrapper can replace exactly one child.
    const emitted = new Map()
    const start = node === file ? 0 : node.getStart(file)
    let out = ``
    let position = start
    for (const child of children) {
      const childStart = child.getStart(file)
      const childText = emit(child)
      out += text.slice(position, childStart)
      emitted.set(child, { text: childText, at: out.length })
      out += childText
      position = child.end
    }
    out += text.slice(position, node.end)

    if (ids.binary !== undefined) {
      const op = node.operatorToken.getText(file)
      const left = emitted.get(node.left).text
      const right = emitted.get(node.right).text
      if (comparisons.has(op))
        return `${G}.cmp(${ids.binary}, ${left}, ${right}, '${op}')`
      return `${G}.v(${G}.m(${ids.binary}) ? (${left} ${logical.get(op)} ${right}) : (${left} ${op} ${right}))`
    }
    if (ids.arith !== undefined) {
      const op = node.operatorToken.getText(file)
      const left = emitted.get(node.left).text
      const right = emitted.get(node.right).text
      return `${G}.v(${G}.m(${ids.arith}) ? (${left} ${op === `+` ? `-` : `+`} ${right}) : (${left} ${op} ${right}))`
    }
    if (ids.not !== undefined)
      return `${G}.not(${ids.not}, ${emitted.get(node.operand).text})`
    // The property stays in place as a spread of either nothing or itself.
    if (ids.drop !== undefined)
      return `...(${G}.m(${ids.drop}) ? {} : { ${out} })`
    if (ids.bool !== undefined)
      return `${G}.b(${ids.bool}, ${node.getText(file)})`
    if (ids.value !== undefined)
      return `${G}.v(${G}.m(${ids.value}) ? void 0 : ${out})`
    if (ids.loop !== undefined) {
      const { text: condition, at } = emitted.get(loopCondition)
      return `${out.slice(0, at)}${G}.v(${G}.m(${ids.loop}) ? false : ${condition})${out.slice(at + condition.length)}`
    }
    if (ids.ifTrue !== undefined || ids.ifFalse !== undefined) {
      // Replace only the condition; the rest of the `if` stays as emitted.
      const { text: condition, at } = emitted.get(node.expression)
      return `${out.slice(0, at)}${G}.cond(${ids.ifTrue ?? `undefined`}, ${ids.ifFalse ?? `undefined`}, ${condition})${out.slice(at + condition.length)}`
    }
    // Each replaces one child: the returned expression, or the object read
    // through `?.`, which the switch passes on or throws on when nullish, so
    // the rest of the chain is kept.
    if (ids.returned !== undefined || ids.chain !== undefined) {
      const { text: value, at } = emitted.get(node.expression)
      const replaced =
        ids.returned !== undefined
          ? // The value is evaluated, and then dropped when the mutant is
            // active: element 1 of a one-element array is `undefined`.
            `${G}.v([(${value})][${G}.m(${ids.returned}) ? 1 : 0])`
          : chainText(ids.chain, value, innerLink(node.expression))
      return `${out.slice(0, at)}${replaced}${out.slice(at + value.length)}`
    }
    if (ids.call !== undefined) {
      // `skip || call()` keeps the statement a single expression statement.
      // Wrapping it in an `if` would capture a following `else` (as in
      // `if (x) call() else other()`).
      const { text: call, at } = emitted.get(node.expression)
      return `${out.slice(0, at)}${G}.m(${ids.call}) || ${call}${out.slice(at + call.length)}`
    }
    // An optional call that a later `?.` site reads is no site, but it
    // passes its short-circuit on: an empty spread before its arguments,
    // which runs only when the call does, records that it ran.
    if (ts.isCallExpression(node) && node.questionDotToken && feedsLink(node)) {
      const key = JSON.stringify(`${source}#${optionalCalls++}`)
      linkIds.set(node, key)
      const [first] = node.arguments
      const at = first ? emitted.get(first).at : out.length - 1
      return `${out.slice(0, at)}...${G}.ran(${key})${first ? `, ` : ``}${out.slice(at)}`
    }
    return out
  }

  // Whether a later `?.` property or element read of the same chain reads
  // the value of `call`.
  function feedsLink(call) {
    let link = call
    while (
      ts.isOptionalChain(link.parent) &&
      link.parent.expression === link &&
      link.parent.questionDotToken === undefined
    )
      link = link.parent
    return (
      (ts.isPropertyAccessExpression(link.parent) ||
        ts.isElementAccessExpression(link.parent)) &&
      link.parent.expression === link &&
      link.parent.questionDotToken !== undefined &&
      linkIds.get(link.parent) !== undefined
    )
  }

  // The id of the nearest earlier `?.` link of the chain that `receiver`
  // ends, when that link is a site. The call that wraps a receiver ends the
  // chain in the instrumented text, so the link's helper tells the next one
  // when it short-circuited, and the next one then runs as a skipped link.
  // For an optional call, the key of its record (a string).
  function innerLink(receiver) {
    let link = receiver
    while (ts.isOptionalChain(link) && link.questionDotToken === undefined)
      link = link.expression
    return ts.isOptionalChain(link) ? linkIds.get(link) : undefined
  }
  // A link's helper call. After an optional call, the receiver first opens
  // the call's record, which the call's spread closes when the call runs.
  function chainText(id, value, inner) {
    if (inner === undefined) return `${G}.chain(${id}, ${value})`
    if (typeof inner === `number`)
      return `${G}.chain(${id}, ${value}, ${inner})`
    return `${G}.chain(${id}, (${G}.open(${inner}), ${value}), ${inner})`
  }

  const template = emit(file)
  const expand = (code, mode) =>
    code.replace(
      regionPattern,
      (_marker, index) => regions[Number(index)][mode],
    )
  // Children are registered before their containing region, so both forms
  // are available without recursively rebuilding any child alternatives.
  for (const region of regions) {
    const originalAtoms = region.atoms.map((atom) => expand(atom, `original`))
    const switchedAtoms = region.atoms.map((atom) => expand(atom, `switched`))
    region.original = logicalVariant(region.operators, undefined, originalAtoms)
    region.switched = region.operators.reduceRight(
      (otherwise, site) =>
        `${G}.v(${G}.is(${site.id}) ? ${logicalVariant(region.operators, site, originalAtoms)} : ${otherwise})`,
      logicalVariant(region.operators, undefined, switchedAtoms),
    )
  }
  const code = expand(template, `switched`)
  return {
    code: code.replaceAll(G, `globalThis.__oracleGaps`),
    childCode: code.replaceAll(G, `globalThis.__oracleGapsChild`),
    childSource: nativeSourceOf(ts, file, path, code, G),
    mutants,
  }
}
