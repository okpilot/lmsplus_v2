// Reads the app code for `results-and-errors.test.ts` and `browser-clock.test.ts`, which name the rules
// and what is not covered.
import ts from 'typescript'
import {
  EndpointReader,
  hasBody,
  isActionFile,
  isDeclaredAs,
  nodesOf,
  passesSignalOn,
  repoPath,
} from './endpoint-analysis'

type Files = Map<string, ts.SourceFile>

// ---- Server files ----

export const isClientFile = (file: ts.SourceFile) =>
  /^(['"])use client\1/.test(file.statements[0]?.getText() ?? '')

const isTypeList = (names: ts.NamedImportBindings | ts.NamedExportBindings | undefined) =>
  names !== undefined &&
  (ts.isNamedImports(names) || ts.isNamedExports(names)) &&
  names.elements.length > 0 &&
  [...names.elements].every((item) => item.isTypeOnly)

/** True for the path in `import(…)`, and in an import or a re-export of more than types. */
function isLoaded({ parent }: ts.StringLiteral): boolean {
  if (ts.isImportDeclaration(parent)) {
    const { phaseModifier, name, namedBindings } = parent.importClause ?? {}
    return phaseModifier !== ts.SyntaxKind.TypeKeyword && (!!name || !isTypeList(namedBindings))
  }
  if (ts.isExportDeclaration(parent)) return !parent.isTypeOnly && !isTypeList(parent.exportClause)
  return ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword
}

/** `roots` and all of `files` that they import, but no server action. */
export function loadedFrom(
  roots: ts.SourceFile[],
  program: ts.Program,
  files: Files,
): Set<ts.SourceFile> {
  const checker = program.getTypeChecker()
  const appFiles = new Set(files.values())
  const client = new Set<ts.SourceFile>()
  const visit = (file: ts.SourceFile) => {
    if (client.has(file) || !appFiles.has(file) || isActionFile(file)) return
    client.add(file)
    for (const node of nodesOf(file)) {
      if (!ts.isStringLiteral(node) || !isLoaded(node)) continue
      const target = checker.getSymbolAtLocation(node)?.valueDeclaration
      if (target && ts.isSourceFile(target)) visit(target)
    }
  }
  for (const file of roots) visit(file)
  return client
}

/** The files without those that the browser gets: `'use client'` files and all that they import. */
export function serverFiles(program: ts.Program, files: Files): Files {
  const client = loadedFrom([...files.values()].filter(isClientFile), program, files)
  return new Map([...files].filter(([, file]) => !client.has(file)))
}

// ---- Nodes ----

/** `<path>:<name of the function around the node> <text>` */
export function problem(node: ts.Node, text: string): string {
  let around: ts.Node | undefined = node
  let name: string | undefined
  while (around && !name) {
    if (hasBody(around)) {
      const named = ts.isVariableDeclaration(around.parent) ? around.parent : around
      name = ts.getNameOfDeclaration(named)?.getText()
    }
    around = around.parent
  }
  return `${repoPath(node.getSourceFile())}:${name ?? 'file'} ${text}`
}

const isBinary = (node: ts.Node, operator: ts.SyntaxKind): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === operator

/** The largest expression with the same value: with brackets, casts, `!`, and as a part of `?:` or `??`. */
function sameValue(node: ts.Node): ts.Node {
  const { parent } = node
  const isSame =
    ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    (ts.isConditionalExpression(parent) && parent.condition !== node) ||
    isBinary(parent, ts.SyntaxKind.QuestionQuestionToken)
  return isSame ? sameValue(parent) : node
}

const isLiteralPart = ({ parent }: ts.Node) =>
  ts.isPropertyAssignment(parent) ||
  ts.isShorthandPropertyAssignment(parent) ||
  ts.isSpreadAssignment(parent) ||
  ts.isArrayLiteralExpression(parent) ||
  ts.isObjectLiteralExpression(parent)

/** True on the left side of an `=`, also inside a pattern. */
const isAssigned = (node: ts.Node): boolean =>
  isBinary(node.parent, ts.SyntaxKind.EqualsToken)
    ? node.parent.left === node
    : isLiteralPart(node) && isAssigned(node.parent)

/** True when the code around a value returns it, throws it or passes it on. */
function isPassedOn(value: ts.Node): boolean {
  const { parent } = value
  if (ts.isCallExpression(parent)) return parent.expression !== value
  if (isLiteralPart(value)) return !isAssigned(value)
  return ts.isReturnStatement(parent) || ts.isThrowStatement(parent) || ts.isArrowFunction(parent)
}

/** True for the name of a property, and for a value of which the code reads a property. */
function isPartOfName(node: ts.Node): boolean {
  const value = sameValue(node)
  const { parent } = value
  if (ts.isElementAccessExpression(parent)) return parent.expression === value
  return (
    ts.isPropertyAccessExpression(parent) ||
    (ts.isPropertyAssignment(parent) && parent.name === value)
  )
}

/** The nodes of `root` without the code of the functions inside it. */
function ownNodes(root: ts.Node): ts.Node[] {
  const nodes = [root]
  ts.forEachChild(root, (child) => {
    if (!ts.isFunctionLike(child)) nodes.push(...ownNodes(child))
  })
  return nodes
}

const isBinding = (node: ts.Node): node is ts.BindingElement | ts.VariableDeclaration =>
  ts.isVariableDeclaration(node) ||
  ts.isBindingElement(node) ||
  (ts.isParameter(node) && hasBody(node.parent))

const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
])

