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
// Graded: added files only (A, --no-renames), read at HEAD. Blanked: -- and block comments, dollar-quoted bodies included (newlines kept). Scanned: all strings (EXECUTE '…', format('…'); E-string escapes are decoded; literals continued on the next line are joined; each quoted string is read with and without its comments). A U&'…' string exits 2, also inside a $$ or quoted body. An added migration that is not a regular file exits 2. Edits to existing migrations: R-MIG-01. Reserved words COLUMN, TABLE and CONSTRAINT are never a name.
// KNOWN GAPS: SQL text put together at run time from more than one value (for example with ||) is unseen. An unterminated string or comment inside a $$ body scans the raw body instead of exit 2. Plain '…' text (RAISE and COMMENT ON included) that reads like a rename or retype (e.g. 'Pilots must not alter aircraft type ratings') is a finding (whole-file match, R-MIG-02 Check line): reword the text. An object named type after a non-reserved keyword (ALTER POLICY type ON t …, ALTER INDEX type SET …) is a finding: rename the object or quote it ("type").

import { execFileSync } from 'node:child_process'
import { argv, env, exit, stderr } from 'node:process'
import { pathToFileURL } from 'node:url'

const MAX_BUFFER = 64 * 1024 * 1024
const PATHSPEC = ':(top)supabase/migrations/*.sql'
const USAGE = 'usage: check-migration-column-steps.mjs --base-merge-parent | --base <ref>'

const PLACEHOLDER = '%(?:\\d+\\$)?-?(?:\\d+|\\*(?:\\d+\\$)?)?[IsL]'
const IDENT = `(?:[uU]&"(?:[^"]|"")+"(?:\\s+uescape\\s+\\x27[^\\x27]\\x27)?|"(?:[^"]|"")+"|(?!(?:column|table|constraint)(?![\\p{L}\\p{N}_$%]))(?:[\\p{L}\\p{N}_$]|${PLACEHOLDER})+)`
const PRE = '(?:\\s+|(?=[uU]&"|"))'
const POST = '(?:\\s+|(?<="))'
const MATCHER = new RegExp(
  `\\brename(?:\\s+(?:column|attribute))?${PRE}${IDENT}${POST}to\\b|\\balter(?:\\s+(?:column|attribute))?${PRE}${IDENT}${POST}(?:set\\s+data\\s+)?type\\b`,
  'giu',
)
const IDENT_CHAR = /[A-Za-z0-9_$\u0080-￿]/
const DOLLAR_TAG = /^\$(?:[A-Za-z_\u0080-￿][A-Za-z0-9_\u0080-￿]*)?\$/
const CONTINUATION = /[ \t\f\v]*(?:--[^\n\r]*)?[\n\r](?:[ \t\n\r\f\v]|--[^\n\r]*[\n\r])*'/y

/** A string literal that the guard cannot read. `main` maps it to exit 2. */
class UngradableError extends Error {}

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

/** Parse `--raw -z` output into `{ status, mode, path }[]`. Throws on a desynchronised stream. */
export function parseRaw(out) {
  const parts = out.split('\0')
  if (parts[parts.length - 1] === '') parts.pop()
  if (parts.length % 2 !== 0) throw new Error('git diff -z output has an odd field count')
  const entries = []
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:\d{6} (\d{6}) [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*$/.exec(parts[i])
    if (!m) throw new Error(`unexpected raw field: ${parts[i]}`)
    entries.push({ status: m[2], mode: m[1], path: parts[i + 1] })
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

const SIMPLE_ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
const ESCAPE_DIGITS = {
  x: [/^[0-9a-f]{1,2}/i, 16],
  u: [/^[0-9a-f]{4}/i, 16],
  U: [/^[0-9a-f]{8}/i, 16],
}

/** Decode the body of an E'…' string in one pass. A decoded line break that was a raw escape reads as a space; a raw LF stays. */
export function decodeEString(body) {
  let out = ''
  let i = 0
  while (i < body.length) {
    if (body[i] !== '\\' || i + 1 >= body.length) {
      out += body[i++]
      continue
    }
    const c = body[i + 1]
    const rest = body.slice(i + 2)
    const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1))
    const digits = ESCAPE_DIGITS[c]?.[0].exec(rest)
    let text = c
    let used = 2
    if (c in SIMPLE_ESCAPES) text = SIMPLE_ESCAPES[c]
    else if (octal) {
      text = String.fromCodePoint(Number.parseInt(octal[0], 8))
      used = 1 + octal[0].length
    } else if (digits) {
      const code = Number.parseInt(digits[0], 16)
      if (code <= 0x10ffff) {
        text = String.fromCodePoint(code)
        used = 2 + digits[0].length
      }
    }
    out += c !== '\n' && /[\n\r]/.test(text) ? ' ' : text
    i += used
  }
  return out
}

