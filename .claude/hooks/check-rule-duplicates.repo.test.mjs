// Run: node --test .claude/hooks/check-rule-duplicates.repo.test.mjs
//
// The real repo at HEAD, and the one-copy pointer lines the guard's first run required.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HOOKS = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HOOKS, '..', '..')
const GUARD = join(HOOKS, 'check-rule-duplicates.mjs')

const SECTION = 'Before flagging a missing pattern on a Postgres function'

/** Non-blank lines of the section under the `Pre-Flag Verification: Supersession Chain` heading. */
function pointerBody(file) {
  const lines = readFileSync(join(ROOT, file), 'utf8').split('\n')
  const start = lines.findIndex((l) => /^#{2,3} Pre-Flag Verification: Supersession Chain/.test(l))
  assert.notEqual(start, -1, `${file} keeps the Supersession Chain heading`)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^#{1,6} /.test(l))
  return (end === -1 ? rest : rest.slice(0, end)).filter((l) => l.trim() !== '')
}

// AC8
// CONTROL: green
// GROUP: check-rule-duplicates-always-blocks
test('the repo at HEAD holds no rule sentence of 10+ words in two files', () => {
  const { status, stderr, stdout } = runNode('check-rule-duplicates', [GUARD, '--all'], {
    cwd: ROOT,
  })
  assert.equal(status, 0, `${stderr}\n${stdout}`)
})

// AC9
test('agent-workflow.md holds the Postgres-function supersession section', () => {
  const text = readFileSync(join(ROOT, '.claude/skills/review-gate/agent-workflow.md'), 'utf8')
  assert.match(text, new RegExp(`^### ${SECTION}$`, 'm'))
})

// AC9
for (const file of ['.claude/agents/plan-critic.md', '.claude/agents/code-review-skill.md']) {
  test(`${file} holds one pointer line to the section and no step text`, () => {
    const body = pointerBody(file)
    assert.equal(body.length, 1, `expected one line, got ${body.length}`)
    assert.match(body[0], /agent-workflow\.md/)
    assert.ok(body[0].includes(SECTION))
    assert.doesNotMatch(body[0], /git grep/)
  })
}

// AC17
test('the two pointer lines hold no <ref> value and differ; the section defines <ref> for both review kinds', () => {
  const [plan] = pointerBody('.claude/agents/plan-critic.md')
  const [code] = pointerBody('.claude/agents/code-review-skill.md')
  assert.doesNotMatch(plan, /<ref>/)
  assert.doesNotMatch(code, /<ref>/)
  assert.notEqual(plan, code)
  const text = readFileSync(join(ROOT, '.claude/skills/review-gate/agent-workflow.md'), 'utf8')
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l === `### ${SECTION}`)
  assert.notEqual(start, -1)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((l) => /^#{1,6} /.test(l))
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n')
  assert.match(body, /<ref>/)
  assert.match(body, /code review/i)
  assert.match(body, /plan review/i)
  assert.match(body, /branch under review/)
  assert.match(body, /base the brief names/)
})
