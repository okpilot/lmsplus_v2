#!/usr/bin/env node
// review-gate.js — after a review round, blocks production Edit/Write until plan-critic is dispatched.
//
// Wired twice in .claude/settings.json:
//   PostToolUse Agent     a gate-round/conditional dispatch sets the lock; a plan-critic dispatch clears it. Exits 0, or 2 when the lock root cannot be resolved.
//   PreToolUse Edit|Write|NotebookEdit blocks (exit 2) a non-exempt path while the lock is set.
//
// Lock: .claude/review-gate.lock (gitignored). Present = set, for every session and branch. Each arming dispatch appends one line `<branch>\t<epoch ms>`; the branch is read from the brief (`?` when absent). The clear script takes the newest line per branch.
// /fullpush § Actions step 11 runs clear-review-gate-lock.mjs after the push succeeds (.claude/skills/review-gate/agent-workflow.md § Pre-Push Review Gate).
// Any session's plan-critic dispatch removes the whole file; otherwise clear-review-gate-lock.mjs removes the pushed branch's lines after a push.
// Blocks non-exempt paths under the project folder, including every `.claude/worktrees/*` checkout.
// A failed lock write is logged to stderr and leaves the lock unset.
// git failure or timeout: no lock is written; a non-exempt Edit/Write under the hook's checkout (worktrees included) is refused.
// Paths are compared as spelled: files outside the project folder, and a path reaching the project
// through a symlink, are not gated here.
// Early warning only: a Bash, MCP terminal, Monitor or editor write never reaches this matcher. The enforcing gate is lefthook `review-gate-lock` (check-review-gate-lock.mjs).
// BLOCKED: wiring (`settings.json`, `pipeline.json`, `gate-briefs.json`, guard sources). STAYS WRITABLE: see `isExemptWhileLocked` in review-gate-exempt.js, shared with the commit gate.
// Roles come from .claude/pipeline.json `agents.<type>.role`.

const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const GIT_TIMEOUT_MS = 10_000
const EXIT_UNRESOLVED = 2
const EXIT_REFUSED = 2
let rootFailure = ''

/** Main checkout root, found through git's common dir so a worktree copy of this hook resolves it too. Null on git failure or timeout. */
function mainCheckoutRoot() {
  try {
    const gitDir = execFileSync(
      'git',
      ['-C', __dirname, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIMEOUT_MS },
    ).trim()
    if (!gitDir) {
      rootFailure = 'git printed no common dir'
      return null
    }
    return path.dirname(gitDir)
  } catch (err) {
    rootFailure =
      err?.code === 'ETIMEDOUT'
        ? `timeout after ${GIT_TIMEOUT_MS} ms`
        : String(err?.message ?? err).split('\n')[0]
    return null
  }
}

let cachedRoot
/** Lock root, resolved once; null when unresolvable. `REVIEW_GATE_ROOT` points the test suite at a fixture pipeline.json. Resolved: git prints `/` on Windows. */
function getRoot() {
  if (cachedRoot !== undefined) return cachedRoot
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
  const root = process.env.REVIEW_GATE_ROOT || mainCheckoutRoot()
  cachedRoot = root ? path.resolve(root) : null
  return cachedRoot
}

/** The lock root, or exit `exitCode` (nothing written) when git cannot resolve it. */
function requireRoot(consequence, exitCode) {
  const root = getRoot()
  if (root) return root
  fs.writeSync(
    2,
    `[review-gate] cannot resolve the lock root (git failed: ${rootFailure}) — ${consequence}\n`,
  )
  process.exit(exitCode)
}

const ARMING_ROLES = new Set(['gate-round', 'conditional'])

/** The checkout holding `filePath`: its worktree under .claude/worktrees/, else the main tree. */
function checkoutRoot(filePath, root) {
  const worktrees = path.resolve(root, '.claude', 'worktrees') + path.sep
  if (!filePath.startsWith(worktrees)) return root
  return worktrees + filePath.slice(worktrees.length).split(path.sep)[0]
}

/** True when pipeline.json under `root` gives `subagentType` an arming role. */
function isArmingRole(subagentType, root) {
  const pipeline = JSON.parse(fs.readFileSync(path.join(root, '.claude', 'pipeline.json'), 'utf8'))
  return ARMING_ROLES.has(pipeline.agents?.[subagentType]?.role)
}