/** A function of the app: its name, its file and the position of the argument that may be raw text. */
export type KnownFunction = readonly [name: string, path: string, rawArgument: number]

const isOfSchemaCheck = (type: ts.Type) =>
  (type.symbol?.declarations ?? []).some((node) =>
    node.getSourceFile().fileName.includes('/node_modules/zod/'),
  )

export class ResultReader {
  private readonly checker: ts.TypeChecker
  private readonly calls: EndpointReader
  /** The entries of `safeFunctions` that got an error text. */
  readonly usedFunctions = new Set<KnownFunction>()

  constructor(
    program: ts.Program,
    private readonly safeFunctions: readonly KnownFunction[],
  ) {
    this.checker = program.getTypeChecker()
    this.calls = new EndpointReader(program)
  }

  // ---- Types ----

  private propertyType(type: ts.Type, name: string): ts.Type | undefined {
    const property = this.checker.getPropertyOfType(type, name)
    return property && this.checker.getTypeOfSymbol(property)
  }

  /** An object with `message: string`, without the issues of a schema check: their texts are ours. */
  private isErrorType(type: ts.Type): boolean {
    const message = this.propertyType(type, 'message')
    if (!message || !(message.flags & ts.TypeFlags.StringLike)) return false
    return !isOfSchemaCheck(type) || !this.propertyType(type, 'path')
  }

  private isErrorValue(node: ts.Node): boolean {
    const type = this.checker.getTypeAtLocation(node)
    return (type.isUnion() ? type.types : [type]).some((part) => this.isErrorType(part))
  }

  /** `error` is null or an error, and `data` or `count` stands beside it. */
  private isResponse(type: ts.Type): boolean {
    if (!this.propertyType(type, 'data') && !this.propertyType(type, 'count')) return false
    const errorOrNull = this.propertyType(type, 'error')
    if (!errorOrNull) return false
    const error = this.checker.getNonNullableType(errorOrNull)
    return this.isErrorType(error) && !isOfSchemaCheck(error)
  }

  private isResponseAt = (node: ts.Node) => this.isResponse(this.checker.getTypeAtLocation(node))

  // ---- Database errors ----

  /** Each awaited response, and each other variable, parameter or list part that holds one. */
  private responses(file: ts.SourceFile): (ts.AwaitExpression | ts.BindingElement)[] {
    const nodes = nodesOf(file)
    const awaited = nodes.filter((node) => ts.isAwaitExpression(node) && this.isResponseAt(node))
    const users = new Set(awaited.map((node) => sameValue(node).parent))
    const bound = nodes.filter(
      (node) => isBinding(node) && !users.has(node) && this.isResponseAt(node.name),
    )
    return [...awaited, ...bound] as (ts.AwaitExpression | ts.BindingElement)[]
  }

  countResponses = (file: ts.SourceFile) => this.responses(file).length

  uncheckedResponses(file: ts.SourceFile): string[] {
    return this.responses(file)
      .filter((node) =>
        ts.isAwaitExpression(node) ? !this.looksAtError(node) : !this.bindsError(node.name),
      )
      .map((node) => problem(node, 'does not look at the error of a response'))
  }

  /** True when the code around a response reads its `error`, returns it or passes it on. */
  private looksAtError(response: ts.Node, seen = new Set<ts.Symbol>()): boolean {
    const value = sameValue(response)
    const user = value.parent
    if (ts.isPropertyAccessExpression(user)) return user.name.text === 'error'
    if (ts.isElementAccessExpression(user))
      return ts.isStringLiteral(user.argumentExpression) && user.argumentExpression.text === 'error'
    if (ts.isVariableDeclaration(user)) return this.bindsError(user.name, seen)
    if (isBinary(user, ts.SyntaxKind.EqualsToken))
      return user.right === value && this.bindsError(user.left, seen)
    return isPassedOn(value)
  }

