// Reads the app code for `results-and-errors.test.ts`, which names the rules and what is not covered.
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

const isClientFile = (file: ts.SourceFile) =>
  /^(['"])use client\1/.test(file.statements[0]?.getText() ?? '')

/** True for the path in `import(…)`, and in an import or a re-export of more than types. */
function isLoaded({ parent }: ts.StringLiteral): boolean {
  if (ts.isImportDeclaration(parent))
    return parent.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword
  if (ts.isExportDeclaration(parent)) return !parent.isTypeOnly
  return ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword
}

/** The files without those that the browser gets: `'use client'` files and all that they import. */
export function serverFiles(program: ts.Program, files: Files): Files {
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
  for (const file of appFiles) if (isClientFile(file)) visit(file)
  return new Map([...files].filter(([, file]) => !client.has(file)))
}

// ---- Nodes ----

/** `<path>:<name of the function around the node> <text>` */
function problem(node: ts.Node, text: string): string {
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

/** The node that uses a value, past brackets, casts and `!`. */
function userOf({ parent }: ts.Node): ts.Node {
  const isWrapper =
    ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isNonNullExpression(parent)
  return isWrapper ? userOf(parent) : parent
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

/** A function of the app: its name and its file. */
export type KnownFunction = readonly [name: string, path: string]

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
  private isResponse(node: ts.Node): boolean {
    const type = this.checker.getTypeAtLocation(node)
    if (!this.propertyType(type, 'data') && !this.propertyType(type, 'count')) return false
    const errorOrNull = this.propertyType(type, 'error')
    if (!errorOrNull) return false
    const error = this.checker.getNonNullableType(errorOrNull)
    return this.isErrorType(error) && !isOfSchemaCheck(error)
  }

  // ---- Database errors ----

  /** Each awaited response, and each other variable, parameter or list part that holds one. */
  private responses(file: ts.SourceFile): (ts.AwaitExpression | ts.BindingElement)[] {
    const nodes = nodesOf(file)
    const awaited = nodes.filter((node) => ts.isAwaitExpression(node) && this.isResponse(node))
    const users = new Set(awaited.map(userOf))
    const bound = nodes.filter(
      (node) => isBinding(node) && !users.has(node) && this.isResponse(node.name),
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
  private looksAtError(response: ts.Node): boolean {
    const user = userOf(response)
    if (ts.isPropertyAccessExpression(user)) return user.name.text === 'error'
    if (ts.isVariableDeclaration(user)) return this.bindsError(user.name)
    return !ts.isExpressionStatement(user)
  }

  private bindsError(name: ts.BindingName): boolean {
    if (ts.isObjectBindingPattern(name))
      return name.elements.some((item) => (item.propertyName ?? item.name).getText() === 'error')
    const symbol = this.checker.getSymbolAtLocation(name)
    return nodesOf(name.getSourceFile()).some(
      (node) =>
        ts.isIdentifier(node) &&
        node !== name &&
        this.valueSymbol(node) === symbol &&
        this.looksAtError(node),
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

  /** The raw error text, and in an action or a route handler the whole error, in an answer. */
  rawErrors(file: ts.SourceFile): string[] {
    const isEndpoint = isActionFile(file) || /\/route\.tsx?$/.test(file.fileName)
    const answers = nodesOf(file).flatMap((node) => {
      if (ts.isReturnStatement(node)) return node
      return ts.isArrowFunction(node) && !ts.isBlock(node.body) ? node.body : []
    })
    return answers.flatMap((answer) =>
      ownNodes(answer)
        .filter((node) => this.isErrorText(node) || (isEndpoint && this.isWholeError(node)))
        .filter((node) => !this.staysInside(node, answer))
        .map((node) => problem(node, `returns ${node.getText()}`)),
    )
  }

  private isErrorText(node: ts.Node): boolean {
    return (
      ts.isPropertyAccessExpression(node) &&
      /^(message|details|hint)$/.test(node.name.text) &&
      this.isErrorValue(node.expression)
    )
  }

  private isWholeError(node: ts.Node): boolean {
    if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return false
    const { parent } = node
    const isPartOfName =
      ts.isPropertyAccessExpression(parent) ||
      (ts.isPropertyAssignment(parent) && parent.name === node)
    return !isPartOfName && this.isErrorValue(node)
  }

  /** True when only a known function, a table or a condition gets the value. */
  private staysInside(value: ts.Node, answer: ts.Node): boolean {
    for (let node = value; node !== answer; node = node.parent) {
      const { parent } = node
      if (ts.isElementAccessExpression(parent) && parent.argumentExpression === node) return true
      if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return true
      if (ts.isConditionalExpression(parent) && parent.condition === node) return true
      if (ts.isPrefixUnaryExpression(parent)) return true
      if (ts.isCallExpression(parent) && parent.expression !== node && this.isSafe(parent))
        return true
    }
    return false
  }

  private isSafe(call: ts.CallExpression): boolean {
    const declarations = this.calls.calledDeclarations(call)
    const known = this.safeFunctions.find(([name, path]) =>
      declarations.some((node) => isDeclaredAs(node, name, path)),
    )
    if (known) this.usedFunctions.add(known)
    return known !== undefined
  }

  // ---- Redirects in a catch ----

  /** True for a call of `redirect`, `permanentRedirect` or `notFound`, also through our functions. */
  private isSignal(call: ts.CallExpression, seen: Set<ts.Node>): boolean {
    const declarations = this.calls.calledDeclarations(call)
    const isOfNext = declarations.some(
      (node) =>
        node.getSourceFile().fileName.includes('/node_modules/next/') &&
        /^(redirect|permanentRedirect|notFound)$/.test(
          ts.getNameOfDeclaration(node)?.getText() ?? '',
        ),
    )
    if (isOfNext) return true
    const fn = this.calls.functionAmong(declarations)
    if (!fn || seen.has(fn)) return false
    seen.add(fn)
    return this.hasSignal(fn, seen)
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
