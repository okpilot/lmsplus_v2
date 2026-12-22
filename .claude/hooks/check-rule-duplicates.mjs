#!/usr/bin/env node

// Mechanical guard: a rule sentence of 10+ words lives in ONE tracked file among CLAUDE.md and
// .claude/**/*.md (docs/decisions.md Decision 349). Fenced code is ignored; wrapped lines of one
// paragraph are joined; Markdown marks and letter case do not hide a copy. The same sentence
// twice in ONE file is not a finding. docs/** and .github/review/** are out of scope.
//
// Usage:  node .claude/hooks/check-rule-duplicates.mjs          (pre-commit: staged content)
//         node .claude/hooks/check-rule-duplicates.mjs --all    (CI, tests: working tree)
// Exit:   0 = no sentence in two files
//         1 = a finding — a sentence in two or more files
//         2 = the check COULD NOT RUN (usage, git failure)

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'
import { pathToFileURL } from 'node:url'
import { readIndexBlob } from './check-prose-paths.mjs'

const MAX_BUFFER = 64 * 1024 * 1024
const MIN_WORDS = 10
const PATHSPEC = [':(top)CLAUDE.md', ':(top,glob).claude/**/*.md']

const FENCE_RE = /^\s*(```|~~~)/
const BLOCK_START_RE = /^\s*(-|\*\s|#{1,6}\s|\||\d+\.\s)/
const HEADING_RE = /^\s*#{1,6}\s/
const QUOTE_RE = /^\s*>\s?/
const MARKS_RE = /[`*_>#|]/g

function git(args) {
  return execFileSync('git', args, { maxBuffer: MAX_BUFFER, encoding: 'utf8' })
}

/** Normalised sentence: marks stripped, lower-case, single spaces. */
export function normalise(s) {
  return s
    .replace(/^\s*(-|\d+\.)\s+/, '')
    .replace(MARKS_RE, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Blocks of one paragraph each (fences dropped, wrapped lines joined), with their start line. */
function blocksOf(text) {
  const blocks = []
  let cur = null
  let fence = false
  const flush = () => {
    if (cur) blocks.push(cur)
    cur = null
  }
  text.split('\n').forEach((line, i) => {
    if (FENCE_RE.test(line)) {
      flush()
      fence = !fence
      return
    }
    if (fence) return
    if (line.trim() === '') {
      flush()
      return
    }
    if (HEADING_RE.test(line)) {
      flush()
      blocks.push({ line: i + 1, text: line.trim() })
      return
    }
    if (QUOTE_RE.test(line)) {
      const body = line.replace(QUOTE_RE, '').trim()
      if (cur?.quote) cur.text += ` ${body}`
      else {
        flush()
        cur = { line: i + 1, text: body, quote: true }
      }
      return
    }
    if (cur && !BLOCK_START_RE.test(line)) {
      cur.text += ` ${line.trim()}`
      return
    }
    flush()
    cur = { line: i + 1, text: line.trim() }
  })
  flush()
  return blocks
}

/** `[{ sentence, line }]` of 10+ words in one file's text. */
export function sentencesOf(text) {
  const out = []
  for (const block of blocksOf(text)) {
    for (const part of block.text.split(/(?<=[.!?][*_`)\]"']*)\s+/)) {
      const sentence = normalise(part)
      if (sentence.split(' ').length >= MIN_WORDS) out.push({ sentence, line: block.line })
    }
  }
  return out
}

export function main(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--all')) {
    console.error(
      `✖ rule-duplicates guard: takes no argument or --all, got ${JSON.stringify(args)}`,
    )
    return 2
  }
  const staged = args.length === 0
  const top = git(['rev-parse', '--show-toplevel']).trim()
  const files = git(['ls-files', '-z', '--full-name', '--', ...PATHSPEC])
    .split('\0')
    .filter((f) => f.length > 0)

  const seen = new Map()
  for (const file of files) {
    let text
    try {
      text = staged ? readIndexBlob(file) : readFileSync(join(top, file), 'utf8')
    } catch (err) {
      if (err.code === 'ENOENT') continue
      throw err
    }
    for (const { sentence, line } of sentencesOf(text)) {
      if (!seen.has(sentence)) seen.set(sentence, new Map())
      const where = seen.get(sentence)
      if (!where.has(file)) where.set(file, line)
    }
  }

  const findings = [...seen].filter(([, where]) => where.size > 1)
  if (findings.length === 0) return 0

  console.error('✖ rule-duplicates guard: a rule sentence is in more than one file\n')
  for (const [sentence, where] of findings) {
    console.error(`  "${sentence}"`)
    for (const [file, line] of where) console.error(`    ${file}:${line}`)
    console.error('')
  }
  console.error('  → keep one copy; point the other file to it')
  return 1
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    exit(main(argv.slice(2)))
  } catch (err) {
    console.error(`✖ rule-duplicates guard: check could not run — BLOCKING: ${err.message}`)
    exit(2)
  }
}
// Check-id: CHK-RULE-02 — Blocks a rule sentence that lives in two files
