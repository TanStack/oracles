// A native template binds one runtime without changing source data or its
// directive prologue. Kept separate from site enumeration for focused checks.
export function nativeSourceOf(ts, file, path, code, marker) {
  // TypeScript decodes identifier escapes. Reserve those names, including
  // the createRequire alias used by ESM delivery.
  const names = new Set()
  function visit(node) {
    names.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(file)
  let binding = `__oracleGapsNative`
  while (names.has(binding) || names.has(`${binding}Require`)) binding += `_`
  // Preserve a hashbang and the directive prologue, especially CommonJS
  // "use strict". No mutation is inserted into a string directive.
  let at =
    /^#![^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029]|$)/.exec(code)?.[0]
      .length ?? 0
  for (const statement of file.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression)
    )
      break
    at = statement.end
  }
  return {
    code: code.replaceAll(marker, `${binding}()`),
    binding,
    at,
    format: /\.c[jt]s$/.test(path) ? `commonjs` : `module`,
  }
}
