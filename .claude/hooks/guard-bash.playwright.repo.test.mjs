// Drift test (#2209): every package script that runs Playwright must be refused by the guard
// when invoked with no spec. The script set is read from package.json; no regex is copied here.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..', '..')
const HOOK = path.join(HERE, 'guard-bash.js')

function scripts(rel) {
  return JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8')).scripts ?? {}
}

function run(command) {
  return runNode('guard-bash.js', [HOOK], {
    input: JSON.stringify({ tool_input: { command } }),
    timeout: 5_000,
  })
}

test('the web package defines at least one Playwright script', () => {
  const names = Object.entries(scripts('apps/web/package.json'))
    .filter(([, body]) => /playwright test/.test(body))
    .map(([name]) => name)
  assert.ok(names.length >= 4, `found ${names.join(', ')}`)
})

// GROUP: guard-bash-playwright-script
test('refuses every web package script that runs playwright test when no spec is named', () => {
  const names = Object.entries(scripts('apps/web/package.json'))
    .filter(([, body]) => /playwright test/.test(body))
    .map(([name]) => name)
  assert.ok(names.length > 0)
  for (const name of names) {
    const r = run(`pnpm --filter @repo/web ${name}`)
    assert.equal(r.status, 2, `script "${name}" is not refused`)
    assert.match(r.stderr, /names no spec file/)
  }
})

// GROUP: guard-bash-playwright-script
test('refuses every root package script that runs turbo run e2e when no spec is named', () => {
  const names = Object.entries(scripts('package.json'))
    .filter(([, body]) => /turbo run e2e/.test(body))
    .map(([name]) => name)
  assert.ok(names.length > 0)
  for (const name of names) {
    const r = run(`pnpm ${name}`)
    assert.equal(r.status, 2, `root script "${name}" is not refused`)
    assert.match(r.stderr, /names no spec file/)
  }
})
