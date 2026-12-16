// clear-review-gate-lock.mjs — the only route that clears the review-gate lock after a push (/fullpush § Actions step 11).
// Lock lines are `<branch>\t<epoch ms>` (written by review-gate.js, the branch from the arming brief).
// Removes the current branch's lines from .claude/review-gate.lock only when refs/remotes/origin/<current branch> equals HEAD
// and that ref's newest reflog entry is a push (subject `update by push`; the push time, not the commit time)
// in a later second than the newest recorded time of the current branch. The remote is always `origin`; a detached HEAD keeps the lock.
// Other branches' lines stay (named on stdout); the file is deleted when no line remains. `?` lines (brief without a branch)
// and unparsable lines are never cleared by a push: dispatch plan-critic.
// Exit 0: no lock, or the current branch's lines removed. Exit 1: lock kept (reason on stderr); git failures keep the lock.
// Content changed between the first read and the removal: lock kept.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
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

const LINE = /^([^\t]+)\t(\d+)$/

/** Lock lines as { text, branch, ms }; branch is null for an unparsable line. */
function parse(content) {
  return content
    .split('\n')
    .filter((text) => text !== '')
    .map((text) => {
      const m = LINE.exec(text)
      return m ? { text, branch: m[1], ms: Number(m[2]) } : { text, branch: null, ms: 0 }
    })
}

try {
  const lock = path.join(lockRoot(), '.claude', 'review-gate.lock')
  if (!existsSync(lock)) process.exit(0)
  const original = readFileSync(lock, 'utf8')
  const lines = parse(original)
  const branch = git('symbolic-ref', '--short', 'HEAD')
  const own = lines.filter((l) => l.branch === branch)
  if (own.length === 0) {
    const armed = [...new Set(lines.map((l) => l.branch).filter((b) => b && b !== '?'))]
    if (armed.length > 0)
      keep(
        `the lock was armed for ${armed.join(', ')}, not ${branch}. Dispatch plan-critic to clear it.`,
      )
    keep('the lock names no branch. Dispatch plan-critic.')
  }
  const lockMs = Math.max(...own.map((l) => l.ms))
  const head = git('rev-parse', 'HEAD')
  const pushedRef = `refs/remotes/origin/${branch}`
  const pushed = git('rev-parse', '--verify', pushedRef)
  if (head !== pushed) keep(`HEAD ${head} is not pushed (${pushedRef} is ${pushed}).`)
  const subject = git('log', '-g', '-1', '--format=%gs', pushedRef)
  if (!subject.startsWith('update by push')) keep(`the last update of ${pushedRef} was not a push.`)
  const entry = git('log', '-g', '-1', '--date=unix', '--format=%gd', pushedRef)
  const pushedSec = Number(/@\{(\d+)\}$/.exec(entry)?.[1])
  if (!Number.isFinite(pushedSec)) keep(`no reflog time for ${pushedRef}.`)
  if (pushedSec <= Math.floor(lockMs / 1000))
    keep(`${pushedRef} was updated before the lock was set.`)
  let current
  try {
    current = readFileSync(lock, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') process.exit(0)
    keep(`lock read failed: ${err.message}`)
  }
  if (current !== original) keep('the lock changed during the check.')
  const rest = lines.filter((l) => l.branch !== branch)
  if (rest.length === 0) {
    rmSync(lock, { force: true })
  } else {
    const tmp = `${lock}.${process.pid}.tmp`
    writeFileSync(tmp, rest.map((l) => `${l.text}\n`).join(''))
    renameSync(tmp, lock)
    const names = [...new Set(rest.map((l) => l.branch ?? '?'))]
    process.stdout.write(`review-gate lock still set for: ${names.join(', ')}\n`)
  }
  process.exit(0)
} catch (err) {
  keep(`git failed: ${err.message}`)
}
