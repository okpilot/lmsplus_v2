// Tests for the SubagentStop hook test-writer-capture.mjs. Run: node --test .claude/hooks/test-writer-capture.test.mjs
// Each case builds a throwaway git repo as the hook's stdin `cwd`, runs the hook, and reads the capture
// file at captureFile(<repo>, <HEAD sha>) (a main checkout's state root is the repo itself).
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
import { captureFile, PLACEHOLDER_ERROR } from './test-writer-capture.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOOK = path.join(HERE, 'test-writer-capture.mjs')
const CHECK = path.join(HERE, 'check-test-writer-replay.mjs')
const made = []
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true })
})

/** Env without REVIEW_GATE_ROOT and GIT_*; no git identity anywhere (global/system config off, useConfigOnly). */
function bareEnv() {
  const env = { ...process.env }
  delete env.REVIEW_GATE_ROOT
  for (const k of Object.keys(env)) {
    if (k.startsWith('GIT_')) delete env[k]
  }
  const home = mkdtempSync(path.join(tmpdir(), 'twc-home-'))
  made.push(home)
  return {
    ...env,
    HOME: home,
    TMPDIR: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'user.useConfigOnly',
    GIT_CONFIG_VALUE_0: 'true',
  }
}

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    env: bareEnv(),
  })

function write(root, rel, text = 'x\n') {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

const ADD = 'export function add(a, b) {\n  return a + b\n}\n'
const ADD_TEST =
  "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { add } from './add.mjs'\ntest('adds', () => assert.equal(add(2, 3), 5))\n"

/** Temp git repo with one commit (the add module). */
function makeRepo() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'twc-repo-')))
  made.push(root)
  git(root, 'init', '-q')
  write(root, 'README.md')
  write(root, 'src/add.mjs', ADD)
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
  return root
}

function runHook(root, input, { raw } = {}) {
  return runNode('test-writer-capture.mjs', [HOOK], {
    cwd: root,
    input: raw ?? JSON.stringify(input),
    timeout: 60_000,
    env: bareEnv(),
  })
}

const headOf = (root) => git(root, 'rev-parse', 'HEAD').trim()
const readCapture = (root) => JSON.parse(readFileSync(captureFile(root, headOf(root)), 'utf8'))

