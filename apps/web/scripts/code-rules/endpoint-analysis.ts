// Reads the app code for `endpoints.test.ts`, which names the rules and what is not covered.
// `result-analysis.ts` uses the program and the way to find a called function.
import { dirname, join, relative, sep } from 'node:path'
import ts from 'typescript'

const REPO = join(import.meta.dirname, '../../../..')
const WEB = 'apps/web/'
const ROUTE_GUARD_FILE = 'apps/web/lib/auth/guard-route-request.ts'
const GUARDS = [
  { name: 'requireAdmin', path: 'apps/web/lib/auth/require-admin.ts' },
  { name: 'requireStaff', path: 'apps/web/lib/auth/require-staff.ts' },
  { name: 'guardRouteRequest', path: ROUTE_GUARD_FILE },
] as const

export type Guard = (typeof GUARDS)[number]['name']

/** The first thing that some code does: work, a guard, or neither of them. */
type Effect = 'work' | Guard | undefined

export const repoPath = (file: ts.SourceFile) => relative(REPO, file.fileName).split(sep).join('/')

const isTestCode = (path: string) =>
  /\.(test|spec)\.|\.d\.ts$|\/(test-support|integration-support)\//.test(path)

/** The program of `apps/web/tsconfig.json` without tests, with `controls` (path → text) added. */
export function createAppProgram(controls: Record<string, string>): ts.Program {
  const configFile = join(REPO, WEB, 'tsconfig.json')
  const { config } = ts.readConfigFile(configFile, ts.sys.readFile)
  const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, dirname(configFile))
  const texts = new Map(Object.entries(controls).map(([path, text]) => [join(REPO, path), text]))
  const host = ts.createCompilerHost(options, true)
  const { fileExists, readFile, getSourceFile } = host
  host.fileExists = (name) => texts.has(name) || fileExists(name)
  host.readFile = (name) => texts.get(name) ?? readFile(name)
  host.getSourceFile = (name, target, ...rest) => {
    const text = texts.get(name)
    return text === undefined
      ? getSourceFile(name, target, ...rest)
      : ts.createSourceFile(name, text, target, true)
  }
  const roots = fileNames.filter((name) => name.endsWith('.d.ts') || !isTestCode(name))
  return ts.createProgram([...roots, ...texts.keys()], options, host)
}

/** The app files of the program with their path in the repo. */
export function appFiles(program: ts.Program): Map<string, ts.SourceFile> {
  const files = program.getSourceFiles().map((file) => [repoPath(file), file] as const)
  return new Map(
    files.filter(
      ([path]) =>
        path.startsWith(WEB) && !/node_modules|\/\.next\//.test(path) && !isTestCode(path),
    ),
  )
}

export function nodesOf(root: ts.Node): ts.Node[] {
  const nodes: ts.Node[] = []
  const visit = (node: ts.Node) => {
    nodes.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return nodes
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)

// ---- Server action files ----

const isUseServer = (node: ts.Node | undefined) =>
  node !== undefined &&
  ts.isExpressionStatement(node) &&
  ts.isStringLiteral(node.expression) &&
  node.expression.text === 'use server'

export const isActionFile = (file: ts.SourceFile) => isUseServer(file.statements[0])

function isPlainExport(node: ts.Statement): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly
  if (ts.isExportAssignment(node)) return false
  if (!hasModifier(node, ts.SyntaxKind.ExportKeyword)) return true
  if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) return true
  return ts.isFunctionDeclaration(node) && hasModifier(node, ts.SyntaxKind.AsyncKeyword)
}

/** The exports of an action file that are no `async function`, and each inline `'use server'`. */
export function actionFormProblems(file: ts.SourceFile): string[] {
  const exports = isActionFile(file) ? file.statements.filter((node) => !isPlainExport(node)) : []
  const inline = nodesOf(file).filter((node) => isUseServer(node) && node !== file.statements[0])
  return [
    ...exports.map(() => `${repoPath(file)} export that is no async function`),
    ...inline.map(() => `${repoPath(file)} inline 'use server'`),
  ]
}

// ---- Order of guard and work ----

export const hasBody = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionLike(node) && 'body' in node && node.body !== undefined

const CONDITIONAL_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
])

