#!/usr/bin/env node

// Rules and checks catalogue (docs/decisions.md Decision 350). `build` derives
// .claude/catalogue/catalogue.json from `Check-id:` lines, `### R-<AREA>-<nn>` rule headings and
// .claude/catalogue/vocabulary.json; `q` reads it.
// A category is an id without its number, for example `R-MIG`.
//
// Usage:  node .claude/hooks/catalogue.mjs build
//         node .claude/hooks/catalogue.mjs q [id | category | tag | words]
// Exit:   0 = built, or q found a match, or q with no term listed the categories
//         1 = build found a problem, or q found no match
//         2 = could not run (usage, git, biome, missing or bad catalogue)

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { argv, exit } from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildCatalogue } from './catalogue-sources.mjs'

const OUT = '.claude/catalogue/catalogue.json'
const SCRIPT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

function repoRoot() {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
}

/** Biome-formatted JSON text, so a later `biome format --write` changes nothing. */
function formatJson(catalogue) {
  const biome = join(SCRIPT_ROOT, 'node_modules/.bin/biome')
  return execFileSync(biome, ['format', `--stdin-file-path=${OUT}`], {
    cwd: SCRIPT_ROOT,
    encoding: 'utf8',
    input: JSON.stringify(catalogue, null, 2),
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
  writeFileSync(join(root, OUT), formatJson(catalogue))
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

function matches(cat, term) {
  const items = itemsOf(cat)
  const t = term.toLowerCase()
  const byId = items.filter((i) => i.id.toLowerCase() === t)
  if (byId.length > 0) return byId
  const category = term.toUpperCase()
  const byCategory = CATEGORY_RE.test(category)
    ? items.filter((i) => i.id.startsWith(`${category}-`))
    : []
  if (byCategory.length > 0) return byCategory
  const byTag = items.filter((i) => i.tags.includes(t))
  if (byTag.length > 0) return byTag
  const words = t.split(/\s+/).filter(Boolean)
  return items.filter((i) => words.every((w) => searchText(i).includes(w)))
}

function links(i) {
  if (i.checks) return [`    checks: ${i.checks.join(', ') || '-'} (${i.checkStatus})`]
  return [`    enforces: ${i.enforces.join(', ') || '-'}`, `    runs: ${i.runs.join('; ') || '-'}`]
}

function query(term) {
  let cat
  try {
    cat = JSON.parse(readFileSync(join(repoRoot(), OUT), 'utf8'))
  } catch (err) {
    console.error(
      `✖ catalogue: cannot read ${OUT} (${err.message}); run: node .claude/hooks/catalogue.mjs build`,
    )
    return 2
  }
  if (term === '') {
    console.log(categoryList(cat))
    return 0
  }
  const found = matches(cat, term)
  if (found.length === 0) {
    console.error(`no match for "${term}"`)
    console.error(categoryList(cat))
    return 1
  }
  for (const i of found) console.log([line(i), ...links(i)].join('\n'))
  return 0
}

export function main(args) {
  if (args[0] === 'build' && args.length === 1) return build()
  if (args[0] === 'q') return query(args.slice(1).join(' ').trim())
  console.error('usage: catalogue.mjs build | q [id | category | tag | words]')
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
