#!/usr/bin/env node
// check-test-writer-replay.mjs — lefthook pre-commit, commit-msg and pre-push.
// Replays this checkout's captured test-writer report (test-writer-capture.mjs) against its snapshot.
// No capture: allow. Pass: delete the capture, allow. MISMATCH, FAULT, a capture error, a spawn
// failure or a timeout: refuse and keep the capture. Re-dispatching test-writer replaces the capture.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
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

const capture = roots.map((r) => captureFile(r, toplevel)).find((f) => existsSync(f))
if (!capture) process.exit(EXIT_ALLOW)

const env = {}
for (const [k, v] of Object.entries(ENV)) if (!/^GIT_/.test(k)) env[k] = v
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
  process.exit(EXIT_ALLOW)
}
const why = r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : `exit ${r.status}`
const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.slice(-MAX_OUTPUT)
refuse(
  `the captured test-writer report fails its replay (${why}).\n${out}\n` +
    `Capture: ${capture}\n` +
    'Fix: re-dispatch test-writer (its new capture replaces this one). Only the user deletes the capture file.',
)
