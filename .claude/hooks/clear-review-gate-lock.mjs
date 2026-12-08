// clear-review-gate-lock.mjs — the only route that clears the review-gate lock after a push (/fullpush step 11).
// Clears .claude/review-gate.lock only when the branch's upstream ref equals HEAD and the upstream
// ref was last updated after the lock's mtime, i.e. a push of HEAD happened after the round armed it.
// Exit 0: no lock, or lock cleared. Exit 1: lock kept (reason on stderr); git failures keep the lock.
// guard-bash.js refuses every other lock delete.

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
  const upstreamRef = git('rev-parse', '--symbolic-full-name', '@{upstream}')
  const upstream = git('rev-parse', upstreamRef)
  if (head !== upstream) keep(`HEAD ${head} is not pushed (${upstreamRef} is ${upstream}).`)
  const pushedSec = Number(git('log', '-g', '-1', '--format=%ct', upstreamRef))
  if (!Number.isFinite(pushedSec)) keep(`no reflog time for ${upstreamRef}.`)
  if (pushedSec * 1000 <= lockMs) keep(`${upstreamRef} was updated before the lock was set.`)
  rmSync(lock, { force: true })
  process.exit(0)
} catch (err) {
  keep(`git failed: ${err.message}`)
}
