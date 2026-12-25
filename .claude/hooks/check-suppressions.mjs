#!/usr/bin/env node

// The number of suppressions of each kind equals its limit in .claude/suppression-limits.json
// (R-CMT-02). A new suppression needs a higher limit. A person writes it by hand in that file.
//
// Usage:  node .claude/hooks/check-suppressions.mjs            compare the tracked files
//         node .claude/hooks/check-suppressions.mjs --update   lower the limits to the counts
// Exit:   0 each count equals its limit | 1 finding | 2 could not run
//
// Kinds:  `<category>`          each category of a Biome one-line suppression
//         `-all <category>`     the same for a file
//         `-start <category>`   the same for a range; its end is in the same file
//         `@ts-expect-error`
// A directive that switches ESLint off, `@ts-ignore` and `@ts-nocheck` always fail.
// A Biome or ESLint directive counts when a comment starts with it. In a block comment each line can
// start with it. The type check directives come from `commentDirectives` and `checkJsDirective` of
// the parser. These fields are internal to TypeScript.
// Not covered: files of other types, and a rule that is switched off in biome.json.

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadTypescript } from './load-typescript.mjs'

const LIMITS = '.claude/suppression-limits.json'
const GLOBS = ['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs', 'css'].map((e) => `*.${e}`)
const NAMES_DIRECTIVE = /biome-ignore|eslint-disable/
const ESLINT = /^eslint-disable/
const BIOME = /^biome-ignore(-all|-start|-end)?([^:]+):/
const CSS_TOKEN = /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\/\*[\s\S]*?\*\//g

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })

const lineOf = (text, pos) => text.slice(0, pos).split('\n').length

// ---------------------------------------------------------------- comments

/** Each comment of a script as { pos, end }, in file order. A comment stands before a token. */
function scriptComments(ts, source, text) {
  if (!NAMES_DIRECTIVE.test(text)) return []
  const found = new Map()
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) return
    const children = node.getChildren(source)
    for (const child of children) visit(child)
    if (children.length > 0) return
    // "Trailing" comments stand on the line of `node.pos`, "leading" comments on the lines after it.
    for (const read of [ts.getTrailingCommentRanges, ts.getLeadingCommentRanges])
      for (const range of read(text, node.pos) ?? []) found.set(range.pos, range)
  }
  visit(source)
  return [...found.values()]
}

const cssComments = (text) =>
  [...text.matchAll(CSS_TOKEN)]
    .filter(([token]) => token.startsWith('/*'))
    .map(({ 0: token, index }) => ({ pos: index, end: index + token.length }))

/** The lines of a comment without its markers, each with its line number in the file. */
function commentLines(text, { pos, end }) {
  const first = lineOf(text, pos)
  const comment = text.slice(pos, end)
  if (comment.startsWith('//')) return [{ line: first, body: comment.slice(2).trim() }]
  return comment
    .slice(2)
    .split('\n')
    .map((body, i) => ({ line: first + i, body: body.replace(/^[\s*]+/, '') }))
}

// ---------------------------------------------------------------- directives

/** The refused directive of one comment line, or the kinds that it adds and the ranges that it ends. */
function directiveOf(body) {
  if (ESLINT.test(body)) return { refused: 'eslint-disable' }
  const [, form = '', categories = ''] = BIOME.exec(body.replace(/\([^)]*\)/g, '')) ?? []
  const names = categories.split(/\s+/).filter(Boolean)
  if (form === '-end') return { ends: names.map((n) => `-start ${n}`) }
  return { kinds: names.map((n) => (form ? `${form} ${n}` : n)) }
}

/** The type check directives that TypeScript obeys. The parser can list one place more than once. */
function typeCheckDirectives(source, text) {
  const { commentDirectives = [], checkJsDirective } = source
  const places = new Map(commentDirectives.map(({ range, type }) => [range.pos, type]))
  const found = [...places].map(([pos, type]) => ({
    line: lineOf(text, pos),
    ...(type === 0 ? { kinds: ['@ts-expect-error'] } : { refused: '@ts-ignore' }),
  }))
  if (checkJsDirective?.enabled === false)
    found.push({ line: lineOf(text, checkJsDirective.pos), refused: '@ts-nocheck' })
  return found
}

