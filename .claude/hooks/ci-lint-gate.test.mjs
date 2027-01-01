// Run: node --test .claude/hooks/ci-lint-gate.test.mjs
//
// The required check and the concurrency of `ci.yml` (#2162, #2463).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const CI = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')
test('the required check `Lint & Format` is the one job `lint`, which always runs', () => {
  // One part for each job: its id line and the lines below it.
  const jobs = CI.split(/^jobs:\n/m)[1].split(/^(?= {2}[\w-]+:\s*$)/m)
  const required = jobs.filter((job) => /^ {4}name: (['"]?)Lint & Format\1\s*$/m.test(job))
  assert.deepEqual(
    required.map((job) => /^ {2}([\w-]+):/.exec(job)[1]),
    ['lint'],
  )
  assert.doesNotMatch(required[0], /^ {4}(if|needs):/m)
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
  assert.match(CI, /^ {2}cancel-in-progress: true$/m)
})

test('the workflow runs on a schedule', () => {
  const on = CI.split(/^on:\n/m)[1].split(/^(?=\S)/m)[0]
  assert.match(on, /^ {2}schedule:\n {4}- cron: /m)
})
