// Run: node --test .claude/hooks/run-mutations.ci-plan.test.mjs
//
// `--ci-plan [--base <ref>]`: the job list of the CI mutation harness (#2162). Every case spawns the
// harness in a throwaway git repo.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertUsable, runNode } from './spawn.testkit.mjs'

const HARNESS = fileURLToPath(new URL('./run-mutations.mjs', import.meta.url))

const { NODE_TEST_CONTEXT: _ntc, ...baseEnv } = process.env
const env = {
  ...baseEnv,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@test',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@test',
}

const fixtureDirs = []
after(() => {
  for (const dir of fixtureDirs) rmSync(dir, { recursive: true, force: true })
})

function git(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env })
  assertUsable(`git ${args.join(' ')}`, r)
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`)
  return r.stdout
}

function put(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}

function commit(dir, message) {
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', message)
}

function dataFile(name, extra = {}) {
  return JSON.stringify({
    target: `src/${name}.mjs`,
    suites: [`src/${name}.test.mjs`],
    mutations: [
      {
        id: `${name}-m`,
        find: 'export const v = 1',
        replace: 'export const v = 2',
        expectRed: ['a test'],
      },
    ],
    ...extra,
  })
}

/**
 * Two guards, committed: `alpha` (3 shards, its suite imports a testkit and names a file) and
 * `beta` (no `ciShards`, so 1 shard).
 */
function newRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'rm-ci-plan-'))
  fixtureDirs.push(dir)
  git(dir, 'init', '-q', '.')
  put(dir, '.claude/hooks/alpha.mutations.json', dataFile('alpha', { ciShards: 3 }))
  put(dir, '.claude/hooks/beta.mutations.json', dataFile('beta'))
  put(dir, 'src/alpha.mjs', 'export const v = 1\n')
  put(
    dir,
    'src/alpha.test.mjs',
    "import './shared.testkit.mjs'\nimport { readFileSync } from 'node:fs'\nreadFileSync('fixtures/limits.json')\n",
  )
  put(dir, 'src/shared.testkit.mjs', 'export const kit = 1\n')
  put(dir, 'fixtures/limits.json', '{"max":1}\n')
  put(dir, 'src/beta.mjs', 'export const v = 1\n')
  put(dir, 'src/beta.test.mjs', '// beta\n')
  put(dir, 'docs/note.md', 'note\n')
  commit(dir, 'init')
  return dir
}

const ALPHA = [
  { guard: 'alpha', shard: '1/3' },
  { guard: 'alpha', shard: '2/3' },
  { guard: 'alpha', shard: '3/3' },
]
const EVERY = [...ALPHA, { guard: 'beta', shard: '1/1' }]

const plan = (dir, ...args) =>
  runNode(`--ci-plan ${args.join(' ')}`, [HARNESS, '--ci-plan', ...args], { cwd: dir, env })

/** The printed list, after the exit code is proved to be 0. */
function listOf(run) {
  assert.equal(run.status, 0, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`)
  return JSON.parse(run.stdout)
}

/** Commit what `change` does on top of the fixture, and plan against the commit before it. */
function planAfter(change) {
  const dir = newRepo()
  change(dir)
  commit(dir, 'change')
  return listOf(plan(dir, '--base', 'HEAD^1'))
}

const edit = (path, text) => (dir) => put(dir, path, text)

// AC 1
test('lists every guard with every shard when no base is given', () => {
  assert.deepEqual(listOf(plan(newRepo())), EVERY)
})

// AC 2
const ROUTES = [
  [
    'its data file',
    '.claude/hooks/alpha.mutations.json',
    `${dataFile('alpha', { ciShards: 3 })}\n`,
  ],
  ['its target', 'src/alpha.mjs', 'export const v = 1\nexport const w = 1\n'],
  ['its suite', 'src/alpha.test.mjs', "import './shared.testkit.mjs'\n// edited\n"],
  ['a testkit that its suite imports', 'src/shared.testkit.mjs', 'export const kit = 2\n'],
  ['a file that its suite names', 'fixtures/limits.json', '{"max":2}\n'],
]
for (const [route, path, text] of ROUTES) {
  // GROUP: ci-plan-base-ignored
  test(`lists only the guard that a change touches through ${route}`, () => {
    assert.deepEqual(planAfter(edit(path, text)), ALPHA)
  })
}

// AC 3
// GROUP: ci-plan-base-ignored
test('prints an empty list and succeeds when the change touches no guard', () => {
  assert.deepEqual(planAfter(edit('docs/note.md', 'edited\n')), [])
})

// AC 4
// GROUP: ci-plan-base-ignored
test('lists a guard whose target was deleted', () => {
  assert.deepEqual(
    planAfter((dir) => rmSync(join(dir, 'src/alpha.mjs'))),
    ALPHA,
  )
})

// GROUP: ci-plan-base-ignored, ci-plan-no-renames
test('lists a guard whose target was renamed', () => {
  assert.deepEqual(
    planAfter((dir) => git(dir, 'mv', 'src/alpha.mjs', 'src/moved.mjs')),
    ALPHA,
  )
})

// AC 5
const EVERY_GUARD_FILES = [
  '.github/workflows/ci.yml',
  'package.json',
  'pnpm-lock.yaml',
  'lefthook.yml',
  '.claude/hooks/run-mutations.mjs',
]
for (const path of EVERY_GUARD_FILES) {
  // GROUP: ci-plan-every-guard-paths-ignored
  test(`lists every guard when the change holds ${path}`, () => {
    assert.deepEqual(planAfter(edit(path, 'changed\n')), EVERY)
  })
}

// AC 6
// GROUP: ci-plan-base-ignored, ci-plan-git-failure-empty
test('refuses an unknown base ref and prints no list', () => {
  const dir = newRepo()
  assert.deepEqual(listOf(plan(dir, '--base', 'HEAD')), [], 'control: a known base gives a list')
  const run = plan(dir, '--base', 'no-such-ref')
  assert.equal(run.status, 2, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`)
  assert.doesNotMatch(run.stdout, /\[/)
})

// AC 7
function assertRefusedAfter(change) {
  const dir = newRepo()
  assert.deepEqual(listOf(plan(dir)), EVERY, 'control: the fixture is good before the one change')
  change(dir)
  commit(dir, 'bad')
  const run = plan(dir)
  assert.equal(run.status, 2, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`)
  assert.doesNotMatch(run.stdout, /\[/)
}

for (const [label, ciShards] of [
  ['zero', 0],
  ['a fraction', 1.5],
  ['a text', '2'],
]) {
  test(`refuses a shard count that is ${label}`, () => {
    assertRefusedAfter(edit('.claude/hooks/beta.mutations.json', dataFile('beta', { ciShards })))
  })
}

test('refuses a guard name with a character that is not allowed', () => {
  assertRefusedAfter(edit('.claude/hooks/Bad_Name.mutations.json', dataFile('beta')))
})

// Change 1: no data file is a fail-closed case too.
test('refuses a repo that holds no guard data file', () => {
  assertRefusedAfter((dir) => {
    rmSync(join(dir, '.claude/hooks/alpha.mutations.json'))
    rmSync(join(dir, '.claude/hooks/beta.mutations.json'))
  })
})
