// Pure table test for the shared exempt-path predicate. Run:
//   node --test .claude/hooks/review-gate-exempt.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const { isExemptWhileLocked } = createRequire(import.meta.url)('./review-gate-exempt.js')

const EXEMPT = [
  'docs/x.md',
  'README.md',
  'a/b/c.md',
  '.spec-workflow/specs/s/tasks.md',
  'src/foo.test.ts',
  'apps/web/lib/foo.test.tsx',
  '.claude/hooks/review-gate-exempt.test.mjs',
  '.claude/hooks/run-security-auditor.test.sh',
  '.claude/rules/x.txt',
  '.claude/skills/s/x.json',
  '.claude/commands/c.txt',
  '.claude/agents/a.txt',
  'docs/schema.sql',
  'docs/decisions.md',
  'docs/security-notes.md',
  'apps/web/e2e/a.spec.ts',
  '.claude/limits.json',
  '.claude/prose-paths.json',
  '.claude/md-allowlist.json',
  '.claude/test-guard-baseline.json',
  '.claude/hooks/x.testkit.mjs',
  '.claude/hooks/x.mutations.json',
  '.claude/skills/code-style/testing.md',
  '.claude/skills/security-x/SKILL.md',
]
const BLOCKED = [
  'apps/web/lib/foo.ts',
  'src/x.testkit.mjs',
  'src/x.mutations.json',
  'x/.claude/limits.json',
  'x/.claude/prose-paths.json',
  'x/.claude/md-allowlist.json',
  'x/.claude/test-guard-baseline.json',
  'src/foo.test.d/prod.ts',
  'supabase/migrations/20261201000000_fix.test.sql',
  'tsconfig.test.json',
  'src/foo.test.ts.bak',
  '.claude/hooks/review-gate.js',
  '.claude/hooks-extra/x.testkit.mjs',
  '.claude/settings.json',
  '.claude/pipeline.json',
  '.claude/hooks/gate-briefs.json',
  'lefthook.yml',
  '.claude/pipeline.test.mjs',
  '.claude/controls.test.mjs',
  '.claude/agents/security-auditor.md',
  'docs-x/a.ts',
  'apps/web/e2e-x/a.ts',
  'vendor/apps/web/e2e/x.ts',
  'vendor/.claude/rules/x.txt',
  'vendor/docs/x.ts',
  '../docs/x.md',
  'docs/../apps/web/lib/foo.ts',
  '/docs/x.md',
  '/abs/path/x.md',
  'docs/security.md',
  'docs/database.md',
  '.claude/skills/supabase-rls/SKILL.md',
  '.claude/skills/supabase-rls/access-rules.md',
  '.claude/skills/security/exam-rules.md',
  '',
]

// GROUP: review-gate-exempt-dirs-unanchored, review-gate-test-substring-absolute, review-gate-hooks-suffixes-unscoped, review-gate-hooks-dir-prefix-no-sep, review-gate-claude-wholly-exempt, review-gate-exempt-files-unanchored, review-gate-e2e-always-blocks, review-gate-baselines-not-exempt, review-gate-test-suffix-ts-dropped, review-gate-test-suffix-tsx-dropped, review-gate-test-suffix-mjs-dropped, review-gate-test-suffix-sh-dropped
for (const p of EXEMPT)
  test(`isExemptWhileLocked: ${JSON.stringify(p)} is exempt`, () => {
    assert.equal(isExemptWhileLocked(p), true)
  })

// GROUP: review-gate-exempt-dirs-unanchored, review-gate-test-substring-absolute, review-gate-hooks-suffixes-unscoped, review-gate-hooks-dir-prefix-no-sep, review-gate-claude-wholly-exempt, review-gate-exempt-files-unanchored, review-gate-exempt-dirs-nested, review-gate-test-suffix-unrestricted, review-gate-test-regex-unanchored, review-gate-deny-set-dropped, review-gate-exempt-dotdot-allowed, review-gate-deny-dirs-dropped
for (const p of BLOCKED)
  test(`isExemptWhileLocked: ${JSON.stringify(p)} is not exempt`, () => {
    assert.equal(isExemptWhileLocked(p), false)
  })
