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
// Graded: added files only (A, --no-renames), read at HEAD. Blanked: -- and block comments, dollar-quoted bodies included (newlines kept). Scanned: the file's own string literals once, and the literals inside $$ bodies (EXECUTE '…', format('…'); E-string escapes are decoded; literals continued on the next line are joined). A literal inside the text of a quoted literal is plain text. Comments between the matched words are accepted (block comments nest to depth 3). A U&'…' string exits 2, also inside a $$ body. An added migration that is not a regular file exits 2. Edits to existing migrations: R-MIG-01. Reserved words COLUMN, TABLE and CONSTRAINT are never a name.
// KNOWN GAPS: SQL text put together at run time from more than one value (for example with ||) is unseen. An unterminated string or comment inside a $$ body scans the raw body instead of exit 2. Block comments nested more than 3 deep inside a string are unseen. Escapes in a plain '…' string after SET standard_conforming_strings = off are read as on. Plain '…' text (RAISE and COMMENT ON included) or a quoted name (CREATE POLICY "Admins can alter course type") that reads like a rename or retype (e.g. 'Pilots must not alter aircraft type ratings') is a finding (whole-file match, R-MIG-02 Check line): reword the text or rename the object. An object named type after a non-reserved keyword (ALTER POLICY type ON t …, ALTER INDEX type SET …) is a finding: rename the object or quote it ("type"). Two quoted texts are read as one when the first ends in the word rename or alter and the second starts with the word to or type (JSON {"action":"rename","to":"b"}, columns "alter" and "type"): change the order of the keys, or remove the quotes or rename the column.

import { execFileSync } from 'node:child_process'
import { argv, env, exit, stderr } from 'node:process'
import { pathToFileURL } from 'node:url'

const MAX_BUFFER = 64 * 1024 * 1024
const PATHSPEC = ':(top)supabase/migrations/*.sql'
const USAGE = 'usage: check-migration-column-steps.mjs --base-merge-parent | --base <ref>'

const PLACEHOLDER = '%(?:\\d+\\$)?-?(?:\\d+|\\*(?:\\d+\\$)?)?[IsL]'
const LINE_COMMENT = '--[^\\n\\r]*(?=[\\n\\r])'
let BLOCK_COMMENT = '/\\*(?:[^*/]|\\*(?!/)|/(?!\\*))*\\*/'
for (let depth = 1; depth < 3; depth++)
  BLOCK_COMMENT = `/\\*(?:[^*/]|\\*(?!/)|/(?!\\*)|${BLOCK_COMMENT})*\\*/`
const GAP = `(?:[ \\t\\n\\r\\f\\v]|${LINE_COMMENT}|${BLOCK_COMMENT})`
const NAME_CHAR = '[A-Za-z0-9_$\\u0080-\\u{10FFFF}]'
const IDENT = `(?:[uU]&"(?:[^"]|"")+"(?:${GAP}*uescape${GAP}*\\x27{1,2}[^\\x27]\\x27{1,2})?|"(?:[^"]|"")+"|(?!(?:column|table|constraint)(?![A-Za-z0-9_$%\\u0080-\\u{10FFFF}]))(?:${NAME_CHAR}|${PLACEHOLDER})+)`
const PRE = `(?:${GAP}+|(?=[uU]&"|"))`
const POST = `(?:${GAP}+|(?<=["\\x27]))`
const MATCHER = new RegExp(
  `\\brename(?:${GAP}+(?:column|attribute))?${PRE}${IDENT}${POST}to\\b|\\balter(?:${GAP}+(?:column|attribute))?${PRE}${IDENT}${POST}(?:set${GAP}+data${GAP}+)?type\\b`,
  'giu',
)
const GAP_RUN = new RegExp(`${GAP}+`, 'g')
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

const SIMPLE_ESCAPES = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }
const ESCAPE_DIGITS = {
  x: [/^[0-9a-f]{1,2}/i, 16],
  u: [/^[0-9a-f]{4}/i, 16],
  U: [/^[0-9a-f]{8}/i, 16],
}

/** `{ text, used }` for the escape at `i` (a backslash) of an E'…' body: its text and its source length. */
function decodeEscape(body, i) {
  const c = body[i + 1]
  if (c in SIMPLE_ESCAPES) return { text: SIMPLE_ESCAPES[c], used: 2 }
  const octal = /^[0-7]{1,3}/.exec(body.slice(i + 1, i + 4))
  if (octal)
    return {
      text: String.fromCodePoint(Number.parseInt(octal[0], 8)),
      used: 1 + octal[0].length,
    }
  const digits = ESCAPE_DIGITS[c]?.[0].exec(body.slice(i + 2, i + 10))
  const code = digits ? Number.parseInt(digits[0], 16) : Number.POSITIVE_INFINITY
  if (code <= 0x10ffff) return { text: String.fromCodePoint(code), used: 2 + digits[0].length }
  return { text: c, used: 2 }
}

