// Run: node --test .claude/hooks/check-migration-name.repo.test.mjs
//
// The live supabase/migrations/ folder satisfies R-MIG-04 (CHK-DB-08), from any working directory.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runGuard } from './check-migration-name.testkit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const LIVE = readdirSync(join(ROOT, 'supabase', 'migrations'))

// GROUP: check-migration-name-always-blocks
test('live migrations folder passes from the repo root', () => {
  assert.equal(runGuard([], ROOT).status, 0)
})

// GROUP: check-migration-name-always-blocks, dir-from-cwd
test('live migrations folder passes from a subdirectory', () => {
  assert.equal(runGuard([], join(ROOT, '.claude', 'hooks')).status, 0)
})

// GROUP: check-migration-name-always-blocks, dir-from-cwd
test('live migrations folder passes from the OS temp dir', () => {
  assert.equal(runGuard([], tmpdir()).status, 0)
})

// GROUP: check-migration-name-always-blocks, count-off-by-one, dir-from-cwd
test('reports a name count equal to the live folder entry count', () => {
  assert.ok(LIVE.length > 0)
  const r = runGuard([], tmpdir())
  assert.equal(r.status, 0)
  assert.match(r.stdout, new RegExp(`${LIVE.length} names OK`))
})
