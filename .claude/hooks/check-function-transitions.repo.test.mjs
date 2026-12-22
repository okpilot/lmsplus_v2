// Run: node --test .claude/hooks/check-function-transitions.repo.test.mjs
//
// R-MIG-03: the real transitions list parses and each entry is complete. No database.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const LIST = join(dirname(fileURLToPath(import.meta.url)), '..', 'function-transitions.json')

function load() {
  return JSON.parse(readFileSync(LIST, 'utf8'))
}

test('the transitions list is JSON with a transitions array', () => {
  assert.equal(Array.isArray(load().transitions), true)
})

test('every transition names the function, both signatures and a vX.Y.Z drop release', () => {
  for (const t of load().transitions) {
    assert.equal(typeof t.name, 'string', JSON.stringify(t))
    assert.equal(typeof t.old, 'string', JSON.stringify(t))
    assert.equal(typeof t.new, 'string', JSON.stringify(t))
    assert.match(String(t.dropRelease), /^v\d+\.\d+\.\d+$/, JSON.stringify(t))
  }
})