/** True when a part of `node` can be left out or run later. */
const isConditional = (node: ts.Node) =>
  ts.isFunctionLike(node) ||
  ts.isIfStatement(node) ||
  ts.isCaseOrDefaultClause(node) ||
  ts.isConditionalExpression(node) ||
  ts.isIterationStatement(node, false) ||
  (ts.isBinaryExpression(node) && CONDITIONAL_OPERATORS.has(node.operatorToken.kind))

/** True for `await <call>`, and for `return <call>`, which gives the promise to the caller. */
function isAwaited(call: ts.Node): boolean {
  const { parent } = call
  if (ts.isParenthesizedExpression(parent)) return isAwaited(parent)
  return ts.isAwaitExpression(parent) || ts.isReturnStatement(parent)
}

/** True for the `catch` of `gateStaff`: `staffOrLoadFailure` never throws a redirect as a `LoadFailure`. */
const isStaffGate = ({ statements }: ts.Block) =>
  statements[0] !== undefined &&
  /^if \(!\((\w+) instanceof LoadFailure\)\) throw \1$/.test(statements[0].getText()) &&
  repoPath(statements[0].getSourceFile()) ===
    'apps/web/app/app/invigilation/staff-or-load-failure.ts'

const startsWithRethrow = (error: ts.Node | undefined, { statements }: ts.Block) =>
  error !== undefined && statements[0]?.getText() === `unstable_rethrow(${error.getText()})`

/** True when the code that gets a caught `error` passes a redirect on first. */
export const passesSignalOn = (error: ts.Node | undefined, block: ts.Block) =>
  isStaffGate(block) || startsWithRethrow(error, block)

/** True when the code after the `try` does not run after a redirect of a guard. */
function rethrows(clause: ts.CatchClause | undefined): boolean {
  if (!clause) return true
  const { block, variableDeclaration } = clause
  const last = block.statements.at(-1)
  if (isStaffGate(block)) return true
  if (!last) return false
  if (startsWithRethrow(variableDeclaration?.name, block))
    return ts.isReturnStatement(last) || ts.isThrowStatement(last)
  return (
    ts.isThrowStatement(last) &&
    block.statements.slice(0, -1).every((node) => ts.isExpressionStatement(node))
  )
}

const isAuthAdmin = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === 'admin' &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === 'auth'

export const isDeclaredAs = (node: ts.Declaration, name: string, path: string) =>
  repoPath(node.getSourceFile()) === path && ts.getNameOfDeclaration(node)?.getText() === name

export class EndpointReader {
  private readonly checker: ts.TypeChecker
  private readonly running = new Set<ts.Node>()

  constructor(private readonly program: ts.Program) {
    this.checker = program.getTypeChecker()
  }

  private declarationsOf(node: ts.Node): ts.Declaration[] {
    const symbol = this.checker.getSymbolAtLocation(node)
    return symbol ? this.declarationsOfSymbol(symbol) : []
  }

  private declarationsOfSymbol(symbol: ts.Symbol): ts.Declaration[] {
    return this.targetOf(symbol).declarations ?? []
  }

  /** The symbol behind an import or a re-export. */
  private targetOf(symbol: ts.Symbol): ts.Symbol {
    const isAlias = (symbol.flags & ts.SymbolFlags.Alias) !== 0
    return isAlias ? this.checker.getAliasedSymbol(symbol) : symbol
  }

