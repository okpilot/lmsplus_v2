// The answer of `catalogue.mjs q` for database items. Reads tables.json and functions.json, which
// catalogue-db.mjs builds. Not a guard: catalogue.mjs runs it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const TABLES_FILE = '.claude/catalogue/tables.json'
export const FUNCTIONS_FILE = '.claude/catalogue/functions.json'
/** Largest answer in characters, with its line end: without and with `--all`. */
export const ANSWER_LIMIT = 6000
export const ALL_LIMIT = 20000

const NAMES_PER_GROUP = 15
const TEXT_LIMIT = 300
const BUILD = 'node .claude/hooks/catalogue-db.mjs build'
const LIMITS = [
  'not covered yet: code (actions, routes, screens) and tests that use this item',
  'not covered: which column a function uses, read or write, functions of auth and storage',
  '(by name): found in the text of the function; a name in SQL text built at run time can be missing',
].join('\n')

function readItems(root, file, key) {
  try {
    const items = JSON.parse(readFileSync(join(root, file), 'utf8'))[key]
    if (!Array.isArray(items)) throw new Error(`no list "${key}"`)
    return items
  } catch (err) {
    throw new Error(`cannot read ${file} (${err.message}); run: ${BUILD}`)
  }
}

/** `{ tables, functions }`; throws with the file and its build command when one is not readable. */
export function loadDatabase(root) {
  return {
    tables: readItems(root, TABLES_FILE, 'tables'),
    functions: readItems(root, FUNCTIONS_FILE, 'functions').map((f) => ({
      kind: 'function',
      ...f,
    })),
  }
}

const allRules = (db) => db.tables.flatMap((t) => t.rowRules.map((rule) => ({ table: t.id, rule })))

/** One line for each kind: `<kind> | <number of items>`. */
export function kindCounts(db) {
  const views = db.tables.filter((t) => t.kind === 'view').length
  return [
    'database items (look up with: node .claude/hooks/catalogue.mjs q <table or function>)',
    `tables | ${db.tables.length - views}`,
    `views | ${views}`,
    `row rules | ${allRules(db).length}`,
    `functions | ${db.functions.length}`,
  ].join('\n')
}

