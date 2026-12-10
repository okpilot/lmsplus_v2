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

// ---- #1901 fixup 1 ----
const SCRATCH_REMOTE = (repo) => path.join(path.dirname(repo), 'remote.git')

function makeBranchRepo({ commitDate } = {}) {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), 'clear-lock-')))
  dirs.push(base)
  const repo = path.join(base, 'repo')
  execFileSync('git', ['init', '-q', '--bare', path.join(base, 'remote.git')])
  execFileSync('git', ['init', '-q', '-b', 'master', repo])
  mkdirSync(path.join(repo, '.claude'))
  const env = commitDate
    ? { ...process.env, GIT_COMMITTER_DATE: commitDate, GIT_AUTHOR_DATE: commitDate }
    : process.env
  execFileSync(
    'git',
    [
      '-C',
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'i',
    ],
    { stdio: 'pipe', env },
  )
  git(repo, 'remote', 'add', 'origin', SCRATCH_REMOTE(repo))
  git(repo, 'push', '-q', '-u', 'origin', 'master')
  return repo
}

// GROUP: clear-review-gate-lock-commit-time-used
test('clears the lock when the pushed commit is older than the lock but the push is newer', () => {
  const past = new Date(Date.now() - 3_600_000).toISOString()
  const repo = makeBranchRepo({ commitDate: past })
  git(repo, 'checkout', '-q', '-b', 'work')
  setLock(repo, -100)
  git(repo, 'push', '-q', '-u', 'origin', 'work')
  const r = run(repo)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(lock(repo)), false)
})

// GROUP: clear-review-gate-lock-upstream-ref-used
test('clears the lock for a branch tracking origin/master that was pushed to origin/<branch>', () => {
  const repo = makeBranchRepo()
  git(repo, 'checkout', '-q', '--track', '-b', 'feat/x', 'origin/master')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'work')
  setLock(repo, -100)
  git(repo, 'push', '-q', 'origin', 'feat/x')
  const r = run(repo)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(lock(repo)), false)
})

// GROUP: clear-review-gate-lock-always-passes
test('keeps the lock for a branch tracking origin/master that was never pushed', () => {
  const repo = makeBranchRepo()
  git(repo, 'checkout', '-q', '--track', '-b', 'feat/x', 'origin/master')
  setLock(repo, -100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
})

// GROUP: clear-review-gate-lock-always-passes
test('keeps the lock when origin/<branch> equals HEAD but was updated before the lock', () => {
  const repo = makeBranchRepo()
  git(repo, 'checkout', '-q', '-b', 'feat/x')
  git(repo, 'push', '-q', 'origin', 'feat/x')
  setLock(repo, 100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
})

// GROUP: clear-review-gate-lock-always-passes
test('keeps the lock on a detached HEAD', () => {
  const repo = makeBranchRepo()
  git(repo, 'checkout', '-q', '--detach')
  setLock(repo, -100)
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.equal(existsSync(lock(repo)), true)
})

// ---- #1901 fixup 2 ----
// GROUP: clear-review-gate-lock-always-passes, clear-review-gate-lock-push-subject-ignored
test('keeps the lock when origin/<branch> reached HEAD by a fetch, not a push', () => {
  const repo = makeBranchRepo()
  git(repo, 'checkout', '-q', '-b', 'work')
  const past = new Date(Date.now() - 3_600_000).toISOString()
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'push', '-q', '-u', 'origin', 'work'],
    { stdio: 'pipe', env: { ...process.env, GIT_COMMITTER_DATE: past } },
  )
  const other = path.join(path.dirname(repo), 'other')
  execFileSync('git', ['clone', '-q', '-b', 'work', SCRATCH_REMOTE(repo), other])
  git(other, 'commit', '-q', '--allow-empty', '-m', 'remote advance')
  git(other, 'push', '-q', 'origin', 'work')
  setLock(repo, -10)
  git(repo, 'fetch', '-q', 'origin')
  git(repo, 'merge', '-q', '--ff-only', 'origin/work')
  const r = run(repo)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /not a push/)
  assert.equal(existsSync(lock(repo)), true)
})

// ---- #1901 CR round 2: the final re-stat ----
// A `git` shim first on PATH runs the real git, then mutates the lock when argv holds `%gd` (the
// script's last git call).
function runWithShim(repo, mutation) {
  const realGit = execFileSync('sh', ['-c', 'command -v git']).toString().trim()
  const bin = path.join(path.dirname(repo), 'shim-bin')
  mkdirSync(bin, { recursive: true })
  const shim = path.join(bin, 'git')
  writeFileSync(
    shim,
    `#!/bin/sh\n"${realGit}" "$@"\nrc=$?\ncase "$*" in *%gd*) ${mutation} ;; esac\nexit $rc\n`,
    { mode: 0o755 },
  )
  assert.equal(existsSync(SCRIPT), true, 'clear-review-gate-lock.mjs must exist')
  return runNode('clear-review-gate-lock.mjs', [SCRIPT], {
    cwd: repo,
    timeout: 15_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, REVIEW_GATE_ROOT: repo },
  })
}

// GROUP: clear-review-gate-lock-final-mtime-ignored
test('keeps the lock when its mtime changed during the git checks', () => {
  const repo = makeRepo()
  setLock(repo, -100)
  const r = runWithShim(repo, `touch -d 2000-01-01 "${lock(repo)}"`)
  assert.equal(r.status, 1, r.stderr)
  assert.equal(existsSync(lock(repo)), true)
})

// GROUP: clear-review-gate-lock-final-enoent-kept
test('exits 0 when the lock vanished during the git checks', () => {
  const repo = makeRepo()
  setLock(repo, -100)
  const r = runWithShim(repo, `rm -f "${lock(repo)}"`)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(lock(repo)), false)
})

// GROUP: clear-review-gate-lock-final-stat-error-clears
test('keeps the lock and exits 1 when the final stat fails with an error other than ENOENT', () => {
  const repo = makeRepo()
  setLock(repo, -100)
  const dot = path.join(repo, '.claude')
  const r = runWithShim(repo, `rm -rf "${dot}" && touch "${dot}"`)
  assert.equal(r.status, 1, r.stderr)
  assert.ok(r.stderr.length > 0)
})
