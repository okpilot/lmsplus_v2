// Tests for mutation-ranges.mjs. Run: node --test .github/scripts/mutation-ranges.test.mjs

import '../../.claude/hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { changedRanges, skippedPaths } from './mutation-ranges.mjs'

function diff(path, hunks, { oldPath = path } = {}) {
  return `diff --git a/${oldPath} b/${path}\n--- a/${oldPath}\n+++ b/${path}\n${hunks.join('\n')}\n`
}

const WEB = 'apps/web'
const DB = 'packages/db'

test('R1: hunk with count d>0 yields path:c-(c+d-1)', () => {
  const d = diff('apps/web/proxy.ts', ['@@ -10,2 +12,3 @@', '+a', '+b', '+c'])
  assert.deepEqual(changedRanges(d, WEB), ['proxy.ts:12-14'])
})

test('R1: hunk with omitted count yields path:c-c', () => {
  const d = diff('apps/web/proxy.ts', ['@@ -10 +12 @@', '-x', '+y'])
  assert.deepEqual(changedRanges(d, WEB), ['proxy.ts:12-12'])
})

test('R1: pure deletion hunk (d=0) yields nothing', () => {
  const d = diff('apps/web/proxy.ts', ['@@ -10,2 +9,0 @@', '-a', '-b'])
  assert.deepEqual(changedRanges(d, WEB), [])
})

test('R2: path is relative to the package dir', () => {
  const d = diff('packages/db/src/admin.ts', ['@@ -1 +1 @@', '+x'])
  assert.deepEqual(changedRanges(d, DB), ['src/admin.ts:1-1'])
})

test('R3: files of the other package produce nothing', () => {
  const d = diff('packages/db/src/admin.ts', ['@@ -1 +1 @@', '+x'])
  assert.deepEqual(changedRanges(d, WEB), [])
  const w = diff('apps/web/proxy.ts', ['@@ -1 +1 @@', '+x'])
  assert.deepEqual(changedRanges(w, DB), [])
})

test('R3: test, d.ts and tsx files produce nothing', () => {
  for (const p of [
    'apps/web/app/auth/login.test.ts',
    'apps/web/app/auth/types.d.ts',
    'apps/web/app/auth/page.tsx',
    'packages/db/src/client.test.ts',
    'packages/db/src/x.d.ts',
    'packages/db/src/x.tsx',
  ]) {
    const d = diff(p, ['@@ -1 +1 @@', '+x'])
    assert.deepEqual(changedRanges(d, WEB), [], p)
    assert.deepEqual(changedRanges(d, DB), [], p)
  }
})

test('R3: excluded db files produce nothing', () => {
  for (const p of [
    'packages/db/src/types.ts',
    'packages/db/src/database.ts',
    'packages/db/src/test-helpers.ts',
    'packages/db/src/__integration__/foo.ts',
  ]) {
    assert.deepEqual(changedRanges(diff(p, ['@@ -1 +1 @@', '+x']), DB), [], p)
  }
})

test('R3: apps/web files outside the scope globs produce nothing', () => {
  for (const p of ['apps/web/lib/util.ts', 'apps/web/app/app/page.ts', 'apps/web/next.config.ts']) {
    assert.deepEqual(changedRanges(diff(p, ['@@ -1 +1 @@', '+x']), WEB), [], p)
  }
})

test('R3: apps/web scope globs are in scope', () => {
  const paths = [
    'apps/web/app/app/quiz/actions/finish.ts',
    'apps/web/app/auth/callback/route.ts',
    'apps/web/app/api/foo/route.ts',
    'apps/web/proxy.ts',
  ]
  for (const p of paths) {
    const out = changedRanges(diff(p, ['@@ -1 +1 @@', '+x']), WEB)
    assert.deepEqual(out, [`${p.slice('apps/web/'.length)}:1-1`], p)
  }
})

test('R4: deleted file produces nothing', () => {
  const d =
    'diff --git a/apps/web/proxy.ts b/apps/web/proxy.ts\ndeleted file mode 100644\n--- a/apps/web/proxy.ts\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n'
  assert.deepEqual(changedRanges(d, WEB), [])
})

test('R4: renamed file uses the new path', () => {
  const d = diff('apps/web/app/auth/new.ts', ['@@ -1 +1,2 @@', '+x', '+y'], {
    oldPath: 'apps/web/app/auth/old.ts',
  })
  assert.deepEqual(changedRanges(d, WEB), ['app/auth/new.ts:1-2'])
})

test('R5: several hunks give one entry per hunk, ordered by file then line, deterministic', () => {
  const d =
    diff('apps/web/proxy.ts', ['@@ -30 +30 @@', '+a', '@@ -2 +2 @@', '+b']) +
    diff('apps/web/app/auth/a.ts', ['@@ -5 +5 @@', '+z'])
  const out = changedRanges(d, WEB)
  assert.deepEqual(out, ['app/auth/a.ts:5-5', 'proxy.ts:2-2', 'proxy.ts:30-30'])
  assert.deepEqual(changedRanges(d, WEB), out)
})

test('R6: empty diff yields []', () => {
  assert.deepEqual(changedRanges('', WEB), [])
  assert.deepEqual(changedRanges('', DB), [])
})

test('R7: in-scope path with a glob metacharacter is skipped', () => {
  for (const ch of ['[', ']', '(', ')', '*', '?', '{', '}', '!']) {
    const p = `apps/web/app/auth/a${ch}b.ts`
    assert.deepEqual(changedRanges(diff(p, ['@@ -1 +1 @@', '+x']), WEB), [], ch)
  }
})

test('G1: skippedPaths lists in-scope R7 paths, sorted and unique; out-of-scope ones are not listed', () => {
  const h = ['@@ -1 +1 @@', '+x']
  const d =
    diff('apps/web/app/auth/b[1].ts', h) +
    diff('apps/web/app/auth/a(1).ts', h) +
    diff('apps/web/app/auth/b[1].ts', ['@@ -9 +9 @@', '+y']) +
    diff('apps/web/lib/out[1].ts', h) +
    diff('apps/web/app/auth/ok.ts', h)
  assert.deepEqual(skippedPaths(d, WEB), ['app/auth/a(1).ts', 'app/auth/b[1].ts'])
  assert.deepEqual(skippedPaths(d, DB), [])
})
