// Test for the SessionStart main-checkout hook. Run:
//   node --test .claude/hooks/session-start-checkout.test.mjs
// Fixture: a bare repo as `origin`, a clone as the main checkout, optional linked work tree.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const HOOKS_DIR = path.dirname(fileURLToPath(import.meta.url))
const HOOK = path.join(HOOKS_DIR, 'session-start-checkout.js')
const SETTINGS = path.join(HOOKS_DIR, '..', 'settings.json')
const dirs = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
}
for (const k of [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_COMMON_DIR',
  'GIT_INDEX_FILE',
  'GIT_TERMINAL_PROMPT',
])
  delete GIT_ENV[k]
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: GIT_ENV, encoding: 'utf8', stdio: 'pipe' })
}
function commit(cwd, name) {
  writeFileSync(path.join(cwd, name), name)
  git(cwd, 'add', name)
  git(cwd, 'commit', '-q', '-m', name)
}

function makeFixture() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'session-start-')))
  dirs.push(root)
  const origin = path.join(root, 'origin.git')
  const main = path.join(root, 'main')
  const other = path.join(root, 'other')
  git(root, 'init', '-q', '--bare', '-b', 'master', origin)
  git(root, 'clone', '-q', origin, main)
  git(main, 'checkout', '-q', '-b', 'master')
  commit(main, 'a')
  git(main, 'push', '-q', 'origin', 'master')
  git(root, 'clone', '-q', origin, other)
  return { root, origin, main, other }
}

function runHook(sessionRoot, extraEnv = {}) {
  const r = spawnSync('node', [HOOK], {
    env: { ...GIT_ENV, SESSION_START_ROOT: sessionRoot, ...extraEnv },
    encoding: 'utf8',
    input: '{}',
  })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr }
}

// CONTROL: green
// GROUP: session-start-checkout-always-blocks
test('AC1: stays silent with exit 0 when main is on master and equal to origin/master', () => {
  const f = makeFixture()
  const r = runHook(f.main)
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})

// CONTROL: red
// GROUP: session-start-checkout-always-passes, session-start-branch-check-disabled
test('AC2: warns with JSON when the main checkout is on another branch', () => {
  const f = makeFixture()
  git(f.main, 'checkout', '-q', '-b', 'lab/some-branch')
  const r = runHook(f.main)
  assert.equal(r.status, 0)
  const out = JSON.parse(r.stdout)
  assert.match(out.systemMessage, /lab\/some-branch/)
  assert.match(out.systemMessage, /not master/)
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart')
  assert.equal(out.hookSpecificOutput.additionalContext, out.systemMessage)
})

// GROUP: session-start-checkout-always-passes, session-start-branch-check-disabled
test('AC3: warns "detached HEAD" when the main checkout is detached', () => {
  const f = makeFixture()
  git(f.main, 'checkout', '-q', '--detach')
  const r = runHook(f.main)
  assert.equal(r.status, 0)
  assert.match(JSON.parse(r.stdout).systemMessage, /detached HEAD/)
})

// GROUP: session-start-checkout-always-passes, session-start-behind-check-disabled
test('AC4: warns "2 commits behind" when master is 2 commits behind origin/master', () => {
  const f = makeFixture()
  commit(f.other, 'b')
  commit(f.other, 'c')
  git(f.other, 'push', '-q', 'origin', 'master')
  const r = runHook(f.main)
  assert.equal(r.status, 0)
  assert.match(JSON.parse(r.stdout).systemMessage, /2 commits behind/)
})

// GROUP: session-start-checkout-always-passes, session-start-fetch-failure-swallowed
test('AC5: warns "Not verified" when origin is unreachable', () => {
  const f = makeFixture()
  git(f.main, 'remote', 'set-url', 'origin', path.join(f.root, 'missing.git'))
  const r = runHook(f.main)
  assert.equal(r.status, 0)
  assert.match(JSON.parse(r.stdout).systemMessage, /Not verified/)
})

