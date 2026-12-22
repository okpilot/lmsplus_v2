---
name: dependency-bump
description: Dependency bump rules for this repo. Load for any dependency bump, Dependabot PR, Next.js upgrade or `pnpm.overrides` change.
---

# Dependency bump — LMS Plus v2

Advisories and the trust reason of an added dependency: R-REV-02, `.claude/skills/review-gate/review-rules.md`.

Dep-bump commit: run `pnpm check-types --force` (bypasses turbo cache). Next.js bump: also run
`pnpm --filter @repo/web dev` once, commit whatever it rewrites (`apps/web/AGENTS.md` or
`apps/web/CLAUDE.md`) — a modified tracked file aborts `/fullpush` § Actions step 5b
(`git status --porcelain --untracked-files=all`). Check `git status` broadly, not just one path.

Also audit `package.json` `pnpm.overrides` each dep bump: drop pins once removal conditions are
met, same commit. Verify redundancy, never infer from the resolved version:
- `pnpm -r why <pkg>` (`-r` covers every workspace package; bare `pnpm why` can false-negative).
- Read the DECLARED range of EVERY dependent (`node_modules/.pnpm/<dep>@<ver>*/node_modules/<dep>/package.json`).
- Re-audit in a scratch worktree after `pnpm install --lockfile-only` (audit reads the lockfile).
- Plain `pnpm audit`, not `--audit-level=high` (a pin may guard a LOW advisory).
- Record the exit condition in the commit message.
