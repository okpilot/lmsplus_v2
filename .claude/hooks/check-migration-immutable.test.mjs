// Run: node --test .claude/hooks/check-migration-immutable.test.mjs
//
// Usage and flag handling of the R-MIG-01 guard. Git-facing cases: check-migration-immutable.repo.test.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'
import { MP, runGuard, withRepo } from './check-migration-immutable.testkit.mjs'

/** Exit 2 plus a usage line: a missing guard module exits 1, so the code alone proves little. */
function assertUsage(res) {
  assert.equal(res.status, 2, res.stderr)
  assert.match(res.stderr, /usage/i)
}

test('exits 2 with usage when no flag is given', () =>
  withRepo((r) => {
    assertUsage(runGuard(r, []))
  }))

test('exits 2 when --base has no ref', () =>
  withRepo((r) => {
    assertUsage(runGuard(r, ['--base']))
  }))

test('exits 2 on an unknown flag', () =>
  withRepo((r) => {
    assertUsage(runGuard(r, ['--bogus']))
  }))

test('exits 2 when --base-merge-parent is combined with --base', () =>
  withRepo((r) => {
    assertUsage(runGuard(r, [MP, '--base', 'master']))
  }))
