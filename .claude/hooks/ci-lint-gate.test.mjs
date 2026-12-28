// Run: node --test .claude/hooks/ci-lint-gate.test.mjs
//
// The mutation plan, the required gate and the concurrency of `ci.yml` (#2162). The `run:` blocks
// run in bash as GitHub runs them (`bash -e`).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { jobSteps } from './ci-run-steps.mjs'
import { assertUsable } from './spawn.testkit.mjs'

const CI = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')
const LIST = '[{"guard":"alpha","shard":"1/1"}]'

function runStep(job, env, before = '') {
  const { run } = jobSteps(CI, job).find((s) => s.run !== null)
  const r = spawnSync('bash', ['-e', '-c', before + run], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  })
  assertUsable(job, r)
  return r
}

test('the gate accepts a skipped harness only when the plan succeeded with an empty list', () => {
  assert.match(CI, /PLAN_ENTRIES: \$\{\{ needs\.mutation-plan\.outputs\.entries \}\}/)
  for (const [plan, harness, entries, passes, lint = 'success'] of [
    ['success', 'success', LIST, true],
    ['success', 'skipped', '[]', true],
    ['success', 'skipped', LIST, false],
    ['success', 'skipped', '', false],
    ['failure', 'skipped', '[]', false],
    ['success', 'failure', '[]', false],
    ['success', 'cancelled', '[]', false],
    ['success', 'success', LIST, false, 'failure'],
  ]) {
    const r = runStep('lint-gate', {
      LINT_RESULT: lint,
      PLAN_RESULT: plan,
      HARNESS_RESULT: harness,
      PLAN_ENTRIES: entries,
    })
    assert.equal(
      r.status === 0,
      passes,
      `lint ${lint}, plan ${plan}, harness ${harness}, list ${entries}`,
    )
  }
})

test('the plan job compares with HEAD^1, takes all guards at night and fails without a list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-plan-job-'))
  const output = join(dir, 'output')
  // A `node` that prints its arguments in place of the list.
  const plan = (event, node = 'echo "$*"') => {
    writeFileSync(output, '')
    const env = { GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: output }
    const { status } = runStep('mutation-plan', env, `node() { ${node}; }\n`)
    return [status, readFileSync(output, 'utf8')]
  }
  const all = 'entries=.claude/hooks/run-mutations.mjs --ci-plan'
  try {
    assert.deepEqual(plan('pull_request'), [0, `${all} --base HEAD^1\n`])
    assert.deepEqual(plan('push'), [0, `${all} --base HEAD^1\n`])
    assert.deepEqual(plan('schedule'), [0, `${all}\n`])
    assert.deepEqual(plan('pull_request', 'return 2'), [2, ''])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('only the runs of the same pull request cancel each other', () => {
  const expr = /^ {2}group: ci-\$\{\{(.+)\}\}$/m.exec(CI)[1]
  // These operators read the same in JavaScript.
  const group = (event_name, ref, run_id) =>
    new Function('github', `return ${expr}`)({ event_name, ref, run_id })
  assert.equal(group('pull_request', 'pull/1', 1), group('pull_request', 'pull/1', 2))
  assert.notEqual(group('pull_request', 'pull/1', 1), group('pull_request', 'pull/2', 2))
  assert.notEqual(group('push', 'master', 1), group('push', 'master', 2))
  assert.notEqual(group('push', 'master', 1), group('schedule', 'master', 2))
})
