#!/usr/bin/env node

// Database part of the catalogue (docs/decisions.md Decision 350): tables, views, row rules and
// functions, each with the items that it uses. `node .claude/hooks/catalogue.mjs q` reads the files.
// A link with `by: name` comes from the text of the function, every other link from PostgreSQL or
// plpgsql_check.
//
// Usage:  node .claude/hooks/catalogue-db.mjs build
// Exit:   0 = built | 1 = the build found a problem | 2 = could not run (usage, database, git, biome)

import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { readMigrations, readRows, writeDatabase } from './catalogue-db-read.mjs'

/** Comments, quoted strings, dollar-quoted strings and quoted names, so that none hides in another. */
const TOKEN_RE =
  /--[^\n]*|\/\*[\s\S]*?\*\/|\be'(?:\\.|''|[^'\\])*'|'(?:[^']|'')*'|\$(\w*)\$[\s\S]*?\$\1\$|"[^"]*"/gi
const NAME = '(?:"?(\\w+)"?\\.)?"?(\\w+)"?'
const CREATE_RE = new RegExp(
  `\\b(?:create\\s+(?:or\\s+replace\\s+)?(?:(?:materialized\\s+)?(?:table|view)\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}|function\\s+${NAME}\\s*\\()|(?:create|alter)\\s+policy\\s+(?:"([^"]+)"|(\\w+))\\s+on\\s+${NAME})`,
  'gi',
)
const BODY_RE = /\$(\w*)\$([\s\S]*?)\$\1\$/g
const MENTION_RE = new RegExp(
  `(?:\\b(from|join|into|update|only)\\s+(?:only\\s+)?)?${NAME}(\\s*\\()?`,
  'gi',
)

const SECTION_RE = /\bdeclare\b([\s\S]*?)\bbegin\b/gi
/**
 * `<variable> [constant] <type>`. Before `.<column>%TYPE` the name of the table is read: a whole name
 * that stands directly before `%TYPE` is a column or a variable.
 */
const DECLARATION_RE = new RegExp(`^\\s*"?\\w+"?\\s+(?:constant\\s+)?${NAME}(?!["\\w]|%type)`, 'i')

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const byId = (a, b) => compare(a.id, b.id)
const nameOf = (id) => id.replace(/\(.*$/, '')
const EXTEND = 'extend the reader in catalogue-db.mjs'
/** A rename or a move to another schema is not read, except a move of a function. */
const MOVED = `renamed or moved? ${EXTEND}`

/** SQL without its comments, and without the text of its strings unless `keepStrings`. */
function stripSql(sql, keepStrings) {
  return sql.replace(TOKEN_RE, (token) => {
    if (token.startsWith('--') || token.startsWith('/*')) return ' '
    return keepStrings || token.startsWith('"') ? token : "''"
  })
}

/**
 * Name to `[{ file, body }]`, oldest first. A row rule has the key `<table>.<rule name>`, and
 * `ALTER POLICY` counts too.
 */
function creations(migrations) {
  const made = new Map()
  for (const { file, sql } of migrations) {
    const text = stripSql(sql, true)
    for (const m of text.matchAll(CREATE_RE)) {
      const [, tableSchema, table, fnSchema, fn, quoted, plain, ruleSchema, ruleTable] = m
      const id =
        `${ruleSchema ?? tableSchema ?? fnSchema ?? 'public'}.${ruleTable ?? table ?? fn}`.toLowerCase()
      const key = ruleTable ? `${id}.${quoted ?? plain.toLowerCase()}` : id
      BODY_RE.lastIndex = m.index + m[0].length
      const body = fn ? BODY_RE.exec(text)?.[2] : undefined
      made.set(key, [...(made.get(key) ?? []), { file, body }])
    }
  }
  return made
}

/** Ids of the known items that a text names. A name without schema is in `public`. */
function namedItems(text, known) {
  const found = new Set()
  for (const [, before, schema, name, call] of text.matchAll(MENTION_RE)) {
    if (!schema && !before && !call) continue
    for (const id of known.get(`${schema ?? 'public'}.${name}`.toLowerCase()) ?? []) found.add(id)
  }
  return found
}

/** Ids of the tables and views whose row, or column, is the type of a variable. */
function declaredItems(body, types) {
  const found = new Set()
  for (const [, section] of stripSql(body, false).matchAll(SECTION_RE)) {
    for (const declaration of section.split(';')) {
      const [, schema, name] = DECLARATION_RE.exec(declaration) ?? []
      const type = `${schema ?? 'public'}.${name}`.toLowerCase()
      for (const id of types.get(type) ?? []) found.add(id)
    }
  }
  return found
}

/** Links of one function: those of `sure` first, then those by name. */
function functionUses(fn, sure, { known, types, views, firedFunctions }) {
  const uses = new Map([...sure].map((id) => [id, { id }]))
  const isDynamic = /\bexecute\b/i.test(stripSql(fn.body, false))
  const isUnchecked =
    fn.language !== 'plpgsql' || (fn.result === 'trigger' && !firedFunctions.has(fn.id))
  for (const id of namedItems(stripSql(fn.body, isDynamic), known)) {
    if (!uses.has(id) && (isDynamic || isUnchecked || views.has(id)))
      uses.set(id, { id, by: 'name' })
  }
  for (const id of declaredItems(fn.body, types)) {
    if (!uses.has(id)) uses.set(id, { id, by: 'name' })
  }
  uses.delete(fn.id)
  return [...uses.values()].sort(byId)
}

const asUses = (ids) => [...ids].sort(compare).map((id) => ({ id }))

function ruleItems(rows, made, errors) {
  return rows.map((r) => {
    const table = `${r.schema}.${r.table}`
    const file = made.get(`${table}.${r.name}`)?.at(-1).file
    if (!file) errors.push(`${table}: no migration creates row rule ${r.name} (${MOVED})`)
    const { name, description, restrictive, command, roles, using, check } = r
    const item = { name, description, file, tags: ['database'], restrictive, command, roles }
    return { table, item: { ...item, using, check, uses: asUses(r.uses) } }
  })
}

function tableItems(rows, made, errors) {
  const rules = Map.groupBy(ruleItems(rows.rowRules, made, errors), (r) => r.table)
  return rows.tables.map((t) => {
    const id = `${t.schema}.${t.name}`
    const rowRules = (rules.get(id) ?? [])
      .map((r) => r.item)
      .sort((a, b) => compare(a.name, b.name))
    const { kind, rowSecurity, securityInvoker } = t
    if (t.schema === 'storage') return { id, kind, rowSecurity, tags: ['database'], rowRules }
    const file = made.get(id)?.at(-1).file
    if (!file) errors.push(`${id}: no migration creates it (${MOVED})`)
    const { description, columns, constraints, indexes, triggers, rights, uses } = t
    const head = { id, kind, rowSecurity, securityInvoker, description, file, tags: ['database'] }
    return {
      ...head,
      columns,
      constraints,
      indexes,
      triggers,
      rights,
      uses: asUses(uses),
      rowRules,
    }
  })
}

/**
 * The last migration that creates the function with its live body: under its own schema, else under
 * the other one (`ALTER FUNCTION … SET SCHEMA`). A local database that is behind the migrations can
 * name an older file; CI builds from a fresh database and fails on the difference.
 */
function functionFile(fn, made, errors) {
  const other = fn.schema === 'public' ? 'private' : 'public'
  const holding = (schema) =>
    made.get(`${schema}.${fn.name}`.toLowerCase())?.findLast((c) => c.body === fn.body)
  const match = holding(fn.schema) ?? holding(other)
  if (!match) {
    const unread = 'a BEGIN ATOMIC body and a body in single quotes are not read'
    errors.push(`${fn.id}: no migration of that name holds the live body; ${unread} (${MOVED})`)
  }
  return match?.file
}

function functionItem(fn, file, uses) {
  const { id, description, result, language, securityDefiner, settings, grants } = fn
  const item = { id, description, file, tags: ['database'], arguments: fn.arguments, result }
  return { ...item, language, securityDefiner, settings, grants, uses }
}

/** One problem for each link that names an id outside the items. */
function unknownLinks(rows, tables) {
  const ids = new Set([...tables, ...rows.functions].map((i) => i.id))
  const linked = new Set([
    ...[...rows.tables, ...rows.rowRules, ...rows.functions].flatMap((r) => r.uses),
    // A trigger that runs a function of another schema has no function id.
    ...rows.tables.flatMap((t) => t.triggers.map((g) => g.function)).filter(Boolean),
    ...rows.checked.flatMap((l) => [l.from, l.to]),
  ])
  return [...linked].filter((id) => !ids.has(id)).map((id) => `${id}: a link names it, but no item`)
}

/** One problem for each trigger condition that names an item: no item shows it. */
const outsideTriggerErrors = (triggers) =>
  triggers
    .filter((t) => t.uses)
    .map((t) => `${t.table}: trigger ${t.name} has a condition with ${t.uses}; ${EXTEND}`)

const outsideTrigger = ({ table, name, definition, state }) => ({ table, name, definition, state })

/** One problem for each row rule that uses an item and that no item shows. */
const outsideRowRuleErrors = (rules) =>
  rules.map((r) => `${r.table}: row rule ${r.name} uses an item; ${EXTEND}`)

/** The items of tables.json and functions.json, and every problem found. */
export function buildDatabase(rows, migrations) {
  const errors = [
    ...outsideTriggerErrors(rows.outsideTriggers),
    ...outsideRowRuleErrors(rows.outsideRowRules),
  ]
  if (rows.tables.length === 0) errors.push('the query returned no table')
  if (rows.functions.length === 0) errors.push('the query returned no function')
  const made = creations(migrations)
  const tables = tableItems(rows, made, errors).sort(byId)
  errors.push(...unknownLinks(rows, tables))
  const ids = [...tables, ...rows.functions].map((i) => i.id)
  const known = Map.groupBy(ids, (id) => nameOf(id).toLowerCase())
  const types = Map.groupBy(
    tables.map((t) => t.id),
    (id) => id.toLowerCase(),
  )
  const views = new Set(tables.filter((t) => t.kind === 'view').map((t) => t.id))
  const runBy = Map.groupBy(rows.outsideTriggers, (t) => t.function)
  const fired = [...rows.tables.flatMap((t) => t.triggers), ...rows.outsideTriggers]
  const firedFunctions = new Set(fired.map((t) => t.function))
  const checked = Map.groupBy(rows.checked, (l) => l.from)
  const index = { known, types, views, firedFunctions }
  const functions = rows.functions.map((fn) => {
    const links = new Set([...fn.uses, ...(checked.get(fn.id) ?? []).map((l) => l.to)])
    const file = functionFile(fn, made, errors)
    const item = functionItem(fn, file, functionUses(fn, links, index))
    const triggers = runBy.get(fn.id)?.map(outsideTrigger)
    return triggers ? { ...item, outsideTriggers: triggers } : item
  })
  const isUnlinked = functions.length > 0 && functions.every((f) => f.uses.length === 0)
  if (isUnlinked) errors.push('no function has a link')
  return { tables, functions: functions.sort(byId), errors }
}

export function main(args) {
  if (args[0] !== 'build' || args.length !== 1) {
    console.error('usage: catalogue-db.mjs build')
    return 2
  }
  const { tables, functions, errors } = buildDatabase(readRows(), readMigrations())
  if (errors.length > 0) {
    console.error('✖ database catalogue: build found problems\n')
    for (const e of errors) console.error(`  ${e}`)
    return 1
  }
  writeDatabase(tables, functions)
  return 0
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    exit(main(argv.slice(2)))
  } catch (err) {
    console.error(`✖ database catalogue: could not run — ${err.message}`)
    exit(2)
  }
}
// Check-id: CHK-DB-13 — Fails CI when the committed list of tables, row rules and database functions differs from the local schema
