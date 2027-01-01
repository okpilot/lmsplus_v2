// review-gate-exempt.js — the paths that stay writable AND committable while the review-gate lock
// is set. One predicate for both halves of the gate: review-gate.js (PreToolUse edit) and
// check-review-gate-lock.mjs (commit). Pure: no fs, no env, no git.
//
// Policy files under .claude/, the DENY files and each path in the DENY_DIRS folders are not exempt; a new hook file is protected by default.
//
// EXEMPT: a `.md` in any directory, a basename ending `.test.{ts,tsx,mjs,sh}`,
// `.claude/{rules,skills,commands,agents}/`, `docs/` (not `docs/security.md` and `docs/database.md`), `apps/web/e2e/`
// and a `.testkit.mjs` under the checkout's own `.claude/hooks/`.

const EXEMPT_DIRS = [
  '.claude/rules/',
  '.claude/skills/',
  '.claude/commands/',
  '.claude/agents/',
  'docs/',
  'apps/web/e2e/',
]
const EXEMPT_SUFFIXES = ['.md']
const HOOKS_DIR = '.claude/hooks/'
const HOOKS_SUFFIX = '.testkit.mjs'
const TEST_FILE = /\.test\.(?:ts|tsx|mjs|sh)$/
// DENY (files) and DENY_DIRS (folders) win over each exemption.
// The two folders and the two docs hold the rules and the exceptions that the security auditor reads.
const DENY = [
  '.claude/pipeline.test.mjs',
  '.claude/controls.test.mjs',
  '.claude/agents/security-auditor.md',
  'docs/security.md',
  'docs/database.md',
]
const DENY_DIRS = ['.claude/skills/supabase-rls/', '.claude/skills/security/']

/** True for a posix path relative to a checkout root, with no `..` segment, that is exempt while locked. */
function isExemptWhileLocked(relPath) {
  if (typeof relPath !== 'string' || relPath === '') return false
  if (relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) return false
  const segments = relPath.split('/')
  if (segments.includes('..')) return false
  if (DENY.includes(relPath)) return false
  if (DENY_DIRS.some((denied) => relPath.startsWith(denied))) return false
  if (TEST_FILE.test(segments[segments.length - 1])) return true
  if (EXEMPT_DIRS.some((dir) => relPath.startsWith(dir))) return true
  if (EXEMPT_SUFFIXES.some((s) => relPath.endsWith(s))) return true
  return relPath.startsWith(HOOKS_DIR) && relPath.endsWith(HOOKS_SUFFIX)
}

module.exports = { isExemptWhileLocked }
