// Tests for check-test-writer-replay.mjs. Run: node --test .claude/hooks/check-test-writer-replay.test.mjs
// Each case builds a throwaway git repo with a node:test suite and a capture file keyed to it, then
// runs the check with cwd = that repo. The real replay-mutation-rows.mjs does the grading.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { addWorktree, cleanup, makeRepo } from './review-gate.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'
import * as capture from './test-writer-capture.mjs'

const { captureFile } = capture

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

/**
 * Repo whose HEAD (`head`, the reviewed commit) holds the add module; its test is new in a snapshot
 * commit (parent HEAD). refs/remotes/origin/master sits on the init commit, below `head`.
 */
function fixture() {
  const dir = makeRepo()
  made.push(dir)
  git(dir, ['update-ref', 'refs/remotes/origin/master', 'HEAD'])
  put(dir, 'src/add.mjs', ADD)
  git(dir, ['add', 'src/add.mjs'])
  git(dir, ['commit', '-q', '-m', 'add'])
  put(dir, 'src/add.test.mjs', ADD_TEST)
  const idx = path.join(mkdtempSync(path.join(tmpdir(), 'twr-idx-')), 'index')
  made.push(path.dirname(idx))
  const env = cleanEnv({ GIT_INDEX_FILE: idx })
  git(dir, ['read-tree', 'HEAD'], env)
  git(dir, ['add', '-A'], env)
  const tree = git(dir, ['write-tree'], env).trim()
  const ref = git(dir, ['commit-tree', tree, '-p', 'HEAD', '-m', 'snapshot'], env).trim()
  const head = git(dir, ['rev-parse', 'HEAD']).trim()
  return { dir, ref, head }
}

const message = (replace) =>
  `Done.\n\nMUTATIONS: table\n\n\`\`\`json\n${JSON.stringify([
    { test: 'src/add.test.mjs', target: 'src/add.mjs', find: 'a + b', replace, claim: 'red' },
  ])}\n\`\`\`\n`

const TRUE_CLAIM = message('a - b')
const FALSE_CLAIM = message('b + a')

/** Capture keyed by the reviewed commit `head`, under `stateRoot` (the main checkout for a repo). */
function writeCapture(stateRoot, head, body) {
  const file = captureFile(stateRoot, head)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ head, agent_id: 'a1', ...body }))
  return file
}

const runCheck = (cwd, env = cleanEnv()) =>
  runNode('check-test-writer-replay.mjs', [CHECK], { cwd, timeout: TIMEOUT_MS, env })

const outOf = (r) => `${r.stdout}\n${r.stderr}`

// CONTROL: red
// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored
test('refuses a commit when a captured red claim stays green', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
  assert.ok(outOf(r).includes(file), `capture path missing: ${outOf(r)}`)
})

// CONTROL: green
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-keeps-capture
test('allows and deletes the capture when every claim holds', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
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

/** A commit that exists in `dir` but is not an ancestor of its HEAD (a sibling of HEAD). */
function sideCommit(dir) {
  return git(dir, ['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'side']).trim()
}

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-ancestor-check-dropped
test('ignores a capture whose reviewed commit is not an ancestor of HEAD', () => {
  const { dir, ref } = fixture()
  const file = writeCapture(dir, sideCommit(dir), { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), true, 'a skipped capture is kept')
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored, check-test-writer-replay-wrong-key
test('a linked-worktree commit on top of the reviewed commit enforces a capture taken in the main checkout', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  const wt = addWorktree(dir, 'other', 'other-branch')
  git(wt, ['commit', '-q', '--allow-empty', '-m', 'on top'])
  const r = runCheck(wt)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
  assert.equal(existsSync(file), true)
})

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-merged-not-skipped
test('ignores a capture whose commit is already on origin/master', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  git(dir, ['update-ref', 'refs/remotes/origin/master', head])
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), false, 'a merged capture is deleted')
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored
test('enforces a capture when origin/master does not resolve', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  git(dir, ['update-ref', '-d', 'refs/remotes/origin/master'])
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
})

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-ancestor-check-dropped
test('a capture whose head was rebased away is skipped', () => {
  const { dir, ref } = fixture()
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'reviewed'])
  const reviewed = git(dir, ['rev-parse', 'HEAD']).trim()
  const file = writeCapture(dir, reviewed, { ref, message: FALSE_CLAIM })
  git(dir, ['commit', '-q', '--amend', '--allow-empty', '-m', 'rewritten'])
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), true)
})

