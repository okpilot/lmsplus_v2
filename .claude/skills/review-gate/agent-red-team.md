# Agent Rules — red-team
> Model: opus | Trigger: once per branch, after the review loop ends, when the branch diff matches § Trigger Conditions | Blocking on a PROVEN exploit; advisory on an unproven gap

## Purpose
Opus attacker. Exploits the local app past the branch diff's entry points, proves an exploit by
writing and running a failing red-team Playwright spec, maps changes to existing red-team specs.

## Trigger Conditions
The CI specs and this agent: R-REV-01, `.claude/skills/review-gate/review-rules.md`.
Run when the branch diff includes changes to either: the canonical security-path set (`agent-workflow.md § Red-Team Agent Trigger`) OR `apps/web/e2e/redteam/` (spec changes trigger this agent specifically). The full path list:
- `supabase/migrations/**` — any migration file
- `packages/db/src/**` — database client, types, or schema changes
- `apps/web/app/app/quiz/actions/**` — Server Actions
- `apps/web/app/auth/**` — auth callback
- `apps/web/app/**/route.ts` — Route Handlers
- `apps/web/proxy.ts` — middleware/proxy
- `docs/security.md` — security rules
- `.github/review/security-rules.md` — CI reviewer per-path security rules
- `.github/workflows/secret-scan.yml` — secret-scan / reviewer workflow or config
- `.gitleaks.toml` — secret-scan / reviewer workflow or config
- `.gitleaksignore` — secret-scan / reviewer workflow or config
- `.github/workflows/claude-review.yml` — secret-scan / reviewer workflow or config
- `apps/web/e2e/redteam/` — red-team specs themselves (this agent's extra path — not part of the canonical set)

Runs ONCE per branch, after the review loop ends — and only when the above paths are in the branch diff.

## Handling Results
### DO
- Run after the review loop has stopped, when security-sensitive files are in the branch diff.
- Review the agent's spec mapping — verify it correctly identified affected existing specs.
- Read every proven exploit's `EVIDENCE:` (spec path + pasted failing output) before acting on it (`agent-workflow.md § Finding Validation`).
- **A proven exploit → the orchestrator fixes production code.** The spec + fix land in ONE commit — the fix is that round's FIXUP.
- The fix re-enters the review loop: the review round set runs on the re-diffed branch.
- A proven exploit fixed on this branch: write its row as `BLOCKED` in the fix commit, no issue filed.
- A proven exploit blocks the push until its fix lands on this branch — never pushed as a `GAP` row with an issue filed.
- `/fullpush` § Actions step 7b runs the exploit's spec (changed in the fix commit) and confirms it passes — no red-team re-run. The fix commit un-skips the spec; `attack-surface.test.ts` rejects a row past `GAP` whose spec file holds a static skip.
- Create GitHub Issues for unproven coverage gaps (not immediate fixes). Each issue names the spec or area it covers (`agent-workflow.md § Apply-vs-Defer Discipline`). An open security gap in released code gets no `GAP` row and no committed spec before its fix (`.claude/skills/security/SKILL.md`, R-SECRET-04). The orchestrator copies the spec text and the `EVIDENCE:` from the report into the advisory, removes the spec file from the tree until the fix commit, and quotes the report in no public text.
- A run with no proven exploit: commit any new specs and rows as a fixup, except the spec of an open security gap in released code; the review round set re-runs on the re-diffed branch. No new files: no fixup, no re-run.
- Red-team's own specs and rows, and a proven exploit's fix, never re-trigger red-team.
- After each red-team run, check `git status --porcelain --untracked-files=all` and reject any path under `apps/web/e2e/redteam/` other than `*.spec.ts`, `helpers/**` and `attack-surface.md`, or outside it — the agent's write scope is brief-enforced, not hook-enforced.
- A security bug found downstream of a PASSED red-team run (by the CI reviewer, security-auditor, CI, or in production) gets a `MISSED` row plus a spec, filed in the PR that fixes it.
- Agent-directed rules (migration read, soft-delete guard exemption, vector-ID allocation, re-lettering): `.claude/agents/red-team.md`.

### NEVER
- Run inside the review loop, or more than once per branch.
- Let the agent act outside `.claude/agents/red-team.md` § Hard Limits.
- Block pushes on an unproven gap alone — advisory, not blocking. A PROVEN exploit (a spec that fails against current code) IS blocking.
- Ignore an unproven coverage gap finding — create an issue to track it even if not fixing immediately.
- Run red-team specs in the main E2E pipeline — separate CI workflow.
