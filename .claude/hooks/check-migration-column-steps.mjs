#!/usr/bin/env node

// Mechanical guard: mechanises R-MIG-02 (Decision 318) — a column is never renamed or retyped in
// one step; a pull request that adds a migration with `RENAME [COLUMN|ATTRIBUTE] x TO y` or
// `ALTER [COLUMN|ATTRIBUTE] x [SET DATA] TYPE` fails.
//
// Usage:  node .claude/hooks/check-migration-column-steps.mjs --base-merge-parent   (CI: base HEAD^1 on the PR merge checkout)
//         node .claude/hooks/check-migration-column-steps.mjs --base <ref>          (local: merge-base <ref> HEAD vs HEAD)
// Exit:   0 = no added migration renames or retypes a column
//         1 = at least one finding
//         2 = the check COULD NOT RUN (usage, git failure, no second parent, unresolvable ref,
//             unterminated comment, string or quote)
//
// Graded: added files only (A, --no-renames), read at HEAD. Blanked: -- and block comments, dollar-quoted bodies included (newlines kept). Skipped: '…' strings of a RAISE or COMMENT ON statement. Scanned: all other strings (EXECUTE '…', format('…')). Edits to existing migrations: R-MIG-01. Reserved words COLUMN, TABLE and CONSTRAINT are never a name.
// KNOWN GAPS: concatenated DDL ('… RENAME COLUMN ' || quote_ident(a) || ' TO b') unseen. COMMENT ON … IS $$…$$ text still scanned (false positive). A ';' inside a kept string moves the statement window (false positive only). A 'raise' word inside an earlier string of the same statement can blank later DDL (concatenation case). An unterminated string or comment inside a $$ body scans the raw body instead of exit 2. Plain '…' text outside RAISE and COMMENT ON that reads like a rename or retype (e.g. 'Pilots must not alter aircraft type ratings') is a finding (whole-file match, R-MIG-02 Check line): reword the text. An object named type after a non-reserved keyword (ALTER POLICY type ON t …, ALTER INDEX type SET …) is a finding: rename the object or quote it ("type").

import { execFileSync } from 'node:child_process'
import { argv, env, exit, stderr } from 'node:process'
import { pathToFileURL } from 'node:url'

const MAX_BUFFER = 64 * 1024 * 1024
const PATHSPEC = ':(top)supabase/migrations/*.sql'
const USAGE = 'usage: check-migration-column-steps.mjs --base-merge-parent | --base <ref>'

const IDENT =
  '(?:[uU]&"(?:[^"]|"")+"|"(?:[^"]|"")+"|(?!(?:column|table|constraint)(?![\\p{L}\\p{N}_$]))[\\p{L}\\p{N}_$]+|%(?:\\d+\\$)?[IsL])'
const PRE = '(?:\\s+|(?=[uU]&"|"))'
const POST = '(?:\\s+|(?<="))'
const MATCHER = new RegExp(
  `\\brename(?:\\s+(?:column|attribute))?${PRE}${IDENT}${POST}to\\b|\\balter(?:\\s+(?:column|attribute))?${PRE}${IDENT}${POST}(?:set\\s+data\\s+)?type\\b`,
  'giu',
)
const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/
const DOLLAR_TAG = /^\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/

/** Env without inherited repo pointers: the guard grades the repository of its cwd (issue #2262). */
function cleanEnv() {
  const out = { ...env }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete out[k]
  return out
}

function git(args) {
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
  const entries = []
  for (let i = 0; i < parts.length; i += 2) {
    if (!/^[A-Z]$/.test(parts[i])) throw new Error(`unexpected status field: ${parts[i]}`)
    entries.push({ status: parts[i], path: parts[i + 1] })
  }
  return entries
}

/** Parse argv into `{ mode, ref }`, or null on a usage error. */
export function parseArgs(args) {
  if (args.length === 1 && args[0] === '--base-merge-parent') return { mode: 'merge-parent' }
  if (args.length === 2 && args[0] === '--base' && args[1] && !args[1].startsWith('-'))
    return { mode: 'base', ref: args[1] }
  return null
}

function resolveBase(opts) {
  if (opts.mode === 'merge-parent') {
    git(['rev-parse', '--verify', 'HEAD^2^{commit}'])
    return git(['rev-parse', '--verify', 'HEAD^1^{commit}']).trim()
  }
  git(['rev-parse', '--verify', `${opts.ref}^{commit}`])
  return git(['merge-base', opts.ref, 'HEAD']).trim()
}

