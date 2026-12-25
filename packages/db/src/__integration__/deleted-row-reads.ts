// Trust reason of the package: MIT licence, exact version, no install script, only tests use it. Its
// README says that it is the C parser of PostgreSQL 17, built from a fork of `libpg_query`.
import { parsePlPgSQLSync, parseSync, scanSync } from '@libpg-query/parser'

/**
 * Finds each use of a soft-deletable table in a function or a view, with the parser of PostgreSQL 17:
 * https://github.com/constructive-io/libpg-query-node.
 * A read is the table in FROM, JOIN, USING, UPDATE … FROM or the source of a MERGE, at any depth.
 * It hides deleted rows when `<its alias>.deleted_at IS NULL` is a whole AND part of
 * - the WHERE of the same query, or
 * - the ON of an inner join, or of an outer join for the side that may be missing.
 * The table at any other place counts as a read that shows deleted rows. The target of an INSERT,
 * UPDATE, DELETE or MERGE is a write. A name without a schema is taken as the soft-deletable table,
 * unless a WITH query has it.
 * A text that the parser cannot read is an error. The text of SQL that is built at run time is not
 * read: `buildsSql` says that a PL/pgSQL body has such a statement.
 * A caller first waits for `loadModule` of the parser.
 */
export type TableUse = { table: string; use: 'write' | 'hides deleted' | 'shows deleted' }
export type Body = { uses: TableUse[]; buildsSql: boolean }

type Tree = Record<string, unknown>
type Names = ReadonlySet<string>
/** `withNames` are the WITH queries that the place can see. Each function adds to `uses`. */
type Scope = { tables: Names; withNames: Names; uses: TableUse[] }

const OWN_SCHEMAS: unknown[] = [undefined, 'public', 'private']
const WRITES = ['InsertStmt', 'UpdateStmt', 'DeleteStmt', 'MergeStmt']
const JOIN_FILTERS_LEFT: unknown[] = ['JOIN_INNER', 'JOIN_RIGHT']
const JOIN_FILTERS_RIGHT: unknown[] = ['JOIN_INNER', 'JOIN_LEFT']
/** `read` handles these by itself. The names after FOR UPDATE OF repeat a table of the FROM. */
const READ_APART = ['withClause', 'fromClause', 'usingClause', 'sourceRelation', 'lockingClause']

const isTree = (value: unknown): value is Tree => typeof value === 'object' && value !== null
const child = (value: unknown, key: string): unknown => (isTree(value) ? value[key] : undefined)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const textOf = (node: unknown) => child(child(node, 'String'), 'sval')

function andParts(condition: unknown): unknown[] {
  const bool = child(condition, 'BoolExpr')
  if (child(bool, 'boolop') === 'AND_EXPR') return list(child(bool, 'args')).flatMap(andParts)
  return condition === undefined ? [] : [condition]
}

/**
 * A column name with a schema counts only for the table of that schema, and never for a table with an
 * alias. A table without a schema counts as `public`.
 */
function hidesDeleted(condition: unknown, range: Tree): boolean {
  const test = child(condition, 'NullTest')
  if (child(test, 'nulltesttype') !== 'IS_NULL') return false
  const names = list(child(child(child(test, 'arg'), 'ColumnRef'), 'fields')).map(textOf)
  if (names.at(-1) !== 'deleted_at') return false
  const alias = child(range.alias, 'aliasname')
  if (names.length > 2 && (alias || names.at(-3) !== (range.schemaname ?? 'public'))) return false
  return names.length === 1 || names.at(-2) === (alias ?? range.relname)
}

function add(range: Tree, use: TableUse['use'], { tables, uses }: Scope) {
  const table = String(range.relname)
  if (OWN_SCHEMAS.includes(range.schemaname) && tables.has(table)) uses.push({ table, use })
}

function addRead(range: Tree, filters: unknown[], scope: Scope) {
  if (range.schemaname === undefined && scope.withNames.has(String(range.relname))) return
  const hides = filters.some((filter) => hidesDeleted(filter, range))
  add(range, hides ? 'hides deleted' : 'shows deleted', scope)
}

/** A WITH query sees the names before it, and with RECURSIVE all names. */
function readWith(clause: unknown, scope: Scope): Scope {
  const queries = list(child(clause, 'ctes')).map((query) => child(query, 'CommonTableExpr'))
  const nameOf = (query: unknown) => String(child(query, 'ctename'))
  const withNames = new Set(scope.withNames)
  const inner = { ...scope, withNames }
  if (child(clause, 'recursive') === true) for (const query of queries) withNames.add(nameOf(query))
  for (const query of queries) {
    read(child(query, 'ctequery'), inner)
    withNames.add(nameOf(query))
  }
  return inner
}

