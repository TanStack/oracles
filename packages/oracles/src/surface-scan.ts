import ts from 'typescript-for-tanstack-oracles'

export interface ExportedSymbol {
  readonly name: string
  readonly kind: `function` | `class` | `method` | `value`
  readonly location: string
}

export interface ModeFlagInfo {
  readonly name: string
  readonly kind: `boolean` | `union` | `toggle`
  readonly location: string
  /** The public API a caller sets it through: `fn`, `Class` (constructor), or `Class.method`. */
  readonly owner: string
}

/** `export { imported as name } from 'from'`; `*` for a star or namespace re-export. */
export interface ReexportInfo {
  readonly name: string
  readonly imported: string
  readonly from: string
}

export interface ModuleMutableStateInfo {
  readonly name: string
  readonly location: string
  readonly hasTryFinallyInFile: boolean
}

export type AstRedFlagKind =
  | `spread-in-call`
  | `shift-in-loop`
  | `clone-in-loop`
  | `descriptor-copy`
  | `dom-position-scan`
  | `instanceof-check`
  | `undefined-equality-guard`
  | `timer-or-microtask`
  | `recursive-call`

export interface AstRedFlag {
  readonly kind: AstRedFlagKind
  readonly location: string
}

export interface CallGraphUnit {
  readonly id: string
  readonly file: string
  readonly exported: boolean
  readonly weight: number
  readonly calls: ReadonlyArray<string>
  readonly touchesState: ReadonlyArray<string>
}

export interface SourceScanResult {
  readonly file: string
  readonly exports: ReadonlyArray<ExportedSymbol>
  readonly reexports: ReadonlyArray<ReexportInfo>
  readonly modeFlags: ReadonlyArray<ModeFlagInfo>
  readonly throwLocations: ReadonlyArray<string>
  readonly moduleMutableState: ReadonlyArray<ModuleMutableStateInfo>
  readonly redFlags: ReadonlyArray<AstRedFlag>
  readonly hostGuards: ReadonlyArray<string>
  readonly runtimeModes: ReadonlyArray<string>
  readonly units: ReadonlyArray<CallGraphUnit>
  readonly conceptualWeight: number
}

export interface ReconcileSurfaceInput {
  readonly runtimeExports: ReadonlyArray<string> | null
  readonly astFiles: ReadonlyArray<SourceScanResult>
  readonly distFiles: ReadonlyArray<string>
  readonly devDependencies: ReadonlyArray<string>
  readonly referenceTwinCandidates?: ReadonlyArray<string>
}

export interface ReconciledSurface {
  readonly runtimeVerified: boolean
  readonly publicApis: ReadonlyArray<string>
  readonly internalOnly: ReadonlyArray<string>
  readonly modeFlags: ReadonlyArray<string>
  readonly productionBundle: string | null
  readonly referenceTwins: ReadonlyArray<string>
}

export type CouplingReason = `shared-state` | `direct-call` | `shared-helper`

export interface ApiCouplingEdge {
  readonly from: string
  readonly to: string
  readonly weight: number
  readonly reasons: ReadonlyArray<CouplingReason>
  readonly sharedStates: ReadonlyArray<string>
}

export interface ApiCluster {
  readonly id: string
  readonly apis: ReadonlyArray<string>
  readonly sharedStates: ReadonlyArray<string>
  readonly weight: number
}

export interface ApiClusterResult {
  readonly clusters: ReadonlyArray<ApiCluster>
  readonly crossBoundaryEdges: ReadonlyArray<ApiCouplingEdge>
  readonly modularityQ: number
}

export interface GeneratorsScaffoldInput {
  readonly targetEntryPath: string
  readonly combinatorsPath: string
  readonly cartographyPath: string
  readonly apis: ReadonlyArray<string>
  readonly modeFlags: ReadonlyArray<string>
  readonly declaredStates: ReadonlyArray<string>
  readonly metamorphicFamilies: ReadonlyArray<string>
}

export interface SurfaceMapRenderInput {
  readonly packageName: string
  readonly entryPath: string
  readonly publicApis: ReadonlyArray<string>
  readonly modeFlags: ReadonlyArray<string>
  readonly clusters: ReadonlyArray<ApiCluster>
  readonly crossBoundaryEdges: ReadonlyArray<ApiCouplingEdge>
  readonly redFlags: ReadonlyArray<AstRedFlag>
}

const HOST_GLOBALS = new Set([
  `window`,
  `document`,
  `ResizeObserver`,
  `localStorage`,
])
const TIMER_FNS = new Set([
  `setTimeout`,
  `setInterval`,
  `queueMicrotask`,
  `addEventListener`,
])
const SPREAD_CALL_FNS = new Set([`min`, `max`, `push`, `unshift`])
const LOOP_KINDS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
])
const PROD_BUNDLE_RE = /\.(?:production|prod)(?:\.min)?\.(?:m?js|cjs)$/

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined
  return mods ? mods.some((m) => m.kind === kind) : false
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
}