// GROUP: check-test-writer-replay-always-blocks
test('a capture with a fabricated head is skipped', () => {
  const { dir, ref } = fixture()
  const file = writeCapture(dir, 'a'.repeat(40), { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), true)
})

const unreadable = (head, why) =>
  `WARNING: test-writer report for ${head} was unreadable (${why}) \u2014 re-dispatch test-writer; claims unchecked`

// GROUP: check-test-writer-replay-error-record-kept
test('an unreadable report warns on stderr, deletes its record and passes', () => {
  const { dir, head } = fixture()
  const file = writeCapture(dir, head, { error: 'no report found' })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(unreadable(head, 'no report found')), outOf(r))
  assert.equal(existsSync(file), false, 'an unreadable record is deleted')
})

// W3: a placeholder record younger than 10 minutes is a capture still in progress.
const placeholder = () => {
  assert.equal(typeof capture.PLACEHOLDER_ERROR, 'string', 'PLACEHOLDER_ERROR export')
  return capture.PLACEHOLDER_ERROR
}

test('a fresh capture placeholder is kept and warned as in progress', () => {
  const { dir, head } = fixture()
  const file = writeCapture(dir, head, { error: placeholder() })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(`WARNING: capture ${file} in progress \u2014 skipped`), outOf(r))
  assert.equal(existsSync(file), true, 'a fresh placeholder is kept')
})

test('a placeholder older than 10 minutes warns unreadable and is deleted', () => {
  const { dir, head } = fixture()
  const file = writeCapture(dir, head, { error: placeholder() })
  const old = new Date(Date.now() - 20 * 60_000)
  utimesSync(file, old, old)
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(unreadable(head, placeholder())), outOf(r))
  assert.equal(existsSync(file), false, 'a stale placeholder is deleted')
})

// GROUP: check-test-writer-replay-status-ignored, check-test-writer-replay-always-passes
test('keeps the capture after a refusal', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /MISMATCH/)
  assert.equal(existsSync(file), true)
})

// GROUP: check-test-writer-replay-ignores-review-gate-root, check-test-writer-replay-error-record-kept
test('reads the capture under REVIEW_GATE_ROOT', () => {
  const { dir, head } = fixture()
  const root = mkdtempSync(path.join(tmpdir(), 'twr-root-'))
  made.push(root)
  const file = writeCapture(root, head, { error: 'no report found' })
  const r = runCheck(dir, cleanEnv({ REVIEW_GATE_ROOT: root }))
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(unreadable(head, 'no report found')), outOf(r))
  assert.equal(existsSync(file), false)
})

// G2: a capture records its branch; a different non-null current branch skips it.
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-branch-match-dropped, check-test-writer-replay-branch-match-inverted
test('a capture taken on another branch is skipped when HEAD is on a different branch', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM, branch: 'feat/a' })
  git(dir, ['checkout', '-q', '-b', 'feat/b'])
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'stacked on top'])
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(file), true, 'a skipped capture is kept')
  assert.doesNotMatch(r.stderr, /not in this branch/, r.stderr)
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored, check-test-writer-replay-branch-match-inverted
test('a capture taken on the same branch in another worktree is enforced', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM, branch: 'other-branch' })
  const wt = addWorktree(dir, 'other', 'other-branch')
  git(wt, ['commit', '-q', '--allow-empty', '-m', 'on top'])
  const r = runCheck(wt)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
  assert.equal(existsSync(file), true)
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored, check-test-writer-replay-detached-skipped
test('a detached current HEAD enforces a capture that recorded a branch', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: FALSE_CLAIM, branch: 'feat/a' })
  git(dir, ['checkout', '-q', '--detach'])
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'on top'])
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
})

