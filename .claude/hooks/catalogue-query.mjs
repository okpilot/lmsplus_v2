// The answer of `catalogue.mjs q` for database items. Reads tables.json and functions.json, which
// catalogue-db.mjs builds. Not a guard: catalogue.mjs runs it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const TABLES_FILE = '.claude/catalogue/tables.json'
export const FUNCTIONS_FILE = '.claude/catalogue/functions.json'
/** Largest answer in characters, with its line end: without and with `--all`. */
const ANSWER_LIMIT = 6000
const ALL_LIMIT = 20000

const NAMES_PER_GROUP = 15
const TEXT_LIMIT = 300
const BUILD = 'node .claude/hooks/catalogue-db.mjs build'
const LIMITS = [
  'not covered yet: code (actions, routes, screens) and tests that use this item',
  'not covered: which column a function uses, read or write, functions of auth and storage',
  'not followed: a path through a row rule, a check, a foreign key, a default, an index or a trigger condition (a function uses a table, and the table uses this item)',
  'not shown: a row rule that uses this item only through a function; look up each direct and indirect function (--all direct, --all indirect)',
  '(by name): found in the text of the function; a name in SQL text built at run time, or a table or view without its schema that does not follow FROM, JOIN, INTO, UPDATE or ONLY, can be missing',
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

/** The name of an item without its schema and its arguments. */
export const bareName = (id) => id.replace(/\(.*$/, '').replace(/^[^.]*\./, '')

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

/** States of a trigger that does not fire in a normal session (`session_replication_role` = `origin`). */
const SILENT_STATES = ['disabled', 'replica']

/** Functions that use a table on which `functionId` is a trigger that fires in a normal session. */
function firingFunctions(db, functionId) {
  const fires = (g) => g.function === functionId && !SILENT_STATES.includes(g.state)
  const tables = db.tables.filter((t) => t.triggers?.some(fires))
  return db.functions.filter((f) => tables.some((t) => linkTo(f, t.id)))
}

/** Ids that reach an item through functions and views, and through triggers when asked. */
function reachingIds(db, id, throughTriggers) {
  const nodes = [...db.functions, ...db.tables.filter((t) => t.kind === 'view')]
  const seen = new Set([id])
  // A Set gives the members that are added while the loop runs.
  for (const at of seen) {
    for (const n of nodes) if (linkTo(n, at)) seen.add(n.id)
    if (throughTriggers) for (const f of firingFunctions(db, at)) seen.add(f.id)
  }
  return seen
}

/** The functions that reach an item: `direct`, `indirect`, and `possible` through a trigger. */
function functionsReaching(db, id) {
  const others = db.functions.filter((f) => f.id !== id)
  const sure = reachingIds(db, id, false)
  const all = reachingIds(db, id, true)
  return {
    direct: others.filter((f) => linkTo(f, id)),
    indirect: others.filter((f) => sure.has(f.id) && !linkTo(f, id)),
    possible: others.filter((f) => all.has(f.id) && !sure.has(f.id)),
  }
}

const oneLine = (text) => text.replace(/\s+/g, ' ').trim()

function columnText(c) {
  const parts = [c.name, c.type]
  if (!c.nullable) parts.push('not null')
  if (c.default) parts.push(`default ${c.default}`)
  if (c.generated) parts.push(`generated always as (${oneLine(c.generated)})`)
  return oneLine(parts.join(' '))
}

const ruleText = (rule) =>
  `${rule.name} (${rule.command}${rule.restrictive ? ', restrictive' : ''})`
const otherRules = (db, item) =>
  allRules(db)
    .filter(({ table, rule }) => table !== item.id && linkTo(rule, item.id))
    .map(({ table, rule }) => `${table} ${ruleText(rule)}`)

/** The function that a trigger runs. One outside the items stands only in the definition. */
const triggerFunction = (trigger) =>
  trigger.function ?? /EXECUTE FUNCTION ([^(]+)\(/.exec(trigger.definition)?.[1]
const stateMark = (trigger) => (trigger.state ? ` (${trigger.state})` : '')

/** Groups that only a table of `public` or `private` has. `true` marks a count in the default answer. */
const limitGroups = ({ rights, constraints, indexes }) => [
  rights && ['rights', 'rights', rights],
  constraints && [
    'constraints',
    'constraints',
    constraints.map((c) => oneLine(`${c.name}: ${c.definition}`)),
    true,
  ],
  indexes && ['indexes', 'indexes', indexes.map((i) => oneLine(i.definition)), true],
]

function tableGroups(db, item) {
  const columns = item.columns && ['columns', 'columns', item.columns.map(columnText)]
  const triggers = item.triggers && [
    'triggers',
    'triggers',
    item.triggers.map((t) => `${t.name} runs ${triggerFunction(t)}${stateMark(t)}`),
  ]
  const rules = ['row-rules', 'row rules', item.rowRules.map(ruleText)]
  const others = [
    'other-row-rules',
    'other tables with a row rule that uses it',
    otherRules(db, item),
  ]
  return { first: [columns, rules, triggers, ...limitGroups(item)].filter(Boolean), last: [others] }
}

function functionGroups(db, item) {
  const inTables = db.tables.flatMap((t) =>
    (t.triggers ?? []).filter((g) => g.function === item.id).map((g) => ({ ...g, table: t.id })),
  )
  const triggers = [...inTables, ...(item.outsideTriggers ?? [])].map(
    (g) => `${g.table} ${g.name}${stateMark(g)}`,
  )
  const rules = ['row-rules', 'row rules', otherRules(db, item)]
  return { first: [rules, ['triggers', 'triggers', triggers]], last: [] }
}

/** What an item uses: its own links, then the ids that only its row rules use. */
function usedByItem(item) {
  const own = usesOf(item).map((u) => withMark(u.id, u))
  const ruleIds = new Set((item.rowRules ?? []).flatMap(usesOf).map((u) => u.id))
  const onlyRules = [...ruleIds].filter((id) => !linkTo(item, id)).sort()
  return [...own, ...onlyRules.map((id) => `${id} (row rule)`)]
}

/** Groups of an item as `[key, title, members, isCount]`. */
function groupsOf(db, item) {
  const { first, last } =
    item.kind === 'function' ? functionGroups(db, item) : tableGroups(db, item)
  const { direct, indirect, possible } = functionsReaching(db, item.id)
  const tables = db.tables.filter((t) => t.id !== item.id && linkTo(t, item.id))
  return [
    ...first,
    ['direct', 'direct functions', direct.map((f) => withMark(f.id, linkTo(f, item.id)))],
    ['indirect', 'indirect functions', indirect.map((f) => f.id)],
    ['trigger', 'possible, through a trigger', possible.map((f) => f.id)],
    ...last,
    ['tables', 'tables and views that use it', tables.map((t) => t.id)],
    ['uses', 'it uses', usedByItem(item)],
  ]
}

const shorten = (text) => (text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT)}…` : text)

function headOf(item) {
  const security = [
    item.rowSecurity && `row security ${item.rowSecurity}`,
    item.securityInvoker && `security invoker ${item.securityInvoker}`,
  ]
  const first = [item.id, item.kind, ...security, item.file, item.tags.join(',')]
  const lines = [first.filter(Boolean).join(' | ')]
  if (item.description) lines.push(shorten(item.description))
  if (item.kind === 'function') {
    lines.push(
      shorten(`arguments: ${item.arguments || '-'}`),
      shorten(`result: ${item.result}`),
      `${item.language}, security ${item.securityDefiner ? 'definer' : 'invoker'}, may run: ${item.grants.join(', ') || '-'}; settings: ${item.settings.join('; ') || '-'}`,
    )
  }
  return lines.join('\n    ')
}

function groupText([key, title, members], cap) {
  if (members.length === 0) return `${title}: none found by the script`
  if (cap === 0) return `${title}: ${members.length} (--all ${key})`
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

/**
 * Each item with its groups, then the ids of the rules that name it (`rules.named`) and of the rules
 * that hold its name as a word (`rules.word`). With `all`, every group up to `ALL_LIMIT` and every
 * rule id.
 */
export function itemAnswer(db, items, rules, all = false) {
  const parts = items.map((item) => ({ head: headOf(item), groups: groupsOf(db, item) }))
  const capOf = ([, , , isCount], cap) => (isCount && !all ? 0 : cap)
  const idsText = (ids, cap) => {
    const shown = all ? [...ids] : ids.slice(0, cap)
    const rest = ids.length - shown.length
    if (rest > 0) shown.push(`… ${rest} more (--all)`)
    return shown.join(', ')
  }
  const wordTitle = `rules with the word "${bareName(items[0].id)}", can mean something else`
  const build = (cap) =>
    [
      ...parts.flatMap((p) => [p.head, ...p.groups.map((g) => groupText(g, capOf(g, cap)))]),
      `rules and checks: ${idsText(rules.named, cap) || 'none found by the script'}`,
      ...(rules.word.length > 0 ? [`${wordTitle}: ${idsText(rules.word, cap)}`] : []),
      LIMITS,
    ].join('\n')
  if (!all) return fit(build, NAMES_PER_GROUP, ANSWER_LIMIT)
  const longest = Math.max(...parts.flatMap((p) => p.groups.map((g) => g[2].length)))
  return fit(build, longest, ALL_LIMIT)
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

/** One line for each item: the names that `--all <group>` takes. */
export const groupNames = (db, items) =>
  items
    .map(
      (item) =>
        `groups of ${item.id}: ${groupsOf(db, item)
          .map(([key]) => key)
          .join(', ')}`,
    )
    .join('\n')

/** `entries` (rules and checks) in full, then the `lines` that fit under the limit, then a count. */
export function listAnswer(entries, lines, all) {
  const limit = all ? ALL_LIMIT : ANSWER_LIMIT
  const build = (cap) => {
    const rest = lines.length - cap
    const note = rest > 0 ? [`… ${rest} more${all ? '' : ' (--all)'}`] : []
    return [...entries, ...lines.slice(0, cap), ...note].join('\n')
  }
  let cap = lines.length
  while (cap > 0 && build(cap).length >= limit) cap -= 1
  return build(cap)
}
