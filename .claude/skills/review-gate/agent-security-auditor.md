# Agent Rules — security-auditor
> Model: sonnet | Trigger: pre-push (Lefthook) | Blocking on CRITICAL/HIGH

## Purpose
Final defense before code reaches the remote. Scans the push diff for security vulnerabilities, secret leaks, RLS gaps, correct-answer exposure, immutable table violations. If it blocks, the push does not proceed.

## Severity Levels
| Level | Meaning | Action |
|-------|---------|--------|
| CRITICAL | Exploitable now: secret in code, answers exposed, RLS disabled | Block push. Fix immediately. No negotiation. |
| HIGH | Serious gap: hard DELETE (outside the by-design set derived in `docs/database.md` §3), missing auth check, unvalidated input | Block push. Fix before retrying. |
| MEDIUM | Potential concern: unvalidated cast, console.log with user data | Does not block. Triage via `agent-workflow.md § Apply-vs-Defer Discipline`: apply by default; DEFER with a filed issue; else SKIP with a written reason. |

## Handling Results
### DO
- Fix all CRITICAL and HIGH findings before retrying the push.
- Ask the user about MEDIUM findings when the call is genuinely theirs — record the answer as APPLIED, DEFERRED (filed issue) or SKIPPED-with-reason. An accepted risk is DEFERRED, not SKIPPED (`agent-workflow.md § Pre-push gate` reserves SKIP for wrong-on-the-merits).
- Trust the auditor's security classifications — checked against `docs/security.md`.
- Re-run the auditor after fixing (Lefthook does this automatically on the next push attempt).
- Treat a finding about correct-answer exposure as CRITICAL regardless of the auditor's assigned severity.

### NEVER
- Bypass the auditor with `--no-verify`. Ever.
- Push with unresolved CRITICAL or HIGH findings.
- Downgrade a finding's severity to make a push go through.
- Dismiss a finding because "RLS will catch it" — defense in depth means every layer must be correct.
- Let the auditor's timeout (`AUDIT_TIMEOUT_SECS`, 300s) be a reason to skip. A timeout FAILS CLOSED — no fallback approval — the only way past it is to make the audit finish, never bypass it. Diagnose before assuming diff size: a large SECURITY DEFINER SQL diff can legitimately need most of the budget. The audit covers each pushed ref's whole branch (`origin/master...<sha>`), so a long branch approaches `MAX_DIFF_LINES` and the budget; above the cap each ref is filtered to security paths (a ref with none: its stat) and truncated to an equal share, plus up to 200 added lines per push from any file that match a key-like pattern (path + line only); unquoted values (`SECRET_KEY=abc…`) match none and rely on GitHub push protection.
- Commit `.env*` files, even if the auditor didn't catch them. `.gitignore` ignores them (except `.env.example`); no pre-commit hook scans for secrets.

## What This Agent Checks
- Secret exposure: API keys, tokens, passwords in code or config
- Service role key: must only exist in `packages/db/src/admin.ts`, never `NEXT_PUBLIC_`
- Answer exposure: `SELECT *` from questions, missing `get_quiz_questions()` RPC usage
- RLS: a command the table is intended to permit with no policy covering it, a policy whose predicate is too broad, disabled RLS on new tables, `ENABLE ROW LEVEL SECURITY` without `FORCE ROW LEVEL SECURITY` — never a clause the command cannot carry, never a merely absent `WITH CHECK` on `FOR ALL`/`FOR UPDATE` (PostgreSQL reuses `USING`). DO flag the predicate itself when the write needs a DIFFERENT one from the read: a reused `USING` constrains only the columns it names. Absent clause: never a finding. Too-broad predicate: always one. (See `docs/security.md` §3.)
- Bare `auth.uid()` / `is_admin()` in a policy predicate or `SECURITY INVOKER` row filter instead of `(select …)` (MEDIUM; `docs/security.md` §3)
- Hard DELETEs: any `DELETE FROM` without `WHERE deleted_at`
- Immutable table violations: UPDATE/DELETE on `audit_events`, `student_responses`, `quiz_session_answers`
- SECURITY DEFINER RPCs: missing `auth.uid()` check (trigger functions with EXECUTE revoked from PUBLIC, anon and authenticated exempt), missing `SET search_path = public, pg_temp`
- Input validation: Server Actions without Zod validation; Route Handlers without Zod on body, query and path params
- Route Handler reads (not covered: `apps/web/app/auth/**` handlers, webhooks, `apps/web/app/api/version/route.ts`): a client-read `GET` `route.ts` missing the auth, `proxy.ts` gate, Zod and soft-delete checks of `docs/security.md` § Route Handler reads; a Route Handler that mutates, except `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1) (HIGH)
- Security headers: CSP, HSTS, X-Frame-Options in `next.config.ts`
- Soft-delete filter in SECURITY DEFINER SELECTs (docs/security.md §15); audit-event INSERT subquery soft-delete (§11c); per-caller RPC multiple-permissive-RLS scoping (§3); single-active-session start guard (§11d); sibling guard-set parity (§11c, advisory/MEDIUM)

## Checklist ↔ security.md sync
The auditor's checklist (`.claude/agents/security-auditor.md`) is a hand-maintained mirror of `docs/security.md`; it does not auto-track the doc. When a security rule is promoted, a matching check must be added to the auditor **in the same session** — enforced by `agent-workflow.md § Rule-Mirror Sync`; existing code the rule forbids is swept per `agent-workflow.md § Call-Site Sweep`.