function transcript(root, entries) {
  const f = path.join(root, '..', `transcript-${path.basename(root)}.jsonl`)
  writeFileSync(f, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n`)
  made.push(f)
  return f
}

const assistant = (...content) => ({ type: 'assistant', message: { role: 'assistant', content } })
const handback = (message) => ({ type: 'tool_use', name: 'SubagentHandback', input: { message } })
const base = (root) => ({ agent_type: 'test-writer', agent_id: 'a1', cwd: root })

test('captures the SubagentHandback message from agent_transcript_path', () => {
  const root = makeRepo()
  const want = 'Final.\n\nMUTATIONS: none in scope\n'
  const f = transcript(root, [
    assistant({ type: 'text', text: 'working' }, handback('MUTATIONS: stale earlier report')),
    assistant({ type: 'text', text: 'done' }, handback(want)),
  ])
  const r = runHook(root, {
    ...base(root),
    agent_transcript_path: f,
    last_assistant_message: 'plain text, no marker',
  })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(cap.message, want)
  assert.ok(!cap.error, `unexpected error: ${cap.error}`)
  assert.equal(cap.agent_id, 'a1')
})

test('falls back to last_assistant_message when the transcript has no hand-back', () => {
  const root = makeRepo()
  const f = transcript(root, [assistant({ type: 'text', text: 'no hand-back here' })])
  const want = 'Done, nothing else to say.\n'
  const r = runHook(root, { ...base(root), agent_transcript_path: f, last_assistant_message: want })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(cap.message, want)
  assert.ok(!cap.error, `unexpected error: ${cap.error}`)
})

test('captures any last message, with or without a MUTATIONS line', () => {
  const root = makeRepo()
  const want = 'Done, no report.'
  const r = runHook(root, { ...base(root), last_assistant_message: want })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(cap.message, want)
  assert.ok(!cap.error, `unexpected error: ${cap.error}`)
})

test('records an error and exits 0 when no message is found', () => {
  const root = makeRepo()
  const r = runHook(root, { ...base(root) })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(typeof cap.error, 'string')
  assert.ok(cap.error.length > 0)
  assert.notEqual(typeof cap.message, 'string')
})

test('records the capturing checkout branch', () => {
  const root = makeRepo()
  git(root, 'checkout', '-q', '-b', 'feat/x')
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(readCapture(root).branch, 'feat/x')
})

test('records a null branch when HEAD is detached', () => {
  const root = makeRepo()
  git(root, 'checkout', '-q', '--detach')
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.ok('branch' in cap, `branch key missing: ${JSON.stringify(cap)}`)
  assert.equal(cap.branch, null)
})

test('records a snapshot ref holding an untracked test file without touching HEAD, index or status', () => {
  const root = makeRepo()
  write(root, 'staged.txt', 's\n')
  git(root, 'add', 'staged.txt')
  write(root, 'src/a.test.mjs', ADD_TEST)
  const snap = () => ({
    head: git(root, 'rev-parse', 'HEAD').trim(),
    cached: git(root, 'diff', '--cached'),
    status: git(root, 'status', '--porcelain')
      .split('\n')
      .filter((l) => !l.includes('.claude/'))
      .join('\n'),
  })
  const before = snap()
  const r = runHook(root, { ...base(root), last_assistant_message: 'MUTATIONS: none in scope\n' })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(typeof cap.ref, 'string', `ref missing: ${JSON.stringify(cap)}`)
  assert.equal(git(root, 'show', `${cap.ref}:src/a.test.mjs`), ADD_TEST)
  assert.equal(git(root, 'show', `${cap.ref}:staged.txt`), 's\n')
  assert.equal(git(root, 'rev-parse', `${cap.ref}^`).trim(), before.head)
  assert.deepEqual(snap(), before)
})

test('ignores another agent_type', () => {
  const root = makeRepo()
  const r = runHook(root, {
    ...base(root),
    agent_type: 'semantic-reviewer',
    last_assistant_message: 'MUTATIONS: none in scope\n',
  })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(captureFile(root, headOf(root))), false)
})

test('exits 0 and records an error on unparseable stdin', () => {
  const root = makeRepo()
  const r = runHook(root, null, { raw: 'not json {' })
  assert.equal(r.status, 0, r.stderr)
  const cap = readCapture(root)
  assert.equal(typeof cap.error, 'string')
  assert.ok(cap.error.length > 0)
})

test('a captured false claim makes check-test-writer-replay refuse', () => {
  const root = makeRepo()
  git(root, 'update-ref', 'refs/remotes/origin/master', 'HEAD')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'branch work')
  write(root, 'src/add.test.mjs', ADD_TEST)
  const rows = [
    {
      test: 'src/add.test.mjs',
      target: 'src/add.mjs',
      find: 'a + b',
      replace: 'b + a',
      claim: 'red',
    },
  ]
  const msg = `Done.\n\nMUTATIONS: table\n\n\`\`\`json\n${JSON.stringify(rows)}\n\`\`\`\n`
  const hook = runHook(root, { ...base(root), last_assistant_message: msg })
  assert.equal(hook.status, 0, hook.stderr)
  const r = runNode('check-test-writer-replay.mjs', [CHECK], {
    cwd: root,
    timeout: 300_000,
    env: bareEnv(),
  })
  assert.equal(r.status, 1, `${r.stdout}\n${r.stderr}`)
  assert.match(`${r.stdout}\n${r.stderr}`, /^MISMATCH /m)
})

test('keys the capture file by the reviewed commit and records head', () => {
  const root = makeRepo()
  const head = headOf(root)
  const r = runHook(root, { ...base(root), last_assistant_message: 'MUTATIONS: none in scope\n' })
  assert.equal(r.status, 0, r.stderr)
  const file = path.join(root, '.claude', 'test-writer-reports', `${head}.json`)
  assert.equal(captureFile(root, head), file)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).head, head)
})

test('a second capture at the same head replaces the first', () => {
  const root = makeRepo()
  runHook(root, { ...base(root), last_assistant_message: 'MUTATIONS: none in scope\n' })
  const want = 'Second.\n\nMUTATIONS: none in scope\n'
  runHook(root, { ...base(root), last_assistant_message: want })
  assert.equal(readCapture(root).message, want)
})

test('a capture taken in a linked worktree lands in the main checkout state root keyed by that worktree head', () => {
  const root = makeRepo()
  const wt = path.join(mkdtempSync(path.join(tmpdir(), 'twc-wt-')), 'wt')
  made.push(path.dirname(wt))
  git(root, 'worktree', 'add', '-q', '--detach', wt)
  git(wt, 'commit', '-q', '--allow-empty', '-m', 'on top')
  const wtHead = headOf(wt)
  const r = runHook(wt, { ...base(wt), last_assistant_message: 'MUTATIONS: none in scope\n' })
  assert.equal(r.status, 0, r.stderr)
  const file = captureFile(root, wtHead)
  assert.equal(existsSync(file), true, `missing ${file}`)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).head, wtHead)
})