function isStringLiteralUnion(typeNode: ts.TypeNode): boolean {
  return (
    ts.isUnionTypeNode(typeNode) &&
    typeNode.types.some(
      (m) => ts.isLiteralTypeNode(m) && ts.isStringLiteral(m.literal),
    ) &&
    typeNode.types.every(
      (m) =>
        (ts.isLiteralTypeNode(m) && ts.isStringLiteral(m.literal)) ||
        m.kind === ts.SyntaxKind.UndefinedKeyword,
    )
  )
}

/** The mode-flag kind a type gives a switch; undefined when it is not a switch. */
function switchKind(
  type: ts.TypeNode | undefined,
): `boolean` | `union` | undefined {
  if (type?.kind === ts.SyntaxKind.BooleanKeyword) return `boolean`
  return type && isStringLiteralUnion(type) ? `union` : undefined
}

/** Names every identifier the module assigns after its declaration (`x = …`, `x += …`, `x++`). */
/**
 * Names the module writes: `assigned` by assignment or `++`/`--` of the name
 * itself, `propertyWritten` by assignment, `++`/`--` or `delete` of one of
 * its properties at any depth (`name.k = v`, `name.a[k] += v`, `delete name.k`).
 */
function collectWrites(sf: ts.SourceFile): {
  readonly assigned: Set<string>
  readonly propertyWritten: Set<string>
} {
  const assigned = new Set<string>()
  const propertyWritten = new Set<string>()
  const record = (target: ts.Expression): void => {
    if (ts.isIdentifier(target)) {
      assigned.add(target.text)
      return
    }
    // A destructuring assignment assigns every target in its pattern.
    if (ts.isArrayLiteralExpression(target)) {
      for (const el of target.elements) {
        record(ts.isSpreadElement(el) ? el.expression : el)
      }
      return
    }
    if (ts.isObjectLiteralExpression(target)) {
      for (const prop of target.properties) {
        if (ts.isPropertyAssignment(prop)) record(prop.initializer)
        else if (ts.isShorthandPropertyAssignment(prop)) record(prop.name)
        else if (ts.isSpreadAssignment(prop)) record(prop.expression)
      }
      return
    }
    // A property write at any depth (`name.a.b = v`) writes the root object.
    let root = target
    while (
      ts.isPropertyAccessExpression(root) ||
      ts.isElementAccessExpression(root)
    ) {
      root = root.expression
    }
    if (ts.isIdentifier(root)) propertyWritten.add(root.text)
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    ) {
      record(node.left)
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      record(node.operand)
    } else if (ts.isDeleteExpression(node)) {
      record(node.expression)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { assigned, propertyWritten }
}

const MUTABLE_CONTAINERS = new Set([`Map`, `Set`, `WeakMap`, `WeakSet`])

function isMutableContainerInit(init: ts.Expression | undefined): boolean {
  return (
    init !== undefined &&
    (ts.isArrayLiteralExpression(init) ||
      (ts.isNewExpression(init) &&
        ts.isIdentifier(init.expression) &&
        MUTABLE_CONTAINERS.has(init.expression.text)))
  )
}

/** Every name a binding binds, through nested and renamed patterns. */
function boundNames(name: ts.BindingName): Array<string> {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((el) =>
    ts.isOmittedExpression(el) ? [] : boundNames(el.name),
  )
}

const RUNTIME_MODE_RULES: ReadonlyArray<readonly [string, RegExp]> = [
  [`async-iterator`, /Symbol\.asyncIterator\b/],
  [`form-controls`, /['"](?:select|textarea)['"]/],
  [`node-env-dev`, /process\.env\.NODE_ENV\b/],
  [`storage`, /\b(?:indexedDB|localStorage|sessionStorage|sqlite)\b/i],
  [`wasm`, /\bWebAssembly\b/],
  [`worker`, /\b(?:Worker|SharedWorker|MessageChannel)\b/],
]

export function analyzeSourceText(
  fileName: string,
  text: string,
): SourceScanResult {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest)
  const exportedSymbols: Array<ExportedSymbol> = []
  const modeFlags: Array<ModeFlagInfo> = []
  const throwLocations: Array<string> = []
  const redFlags: Array<AstRedFlag> = []
  const hostGuards = new Set<string>()
  const mutableNames = new Set<string>()
  const mutableDecls: Array<{ name: string; location: string }> = []
  const units: Array<CallGraphUnit> = []
  let hasTryFinallyInFile = false
  let statementCount = 0
  /** Local value name → names it is published under by `export { a, b as c }`. */
  const listedValues = new Map<string, Array<string>>()
  /** Classes declared here, so `Gauge.reset()` resolves to the unit `Gauge.reset`. */
  const localClasses = new Set<string>()
  /** Interfaces (members) and type aliases (type) declared here, for option-bag parameter types. */
  const localTypes = new Map<string, ts.TypeNode | ts.InterfaceDeclaration>()
  const writes = collectWrites(sf)
  const reexports: Array<ReexportInfo> = []
  const flagNames = new Set<string>()

  const addFlag = (
    name: string,
    kind: ModeFlagInfo[`kind`],
    node: ts.Node,
    owner: string,
  ): void => {
    if (flagNames.has(name)) return
    flagNames.add(name)
    modeFlags.push({
      name,
      kind,
      location: `${fileName}:${lineOf(sf, node)}`,
      owner,
    })
  }
  const collectBag = (
    type: ts.TypeNode | ts.InterfaceDeclaration,
    owner: string,
    seen: Set<string>,
  ): void => {
    if (ts.isTypeLiteralNode(type) || ts.isInterfaceDeclaration(type)) {
      for (const member of type.members) {
        if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name))
          continue
        const kind = switchKind(member.type)
        if (kind) addFlag(member.name.text, kind, member, owner)
      }
    } else if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) {
      for (const part of type.types) collectBag(part, owner, seen)
    } else if (ts.isParenthesizedTypeNode(type)) {
      collectBag(type.type, owner, seen)
    } else if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
      const local = localTypes.get(type.typeName.text)
      if (local && !seen.has(type.typeName.text)) {
        seen.add(type.typeName.text)
        collectBag(local, owner, seen)
      }
    }
  }
  /** Mode flags a caller sets by calling a public callable named `name`. */
  const collectCallableFlags = (
    owner: string,
    name: string,
    params: ts.NodeArray<ts.ParameterDeclaration>,
    node: ts.Node,
  ): void => {
    if (/^(?:enable|disable)[A-Z]/.test(name) && params.length === 0) {
      addFlag(name, `toggle`, node, owner)
    }
    const setterKind =
      params.length === 1 ? switchKind(params[0]!.type) : undefined
    if (/^set[A-Z]/.test(name) && setterKind) {
      addFlag(
        name[3]!.toLowerCase() + name.slice(4),
        setterKind,
        params[0]!,
        owner,
      )
    }
    for (const param of params) {
      if (param.type) collectBag(param.type, owner, new Set())
    }
  }

  for (const stmt of sf.statements) {
    if (
      ts.isExportDeclaration(stmt) &&
      stmt.moduleSpecifier &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      !stmt.isTypeOnly
    ) {
      const from = stmt.moduleSpecifier.text
      const clause = stmt.exportClause
      if (!clause) reexports.push({ name: `*`, imported: `*`, from })
      else if (ts.isNamespaceExport(clause)) {
        reexports.push({ name: clause.name.text, imported: `*`, from })
      } else {
        for (const el of clause.elements) {
          if (el.isTypeOnly) continue
          const imported = (el.propertyName ?? el.name).text
          reexports.push({ name: el.name.text, imported, from })
        }
      }
    }
    if (
      ts.isExportDeclaration(stmt) &&
      stmt.exportClause &&
      ts.isNamedExports(stmt.exportClause) &&
      !stmt.moduleSpecifier
    ) {
      for (const el of stmt.exportClause.elements) {
        const local = (el.propertyName ?? el.name).text
        if (stmt.isTypeOnly || el.isTypeOnly) continue
        const names = listedValues.get(local) ?? []
        names.push(el.name.text)
        listedValues.set(local, names)
      }
    }
    if (ts.isClassDeclaration(stmt) && stmt.name) {
      localClasses.add(stmt.name.text)
    }
    if (ts.isInterfaceDeclaration(stmt)) {
      localTypes.set(stmt.name.text, stmt)
    }
    if (ts.isTypeAliasDeclaration(stmt)) {
      localTypes.set(stmt.name.text, stmt.type)
    }
    if (!ts.isVariableStatement(stmt)) continue
    const isLet = (stmt.declarationList.flags & ts.NodeFlags.Let) !== 0
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name)) continue
      const name = decl.name.text
      if (
        (isLet && writes.assigned.has(name)) ||
        isMutableContainerInit(decl.initializer) ||
        (decl.initializer !== undefined &&
          ts.isObjectLiteralExpression(decl.initializer) &&
          writes.propertyWritten.has(name))
      ) {
        mutableNames.add(decl.name.text)
        mutableDecls.push({
          name: decl.name.text,
          location: `${fileName}:${lineOf(sf, decl)}`,
        })
      }
    }
  }

  const recordUnit = (
    id: string,
    exported: boolean,
    bodies: ReadonlyArray<ts.Node | undefined>,
    classScope?: {
      readonly className: string
      readonly fields: ReadonlySet<string>
    },
  ) => {
    const calls = new Set<string>()
    const touches = new Set<string>()
    const beforeStmts = statementCount
    const visit = (node: ts.Node, insideLoop: boolean) => {
      if (ts.isStatement(node)) statementCount++
      if (ts.isTryStatement(node) && node.finallyBlock) {
        hasTryFinallyInFile = true
      }
      if (ts.isThrowStatement(node)) {
        throwLocations.push(`${fileName}:${lineOf(sf, node)}`)
      }
      if (
        classScope &&
        ts.isPropertyAccessExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ThisKeyword &&
        classScope.fields.has(node.name.text)
      ) {
        touches.add(`${classScope.className}.${node.name.text}`)
      }
      if (ts.isIdentifier(node)) {
        if (mutableNames.has(node.text)) touches.add(node.text)
        if (HOST_GLOBALS.has(node.text)) hostGuards.add(node.text)
      }
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind
        if (op === ts.SyntaxKind.InstanceOfKeyword) {
          redFlags.push({
            kind: `instanceof-check`,
            location: `${fileName}:${lineOf(sf, node)}`,
          })
        } else if (
          (op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
            op === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
          ((ts.isIdentifier(node.right) && node.right.text === `undefined`) ||
            (ts.isIdentifier(node.left) && node.left.text === `undefined`))
        ) {
          redFlags.push({
            kind: `undefined-equality-guard`,
            location: `${fileName}:${lineOf(sf, node)}`,
          })
        }
      }
      if (
        insideLoop &&
        ts.isNewExpression(node) &&
        ts.isIdentifier(node.expression) &&
        (node.expression.text === `Map` || node.expression.text === `Set`)
      ) {
        redFlags.push({
          kind: `clone-in-loop`,
          location: `${fileName}:${lineOf(sf, node)}`,
        })
      }
      if (ts.isCallExpression(node)) {
        const loc = `${fileName}:${lineOf(sf, node)}`
        let calleeName = ``
        let callId = ``
        if (ts.isIdentifier(node.expression)) {
          calleeName = node.expression.text
          callId = calleeName
        } else if (ts.isPropertyAccessExpression(node.expression)) {
          calleeName = node.expression.name.text
          const receiver = node.expression.expression
          const owner =
            receiver.kind === ts.SyntaxKind.ThisKeyword
              ? classScope?.className
              : ts.isIdentifier(receiver) && localClasses.has(receiver.text)
                ? receiver.text
                : undefined
          callId = owner ? `${owner}.${calleeName}` : calleeName
        }
        if (calleeName) {
          calls.add(callId)
          if (callId === id) {
            redFlags.push({ kind: `recursive-call`, location: loc })
          }
          if (TIMER_FNS.has(calleeName)) {
            redFlags.push({ kind: `timer-or-microtask`, location: loc })
          }
          if (calleeName === `getOwnPropertyDescriptors`) {
            redFlags.push({ kind: `descriptor-copy`, location: loc })
          }
          if (calleeName === `compareDocumentPosition`) {
            redFlags.push({ kind: `dom-position-scan`, location: loc })
          }
          if (insideLoop && calleeName === `shift`) {
            redFlags.push({ kind: `shift-in-loop`, location: loc })
          }
          if (
            SPREAD_CALL_FNS.has(calleeName) &&
            node.arguments.some((a) => ts.isSpreadElement(a))
          ) {
            redFlags.push({ kind: `spread-in-call`, location: loc })
          }
        }
      }
      const nextLoop = insideLoop || LOOP_KINDS.has(node.kind)
      ts.forEachChild(node, (child) => visit(child, nextLoop))
    }
    for (const body of bodies) if (body) visit(body, false)
    units.push({
      id,
      file: fileName,
      exported,
      weight: Math.max(1, statementCount - beforeStmts + touches.size),
      calls: [...calls].sort(),
      touchesState: [...touches].sort(),
    })
  }

  for (const stmt of sf.statements) {
    const hasExportModifier = hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
    /** The public names of a local value declaration (empty when unpublished). */
    const publicNames = (local: string): ReadonlyArray<string> => [
      ...(hasExportModifier ? [local] : []),
      ...(listedValues.get(local) ?? []),
    ]
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      const name = stmt.name.text
      const names = publicNames(name)
      for (const publicName of names) {
        exportedSymbols.push({
          name: publicName,
          kind: `function`,
          location: `${fileName}:${lineOf(sf, stmt)}`,
        })
      }
      if (names.length > 0) {
        collectCallableFlags(names[0]!, names[0]!, stmt.parameters, stmt)
      }
      recordUnit(name, names.length > 0, [stmt.body])
      continue
    }
    if (ts.isClassDeclaration(stmt) && stmt.name) {
      const className = stmt.name.text
      const classFields = new Set<string>()
      for (const member of stmt.members) {
        if (
          ts.isPropertyDeclaration(member) &&
          (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name))
        ) {
          classFields.add(member.name.text)
        }
      }
      const classNames = publicNames(className)
      for (const publicName of classNames) {
        exportedSymbols.push({
          name: publicName,
          kind: `class`,
          location: `${fileName}:${lineOf(sf, stmt)}`,
        })
      }
      // Callable public members: methods, accessors (a getter and setter of
      // one name are one member), and properties holding a function.
      const callableMembers = new Map<
        string,
        { line: number; bodies: Array<ts.Node | undefined> }
      >()
      for (const member of stmt.members) {
        if (ts.isConstructorDeclaration(member) && classNames.length > 0) {
          collectCallableFlags(
            classNames[0]!,
            `constructor`,
            member.parameters,
            member,
          )
        }
        // The function a caller invokes through this member, if any.
        const fn =
          ts.isMethodDeclaration(member) ||
          ts.isGetAccessorDeclaration(member) ||
          ts.isSetAccessorDeclaration(member)
            ? member
            : ts.isPropertyDeclaration(member) &&
                member.initializer &&
                (ts.isArrowFunction(member.initializer) ||
                  ts.isFunctionExpression(member.initializer))
              ? member.initializer
              : null
        if (
          fn === null ||
          member.name === undefined ||
          !ts.isIdentifier(member.name) ||
          hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
          hasModifier(member, ts.SyntaxKind.ProtectedKeyword)
        ) {
          continue
        }
        if (classNames.length > 0) {
          collectCallableFlags(
            `${classNames[0]!}.${member.name.text}`,
            member.name.text,
            fn.parameters,
            member,
          )
        }
        const entry = callableMembers.get(member.name.text)
        if (entry) entry.bodies.push(fn.body)
        else {
          callableMembers.set(member.name.text, {
            line: lineOf(sf, member),
            bodies: [fn.body],
          })
        }
      }
      for (const [memberName, { line, bodies }] of callableMembers) {
        for (const publicName of classNames) {
          exportedSymbols.push({
            name: `${publicName}.${memberName}`,
            kind: `method`,
            location: `${fileName}:${line}`,
          })
        }
        recordUnit(
          `${className}.${memberName}`,
          classNames.length > 0,
          bodies,
          {
            className,
            fields: classFields,
          },
        )
      }
      continue
    }
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) {
          // A destructuring declaration publishes every name it binds.
          for (const bound of boundNames(decl.name)) {
            for (const publicName of publicNames(bound)) {
              exportedSymbols.push({
                name: publicName,
                kind: `value`,
                location: `${fileName}:${lineOf(sf, decl)}`,
              })
            }
          }
          continue
        }
        const name = decl.name.text
        const names = publicNames(name)
        for (const publicName of names) {
          exportedSymbols.push({
            name: publicName,
            kind: `value`,
            location: `${fileName}:${lineOf(sf, decl)}`,
          })
        }
        if (
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) ||
            ts.isFunctionExpression(decl.initializer))
        ) {
          if (names.length > 0) {
            collectCallableFlags(
              names[0]!,
              names[0]!,
              decl.initializer.parameters,
              decl,
            )
          }
          recordUnit(name, names.length > 0, [decl.initializer.body])
        }
      }
    }
  }

  const moduleMutableState: Array<ModuleMutableStateInfo> = mutableDecls.map(
    (d) => ({ ...d, hasTryFinallyInFile }),
  )
  const conceptualWeight =
    1 +
    exportedSymbols.length +
    2 * modeFlags.length +
    2 * moduleMutableState.length +
    throwLocations.length +
    2 * redFlags.length +
    Math.ceil(statementCount / 25)

  const runtimeModes: Array<string> = []
  for (const [mode, re] of RUNTIME_MODE_RULES) {
    if (re.test(text)) runtimeModes.push(mode)
  }

  return {
    file: fileName,
    exports: exportedSymbols,
    modeFlags,
    throwLocations,
    moduleMutableState,
    reexports,
    redFlags,
    hostGuards: [...hostGuards].sort(),
    runtimeModes,
    units,
    conceptualWeight,
  }
}

