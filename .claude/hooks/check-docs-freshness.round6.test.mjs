// Run: node --test .claude/hooks/check-docs-freshness.round6.test.mjs
// Letters-floor reasons, test-support paths (#2023 round 6). Acceptance criteria G1-G5 in the test names.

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
test('G1 waiver reason of 20 punctuation characters exits 1 naming students', () => {
  const res = waiverRun('....................')
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes('students'), res.stderr)
})

// GROUP: reason-length-counts-punctuation
test('G2 waiver reason with 14 letters padded past 20 characters exits 1', () => {
  const res = waiverRun('n/a n/a n/a n/a n/a n/a n/a')
  assert.equal(res.status, 1, res.stderr)
})

test('G3 waiver reason with enough letters exits 0', () => {
  const res = waiverRun('internal rename, no visible change')
  assert.equal(res.status, 0, res.stderr)
})

for (const path of [
  'apps/web/app/app/admin/students/_test/fixture.ts',
  'apps/web/app/app/admin/students/__fixtures__/fixture.ts',
  'apps/web/app/app/admin/students/__integration__/fixture.ts',
  'apps/web/app/app/admin/students/a.testkit.ts',
]) {
  // GROUP: test-support-dirs-not-ignored, testkit-basename-not-ignored
  test(`G4 test-support path ${path} alone demands no page change`, () =>
    withRepo((r) => {
      baseline(r)
      r.write(path, 'export const x = 1\n')
      commit(r, 'test: support file')
      const res = runGuard(r)
      assert.equal(res.status, 0, res.stderr)
    }))
}

// GROUP: exempt-reason-counts-punctuation
test('G5 manifest exempt reason of 20 punctuation characters exits 1', () =>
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
