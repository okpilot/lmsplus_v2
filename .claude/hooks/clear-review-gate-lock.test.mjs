// #1901: clear-review-gate-lock.mjs clears the lock only after a push of HEAD newer than the lock.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'clear-review-gate-lock.mjs')
const dirs = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const git = (cwd, ...a) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], {
    stdio: 'pipe',
  }).toString()

function makeRepo({ upstream = true } = {}) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'clear-lock-')))
  dirs.push(base)
  const repo = path.join(base, 'repo')
  const remote = path.join(base, 'remote.git')
  execFileSync('git', ['init', '-q', '--bare', remote])
  execFileSync('git', ['init', '-q', '-b', 'work', repo])
  mkdirSync(path.join(repo, '.claude'))
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(repo, 'remote', 'add', 'origin', remote)
  if (upstream) git(repo, 'push', '-q', '-u', 'origin', 'work')
  return repo
}
const lock = (repo) => path.join(repo, '.claude', 'review-gate.lock')
function setLock(repo, offsetSec) {
  writeFileSync(lock(repo), '')
  const t = Date.now() / 1000 + offsetSec
  utimesSync(lock(repo), t, t)
}
const run = (repo) => {
  assert.equal(existsSync(SCRIPT), true, 'clear-review-gate-lock.mjs must exist')
  return runNode('clear-review-gate-lock.mjs', [SCRIPT], {
    cwd: repo,
    timeout: 15_000,
    env: { ...process.env, REVIEW_GATE_ROOT: repo },
  })
}

// GROUP: clear-review-gate-lock-always-blocks
test('exits 0 when there is no lock', () => {
  const repo = makeRepo()
  assert.equal(run(repo).status, 0)
})

// GROUP: clear-review-gate-lock-always-blocks
test('clears the lock when HEAD was pushed after the lock was set', () => {
  const repo = makeRepo()
  setLock(repo, -100)
  const r = run(repo)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(lock(repo)), false)
})

// GROUP: clear-review-gate-lock-always-passes, clear-review-gate-lock-head-not-upstream-ignored
test('keeps the lock when HEAD differs from upstream', () => {
  const repo = makeRepo()
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'unpushed')
  setLock(repo, -100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
  assert.ok(r.stderr.length > 0)
})

// GROUP: clear-review-gate-lock-always-passes, clear-review-gate-lock-push-time-ignored
test('keeps the lock when the push is older than the lock', () => {
  const repo = makeRepo()
  setLock(repo, 100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
})

// GROUP: clear-review-gate-lock-always-passes, clear-review-gate-lock-git-failure-clears
test('keeps the lock when the branch has no upstream', () => {
  const repo = makeRepo({ upstream: false })
  setLock(repo, -100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
})

// GROUP: clear-review-gate-lock-always-passes, clear-review-gate-lock-git-failure-clears
test('keeps the lock and exits 1 when git fails', () => {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'clear-lock-nogit-')))
  dirs.push(base)
  mkdirSync(path.join(base, '.claude'))
  writeFileSync(path.join(base, '.claude', 'review-gate.lock'), '')
  const r = run(base)
  assert.equal(r.status, 1)
  assert.equal(existsSync(path.join(base, '.claude', 'review-gate.lock')), true)
})
