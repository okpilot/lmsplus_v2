#!/usr/bin/env node

// Mechanical guard: R-MIG-04 — every name in supabase/migrations/ matches
// ^[0-9]{14}_[a-z0-9_]+\.sql$ (14-digit timestamp, underscore, lower-case description).
//
// Usage:  node .claude/hooks/check-migration-name.mjs
//         node .claude/hooks/check-migration-name.mjs --dir <folder>   (tests)
// Exit:   0 = every name matches
//         1 = at least one name does not
//         2 = the check COULD NOT RUN (usage, missing path or path that is not a folder, read fault, empty folder)
//
// The folder is resolved from this file's location, not the working directory.

import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const NAME_RE = /^[0-9]{14}_[a-z0-9_]+\.sql$/
const DEFAULT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'supabase',
  'migrations',
)

export function isMigrationName(name) {
  return NAME_RE.test(name)
}

function parseArgs(argv) {
  const args = argv.slice(2)
  if (args.length === 0) return { dir: DEFAULT_DIR }
  if (args[0] === '--dir' && args.length === 2) return { dir: args[1] }
  return null
}

function main() {
  const opts = parseArgs(process.argv)
  if (!opts) {
    console.error('usage: check-migration-name.mjs [--dir <folder>]')
    return 2
  }
  let names
  try {
    names = readdirSync(opts.dir)
  } catch (err) {
    console.error(`check-migration-name: cannot read ${opts.dir}: ${err.message}`)
    return 2
  }
  if (names.length === 0) {
    console.error(`check-migration-name: ${opts.dir} is empty`)
    return 2
  }
  const bad = names.filter((n) => !isMigrationName(n))
  for (const n of bad) {
    console.error(`${n}: migration file name must match ^[0-9]{14}_[a-z0-9_]+\\.sql$ (R-MIG-04)`)
  }
  if (bad.length > 0) return 1
  console.log(`check-migration-name: ${names.length} names OK`)
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main()
}
// Check-id: CHK-DB-08 — Fails CI when a migration file name is not a 14-digit timestamp, an underscore and a lower-case description