export function reconcileSurface(
  input: ReconcileSurfaceInput,
): ReconciledSurface {
  const astExports = new Set<string>()
  /** A source binding → the names barrels re-export it under. */
  const reexportedAs = new Map<string, Array<string>>()
  for (const file of input.astFiles) {
    for (const exp of file.exports) astExports.add(exp.name)
    for (const r of file.reexports) {
      if (r.imported === `*`) continue
      reexportedAs.set(r.imported, [
        ...(reexportedAs.get(r.imported) ?? []),
        r.name,
      ])
    }
  }

  const publicApis = new Set<string>()
  const internalOnly = new Set<string>()
  if (input.runtimeExports === null) {
    for (const name of astExports) publicApis.add(name)
    for (const names of reexportedAs.values()) {
      for (const name of names) publicApis.add(name)
    }
  } else {
    const runtimeSet = new Set(input.runtimeExports)
    for (const rt of runtimeSet) publicApis.add(rt)
    for (const name of astExports) {
      const root = name.split(`.`)[0]!
      // Public under its own name, or under a name a barrel re-exports it as.
      const isPublic = [root, ...(reexportedAs.get(root) ?? [])].some((n) =>
        runtimeSet.has(n),
      )
      if (isPublic) publicApis.add(name)
      else internalOnly.add(name)
    }
  }

  // A mode flag is public exactly when the API a caller sets it through is.
  const modeFlags = new Set<string>()
  for (const file of input.astFiles) {
    for (const flag of file.modeFlags) {
      if (publicApis.has(flag.owner)) modeFlags.add(flag.name)
    }
  }

  const productionBundle =
    input.distFiles.find((f) => PROD_BUNDLE_RE.test(f)) ?? null
  // No built-in twin list: the caller names the candidates (the scan derives
  // them from the devDependencies the target's own docs mention).
  const candidates = new Set(input.referenceTwinCandidates ?? [])
  const referenceTwins = [
    ...new Set(input.devDependencies.filter((d) => candidates.has(d))),
  ].sort()

  return {
    runtimeVerified: input.runtimeExports !== null,
    publicApis: [...publicApis].sort(),
    internalOnly: [...internalOnly].sort(),
    modeFlags: [...modeFlags].sort(),
    productionBundle,
    referenceTwins,
  }
}

