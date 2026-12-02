// Tests for check-test-writer-replay.mjs. Run: node --test .claude/hooks/check-test-writer-replay.test.mjs
// Each case builds a throwaway git repo with a node:test suite and a capture file keyed to it, then
// runs the check with cwd = that repo. The real replay-mutation-rows.mjs does the grading.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { addWorktree, cleanup, makeRepo } from './review-gate.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'
import { captureFile } from './test-writer-capture.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHECK = path.join(HERE, 'check-test-writer-replay.mjs')
const TIMEOUT_MS = 300_000
const made = []
after(() => {
  for (const d of made) cleanup(d)
})

/** `process.env` minus REVIEW_GATE_ROOT and any inherited GIT_* so ambient state cannot steer a case. */
function cleanEnv(extra = {}) {
  const env = { ...process.env }
  delete env.REVIEW_GATE_ROOT
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
  const tmp = mkdtempSync(path.join(tmpdir(), 'twr-tmp-'))
  made.push(tmp)
  return { ...env, TMPDIR: tmp, ...extra }
}

const git = (cwd, args, env) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    env: env ?? cleanEnv(),
  })

const ADD = 'export function add(a, b) {\n  return a + b\n}\n'
const ADD_TEST =
  "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from './add.mjs'\ntest('adds', () => assert.equal(add(2, 3), 5))\n"

function put(root, rel, text) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

/** Repo whose HEAD holds the add module; its test is new in a snapshot commit (parent HEAD). */
function fixture() {
  const dir = makeRepo()
  made.push(dir)
  put(dir, 'src/add.mjs', ADD)
  git(dir, ['add', 'src/add.mjs'])
  git(dir, ['commit', '-q', '-m', 'add'])
  put(dir, 'src/add.test.mjs', ADD_TEST)
  const idx = path.join(mkdtempSync(path.join(tmpdir(), 'twr-idx-')), 'index')
  const env = cleanEnv({ GIT_INDEX_FILE: idx })
  git(dir, ['read-tree', 'HEAD'], env)
  git(dir, ['add', '-A'], env)
  const tree = git(dir, ['write-tree'], env).trim()
  const ref = git(dir, ['commit-tree', tree, '-p', 'HEAD', '-m', 'snapshot'], env).trim()
  return { dir, ref }
}

const message = (replace) =>
  `Done.\n\nMUTATIONS: table\n\nsrc/add.test.mjs | adds | red |\n\n\`\`\`json\n${JSON.stringify([
    { test: 'src/add.test.mjs', target: 'src/add.mjs', find: 'a + b', replace, claim: 'red' },
  ])}\n\`\`\`\n`

const TRUE_CLAIM = message('a - b')
const FALSE_CLAIM = message('b + a')

/** State root for a main checkout: the repo itself (parent of its .git). */
function writeCapture(stateRoot, toplevel, body) {
  const file = captureFile(stateRoot, toplevel)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ toplevel, agent_id: 'a1', ...body }))
  return file
}

const runCheck = (cwd, env = cleanEnv()) =>
  runNode('check-test-writer-replay.mjs', [CHECK], { cwd, timeout: TIMEOUT_MS, env })

const outOf = (r) => `${r.stdout}\n${r.stderr}`

// CONTROL: red
// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored
test('refuses a commit when a captured red claim stays green', () => {
  const { dir, ref } = fixture()
  const file = writeCapture(dir, dir, { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
  assert.ok(outOf(r).includes(file), `capture path missing: ${outOf(r)}`)
})

// CONTROL: green
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-keeps-capture
test('allows and deletes the capture when every claim holds', () => {
  const { dir, ref } = fixture()
  const file = writeCapture(dir, dir, { ref, message: TRUE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), false, 'capture should be deleted after a pass')
})

// GROUP: check-test-writer-replay-always-blocks
test('allows when no capture exists for this checkout', () => {
  const { dir } = fixture()
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
})

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-wrong-key
test('ignores a capture keyed to another checkout', () => {
  const { dir, ref } = fixture()
  writeCapture(dir, dir, { ref, message: FALSE_CLAIM })
  const wt = addWorktree(dir, 'other', 'other-branch')
  const r = runCheck(wt)
  assert.equal(r.status, 0, outOf(r))
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored
test('refuses when the capture records a capture error', () => {
  const { dir } = fixture()
  writeCapture(dir, dir, { error: 'no report found' })
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /capture failed/)
})

// GROUP: check-test-writer-replay-status-ignored
test('keeps the capture after a refusal', () => {
  const { dir, ref } = fixture()
  const file = writeCapture(dir, dir, { ref, message: FALSE_CLAIM })
  runCheck(dir)
  assert.equal(existsSync(file), true)
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored, check-test-writer-replay-ignores-review-gate-root
test('refuses when the capture sits under REVIEW_GATE_ROOT', () => {
  const { dir } = fixture()
  const root = mkdtempSync(path.join(tmpdir(), 'twr-root-'))
  made.push(root)
  writeCapture(root, dir, { error: 'no report found' })
  const r = runCheck(dir, cleanEnv({ REVIEW_GATE_ROOT: root }))
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /capture failed/)
})

/** Install `<hook>` as an executable running the check, point core.hooksPath at it. */
function installHook(dir, hook) {
  const hooks = mkdtempSync(path.join(tmpdir(), 'twr-hooks-'))
  made.push(hooks)
  const file = path.join(hooks, hook)
  writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${CHECK}"\n`)
  chmodSync(file, 0o755)
  git(dir, ['config', 'core.hooksPath', hooks])
}

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-env-not-scrubbed
test('run from a real pre-commit hook commits exactly the staged file', () => {
  const { dir, ref } = fixture()
  writeCapture(dir, dir, { ref, message: TRUE_CLAIM })
  installHook(dir, 'pre-commit')
  put(dir, 'x.txt', 'x\n')
  git(dir, ['add', 'x.txt'])
  const r = spawnSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'x'],
    {
      cwd: dir,
      encoding: 'utf8',
      env: cleanEnv(),
      timeout: TIMEOUT_MS,
    },
  )
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.equal(git(dir, ['show', '--name-only', '--format=', 'HEAD']).trim(), 'x.txt')
  assert.equal(git(dir, ['worktree', 'list']).trim().split('\n').length, 1)
})

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-env-not-scrubbed
test('run from a real pre-push hook pushes and leaves no scratch worktree', () => {
  const { dir, ref } = fixture()
  writeCapture(dir, dir, { ref, message: TRUE_CLAIM })
  const remote = mkdtempSync(path.join(tmpdir(), 'twr-remote-'))
  made.push(remote)
  git(remote, ['init', '-q', '--bare'])
  git(dir, ['remote', 'add', 'origin', remote])
  installHook(dir, 'pre-push')
  const r = spawnSync('git', ['push', '-q', 'origin', 'HEAD:refs/heads/main'], {
    cwd: dir,
    encoding: 'utf8',
    env: cleanEnv(),
    timeout: TIMEOUT_MS,
  })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.equal(
    git(remote, ['rev-parse', 'refs/heads/main']).trim(),
    git(dir, ['rev-parse', 'HEAD']).trim(),
  )
  assert.equal(git(dir, ['worktree', 'list']).trim().split('\n').length, 1)
})
