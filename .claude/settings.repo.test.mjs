// Repo test: .claude/settings.json denies the built-in Plan agent (#2238) and switches automatic memory off (#2200). Run:
//   node --test .claude/settings.repo.test.mjs
import './hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const settings = JSON.parse(
  readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'settings.json'), 'utf8'),
)

test('settings.json denies the built-in Plan agent and leaves Explore allowed', () => {
  const deny = settings.permissions?.deny
  assert.ok(Array.isArray(deny), 'settings.json permissions.deny is missing')
  assert.ok(deny.includes('Agent(Plan)'))
  assert.equal(deny.includes('Agent(Explore)'), false)
})

test('settings.json switches automatic memory off', () => {
  assert.equal(settings.autoMemoryEnabled, false)
})
