#!/usr/bin/env node

// Mechanical guard: mechanises R-FN-02 — the list of definer functions in `public` only shrinks.
//
// Usage:  node .claude/hooks/check-definer-list.mjs --base-merge-parent   (CI: base HEAD^1 on the PR merge checkout)
//         node .claude/hooks/check-definer-list.mjs --base <ref>          (local: merge-base <ref> HEAD vs HEAD)
// Exit:   0 = each name on the list at HEAD is on the list at the base, or the base has no list file
//         1 = a new name, or the list file is deleted
//         2 = the check COULD NOT RUN (usage, git failure, no second parent, unresolvable ref, unreadable list)
//
// The list file holds one constant with quoted names, after an optional head comment. Any other code is exit 2.

import { argv, exit, stderr } from 'node:process'
import { pathToFileURL } from 'node:url'
import { git, parseArgs, resolveBase } from './check-migration-immutable.mjs'

const LIST = 'packages/db/src/__integration__/definer-in-public.known.ts'
const USAGE = 'usage: check-definer-list.mjs --base-merge-parent | --base <ref>'
const LIST_FILE =
  /^\s*(?:\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)?export const KNOWN_PUBLIC_DEFINER_FUNCTIONS(?:: (?:readonly )?string\[\])? = \[([^\]]*)\](?: as const)?;?\s*$/

/** The names in the text of the list file. Throws when the text holds anything but the list. */
function parseList(text) {
  const body = LIST_FILE.exec(text)?.[1]
  if (body === undefined) throw new Error(`${LIST} holds more than the list, or no list`)
  const items = body.split(',').map((item) => item.trim())
  if (items.at(-1) === '') items.pop()
  return items.map((item) => {
    const name = /^(['"])(\w+)\1$/.exec(item)?.[2]
    if (!name) throw new Error(`${LIST} holds an item that is not a quoted name: ${item}`)
    return name
  })
}

/** The names at `rev`, or null when `rev` has no list file. */
function namesAt(rev) {
  if (git(['ls-tree', '--full-tree', '--name-only', rev, '--', LIST]).trim() === '') return null
  return parseList(git(['show', `${rev}:${LIST}`]))
}

/** One line for each finding. */
function grade(before, after) {
  if (!before) return []
  if (!after) return [`${LIST}: keep the file; an empty list is the end state (R-FN-02)`]
  return after
    .filter((name) => !before.includes(name))
    .map(
      (name) =>
        `${name}: the list only shrinks; put the function in \`private\` behind a wrapper (R-FN-02)`,
    )
}

function main() {
  const opts = parseArgs(argv.slice(2))
  if (!opts) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  let findings
  try {
    findings = grade(namesAt(resolveBase(opts)), namesAt('HEAD'))
  } catch (e) {
    stderr.write(`check-definer-list: could not run: ${e.message}\n${USAGE}\n`)
    return 2
  }
  for (const f of findings) stderr.write(`${f}\n`)
  return findings.length > 0 ? 1 : 0
}

if (import.meta.url === pathToFileURL(argv[1]).href) exit(main())
// Check-id: CHK-DB-12 — Fails CI when a pull request adds a name to the list of definer functions in public