export function buildApiCouplingGraph(
  units: ReadonlyArray<CallGraphUnit>,
): Array<ApiCouplingEdge> {
  const byId = new Map<string, CallGraphUnit>()
  for (const u of units) byId.set(u.id, u)

  const exported = [...byId.values()]
    .filter((u) => u.exported)
    .sort((a, b) => a.id.localeCompare(b.id))

  const reachHelpers = new Map<string, Set<string>>()
  const reachStates = new Map<string, Set<string>>()
  const directCalls = new Map<string, Set<string>>()

  for (const api of exported) {
    const helpers = new Set<string>()
    const states = new Set<string>(api.touchesState)
    directCalls.set(api.id, new Set<string>(api.calls))
    const queue = [...api.calls]
    const visited = new Set<string>([api.id])
    while (queue.length > 0) {
      const next = queue.pop()!
      if (visited.has(next)) continue
      visited.add(next)
      const target = byId.get(next)
      if (!target) continue
      for (const s of target.touchesState) states.add(s)
      if (!target.exported) helpers.add(target.id)
      for (const c of target.calls) queue.push(c)
    }
    reachHelpers.set(api.id, helpers)
    reachStates.set(api.id, states)
  }

  const edges: Array<ApiCouplingEdge> = []
  for (const [i, a] of exported.entries()) {
    for (let j = i + 1; j < exported.length; j++) {
      const b = exported[j]!
      const statesA = reachStates.get(a.id)!
      const statesB = reachStates.get(b.id)!
      const sharedStates = [...statesA].filter((s) => statesB.has(s)).sort()
      const helpersA = reachHelpers.get(a.id)!
      const helpersB = reachHelpers.get(b.id)!
      const sharedHelpers = [...helpersA].filter((h) => helpersB.has(h))
      const isDirect =
        directCalls.get(a.id)!.has(b.id) || directCalls.get(b.id)!.has(a.id)

      const reasons: Array<CouplingReason> = []
      let weight = 0
      if (sharedStates.length > 0) {
        reasons.push(`shared-state`)
        weight += 4 * sharedStates.length
      }
      if (isDirect) {
        reasons.push(`direct-call`)
        weight += 3
      }
      if (sharedHelpers.length > 0) {
        reasons.push(`shared-helper`)
        weight += 2 * sharedHelpers.length
      }
      if (weight > 0) {
        edges.push({
          from: a.id,
          to: b.id,
          weight,
          reasons,
          sharedStates,
        })
      }
    }
  }
  return edges
}