/** `filters` are the conditions that each row of the item must pass. */
function readSource(item: unknown, filters: unknown[], scope: Scope) {
  const range = child(item, 'RangeVar')
  const join = child(item, 'JoinExpr')
  if (isTree(range)) addRead(range, filters, scope)
  else if (isTree(join)) {
    const both = [...filters, ...andParts(join.quals)]
    readSource(join.larg, JOIN_FILTERS_LEFT.includes(join.jointype) ? both : filters, scope)
    readSource(join.rarg, JOIN_FILTERS_RIGHT.includes(join.jointype) ? both : filters, scope)
    read(join.quals, scope)
  } else read(item, scope)
}

function readStatement(statement: Tree, target: Tree, scope: Scope) {
  add(target, 'write', scope)
  read({ ...statement, relation: undefined }, scope)
}

function read(node: unknown, outer: Scope) {
  if (Array.isArray(node)) for (const item of node) read(item, outer)
  if (!isTree(node) || Array.isArray(node)) return
  if (typeof node.relname === 'string') addRead(node, [], outer)
  const scope = readWith(node.withClause, outer)
  const filters = andParts(node.whereClause)
  for (const item of [...list(node.fromClause), ...list(node.usingClause)])
    readSource(item, filters, scope)
  readSource(node.sourceRelation, [], scope)
  for (const [key, value] of Object.entries(node)) {
    const target = WRITES.includes(key) ? child(value, 'relation') : undefined
    if (isTree(value) && isTree(target)) readStatement(value, target, scope)
    else if (!READ_APART.includes(key)) read(value, scope)
  }
}

function usesIn(statement: unknown, tables: Names): TableUse[] {
  const uses: TableUse[] = []
  read(statement, { tables, withNames: new Set(), uses })
  return uses
}

/** Gives the value of each `key` at any depth. */
function findAll(node: unknown, key: string): unknown[] {
  if (!isTree(node)) return []
  return Object.entries(node).flatMap(([name, value]) => [
    ...(name === key ? [value] : []),
    ...findAll(value, key),
  ])
}

/**
 * Mode 0 is a statement. The other modes are an expression or an assignment. `SELECT` in front makes
 * a statement of an expression. An assignment `target := value` becomes `SELECT target , value`.
 */
function statementOf(expression: unknown): string {
  const query = String(child(expression, 'query'))
  return child(expression, 'parseMode') === 0 ? query : `SELECT ${query.replace(':=', ',')}`
}

/** The parser drops the default of a `record` declaration and gives no error. */
function refuseRecordDefault(body: string) {
  const words = scanSync(body)
    .tokens.filter(({ tokenName }) => !/_COMMENT$|^SCONST$/.test(tokenName))
    .map(({ text }) => text.toLowerCase())
  if (/(^| )record (not null )?(:=|=|default) /.test(words.join(' ')))
    throw new Error('a record declaration has a default')
}

const DYNAMIC = ['PLpgSQL_stmt_dynexecute', 'PLpgSQL_stmt_dynfors', 'dynquery']

function readPlpgsql(definition: string, body: string, tables: Names): Body {
  refuseRecordDefault(body)
  const tree = parsePlPgSQLSync(definition)
  const statements = findAll(tree, 'PLpgSQL_expr').map(statementOf)
  return {
    uses: statements.flatMap((statement) => usesIn(parseSync(statement), tables)),
    buildsSql: DYNAMIC.some((key) => findAll(tree, key).length > 0),
  }
}

/** Reads the text of `pg_get_functiondef`. */
export function readFunction(definition: string, tables: Names): Body {
  const created = findAll(parseSync(definition), 'CreateFunctionStmt')[0]
  const options = findAll(child(created, 'options'), 'DefElem')
  const option = (name: string) =>
    child(
      options.find((item) => child(item, 'defname') === name),
      'arg',
    )
  const language = textOf(option('language'))
  const atomic = child(created, 'sql_body')
  const body = findAll(option('as'), 'sval')[0]
  if (language === 'sql' && atomic) return { uses: usesIn(atomic, tables), buildsSql: false }
  if (language === 'sql' && typeof body === 'string')
    return { uses: usesIn(parseSync(body), tables), buildsSql: false }
  if (language === 'plpgsql' && typeof body === 'string')
    return readPlpgsql(definition, body, tables)
  throw new Error(`cannot read language ${language}`)
}

/** Reads one or more SQL statements, such as the text of `pg_get_viewdef`. */
export const readSql = (sql: string, tables: Names): Body => ({
  uses: usesIn(parseSync(sql), tables),
  buildsSql: false,
})
