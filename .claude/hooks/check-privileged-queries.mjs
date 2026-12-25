#!/usr/bin/env node

// Each use of the privileged client in app code is on the exact list .claude/privileged-queries.json
// (R-ORG-01, R-ORG-02). A new, changed or absent line fails. The reviewer judges each changed line.
//
// Usage:  node .claude/hooks/check-privileged-queries.mjs
// Exit:   0 the list is exact | 1 finding | 2 could not run
//
// A query with no organisation filter needs a `scope` on its line. The guard proves what it can:
//   helper <function>            the query is an argument of a function that filters it first;
//                                not for an insert or an upsert
//   checked row <function>, …    each function has a query that filters by organisation, and only
//                                one file on the list has a function of that name. A written row
//                                that carries the organisation proves nothing.
//   reference table              a select of tables of REFERENCE_TABLES only, embeds included
//   sign-in                      a select of `users`, or an update of `users` with eq('id', …),
//                                without embeds, with a column list that the guard can read, in a
//                                file of SIGN_IN_QUERY_FILES
// Files that end with `.test.` or `.spec.` and a code extension, e2e, scripts and integration support
// are not read. `noRestrictedImports` in biome.json refuses an import of them in app and package
// code.
// Not covered:
//   - where a value comes from, and a condition around an added filter
//   - the plain columns of a query
//   - the content of a row that a variable or a function holds; for an update this includes its
//     organisation
//   - what a caller adds to a query that a function returns, when the function has no name (a
//     callback), is called by another name or in square brackets, or is a member of an object whose
//     type is declared apart
//   - a function that a later statement puts in an object of functions
//   - embeds in a column list from outside app code (a package, a request), and an embed whose name
//     is put together from parts
//   - a function with a column-list parameter that is called by another name or passed on
//   - import() or require() with an address that is not a literal text
//   - a client made from the `SupabaseClient` class
//   - an import that Biome does not see: a path with its file extension (`./a.test.js`), a folder
//     alone (`../e2e`), and a template text in import()

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadTypescript } from './load-typescript.mjs'
import { CouldNotRun, scan } from './privileged-queries-scan.mjs'

const LIST = '.claude/privileged-queries.json'
const TYPES = 'packages/db/src/types.ts'
const REFERENCE_TABLES = new Set(['courses', 'easa_subjects', 'easa_topics', 'easa_subtopics'])
/** The sign-in account files that look up a user before sign-in. */
const SIGN_IN_QUERY_FILES = new Set([
  'apps/web/lib/auth/password-pending-marker.ts',
  'apps/web/lib/auth/recovery-code.ts',
])

const keyOf = ({ scope: _scope, ...line }) => JSON.stringify(line)

function readList(root) {
  try {
    const { lines } = JSON.parse(readFileSync(join(root, LIST), 'utf8'))
    if (!Array.isArray(lines) || lines.some((l) => typeof l?.file !== 'string'))
      throw new Error('it is not { "lines": [{ "file": … }] }')
    return lines
  } catch (e) {
    throw new CouldNotRun(`cannot read ${LIST} (${e.message})`)
  }
}

async function readSchema(root) {
  try {
    const { loadSchema } = await import('./check-soft-delete-guard.mjs')
    return loadSchema(readFileSync(join(root, TYPES), 'utf8'))
  } catch (e) {
    throw new CouldNotRun(`cannot read ${TYPES} (${e.message})`)
  }
}

/** Give the second and each later equal line a number. */
function number(entries) {
  const seen = new Map()
  for (const { line } of entries) {
    const key = keyOf(line)
    const n = (seen.get(key) ?? 0) + 1
    seen.set(key, n)
    if (n > 1) line.n = n
  }
}

/** Why a `checked row` scope is wrong, or null. */
function checkedRowFault(scope, { checked, filesOf }) {
  const names = scope.slice('checked row '.length).split(', ')
  const without = names.filter((name) => !checked.has(name))
  if (without.length) return `scope '${scope}': no checked query in ${without.join(', ')}`
  const shared = names.filter((name) => filesOf.get(name).size > 1)
  return shared.length
    ? `scope '${scope}': more than one file on the list has ${shared.join(', ')}`
    : null
}