function computeModularity(
  nodeIds: ReadonlyArray<string>,
  edges: ReadonlyArray<ApiCouplingEdge>,
  commOf: ReadonlyMap<string, number>,
): number {
  let twoM = 0
  const deg = new Map<string, number>()
  for (const e of edges) {
    twoM += 2 * e.weight
    deg.set(e.from, (deg.get(e.from) ?? 0) + e.weight)
    deg.set(e.to, (deg.get(e.to) ?? 0) + e.weight)
  }
  if (twoM === 0) return 0
  let sum = 0
  for (const e of edges) {
    if (commOf.get(e.from) === commOf.get(e.to)) sum += 2 * e.weight
  }
  const commDeg = new Map<number, number>()
  for (const id of nodeIds) {
    const c = commOf.get(id)!
    commDeg.set(c, (commDeg.get(c) ?? 0) + (deg.get(id) ?? 0))
  }
  for (const kd of commDeg.values()) sum -= (kd * kd) / twoM
  return sum / twoM
}

export function clusterApiGraph(
  apiUnits: ReadonlyArray<{
    readonly id: string
    readonly weight: number
    readonly touchesState?: ReadonlyArray<string>
  }>,
  edges: ReadonlyArray<ApiCouplingEdge>,
  options?: { readonly maxClusterWeight?: number },
): ApiClusterResult {
  if (apiUnits.length === 0) {
    return { clusters: [], crossBoundaryEdges: [], modularityQ: 0 }
  }
  const maxClusterWeight = options?.maxClusterWeight ?? Number.POSITIVE_INFINITY
  const weightOf = new Map<string, number>()
  const statesOf = new Map<string, Set<string>>()
  for (const u of apiUnits) {
    weightOf.set(u.id, (weightOf.get(u.id) ?? 0) + u.weight)
    const st = statesOf.get(u.id) ?? new Set<string>()
    for (const s of u.touchesState ?? []) st.add(s)
    statesOf.set(u.id, st)
  }
  const nodeIds = [...weightOf.keys()].sort((a, b) => a.localeCompare(b))
  const adj = new Map<string, Array<{ to: string; weight: number }>>()
  const deg = new Map<string, number>()

  for (const id of nodeIds) {
    adj.set(id, [])
    deg.set(id, 0)
  }

  let twoM = 0
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) {
      throw new RangeError(
        `clusterApiGraph edge ${e.from} -> ${e.to} names an id that is not an API unit`,
      )
    }
    adj.get(e.from)!.push({ to: e.to, weight: e.weight })
    adj.get(e.to)!.push({ to: e.from, weight: e.weight })
    deg.set(e.from, deg.get(e.from)! + e.weight)
    deg.set(e.to, deg.get(e.to)! + e.weight)
    twoM += 2 * e.weight
  }

  const commOf = new Map<string, number>()
  const commWeight = new Map<number, number>()
  const commDeg = new Map<number, number>()
  for (const [idx, id] of nodeIds.entries()) {
    commOf.set(id, idx)
    commWeight.set(idx, weightOf.get(id)!)
    commDeg.set(idx, deg.get(id)!)
  }

  if (twoM > 0) {
    for (const _pass of nodeIds) {
      let moved = false
      for (const u of nodeIds) {
        const curComm = commOf.get(u)!
        const ku = deg.get(u)!
        const wu = weightOf.get(u)!
        const neighborWeights = new Map<number, number>()
        for (const { to, weight } of adj.get(u)!) {
          const c = commOf.get(to)!
          neighborWeights.set(c, (neighborWeights.get(c) ?? 0) + weight)
        }
        const kInCur = neighborWeights.get(curComm) ?? 0
        const totCurWithoutU = commDeg.get(curComm)! - ku
        let bestComm = curComm
        let bestDelta = 0
        for (const [candComm, kInCand] of neighborWeights) {
          if (candComm === curComm) continue
          if (commWeight.get(candComm)! + wu > maxClusterWeight) continue
          const totCand = commDeg.get(candComm)!
          const delta =
            (2 * (kInCand - kInCur) -
              (2 * ku * (totCand - totCurWithoutU)) / twoM) /
            twoM
          if (delta > bestDelta) {
            bestDelta = delta
            bestComm = candComm
          }
        }
        if (bestComm !== curComm) {
          commOf.set(u, bestComm)
          commWeight.set(curComm, commWeight.get(curComm)! - wu)
          commWeight.set(bestComm, commWeight.get(bestComm)! + wu)
          commDeg.set(curComm, commDeg.get(curComm)! - ku)
          commDeg.set(bestComm, commDeg.get(bestComm)! + ku)
          moved = true
        }
      }
      if (!moved) break
    }
  }

  const grouped = new Map<number, Array<string>>()
  for (const id of nodeIds) {
    const c = commOf.get(id)!
    const list = grouped.get(c) ?? []
    list.push(id)
    grouped.set(c, list)
  }

  const clusters: Array<ApiCluster> = [...grouped.values()].map((apis) => {
    const sortedApis = [...apis].sort()
    const states = new Set<string>()
    let weight = 0
    for (const a of sortedApis) {
      weight += weightOf.get(a)!
      for (const s of statesOf.get(a)!) states.add(s)
    }
    return {
      id: `cluster-${sortedApis[0]!}`,
      apis: sortedApis,
      sharedStates: [...states].sort(),
      weight,
    }
  })

  const crossBoundaryEdges = edges.filter(
    (e) => commOf.get(e.from) !== commOf.get(e.to),
  )
  const modularityQ = computeModularity(nodeIds, edges, commOf)
  return { clusters, crossBoundaryEdges, modularityQ }
}

