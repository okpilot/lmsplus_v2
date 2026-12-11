// Run: node --test .claude/hooks/check-docs-freshness.round5.test.mjs
// Removed-page remedy text, any-commit waiver drop (#2023 round 5). Acceptance criteria F1-F2 in the test names.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BASE_MANIFEST,
  baseline,
  commit,
  GOOD_REASON,
  MANIFEST_PATH,
  runGuard,
  withRepo,
} from './check-docs-freshness.testkit.mjs'

const LIST = 'apps/web/app/app/admin/students/list.ts'

// GROUP: removed-page-remedy-offers-trailer
test('F1 removed page with kept .md exits 1 telling to delete the .md, not to add a trailer', () =>
  withRepo((r) => {
    baseline(r)
    const m = structuredClone(BASE_MANIFEST)
    m.pages = []
    r.write(MANIFEST_PATH, JSON.stringify(m, null, 2))
    r.write(LIST, 'export const x = 2\n')
    commit(r, 'drop students page')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(res.stderr.includes('delete `students.md`'), res.stderr)
    assert.ok(!res.stderr.includes('Docs-unchanged: students'), res.stderr)
  }))

// GROUP: superseded-waiver-problem-kept
test('F2 invalid waiver in a later commit is dropped when an earlier commit waived the slug validly', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\nDocs-unchanged: students — ${GOOD_REASON}`)
    r.write('README.md', 'later\n')
    commit(r, 'fix: b\n\nDocs-unchanged: students — too short')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))
