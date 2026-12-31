# Agent Rules — security-auditor
> Model: sonnet | Trigger: pre-push (Lefthook) | Blocking on CRITICAL/HIGH

## Purpose
Final defense before code reaches the remote. Scans the push diff for security vulnerabilities, secret leaks, RLS gaps, correct-answer exposure, immutable table violations. If it blocks, the push does not proceed.

## Severity Levels
| Level | Meaning | Action |
|-------|---------|--------|
| CRITICAL | Exploitable now: secret in code, answers exposed, RLS disabled | Block push. Fix immediately. No negotiation. |
| HIGH | Serious gap: a breach of R-REC-01, missing auth check, unvalidated input | Block push. Fix before retrying. |
| MEDIUM | Potential concern: unvalidated cast, console.log with user data | Does not block. Triage via `agent-workflow.md § Apply-vs-Defer Discipline`: apply by default; DEFER with a filed issue; else SKIP with a written reason. An open security gap: `.claude/skills/security/SKILL.md`, R-SECRET-04. |

## Handling Results
### DO
- Fix all CRITICAL and HIGH findings before retrying the push.
- Ask the user about MEDIUM findings when the call is genuinely theirs — record the answer as APPLIED, DEFERRED (filed issue) or SKIPPED-with-reason. An accepted risk is DEFERRED, not SKIPPED (`agent-workflow.md § Pre-push gate` reserves SKIP for wrong-on-the-merits).
- Trust the auditor's security classifications — checked against `docs/security.md`.
- Re-run the auditor after fixing (Lefthook does this automatically on the next push attempt).
- Check, refute and rate a finding per R-REV-05, `.claude/skills/security/review-rules.md`.

### NEVER
- Push with unresolved CRITICAL or HIGH findings.
- Lower a severity or dismiss a finding in breach of R-REV-05.
- Let the auditor's timeout (`AUDIT_TIMEOUT_SECS`, 300s) be a reason to skip (R-REV-05). There is no fallback approval: the only way past it is to make the audit finish, never bypass it. Diagnose before assuming diff size: a large SECURITY DEFINER SQL diff can legitimately need most of the budget. The audit covers each pushed ref's whole branch (`origin/master...<sha>`), so a long branch approaches `MAX_DIFF_LINES` and the budget; above the cap each ref is filtered to the files of `PRESENT_PATHS` (in `.claude/hooks/run-security-auditor.sh`), then the other files of `securityPaths` (`.claude/pipeline.json`) without test files (a ref with none of the first: the other files, then its stat), the test files of `PRESENT_PATHS` last, and truncated to an equal share (a truncated ref lists up to 500 names of its changed files, security files first), plus up to 200 added lines per push from any file that match a key-like pattern (path + line only); unquoted values (`SECRET_KEY=abc…`) match none.

## What This Agent Checks
Checklist: `.claude/agents/security-auditor.md` § What to Check.

## Checklist and rule files
The auditor's checklist (`.claude/agents/security-auditor.md`) names the rule ids (R-REV-04, `.claude/skills/security/review-rules.md`). It is maintained by hand and does not follow the rule files by itself. When a security rule is promoted, its line must be added to the auditor **in the same session** — enforced by `agent-workflow.md § Rule-Mirror Sync`; existing code the rule forbids is swept per `agent-workflow.md § Call-Site Sweep`.