/** True for a select that reads reference tables only. */
function isReferenceRead({ table, command, embeds, isReadable }, schema) {
  const tables = [table, ...embeds.map((embed) => embed.split('!')[0])]
  const isReference = (name) =>
    REFERENCE_TABLES.has(name) && schema.get(name)?.has('organization_id') === false
  return command === 'select' && isReadable && tables.every(isReference)
}

/** True for a lookup of a user, or an update of one user by id, in a sign-in account file. */
const isSignInQuery = ({ line, query }) =>
  query.table === 'users' &&
  query.embeds.length === 0 &&
  query.isReadable &&
  SIGN_IN_QUERY_FILES.has(line.file) &&
  (query.command === 'select' || (query.command === 'update' && query.byId))

/** Why the scope of a query is wrong, or null. */
function scopeFault(entry, scope, facts) {
  const { byOrg, rowOrg } = entry.query
  if (byOrg || rowOrg)
    return scope === undefined ? null : 'the query filters by organisation: remove its scope'
  if (typeof scope !== 'string')
    return 'the query has no organisation filter: its line needs a scope'
  if (scope.startsWith('helper '))
    return isProvedHelper(entry.query, scope)
      ? null
      : `scope '${scope}': the query is no argument of a function that filters it first, or it is an insert or an upsert`
  if (scope.startsWith('checked row ')) return checkedRowFault(scope, facts)
  if (scope === 'reference table')
    return isReferenceRead(entry.query, facts.schema)
      ? null
      : `scope '${scope}': the query is no select of reference tables only`
  if (scope === 'sign-in')
    return isSignInQuery(entry)
      ? null
      : `scope '${scope}': the query is no select of 'users', and no update with eq('id', …), without embeds, with a column list that the guard can read, in a sign-in account file of apps/web/lib/auth/`
  return `scope '${scope}' is unknown`
}

/** True when a function filters the query. A filter does not limit an insert or an upsert. */
const isProvedHelper = ({ command, helper }, scope) =>
  command !== 'insert' &&
  command !== 'upsert' &&
  helper?.proved === true &&
  scope === `helper ${helper.name}`

function compare(entries, listed, schema) {
  const faults = []
  const fault = (line, text) => faults.push(`✖ ${line.file} — ${text}\n${JSON.stringify(line)}`)
  const byKey = new Map()
  for (const line of listed) {
    if (byKey.has(keyOf(line))) fault(line, 'the line is on the list twice')
    byKey.set(keyOf(line), line)
  }

  const checked = new Set()
  const filesOf = new Map()
  for (const { line, query } of entries) {
    filesOf.set(line.function, (filesOf.get(line.function) ?? new Set()).add(line.file))
    const scope = byKey.get(keyOf(line))?.scope
    if (query && (query.byOrg || isProvedHelper(query, scope))) checked.add(line.function)
  }
  for (const entry of entries) {
    const key = keyOf(entry.line)
    const line = byKey.get(key)
    byKey.delete(key)
    if (!line) {
      const needs = entry.query && !entry.query.byOrg && !entry.query.rowOrg ? ', with a scope' : ''
      fault(entry.line, `line ${entry.at} is not on the list. Check it, then add${needs}:`)
      continue
    }
    const why = entry.query
      ? scopeFault(entry, line.scope, { schema, checked, filesOf })
      : line.scope === undefined
        ? null
        : 'only a query has a scope'
    if (why) fault(line, why)
  }
  for (const line of byKey.values()) fault(line, 'no code gives this line. Remove it:')
  return faults
}

async function main() {
  const ts = loadTypescript('privileged-queries')
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const listed = readList(root)
  const schema = await readSchema(root)
  const { files, queries, entries, problems } = scan(ts, root)
  number(entries)
  const faults = [
    ...problems.map((p) => `✖ ${p.file}:${p.line} — ${p.text}`),
    ...compare(entries, listed, schema),
  ]
  for (const f of faults) console.error(f)
  if (faults.length) console.error(`The list is ${LIST}. Rules: R-ORG-01, R-ORG-02.`)
  console.log(
    `[privileged-queries] ${files} files, ${queries} queries, ${entries.length} lines, ${faults.length} findings`,
  )
  return faults.length ? 1 : 0
}

try {
  process.exitCode = await main()
} catch (e) {
  console.error(
    `✖ privileged-queries: could not run: ${e instanceof CouldNotRun ? e.message : e.stack}`,
  )
  process.exitCode = 2
}
// Check-id: CHK-SEC-06 — Blocks a query of the privileged client that is not on the exact list
