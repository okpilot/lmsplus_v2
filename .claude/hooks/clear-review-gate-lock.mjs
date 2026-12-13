// clear-review-gate-lock.mjs — the only route that clears the review-gate lock after a push (/fullpush § Actions step 11).
// Clears .claude/review-gate.lock only when refs/remotes/origin/<current branch> equals HEAD and that
// ref's newest reflog entry is a push (subject `update by push`; the push time, not the commit time)
// in a later second than the lock's mtime. The remote is always `origin`; a detached HEAD keeps the lock.
// Exit 0: no lock, or lock cleared. Exit 1: lock kept (reason on stderr); git failures keep the lock.

import { execFileSync } from 'node:child_process'
import { existsSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'

function keep(reason) {
  process.stderr.write(`KEPT: review-gate lock not cleared — ${reason}\n`)
  process.exit(1)
}

function git(...args) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

function lockRoot() {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
  const redirected = process.env.REVIEW_GATE_ROOT
  if (redirected) return path.resolve(redirected)
  const gitDir = git('rev-parse', '--path-format=absolute', '--git-common-dir')
  if (!gitDir) throw new Error('git printed no common dir')
  return path.dirname(gitDir)
}

try {
  const lock = path.join(lockRoot(), '.claude', 'review-gate.lock')
  if (!existsSync(lock)) process.exit(0)
  const lockMs = statSync(lock).mtimeMs
  const head = git('rev-parse', 'HEAD')
  const pushedRef = `refs/remotes/origin/${git('symbolic-ref', '--short', 'HEAD')}`
  const pushed = git('rev-parse', '--verify', pushedRef)
  if (head !== pushed) keep(`HEAD ${head} is not pushed (${pushedRef} is ${pushed}).`)
  const subject = git('log', '-g', '-1', '--format=%gs', pushedRef)
  if (!subject.startsWith('update by push')) keep(`the last update of ${pushedRef} was not a push.`)
  const entry = git('log', '-g', '-1', '--date=unix', '--format=%gd', pushedRef)
  const pushedSec = Number(/@\{(\d+)\}$/.exec(entry)?.[1])
  if (!Number.isFinite(pushedSec)) keep(`no reflog time for ${pushedRef}.`)
  if (pushedSec <= Math.floor(lockMs / 1000))
    keep(`${pushedRef} was updated before the lock was set.`)
  try {
    if (statSync(lock).mtimeMs !== lockMs) keep('the lock changed during the check.')
  } catch (err) {
    if (err.code === 'ENOENT') process.exit(0)
    keep(`lock stat failed: ${err.message}`)
  }
  rmSync(lock, { force: true })
  process.exit(0)
} catch (err) {
  keep(`git failed: ${err.message}`)
}