// GROUP: check-test-writer-replay-always-passes, check-test-writer-replay-status-ignored, check-test-writer-replay-null-branch-skipped
test('a capture that recorded a null branch is enforced on a named branch', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: FALSE_CLAIM, branch: null })
  git(dir, ['checkout', '-q', '-b', 'feat/b'])
  git(dir, ['commit', '-q', '--allow-empty', '-m', 'on top'])
  const r = runCheck(dir)
  assert.equal(r.status, 1, outOf(r))
  assert.match(outOf(r), /^MISMATCH /m)
})

// N1: a git fault classifying a capture warns, keeps the capture and passes.
// GROUP: check-test-writer-replay-probe-fault-skipped, check-test-writer-replay-always-blocks, check-test-writer-replay-classify-fault-refuses
test('a capture whose head object is corrupt warns it cannot classify it, keeps it and passes', () => {
  const { dir, ref } = fixture()
  const bad = 'c'.repeat(40)
  const objDir = path.join(dir, '.git', 'objects', bad.slice(0, 2))
  mkdirSync(objDir, { recursive: true })
  writeFileSync(path.join(objDir, bad.slice(2)), 'garbage')
  const file = writeCapture(dir, bad, { ref, message: FALSE_CLAIM })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: cannot classify .+ \(.+\) \u2014 skipped$/m, outOf(r))
  assert.ok(r.stderr.includes(file), `file not named: ${outOf(r)}`)
  assert.equal(existsSync(file), true, 'a capture that cannot be classified is kept')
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

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-summary-dropped, check-test-writer-replay-summary-counts-zeroed, check-test-writer-replay-env-not-scrubbed
test('run from a real commit-msg hook commits exactly the staged file', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: TRUE_CLAIM })
  installHook(dir, 'commit-msg')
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
  assert.match(r.stderr, /1 graded, 0 ungraded/, r.stderr)
  assert.equal(git(dir, ['show', '--name-only', '--format=', 'HEAD']).trim(), 'x.txt')
  assert.equal(git(dir, ['worktree', 'list']).trim().split('\n').length, 1)
})

// GROUP: check-test-writer-replay-env-not-scrubbed
test('a replay run with GIT_INDEX_FILE aimed at the outer index leaves that index byte-identical', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: TRUE_CLAIM })
  put(dir, 'x.txt', 'x\n')
  git(dir, ['add', 'x.txt'])
  const index = path.join(dir, '.git', 'index')
  const sha = () => createHash('sha256').update(readFileSync(index)).digest('hex')
  const before = sha()
  const r = runCheck(dir, cleanEnv({ GIT_INDEX_FILE: index }))
  assert.equal(r.status, 0, outOf(r))
  assert.equal(git(dir, ['diff', '--cached', '--name-only']).trim(), 'x.txt')
  assert.equal(sha(), before, 'the outer index changed during the replay')
})

// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-summary-dropped, check-test-writer-replay-summary-counts-zeroed
test('run from a real pre-push hook pushes and leaves no scratch worktree', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: TRUE_CLAIM })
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
  assert.match(r.stderr, /1 graded, 0 ungraded/, r.stderr)
  assert.equal(
    git(remote, ['rev-parse', 'refs/heads/main']).trim(),
    git(dir, ['rev-parse', 'HEAD']).trim(),
  )
  assert.equal(git(dir, ['worktree', 'list']).trim().split('\n').length, 1)
})

// P2: a fault probing the current branch warns, keeps the capture and passes.
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-classify-fault-refuses, check-test-writer-replay-branch-probe-fault-detached
test('a symbolic-ref fault warns it cannot classify the capture, keeps it and passes', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM, branch: 'feat/a' })
  git(dir, ['checkout', '-q', '-b', 'feat/b'])
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  const shim = mkdtempSync(path.join(tmpdir(), 'twr-shim-'))
  made.push(shim)
  writeFileSync(
    path.join(shim, 'git'),
    `#!/bin/sh\nfor a in "$@"; do [ "$a" = symbolic-ref ] && exit 128; done\nexec "${realGit}" "$@"\n`,
  )
  chmodSync(path.join(shim, 'git'), 0o755)
  const env = cleanEnv()
  const r = runCheck(dir, { ...env, PATH: `${shim}${path.delimiter}${env.PATH}` })
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: cannot classify .+ \(.+\) \u2014 skipped$/m, outOf(r))
  assert.equal(existsSync(file), true, 'a capture that cannot be classified is kept')
})