  /** The function with a body that a declaration or an expression stands for. */
  private functionOf(node: ts.Node | undefined): ts.FunctionLikeDeclaration | undefined {
    if (!node) return undefined
    if (hasBody(node)) return node
    if (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node))
      return this.functionOf(node.initializer)
    if (ts.isExportAssignment(node)) return this.functionOf(node.expression)
    if (ts.isIdentifier(node)) return this.functionAmong(this.declarationsOf(node))
    if (ts.isCallExpression(node) && /^(React\.)?cache$/.test(node.expression.getText()))
      return this.functionOf(node.arguments[0])
    return undefined
  }

  functionAmong(declarations: ts.Declaration[]): ts.FunctionLikeDeclaration | undefined {
    return declarations.map((node) => this.functionOf(node)).find((fn) => fn !== undefined)
  }

  private isBuiltIn(declaration: ts.Declaration): boolean {
    const file = declaration.getSourceFile()
    return this.program.isSourceFileDefaultLibrary(file) || file.fileName.includes('/@types/node/')
  }

  /** The declarations of the function that a call names. */
  calledDeclarations({ expression }: ts.CallExpression): ts.Declaration[] {
    return this.declarationsOf(
      ts.isPropertyAccessExpression(expression) ? expression.name : expression,
    )
  }

  private callEffect(call: ts.CallExpression): Effect {
    const { expression, arguments: args } = call
    const isMethod = ts.isPropertyAccessExpression(expression)
    const declarations = this.calledDeclarations(call)
    if (isMethod && /^(from|rpc)$/.test(expression.name.text))
      return declarations.some((d) => this.isBuiltIn(d)) ? undefined : 'work'
    for (const guard of GUARDS)
      if (declarations.some((d) => isDeclaredAs(d, guard.name, guard.path))) return guard.name
    const isWork = (arg: ts.Node) =>
      ts.isIdentifier(arg) && this.functionEffect(this.functionOf(arg)) === 'work'
    // A callback that is passed by its plain name.
    if (args.some(isWork)) return 'work'
    return this.functionEffect(this.functionAmong(declarations))
  }

  private functionEffect(fn: ts.FunctionLikeDeclaration | undefined): Effect {
    if (!fn || this.running.has(fn)) return undefined
    this.running.add(fn)
    const effect = ts.forEachChild(fn, (child) => this.effectOf(child))
    this.running.delete(fn)
    return effect
  }

  /** The first effect in evaluation order. A guard counts only up to the end of its own branch. */
  private effectOf(node: ts.Node): Effect {
    if (ts.isTryStatement(node)) return this.tryEffect(node)
    if (isConditional(node))
      return (
        ts.forEachChild(node, (child) => this.effectOf(child) === 'work' || undefined) && 'work'
      )
    const earlier = ts.forEachChild(node, (child) => this.effectOf(child))
    if (earlier) return earlier
    if (isAuthAdmin(node)) return 'work'
    if (!ts.isCallExpression(node)) return undefined
    const own = this.callEffect(node)
    return own === 'work' || isAwaited(node) ? own : undefined
  }

  private tryEffect({ tryBlock, catchClause, finallyBlock }: ts.TryStatement): Effect {
    const [tried, caught, last] = [tryBlock, catchClause, finallyBlock].map(
      (part) => part && this.effectOf(part),
    )
    if ([tried, caught, last].includes('work')) return 'work'
    return rethrows(catchClause) ? tried : undefined
  }

  /** The exports of a file, without types. */
  private exportedSymbols(file: ts.SourceFile): ts.Symbol[] {
    const module = this.checker.getSymbolAtLocation(file)
    const exports = module ? this.checker.getExportsOfModule(module) : []
    return exports.filter((item) => (this.targetOf(item).flags & ts.SymbolFlags.Value) !== 0)
  }

  /** The exports of a file by name, each with its function when it has one. */
  exportsOf(file: ts.SourceFile): Map<string, ts.FunctionLikeDeclaration | undefined> {
    return new Map(
      this.exportedSymbols(file).map((item) => [
        item.name,
        this.functionAmong(this.declarationsOfSymbol(item)),
      ]),
    )
  }

  /** The functions that stand in an expression, inline or by name. */
  private functionsIn(node: ts.Node): ts.FunctionLikeDeclaration[] {
    if (hasBody(node)) return [node]
    if (ts.isIdentifier(node)) return [this.functionOf(node) ?? []].flat()
    if (ts.isShorthandPropertyAssignment(node)) {
      const value = this.checker.getShorthandAssignmentValueSymbol(node)
      return [(value && this.functionAmong(this.declarationsOfSymbol(value))) ?? []].flat()
    }
    const found: ts.FunctionLikeDeclaration[] = []
    ts.forEachChild(node, (child) => {
      found.push(...this.functionsIn(child))
    })
    return found
  }

  /** The first effects of an export: of its function, or of each function in its value. */
  private exportEffects(item: ts.Symbol): Set<Effect> {
    const declarations = this.declarationsOfSymbol(item)
    const own = this.functionAmong(declarations)
    if (own) return new Set([this.functionEffect(own)])
    const values = declarations.flatMap((node) => {
      if (ts.isVariableDeclaration(node)) return node.initializer ?? []
      return ts.isExportAssignment(node) ? node.expression : []
    })
    const effects = values
      .flatMap((value) => this.functionsIn(value))
      .map((fn) => this.functionEffect(fn))
    return new Set(effects.length > 0 ? effects : [undefined])
  }

  /** The endpoints without a role check, and each exported function with work before it. */
  roleProblems(file: ts.SourceFile, accepted: readonly Guard[]): string[] {
    const path = repoPath(file)
    const isPage = /\/(page|layout|template|default)\.tsx?$/.test(path)
    const effects = this.exportedSymbols(file).flatMap((item) =>
      [...this.exportEffects(item)].map((effect) => ({ name: item.name, effect })),
    )
    return effects.flatMap(({ name, effect }) => {
      const isEndpoint = isActionFile(file) || (isPage && name === 'default')
      if (effect === undefined) return isEndpoint ? [`${path}:${name} no role check`] : []
      if (effect === 'work') return [`${path}:${name} work before a role check`]
      return accepted.includes(effect) ? [] : [`${path}:${name} ${effect}`]
    })
  }

  // ---- Data handlers ----

  /** What a data handler does outside the fixed read path. */
  handlerProblems(file: ts.SourceFile): string[] {
    const methods = [...this.exportsOf(file)].filter(([name]) => /^[A-Z]+$/.test(name))
    const problems = [
      ...methods
        .filter(([, fn]) => this.functionEffect(fn) !== 'guardRouteRequest')
        .map(([name]) => `${name} does not call the guard first`),
      ...methods
        .filter(([, fn]) => !usesGuardResult(fn))
        .map(([name]) => `${name} does not use the result of the guard`),
      ...nodesOf(file)
        .filter((node) => isAnswer(node) && !this.hasNoStore(node))
        .map(() => 'answer without NO_STORE'),
      ...(/force-static/.test(file.text) ? ['force-static'] : []),
      ...(/access-control-/i.test(file.text) ? ['cross-origin header'] : []),
    ]
    return problems.map((problem) => `${repoPath(file)} ${problem}`)
  }

  private hasNoStore(answer: ts.CallExpression | ts.NewExpression): boolean {
    const init = answer.arguments?.[1]
    if (!init || !ts.isObjectLiteralExpression(init)) return false
    if (init.properties.some(ts.isSpreadAssignment)) return false
    return init.properties.some(
      (node) =>
        ts.isPropertyAssignment(node) &&
        node.name.getText() === 'headers' &&
        this.declarationsOf(node.initializer).some((d) =>
          isDeclaredAs(d, 'NO_STORE', ROUTE_GUARD_FILE),
        ),
    )
  }

  // ---- Identity calls ----

  /** The calls of `getSession` and `getUser` that a Supabase package declares. */
  identityCalls(file: ts.SourceFile): string[] {
    return nodesOf(file).flatMap((node) => {
      if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return []
      const { name } = node.expression
      if (!/^(getSession|getUser)$/.test(name.text)) return []
      const isSupabase = this.declarationsOf(name).some((d) =>
        d.getSourceFile().fileName.includes('/@supabase/'),
      )
      return isSupabase ? [`${repoPath(file)} ${name.text}`] : []
    })
  }
}

