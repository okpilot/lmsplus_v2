// Run: node --test .claude/hooks/run-mutations.shard-run.test.mjs
//
// `--shard N/M` end to end: an empty slice exits 2 and grades nothing.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HARNESS = fileURLToPath(new URL('./run-mutations.mjs', import.meta.url))
const { NODE_TEST_CONTEXT: _ntc, ...env } = process.env
const gitEnv = {
  ...env,
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@test',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@test',
}

const dirs = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

/** A committed repo whose one data file holds ONE mutation that the suite catches. */
function oneMutationRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'rm-shard-run-'))
  dirs.push(dir)
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: gitEnv })
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  }
  g(['init', '-q', '.'])
  writeFileSync(join(dir, 'target.mjs'), "export const f = () => 'one'\n")
  writeFileSync(
    join(dir, 'target.test.mjs'),
    [
      "import assert from 'node:assert/strict'",
      "import test from 'node:test'",
      "import { f } from './target.mjs'",
      "test('one', () => { assert.equal(f(), 'one') })",
      '',
    ].join('\n'),
  )
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true })
  writeFileSync(
    join(dir, '.claude', 'hooks', 'solo.mutations.json'),
    JSON.stringify({
      target: 'target.mjs',
      suites: ['target.test.mjs'],
      mutations: [{ id: 'm-one', find: "'one'", replace: "'ONE'", expectRed: ['one'] }],
    }),
  )
  g(['add', '-A'])
  g(['-c', 'user.email=test@test', '-c', 'user.name=test', 'commit', '-q', '-m', 'init'])
  return dir
}

const run = (dir, shard) =>
  runNode('harness', [HARNESS, '--guard', 'solo', '--shard', shard], { cwd: dir, env })

// MUTATION: delete the empty-slice branch in modeRun → a shard with nothing to grade exits 0.
// GROUP: empty-shard-exit-dropped
test('--shard 2/2 of a one-mutation guard exits 2 and spawns no suite', () => {
  const r = run(oneMutationRepo(), '2/2')
  assert.equal(r.status, 2, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
  assert.match(r.stderr, /shard 2\/2 of solo has no mutations/)
  assert.doesNotMatch(r.stdout, /m-one|caught/)
})

test('--shard 1/1 of a one-mutation guard still grades it and exits 0', () => {
  const r = run(oneMutationRepo(), '1/1')
  assert.equal(r.status, 0, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`)
})