/** Index of the quote that closes the string body which starts at `from`. Throws when there is none. */
function closingQuote(sql, from, backslashEscapes) {
  const n = sql.length
  let j = from
  for (;;) {
    if (j >= n) throw new Error('unterminated string')
    if (backslashEscapes && sql[j] === '\\') j += 2
    else if (sql[j] === "'") {
      if (sql[j + 1] === "'") j += 2
      else break
    } else j++
  }
  return j
}

/** Blank the comments in a quoted string body. A body that does not lex stays as it is. */
function blankBody(body) {
  try {
    return blankComments(body.replaceAll("''", "'"), true)
  } catch (e) {
    if (e instanceof UngradableError) throw e
    return body
  }
}

/**
 * Blank `--` and nested block comments with spaces, keep newlines. Join string literals that continue
 * on the next line. With `stringComments`, blank the comments inside quoted bodies too.
 * Throws when input is unterminated, and `UngradableError` on a `U&'…'` string.
 */
export function blankComments(sql, stringComments = false) {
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
      const lf = sql.indexOf('\n', i)
      const cr = sql.indexOf('\r', i)
      let end = lf === -1 ? cr : cr === -1 ? lf : Math.min(lf, cr)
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
      if (
        sql[i - 1] === '&' &&
        /[uU]/.test(sql[i - 2] ?? '') &&
        !IDENT_CHAR.test(sql[i - 3] ?? ' ')
      )
        throw new UngradableError("U&'…' string literal cannot be graded; write it as E'…'")
      const backslashEscapes =
        /^[eE]$/.test(sql[i - 1] ?? '') && !IDENT_CHAR.test(sql[i - 2] ?? ' ')
      let j = closingQuote(sql, i + 1, backslashEscapes)
      const parts = [sql.slice(i + 1, j)]
      let gaps = ''
      for (;;) {
        CONTINUATION.lastIndex = j + 1
        const gap = CONTINUATION.exec(sql)
        if (!gap) break
        const from = CONTINUATION.lastIndex
        j = closingQuote(sql, from, backslashEscapes)
        parts.push(sql.slice(from, j))
        gaps += gap[0].replace(/[^\n]/g, '')
      }
      const body = parts.map((p) => (backslashEscapes ? decodeEString(p) : p)).join('')
      out += `'${stringComments ? blankBody(body) : body}'${gaps}`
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
          inner = blankComments(body, stringComments)
        } catch (e) {
          if (e instanceof UngradableError) throw e
        }
        out += tag[0] + inner + tag[0]
        i = close + tag[0].length
      } else copyUntil(i + 1)
    } else copyUntil(i + 1)
  }
  return out
}

function findings(sql, stringComments) {
  const clean = blankComments(sql, stringComments)
  const found = []
  for (const m of clean.matchAll(MATCHER)) {
    const line = clean.slice(0, m.index).split('\n').length
    found.push({ line, text: m[0].replace(/\s+/g, ' ') })
  }
  return found
}

const key = (f) => `${f.line}:${f.text}`

/** Findings `{ line, text }` for one migration body. Quoted strings are read with and without their comments. */
export function scan(sql) {
  const merged = findings(sql, false)
  const have = new Map()
  for (const f of merged) have.set(key(f), (have.get(key(f)) ?? 0) + 1)
  const seen = new Map()
  for (const f of findings(sql, true)) {
    const n = (seen.get(key(f)) ?? 0) + 1
    seen.set(key(f), n)
    if (n > (have.get(key(f)) ?? 0)) merged.push(f)
  }
  return merged.sort((a, b) => a.line - b.line)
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
      '--raw',
      '--no-renames',
      '--diff-filter=A',
      '-z',
      base,
      'HEAD',
      '--',
      PATHSPEC,
    ])
    for (const { path, mode } of parseRaw(out)) {
      let body
      try {
        if (mode !== '100644' && mode !== '100755')
          throw new Error(`not a regular file (mode ${mode})`)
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