  /** True when a name or a pattern that gets a response takes its `error`, now or in a later use. */
  private bindsError(target: ts.Node, seen = new Set<ts.Symbol>()): boolean {
    if (ts.isObjectBindingPattern(target))
      return target.elements.some((item) => (item.propertyName ?? item.name).getText() === 'error')
    if (ts.isObjectLiteralExpression(target))
      return target.properties.some((item) => item.name?.getText() === 'error')
    const symbol = this.checker.getSymbolAtLocation(target)
    if (!symbol || !ts.isIdentifier(target) || seen.has(symbol)) return false
    seen.add(symbol)
    return nodesOf(target.getSourceFile()).some(
      (node) =>
        ts.isIdentifier(node) &&
        node !== target &&
        this.valueSymbol(node) === symbol &&
        this.looksAtError(node, seen),
    )
  }

  private valueSymbol(node: ts.Identifier): ts.Symbol | undefined {
    return ts.isShorthandPropertyAssignment(node.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
      : this.checker.getSymbolAtLocation(node)
  }

  // ---- Updates and deletes ----

  /** The type argument `Method` of a query builder. */
  private methodOf(type: ts.Type): string | undefined {
    const parts = (type.isIntersection() ? type.types : [type]) as ts.TypeReference[]
    const [method] = parts.flatMap((part) => {
      const names = part.target?.typeParameters?.map((item) => item.symbol.name) ?? []
      const argument = this.checker.getTypeArguments(part)[names.indexOf('Method')]
      return argument?.isStringLiteral() ? argument.value : []
    })
    return method
  }

  private writes(file: ts.SourceFile): ts.AwaitExpression[] {
    return nodesOf(file)
      .filter((node) => ts.isAwaitExpression(node))
      .filter(({ expression }) =>
        /^(PATCH|DELETE)$/.test(this.methodOf(this.checker.getTypeAtLocation(expression)) ?? ''),
      )
  }

  countWrites = (file: ts.SourceFile) => this.writes(file).length

  blindWrites(file: ts.SourceFile): string[] {
    return this.writes(file)
      .filter((node) => {
        const data = this.propertyType(this.checker.getTypeAtLocation(node), 'data')
        return !data || (data.flags & ts.TypeFlags.Null) !== 0
      })
      .map((node) => problem(node, 'does not ask for the changed rows'))
  }

  // ---- Raw error text ----

  /** The raw error text in an answer; in an action or a route handler also a whole error or response. */
  rawErrors(file: ts.SourceFile): string[] {
    const isEndpoint = isActionFile(file) || /\/route\.tsx?$/.test(file.fileName)
    const answers = nodesOf(file).flatMap((node) => this.answersOf(node))
    const errors = answers.flatMap((answer) =>
      ownNodes(answer)
        .filter((node) => this.isErrorText(node) || (isEndpoint && this.isWholeError(node)))
        .filter((node) => !this.staysInside(node, answer, this.isKnownArgument)),
    )
    return [
      ...[...new Set(errors)].map((node) => problem(node, `returns ${node.getText()}`)),
      ...(isEndpoint ? this.returnedResponses(file) : []),
    ]
  }

  /** What a `return`, an arrow function or a redirect gives out. */
  private answersOf(node: ts.Node): readonly ts.Node[] {
    if (ts.isReturnStatement(node)) return [node]
    if (ts.isArrowFunction(node)) return ts.isBlock(node.body) ? [] : [node.body]
    if (!ts.isCallExpression(node)) return []
    const name = ts.getNameOfDeclaration(this.nextDeclaration(node))?.getText() ?? ''
    return /^(redirect|permanentRedirect)$/.test(name) ? node.arguments : []
  }

  /** The declaration of a called function or method of Next. */
  private nextDeclaration(call: ts.CallExpression): ts.Declaration | undefined {
    return this.calls
      .calledDeclarations(call)
      .find((node) => node.getSourceFile().fileName.includes('/node_modules/next/'))
  }

  private isErrorText(node: ts.Node): boolean {
    if (ts.isCallExpression(node)) {
      const { expression } = node
      return (
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'toString' &&
        this.isErrorValue(expression.expression)
      )
    }
    return (
      ts.isPropertyAccessExpression(node) &&
      /^(message|details|hint|stack)$/.test(node.name.text) &&
      this.isErrorValue(node.expression)
    )
  }

  private isWholeError(node: ts.Node): boolean {
    if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return false
    return !isPartOfName(node) && this.isErrorValue(node)
  }

  /** The whole responses in the answers of the exported functions. */
  private returnedResponses(file: ts.SourceFile): string[] {
    const exported = [...this.calls.exportsOf(file).values()].flatMap((fn) => fn?.body ?? [])
    return exported.flatMap((body) => {
      const own = ownNodes(body)
      const answers = ts.isBlock(body) ? own.filter((node) => ts.isReturnStatement(node)) : [body]
      return answers.flatMap((answer) =>
        ownNodes(answer)
          .filter((node) => this.isWholeResponse(node))
          .filter((node) => !this.staysInside(node, answer, this.isOnlyRead))
          .map((node) => problem(node, 'returns a whole response')),
      )
    })
  }

  private isWholeResponse(node: ts.Node): boolean {
    const isValue =
      ts.isAwaitExpression(node) ||
      ts.isIdentifier(node) ||
      ts.isPropertyAccessExpression(node) ||
      ts.isCallExpression(node)
    if (!isValue || isPartOfName(node) || ts.isAwaitExpression(sameValue(node).parent)) return false
    const type = this.checker.getAwaitedType(this.checker.getTypeAtLocation(node))
    return type !== undefined && this.isResponse(type)
  }

  /** A call that gets a response, and does not give a `Response` with it to the browser. */
  private isOnlyRead = (call: ts.CallExpression): boolean => {
    const type = this.checker.getAwaitedType(this.checker.getTypeAtLocation(call))
    return !/^(Next)?Response$/.test(type?.symbol?.name ?? '')
  }

  /** True when a table, a condition or a call that `keeps` it gets the value. */
  private staysInside(
    value: ts.Node,
    answer: ts.Node,
    keeps: (call: ts.CallExpression, argument: ts.Node) => boolean,
  ): boolean {
    for (let node = value; node !== answer; node = node.parent) {
      const { parent } = node
      if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true
      if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return true
      if (ts.isConditionalExpression(parent) && parent.condition === node) return true
      if (ts.isPrefixUnaryExpression(parent)) return true
      if (ts.isCallExpression(parent) && parent.expression !== node && keeps(parent, node))
        return true
    }
    return false
  }

  /** The raw argument of a known function. */
  private isKnownArgument = (call: ts.CallExpression, value: ts.Node): boolean => {
    const declarations = this.calls.calledDeclarations(call)
    const known = this.safeFunctions.find(([name, path]) =>
      declarations.some((node) => isDeclaredAs(node, name, path)),
    )
    if (!known || call.arguments[known[2]] !== value) return false
    this.usedFunctions.add(known)
    return true
  }

  // ---- Redirects in a catch ----

  /** True for a call of `redirect`, `permanentRedirect` or `notFound`, also through our functions. */
  private isSignal(call: ts.CallExpression, seen: Set<ts.Node>): boolean {
    const next = this.nextDeclaration(call)
    if (next)
      return (
        ts.isFunctionDeclaration(next) &&
        /^(redirect|permanentRedirect|notFound)$/.test(next.name?.text ?? '')
      )
    const called = this.calls.functionAmong(this.calls.calledDeclarations(call))
    const passed = call.arguments.filter(ts.isIdentifier).map((name) => this.calls.functionOf(name))
    return [called, ...passed].some((fn) => {
      if (!fn || seen.has(fn)) return false
      seen.add(fn)
      return this.hasSignal(fn, seen)
    })
  }

  private hasSignal(root: ts.Node, seen = new Set<ts.Node>()): boolean {
    return nodesOf(root).some((node) => ts.isCallExpression(node) && this.isSignal(node, seen))
  }

  /** The code that gets the error of a call with a signal: of `try … catch` and of `.catch(…)`. */
  private catches(file: ts.SourceFile): (ts.CatchClause | ts.FunctionLikeDeclaration)[] {
    return nodesOf(file).flatMap((node) => {
      if (ts.isTryStatement(node))
        return node.catchClause && this.hasSignal(node.tryBlock) ? node.catchClause : []
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return []
      const { name, expression } = node.expression
      const [handler] = node.arguments
      if (name.text !== 'catch' || !handler || !hasBody(handler)) return []
      return this.hasSignal(expression) ? handler : []
    })
  }

  countCatches = (file: ts.SourceFile) => this.catches(file).length

  swallowedSignals(file: ts.SourceFile): string[] {
    return this.catches(file)
      .filter((node) => {
        const [error, block] = ts.isCatchClause(node)
          ? [node.variableDeclaration?.name, node.block]
          : [node.parameters[0]?.name, node.body]
        return !block || !ts.isBlock(block) || !passesSignalOn(error, block)
      })
      .map((node) => problem(node, 'catches a redirect without unstable_rethrow first'))
  }
}
