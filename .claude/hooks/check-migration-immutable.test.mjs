// Run: node --test .claude/hooks/check-migration-immutable.test.mjs
//
// Usage and flag handling of the R-MIG-01 guard. Git-facing cases: check-migration-immutable.repo.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseNameStatus } from './check-migration-immutable.mjs'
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

// GROUP: parse-odd-count-unchecked
test('rejects name-status output with an odd number of fields', () => {
  assert.throws(() => parseNameStatus('M\0a\0D\0'))
})

// GROUP: parse-status-unchecked
test('rejects a lowercase status field', () => {
  assert.throws(() => parseNameStatus('m\0a\0'))
})

// GROUP: parse-status-unchecked
test('rejects a multi-character status field', () => {
  assert.throws(() => parseNameStatus('MM\0a\0'))
})

test('parses two status and path pairs into two records', () => {
  const records = parseNameStatus('M\0a\0D\0b\0')
  assert.equal(records.length, 2)
  assert.match(JSON.stringify(records), /"a".*"b"/)
})
