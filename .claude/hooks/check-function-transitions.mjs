#!/usr/bin/env node

// R-MIG-03 machine check: two public functions that share a name are a recorded signature change.
// Rows come from the live catalogue; the list is `.claude/function-transitions.json`.
//
// Usage:  node .claude/hooks/check-function-transitions.mjs
// Env:    FUNCTION_TRANSITIONS_ROWS  JSON file of [{name, args}] instead of the live database
//         FUNCTION_TRANSITIONS_LIST  transitions list path (default .claude/function-transitions.json)
// Exit:   0 clean | 1 violation | 2 could not run (list unreadable or malformed, database unreachable)

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_LIST = join(HERE, '..', 'function-transitions.json')
const RELEASE = /^v\d+\.\d+\.\d+$/

// Extension members (pg_depend deptype 'e') are not repo migrations. Live path: not mutation-graded.
const QUERY = `SELECT coalesce(json_agg(json_build_object('name', p.proname, 'args', pg_get_function_identity_arguments(p.oid))), '[]'::json) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`

export function findViolations(rows, transitions) {
  const bySig = new Map()
  for (const r of rows) {
    if (!bySig.has(r.name)) bySig.set(r.name, new Set())
    bySig.get(r.name).add(r.args)
  }
  const out = []
  const live = (name, args) => bySig.get(name)?.has(args) === true
  for (const t of transitions) {
    if (!RELEASE.test(String(t.dropRelease))) {
      out.push(`${t.name}: dropRelease ${JSON.stringify(t.dropRelease)} is not vX.Y.Z`)
    }
    if (t.old === t.new) {
      out.push(`${t.name}: transition old and new signature are the same (${t.old})`)
    }
    if (!live(t.name, t.old)) {
      out.push(
        `${t.name}: stale transition, old signature (${t.old}) is no longer live; remove the entry`,
      )
    }
    if (!live(t.name, t.new)) {
      out.push(`${t.name}: transition new signature (${t.new}) is not live`)
    }
  }
  for (const [name, sigs] of bySig) {
    if (sigs.size < 2) continue
    const unlisted = [...sigs].filter(
      (s) => !transitions.some((t) => t.name === name && t.old === s),
    )
    if (unlisted.length === 0) {
      out.push(
        `${name}: no surviving signature, every live signature is recorded as replaced; fix .claude/function-transitions.json`,
      )
    }
    if (unlisted.length > 1) {
      const list = unlisted.map((s) => `(${s})`).join(' and ')
      out.push(
        `${name}: signatures ${list} have no recorded transition; add one to .claude/function-transitions.json`,
      )
    }
    out.push(...chainFindings(name, transitions, unlisted))
  }
  return out
}

function chainFindings(name, transitions, unlisted) {
  const out = []
  const next = new Map()
  for (const t of transitions) {
    if (t.name !== name || t.old === t.new) continue
    if (next.has(t.old)) out.push(`${name}: signature (${t.old}) recorded as replaced twice`)
    else next.set(t.old, t.new)
  }
  if (unlisted.length !== 1) return out
  const [survivor] = unlisted
  let looped = false
  for (const start of next.keys()) {
    const seen = new Set([start])
    let cur = start
    while (cur !== survivor) {
      const step = next.get(cur)
      if (step === undefined) {
        out.push(
          `${name}: chain from (${start}) does not reach the surviving signature (${survivor})`,
        )
        break
      }
      if (seen.has(step)) {
        if (!looped)
          out.push(
            `${name}: chain from (${start}) loops and never reaches the surviving signature (${survivor})`,
          )
        looped = true
        break
      }
      seen.add(step)
      cur = step
    }
  }
  return out
}

function fail2(msg) {
  process.stderr.write(`R-MIG-03: cannot run: ${msg}\n`)
  process.exit(2)
}

function loadTransitions(path) {
  let list
  try {
    list = JSON.parse(readFileSync(path, 'utf8'))
  } catch (e) {
    fail2(`transitions list ${path}: ${e.message}`)
  }
  if (!Array.isArray(list?.transitions)) fail2(`transitions list ${path} has no transitions array`)
  for (const t of list.transitions) {
    const ok = t && ['name', 'old', 'new'].every((k) => typeof t[k] === 'string')
    if (!ok) fail2(`transition needs string name, old, new: ${JSON.stringify(t)}`)
  }
  return list.transitions
}

function queryLive() {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1', '-c', QUERY]
  const attempts = [
    ['psql', ['-h', '127.0.0.1', '-p', '54322', ...args], { PGPASSWORD: 'postgres' }],
    ['docker', ['exec', 'supabase_db_lmsplusv2', 'psql', ...args], {}],
  ]
  const errors = []
  for (const [cmd, a, env] of attempts) {
    const r = spawnSync(cmd, a, {
      encoding: 'utf8',
      env: { ...process.env, ...env },
      timeout: 60000,
    })
    if (!r.error && r.status === 0) return r.stdout
    errors.push(`${cmd}: ${r.error ? r.error.message : (r.stderr || `exit ${r.status}`).trim()}`)
  }
  return fail2(`database unreachable (${errors.join('; ')})`)
}

function loadRows() {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task, runs outside turbo.
  const file = process.env.FUNCTION_TRANSITIONS_ROWS
  let rows
  try {
    rows = JSON.parse(file ? readFileSync(file, 'utf8') : queryLive())
  } catch (e) {
    fail2(`rows: ${e.message}`)
  }
  if (!Array.isArray(rows)) fail2('rows are not an array')
  return rows
}

function main() {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task, runs outside turbo.
  const listPath = process.env.FUNCTION_TRANSITIONS_LIST || DEFAULT_LIST
  const transitions = loadTransitions(listPath)
  const findings = findViolations(loadRows(), transitions)
  if (findings.length === 0) return 0
  for (const f of findings) process.stderr.write(`R-MIG-03: ${f}\n`)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main())
}
// Check-id: CHK-DB-07 — Fails CI when two public functions share a name without a recorded signature transition