/** Up to this many flags the scaffold enumerates every combination. */
const FULL_HYPERCUBE_MAX_FLAGS = 8

/**
 * A design that covers every mode flag: the full Gray-code hypercube while it
 * stays small (2^8 = 256 cells), a pairwise covering array beyond.
 */
function modeFlagDesign(modeFlags: ReadonlyArray<string>): string {
  if (modeFlags.length === 0) return `[]`
  if (modeFlags.length <= FULL_HYPERCUBE_MAX_FLAGS) {
    return `grayCodeHypercube(${JSON.stringify(modeFlags)})`
  }
  const levels = Object.fromEntries(modeFlags.map((f) => [f, [false, true]]))
  return `coveringArray2(${JSON.stringify(levels)})`
}

export function renderGeneratorsScaffold(
  input: GeneratorsScaffoldInput,
): string {
  return [
    `import { writeFileSync } from 'node:fs'`,
    `import { fileURLToPath, pathToFileURL } from 'node:url'`,
    `import fc from 'fast-check'`,
    `import { CLIFF_ATTRACTORS, coveringArray2, edgeKeys, edgeNumbers, edgeStrings, grayCodeHypercube, logLadder, makeFixturePool, materializeTwin, metamorphicTwinPlan, positionalEdit, regimeGrid, withCliffs } from ${JSON.stringify(input.combinatorsPath)}`,
    `import { validateCartographyPackage } from ${JSON.stringify(input.cartographyPath)}`,
    `import * as target from ${JSON.stringify(input.targetEntryPath)}`,
    ``,
    `export function buildDoeGrids() {`,
    `  return {`,
    `    ladder: logLadder(10, 1000, 4),`,
    `    regime: regimeGrid([50, 200], [0.01, 0.25, 1]),`,
    `    hypercube: ${modeFlagDesign(input.modeFlags)},`,
    `  }`,
    `}`,
    ``,
    `export function buildCartographyPackage() {`,
    `  const mainArb = fc.record({ n: withCliffs(fc.integer({ min: 1, max: 16 }), CLIFF_ATTRACTORS.fastPropertyKeys.slice(0, 3)), key: edgeKeys() })`,
    `  return {`,
    `    surface: {`,
    `      apis: ${JSON.stringify(input.apis)},`,
    `      modeFlags: ${JSON.stringify(input.modeFlags)},`,
    `      metamorphicFamilies: ${JSON.stringify(input.metamorphicFamilies)},`,
    `    },`,
    `    declaredStates: ${JSON.stringify(input.declaredStates)},`,
    `    generators: [`,
    `      {`,
    `        name: 'gen-core',`,
    `        arbitrary: mainArb,`,
    `        probe(h) { void target; void h; return { attemptedActions: 1, executedActions: 1 } },`,
    `        reached(h) { return h.n >= 64 ? ${JSON.stringify(input.declaredStates)} : [] },`,
    `        constructed: [{ name: 'hit-cliff', history: { n: 64, key: 'k' }, enters: ${JSON.stringify(input.declaredStates)} }],`,
    `        fixed: [{ name: 'baseline', history: { n: 4, key: 'a' } }],`,
    `        covers: { apis: ${JSON.stringify(input.apis)}, modeFlags: ${JSON.stringify(input.modeFlags)}, metamorphicFamilies: ${JSON.stringify(input.metamorphicFamilies)} },`,
    `      },`,
    `    ],`,
    `    exclusions: [{ name: 'ex-invalid-n', generatorName: 'gen-core', kind: 'grammar', value: { n: 0, key: 'a' } }],`,
    `    probes: [{ name: 'baseline-probe', runPositiveControl: () => 1 }],`,
    `  }`,
    `}`,
    ``,
    `if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {`,
    `  const receipt = validateCartographyPackage(buildCartographyPackage(), { runsPerGenerator: 25, minActionRatio: 0.5, seed: 20261216 })`,
    `  writeFileSync(fileURLToPath(new URL('./validation-receipt.json', import.meta.url)), JSON.stringify(receipt, null, 2))`,
    `  console.log(JSON.stringify({ ok: receipt.ok, failures: receipt.failures.length }))`,
    `  if (!receipt.ok) process.exitCode = 1`,
    `}`,
    ``,
  ].join(`\n`)
}