// P1: an origin/master ref to a missing object warns, keeps the capture and passes.
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-classify-fault-refuses, check-test-writer-replay-merge-probe-commit-suffix
test('an origin/master ref to a missing object warns it cannot classify the capture, keeps it and passes', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: FALSE_CLAIM })
  const refFile = path.join(dir, '.git', 'refs', 'remotes', 'origin', 'master')
  mkdirSync(path.dirname(refFile), { recursive: true })
  writeFileSync(refFile, `${'c'.repeat(40)}\n`)
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: cannot classify .+ \(.+\) \u2014 skipped$/m, outOf(r))
  assert.equal(existsSync(file), true, 'a capture that cannot be classified is kept')
})

// W6 / I3: a record the checker cannot grade warns, is deleted and passes.
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-incomplete-record-replayed
test('an unparseable capture file warns naming the file, is deleted and passes', () => {
  const { dir, head } = fixture()
  const file = captureFile(dir, head)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, '{not json')
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: .*/m)
  assert.ok(r.stderr.includes(file), `file not named: ${outOf(r)}`)
  assert.equal(existsSync(file), false, 'an unparseable record is deleted')
})

for (const [name, body] of [
  ['an empty record', {}],
  ['a record with a message and no ref', { message: TRUE_CLAIM }],
  ['a record with a ref and no message', { ref: 'a'.repeat(40) }],
]) {
  // GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-incomplete-record-replayed
  test(`${name} warns naming the file, is deleted and passes`, () => {
    const { dir, head } = fixture()
    const file = writeCapture(dir, head, body)
    const r = runCheck(dir)
    assert.equal(r.status, 0, outOf(r))
    assert.ok(r.stderr.includes(file), `file not named: ${outOf(r)}`)
    assert.equal(existsSync(file), false)
  })
}

// W7: a report with no json rows passes with a warning and the record is deleted.
for (const [name, text] of [
  ['prose only', 'Done. Nothing to report.'],
  ['a MUTATIONS: none line', 'MUTATIONS: none in scope'],
  ['an empty json array', '```json\n[]\n```'],
]) {
  // GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-warnings-not-forwarded, check-test-writer-replay-summary-dropped, check-test-writer-replay-keeps-capture
  test(`a report with ${name} warns of no claims, prints the summary and deletes the record`, () => {
    const { dir, ref, head } = fixture()
    const file = writeCapture(dir, head, { ref, message: text })
    const r = runCheck(dir)
    assert.equal(r.status, 0, outOf(r))
    assert.ok(
      r.stderr.includes(
        `WARNING: test-writer made no mutation claims for ${head} — nothing replayed`,
      ),
      outOf(r),
    )
    assert.match(r.stderr, new RegExp(`test-writer replay ${head}: 0 graded, 0 ungraded`), outOf(r))
    assert.equal(existsSync(file), false)
  })
}

// I1: replay warnings and the summary reach stderr on exit 0.
// GROUP: check-test-writer-replay-always-blocks, check-test-writer-replay-warnings-not-forwarded, check-test-writer-replay-summary-dropped, check-test-writer-replay-summary-counts-zeroed, check-test-writer-replay-keeps-capture
test('an ungraded integration-test row passes with the replay warning and summary on stderr', () => {
  const { dir, ref, head } = fixture()
  const msg = `Done.\n\n\`\`\`json\n${JSON.stringify([
    {
      test: 'src/db.integration.test.ts',
      target: 'src/add.mjs',
      find: 'a + b',
      replace: 'a - b',
      claim: 'red',
    },
  ])}\n\`\`\`\n`
  const file = writeCapture(dir, head, { ref, message: msg })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: .*not replayable/m, outOf(r))
  assert.match(r.stderr, new RegExp(`test-writer replay ${head}: 0 graded, 1 ungraded`), outOf(r))
  assert.equal(existsSync(file), false)
})

