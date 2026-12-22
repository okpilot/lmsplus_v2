// Run: node --test .claude/hooks/check-docs-freshness.waiver-reason-floor.test.mjs
// 20-letter reason floor for waivers and exempt entries.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { baseline, commit, runGuard, withRepo } from './check-docs-freshness.testkit.mjs'

const LIST = 'apps/web/app/app/admin/students/list.ts'
const waived = (reason) => `fix: change\n\nDocs-unchanged: students — ${reason}`

function waiverRun(reason) {
  return withRepo((r) => {
    baseline(r)
    r.write(LIST, 'export const x = 2\n')
    commit(r, waived(reason))
    return runGuard(r)
  })
}

// GROUP: reason-length-counts-punctuation
test('waiver reason of 20 punctuation characters exits 1 naming students', () => {
  const res = waiverRun('....................')
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes('students'), res.stderr)
})

// GROUP: reason-length-counts-punctuation
test('waiver reason with 14 letters padded past 20 characters exits 1', () => {
  const res = waiverRun('n/a n/a n/a n/a n/a n/a n/a')
  assert.equal(res.status, 1, res.stderr)
})

test('waiver reason with enough letters exits 0', () => {
  const res = waiverRun('internal rename, no visible change')
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: exempt-reason-counts-punctuation
test('manifest exempt reason of 20 punctuation characters exits 1', () =>
  withRepo((r) => {
    baseline(r, {
      mutate: (m) => {
        m.exempt[0].reason = '....................'
      },
    })
    r.write('README.md', 'x\n')
    commit(r, 'chore: touch')
    const res = runGuard(r)
    assert.equal(res.status, 1, res.stderr)
    assert.ok(/reason/.test(res.stderr), res.stderr)
  }))
