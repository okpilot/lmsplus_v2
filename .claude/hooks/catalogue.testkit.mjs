// Shared fixture repo for catalogue.test.mjs, catalogue-sources.test.mjs and catalogue.repo.test.mjs. Not a suite.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const CLI = join(dirname(fileURLToPath(import.meta.url)), 'catalogue.mjs')
export const GUARD = '.claude/hooks/a-guard.mjs'
export const CHECK_LINE = '// Check-id: CHK-DB-01 — Blocks bad migrations'

export const VOCAB = {
  _: 'fixture',
  tags: ['database', 'tests'],
  ruleAreas: { MIG: { tags: ['database'] } },
  checkAreas: { DB: { tags: ['database'] }, TEST: { tags: ['tests'] } },
}

export const RULE_BLOCK = `### R-MIG-05 Run every new function before push
Rule: Before push, run each new function once.
Why: Errors show only at run time.
Check: existing check: CHK-DB-01
Derive: none
`

/** `count` rules, R-MIG-01 and up, whose text names `word`. */
export const rulesNaming = (word, count) =>
  Array.from({ length: count }, (_, i) =>
    RULE_BLOCK.replace('R-MIG-05', `R-MIG-${String(i + 1).padStart(2, '0')}`).replace(
      'each new function',
      word,
    ),
  ).join('\n')

export const WORKFLOW = `name: W
on: push
jobs:
  # Check-id: CHK-TEST-01 — Unit job runs the unit tests
  unit:
    runs-on: ubuntu-latest
    steps:
      # Check-id: CHK-TEST-02 — Step runs the guard
      - name: Run guard step
        run: node .claude/hooks/a-guard.mjs
`

export const TABLES_FILE = '.claude/catalogue/tables.json'
export const FUNCTIONS_FILE = '.claude/catalogue/functions.json'

/** One table entry of tables.json, as `q` reads it. */
export const tableItem = (id, over = {}) => ({
  id,
  kind: 'table',
  file: 'supabase/migrations/1_a.sql',
  tags: ['database'],
  columns: [{ name: 'id', type: 'uuid', nullable: false, default: null }],
  constraints: [],
  indexes: [],
  triggers: [],
  rights: [],
  rowRules: [],
  ...over,
})

/** One row rule of a table entry. */
export const ruleEntry = (name, uses = []) => ({
  name,
  command: 'SELECT',
  roles: ['authenticated'],
  using: 'true',
  check: null,
  file: 'supabase/migrations/1_a.sql',
  tags: ['database'],
  uses: uses.map((id) => ({ id })),
})

/** One function entry of functions.json. */
export const functionItem = (id, uses = [], over = {}) => ({
  id,
  file: 'supabase/migrations/1_a.sql',
  tags: ['database'],
  arguments: '',
  result: 'void',
  language: 'plpgsql',
  securityDefiner: false,
  settings: [],
  grants: [],
  uses: uses.map((u) => ({ id: u })),
  ...over,
})

/** A throwaway git repo holding a one-guard catalogue fixture, removed however the body exits. */
export function withRepo(
  fn,
  {
    vocab = VOCAB,
    guardTail = CHECK_LINE,
    files = {},
    tables = [tableItem('public.fixture_table')],
    functions = [functionItem('public.fixture_fn', ['public.fixture_table'])],
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'catalogue-'))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('config', 'core.hooksPath', join(dir, '.git', 'no-hooks'))
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    const pipeline = { guards: { _: 'x', [GUARD]: { base: 'a-guard', suites: [] } } }
    write('.claude/pipeline.json', JSON.stringify(pipeline))
    write('.claude/catalogue/vocabulary.json', JSON.stringify(vocab))
    write(GUARD, `console.log('guard')\n${guardTail}\n`)
    write(TABLES_FILE, JSON.stringify({ _: 'fixture', tables }))
    write(FUNCTIONS_FILE, JSON.stringify({ _: 'fixture', functions }))
    for (const [rel, body] of Object.entries(files)) write(rel, body)
    git('add', '-A')
    const run = (args) => {
      const r = runNode('catalogue', [CLI, ...args], { cwd: dir })
      return { status: r.status, out: `${r.stderr}\n${r.stdout}` }
    }
    const catalogue = () =>
      JSON.parse(readFileSync(join(dir, '.claude/catalogue/catalogue.json'), 'utf8'))
    return fn({ dir, git, write, run, catalogue })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
