// Follows the privileged client of packages/db/src/admin.ts through app code, by symbol, and gives
// one line for each query, sign-in call, added filter and hand-over. Used by
// check-privileged-queries.mjs.
//
// The program holds repo files only: no lib files and no external packages. A symbol of app code
// resolves without them, and one run stays short.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { columnReader, embedsOf } from './privileged-queries-columns.mjs'

const ADMIN = 'packages/db/src/admin.ts'
const ADMIN_MODULE = '@repo/db/admin'
const TSCONFIG = 'apps/web/tsconfig.json'
const KEY = 'SUPABASE_SERVICE_ROLE_KEY'
const SUPABASE = '@supabase/supabase-js'

/** The sign-in account files of R-ORG-02. */
const SIGN_IN_FILES = new Set([
  'apps/web/app/app/admin/students/actions/create-student-profile.ts',
  'apps/web/app/app/admin/students/actions/create-student.ts',
  'apps/web/app/app/admin/students/actions/toggle-student-status-mutations.ts',
  'apps/web/lib/auth/password-pending-marker.ts',
  'apps/web/lib/auth/recovery-code.ts',
])

/** App files that the tsconfig of the app leaves out. */
const OUTSIDE_PROGRAM = new Set([
  'apps/web/playwright.config.ts',
  'apps/web/postcss.config.mjs',
  'apps/web/vitest.integration.setup.ts',
])

const WRITES = new Set(['insert', 'update', 'upsert', 'delete'])
const COMMANDS = new Set(['select', ...WRITES])
/** Calls of a query chain that select no rows by value. */
const NOT_FILTERS = new Set([
  ...COMMANDS,
  'from',
  'order',
  'range',
  'limit',
  'single',
  'maybeSingle',
  'returns',
  'overrideTypes',
  'throwOnError',
  'then',
  'catch',
  'finally',
])

const NO_COMMAND = 'a command outside the chain of from(): write the command in the chain of from()'
const NO_TABLE = 'the table of from() is no literal text: write the table name as a literal text'
const TWO_SELECTS =
  'a second select() in one chain replaces the columns of the first: write one select()'
const NO_PLACE =
  'a query in a place that the guard cannot follow: await it, or give it a name of its own'

/** The guard cannot give a verdict. */
export class CouldNotRun extends Error {}

// ---------------------------------------------------------------- files

const isTest = (f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f)
const isCode = (f) => /\.[cm]?[jt]sx?$/.test(f)
const isApp = (f) =>
  f.startsWith('apps/web/') &&
  isCode(f) &&
  !isTest(f) &&
  !/^apps\/web\/(e2e|scripts|lib\/integration-support)\//.test(f)
const isPackage = (f) =>
  /^packages\/[^/]+\/src\//.test(f) && isCode(f) && !isTest(f) && !f.includes('/__integration__/')

function trackedFiles(root) {
  try {
    const args = ['ls-files', '-z', '--', 'apps/web', 'packages']
    const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
    return out.split('\0').filter(Boolean)
  } catch (e) {
    throw new CouldNotRun(`git ls-files failed (${e.message})`)
  }
}

// ---------------------------------------------------------------- program

