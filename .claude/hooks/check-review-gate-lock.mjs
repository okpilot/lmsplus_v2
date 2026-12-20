// check-review-gate-lock.mjs — commit gate while the review-gate lock is set.
// While locked a commit passes only when the index is non-empty AND every staged path is exempt per
// `isExemptWhileLocked` (review-gate-exempt.js), the predicate review-gate.js applies to an edit.
// An empty index (`--amend -m`, `--allow-empty`) is refused. A rename lists BOTH sides
// (`--no-renames`). Residual: `--amend` WITH staged exempt paths passes and rewrites a reviewed
// commit; the hook cannot see the amend target.
// The gate sees only a commit that runs lefthook's `pre-commit`/`commit-msg` hooks from the committed configuration; a commit made without running them (`--no-verify`, `LEFTHOOK=0`/`LEFTHOOK_EXCLUDE`, or a command that creates commits without invoking hooks) or a change to the gate's own inputs in the working tree (the hook files, `lefthook.yml`/`lefthook-local.yml`, the lock file) is outside it. guard-bash.js refuses (Bash tool only) the listed spellings of `--no-verify`, `LEFTHOOK*`/`core.hooksPath` overrides and a lock delete (its header lists what is not covered, e.g. `rm "$L"`); the lock is cleared by `clear-review-gate-lock.mjs` after a push or by a plan-critic dispatch.
// Wired at BOTH `pre-commit` and `commit-msg` (lefthook.yml). The pre-commit copy is skipped
// when nothing is staged, so the commit-msg copy is what catches a message-only amend or an
// `--allow-empty` commit — that stage runs on every commit.
//
// The lock is set by a gate-round or conditional dispatch and cleared by a plan-critic dispatch
// (.claude/hooks/review-gate.js).
//
// Fails closed: an unresolvable git common dir, an unreadable exempt-path module or a failed
// `git diff --cached` refuses the commit rather than skipping the check.

import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const EXIT_ALLOW = 0

/** Print `msg` and exit 1. Every refusal goes through here. */
function refuse(msg) {
  process.stderr.write(
    `BLOCKED: ${msg}\n` +
      'Plan the fixup (validated findings, proposed fix per finding), then dispatch plan-critic.\n' +
      'The plan-critic dispatch clears the lock; /fullpush § Actions step 11 clears the lines of the pushed branch after a push.\n',
  )
  process.exit(1)
}

/** Staged paths (both sides of a rename), root-relative to the committing checkout. */
function stagedPaths() {
  try {
    return execFileSync('git', ['diff', '--cached', '--name-only', '-z', '--no-renames'], {
      encoding: 'utf8',
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .split('\0')
      .filter(Boolean)
  } catch (err) {
    return refuse(`git diff --cached failed, so the staged paths cannot be checked: ${err.message}`)
  }
}

/** The shared exempt-path predicate. */
function loadPredicate() {
  try {
    return createRequire(import.meta.url)('./review-gate-exempt.js').isExemptWhileLocked
  } catch (err) {
    return refuse(`exempt-path module unreadable: ${err.message}`)
  }
}

/** Main checkout root, via git's common dir so a worktree resolves the one shared lock. */
function mainCheckoutRoot() {
  const gitDir = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
  if (!gitDir) throw new Error('git printed no common dir')
  return path.dirname(gitDir)
}

let root
try {
  root = mainCheckoutRoot()
} catch (err) {
  refuse(
    `cannot resolve the git common dir, so the review-gate lock cannot be read: ${err.message}\n` +
      'Commit refused rather than skipped. Run inside the repository, or dispatch plan-critic and retry.',
  )
}

// review-gate.js honours REVIEW_GATE_ROOT, so the lock may sit under it: check both roots; a lock under either refuses.
const roots = [root]
// biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
const redirected = process.env.REVIEW_GATE_ROOT
if (redirected) roots.push(path.resolve(redirected))

if (!roots.some((r) => existsSync(path.join(r, '.claude', 'review-gate.lock')))) {
  process.exit(EXIT_ALLOW)
}

const isExempt = loadPredicate()
const staged = stagedPaths()
if (staged.length === 0) {
  refuse('a review round is open and the index is empty, so there is nothing exempt to commit.')
}
const offender = staged.find((p) => !isExempt(p))
if (offender !== undefined) {
  refuse(`a review round is open — the review-gate lock is set — and ${offender} is not exempt.`)
}

process.exit(EXIT_ALLOW)
// Check-id: CHK-GATE-05 — Blocks a commit while a review round is open