// N1: only replay exit 1 (MISMATCH) and exit 2 (FAULT) refuse; a replay that does not finish is ungraded.
/** A copy of the checker beside a fake replay script, so the replay outcome is chosen by the test. */
function fakeReplayCheck(replaySource) {
  const hooks = mkdtempSync(path.join(tmpdir(), 'twr-fake-'))
  made.push(hooks)
  for (const f of ['check-test-writer-replay.mjs', 'test-writer-capture.mjs'])
    writeFileSync(path.join(hooks, f), readFileSync(path.join(HERE, f)))
  writeFileSync(path.join(hooks, 'replay-mutation-rows.mjs'), replaySource)
  return path.join(hooks, 'check-test-writer-replay.mjs')
}

const didNotFinish = (head) =>
  new RegExp(`^WARNING: replay for ${head} did not finish \\(.+\\) \u2014 ungraded$`, 'm')

for (const [name, source, env] of [
  ['exits with an unexpected code', 'process.exit(3)\n', {}],
  [
    'is killed by a signal',
    "process.kill(process.pid, 'SIGKILL')\nsetTimeout(() => {}, 60000)\n",
    {},
  ],
  ['times out', 'setTimeout(() => {}, 120000)\n', { CHECK_REPLAY_TIMEOUT_MS: '500' }],
]) {
  test(`a replay that ${name} warns it did not finish, keeps the capture and passes`, () => {
    const { dir, ref, head } = fixture()
    const file = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
    const r = spawnSync(process.execPath, [fakeReplayCheck(source)], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
      env: cleanEnv(env),
    })
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr} signal=${r.signal}`)
    assert.match(r.stderr, didNotFinish(head), r.stderr)
    assert.equal(existsSync(file), true, 'an ungraded capture is kept for the next commit')
  })
}

const SUMMARY_OUT = {
  1: 'SUMMARY ok=0 mismatch=1 fault=0 graded=1 ungraded=0',
  2: 'SUMMARY ok=0 mismatch=0 fault=1 graded=0 ungraded=0',
}

for (const code of [1, 2]) {
  test(`a replay that exits ${code} with a SUMMARY counting it still refuses and keeps the capture`, () => {
    const { dir, ref, head } = fixture()
    const file = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
    const src = `process.stdout.write(${JSON.stringify(`${SUMMARY_OUT[code]}\n`)})\nprocess.exit(${code})\n`
    const r = spawnSync(process.execPath, [fakeReplayCheck(src)], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
      env: cleanEnv(),
    })
    assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`)
    assert.equal(existsSync(file), true)
  })
}

// H2: exit 1/2 without a SUMMARY line, or with a zero count for that code, is a replay that did not finish.
for (const [name, out, code] of [
  ['exits 1 without a SUMMARY line', '', 1],
  ['exits 2 without a SUMMARY line', '', 2],
  ['exits 1 with SUMMARY mismatch=0', 'SUMMARY ok=1 mismatch=0 fault=0 graded=1 ungraded=0\n', 1],
  ['exits 2 with SUMMARY fault=0', 'SUMMARY ok=1 mismatch=0 fault=0 graded=1 ungraded=0\n', 2],
]) {
  test(`a replay that ${name} warns it did not finish, keeps the capture and passes`, () => {
    const { dir, ref, head } = fixture()
    const file = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
    const src = `process.stdout.write(${JSON.stringify(out)})\nprocess.exit(${code})\n`
    const r = spawnSync(process.execPath, [fakeReplayCheck(src)], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 60_000,
      env: cleanEnv(),
    })
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
    assert.match(r.stderr, didNotFinish(head), r.stderr)
    assert.equal(existsSync(file), true, 'an ungraded capture is kept for the next commit')
  })
}

// H4: a failing git probe for the repo location warns and allows.
test('a failing git rev-parse for the repo location warns and exits 0', () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'twr-norepo-'))
  made.push(outside)
  const r = runCheck(outside, cleanEnv({ GIT_CEILING_DIRECTORIES: path.dirname(outside) }))
  assert.equal(r.status, 0, outOf(r))
  assert.match(r.stderr, /^WARNING: /m, outOf(r))
})