function buildProgram(ts, root, { tracked, app }) {
  const configPath = join(root, TSCONFIG)
  const read = ts.readConfigFile(configPath, ts.sys.readFile)
  if (read.error) throw new CouldNotRun(`cannot read ${TSCONFIG}`)
  if (!existsSync(join(root, ADMIN))) throw new CouldNotRun(`${ADMIN} does not exist`)
  // An `extends` that is not installed is no fault: the options below replace the inherited ones.
  const config = ts.parseJsonConfigFileContent(read.config, ts.sys, join(root, 'apps/web'))
  const inConfig = new Set(config.fileNames.map((f) => relative(root, f)))
  const outside = app.filter((f) => !inConfig.has(f) && !OUTSIDE_PROGRAM.has(f))
  if (outside.length) throw new CouldNotRun(`not in the program of ${TSCONFIG}: ${outside}`)

  const options = {
    allowJs: true,
    jsx: ts.JsxEmit.Preserve,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    noLib: true,
    paths: { ...config.options.paths },
    pathsBasePath: config.options.pathsBasePath,
    target: ts.ScriptTarget.ESNext,
    types: [],
  }
  // A package of this repo resolves to its source, also when it is not installed.
  for (const f of tracked) {
    const name = /^packages\/([^/]+)\/package\.json$/.exec(f)?.[1]
    if (name) options.paths[`@repo/${name}/*`] = [join(root, `packages/${name}/src/*`)]
  }
  const host = ts.createCompilerHost(options, true)
  const cache = ts.createModuleResolutionCache(root, (f) => f, options)
  const isOwn = (spec) => /^(\.{1,2}(\/|$)|@\/|@repo\/)/.test(spec)
  const resolve = (spec, from) => {
    if (!isOwn(spec)) return undefined
    const found = ts.resolveModuleName(spec, from, options, host, cache).resolvedModule
    const wrong = spec === ADMIN_MODULE && found?.resolvedFileName !== join(root, ADMIN)
    const isAsset = /\.(css|json|svg|png|woff2?)$/.test(spec)
    if ((!found && !isAsset) || wrong)
      throw new CouldNotRun(`the import '${spec}' of ${relative(root, from)} does not resolve`)
    return found
  }
  host.resolveModuleNameLiterals = (literals, from) =>
    literals.map((l) => ({ resolvedModule: resolve(l.text, from) }))
  host.resolveTypeReferenceDirectiveReferences = (refs) =>
    refs.map(() => ({ resolvedTypeReferenceDirective: undefined }))

  const rootNames = [...app, ADMIN].map((f) => join(root, f))
  return { program: ts.createProgram({ rootNames, options, host }), resolve }
}

// ---------------------------------------------------------------- scan

/**
 * @returns {{ files: number, queries: number, problems: {file, line, text}[],
 *   entries: { line: object, at: number,
 *     query?: { byOrg, rowOrg, byId, table, command, embeds, isReadable, helper } }[] }}
 * `byOrg` and `byId`: the query filters by organisation, or by its id. `rowOrg`: the new row
 * carries the organisation.
 */
