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

/** A throwaway git repo holding a one-guard catalogue fixture, removed however the body exits. */
export function withRepo(fn, { vocab = VOCAB, guardTail = CHECK_LINE, files = {} } = {}) {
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