// N4: a capture-side temp file is never replayed or deleted by the checker.
test('a .tmp- file in the reports dir is neither replayed nor deleted', () => {
  const { dir, ref, head } = fixture()
  const real = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
  const tmp = `${real}.tmp-123`
  writeFileSync(tmp, JSON.stringify({ head, ref, message: FALSE_CLAIM }))
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.equal(existsSync(tmp), true, 'the .tmp- file must be left alone')
})

// S1: the first stderr line of a replay that did not finish reaches the checker's warning.
// GROUP: check-test-writer-replay-stderr-not-forwarded
test('a replay that crashes forwards its first stderr line in the did-not-finish warning', () => {
  const { dir, ref, head } = fixture()
  writeCapture(dir, head, { ref, message: TRUE_CLAIM })
  const src =
    "process.stderr.write('WARNING: replay crashed (kaboom-7) \\u2014 ungraded\\nsecond line\\n')\nprocess.exit(3)\n"
  const r = spawnSync(process.execPath, [fakeReplayCheck(src)], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
    env: cleanEnv(),
  })
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`)
  assert.match(r.stderr, didNotFinish(head), r.stderr)
  assert.match(r.stderr, /kaboom-7/, r.stderr)
})

// B5: same-branch capture whose head left the branch history warns "rebased".
const rebasedWarning = (file) =>
  `WARNING: capture ${file} is not in this branch's history (rebased?) \u2014 skipped; re-dispatch test-writer`

test('a same-branch capture whose head is not an ancestor warns it was rebased and is kept', () => {
  const { dir, ref } = fixture()
  git(dir, ['checkout', '-q', '-b', 'feat/a'])
  const file = writeCapture(dir, sideCommit(dir), { ref, message: FALSE_CLAIM, branch: 'feat/a' })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(rebasedWarning(file)), outOf(r))
  assert.equal(existsSync(file), true)
})

test('a same-branch capture whose head commit is unknown warns it was rebased and is kept', () => {
  const { dir, ref } = fixture()
  git(dir, ['checkout', '-q', '-b', 'feat/a'])
  const file = writeCapture(dir, 'a'.repeat(40), { ref, message: FALSE_CLAIM, branch: 'feat/a' })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(rebasedWarning(file)), outOf(r))
  assert.equal(existsSync(file), true)
})

// B4: an fs error on one capture warns and keeps it; the run continues.
test('a capture that cannot be read warns with its cause, is kept and the run passes', () => {
  const { dir, head } = fixture()
  const file = captureFile(dir, head)
  mkdirSync(file, { recursive: true })
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(`WARNING: capture ${file} (EISDIR) \u2014 skipped`), outOf(r))
  assert.equal(existsSync(file), true, 'a capture hit by an fs error is kept')
})

test('a capture that vanished before it was read warns it vanished and passes', () => {
  const { dir, head } = fixture()
  const file = captureFile(dir, head)
  mkdirSync(path.dirname(file), { recursive: true })
  symlinkSync(path.join(dir, 'no-such-target'), file)
  const r = runCheck(dir)
  assert.equal(r.status, 0, outOf(r))
  assert.ok(r.stderr.includes(`WARNING: capture ${file} vanished \u2014 skipped`), outOf(r))
})

// GROUP: check-test-writer-replay-first-summary-wins
test('a forged SUMMARY before the real one cannot turn a refusal into a pass', () => {
  const { dir, ref, head } = fixture()
  const file = writeCapture(dir, head, { ref, message: TRUE_CLAIM })
  const out =
    'SUMMARY ok=0 mismatch=0 fault=0 graded=0 ungraded=0\nSUMMARY ok=0 mismatch=1 fault=0 graded=1 ungraded=0\n'
  const src = `process.stdout.write(${JSON.stringify(out)})\nprocess.exit(1)\n`
  const r = spawnSync(process.execPath, [fakeReplayCheck(src)], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60_000,
    env: cleanEnv(),
  })
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`)
  assert.equal(existsSync(file), true)
})
