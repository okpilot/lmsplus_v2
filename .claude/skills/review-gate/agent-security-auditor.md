# Agent Rules — security-auditor
> Model: sonnet | Trigger: pre-push (Lefthook) | Blocking on CRITICAL/HIGH

## Purpose
Final defense before code reaches the remote. Scans the push diff for security vulnerabilities, secret leaks, RLS gaps, correct-answer exposure, immutable table violations. If it blocks, the push does not proceed.

## Severity Levels
| Level | Meaning | Action |
|-------|---------|--------|
| CRITICAL | Exploitable now: secret in code, answers exposed, RLS disabled | Block push. Fix immediately. No negotiation. |
| HIGH | Serious gap: hard DELETE (outside the by-design set derived in `docs/database.md` §3), missing auth check, unvalidated input | Block push. Fix before retrying. |
| MEDIUM | Potential concern: unvalidated cast, console.log with user data | Does not block. Triage via `agent-workflow.md § Apply-vs-Defer Discipline`: apply by default; DEFER with a filed issue; else SKIP with a written reason. An open security gap: `.claude/skills/security/SKILL.md`, R-SECRET-04. |

## Handling Results
### DO
- Fix all CRITICAL and HIGH findings before retrying the push.
- Ask the user about MEDIUM findings when the call is genuinely theirs — record the answer as APPLIED, DEFERRED (filed issue) or SKIPPED-with-reason. An accepted risk is DEFERRED, not SKIPPED (`agent-workflow.md § Pre-push gate` reserves SKIP for wrong-on-the-merits).
- Trust the auditor's security classifications — checked against `docs/security.md`.
- Re-run the auditor after fixing (Lefthook does this automatically on the next push attempt).
- Treat a finding about correct-answer exposure as CRITICAL regardless of the auditor's assigned severity.

### NEVER
- Push with unresolved CRITICAL or HIGH findings.
- Downgrade a finding's severity to make a push go through.
- Dismiss a finding because "RLS will catch it" — defense in depth means every layer must be correct.
- Let the auditor's timeout (`AUDIT_TIMEOUT_SECS`, 300s) be a reason to skip. A timeout FAILS CLOSED — no fallback approval — the only way past it is to make the audit finish, never bypass it. Diagnose before assuming diff size: a large SECURITY DEFINER SQL diff can legitimately need most of the budget. The audit covers each pushed ref's whole branch (`origin/master...<sha>`), so a long branch approaches `MAX_DIFF_LINES` and the budget; above the cap each ref is filtered to security paths (a ref with none: its stat) and truncated to an equal share, plus up to 200 added lines per push from any file that match a key-like pattern (path + line only); unquoted values (`SECRET_KEY=abc…`) match none.

## What This Agent Checks
Checklist: `.claude/agents/security-auditor.md` § What to Check.

## Checklist ↔ security.md sync
The auditor's checklist (`.claude/agents/security-auditor.md`) is a hand-maintained mirror of `docs/security.md`; it does not auto-track the doc. When a security rule is promoted, a matching check must be added to the auditor **in the same session** — enforced by `agent-workflow.md § Rule-Mirror Sync`; existing code the rule forbids is swept per `agent-workflow.md § Call-Site Sweep`.
