// Run: node --test .claude/hooks/ci-lint-gate.test.mjs
//
// The CI workflow's mutation plan, its required gate and its concurrency (#2162). The `run:` blocks
// are taken from `ci.yml` and run in bash as GitHub runs them (`bash -e`).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { jobSteps } from './ci-run-steps.mjs'
import { assertUsable } from './spawn.testkit.mjs'

const CI = readFileSync(
  fileURLToPath(new URL('../../.github/workflows/ci.yml', import.meta.url)),
  'utf8',
).replace(/\r/g, '')

const tmp = mkdtempSync(join(tmpdir(), 'ci-lint-gate-'))
after(() => rmSync(tmp, { recursive: true, force: true }))

function bash(script, env) {
  const r = spawnSync('bash', ['-e', '-c', script], {
    cwd: tmp,
    encoding: 'utf8',
    env,
    timeout: 30_000,
  })
  assertUsable('bash run block', r, 30_000)
  return r
}

// AC 8
test('the gate accepts a skipped harness only when the plan succeeded with an empty list', () => {
  const step = jobSteps(CI, 'lint-gate').find((s) => s.run !== null)
  assert.match(
    step.env,
    /PLAN_ENTRIES:\s*\$\{\{\s*needs\.mutation-plan\.outputs\.entries\s*\}\}/,
    'the gate reads the list of the plan job',
  )
  const LIST = '[{"guard":"alpha","shard":"1/1"}]'
  // [lint, plan, harness, list, gate passes]
  const cases = [
    ['success', 'success', 'success', LIST, true],
    ['success', 'success', 'skipped', '[]', true],
    ['success', 'success', 'skipped', LIST, false],
    ['success', 'success', 'skipped', '', false],
    ['success', 'success', 'failure', LIST, false],
    ['success', 'success', 'failure', '[]', false],
    ['success', 'success', 'cancelled', LIST, false],
    ['success', 'success', 'cancelled', '[]', false],
    ['success', 'failure', 'skipped', '[]', false],
    ['success', 'cancelled', 'skipped', '[]', false],
    ['success', 'skipped', 'skipped', '[]', false],
    ['failure', 'success', 'skipped', '[]', false],
  ]
  const got = cases.map(([lint, plan, harness, list]) => {
    const r = bash(step.run, {
      PATH: process.env.PATH,
      LINT_RESULT: lint,
      PLAN_RESULT: plan,
      HARNESS_RESULT: harness,
      PLAN_ENTRIES: list,
    })
    return [lint, plan, harness, list, r.status === 0]
  })
  assert.deepEqual(got, cases)
})

/** Run the plan step for one event, with a `node` that records its arguments. */
function runPlanStep(event, { nodeExit = 0 } = {}) {
  const step = jobSteps(CI, 'mutation-plan').find((s) => s.run !== null)
  const dir = mkdtempSync(join(tmp, 'plan-'))
  const argsFile = join(dir, 'args')
  const outputFile = join(dir, 'output')
  writeFileSync(argsFile, '')
  writeFileSync(outputFile, '')
  const list = '[{"guard":"alpha","shard":"1/1"}]'
  writeFileSync(
    join(dir, 'node'),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${argsFile}'\n[ ${nodeExit} -eq 0 ] && echo '${list}'\nexit ${nodeExit}\n`,
  )
  chmodSync(join(dir, 'node'), 0o755)
  const fill = (text) => text.replace(/\$\{\{\s*github\.event_name\s*\}\}/g, event)
  const env = {
    PATH: `${dir}${delimiter}${process.env.PATH}`,
    GITHUB_EVENT_NAME: event,
    GITHUB_OUTPUT: outputFile,
  }
  for (const m of step.env.matchAll(/^\s*([A-Za-z_]\w*):[ \t]+(.+)$/gm)) env[m[1]] = fill(m[2])
  const r = bash(fill(step.run), env)
  return {
    status: r.status,
    stderr: r.stderr,
    calls: readFileSync(argsFile, 'utf8').split('\n').filter(Boolean),
    output: readFileSync(outputFile, 'utf8'),
    list,
  }
}

const HARNESS_CALL = '.claude/hooks/run-mutations.mjs --ci-plan'

// AC 9
test('the plan job selects by the change on a pull request and a push, and takes all guards at night', () => {
  assert.match(CI, /^ {2}schedule:\n(?: {4}#.*\n)* {4}- cron: ['"]0 2 \* \* \*['"]/m)
  const planJob = /^ {2}mutation-plan:\n((?: {4}.*\n|\s*\n)+)/m.exec(CI)[1]
  assert.match(planJob, /fetch-depth: 2\b/, 'HEAD^1 exists in the checkout')
  for (const [event, call] of [
    ['pull_request', `${HARNESS_CALL} --base HEAD^1`],
    ['push', `${HARNESS_CALL} --base HEAD^1`],
    ['schedule', HARNESS_CALL],
  ]) {
    const run = runPlanStep(event)
    assert.equal(run.status, 0, `${event}: ${run.stderr}`)
    assert.deepEqual(run.calls, [call], event)
    assert.equal(run.output, `entries=${run.list}\n`, event)
  }
})

// Change 3: a refused plan stops the job.
test('the plan job fails and publishes no list when the harness refuses', () => {
  const run = runPlanStep('pull_request', { nodeExit: 2 })
  assert.deepEqual(run.calls, [`${HARNESS_CALL} --base HEAD^1`])
  assert.notEqual(run.status, 0)
  assert.equal(run.output, '')
})

// AC 10
test('only the runs of the same pull request cancel each other', () => {
  const block = /^concurrency:\n((?: {2}.*\n)+)/m.exec(CI)[1]
  assert.match(block, /^ {2}cancel-in-progress: true$/m)
  const template = /^ {2}group: (.+)$/m.exec(block)[1]
  // The operators used here (`==`, `&&`, `||`, property access) read the same in JavaScript.
  const group = (github) =>
    template.replace(/\$\{\{(.*?)\}\}/g, (_, expr) =>
      new Function('github', `return (${expr})`)(github),
    )
  const pr = (number, run_id) => ({
    event_name: 'pull_request',
    ref: `refs/pull/${number}/merge`,
    run_id,
  })
  const onMaster = (event_name, run_id) => ({ event_name, ref: 'refs/heads/master', run_id })

  assert.equal(group(pr(1, 100)), group(pr(1, 101)), 'two runs of one pull request')
  const apart = [
    pr(1, 100),
    pr(2, 102),
    onMaster('push', 103),
    onMaster('push', 104),
    onMaster('schedule', 105),
    onMaster('schedule', 106),
  ].map(group)
  assert.equal(new Set(apart).size, apart.length, apart.join('\n'))
})