/** Each directive of a file as { line, refused } or { line, kinds, ends }. */
function directives(ts, file, text) {
  const read = (comments) =>
    comments
      .flatMap((c) => commentLines(text, c))
      .map(({ line, body }) => ({ line, ...directiveOf(body) }))
  if (file.endsWith('.css')) return read(cssComments(text))
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const [broken] = source.parseDiagnostics
  if (broken) throw new Error(`${file} does not parse (${JSON.stringify(broken.messageText)})`)
  return [...typeCheckDirectives(source, text), ...read(scriptComments(ts, source, text))]
}

/** Adds the directives of one file to `counts` (kind → file → number) and to `findings`. */
function addFile(file, found, { counts, findings }) {
  const open = []
  for (const { line, refused, kinds = [], ends = [] } of found) {
    if (refused) findings.push(`${file}:${line} ${refused} is not allowed. Remove it.`)
    for (const kind of kinds) {
      if (!counts.has(kind)) counts.set(kind, new Map())
      counts.get(kind).set(file, (counts.get(kind).get(file) ?? 0) + 1)
      if (kind.startsWith('-start ')) open.push({ kind, line })
    }
    for (const end of ends) {
      const at = open.findIndex((o) => o.kind === end)
      if (at >= 0) open.splice(at, 1)
    }
  }
  for (const { kind, line } of open)
    findings.push(`${file}:${line} "${kind}" has no end in this file.`)
}

function scan(root) {
  const files = git('-C', root, 'ls-files', '-z', '--', ...GLOBS)
    .split('\0')
    .filter(Boolean)
  if (files.length === 0) throw new Error('no tracked source file')
  const ts = loadTypescript('suppressions')
  const result = { counts: new Map(), findings: [] }
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8')
    addFile(file, directives(ts, file, text), result)
  }
  return result
}

// ---------------------------------------------------------------- limits

function readLimits(path) {
  const limits = new Map(Object.entries(JSON.parse(readFileSync(path, 'utf8'))))
  for (const [kind, limit] of limits)
    if (!Number.isInteger(limit) || limit < 1)
      throw new Error(`${LIMITS}: the limit of "${kind}" is not a whole number above 0`)
  return limits
}

const total = (files) => [...files.values()].reduce((sum, n) => sum + n, 0)

/** Kinds above their limit, and kinds below it. A kind without a limit has the limit 0. */
function compare(counts, limits) {
  const above = []
  for (const [kind, files] of counts) {
    const limit = limits.get(kind) ?? 0
    if (total(files) <= limit) continue
    const places = [...files].map(([file, n]) => `\n    ${file}: ${n}`)
    above.push(`${kind}: count ${total(files)}, limit ${limit}${places.join('')}`)
  }
  const now = (kind) => total(counts.get(kind) ?? new Map())
  const below = [...limits].filter(([kind, limit]) => now(kind) < limit).map(([kind]) => kind)
  return { above, below, now }
}

/** Writes each limit that is above its count down to the count, and drops the kinds without a place. */
function lowerLimits(path, limits, now) {
  const lower = [...limits.keys()].filter((kind) => now(kind) > 0).map((kind) => [kind, now(kind)])
  writeFileSync(path, `${JSON.stringify(Object.fromEntries(lower), null, 2)}\n`)
}

function fail(findings, help) {
  for (const f of findings) console.error(`✖ suppressions: ${f}`)
  console.error(`  ${help}`)
  return 1
}

function main(args) {
  const update = args[0] === '--update'
  if (args.length > (update ? 1 : 0)) throw new Error('usage: check-suppressions.mjs [--update]')
  const root = git('rev-parse', '--show-toplevel').trim()
  const path = join(root, LIMITS)
  const limits = readLimits(path)
  const { counts, findings } = scan(root)
  const { above, below, now } = compare(counts, limits)

  if (findings.length + above.length)
    return fail(
      [...findings, ...above],
      'Repair the code. Only the product owner raises a limit (R-CMT-02).',
    )
  if (update) lowerLimits(path, limits, now)
  else if (below.length)
    return fail(
      below.map((kind) => `${kind}: count ${now(kind)}, limit ${limits.get(kind)}`),
      'Lower the limits: node .claude/hooks/check-suppressions.mjs --update',
    )
  const sum = [...counts.values()].reduce((n, files) => n + total(files), 0)
  console.log(
    `[suppressions] ${sum} suppressions of ${counts.size} kinds, each count equals its limit`,
  )
  return 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  console.error(`✖ suppressions: could not run: ${e.message}`)
  process.exitCode = 2
}

// Check-id: CHK-TEST-07 — Blocks a new suppression of a lint rule or of the type check
