// Run: node --test .claude/hooks/check-docs-freshness.waiver-placement.test.mjs
// Waiver line inside or outside the trailer paragraph.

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
const CO = 'Co-Authored-By: A <a@b.c>'
const waiver = (slug = 'students', reason = GOOD_REASON) => `Docs-unchanged: ${slug} — ${reason}`

// GROUP: waiver-outside-trailer-silent
test('waiver in its own paragraph before Co-Authored-By exits 1 saying trailer paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, `fix: x\n\n${waiver()}\n\n${CO}`)
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /trailer paragraph/)
    assert.match(res.stderr, /students/)
  }))

// GROUP: outside-trailer-loose-match
test('prose line mentioning Docs-unchanged outside the trailer paragraph stays silent', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(
      r,
      `fix: x\n\nDocs-unchanged is the trailer agents write for pages\n\n${waiver()}\n${CO}`,
    )
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

// GROUP: outside-trailer-ignores-scissors
test('waiver line after a scissors cut is not reported as outside the paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(
      r,
      `fix: x\n\n# ------------------------ >8 ------------------------\n${waiver()}\n\n${CO}`,
    )
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))

test('waiver line prefixed with # is not reported as outside the paragraph', () =>
  withRepo((r) => {
    baseline(r)
    r.write('README.md', 'x\n')
    commit(r, `fix: x\n\n# ${waiver()}\n\n${CO}`)
    const res = runGuard(r)
    assert.equal(res.status, 0, res.stderr)
  }))
