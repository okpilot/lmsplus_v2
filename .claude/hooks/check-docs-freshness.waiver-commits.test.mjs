// Run: node --test .claude/hooks/check-docs-freshness.waiver-commits.test.mjs
// Waivers across several branch commits.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  baseline,
  commit,
  GOOD_REASON,
  runGuard,
  withRepo,
} from './check-docs-freshness.testkit.mjs'

const LIST = 'apps/web/app/app/admin/students/list.ts'
const waiver = (slug = 'students', reason = GOOD_REASON) => `Docs-unchanged: ${slug} — ${reason}`

// GROUP: superseded-waiver-problem-kept
test('unusable waiver in an early commit is dropped when a later commit waives the same slug', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\n${waiver('students', 'too short')}`)
    r.write('README.md', 'later\n')
    commit(r, `fix: b\n\n${waiver()}`)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('malformed waiver in an early commit still fails after a later valid waiver', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\nDocs-unchanged: students – ${GOOD_REASON}`)
    r.write('README.md', 'later\n')
    commit(r, `fix: b\n\n${waiver()}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /malformed/)
  }))

// GROUP: superseded-waiver-problem-kept
test('invalid waiver in a later commit is dropped when an earlier commit waived the slug validly', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: a\n\nDocs-unchanged: students — ${GOOD_REASON}`)
    r.write('README.md', 'later\n')
    commit(r, 'fix: b\n\nDocs-unchanged: students — too short')
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))
