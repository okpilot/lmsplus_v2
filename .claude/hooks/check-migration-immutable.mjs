#!/usr/bin/env node

// Mechanical guard: mechanises R-MIG-01 (Decision 354) — a migration already on master is never
// edited, deleted or renamed; a change goes in a new migration.
//
// Usage:  node .claude/hooks/check-migration-immutable.mjs --base-merge-parent   (CI: base HEAD^1 on the PR merge checkout)
//         node .claude/hooks/check-migration-immutable.mjs --base <ref>          (local: merge-base <ref> HEAD vs HEAD)
// Exit:   0 = no migration already at the base was modified, deleted or type-changed
//         1 = at least one finding
//         2 = the check COULD NOT RUN (usage, git failure, no second parent, unresolvable ref)
//
// `--no-renames`: a rename shows as a delete of the old path plus an add of the new one, so it fails.
// Added files (`A`) are never findings. A git fault is exit 2, never 0.

import { execFileSync } from 'node:child_process'
import { argv, env, exit, stderr } from 'node:process'
import { pathToFileURL } from 'node:url'

const MAX_BUFFER = 64 * 1024 * 1024
const PATHSPEC = ':(top)supabase/migrations/*.sql'
const USAGE = 'usage: check-migration-immutable.mjs --base-merge-parent | --base <ref>'

/** Env without inherited repo pointers: the guard grades the repository of its cwd (issue #2262). */
function cleanEnv() {
  const out = { ...env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete out[k]
  return out
}

export function git(args) {
  return execFileSync('git', args, {
    env: cleanEnv(),
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/** Parse `--name-status -z` output into `{ status, path }[]`. Throws on a desynchronised stream. */
export function parseNameStatus(out) {
  const parts = out.split('\0')
  if (parts[parts.length - 1] === '') parts.pop()
  if (parts.length % 2 !== 0) throw new Error('git diff -z output has an odd field count')
  const findings = []
  for (let i = 0; i < parts.length; i += 2) {
    if (!/^[A-Z]$/.test(parts[i])) throw new Error(`unexpected status field: ${parts[i]}`)
    findings.push({ status: parts[i], path: parts[i + 1] })
  }
  return findings
}

/** Parse argv into `{ mode, ref }`, or null on a usage error. */
export function parseArgs(args) {
  if (args.length === 1 && args[0] === '--base-merge-parent') return { mode: 'merge-parent' }
  if (args.length === 2 && args[0] === '--base' && args[1] && !args[1].startsWith('-'))
    return { mode: 'base', ref: args[1] }
  return null
}

export function resolveBase(opts) {
  if (opts.mode === 'merge-parent') {
    git(['rev-parse', '--verify', 'HEAD^2^{commit}'])
    return git(['rev-parse', '--verify', 'HEAD^1^{commit}']).trim()
  }
  git(['rev-parse', '--verify', `${opts.ref}^{commit}`])
  return git(['merge-base', opts.ref, 'HEAD']).trim()
}

function main() {
  const opts = parseArgs(argv.slice(2))
  if (!opts) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  let findings
  try {
    const base = resolveBase(opts)
    const out = git([
      'diff',
      '--name-status',
      '--no-renames',
      '--diff-filter=MDT',
      '-z',
      base,
      'HEAD',
      '--',
      PATHSPEC,
    ])
    findings = parseNameStatus(out)
  } catch (e) {
    stderr.write(`check-migration-immutable: could not run: ${e.message}\n${USAGE}\n`)
    return 2
  }
  for (const f of findings)
    stderr.write(
      `${f.status}\t${f.path}: a merged migration is never edited; write a new migration instead (R-MIG-01)\n`,
    )
  return findings.length > 0 ? 1 : 0
}

if (import.meta.url === pathToFileURL(argv[1]).href) exit(main())
// Check-id: CHK-DB-05 — Fails CI when a pull request edits, deletes or renames a migration already on master
