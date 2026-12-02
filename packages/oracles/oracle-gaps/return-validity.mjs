// A proof that a return-value mutation cannot change a program observation.
// This uses lexical bindings and JavaScript coercion, never annotation types.
// Unknown consumers supply no proof. The instrumenter evaluates a returned
// expression before replacing its value, so effects are preserved here.
export function invalidReturnedValues(ts, file, symbolOf, staticScopes) {
  const invalid = new Set()
  // In sloppy scripts arguments.callee/caller can expose an otherwise private
  // function without referring to its binding. Module scope supplies strictness.
  if (
    !staticScopes ||
    !(ts.isExternalModule(file) || /\.m(?:js|ts)$/.test(file.fileName))
  )
    return invalid
  const bare = (node) => {
    while (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      node = node.expression
    return node
  }
  const falsy = (expression) => {
    const node = bare(expression)
    if (
      node.kind === ts.SyntaxKind.FalseKeyword ||
      node.kind === ts.SyntaxKind.NullKeyword
    )
      return true
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return node.text === ''
    if (ts.isNumericLiteral(node)) return Number(node.text) === 0
    if (ts.isBigIntLiteral(node)) return BigInt(node.text.slice(0, -1)) === 0n
    if (
      ts.isPrefixUnaryExpression(node) &&
      [ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken].includes(
        node.operator,
      )
    ) {
      const operand = bare(node.operand)
      return ts.isNumericLiteral(operand) && Number(operand.text) === 0
    }
    return false
  }
  const enclosing = (node) => {
    for (let parent = node.parent; parent; parent = parent.parent)
      if (ts.isFunctionLike(parent)) return parent
    return undefined
  }
  const exported = (node) =>
    node.modifiers?.some((m) =>
      [
        ts.SyntaxKind.ExportKeyword,
        ts.SyntaxKind.DefaultKeyword,
        ts.SyntaxKind.AsyncKeyword,
        ts.SyntaxKind.DeclareKeyword,
      ].includes(m.kind),
    )
  const candidates = new Map()
  const collect = (node) => {
    if (
      ts.isReturnStatement(node) &&
      node.expression &&
      falsy(node.expression)
    ) {
      const owner = enclosing(node)
      if (
        owner &&
        ts.isFunctionDeclaration(owner) &&
        owner.name &&
        owner.body &&
        !owner.asteriskToken &&
        !exported(owner)
      ) {
        const symbol = symbolOf(owner.name)
        if (symbol) {
          if (!candidates.has(symbol))
            candidates.set(symbol, {
              expressions: [],
              used: false,
              valid: true,
            })
          candidates.get(symbol).expressions.push(node.expression)
        }
      }
    }
    ts.forEachChild(node, collect)
  }
  collect(file)
  if (candidates.size === 0) return invalid
  const inType = (node) => {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (!ts.isTypeNode(parent)) continue
      // TypeScript calls class heritage a TypeNode too, but its base expression
      // runs. Its type arguments still reach a real type node before this one.
      const heritage = parent.parent
      const runtimeBase =
        ts.isExpressionWithTypeArguments(parent) &&
        ts.isHeritageClause(heritage) &&
        heritage.token === ts.SyntaxKind.ExtendsKeyword &&
        (ts.isClassDeclaration(heritage.parent) ||
          ts.isClassExpression(heritage.parent))
      if (!runtimeBase) return true
    }
    return false
  }
  const booleanDemand = (expression) => {
    const parent = expression.parent
    if (!parent) return false
    if (bare(parent) !== parent && parent.expression === expression)
      return booleanDemand(parent)
    if (
      ts.isPrefixUnaryExpression(parent) &&
      parent.operator === ts.SyntaxKind.ExclamationToken
    )
      return true
    if (
      (ts.isIfStatement(parent) ||
        ts.isWhileStatement(parent) ||
        ts.isDoStatement(parent)) &&
      parent.expression === expression
    )
      return true
    if (
      (ts.isForStatement(parent) || ts.isConditionalExpression(parent)) &&
      parent.condition === expression
    )
      return true
    if (
      ts.isBinaryExpression(parent) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
      ].includes(parent.operatorToken.kind)
    )
      return booleanDemand(parent)
    return false
  }
  const inspect = (node) => {
    if (ts.isIdentifier(node) && !inType(node)) {
      const candidate = candidates.get(symbolOf(node))
      if (candidate) {
        if (
          ts.isFunctionDeclaration(node.parent) &&
          node.parent.name === node
        ) {
          if (exported(node.parent)) candidate.valid = false
        } else {
          let named = node
          while (
            named.parent &&
            bare(named.parent) !== named.parent &&
            named.parent.expression === named
          )
            named = named.parent
          const call = named.parent
          if (
            call &&
            ts.isCallExpression(call) &&
            call.expression === named &&
            !call.questionDotToken &&
            booleanDemand(call)
          )
            candidate.used = true
          else candidate.valid = false
        }
      }
      // Export specifiers can have an alias symbol instead of their local
      // binding. A matching spelling conservatively prevents a false proof.
      if (ts.isExportSpecifier(node.parent))
        for (const [symbol, candidate] of candidates)
          if (symbol.name === node.text) candidate.valid = false
    }
    ts.forEachChild(node, inspect)
  }
  inspect(file)
  for (const candidate of candidates.values())
    if (candidate.valid && candidate.used)
      for (const expression of candidate.expressions) invalid.add(expression)
  return invalid
}