/** Blank `--`, nested block comments and RAISE/COMMENT ON strings with spaces, keep newlines. Throws when input is unterminated. */
export function blankComments(sql) {
  let out = ''
  let i = 0
  const n = sql.length
  const copyUntil = (end) => {
    out += sql.slice(i, end)
    i = end
  }
  while (i < n) {
    const c = sql[i]
    const two = sql.slice(i, i + 2)
    if (two === '--') {
      let end = sql.indexOf('\n', i)
      if (end === -1) end = n
      out += ' '.repeat(end - i)
      i = end
    } else if (two === '/*') {
      let depth = 0
      while (i < n) {
        const t = sql.slice(i, i + 2)
        if (t === '/*') {
          depth++
          out += '  '
          i += 2
        } else if (t === '*/') {
          depth--
          out += '  '
          i += 2
          if (depth === 0) break
        } else {
          out += sql[i] === '\n' ? '\n' : ' '
          i++
        }
      }
      if (depth !== 0) throw new Error('unterminated block comment')
    } else if (c === "'") {
      const backslashEscapes =
        /^[eE]$/.test(sql[i - 1] ?? '') && !IDENT_CHAR.test(sql[i - 2] ?? ' ')
      let j = i + 1
      for (;;) {
        if (j >= n) throw new Error('unterminated string')
        if (backslashEscapes && sql[j] === '\\') j += 2
        else if (sql[j] === "'") {
          if (sql[j + 1] === "'") j += 2
          else break
        } else j++
      }
      if (/(?:^|[\s(])(?:raise|comment\s+on)\b/i.test(out.slice(out.lastIndexOf(';') + 1)))
        out += sql.slice(i, j + 1).replace(/[^\n]/g, ' ')
      else out += sql.slice(i, j + 1)
      i = j + 1
    } else if (c === '"') {
      let j = i + 1
      for (;;) {
        if (j >= n) throw new Error('unterminated quoted identifier')
        if (sql[j] === '"') {
          if (sql[j + 1] === '"') j += 2
          else break
        } else j++
      }
      copyUntil(j + 1)
    } else if (c === '$' && !IDENT_CHAR.test(sql[i - 1] ?? ' ')) {
      const tag = DOLLAR_TAG.exec(sql.slice(i))
      if (tag) {
        const close = sql.indexOf(tag[0], i + tag[0].length)
        if (close === -1) throw new Error('unterminated dollar quote')
        const body = sql.slice(i + tag[0].length, close)
        let inner = body
        try {
          inner = blankComments(body)
        } catch {}
        out += tag[0] + inner + tag[0]
        i = close + tag[0].length
      } else copyUntil(i + 1)
    } else copyUntil(i + 1)
  }
  return out
}

/** Findings `{ line, text }` for one migration body. */
export function scan(sql) {
  const clean = blankComments(sql)
  const found = []
  for (const m of clean.matchAll(MATCHER)) {
    const line = clean.slice(0, m.index).split('\n').length
    found.push({ line, text: m[0].replace(/\s+/g, ' ') })
  }
  return found
}

function main() {
  const opts = parseArgs(argv.slice(2))
  if (!opts) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  const findings = []
  try {
    const base = resolveBase(opts)
    const out = git([
      'diff',
      '--name-status',
      '--no-renames',
      '--diff-filter=A',
      '-z',
      base,
      'HEAD',
      '--',
      PATHSPEC,
    ])
    for (const { path } of parseNameStatus(out)) {
      let body
      try {
        body = git(['show', `HEAD:${path}`])
        for (const f of scan(body)) findings.push({ path, ...f })
      } catch (e) {
        throw new Error(`${path}: ${e.message}`)
      }
    }
  } catch (e) {
    stderr.write(`check-migration-column-steps: could not run: ${e.message}\n${USAGE}\n`)
    return 2
  }
  for (const f of findings)
    stderr.write(
      `${f.path}:${f.line}: "${f.text}" renames or retypes a column in one step; use expand/contract (R-MIG-02)\n`,
    )
  return findings.length > 0 ? 1 : 0
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) exit(main())
// Check-id: CHK-DB-06 — Fails CI when a pull request adds a migration that renames or retypes a column in one step
