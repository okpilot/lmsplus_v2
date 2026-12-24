#!/usr/bin/env node

// Each use of the privileged client in app code is on the exact list .claude/privileged-queries.json
// (R-ORG-01, R-ORG-02). A new, changed or absent line fails. The reviewer judges each changed line.
//
// Usage:  node .claude/hooks/check-privileged-queries.mjs
// Exit:   0 the list is exact | 1 finding | 2 could not run
//
// A query with no organisation filter needs a `scope` on its line. The guard proves what it can:
//   helper <function>            the query is an argument of a function that filters it first
//   checked row <function>, …    each function has a query that filters by organisation
//   reference table              a table of REFERENCE_TABLES with no organization_id
//   sign-in                      a sign-in account file of R-ORG-02
// Not covered: where a value comes from, and a condition around an added filter.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadTypescript } from './load-typescript.mjs'
import { CouldNotRun, SIGN_IN_FILES, scan } from './privileged-queries-scan.mjs'

const LIST = '.claude/privileged-queries.json'
const TYPES = 'packages/db/src/types.ts'
const REFERENCE_TABLES = new Set(['courses', 'easa_subjects', 'easa_topics', 'easa_subtopics'])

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

/** Why the scope of a query is wrong, or null. */
function scopeFault(entry, scope, { schema, checked }) {
  const { org, table, helper } = entry.query
  if (org) return scope === undefined ? null : 'the query filters by organisation: remove its scope'
  if (typeof scope !== 'string')
    return 'the query has no organisation filter: its line needs a scope'
  if (scope.startsWith('helper '))
    return isProvedHelper(helper, scope)
      ? null
      : `scope '${scope}': the query is no argument of a function that filters it first`
  if (scope.startsWith('checked row ')) {
    const names = scope.slice('checked row '.length).split(', ')
    const without = names.filter((name) => !checked.has(name))
    return without.length ? `scope '${scope}': no checked query in ${without.join(', ')}` : null
  }
  if (scope === 'reference table')
    return REFERENCE_TABLES.has(table) && schema.get(table)?.has('organization_id') === false
      ? null
      : `scope '${scope}': '${table}' is no reference table`
  if (scope === 'sign-in')
    return SIGN_IN_FILES.has(entry.line.file)
      ? null
      : `scope '${scope}': the file is no sign-in account file of R-ORG-02`
  return `scope '${scope}' is unknown`
}

const isProvedHelper = (helper, scope) =>
  helper?.proved === true && scope === `helper ${helper.name}`

function compare(entries, listed, schema) {
  const faults = []
  const fault = (line, text) => faults.push(`✖ ${line.file} — ${text}\n${JSON.stringify(line)}`)
  const byKey = new Map()
  for (const line of listed) {
    if (byKey.has(keyOf(line))) fault(line, 'the line is on the list twice')
    byKey.set(keyOf(line), line)
  }

  const checked = new Set()
  for (const { line, query } of entries) {
    const scope = byKey.get(keyOf(line))?.scope
    if (query && (query.org || isProvedHelper(query.helper, scope))) checked.add(line.function)
  }
  for (const entry of entries) {
    const key = keyOf(entry.line)
    const line = byKey.get(key)
    byKey.delete(key)
    if (!line) {
      const needs = entry.query && !entry.query.org ? ', with a scope' : ''
      fault(entry.line, `line ${entry.at} is not on the list. Check it, then add${needs}:`)
      continue
    }
    const why = entry.query
      ? scopeFault(entry, line.scope, { schema, checked })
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