// GROUP: session-start-checkout-always-blocks, session-start-checks-session-dir
test('AC6: checks the main checkout, not the linked work tree it runs from', () => {
  const f = makeFixture()
  const wt = path.join(f.root, 'wt')
  git(f.main, 'worktree', 'add', '-q', '-b', 'feature/x', wt)
  const r = runHook(wt)
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})

test('AC7: settings.json has exactly one SessionStart command running session-start-checkout.js with matcher startup|resume|clear', () => {
  const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'))
  const entries = settings.hooks?.SessionStart ?? []
  const cmds = entries.flatMap((e) =>
    (e.hooks ?? [])
      .filter((h) => h.type === 'command')
      .map((h) => ({ matcher: e.matcher, command: h.command })),
  )
  const mine = cmds.filter((c) => c.command.includes('session-start-checkout.js'))
  assert.equal(mine.length, 1)
  assert.equal(mine[0].matcher, 'startup|resume|clear')
})

// Shim `git` first on PATH: logs GIT_TERMINAL_PROMPT per call, optionally fails one subcommand.
function makeShim(root, { failSubcommand } = {}) {
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  const bin = path.join(root, 'shim-bin')
  const log = path.join(root, 'shim.log')
  mkdirSync(bin)
  writeFileSync(log, '')
  const failLine = failSubcommand
    ? `for a in "$@"; do if [ "$a" = "${failSubcommand}" ]; then exit 1; fi; done\n`
    : ''
  const script = `#!/bin/sh\necho "\${GIT_TERMINAL_PROMPT-unset}" >> "${log}"\n${failLine}exec "${realGit}" "$@"\n`
  writeFileSync(path.join(bin, 'git'), script)
  chmodSync(path.join(bin, 'git'), 0o755)
  return { PATH: `${bin}${path.delimiter}${process.env.PATH}`, log }
}

// GROUP: session-start-failure-path-silent, session-start-checkout-always-passes
test('AC8: warns "Not verified" naming "worktree list" when the session root is not a git repo', () => {
  const f = makeFixture()
  const plain = path.join(f.root, 'plain')
  mkdirSync(plain)
  const r = runHook(plain, { GIT_CEILING_DIRECTORIES: path.dirname(f.root) })
  assert.equal(r.status, 0)
  const msg = JSON.parse(r.stdout).systemMessage
  assert.match(msg, /Not verified/)
  assert.match(msg, /worktree list/)
})

// GROUP: session-start-fetch-head-written
test('AC9: leaves the main checkout FETCH_HEAD unchanged after a clean run', () => {
  const f = makeFixture()
  const fetchHead = path.join(f.main, '.git', 'FETCH_HEAD')
  writeFileSync(fetchHead, 'marker-before-hook\n')
  runHook(f.main)
  assert.equal(readFileSync(fetchHead, 'utf8'), 'marker-before-hook\n')
})

// GROUP: session-start-git-env-dropped
test('AC10: every git call runs with GIT_TERMINAL_PROMPT=0', () => {
  const f = makeFixture()
  const shim = makeShim(f.root)
  const r = runHook(f.main, { PATH: shim.PATH })
  assert.equal(r.status, 0)
  const values = readFileSync(shim.log, 'utf8').split('\n').filter(Boolean)
  assert.ok(values.length > 0)
  assert.deepEqual([...new Set(values)], ['0'])
})

// GROUP: session-start-failure-path-silent, session-start-checkout-always-passes
test('AC11: warns "Not verified" naming "rev-list" when rev-list fails on a master checkout', () => {
  const f = makeFixture()
  const shim = makeShim(f.root, { failSubcommand: 'rev-list' })
  const r = runHook(f.main, { PATH: shim.PATH })
  assert.equal(r.status, 0)
  const msg = JSON.parse(r.stdout).systemMessage
  assert.match(msg, /Not verified/)
  assert.match(
    msg,
    /Could not run git [^.]*rev-list[^.]*\. Not verified: main checkout is on an up-to-date master\./,
  )
})
