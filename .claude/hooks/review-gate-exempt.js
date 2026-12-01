// review-gate-exempt.js — the paths that stay writable AND committable while the review-gate lock
// is set. One predicate for both halves of the gate: review-gate.js (PreToolUse edit) and
// check-review-gate-lock.mjs (commit). Pure: no fs, no env, no git.
//
// `.claude` is NOT exempt wholesale: that let a locked session rewrite review-gate.js,
// settings.json, pipeline.json and gate-briefs.json — the policy being enforced. The four
// directories gate agents legitimately write are listed instead, so a NEW hook file is protected
// by default rather than by remembering to add it.
//
// EXEMPT: a `.md` in any directory, any basename carrying `.test.` (guard tests included),
// `.claude/{rules,skills,commands,agents}/`, `docs/`, `apps/web/e2e/`, a `.coderabbit.yaml` and the baselines
// `.claude/{limits,prose-paths,md-allowlist}.json` at the checkout root (ratchet files a pre-commit guard
// makes a test or doc edit re-record), and a `.testkit.mjs` or `.mutations.json` under the checkout's own `.claude/hooks/`.
// The two hooks suffixes are test-writer's artefacts BESIDE A GUARD: unscoped, a production file
// renamed to either would pass. Neither contains `.test.`, so the basename check does not reach them.

const EXEMPT_DIRS = [
  '.claude/rules/',
  '.claude/skills/',
  '.claude/commands/',
  '.claude/agents/',
  'docs/',
  'apps/web/e2e/',
]
const EXEMPT_FILES = [
  '.coderabbit.yaml',
  '.claude/limits.json',
  '.claude/prose-paths.json',
  '.claude/md-allowlist.json',
]
const EXEMPT_SUFFIXES = ['.md']
const HOOKS_DIR = '.claude/hooks/'
const HOOKS_SUFFIXES = ['.testkit.mjs', '.mutations.json']

/** True for a posix path relative to a checkout root, with no `..` segment, that is exempt while locked. */
function isExemptWhileLocked(relPath) {
  if (typeof relPath !== 'string' || relPath === '') return false
  if (relPath.startsWith('/') || /^[A-Za-z]:/.test(relPath)) return false
  const segments = relPath.split('/')
  if (segments.includes('..')) return false
  if (EXEMPT_FILES.includes(relPath)) return true
  if (segments[segments.length - 1].includes('.test.')) return true
  if (EXEMPT_DIRS.some((dir) => relPath.startsWith(dir))) return true
  if (EXEMPT_SUFFIXES.some((s) => relPath.endsWith(s))) return true
  return relPath.startsWith(HOOKS_DIR) && HOOKS_SUFFIXES.some((s) => relPath.endsWith(s))
}

module.exports = { isExemptWhileLocked }
