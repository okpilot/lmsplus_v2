// Run: node --test .claude/hooks/check-docs-freshness.test-support-paths.test.mjs
// Test-support paths demand no page change.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { baseline, commit, runGuard, withRepo } from './check-docs-freshness.testkit.mjs'

for (const path of [
  'apps/web/app/app/admin/students/_test/fixture.ts',
  'apps/web/app/app/admin/students/__fixtures__/fixture.ts',
  'apps/web/app/app/admin/students/__integration__/fixture.ts',
  'apps/web/app/app/admin/students/a.testkit.ts',
]) {
  // GROUP: test-support-dirs-not-ignored, testkit-basename-not-ignored
  test(`test-support path ${path} alone demands no page change`, () =>
    withRepo((r) => {
      baseline(r)
      r.write(path, 'export const x = 1\n')
      commit(r, 'test: support file')
      const res = runGuard(r)
      assert.equal(res.status, 0, res.stderr)
    }))
}