export function renderSurfaceMap(input: SurfaceMapRenderInput): string {
  const lines: Array<string> = [
    `# Surface Map — ${input.packageName}`,
    ``,
    `- **Entry:** \`${input.entryPath}\``,
    `- **Public APIs (${input.publicApis.length}):** ${input.publicApis.map((a) => `\`${a}\``).join(`, `)}`,
    `- **Mode Flags (${input.modeFlags.length}):** ${input.modeFlags.map((f) => `\`${f}\``).join(`, `)}`,
    ``,
    `## Subsystem Clusters`,
  ]
  for (const c of input.clusters) {
    lines.push(
      `- **${c.id}** (weight ${c.weight}): ${c.apis.map((a) => `\`${a}\``).join(`, `)}${c.sharedStates.length > 0 ? ` — shared state: ${c.sharedStates.join(`, `)}` : ``}`,
    )
  }
  if (input.crossBoundaryEdges.length > 0) {
    lines.push(``, `## Cross-Boundary Coupling`)
    for (const e of input.crossBoundaryEdges) {
      lines.push(
        `- \`${e.from}\` ↔ \`${e.to}\` (w=${e.weight}, ${e.reasons.join(`+`)})`,
      )
    }
  }
  if (input.redFlags.length > 0) {
    lines.push(``, `## Static AST Red Flags`)
    for (const r of input.redFlags) {
      lines.push(`- \`${r.kind}\` at \`${r.location}\``)
    }
  }
  return `${lines.join(`\n`)}\n`
}