/** `const <g> = await guardRouteRequest(…)`, then `if (!<g>.ok) return <g>.response`. */
function usesGuardResult(handler: ts.FunctionLikeDeclaration | undefined): boolean {
  const body = handler?.body
  const texts = body && ts.isBlock(body) ? body.statements.map((node) => node.getText()) : []
  const index = texts.findIndex((text) => text.includes('guardRouteRequest('))
  const [, guard] = /^const (\w+) = await guardRouteRequest\(/.exec(texts[index] ?? '') ?? []
  return guard !== undefined && texts[index + 1] === `if (!${guard}.ok) return ${guard}.response`
}

/** `Response.<method>(…)`, `NextResponse.<method>(…)` and `new` of both. */
function isAnswer(node: ts.Node): node is ts.CallExpression | ts.NewExpression {
  if (ts.isNewExpression(node)) return /^(Next)?Response$/.test(node.expression.getText())
  return ts.isCallExpression(node) && /^(Next)?Response\.\w+$/.test(node.expression.getText())
}

// ---- Switched-off lint plugin ----

/** The number of comments in a text that switch off `lint/plugin` or all of `lint`. */
export function pluginSuppressions(text: string): number {
  return [...text.matchAll(/biome-ignore(?:-all|-start)?(?!-)([^:\n]*)/g)].filter(
    ([, categories]) => /(^|\s)lint(\/plugin\S*)?(\s|\(|$)/.test(categories ?? ''),
  ).length
}
