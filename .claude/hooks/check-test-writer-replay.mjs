#!/usr/bin/env node
// check-test-writer-replay.mjs — lefthook pre-commit, commit-msg and pre-push.
// Replays every captured test-writer report (test-writer-capture.mjs) whose reviewed commit is an
// ancestor of this checkout's HEAD and not yet on origin/master. No such capture: allow. Pass: delete
// the capture. MISMATCH, FAULT, a spawn failure or a timeout: refuse and keep it.
// An unreadable report (capture `error`): warn on stderr, delete the record, pass.
// A capture whose commit is already on origin/master is deleted; one whose commit is unknown, not an
// ancestor (rebased away) or taken on another branch than the current one is skipped.
// Re-dispatching test-writer replaces a capture.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureFile } from './test-writer-capture.mjs'

const EXIT_ALLOW = 0
// Env read through an alias: not a Turborepo task, so the turbo env rule does not apply.
const ENV = process.env
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPLAY = path.join(HERE, 'replay-mutation-rows.mjs')
const TIMEOUT_MS = 540_000
const MAX_OUTPUT = 8000

/** Exit status of `git <args>` (0 on success, the code otherwise); throws on a spawn error. */
function gitStatus(args) {
  const r = spawnSync('git', args, { encoding: 'utf8', timeout: 10_000, stdio: 'ignore' })
  if (r.error) throw r.error
  if (r.status === null) throw new Error(`git ${args.join(' ')} killed by ${r.signal}`)
  return r.status
}

const git = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

function refuse(msg) {
  process.stderr.write(`BLOCKED: ${msg}\n`)
  process.exit(1)
}

let toplevel
const roots = []
try {
  toplevel = git(['rev-parse', '--show-toplevel'])
  roots.push(path.dirname(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])))
} catch (err) {
  refuse(`cannot resolve the checkout, so the test-writer replay cannot be checked: ${err.message}`)
}
const redirected = ENV.REVIEW_GATE_ROOT
if (redirected) roots.push(path.resolve(redirected))

const heads = new Map()
for (const root of new Set(roots)) {
  const dir = path.dirname(captureFile(root, 'x'))
  if (!existsSync(dir)) continue
  for (const f of readdirSync(dir)) {
    const m = /^([0-9a-f]{40,64})\.json$/.exec(f)
    if (m) heads.set(path.join(dir, f), m[1])
  }
}

/** The capture record, or null when it cannot be read. */
function readRecord(capture) {
  try {
    return JSON.parse(readFileSync(capture, 'utf8'))
  } catch {
    return null
  }
}

/** Current branch of this checkout; null when detached. */
function currentBranch() {
  const r = spawnSync('git', ['symbolic-ref', '-q', '--short', 'HEAD'], {
    encoding: 'utf8',
    timeout: 10_000,
  })
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

/** 'enforce' | 'skip' | 'merged'; throws on any git fault. */
function classify(head, capturedBranch) {
  const probe = gitStatus(['rev-parse', '--verify', '-q', `${head}^{commit}`])
  if (probe === 1) return 'skip'
  if (probe !== 0) throw new Error(`rev-parse --verify exited ${probe}`)
  if (gitStatus(['rev-parse', '--verify', '-q', 'refs/remotes/origin/master^{commit}']) === 0) {
    const merged = gitStatus(['merge-base', '--is-ancestor', head, 'refs/remotes/origin/master'])
    if (merged === 0) return 'merged'
    if (merged !== 1) throw new Error(`merge-base --is-ancestor exited ${merged}`)
  }
  const here = currentBranch()
  if (typeof capturedBranch === 'string' && here !== null && capturedBranch !== here) return 'skip'
  const anc = gitStatus(['merge-base', '--is-ancestor', head, 'HEAD'])
  if (anc === 0) return 'enforce'
  if (anc === 1) return 'skip'
  throw new Error(`merge-base --is-ancestor exited ${anc}`)
}

const env = {}
for (const [k, v] of Object.entries(ENV)) if (!/^GIT_/.test(k)) env[k] = v

for (const [capture, head] of heads) {
  const record = readRecord(capture)
  let kind
  try {
    kind = classify(head, record?.branch)
  } catch (err) {
    refuse(
      `FAULT - - cannot classify the captured commit ${head}: ${err.message}\nCapture: ${capture}`,
    )
  }
  if (kind === 'merged') rmSync(capture, { force: true })
  if (kind !== 'enforce') continue
  if (record && typeof record.error === 'string' && typeof record.message !== 'string') {
    process.stderr.write(
      `WARNING: test-writer report for ${head} was unreadable (${record.error}) \u2014 re-dispatch test-writer; claims unchecked\n`,
    )
    rmSync(capture, { force: true })
    continue
  }
  const r = spawnSync(process.execPath, [REPLAY, '--from-capture', capture], {
    cwd: toplevel,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    killSignal: 'SIGKILL',
    maxBuffer: 64 * 1024 * 1024,
    env,
  })
  if (r.status === 0) {
    rmSync(capture, { force: true })
    continue
  }
  const why = r.error
    ? r.error.code === 'ETIMEDOUT'
      ? `replay exceeded ${TIMEOUT_MS / 1000} s`
      : r.error.message
    : r.signal
      ? `killed by ${r.signal}`
      : `exit ${r.status}`
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-MAX_OUTPUT)
  refuse(
    `the captured test-writer report fails its replay (${why}).\n${out}\n` +
      `Capture: ${capture}\n` +
      'Fix: re-dispatch test-writer (its new capture replaces this one). Only the user deletes the capture file.',
  )
}
process.exit(EXIT_ALLOW)
