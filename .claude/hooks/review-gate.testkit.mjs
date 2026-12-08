// Shared fixtures for the review-gate suite (review-gate.test.mjs).
// Not a suite itself, no ci.yml step of its own; pattern: guard-agent-brief.testkit.mjs.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'
export const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'review-gate.js')

const FIXTURE_PIPELINE = JSON.stringify({
  agents: {
    'semantic-reviewer': { role: 'gate-round' },
    'red-team': { role: 'conditional' },
    'plan-critic': { role: 'pre-execution' },
    'test-author': { role: 'tests-first' },
  },
})

/** Temp dir holding a fixture pipeline.json. Resolved: git prints the common dir resolved (macOS /var -> /private/var). */
export function makeDir() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'review-gate-test-')))
  mkdirSync(path.join(dir, '.claude'))
  writeFileSync(path.join(dir, '.claude', 'pipeline.json'), FIXTURE_PIPELINE, 'utf8')
  return dir
}

/** `git` in the temp repo `dir`, with a throwaway identity. */
export const gitIn = (dir, ...args) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    stdio: 'ignore',
  })

/** Temp git repo with one commit, holding a fixture pipeline.json. */
export function makeRepo() {
  const dir = makeDir()
  gitIn(dir, 'init', '-q')
  gitIn(dir, 'commit', '-q', '--allow-empty', '-m', 'init')
  return dir
}

const lockPath = (dir) => path.join(dir, '.claude', 'review-gate.lock')

/** Set the lock. */
export const arm = (dir) => writeFileSync(lockPath(dir), '')

export const isArmed = (dir) => existsSync(lockPath(dir))

/** Remove the temp dir. */
export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true })
}

export const TIMEOUT_MS = 5_000

/**
 * Spawn the hook with the given stdin, running in cwd so the hook finds the gate state.
 *
 * runNode throws NO VERDICT on a signal, a timeout or a failed spawn — `status: null` otherwise
 * reaches `assert.equal(r.status, 2)` and reports a kill as a wrong exit code.
 */
export function runHook(stdin, cwd) {
  const env = { ...process.env, REVIEW_GATE_ROOT: cwd }
  return runNode('review-gate.js', [HOOK], { input: stdin, cwd, timeout: TIMEOUT_MS, env })
}

/** Hook stdin payload for an Edit/Write of filePath. */
export function payload(filePath) {
  return JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: filePath } })
}

/** Hook stdin payload for a NotebookEdit of notebookPath. */
export function notebookPayload(notebookPath) {
  return JSON.stringify({
    tool_name: 'NotebookEdit',
    tool_input: { notebook_path: notebookPath },
  })
}

/** Run a PostToolUse Agent event for `subagentType` (none when omitted). */
export function dispatch(dir, subagentType) {
  const toolInput = subagentType ? { subagent_type: subagentType } : {}
  return runHook(JSON.stringify({ tool_name: 'Agent', tool_input: toolInput }), dir)
}

/** Edit of a production file inside the repo. */
export const prodEdit = (dir) =>
  runHook(payload(path.join(dir, 'apps', 'web', 'lib', 'foo.ts')), dir)

/** Add a worktree `name` under .claude/worktrees/ on a new branch; returns its path. */
export function addWorktree(dir, name, branch) {
  const wt = path.join(dir, '.claude', 'worktrees', name)
  gitIn(dir, 'worktree', 'add', '-q', '-b', branch, wt)
  return wt
}

/**
 * Hook copy inside a non-git temp dir, spawned WITHOUT REVIEW_GATE_ROOT, so git cannot resolve the
 * root. `gitShim` (sh script body) replaces `git` on PATH: omit for plain "not a repository".
 * `exempt: false` omits review-gate-exempt.js from the copy.
 */
export function runUnresolvable(dir, stdin, { gitShim, timeout = TIMEOUT_MS, exempt = true } = {}) {
  mkdirSync(path.join(dir, '.claude', 'hooks'), { recursive: true })
  const copy = path.join(dir, '.claude', 'hooks', 'review-gate.js')
  copyFileSync(HOOK, copy)
  if (exempt) {
    copyFileSync(
      path.join(path.dirname(HOOK), 'review-gate-exempt.js'),
      path.join(dir, '.claude', 'hooks', 'review-gate-exempt.js'),
    )
  }
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) }
  for (const k of ['REVIEW_GATE_ROOT', 'GIT_DIR', 'GIT_COMMON_DIR', 'GIT_WORK_TREE']) delete env[k]
  if (gitShim) {
    const bin = path.join(dir, 'shim-bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(path.join(bin, 'git'), `#!/bin/sh\n${gitShim}\n`)
    chmodSync(path.join(bin, 'git'), 0o755)
    env.PATH = `${bin}${path.delimiter}${env.PATH}`
  }
  return runNode('review-gate.js', [copy], { input: stdin, cwd: dir, timeout, env })
}