/** The branch a gate brief names (`branch <name>. Run ` in every arming template of gate-briefs.json); `?` when none. */
function briefBranch(prompt) {
  const m = typeof prompt === 'string' ? /\bbranch ([A-Za-z0-9._/-]+)\. Run /.exec(prompt) : null
  return m ? m[1] : '?'
}

/** Apply an accepted Agent dispatch to the lock. */
function onAgent(subagentType, prompt) {
  const root = requireRoot('lock unchanged', EXIT_UNRESOLVED)
  const LOCK = path.join(root, '.claude', 'review-gate.lock')
  if (subagentType === 'plan-critic') {
    fs.rmSync(LOCK, { force: true })
    return
  }
  if (!isArmingRole(subagentType, root)) return
  fs.appendFileSync(LOCK, `${briefBranch(prompt)}\t${Date.now()}\n`)
}

/** Exit 2 with `reason`. */
function block(reason) {
  process.stderr.write(
    `BLOCKED: ${reason}\nPlan the fixup (validated findings, proposed fix per finding), then dispatch plan-critic.\n`,
  )
  process.exit(2)
}

/** Git cannot resolve the lock root: exit 0 for a path outside the hook's checkout or lock-exempt, else refuse. The hook's own checkout decides scope only. */
function scopeWithoutRoot(rawPath) {
  const hookCheckout = path.join(__dirname, '..', '..')
  if (typeof rawPath !== 'string' || !rawPath) refuseWithoutRoot()
  const filePath = path.resolve(rawPath)
  if (!filePath.startsWith(hookCheckout + path.sep)) process.exit(0)
  let isExemptWhileLocked
  try {
    ;({ isExemptWhileLocked } = require('./review-gate-exempt.js'))
  } catch {
    refuseWithoutRoot()
  }
  const hookRel = path
    .relative(checkoutRoot(filePath, hookCheckout), filePath)
    .split(path.sep)
    .join('/')
  if (isExemptWhileLocked(hookRel)) process.exit(0)
  return refuseWithoutRoot()
}

function refuseWithoutRoot() {
  return requireRoot('refusing. Fix git.', EXIT_REFUSED)
}

/** Edit/Write check for `filePath`. */
function onEdit(rawPath) {
  const REPO_ROOT = getRoot() ?? scopeWithoutRoot(rawPath)
  const LOCK = path.join(REPO_ROOT, '.claude', 'review-gate.lock')
  if (!fs.existsSync(LOCK)) process.exit(0)

  if (typeof rawPath !== 'string' || !rawPath) {
    block('write with no recognised path field, after a review round.')
  }

  let isExemptWhileLocked
  try {
    ;({ isExemptWhileLocked } = require('./review-gate-exempt.js'))
  } catch {
    block('exempt-path module unreadable')
  }

  // Collapse `..` segments so an exempt substring cannot mask a production target.
  const filePath = path.resolve(rawPath)

  if (!filePath.startsWith(REPO_ROOT + path.sep)) process.exit(0)
  const rel = path.relative(checkoutRoot(filePath, REPO_ROOT), filePath).split(path.sep).join('/')
  if (isExemptWhileLocked(rel)) process.exit(0)

  block('production edit after a review round.')
}

let input = ''
process.stdin.setEncoding('utf8')
// A stream error would otherwise exit 1 (undocumented for PreToolUse hooks) with no
// stderr signal — make the fail-open explicit and observable instead.
process.stdin.on('error', (err) => {
  process.stderr.write(`[review-gate] stdin error — allowing: ${err.message}\n`, () =>
    process.exit(0),
  )
})
process.stdin.on('data', (chunk) => {
  input += chunk
})
process.stdin.on('end', () => {
  let parsed
  try {
    parsed = JSON.parse(input)
  } catch {
    process.exit(0) // Can't parse input, allow
  }
  if (parsed?.tool_name === 'Agent') {
    try {
      onAgent(parsed.tool_input?.subagent_type, parsed.tool_input?.prompt)
    } catch (err) {
      process.stderr.write(`[review-gate] state update failed: ${err.message}\n`)
    }
    process.exit(0)
  }
  onEdit(parsed?.tool_input?.file_path || parsed?.tool_input?.notebook_path || '')
})
// Check-id: CHK-GATE-04 — Blocks edits while a review round is open
