// Run: node --test .claude/hooks/run-mutations.ci-plan.test.mjs
//
// `--ci-plan [--base <ref>]`: the job list of the CI mutation harness (#2162).

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HARNESS = fileURLToPath(new URL('./run-mutations.mjs', import.meta.url))
const ALPHA = [
  { guard: 'alpha', shard: '1/2' },
  { guard: 'alpha', shard: '2/2' },
]
const EVERY = [...ALPHA, { guard: 'beta', shard: '1/1' }]

const dir = mkdtempSync(join(tmpdir(), 'rm-ci-plan-'))
after(() => rmSync(dir, { recursive: true, force: true }))

function commit(files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  const id = ['-c', 'user.name=test', '-c', 'user.email=test@test']
  execFileSync('git', ['add', '-A'], { cwd: dir })
  execFileSync('git', [...id, 'commit', '-q', '-m', 'change'], { cwd: dir })
}

const guard = (name, extra) =>
  JSON.stringify({
    target: `src/${name}.mjs`,
    suites: [`src/${name}.test.mjs`],
    mutations: [{ id: 'm', find: 'a', replace: 'b', expectRed: ['a test'] }],
    ...extra,
  })

execFileSync('git', ['init', '-q'], { cwd: dir })
commit({
  '.claude/hooks/alpha.mutations.json': guard('alpha', { ciShards: 2 }),
  '.claude/hooks/beta.mutations.json': guard('beta'),
  'src/alpha.mjs': 'a\n',
  'src/alpha.test.mjs': "import './alpha.testkit.mjs'\n",
  'src/alpha.testkit.mjs': '// kit\n',
  'src/beta.mjs': 'a\n',
  'src/beta.test.mjs': '// beta\n',
})

const planIn = (cwd, ...args) => runNode('--ci-plan', [HARNESS, '--ci-plan', ...args], { cwd })
const plan = (...args) => planIn(dir, ...args)

function listOf(run) {
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

test('lists every guard with every shard without a base', () => {
  assert.deepEqual(listOf(plan()), EVERY)
})

// GROUP: ci-plan-base-ignored
test('lists a touched guard and not an untouched one', () => {
  commit({ 'src/alpha.testkit.mjs': '// edited\n' })
  assert.deepEqual(listOf(plan('--base', 'HEAD^1')), ALPHA)
})

// GROUP: ci-plan-base-ignored
test('prints an empty list when the change touches no guard', () => {
  commit({ 'docs/note.md': 'note\n' })
  assert.deepEqual(listOf(plan('--base', 'HEAD^1')), [])
})

// GROUP: ci-plan-every-guard-paths-ignored
test('lists every guard when a settings file changes', () => {
  for (const path of [
    '.github/workflows/ci.yml',
    'package.json',
    'pnpm-lock.yaml',
    'lefthook.yml',
    '.claude/hooks/new-file.mjs',
  ]) {
    commit({ [path]: 'changed\n' })
    assert.deepEqual(listOf(plan('--base', 'HEAD^1')), EVERY, path)
  }
})

function assertRefused(run, message) {
  assert.equal(run.status, 2, run.stderr)
  assert.match(run.stderr, message)
  assert.equal(run.stdout, '')
}

// GROUP: ci-plan-base-ignored, ci-plan-git-failure-empty, ci-plan-no-guards-refusal-dropped,
// ci-plan-guard-name-check-dropped
test('refuses to print a list that it cannot trust', () => {
  assertRefused(plan('--base', 'no-such-ref'), /git diff .*no-such-ref.* failed/)

  const other = join(dir, 'other')
  const hooks = join(other, '.claude/hooks')
  mkdirSync(hooks, { recursive: true })
  execFileSync('git', ['init', '-q'], { cwd: other })
  assertRefused(planIn(other), /no \*\.mutations\.json data files found/)

  writeFileSync(join(hooks, 'Bad Name.mutations.json'), guard('bad'))
  assertRefused(planIn(other), /guard name fails .*: Bad Name/)
})