/** Decode the body of an E'…' string in one pass. An LF made by an escape reads as CR: it ends a `--` comment and the LF count stays. A raw LF stays. */
export function decodeEString(body) {
  let out = ''
  let i = 0
  while (i < body.length) {
    if (body[i] !== '\\' || i + 1 >= body.length) {
      out += body[i++]
      continue
    }
    const { text, used } = decodeEscape(body, i)
    out += text === '\n' && body[i + 1] !== '\n' ? '\r' : text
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

// Each reader below takes the index where its token starts and returns `{ text, end }`: the text to
// keep and the index after the token.

/** A `--` comment as spaces. */
function blankLineComment(sql, start) {
  const lf = sql.indexOf('\n', start)
  const cr = sql.indexOf('\r', start)
  let end = lf === -1 ? cr : cr === -1 ? lf : Math.min(lf, cr)
  if (end === -1) end = sql.length
  return { text: ' '.repeat(end - start), end }
}

/** A nested block comment as spaces, newlines kept. Throws when it is unterminated. */
function blankBlockComment(sql, start) {
  let text = ''
  let depth = 0
  let i = start
  while (i < sql.length) {
    const two = sql.slice(i, i + 2)
    if (two === '/*' || two === '*/') {
      if (two === '/*') depth++
      else depth--
      text += '  '
      i += 2
      if (depth === 0) break
    } else {
      text += sql[i] === '\n' ? '\n' : ' '
      i++
    }
  }
  if (depth !== 0) throw new Error('unterminated block comment')
  return { text, end: i }
}

/** True when the prefix of the literal at `start` ends with `letter` as a word of its own. */
function hasPrefix(sql, start, letter) {
  return letter.test(sql[start - 1] ?? '') && !IDENT_CHAR.test(sql[start - 2] ?? ' ')
}

/** A string literal, joined with its continuations; E-string escapes decoded. Throws `UngradableError` on `U&'…'`. */
function readStringLiteral(sql, start) {
  if (sql[start - 1] === '&' && hasPrefix(sql, start - 1, /[uU]/))
    throw new UngradableError("U&'…' string literal cannot be graded; write it as E'…'")
  const backslashEscapes = hasPrefix(sql, start, /[eE]/)
  let j = closingQuote(sql, start + 1, backslashEscapes)
  const parts = [sql.slice(start + 1, j)]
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
  return { text: `'${body}'${gaps}`, end: j + 1 }
}

/** A quoted name, unchanged. Throws when it is unterminated. */
function readQuotedName(sql, start) {
  let j = start + 1
  while (j < sql.length) {
    if (sql[j] !== '"') j++
    else if (sql[j + 1] === '"') j += 2
    else return { text: sql.slice(start, j + 1), end: j + 1 }
  }
  throw new Error('unterminated quoted identifier')
}

/** The body of a dollar quote with its comments blanked, or unchanged when the lexer cannot read it. */
function blankDollarBody(body) {
  try {
    return blankComments(body)
  } catch (e) {
    if (e instanceof UngradableError) throw e
    return body
  }
}

/** A dollar-quoted string, or the single `$` when no quote opens here. Throws when it is unterminated. */
function readDollar(sql, start) {
  const opens = !IDENT_CHAR.test(sql[start - 1] ?? ' ')
  const tag = opens ? DOLLAR_TAG.exec(sql.slice(start))?.[0] : undefined
  if (!tag) return { text: '$', end: start + 1 }
  const from = start + tag.length
  const close = sql.indexOf(tag, from)
  if (close === -1) throw new Error('unterminated dollar quote')
  return { text: tag + blankDollarBody(sql.slice(from, close)) + tag, end: close + tag.length }
}

/** The token at `start`; a plain character is a token of its own. */
function readToken(sql, start) {
  const two = sql.slice(start, start + 2)
  if (two === '--') return blankLineComment(sql, start)
  if (two === '/*') return blankBlockComment(sql, start)
  if (sql[start] === "'") return readStringLiteral(sql, start)
  if (sql[start] === '"') return readQuotedName(sql, start)
  if (sql[start] === '$') return readDollar(sql, start)
  return { text: sql[start], end: start + 1 }
}

/**
 * Blank `--` and nested block comments with spaces, keep newlines. Join string literals that continue
 * on the next line.
 * Throws when input is unterminated, and `UngradableError` on a `U&'…'` string.
 */
export function blankComments(sql) {
  let out = ''
  let i = 0
  while (i < sql.length) {
    const { text, end } = readToken(sql, i)
    out += text
    i = end
  }
  return out
}

/** Findings `{ line, text }` for one migration body. */
export function scan(sql) {
  const clean = blankComments(sql)
  const found = []
  for (const m of clean.matchAll(MATCHER)) {
    const line = clean.slice(0, m.index).split('\n').length
    found.push({ line, text: m[0].replace(GAP_RUN, ' ') })
  }
  return found
}

/** Added migrations of `base`..HEAD as `{ mode, path }[]`. */
function addedMigrations(base) {
  const range = ['-z', base, 'HEAD', '--', PATHSPEC]
  return parseRaw(git(['diff', '--raw', '--no-renames', '--diff-filter=A', ...range]))
}

/** Findings `{ path, line, text }` for one added migration, read at HEAD. */
function gradeFile({ path, mode }) {
  try {
    if (mode !== '100644' && mode !== '100755') throw new Error(`not a regular file (mode ${mode})`)
    return scan(git(['show', `HEAD:${path}`])).map((f) => ({ path, ...f }))
  } catch (e) {
    throw new Error(`${path}: ${e.message}`)
  }
}

function main() {
  const opts = parseArgs(argv.slice(2))
  if (!opts) {
    stderr.write(`${USAGE}\n`)
    return 2
  }
  let findings
  try {
    findings = addedMigrations(resolveBase(opts)).flatMap(gradeFile)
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
