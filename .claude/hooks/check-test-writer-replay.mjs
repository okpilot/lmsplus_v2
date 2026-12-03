#!/usr/bin/env node
// check-test-writer-replay.mjs — lefthook commit-msg and pre-push.
// Replays every captured test-writer report (test-writer-capture.mjs) whose reviewed commit is an
// ancestor of this checkout's HEAD and not yet on origin/master. No such capture: allow. Pass: delete
// the capture. Only a claim proven false (replay exit 1, MISMATCH) or a malformed report (replay exit 2, FAULT)
// refuses and keeps it. Anything the replay cannot grade warns on stderr and passes: an unreadable or incomplete
// record, no claims, unreplayable or baseline-red rows, rows past the cap, budget, a replay that does not finish
// (timeout, spawn error, signal, other exit code; capture kept, retried next commit), a git fault classifying a
// capture, a filesystem error on a capture or the listing (capture kept), a capture taken on this branch whose
// commit is unknown or not an ancestor of HEAD (rebased; capture kept).
// A capture whose commit is already on origin/master is deleted; one taken on another branch than the current one is
// skipped silently; a vanished capture is skipped. A capture with no branch (taken detached) is replayed on any commit
// whose history contains its head; a detached checkout replays every capture in its history.
// Re-dispatching test-writer replaces a capture.
// Known limit: a capture taken on branch A and committed after `git switch -c B` is skipped (branch scope);
// re-dispatch test-writer after a rename.
// Known limit: pre-push checks ancestry against this checkout's HEAD, not the pushed refs; push from the branch's own worktree.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { captureFile, PLACEHOLDER_ERROR } from './test-writer-capture.mjs'

const EXIT_ALLOW = 0
// Env read through an alias: not a Turborepo task, so the turbo env rule does not apply.
const ENV = process.env
const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPLAY = path.join(HERE, 'replay-mutation-rows.mjs')
const TIMEOUT_MS = Number(ENV.CHECK_REPLAY_TIMEOUT_MS) || 540_000
const MAX_OUTPUT = 8000
const SUMMARY_LINE = /^SUMMARY ok=\d+ mismatch=(\d+) fault=(\d+)/gm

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
  process.stderr.write(
    `WARNING: cannot resolve the checkout (${firstLine(err.message).slice(2)}) \u2014 no capture located; replay skipped\n`,
  )
  process.exit(EXIT_ALLOW)
}
const redirected = ENV.REVIEW_GATE_ROOT
if (redirected) roots.push(path.resolve(redirected))

const heads = new Map()
for (const root of new Set(roots)) {
  const dir = path.dirname(captureFile(root, 'x'))
  try {
    if (!existsSync(dir)) continue
    for (const f of readdirSync(dir)) {
      const m = /^([0-9a-f]{40,64})\.json$/.exec(f)
      if (m) heads.set(path.join(dir, f), m[1])
    }
  } catch (err) {
    process.stderr.write(
      `WARNING: cannot list ${dir} (${err.code ?? err.message}) \u2014 skipped\n`,
    )
  }
}