/** Seeds a capture file for `name` with the given record, mtime `ageMs` in the past (default one hour). */
function seedCapture(root, name, rec, ageMs = 3_600_000) {
  const dir = path.join(root, '.claude', 'test-writer-reports')
  mkdirSync(dir, { recursive: true })
  const f = path.join(dir, `${name}.json`)
  writeFileSync(f, JSON.stringify(rec))
  const t = new Date(Date.now() - ageMs)
  utimesSync(f, t, t)
  return f
}

/** Repo with commits c1 (init) < c2 < c3 (HEAD); returns the shas. */
function makeHistory() {
  const root = makeRepo()
  const c1 = headOf(root)
  git(root, 'commit', '-q', '--allow-empty', '-m', 'two')
  const c2 = headOf(root)
  git(root, 'commit', '-q', '--allow-empty', '-m', 'three')
  return { root, c1, c2, c3: headOf(root) }
}

/** A root commit unrelated to HEAD's history. */
const unrelatedCommit = (root) =>
  git(root, 'commit-tree', git(root, 'rev-parse', 'HEAD^{tree}').trim(), '-m', 'other').trim()

const rec = (head, over = {}) => ({ head, branch: null, message: 'old', ref: 'r', ...over })

// H1: a new capture supersedes older captures on its own history.
test('a new capture removes an older null-branch capture on its history with the same toplevel', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const old = seedCapture(root, c1, rec(c1, { toplevel: root }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(captureFile(root, headOf(root))), true)
  assert.equal(existsSync(old), false, 'older ancestor capture survived')
})

test('a new capture keeps a capture whose head is not an ancestor of the new head', () => {
  const { root } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const side = unrelatedCommit(root)
  const kept = seedCapture(root, side, rec(side, { toplevel: root }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a capture on another line of history was removed')
})

test('a new capture keeps a fresh placeholder on its history', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const kept = seedCapture(
    root,
    c1,
    { head: c1, branch: null, toplevel: root, error: PLACEHOLDER_ERROR },
    60_000,
  )
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a fresh placeholder was removed')
})

test('a new capture keeps an ancestor capture with a different toplevel and a null branch', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const kept = seedCapture(root, c1, rec(c1, { toplevel: '/elsewhere/checkout' }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a foreign-toplevel capture was removed')
})

test('a new capture keeps an ancestor capture with a different toplevel and a different branch', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '-b', 'feat/x')
  const kept = seedCapture(root, c1, rec(c1, { toplevel: '/elsewhere/checkout', branch: 'feat/y' }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a foreign-toplevel other-branch capture was removed')
})

test('a new capture removes an ancestor capture with a different toplevel and the same branch', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '-b', 'feat/x')
  const old = seedCapture(root, c1, rec(c1, { toplevel: '/elsewhere/checkout', branch: 'feat/x' }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(old), false, 'a same-branch capture survived')
})

test('an error-record capture leaves the older ancestor capture in place', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const old = seedCapture(root, c1, rec(c1, { toplevel: root }))
  const r = runHook(root, { ...base(root) })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(typeof readCapture(root).error, 'string')
  assert.equal(existsSync(old), true, 'error record swept the older capture')
})

// J1/L2: branch-to-branch comparison supersedes only within the same branch.
test('a new capture keeps an ancestor capture of a different branch in the same toplevel', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '-b', 'feat/y')
  const kept = seedCapture(root, c1, rec(c1, { toplevel: root, branch: 'x' }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a different-branch capture was removed')
})

test('a new detached capture keeps an ancestor capture that has a branch', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '--detach')
  const kept = seedCapture(root, c1, rec(c1, { toplevel: root, branch: 'x' }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a branch capture was removed by a detached capture')
})

test('a new capture on a branch keeps an ancestor null-branch capture of the same toplevel', () => {
  const { root, c1 } = makeHistory()
  git(root, 'checkout', '-q', '-b', 'feat/y')
  const kept = seedCapture(root, c1, rec(c1, { toplevel: root }))
  const r = runHook(root, { ...base(root), last_assistant_message: 'Done.\n' })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(kept), true, 'a null-branch capture was removed by a branch capture')
})