/** Items whose id is the term, with or without the schema and the arguments. */
export function findItems(db, term) {
  const t = term.toLowerCase()
  return [...db.tables, ...db.functions].filter((i) => {
    const id = i.id.toLowerCase()
    const name = id.replace(/\(.*$/, '')
    return [id, name, id.slice(id.indexOf('.') + 1), name.slice(name.indexOf('.') + 1)].includes(t)
  })
}

const summary = (id, kind, i) =>
  [id, kind, i.description, i.file, i.tags.join(',')].filter(Boolean).join(' | ')

/** One line for each item or row rule whose id or description holds every word. */
export function searchItems(db, words) {
  const rows = [
    ...[...db.tables, ...db.functions].map((i) => [i.id, i.kind, i]),
    ...allRules(db).map(({ table, rule }) => [`${table}.${rule.name}`, 'row rule', rule]),
  ]
  return rows
    .filter(([id, , i]) => {
      const text = `${id} ${i.description ?? ''}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    .map(([id, kind, i]) => summary(id, kind, i))
}

const usesOf = (i) => i.uses ?? []
const linkTo = (i, id) => usesOf(i).find((u) => u.id === id)
const withMark = (id, link) => (link?.by ? `${id} (by ${link.by})` : id)

/** Functions that reach an item through another function or a view. */
function indirectFunctions(db, id) {
  const nodes = [...db.functions, ...db.tables.filter((t) => t.kind === 'view')]
  const seen = new Set([id])
  const queue = [id]
  for (const at of queue) {
    for (const n of nodes) {
      if (seen.has(n.id) || !linkTo(n, at)) continue
      seen.add(n.id)
      queue.push(n.id)
    }
  }
  return db.functions.filter((f) => f.id !== id && seen.has(f.id) && !linkTo(f, id))
}

function columnText(c) {
  const parts = [c.name, c.type]
  if (!c.nullable) parts.push('not null')
  if (c.default) parts.push(`default ${c.default}`)
  return parts.join(' ')
}

const ruleText = (rule) =>
  `${rule.name} (${rule.command}${rule.restrictive ? ', restrictive' : ''})`
const otherRules = (db, item) =>
  allRules(db)
    .filter(({ table, rule }) => table !== item.id && linkTo(rule, item.id))
    .map(({ table, rule }) => `${table} ${ruleText(rule)}`)

function tableGroups(db, item) {
  const columns = item.columns && ['columns', 'columns', item.columns.map(columnText)]
  const triggers = item.triggers && [
    'triggers',
    'triggers',
    item.triggers.map((t) => `${t.name} runs ${t.function}`),
  ]
  const rules = ['row-rules', 'row rules', item.rowRules.map(ruleText)]
  const others = [
    'other-row-rules',
    'other tables with a row rule that uses it',
    otherRules(db, item),
  ]
  return { first: [columns, rules, triggers].filter(Boolean), last: [others] }
}

function functionGroups(db, item) {
  const triggers = db.tables.flatMap((t) =>
    (t.triggers ?? []).filter((g) => g.function === item.id).map((g) => `${t.id} ${g.name}`),
  )
  const rules = ['row-rules', 'row rules', otherRules(db, item)]
  return { first: [rules, ['triggers', 'triggers', triggers]], last: [] }
}

/** Groups of an item as `[key, title, members]`. */
function groupsOf(db, item) {
  const { first, last } =
    item.kind === 'function' ? functionGroups(db, item) : tableGroups(db, item)
  const direct = db.functions.filter((f) => f.id !== item.id && linkTo(f, item.id))
  const tables = db.tables.filter((t) => t.id !== item.id && linkTo(t, item.id))
  return [
    ...first,
    ['direct', 'direct functions', direct.map((f) => withMark(f.id, linkTo(f, item.id)))],
    ['indirect', 'indirect functions', indirectFunctions(db, item.id).map((f) => f.id)],
    ...last,
    ['tables', 'tables and views that use it', tables.map((t) => t.id)],
    ['uses', 'it uses', usesOf(item).map((u) => withMark(u.id, u))],
  ]
}

const shorten = (text) => (text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text)

function headOf(item) {
  const lines = [[item.id, item.kind, item.file, item.tags.join(',')].filter(Boolean).join(' | ')]
  if (item.description) lines.push(shorten(item.description))
  if (item.kind === 'function') {
    lines.push(
      shorten(`arguments: ${item.arguments || '-'}`),
      shorten(`result: ${item.result}`),
      `${item.language}, security ${item.securityDefiner ? 'definer' : 'invoker'}, may run: ${item.grants.join(', ') || '-'}`,
    )
  }
  return lines.join('\n    ')
}

function groupText([key, title, members], cap) {
  if (members.length === 0) return `${title}: none found by the script`
  const lines = members.slice(0, cap).map((m) => `    ${m}`)
  const rest = members.length - lines.length
  if (rest > 0) lines.push(`    … ${rest} more (--all ${key})`)
  return [`${title}: ${members.length}`, ...lines].join('\n')
}

/** The text of `build(cap)` for the largest cap that keeps it under the limit. */
function fit(build, cap, limit) {
  const text = build(cap)
  return text.length < limit || cap === 0 ? text.slice(0, limit - 1) : fit(build, cap - 1, limit)
}

/** The default answer: each item with its groups, then the ids of the rules that name the term. */
export function itemAnswer(db, items, ruleIds) {
  const parts = items.map((item) => ({ head: headOf(item), groups: groupsOf(db, item) }))
  const build = (cap) => {
    const shown = ruleIds.slice(0, cap)
    const rest = ruleIds.length - shown.length
    if (rest > 0) shown.push(`… ${rest} more`)
    return [
      ...parts.flatMap((p) => [p.head, ...p.groups.map((g) => groupText(g, cap))]),
      `rules and checks: ${shown.join(', ') || 'none found by the script'}`,
      LIMITS,
    ].join('\n')
  }
  return fit(build, NAMES_PER_GROUP, ANSWER_LIMIT)
}

/** One group of each item in full, or null when no item has a group of that name. */
export function groupAnswer(db, items, key) {
  const parts = items.flatMap((item) =>
    groupsOf(db, item)
      .filter((g) => g[0] === key)
      .map((group) => ({ id: item.id, group })),
  )
  if (parts.length === 0) return null
  const build = (cap) => parts.map((p) => `${p.id}\n${groupText(p.group, cap)}`).join('\n')
  return fit(build, Math.max(...parts.map((p) => p.group[2].length)), ALL_LIMIT)
}

/** Blocks in one text under the limit: in full, else the first line of each, then a count. */
export function listAnswer(blocks, limit) {
  const full = blocks.join('\n')
  if (full.length < limit) return full
  const heads = blocks.map((b) => b.split('\n')[0])
  const note = (cap) =>
    cap < heads.length ? `… ${heads.length - cap} more` : 'only the first line of each item'
  const build = (cap) => [...heads.slice(0, cap), note(cap)].join('\n')
  return fit(build, heads.length, limit)
}