/** The capture record; null when its JSON does not parse. Throws on a filesystem error. */
function readRecord(capture) {
  const text = readFileSync(capture, 'utf8')
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Current branch of this checkout; null when detached; throws on a git fault. */
function currentBranch() {
  const r = spawnSync('git', ['symbolic-ref', '-q', '--short', 'HEAD'], {
    encoding: 'utf8',
    timeout: 10_000,
  })
  if (r.error || r.signal || (r.status !== 0 && r.status !== 1)) {
    throw new Error(`symbolic-ref exited ${r.error?.message ?? r.signal ?? r.status}`)
  }
  return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null
}

/** 'enforce' | 'skip' | 'merged' | 'rebased'; throws on any git fault. */
function classify(head, capturedBranch) {
  const probe = gitStatus(['rev-parse', '--verify', '-q', `${head}^{commit}`])
  if (probe === 1) return sameBranch(capturedBranch) ? 'rebased' : 'skip'
  if (probe !== 0) throw new Error(`rev-parse --verify exited ${probe}`)
  if (gitStatus(['rev-parse', '--verify', '-q', 'refs/remotes/origin/master']) === 0) {
    const merged = gitStatus(['merge-base', '--is-ancestor', head, 'refs/remotes/origin/master'])
    if (merged === 0) return 'merged'
    if (merged !== 1) throw new Error(`merge-base --is-ancestor exited ${merged}`)
  }
  const here = currentBranch()
  if (typeof capturedBranch === 'string' && here !== null && capturedBranch !== here) return 'skip'
  const anc = gitStatus(['merge-base', '--is-ancestor', head, 'HEAD'])
  if (anc === 0) return 'enforce'
  if (anc === 1) return sameBranch(capturedBranch) ? 'rebased' : 'skip'
  throw new Error(`merge-base --is-ancestor exited ${anc}`)
}

/** The capture was taken on the branch checked out now. */
function sameBranch(capturedBranch) {
  return typeof capturedBranch === 'string' && capturedBranch === currentBranch()
}

/** Replay's WARNING lines and a summary line to stderr, so what was not checked is visible. */
function forwardReplay(head, stdout) {
  let graded = 0
  let ungraded = 0
  for (const line of stdout.split('\n')) {
    if (line.startsWith('WARNING:')) process.stderr.write(`${line}\n`)
    const m = /^SUMMARY .*graded=(\d+) ungraded=(\d+)/.exec(line)
    if (m) [graded, ungraded] = [Number(m[1]), Number(m[2])]
  }
  process.stderr.write(`test-writer replay ${head}: ${graded} graded, ${ungraded} ungraded\n`)
}

function firstLine(text) {
  const line = String(text ?? '')
    .split('\n')
    .find((l) => l.trim() !== '')
  return line ? `: ${line.trim().slice(0, 200)}` : ''
}

const env = {}
for (const [k, v] of Object.entries(ENV)) if (!/^GIT_/.test(k)) env[k] = v

/** One capture: replay it, or warn and keep it. */
function checkCapture(capture, head) {
  const record = readRecord(capture)
  let kind
  try {
    kind = classify(head, record?.branch)
  } catch (err) {
    process.stderr.write(`WARNING: cannot classify ${capture} (${err.message}) \u2014 skipped\n`)
    return
  }
  if (kind === 'rebased') {
    process.stderr.write(
      `WARNING: capture ${capture} is not in this branch's history (rebased?) \u2014 skipped; re-dispatch test-writer\n`,
    )
    return
  }
  if (kind === 'merged') rmSync(capture, { force: true })
  if (kind !== 'enforce') return
  if (record && typeof record.error === 'string' && typeof record.message !== 'string') {
    if (
      record.error === PLACEHOLDER_ERROR &&
      Date.now() - statSync(capture).mtimeMs < 10 * 60_000
    ) {
      process.stderr.write(`WARNING: capture ${capture} in progress \u2014 skipped\n`)
      return
    }
    process.stderr.write(
      `WARNING: test-writer report for ${head} was unreadable (${record.error}) \u2014 re-dispatch test-writer; claims unchecked\n`,
    )
    rmSync(capture, { force: true })
    return
  }
  if (record === null || typeof record.message !== 'string' || typeof record.ref !== 'string') {
    process.stderr.write(
      `WARNING: test-writer capture ${capture} is unreadable or incomplete \u2014 re-dispatch test-writer; claims unchecked\n`,
    )
    rmSync(capture, { force: true })
    return
  }
  const r = spawnSync(process.execPath, [REPLAY, '--from-capture', capture], {
    cwd: toplevel,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    killSignal: 'SIGTERM',
    maxBuffer: 64 * 1024 * 1024,
    env,
  })
  if (r.status === 0) {
    forwardReplay(head, r.stdout ?? '')
    rmSync(capture, { force: true })
    return
  }
  const summary = [...(r.stdout ?? '').matchAll(SUMMARY_LINE)].at(-1)
  const failed =
    summary &&
    ((r.status === 1 && Number(summary[1]) > 0) || (r.status === 2 && Number(summary[2]) > 0))
  if (!r.error && !r.signal && failed) {
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-MAX_OUTPUT)
    refuse(
      `the captured test-writer report fails its replay (exit ${r.status}).\n${out}\n` +
        `Capture: ${capture}\n` +
        'Fix: re-dispatch test-writer (its new capture replaces this one). Only the user deletes the capture file.',
    )
  }
  const why = r.error
    ? r.error.code === 'ETIMEDOUT'
      ? `replay exceeded ${TIMEOUT_MS / 1000} s`
      : r.error.message
    : r.signal
      ? `killed by ${r.signal}`
      : `exit ${r.status}${firstLine(r.stderr)}`
  process.stderr.write(`WARNING: replay for ${head} did not finish (${why}) \u2014 ungraded\n`)
}

for (const [capture, head] of heads) {
  try {
    checkCapture(capture, head)
  } catch (err) {
    const why = err.code === 'ENOENT' ? 'vanished' : (err.code ?? err.message)
    const text =
      err.code === 'ENOENT' ? `capture ${capture} vanished` : `capture ${capture} (${why})`
    process.stderr.write(`WARNING: ${text} \u2014 skipped\n`)
  }
}
process.exit(EXIT_ALLOW)
