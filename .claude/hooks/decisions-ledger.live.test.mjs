// Run: node --test .claude/hooks/decisions-ledger.live.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const lines = readFileSync(
  fileURLToPath(new URL('../../docs/decisions.md', import.meta.url)),
  'utf8',
).split('\n')
const line = (n) => lines.find((l) => l.startsWith(`## ${n} — `))

test('Decision 329 records the tool window stacking order', () => {
  assert.match(line(329) ?? '', /^## 329 — 2026-12-14 — Quiz tool windows stack by open order/)
})

test('Decision 327 is marked amended by 329', () => {
  assert.ok(line(327)?.endsWith('Amended by 329.'))
})
