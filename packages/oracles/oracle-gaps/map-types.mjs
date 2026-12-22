// The entry's public names come from its module symbol. A signature can
// have many public spellings and a body can implement several signatures.
// Keep all three identities separate so that one hit never proves that
// every spelling and overload ran.
import { resolve } from 'node:path'

const arms = (type) => (type.isUnion() ? type.types : [type])

export function describeEntry(ts, program, sourceFile) {
  const checker = program.getTypeChecker()
  const operations = []
  const diagnostics = []
  const { SymbolFlags, ModifierFlags, TypeFlags } = ts
  // Use the literal as it can be observed at runtime. Printing the type
  // can yield an enum member name instead, or truncate a long string.
  const quoted = TypeFlags.StringLiteral | TypeFlags.NumberLiteral
  const literal =
    quoted | TypeFlags.BooleanLiteral | TypeFlags.Null | TypeFlags.Undefined
  const spelling = (type) =>
    type.flags & quoted
      ? JSON.stringify(type.value)
      : checker.typeToString(type)
  const signatures = (t) => arms(t).flatMap((a) => a.getCallSignatures())
  const callbacks = (t) =>
    signatures(t).map((s) => checker.signatureToString(s))
  const typeOf = (s) =>
    s.valueDeclaration
      ? checker.getTypeOfSymbolAtLocation(s, s.valueDeclaration)
      : checker.getTypeOfSymbol(s)
  const accessible = (node) =>
    !(
      ts.getCombinedModifierFlags(node) &
      (ModifierFlags.Private | ModifierFlags.Protected)
    ) && !(node.name && ts.isPrivateIdentifier(node.name))
  const members = (t) =>
    t.getProperties().filter((s) => {
      const node = s.valueDeclaration
      return (
        !node ||
        (!program.isSourceFileDefaultLibrary(node.getSourceFile()) &&
          accessible(node))
      )
    })

  // A case is a choice for one argument or one field of one object arm.
  // Read each arm separately. A union's common properties alone lose the
  // fields that only one discriminator admits. A non-literal field can
  // still describe a callback, but is never a finite literal domain.
  function parameter(symbol, rest) {
    const type = typeOf(symbol)
    const node = symbol.valueDeclaration
    const optional = !!(node?.questionToken || node?.initializer)
    const cases = []
    function add(t, path, variant, omissible) {
      const parts = arms(t)
      const values = parts.every((a) => a.flags & literal)
        ? parts.map(spelling).sort()
        : []
      const calls = callbacks(t)
      if (values.length || calls.length)
        cases.push({
          path,
          variant,
          optional: omissible,
          values,
          callbacks: calls,
        })
    }
    const calls = callbacks(type)
    if (!calls.length) add(type, [], 0, optional)
    arms(type).forEach((arm, variant) => {
      for (const field of members(arm))
        add(
          typeOf(field),
          [field.name],
          variant,
          !!(field.flags & SymbolFlags.Optional),
        )
    })
    return {
      name: symbol.name,
      type: checker.typeToString(type),
      optional,
      rest,
      callbacks: calls,
      cases,
    }
  }

  // Public types can name a function type rather than the value's body.
  // Follow only static initializers; a declaration alone stays unbound.
  function implementationOf(node, seen = new Set()) {
    if (!node || seen.has(node)) return undefined
    seen.add(node)
    if (ts.isClassLike(node)) return node
    if (ts.isGetAccessor(node) || ts.isSetAccessor(node)) return undefined
    if (ts.isFunctionLike(node)) {
      if (node.body) return node
      // Overload declarations share a bound symbol. TypeScript installs its
      // declaration list when it binds that symbol to a source declaration.
      return node.symbol.declarations.find(
        (d) => ts.isFunctionLike(d) && d.body,
      )
    }
    if (node.initializer) return implementationOf(node.initializer, seen)
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    )
      return implementationOf(node.expression, seen)
    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node)
      const value =
        symbol?.flags & SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol
      return implementationOf(value?.valueDeclaration, seen)
    }
  }

  function record(name, kind, signature, overload, declaration, value) {
    // Public signatures can refer to an overload. Use only an
    // implementation with the same declaration symbol. A class with no
    // explicit constructor has no body to attest.
    const node =
      implementationOf(value) ?? implementationOf(declaration) ?? declaration
    operations.push({
      name,
      kind,
      file: resolve(node.getSourceFile().fileName),
      start: node.getStart(),
      implementation: !!node.body,
      overload,
      signature: checker.signatureToString(signature),
      // JavaScript functions using arguments can have a synthetic rest
      // parameter without a declaration. Its signature still records it.
      parameters: signature
        .getParameters()
        .map((s, i, parameters) =>
          parameter(
            s,
            ts.signatureHasRestParameter(signature) &&
              i === parameters.length - 1,
          ),
        ),
      returns: checker.typeToString(signature.getReturnType()),
    })
  }

  // Expand one receiver level. Recursive returns and parameter types are
  // represented by their checker text, never by recursively copying them.
  function methods(type, owner, kind) {
    const seen = new Set()
    for (const member of arms(type).flatMap(members)) {
      if (seen.has(member)) continue
      seen.add(member)
      signatures(typeOf(member)).forEach((sig, index) =>
        record(
          `${owner}.${member.name}`,
          kind,
          sig,
          index,
          sig.getDeclaration(),
          member.valueDeclaration,
        ),
      )
    }
  }

  // The checker binds the source file symbol for ES and CommonJS modules.
  const entry = sourceFile.symbol
  const stack = new Set([entry])
  function visit(symbol, name) {
    if (checker.getTypeOnlyAliasDeclaration(symbol)) return
    const value =
      symbol.flags & SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol
    if (!(value.flags & SymbolFlags.Value)) return
    const node = value.valueDeclaration
    if (!node) {
      diagnostics.push(`${name}: unresolved export`)
      return
    }
    if (ts.isSourceFile(node) || ts.isModuleDeclaration(node)) {
      if (stack.has(value)) {
        diagnostics.push(`${name}: circular namespace`)
        return
      }
      stack.add(value)
      for (const member of checker.getExportsOfModule(value))
        visit(member, `${name}.${member.name}`)
      stack.delete(value)
      return
    }
    const type = typeOf(value)
    if (type.flags & (TypeFlags.Any | TypeFlags.Unknown))
      diagnostics.push(`${name}: unbounded type`)
    const constructors = type.getConstructSignatures()
    constructors.forEach((sig, index) => {
      const ctor = sig.getDeclaration() ?? node
      const klass = implementationOf(node) ?? node
      if (
        !accessible(ctor) ||
        ts.getCombinedModifierFlags(klass) & ModifierFlags.Abstract
      )
        return
      // A derived class can inherit its constructor signature without
      // declaring that body. Do not credit the base constructor's site.
      const inherited = ts.isClassLike(klass) && ctor.parent !== klass
      record(name, `constructor`, sig, index, inherited ? klass : ctor)
    })
    if (constructors.length)
      methods(constructors[0].getReturnType(), name, `method`)
    methods(type, name, `static`)
    signatures(type).forEach((sig, index) => {
      record(name, `function`, sig, index, sig.getDeclaration(), node)
      const result = sig.getReturnType()
      methods(result, `${name}()`, `returned`)
      signatures(result).forEach((returned, i) =>
        record(`${name}()`, `returned`, returned, i, returned.getDeclaration()),
      )
    })
  }

  if (entry) {
    for (const symbol of checker.getExportsOfModule(entry))
      visit(symbol, symbol.name)
    const assignment = entry.exports.get(`export=`)
    if (assignment) visit(assignment, `default`)
  } else diagnostics.push(`No static module exports`)
  return { operations, diagnostics }
}
