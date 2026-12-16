// clear-review-gate-lock.mjs — the only route that clears the review-gate lock after a push (/fullpush § Actions step 11).
// Lock lines are `<branch>\t<epoch ms>` (written by review-gate.js, the branch from the arming brief).
// Removes the current branch's lines from .claude/review-gate.lock only when refs/remotes/origin/<current branch> equals HEAD
// and that ref's newest reflog entry is a push (subject `update by push`; the push time, not the commit time)
// in a later second than the newest recorded time of the current branch. The remote is always `origin`; a detached HEAD keeps the lock.
// Lines of other branches that exist locally stay (named on stdout). Lines of branches whose refs/heads/<branch> is gone
// (`git show-ref --verify --quiet` exit 1; any other failure keeps the lock) are dropped only with the current branch's own lines after a verified push; the file is deleted when no line remains.
// Without a line of the current branch nothing is written. `?` lines (brief without a branch), unparsable lines and gone branches' lines are then never cleared: dispatch plan-critic.
// Exit 0: no lock, or the current branch's lines (and gone branches' lines) removed (remaining branches named on stdout). Exit 1: lock kept (reason on stderr); git failures keep the lock.
// Content changed before the final re-read: lock kept.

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

function branchExists(name) {
  try {
    git('show-ref', '--verify', '--quiet', `refs/heads/${name}`)
    return true
  } catch (err) {
    if (err.status === 1) return false
    throw err
  }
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

/** Final re-read, then delete or replace the lock with `rest`; a changed lock is kept. */
function commit(lock, original, rest, gone) {
  let current
  try {
    current = readFileSync(lock, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') process.exit(0)
    keep(`lock read failed: ${err.message}`)
  }
  if (current !== original) keep('the lock changed during the check.')
  if (rest.length === 0) {
    rmSync(lock, { force: true })
  } else {
    const tmp = `${lock}.${process.pid}.tmp`
    writeFileSync(tmp, rest.map((l) => `${l.text}\n`).join(''))
    renameSync(tmp, lock)
  }
  if (gone.length > 0)
    process.stdout.write(`review-gate lock dropped gone branches: ${gone.join(', ')}\n`)
  if (rest.length > 0) {
    const names = [...new Set(rest.map((l) => l.branch ?? '?'))]
    process.stdout.write(`review-gate lock still set for: ${names.join(', ')}\n`)
  }
}

try {
  const lock = path.join(lockRoot(), '.claude', 'review-gate.lock')
  if (!existsSync(lock)) process.exit(0)
  const original = readFileSync(lock, 'utf8')
  const lines = parse(original)
  const branch = git('symbolic-ref', '--short', 'HEAD')
  const names = [
    ...new Set(lines.map((l) => l.branch).filter((b) => b && b !== '?' && b !== branch)),
  ]
  const gone = names.filter((b) => !branchExists(b))
  const live = lines.filter((l) => !gone.includes(l.branch))
  const own = live.filter((l) => l.branch === branch)
  if (own.length === 0) {
    const armed = [...new Set(live.map((l) => l.branch).filter((b) => b && b !== '?'))]
    const unknown = [
      ...gone,
      ...(live.some((l) => l.branch === '?') ? ['?'] : []),
      ...(live.some((l) => l.branch === null) ? ['unparsable'] : []),
    ]
    const parts = []
    if (armed.length > 0)
      parts.push(
        `armed for ${armed.join(', ')}, not ${branch}. Leave it: a round or push of ${armed.join(', ')} clears it.`,
      )
    if (unknown.length > 0)
      parts.push(`Dispatch plan-critic for the gone, ? or unparsable lines: ${unknown.join(', ')}.`)
    keep(parts.join(' ') || 'the lock names no branch. Dispatch plan-critic.')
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
  commit(
    lock,
    original,
    live.filter((l) => l.branch !== branch),
    gone,
  )
  process.exit(0)
} catch (err) {
  keep(`git failed: ${err.message}`)
}