export function scan(ts, root) {
  const tracked = trackedFiles(root)
  const app = tracked.filter(isApp)
  const { program, resolve } = buildProgram(ts, root, { tracked, app })
  const checker = program.getTypeChecker()
  const nameOf = (sf) => relative(root, sf.fileName)
  const sources = program.getSourceFiles().filter((sf) => {
    const f = nameOf(sf)
    return f !== ADMIN && (isApp(f) || isPackage(f))
  })
  const scanned = new Set(sources)

  const entries = []
  const problems = []
  const lineOf = (node) => {
    const sf = node.getSourceFile()
    return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  }
  const refuse = (node, text) =>
    problems.push({ file: nameOf(node.getSourceFile()), line: lineOf(node), text })

  // -------------------------------------------------------------- text

  const printer = ts.createPrinter({ removeComments: true })
  /** The source text of a node, the same for each layout. */
  const textOf = (node) =>
    printer
      .printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())
      .replace(/\s+/g, ' ')
      .replace(/,? ?([)\]])/g, '$1')
      .replace(/([([]) /g, '$1')
      .replace(/, }/g, ' }')
      .replace(/ (\??\.[A-Za-z_$])/g, '$1')
  const argsOf = (args) => args.map(textOf).join(', ')

  /** The outermost named declaration that holds the node. */
  const functionOf = (node) => {
    let name
    for (let n = node; n; n = n.parent) {
      const named = ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)
      if ((named || ts.isClassDeclaration(n)) && n.name && ts.isIdentifier(n.name))
        name = n.name.text
    }
    return name
  }
  const add = (node, fields, query) => {
    const line = { file: nameOf(node.getSourceFile()), function: functionOf(node), ...fields }
    // The copy drops the absent fields.
    entries.push({ line: JSON.parse(JSON.stringify(line)), at: lineOf(node), pos: node.pos, query })
  }

  // -------------------------------------------------------------- index

  const identifiers = new Map()
  const renames = new Map()
  const modules = []
  const push = (map, key, value) =>
    map.has(key) ? map.get(key).push(value) : map.set(key, [value])

  const index = (node) => {
    if (ts.isIdentifier(node)) push(identifiers, node.text, node)
    else if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) {
      if (node.propertyName) push(renames, node.propertyName.text, node.name.text)
    } else if (ts.isImportClause(node) && node.name) push(renames, 'default', node.name.text)
    else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression))
      push(renames, node.expression.text, 'default')
    else if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) modules.push([node, node.moduleSpecifier])
    } else if (ts.isExternalModuleReference(node)) modules.push([node, node.expression])
    else if (ts.isCallExpression(node)) {
      const e = node.expression
      const loads =
        e.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(e) && e.text === 'require')
      if (loads && node.arguments[0]) modules.push([node, node.arguments[0]])
    }
    ts.forEachChild(node, index)
  }
  for (const sf of sources) index(sf)

  const targetOf = (symbol) =>
    symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const symbolOf = (id) =>
    targetOf(
      ts.isShorthandPropertyAssignment(id.parent)
        ? checker.getShorthandAssignmentValueSymbol(id.parent)
        : checker.getSymbolAtLocation(id),
    )

  /** Each identifier of app code that names the symbol, under its own name or a new one. */
  function referencesOf(symbol) {
    const names = new Set([symbol.name])
    const declaration = symbol.valueDeclaration
    const declared = declaration?.name
    if (declared && ts.isIdentifier(declared)) names.add(declared.text)
    for (const name of names) for (const next of renames.get(name) ?? []) names.add(next)
    return [...names]
      .flatMap((name) => identifiers.get(name) ?? [])
      .filter((id) => {
        // The type of an object has its own symbol for a member. The declaration is the same.
        const found = symbolOf(id)
        return found === symbol || (declaration && found?.valueDeclaration === declaration)
      })
  }

  // -------------------------------------------------------------- syntax

  const isWrapper = (n) =>
    ts.isParenthesizedExpression(n) ||
    ts.isAsExpression(n) ||
    ts.isTypeAssertionExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    ts.isNonNullExpression(n)
  const unwrap = (n) => {
    let inner = n
    while (inner && isWrapper(inner)) inner = inner.expression
    return inner
  }
  const wrapped = (n) => {
    let outer = n
    while (isWrapper(outer.parent) && outer.parent.expression === outer) outer = outer.parent
    return outer
  }
  const isFunction = (n) => ts.isArrowFunction(n) || ts.isFunctionExpression(n)
  const isConst = (d) => (ts.getCombinedNodeFlags(d) & ts.NodeFlags.Const) !== 0
  const isText = (n, text) => n !== undefined && ts.isStringLiteralLike(n) && n.text === text
  const inType = (id) => {
    let n = id
    while (ts.isQualifiedName(n.parent)) n = n.parent
    return ts.isTypeQueryNode(n.parent) || ts.isImportTypeNode(n.parent)
  }

  const isImportName = (id) =>
    ts.isImportSpecifier(id.parent) ||
    ts.isImportClause(id.parent) ||
    ts.isImportEqualsDeclaration(id.parent)

  /** The call `<expr>.<name>(…)` that starts on `expr`, or null. */
  const nextCall = (expr) => {
    const access = wrapped(expr).parent
    if (!ts.isPropertyAccessExpression(access) || access.expression !== wrapped(expr)) return null
    const call = wrapped(access).parent
    return ts.isCallExpression(call) && call.expression === wrapped(access)
      ? { name: access.name.text, args: [...call.arguments], node: call }
      : null
  }
  const chainOf = (expr) => {
    const calls = []
    let end = expr
    for (let c = nextCall(expr); c; c = nextCall(c.node)) {
      calls.push(c)
      end = c.node
    }
    return { calls, end: wrapped(end) }
  }
  const filtersOf = (calls) =>
    calls.filter((c) => !NOT_FILTERS.has(c.name)).map((c) => `${c.name}(${argsOf(c.args)})`)

  /** The function of app code that a name declares, or null. */
  function declaredFunction(callee) {
    if (!ts.isIdentifier(callee)) return null
    for (const d of symbolOf(callee)?.declarations ?? []) {
      if (!scanned.has(d.getSourceFile())) continue
      if (ts.isFunctionDeclaration(d) && d.body) return d
      const init = ts.isVariableDeclaration(d) && isConst(d) ? unwrap(d.initializer) : undefined
      if (init && isFunction(init)) return init
    }
    return null
  }
  /** The call of the function that a reference names, also as a member of an object, or null. */
  function callOf(id) {
    const isMember = ts.isPropertyAccessExpression(id.parent) && id.parent.name === id
    const callee = wrapped(isMember ? id.parent : id)
    const call = callee.parent
    return ts.isCallExpression(call) && call.expression === callee ? call : null
  }
  /** The calls of a function by the name that it is declared with. */
  function callsOf(fn) {
    const value = wrapped(fn)
    const name = fn.name ?? (value.parent.initializer === value ? value.parent.name : undefined)
    if (!name || !ts.isIdentifier(name)) return []
    return referencesOf(symbolOf(name)).map(callOf).filter(Boolean)
  }
  /** The parameter that gets argument `i`, or null when no plain name gets it. */
  function parameterFor(fn, call, i) {
    if (call.arguments.slice(0, i + 1).some((a) => ts.isSpreadElement(a))) return null
    const p = fn.parameters[i]
    return p && !p.dotDotDotToken && ts.isIdentifier(p.name) ? p.name : null
  }

  // -------------------------------------------------------------- queries

  const columnsOf = columnReader(ts, {
    symbolOf,
    referencesOf,
    callsOf,
    isOwn: (sf) => scanned.has(sf),
    isWrapper,
    unwrap,
    isConst,
  })

  /** The properties of a literal object by name, or null when a name can be hidden. */
  function literalObject(node) {
    const e = unwrap(node)
    if (!e || !ts.isObjectLiteralExpression(e)) return null
    if (e.properties.some((p) => !p.name || ts.isComputedPropertyName(p.name))) return null
    return new Map(e.properties.map((p) => [p.name.text, p]))
  }
  /** True when an upsert cannot change a row of another organisation. */
  function keepsOtherRows(options) {
    const option = (name) => unwrap(literalObject(options)?.get(name)?.initializer)
    if (option('ignoreDuplicates')?.kind === ts.SyntaxKind.TrueKeyword) return true
    const conflict = option('onConflict')
    if (!conflict || !ts.isStringLiteralLike(conflict)) return false
    return conflict.text.split(',').some((column) => column.trim() === 'organization_id')
  }
  /** True when the new row carries its organisation. */
  const hasRowOrganisation = (calls, command) => {
    if (command !== 'insert' && command !== 'upsert') return false
    const [row, options] = calls.find((c) => c.name === command).args
    const isSet = literalObject(row)?.has('organization_id') === true
    return isSet && (command === 'insert' || keepsOtherRows(options))
  }
  /** True when `eq` on the column selects the rows. An insert and an upsert select no rows. */
  const isFilteredBy = (column, calls, command) =>
    command !== 'insert' &&
    command !== 'upsert' &&
    calls.some((c) => c.name === 'eq' && isText(c.args[0], column))

  /** True when the first statement filters `param` by organisation and nothing else reads it. */
  function filtersFirst(fn, param) {
    const uses = referencesOf(checker.getSymbolAtLocation(param)).filter((id) => id !== param)
    const [use] = uses
    if (uses.length !== 1) return false
    const first = chainOf(use).calls[0]
    if (first?.name !== 'eq' || !isText(first.args[0], 'organization_id')) return false
    let e = fn.body
    if (ts.isBlock(e)) {
      const s = e.statements[0]
      e = ts.isVariableStatement(s) ? s.declarationList.declarations[0].initializer : s.expression
      if (!ts.isVariableStatement(s) && !ts.isReturnStatement(s)) return false
    }
    while (e && e !== use)
      e =
        isWrapper(e) || ts.isCallExpression(e) || ts.isPropertyAccessExpression(e)
          ? e.expression
          : null
    return e === use
  }

  /** The call that gets the whole query as an argument. */
  function helperOf(end) {
    const call = end.parent
    if (!ts.isCallExpression(call)) return null
    const i = call.arguments.indexOf(end)
    if (i < 0) return null
    const rest = call.arguments.map((a, n) => (n === i ? '<query>' : textOf(a))).join(', ')
    const fn = declaredFunction(call.expression)
    const param = fn && parameterFor(fn, call, i)
    return {
      name: textOf(call.expression),
      text: `${textOf(call.expression)}(${rest})`,
      proved: param ? filtersFirst(fn, param) : false,
    }
  }

  const isUndefined = (n) => n && ts.isIdentifier(unwrap(n)) && unwrap(n).text === 'undefined'
  /** The text of a built column list, or `*` for a literal list with a star and for no list. */
  const columnText = (columns) => {
    if (!columns) return '*'
    if (!ts.isStringLiteralLike(columns)) return textOf(columns)
    return columns.text.includes('*') ? '*' : undefined
  }

  function addQuery(client) {
    const { calls, end } = chainOf(client)
    if (!calls.some((c) => COMMANDS.has(c.name))) return refuse(client, NO_COMMAND)
    const table = unwrap(calls[0].args[0])
    if (!table || !ts.isStringLiteralLike(table)) return refuse(client, NO_TABLE)
    const [select, second] = calls.filter((c) => c.name === 'select')
    if (second) return refuse(client, TWO_SELECTS)
    const write = calls.find((c) => WRITES.has(c.name))
    const command = write?.name ?? 'select'
    const [list, options] = select?.args ?? []
    const columns = isUndefined(list) ? undefined : list
    const embeds = embedsOf(columns ? columnsOf.textsOf(columns) : [])
    const helper = helperOf(end)
    add(
      client,
      {
        table: table.text,
        command,
        values: write?.args.length ? argsOf(write.args) : undefined,
        columns: select && columnText(columns),
        embeds: embeds.length ? embeds : undefined,
        options: options && textOf(options),
        filters: filtersOf(calls),
        helper: helper?.text,
      },
      {
        byOrg: isFilteredBy('organization_id', calls, command),
        rowOrg: hasRowOrganisation(calls, command),
        byId: isFilteredBy('id', calls, command),
        table: table.text,
        command,
        embeds,
        isReadable: !columns || columnsOf.isReadable(columns),
        helper,
      },
    )
    return followQuery({ calls, end })
  }

  // -------------------------------------------------------------- a query in a variable

  const queryNames = new Set()
  const queryFunctions = new Set()
  /**
   * What a call can reach, also through an object of functions. A property that is no function
   * gives `undefined`.
   */
  function reachable(callee) {
    const e = unwrap(callee)
    if (ts.isIdentifier(e)) return [declaredFunction(e)]
    if (!ts.isElementAccessExpression(e) && !ts.isPropertyAccessExpression(e)) return []
    if (!ts.isIdentifier(e.expression)) return []
    const d = symbolOf(e.expression)?.valueDeclaration
    const object = d && ts.isVariableDeclaration(d) ? unwrap(d.initializer) : undefined
    if (!object || !ts.isObjectLiteralExpression(object)) return []
    return object.properties.map((p) => {
      const value = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : undefined
      return value && isFunction(value) ? value : undefined
    })
  }

  function followQueryName(name) {
    const symbol = checker.getSymbolAtLocation(name)
    if (!symbol || queryNames.has(symbol)) return
    queryNames.add(symbol)
    for (const id of referencesOf(symbol))
      if (id !== name && !isImportName(id) && !inType(id)) followAdded(id)
  }
  /** `expr` is a query: list the filters added to it, then follow the result. */
  function followAdded(expr) {
    const { calls, end } = chainOf(expr)
    if (calls.some((c) => COMMANDS.has(c.name))) return refuse(expr, NO_COMMAND)
    const filters = filtersOf(calls)
    if (filters.length) add(expr, { addedTo: textOf(expr), filters })
    return followQuery({ calls, end })
  }
  function followReturn(node) {
    const fn = ts.findAncestor(node, ts.isFunctionLike)
    const isAsync = fn?.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    if (!fn || isAsync || queryFunctions.has(fn)) return
    queryFunctions.add(fn)
    callsOf(fn).forEach(followAdded)
  }
  const PROMISE_LISTS = new Set(['Promise.all', 'Promise.allSettled'])
  const isInPromiseList = (array) => {
    const list = wrapped(array)
    const call = list.parent
    return (
      ts.isCallExpression(call) &&
      call.arguments[0] === list &&
      PROMISE_LISTS.has(textOf(call.expression))
    )
  }
  /** True when nothing can add a filter after this place. */
  const isLastPlace = (p) =>
    ts.isAwaitExpression(p) ||
    ts.isExpressionStatement(p) ||
    ts.isVoidExpression(p) ||
    (ts.isArrayLiteralExpression(p) && isInPromiseList(p))
  const isAssignment = (p) =>
    ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken

  /** The plain names that hold the query from here on, or null when one of them is unknown. */
  function receiversOf(p, end) {
    let names = []
    if (ts.isVariableDeclaration(p)) names = [p.name]
    else if (isAssignment(p) && ts.isIdentifier(p.left))
      names = [symbolOf(p.left)?.valueDeclaration?.name]
    else if (ts.isCallExpression(p) && p.arguments.includes(end)) {
      const i = p.arguments.indexOf(end)
      names = reachable(p.expression).map((fn) => fn && parameterFor(fn, p, i))
    }
    return names.length && names.every((n) => n && ts.isIdentifier(n)) ? names : null
  }
  function followQuery({ calls, end }) {
    const p = end.parent
    if (calls.some((c) => c.name === 'then') || isLastPlace(p)) return undefined
    if (ts.isConditionalExpression(p) && p.condition !== end) return followAdded(p)
    if (ts.isReturnStatement(p) || (ts.isArrowFunction(p) && p.body === end))
      return followReturn(end)
    const names = receiversOf(p, end)
    if (!names) return refuse(end, NO_PLACE)
    names.forEach(followQueryName)
    // The value of an assignment is the query too.
    return isAssignment(p) ? followQuery({ calls: [], end: wrapped(p) }) : undefined
  }

  // -------------------------------------------------------------- the client

  const clients = new Set()
  const waiting = []
  const follow = (symbol) => {
    if (!symbol || clients.has(symbol)) return
    clients.add(symbol)
    waiting.push(symbol)
  }

  function addSignIn(id, outer) {
    const path = []
    let n = outer
    while (ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n) {
      n = n.parent
      path.push(n.name.text)
    }
    const call = n.parent
    if (!ts.isCallExpression(call) || call.expression !== n)
      return refuse(id, 'the sign-in service is used without a direct call')
    if (!SIGN_IN_FILES.has(nameOf(id.getSourceFile())))
      return refuse(
        id,
        'a call of the sign-in service outside the sign-in account files of R-ORG-02',
      )
    return add(id, { call: path.join('.'), args: argsOf(call.arguments) })
  }

  function handOver(id, outer, call) {
    const fn = declaredFunction(call.expression)
    const param = fn && parameterFor(fn, call, call.arguments.indexOf(outer))
    if (!param) return refuse(id, 'the client goes to a function that app code does not declare')
    add(id, { passedTo: textOf(call.expression), args: argsOf(call.arguments) })
    return follow(checker.getSymbolAtLocation(param))
  }

  function useOfClient(id) {
    const p = id.parent
    if (isImportName(id) || inType(id)) return undefined
    if (ts.isExportSpecifier(p)) {
      const isType = p.isTypeOnly || p.parent.parent.isTypeOnly
      if (!isType && id === (p.propertyName ?? p.name)) add(id, { alias: p.name.text })
      return undefined
    }
    if ((ts.isParameter(p) || ts.isVariableDeclaration(p)) && p.name === id) return undefined

    const outer = wrapped(id)
    const user = outer.parent
    if (ts.isPropertyAccessExpression(user) && user.expression === outer) {
      if (user.name.text === 'auth') return addSignIn(id, outer)
      if (user.name.text === 'from' && nextCall(id)) return addQuery(id)
      return refuse(id, `'${user.name.text}': the client is used only through a call of 'from'`)
    }
    if (ts.isCallExpression(user) && user.arguments.includes(outer))
      return handOver(id, outer, user)
    if (ts.isVariableDeclaration(user) && isConst(user) && ts.isIdentifier(user.name)) {
      add(id, { alias: user.name.text })
      return follow(checker.getSymbolAtLocation(user.name))
    }
    if (ts.isExportAssignment(user)) {
      add(id, { alias: 'default' })
      const exported = checker.getExportsOfModule(checker.getSymbolAtLocation(user.getSourceFile()))
      return exported
        .filter((s) => s.name === 'default' && !(s.flags & ts.SymbolFlags.Alias))
        .forEach(follow)
    }
    return refuse(id, 'a use of the client that the guard cannot follow: import it, or pass it on')
  }

  const admin = checker.getSymbolAtLocation(program.getSourceFile(join(root, ADMIN)))
  const exported = admin ? checker.getExportsOfModule(admin) : []
  for (const s of exported.map(targetOf)) if (s.flags & ts.SymbolFlags.Value) follow(s)
  if (clients.size === 0) throw new CouldNotRun(`${ADMIN} exports no client`)

  for (const symbol of waiting) {
    const uses = referencesOf(symbol)
    for (const id of uses) useOfClient(id)
    for (const id of uses) {
      const sf = id.getSourceFile()
      if (isImportName(id) && !uses.some((u) => !isImportName(u) && u.getSourceFile() === sf))
        refuse(id, 'an import of the client without a use')
    }
  }

  // -------------------------------------------------------------- whole modules

  const holdsClient = (sf) => {
    const symbol = sf && checker.getSymbolAtLocation(sf)
    return (symbol ? checker.getExportsOfModule(symbol) : []).some((s) => clients.has(targetOf(s)))
  }
  /** The value names that an import or export statement takes; '*' is the whole module. */
  function takenNames(node) {
    if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) return []
      const named = node.exportClause && ts.isNamedExports(node.exportClause)
      if (!named) return ['*']
      return node.exportClause.elements
        .filter((e) => !e.isTypeOnly)
        .map((e) => (e.propertyName ?? e.name).text)
    }
    if (!ts.isImportDeclaration(node)) return ['*']
    const clause = node.importClause
    if (!clause || clause.isTypeOnly) return []
    const bindings = clause.namedBindings
    const names = clause.name ? ['default'] : []
    if (bindings && ts.isNamespaceImport(bindings)) names.push('*')
    else if (bindings)
      for (const e of bindings.elements)
        if (!e.isTypeOnly) names.push((e.propertyName ?? e.name).text)
    return names
  }

  for (const [node, specifier] of modules) {
    if (!ts.isStringLiteralLike(specifier)) continue
    const names = takenNames(node)
    const from = node.getSourceFile()
    if (specifier.text === SUPABASE) {
      if (isApp(nameOf(from)) && names.some((n) => ['createClient', 'default', '*'].includes(n)))
        refuse(node, `app code does not build a client with createClient of ${SUPABASE}`)
    } else if (names.includes('*')) {
      const found = resolve(specifier.text, from.fileName)
      if (found && holdsClient(program.getSourceFile(found.resolvedFileName)))
        refuse(node, 'the whole module of the client is loaded: import the client by name')
    }
  }

  // -------------------------------------------------------------- the key

  for (const f of tracked) {
    if (f === ADMIN || !(isApp(f) || isPackage(f))) continue
    const text = program.getSourceFile(join(root, f))?.text ?? readFileSync(join(root, f), 'utf8')
    const at = text.indexOf(KEY)
    if (at >= 0)
      problems.push({
        file: f,
        line: text.slice(0, at).split('\n').length,
        text: `the name ${KEY} stands only in ${ADMIN}`,
      })
  }

  const order = (e) => `${e.line.file} ${String(e.pos).padStart(9, '0')}`
  entries.sort((a, b) => (order(a) < order(b) ? -1 : 1))
  const queries = entries.filter((e) => e.query).length
  return { files: app.length, queries, entries, problems }
}
