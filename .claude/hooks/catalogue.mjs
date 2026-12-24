#!/usr/bin/env node

// Rules and checks catalogue (docs/decisions.md Decision 350). `build` derives
// .claude/catalogue/catalogue.json from `Check-id:` lines, `### R-<AREA>-<nn>` rule headings and
// .claude/catalogue/vocabulary.json; `q` reads it and the two files of catalogue-db.mjs.
// A category is an id without its number, for example `R-MIG`.
//
// Usage:  node .claude/hooks/catalogue.mjs build
//         node .claude/hooks/catalogue.mjs q [id | table or function | category | tag | words] [--all]
//         node .claude/hooks/catalogue.mjs q <table or function> --all <group>
// Exit:   0 = built, or q found a match, or q with no term listed the categories and kinds
//         1 = build found a problem, or q found no match
//         2 = could not run (usage, git, biome, missing or bad catalogue)

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { argv, exit } from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  ALL_LIMIT,
  ANSWER_LIMIT,
  findItems,
  groupAnswer,
  itemAnswer,
  kindCounts,
  listAnswer,
  loadDatabase,
  searchItems,
} from './catalogue-query.mjs'
import { buildCatalogue } from './catalogue-sources.mjs'

const OUT = '.claude/catalogue/catalogue.json'
const SCRIPT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

export function repoRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
}

/** Biome-formatted JSON text, so a later `biome format --write` changes nothing. */
export function formatJson(file, json) {
  const biome = join(SCRIPT_ROOT, 'node_modules/.bin/biome')
  return execFileSync(biome, ['format', `--stdin-file-path=${file}`], {
    cwd: SCRIPT_ROOT,
    encoding: 'utf8',
    input: json,
  })
}

function fail(errors) {
  console.error('✖ catalogue: build found problems\n')
  for (const e of errors) console.error(`  ${e}`)
  return 1
}

function build() {
  const root = repoRoot()
  const { catalogue, errors } = buildCatalogue(root)
  if (errors.length > 0) return fail(errors)
  mkdirSync(join(root, dirname(OUT)), { recursive: true })
  writeFileSync(join(root, OUT), formatJson(OUT, JSON.stringify(catalogue, null, 2)))
  return 0
}

const line = (i) =>
  [i.id, i.description ?? i.title, i.line ? `${i.file}:${i.line}` : i.file, i.tags.join(',')].join(
    ' | ',
  )

const CATEGORY_RE = /^(R|CHK)-[A-Z]+$/
const itemsOf = (cat) => [...cat.checks, ...cat.rules]

/** The category list: a heading, then `<category> | <number of items> | <tags>` per category. */
function categoryList(cat) {
  const groups = Map.groupBy(itemsOf(cat), (i) => i.id.replace(/-\d+$/, ''))
  const rows = [...groups].map(([category, items]) => {
    const tags = [...new Set(items.flatMap((i) => i.tags))].sort()
    return `${category} | ${items.length} | ${tags.join(',')}`
  })
  const heading = 'categories (look up with: node .claude/hooks/catalogue.mjs q <category>)'
  return [heading, ...rows.sort()].join('\n')
}

/** The words of an item that the words search reads, in lower case. */
const searchText = (i) =>
  [i.id, i.description ?? i.title, i.rule, i.file, ...i.tags, ...(i.runs ?? [])]
    .join(' ')
    .toLowerCase()

const wordsOf = (term) => term.toLowerCase().split(/\s+/).filter(Boolean)

const byWords = (cat, term) =>
  itemsOf(cat).filter((i) => wordsOf(term).every((w) => searchText(i).includes(w)))

function links(i) {
  if (i.checks) return [`    checks: ${i.checks.join(', ') || '-'} (${i.checkStatus})`]
  return [`    enforces: ${i.enforces.join(', ') || '-'}`, `    runs: ${i.runs.join('; ') || '-'}`]
}

const blocksOf = (items) => items.map((i) => [line(i), ...links(i)].join('\n'))

/** Text blocks for a category, a tag or words. Only the words search reads the database items. */
function matches(cat, db, term) {
  const items = itemsOf(cat)
  const category = term.toUpperCase()
  const byCategory = CATEGORY_RE.test(category)
    ? items.filter((i) => i.id.startsWith(`${category}-`))
    : []
  if (byCategory.length > 0) return blocksOf(byCategory)
  const byTag = items.filter((i) => i.tags.includes(term.toLowerCase()))
  if (byTag.length > 0) return blocksOf(byTag)
  return [...blocksOf(byWords(cat, term)), ...searchItems(db, wordsOf(term))]
}

/** The catalogue and the database items; throws when a file is missing or broken. */
function load() {
  const root = repoRoot()
  let cat
  try {
    cat = JSON.parse(readFileSync(join(root, OUT), 'utf8'))
  } catch (err) {
    throw new Error(
      `cannot read ${OUT} (${err.message}); run: node .claude/hooks/catalogue.mjs build`,
    )
  }
  return { cat, db: loadDatabase(root) }
}

/** The answer text for a term, or null when nothing matches. */
function answer(cat, db, term, all) {
  const byId = itemsOf(cat).filter((i) => i.id.toLowerCase() === term.toLowerCase())
  if (byId.length > 0) return blocksOf(byId).join('\n')
  const items = findItems(db, term)
  if (items.length > 0 && all) return groupAnswer(db, items, all)
  if (items.length > 0) {
    const ruleIds = byWords(cat, term).map((i) => i.id)
    return itemAnswer(db, items, ruleIds)
  }
  const found = matches(cat, db, term)
  return found.length > 0 ? listAnswer(found, all === undefined ? ANSWER_LIMIT : ALL_LIMIT) : null
}

function query(term, all) {
  let data
  try {
    data = load()
  } catch (err) {
    console.error(`✖ catalogue: ${err.message}`)
    return 2
  }
  const { cat, db } = data
  if (term === '') {
    console.log(`${categoryList(cat)}\n${kindCounts(db)}`)
    return 0
  }
  const text = answer(cat, db, term, all)
  if (text === null) {
    console.error(`no match for "${[term, all].filter(Boolean).join(' --all ')}"`)
    console.error(categoryList(cat))
    return 1
  }
  console.log(text)
  return 0
}

export function main(args) {
  if (args[0] === 'build' && args.length === 1) return build()
  if (args[0] === 'q') {
    const at = args.includes('--all') ? args.indexOf('--all') : args.length
    const all = at < args.length ? args.slice(at + 1).join(' ') : undefined
    return query(args.slice(1, at).join(' ').trim(), all)
  }
  console.error('usage: catalogue.mjs build | q [id | table or function | category | tag | words]')
  return 2
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) {
  try {
    exit(main(argv.slice(2)))
  } catch (err) {
    console.error(`✖ catalogue: could not run — ${err.message}`)
    exit(2)
  }
}
// Check-id: CHK-RULE-03 — Fails when the rules and checks catalogue is malformed or stale
