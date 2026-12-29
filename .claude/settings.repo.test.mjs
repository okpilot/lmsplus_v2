// Repo test: .claude/settings.json denies the built-in Plan agent (#2238) and the Supabase plugin (Decision 415),
// and switches automatic memory off (#2200); each Supabase server of .mcp.json only reads (Decision 415). Run:
//   node --test .claude/settings.repo.test.mjs
import './hooks/git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const DIR = path.dirname(fileURLToPath(import.meta.url))
const settings = JSON.parse(readFileSync(path.join(DIR, 'settings.json'), 'utf8'))
const mcp = JSON.parse(readFileSync(path.join(DIR, '..', '.mcp.json'), 'utf8'))

test('settings.json denies the built-in Plan agent and leaves Explore allowed', () => {
  const deny = settings.permissions?.deny
  assert.ok(Array.isArray(deny), 'settings.json permissions.deny is missing')
  assert.ok(deny.includes('Agent(Plan)'))
  assert.equal(deny.includes('Agent(Explore)'), false)
})

test('settings.json switches automatic memory off', () => {
  assert.equal(settings.autoMemoryEnabled, false)
})

test('no Supabase tool can write to the production database', () => {
  assert.ok(settings.permissions?.deny?.includes('mcp__plugin_supabase_supabase'))
  const servers = Object.entries(mcp.mcpServers).filter((s) => /supabase/i.test(JSON.stringify(s)))
  assert.ok(servers.length > 0)
  for (const [name, { args, url }] of servers) {
    assert.ok(args?.includes('--read-only') || url?.includes('read_only=true'), `${name} can write`)
  }
})
