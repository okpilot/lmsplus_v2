> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

---
date: 2026-03-11
status: active
project: lmsplusv2
---

# Security Reference — LMS Plus v2

> Binding security rules for this project. Every developer and every Claude agent must follow this document.
> Violations found during review are blocking — they must be fixed before merge.

---

## 1. Threat Model

We are a multi-tenant SaaS serving regulated aviation training organisations (ATOs).
The highest-value targets are:

| Asset | Threat | Impact |
|-------|--------|--------|
| Exam question correct answers | Student reads answer before submitting | Exam integrity destroyed, regulatory breach |
| Cross-tenant data | ATO-A reads ATO-B's questions / student data | GDPR breach, loss of customer trust |
| Student PII (email, progress) | Unauthorised access or data leak | GDPR fine, reputational damage |
| Audit records (attendance, scores) | Deletion or tampering | Regulatory non-compliance, CAA audit failure |
| Service role key | Exposed in client bundle | Full database compromise |
| Exam session integrity | Answer replay or session reuse | Exam fraud |

---

## 2. Authentication & Sessions

### Email + Password Auth

- Supabase Auth handles password hashing, session tokens, and expiry
- Login via `signInWithPassword({ email, password })` → `/auth/login-complete` (server hop) → `record_login()` RPC (audit event) → the validated `next` destination (`safeNextPath`, same-app `/app` paths only), else `/app/dashboard`
- Set-password link (Decision 132): admin Send/Resend (`sendLoginInstructions`, `apps/web/app/app/admin/students/actions/send-login-instructions.ts`) emails a one-time link to `/auth/set-password?token_hash=…&type=recovery`, built by `issueSetPasswordToken()` (`apps/web/lib/auth/recovery-code.ts`, `generateLink({ type: 'recovery' })`, no Supabase mail). Lifetime = the Supabase email OTP expiry (`apps/web/lib/auth/email-otp-config.ts`; prod value lives in the Dashboard); one token per user, so a new link, or a Forgot-password code, voids the earlier one. `GET` only validates the params with Zod and renders (no token consumption, no Supabase client; route sends `Referrer-Policy: no-referrer`, `next.config.ts`); the token is consumed only by the form POST (`setPasswordFromLink`): Zod parse → `verifyOtp({ token_hash, type: 'recovery' })` → live `users` row check (`deleted_at IS NULL`; missing or read error → local sign-out, link refused) → `__recovery_pending` cookie set → `updateUser({ password })` → cookie cleared, audit `user.password_changed`, marker cleared, other sessions signed out → `/auth/login-complete`. A failed password write leaves the cookie, so the proxy pins the user to `/auth/reset-password`. There is no temporary password and no forced-change gate: `proxy.ts` and `/auth/login-complete` read no `users` column for it. `users.temp_password_expires_at` is a marker, "login instructions sent, own password not yet set": stamped by `record_login_instructions_sent()` on a send, cleared by any own-password write (`recordOwnPasswordSet` in `apps/web/lib/auth/finish-self-password-change.ts` → `clearPasswordPendingMarker`, `apps/web/lib/auth/password-pending-marker.ts`, service role, best-effort, zero rows = success) from set-password, forgot-password completion (`resetOwnPassword`) and Settings `changePassword`. It gates nothing; the 7-day stamp is not enforced. Cutover: removing the old forced-change gate leaves an already-emailed temporary password valid with no expiry, so the cutover is safe only with zero such accounts — re-check immediately before deploy and right after it, before any new send (a new send stamps the same column), with a read-only `SELECT count(*) FROM users WHERE deleted_at IS NULL AND temp_password_expires_at IS NOT NULL` (0 on 2026-10-18, all roles); any account it finds gets a random Auth password (`auth.admin.updateUserById`) and a new link. `create-student.ts` creates the account with no password and no marker.
- Forgot password (Decision 103): `/auth/forgot-password` step 1 emails a code via `requestRecoveryCode()` (Resend, not the Supabase mailer); step 2 `verifyRecoveryCode()` calls `auth.verifyOtp({ type: 'recovery' })` server-side and sets the `__recovery_pending` cookie → `/auth/reset-password`. No link, no `/auth/confirm` route. Email lookup is case-insensitive. `verifyRecoveryCode` responds no sooner than 1.5 s and returns the same error for a wrong code, an unknown email and a 429 (Decision 104). The set-password link uses the same recovery token type (`issueSetPasswordToken`), so it and a Forgot-password code invalidate each other.
- Sitting code email: both actions are `requireAdmin` + Zod; `sittingEmailRefusal` refuses closed, cancelled and day-ended sittings (for a sitting code in `sendInternalExamCodeEmail`; in `emailSittingCodes` a cancelled sitting reads as not found). `emailSittingCodes` (`apps/web/app/app/admin/internal-exams/sittings/actions/email-sitting-codes.ts`, whole sitting): recipients and codes come only from `getSittingCodesForEmail(organizationId, sittingId)` (`adminClient`, `organization_id` on every read, live sitting/entry/code, unemailed, active students with an email; a foreign sitting id yields `sitting: null`); delivery is `sendEmailBatch` (`apps/web/lib/email/resend.ts`): Resend batch of 100, permissive validation, bounded 429 retry (`retry-after`, max 2 retries, 10 s), no idempotency key; a re-run sends only codes with `emailed_at IS NULL`; `emailed_at` is stamped by `record_internal_exam_code_emailed` per sent code only, a failed stamp is counted (`unrecorded`) and the code is re-sent by the next run unless consumed, voided or expired meanwhile. `sendInternalExamCodeEmail` (one code): `getInternalExamCodeForEmail` + `sendEmail`; an already-emailed code may be re-sent.
- Sitting notice email: `sendSittingNotices` (banner button), `cancelSitting` (after the RPC) and `updateSitting` (time or mode change) are `requireAdmin` + Zod; delivery is `deliverPendingNotices` (banner, cancel) or `deliverNotices` (change), both in `apps/web/app/app/admin/internal-exams/sittings/_utils/deliver-notices.ts`. Pending notices come from `get_pending_removal_notices` (user client, admin guard) via `getDeliverablePendingNotices(supabase, organizationId, sittingId)`; recipients, subject names and change-notice codes from `notice-queries.ts` (`adminClient`, `organization_id` on every read of `users`, `internal_exam_codes`, `exam_sittings`); a deactivated or email-less student is skipped, never emailed, never recorded. `record_exam_sitting_notice` (user client, one audit row per code or entry) runs only for emails Resend accepted; a failed record counts as `unrecorded` and the next Send emails them again. A `changed` notice has no pending row: a failed one is not retried automatically. Notices carry no code value.
- Recovery defense-in-depth: `/auth/callback` still supports `?next=/auth/reset-password` with allowlist validation (blocks open-redirect, protocol-relative URLs, malformed URLs), but no sender uses it
- Password minimum length: 6 characters (enforced by Zod on client, Supabase on server)
- **Production domain:** `https://lmsplus.app`
- **Allowed redirect URLs (local, `config.toml`):** `http://127.0.0.1:3000`, `http://localhost:3000/auth/callback`. **Prod (dashboard):** `https://lmsplus.app/auth/callback`, plus `https://lmsplus.app/auth/confirm` and `http://localhost:3000/auth/confirm`, both unused.
- Auth redirect config lives in Supabase remote settings (Management API), NOT in `config.toml` (local dev only)

### Auth Callback Guard Ordering

When adding or modifying any branch in `apps/web/app/auth/callback/route.ts`, verify the full guard ordering before committing:
1. All existence/registration checks (`getUser()`, `public.users` lookup) must execute **before** any branch-specific redirect.
2. Any branch that fails after a session is established must call `signOut()` before redirecting.

This rule exists because guard ordering errors have occurred twice (commits 83ae098, 5cc4109) — new branches were inserted above the profile gate, allowing orphaned auth users to bypass the `not_registered` check.

### Session Configuration (set in Supabase dashboard)

```text
JWT expiry:           3600s (1 hour)
Refresh token reuse:  Disabled (rotation enabled)
Refresh token expiry: 7 days (sliding)
```

### Proxy Rule (Next.js 16)
Every route under `/app/*` must be protected by `apps/web/proxy.ts`.
Unauthenticated requests redirect to `/`. No exceptions. The only extra state carried is a `next`
destination, validated by `safeNextPath()` (`apps/web/lib/auth/safe-next-path.ts`).
The proxy reads no `users` row: the admin role is checked by `requireAdmin()` (Admin Route Protection below, Decision 133); `/auth/set-password` stays in the matcher so a pending `__recovery_pending` cookie redirects to `/auth/reset-password`. No temporary-password gate (Decision 132).

**Identity lookup (#1412):** server code verifies identity with `verifySessionUser()` (`apps/web/lib/auth/verify-session-user.ts`; render code via the per-render memoized `getSessionUser()`; set: `git grep -n 'verifySessionUser\|getSessionUser' -- apps/web ':!*.test.*'`): `getClaims()` verifies signature and expiry locally against the JWKS — the one `next build` fetched and inlined (`SUPABASE_BUILD_JWKS`, `apps/web/lib/auth/build-jwks.ts`; a `kid` not in it falls back to the cached/fetched JWKS; a signing key revoked in Supabase stays trusted until the next deploy; a rollback to an older build restores that build's key set), else the cached/fetched one (the signing key is per stack, read it from the stack's JWKS (locally `curl -s http://localhost:54321/auth/v1/.well-known/jwks.json`): prod and the local stack publish an ES256 key; for a symmetric or missing `alg`, a token header without `kid`, or a `kid` absent from the JWKS, `getClaims()` calls `getUser()` itself). `getUser()` stays in the reset-password action, the password-change and GDPR actions (`apps/web/app/app/settings/`), the login routes (`auth/callback`, `auth/login-complete`) and `requireAdmin()`; the browser probe in `classify-failure.ts` calls the browser client's `getUser()` (set: `git grep -n 'auth.getUser()' -- apps/web ':!*.test.*' ':!apps/web/e2e/**'`). A page, route or action the proxy forces a user to must use the proxy's identity check, except the reset-password action and the set-password action (it takes the user from its own `verifyOtp`). A signed-out or banned session's unexpired access token keeps passing the proxy for the rest of the access-token lifetime (≤ 1 h; prod Auth config `jwt_exp` 3600, local `supabase/config.toml` `jwt_expiry` 3600); a deactivated caller's next `/app` document render streams a redirect from the layout's profile read (`loadShellUser`) to `GET /auth/signout`, and the session ends when the client follows it (the streamed page itself renders RLS-empty); the route signs out only a caller with no active `users` row (Decision 153). Deactivation takes effect immediately on SECURITY DEFINER RPC paths (active-user gates) and on student RLS writes (their policies check the caller's `users.deleted_at`, mig `20261015000100`; `authenticated` holds no write grant on `fsrs_cards`); own-row RLS reads whose SELECT policy does not check the caller's `users.deleted_at` stay reachable until the token expires; client-side soft navigations and Server Actions are not re-rendered through the layout and stay bounded by `jwt_expiry`.

```ts
// apps/web/proxy.ts — pattern required (Next.js 16 convention)
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { safeNextPath } from '@/lib/auth/safe-next-path'

export async function proxy(request: NextRequest) {
  // ... supabase user check
  const { pathname, search } = request.nextUrl
  if (!user && pathname.startsWith('/app')) {
    const url = new URL('/', request.url)
    const next = safeNextPath(pathname + search)
    if (next) url.searchParams.set('next', next)
    return NextResponse.redirect(url)
  }
}

export const config = {
  matcher: ['/', '/app/:path*', '/auth/login-complete', '/auth/set-password', '/auth/consent-refresh', '/consent'],
}
```

### Admin Route Protection

Admin routes (`/app/admin` and `/app/admin/*`) are checked in two placements of one check, `requireAdmin()`.

**Layer 1 — Render placement (`apps/web/app/app/admin/layout.tsx`, plus `await requireAdmin()` at the top of every admin `page.tsx`):**
`requireAdmin()` checks `users.role = 'admin'` against a `deleted_at`-filtered read (so a soft-deleted admin does not pass). A non-admin is redirected to `/app/dashboard`; the redirect is streamed to the client after the `/app` loading shell, so the response is a routed 200 carrying no admin markup. A lookup error thrown by the layout renders `app/app/error.tsx` (a segment's `error.tsx` does not wrap its own layout). `proxy.ts` performs no admin role lookup for `/app/admin/*` (#1536).

The layout does not gate its sibling page: Next renders them in one flight, and a soft navigation with a forged `Next-Router-State-Tree` renders only the page, skipping the layouts above it (red-team IL, `apps/web/e2e/redteam/admin-render-gate.spec.ts`). The per-page `requireAdmin()` is what keeps static page headings out of a non-admin response. Both calls share one verification per render (React `cache()`).

A layout or page check does not protect a **Server Action**: it is reachable by a direct POST, and only the action's own `requireAdmin()` (Layer 2) stops it.

**Layer 2 — Data placement (`apps/web/lib/auth/require-admin.ts`):**
`requireAdmin()` verifies both auth (non-null session) and admin role, against a `deleted_at`-filtered read. Since #1169 it is wrapped in React `cache()`, so N calls in one RENDER perform one verification; the memo is relied on only within a render: every admin Server Action calls `requireAdmin()` itself, so every mutation re-verifies. Called at the top of every admin Server Action — and, since #1167, at the top of every admin query helper — before any data access. If either check fails, it throws — the action never proceeds.

**Why both:** The render placement prevents UI rendering for non-admins. The Server Action and query-helper placement ensures admin actions and reads are self-defending even if a page or layout omits its call or is bypassed (e.g., direct API calls). Both layers call the same `cache()`d `requireAdmin()`; a defect inside `requireAdmin()` defeats both placements.

### Staff Route Protection

Staff routes (`/app/invigilation` and `/app/invigilation/*`, including `/app/invigilation/[sittingId]/report`) call `requireStaff()` (`apps/web/lib/auth/require-staff.ts`): admin or instructor; unauthenticated redirects to `/`, non-staff to `/app/dashboard`. UI redirect only; the invigilation RPCs enforce staff access (`private.sitting_staff_guard()`).

---

## 3. Row Level Security (RLS)

**Rule: Every table must have RLS enabled, with a policy covering every command that is intended to be permitted — using the clause that command actually accepts.**

- `USING` — filters rows on SELECT, UPDATE, DELETE
- `WITH CHECK` — validates rows on INSERT, UPDATE
- The clause is PER COMMAND, and demanding both on every policy is wrong: `FOR SELECT` and `FOR DELETE` take `USING` only (neither produces a new row, so neither can carry a `WITH CHECK` at all); `FOR INSERT` takes `WITH CHECK` only (it cannot carry a `USING`, so the permitted rows must be spelled out in an explicit `WITH CHECK` predicate); `FOR ALL` and `FOR UPDATE` take both. A missing clause the command cannot carry is correct, not a gap.
- `WITH CHECK` is required only when the write predicate must DIFFER from `USING`, and only on the two commands that accept both. On a `FOR ALL` or `FOR UPDATE` policy, omitting it is safe: PostgreSQL reuses `USING` as the write check (verified — `pg_policies.with_check` reads NULL, yet a row violating `USING` is still rejected). This inheritance does NOT extend to `FOR INSERT`, which has no `USING` to inherit from. What actually lets a student write another org's rows is a policy whose `USING`/`WITH CHECK` predicate is too broad — not a missing clause. Two consequences worth stating, because "safe" is easy to over-read: (a) safe means *security*-safe, not behaviour-neutral — the reused predicate also TIGHTENS writes, which is why `students_update_sessions` (mig `20260313000023`) spells out a deliberately BROADER `WITH CHECK (student_id = (select auth.uid()))`: its `USING (… AND ended_at IS NULL)` would otherwise reject the completing write. That particular path is now privilege-gated as well — mig `20260605000001` removed `ended_at` from `authenticated`'s UPDATE grant, and mig `20261003000400` added `deleted_at IS NULL` to that `USING`, so the broader `WITH CHECK` is now what permits the student's own soft-delete (`deleted_at` write) on a live session. (It is a hole-punch, not a guard: it PERMITS a write the reused `USING` would reject. The guard is the column grant, which acts in the opposite direction.) Never delete a broader `WITH CHECK` as redundant. And (b) a reused `USING` constrains only the columns it names: on a hypothetical `FOR ALL USING (student_id = (select auth.uid()))` session policy with no `WITH CHECK`, the owner could still write `score_percentage`, `mode` or `config`. That is a too-broad *predicate* and IS a finding — distinct from a merely absent clause, which is not. (On the real `quiz_sessions` those columns are separately defended by the mig `20260605000001` column grant and `trg_quiz_sessions_immutable_columns`.)
- A command with no permitting policy is denied by default. Omitting write policies on a read-only or immutable table is the intended design, not an omission — see "Critical rule: on immutable tables, block all direct writes" below.
- Policy predicates and `SECURITY INVOKER` function row filters call `(select auth.uid())` / `(select is_admin())`, never bare `auth.uid()` / `is_admin()` (Supabase advisor lint 0003 `auth_rls_initplan`; https://supabase.com/docs/guides/database/postgres/row-level-security#call-functions-with-select). Null-guards (`IF auth.uid() IS NULL THEN RAISE`) and per-row trigger comparisons (e.g. `IF auth.uid() = NEW.student_id`) stay bare. Predicates quoted in these docs may show the bare spelling that preceded #1414 (migrations `20261017000100`–`20261017000400`); live policies and `SECURITY INVOKER` row filters are wrapped. Write new predicates wrapped.
- Enrolment gate: students read only subjects of courses they are enrolled in. New reference-data SELECT paths filter on `private.accessible_subject_ids()` (RESTRICTIVE policy, or `IN (SELECT private.accessible_subject_ids())` in a SECURITY DEFINER body); every authenticated `quiz_sessions` insert, and any `deleted_at` NOT NULL → NULL revive (`resume_saved_quiz`; a student's direct UPDATE is already refused by `students_update_sessions`), passes `trg_quiz_sessions_enforce_enrolment` / `_revive` (`not_enrolled`; no-op when `auth.uid()` IS NULL); `start_exam_session`, `start_discovery`, `start_vfr_rt_exam_session`, `start_quiz_session` and `start_internal_exam_session` also raise `not_enrolled` before any subject-scoped read, and `start_quiz_session` counts a hidden question as invalid, so their errors reveal nothing about a hidden subject or question (migs `20261028000700`–`20261028001100`). `question_comments` follow question visibility (org + enrolment); authors keep their own rows (mig `20261028000400`, Decision 165). `exam_configs` follow enrolment (mig `20261028000600`, Decision 167). Admin/instructor exempt (Decision 162).
- Active-caller gate: a deactivated caller (`users.deleted_at` set) holding a live JWT reads no student-owned rows. New SELECT-restricting policies are `AS RESTRICTIVE FOR SELECT TO authenticated USING ((select private.is_active_user()))`; new functions call `(select private.is_active_user())`, and a SECURITY DEFINER caller still RAISEs its family's active-user token when it is false (rule 12). Existing inline `EXISTS` / `PERFORM` gates stay inline (Decision 151).

### Required Policy Pattern

```sql
-- Enable RLS on every table (non-negotiable)
ALTER TABLE table_name ENABLE ROW LEVEL SECURITY;
ALTER TABLE table_name FORCE ROW LEVEL SECURITY;

-- Tenant isolation policy — for ORG-SCOPED tables only: those carrying an
-- organization_id whose rows every member of the org may legitimately read,
-- or, for the tenant root organizations itself, keyed on its own id (it has
-- no organization_id column). FOR SELECT is the DEFAULT.
-- NOT a universal template. The per-student tables have never carried a
-- tenant_isolation policy, and two of the three scope reads to the CALLING
-- STUDENT rather than the organisation. student_responses is the exception and
-- the cautionary case: it has TWO permissive SELECT policies, and the second,
-- instructors_read_students (20260311000001:393), DOES key on organization_id
-- — which is the #540 premise, and why §3's multiple-permissive rule exists.
-- The three: student_responses (20260311000005:24), quiz_session_answers
-- (20260311000005:9, scoped via `session_id IN (SELECT id FROM quiz_sessions
-- WHERE student_id = auth.uid())`) and flagged_questions (20260323000050:15).
-- Applying the org-wide policy below to student_responses would let every
-- member of an organisation read every peer's submitted answers. On the other
-- two it would not even CREATE — neither carries an organization_id column, so
-- the predicate raises 42703 — and that failure is itself the signal that this
-- template does not belong on a per-student table.
-- No table in public currently carries an unqualified (FOR ALL) tenant policy,
-- and adding one is a defect on sight — see the two grounds below the block.
CREATE POLICY "tenant_isolation" ON table_name
  FOR SELECT
  USING (
    organization_id = (
      SELECT organization_id FROM users WHERE id = (select auth.uid())
    )
  );

-- ⚠️ The unqualified form below is FOR ALL — it opens the RLS path for
--    same-tenant INSERT, UPDATE and DELETE, and is an EXCEPTION requiring
--    explicit justification. RLS only PERMITS: the caller must ALSO hold the
--    table-level privilege, which is a separate layer and not something a
--    policy grants. Do not read that as a mitigation here — `authenticated`
--    was measured on production 2026-08-20 to hold INSERT/UPDATE/DELETE on
--    organizations, question_banks, courses and lessons, so RLS was the only
--    thing standing in the way.
--    Migrations `20260925000200` and `20260925000300` (#1367 part B1) narrowed
--    both roles' table privileges: `anon` now holds NO privilege on any public
--    table. `authenticated` holds only the table commands that a permitting
--    RLS policy allows — every other INSERT/UPDATE/DELETE was REVOKEd. A new postgres-owned table defaults to `anon` nothing and
--    `authenticated` SELECT only; a migration adding a write path must GRANT
--    it explicitly. Migration `20260925000400` (#1367 part B2): `anon` and
--    PUBLIC hold EXECUTE on no public function. A new postgres-owned
--    function defaults to `authenticated` EXECUTE and nothing for `anon`.
--    Use it ONLY when same-tenant users are genuinely meant to write the table
--    directly, which NO table in this schema currently does. It is wrong when:
--      • the table has is_admin()-gated write policies → the OR-ed FOR ALL
--        supplies a second, weaker write path and the role gate never binds
--      • the table has no intended user-scoped write path — including one that
--        is immutable or written only through SECURITY DEFINER RPCs or the
--        service-role client → the FOR ALL policy IS the whole access control
--    A FOR SELECT policy cannot carry WITH CHECK; leaving one in is a syntax
--    error. Note the dropped WITH CHECK is often NOT inert — where it carried
--    `AND deleted_at IS NULL` it was what blocked a user-scoped soft-delete
--    UPDATE, so any future write policy must re-carry that conjunct itself.
-- CREATE POLICY "tenant_isolation" ON table_name
--   USING (
--     organization_id = (
--       SELECT organization_id FROM users WHERE id = auth.uid()
--     )
--   )
--   WITH CHECK (
--     organization_id = (
--       SELECT organization_id FROM users WHERE id = auth.uid()
--     )
--   );
```

**`tenant_isolation` is `FOR SELECT`. Two independent grounds, and one invariant.** A
`CREATE POLICY` with no `FOR` clause is `FOR ALL`: it governs SELECT, INSERT, UPDATE and
DELETE. That is wrong on this schema for either of two reasons, and the reasons do not
overlap — do not treat the first as the precondition for the second:

- **(a) The table also has role-gated write policies.** Postgres ORs permissive policies
  together, so the unqualified tenant policy supplies a second, weaker write path and the
  role gate never binds — any in-org authenticated user satisfies same-org +
  `deleted_at IS NULL`. Declaring `tenant_isolation` `FOR SELECT` leaves the role-gated
  policies as the only write path. Case: `public.questions`
  (`20260809000100_questions_tenant_isolation_select_only.sql`).
- **(b) The table has no intended user-scoped write path at all.** There is no role gate to
  dissolve, because the unqualified policy *is* the entire access control and write access is
  scoped only by org membership. Declaring it `FOR SELECT` leaves INSERT/UPDATE/DELETE with no
  permitting policy, denied by default, matching rule 6. Cases: `organizations`,
  `question_banks`; `courses` and `lessons` until `20261027000100` replaced them
  (`20260820000100_tenant_isolation_select_only_four_tables.sql`).

A `FOR SELECT` policy takes `USING` only, so its absent `WITH CHECK` is correct under the
per-command rule above, not a gap.

**Invariant: no table in `public` carries an unqualified `tenant_isolation` policy.** Six were
created that way in `20260311000001_initial_schema.sql`; `users` was re-emitted as
`users_select` (`20260311000004`, `20260312000012`, which are also what dropped its
`tenant_isolation`) and later gained `users_update_own` (`20260326000056`), `questions` was
narrowed under ground (a), and the remaining four under ground (b) (two since replaced by `20261027000100`). A new unqualified tenant policy is a
defect on sight — see the template above, which now leads with the `FOR SELECT` form.

Resulting policy set for `questions` (ground (a)):

| Command | Policy |
|---------|--------|
| SELECT | `tenant_isolation` — predicate unchanged, so no read regression |
| INSERT | `admin_insert_questions` — `is_admin()` AND caller-org (`20260324000054`) |
| UPDATE | `admin_update_questions` — `is_admin()` AND caller-org (`20260324000054`) |
| DELETE | none — hard DELETE is blocked at the RLS layer, matching rule 6 |

Resulting policy set for each of `organizations`, `question_banks`
(ground (b); `lessons` dropped and `courses` recreated without `tenant_isolation` by `20261027000100`): SELECT via `tenant_isolation` with a byte-identical predicate, and **no
permissive policy for INSERT, UPDATE or DELETE**. Consequence worth stating explicitly,
because it differs from `questions`: an authenticated **admin** is denied too, since
`requireAdmin()` returns an RLS-bound client and these have no `is_admin()` write policy
to fall back on. Writes to them go through the service-role client. `organizations` keeps its
own predicate asymmetry — it keys on `id` with no `deleted_at` conjunct. As of 2026-08-20 it is
the only table carrying a `tenant_isolation` policy whose predicate has no soft-delete filter;
that set is open — any migration adding or replacing a policy can change it, so derive it from
the query in `docs/database.md` §3 rather than trusting this line. (It is
not the only soft-deletable table read without one — `flagged_questions` filters via the
`active_flagged_questions` view and an explicit `.is('deleted_at', null)` in
`unflagQuestion` (`_flag-guard.ts`), and `quiz_sessions`' student SELECT policy omits it; `docs/database.md` §3
carries the query that derives the current set), and a SECURITY
INVOKER reader of it must filter `deleted_at` explicitly rather than relying on RLS.

### Role-Scoped Policies (where needed)

```sql
-- Users table: SELECT only. No UPDATE policy exists by design.
-- RLS controls rows, not columns — a blanket UPDATE policy would let
-- students change their own role/organization_id (privilege escalation).
-- If profile editing is needed, use a SECURITY DEFINER RPC that accepts
-- only safe fields (full_name, avatar_url, etc.).
-- Defense-in-depth layer 1 (mig 041): trg_protect_users_sensitive_columns blocks role/org/deleted_at
--   changes for non-service-role connections even if an UPDATE policy is added.
-- Defense-in-depth layer 2 (mig 090, #773): authenticated role holds UPDATE (full_name) only —
--   REVOKE UPDATE ON users FROM authenticated + GRANT UPDATE (full_name) TO authenticated.
--   A direct UPDATE users SET role='admin' returns 42501 before the trigger or RLS fires.
CREATE POLICY "users_select" ON users
  FOR SELECT
  USING (id = (select auth.uid()) AND deleted_at IS NULL);

-- Admins: read all student data within their org (no write)
CREATE POLICY "instructors_read_students" ON student_responses
  FOR SELECT
  USING (
    organization_id = (SELECT organization_id FROM users WHERE id = (select auth.uid()))
    AND (SELECT is_admin())
  );

-- Immutable responses: SELECT only. There is no INSERT policy — the original
-- students_insert_responses was dropped in 20260311000006_restrict_immutable_inserts.sql,
-- so direct INSERT is default-denied and rows are written only by SECURITY DEFINER RPCs
-- (owner postgres, BYPASSRLS).
CREATE POLICY "students_read_responses" ON student_responses
  FOR SELECT
  USING (student_id = (select auth.uid()));

-- ⚠️ These two are PERMISSIVE policies with a false qualifier. They do NOT "block"
-- anything: a permissive policy can only ADD access, never remove it, and permissive
-- policies are OR-ed. What actually denies UPDATE/DELETE here is that no PERMITTING
-- policy exists — these match zero rows, so the outcome is identical to having no policy
-- at all. They are redundant belt-and-braces, and they would NOT save you if a permitting
-- UPDATE policy were ever added alongside them. To genuinely override a permitting policy
-- you need `AS RESTRICTIVE` (which these are not). Same permissive-OR mechanism as migration 20260809000100.
CREATE POLICY "responses_no_update" ON student_responses
  FOR UPDATE USING (false);

CREATE POLICY "responses_no_delete" ON student_responses
  FOR DELETE USING (false);
```

### Immutable Tables: Policy Scope Pattern

Immutable tables (`student_responses`, `quiz_session_answers`, `audit_events`) must block UPDATE and DELETE. Direct INSERT is denied on all three — every row is written by a SECURITY DEFINER RPC owned by `postgres` (BYPASSRLS). How the denial is expressed differs:
- `student_responses` — no INSERT policy at all, so INSERT is default-denied. (`students_insert_responses` existed briefly and was dropped in `20260311000006_restrict_immutable_inserts.sql`.)
- `quiz_session_answers` — no INSERT policy at all, so direct INSERT is default-denied. Rows are written only by SECURITY DEFINER RPCs (e.g. `finish_quiz_session()`), owned by `postgres` (BYPASSRLS).
- `audit_events` — has `audit_no_direct_insert` (`FOR INSERT WITH CHECK (false)`, `20260314000034`). It denies because it is the ONLY INSERT policy, not because it overrides anything: it is PERMISSIVE, and a permissive policy can only add access. Rows are written only by SECURITY DEFINER RPCs.

⚠️ **`AS RESTRICTIVE` policies exist since migration `20261025000100` (#1607): one `<table>_select_active_caller` SELECT policy on each student-owned table, `USING ((select private.is_active_user()))`; since `20261028000100` the `easa_subjects`/`easa_topics`/`easa_subtopics`/`questions` `*_select_enrolled` SELECT policies (#1637); since `20261028000600` `exam_configs_select_enrolled` (#1637); since `20261028000400` `question_comments_select_visible_question` / `_insert_visible_question`; since `20261105000100` `flagged_questions_insert_visible_question` / `flagged_questions_update_visible_question` (#1177); since `20261115000100` `student_groups_select_active_caller` / `student_group_members_select_active_caller` (#1776); since `20261116000100` `exam_sittings_select_active_caller` / `exam_sitting_candidates_select_active_caller` / `exam_sitting_entries_select_active_caller` (#1777).** List them: `SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE'`. Every immutable-table denial above still rests on the *absence* of a permitting permissive policy. Do not describe a `USING (false)` / `WITH CHECK (false)` permissive policy as "blocking" or "overriding" — it does neither, and it would not stop a permitting policy added beside it. Only `AS RESTRICTIVE` AND-combines.

Enrolment census (migration `20261028000100`, #1637): `easa_subjects_select_enrolled`, `easa_topics_select_enrolled`, `easa_subtopics_select_enrolled`, `questions_select_enrolled` — `USING (… IN (SELECT private.accessible_subject_ids()))`; `exam_configs_select_enrolled` (mig `20261028000600`, Decision 167). Same `pg_policies` query lists them.

```sql
-- ✅ CORRECT — SELECT only; INSERT blocked
CREATE POLICY "students_read_answers" ON quiz_session_answers
  FOR SELECT
  USING (session_id IN (SELECT id FROM quiz_sessions WHERE student_id = (select auth.uid())));

-- INSERT is denied by having NO INSERT policy at all — that is the whole mechanism.
-- (There is no `no_insert_answers` policy in the schema, and there does not need to be.)

-- These two exist and are PERMISSIVE with a false qualifier, NOT restrictive. They match
-- zero rows, so the outcome is the same as having no policy — they are belt-and-braces,
-- not a guard. A permissive policy can only ADD access; only `AS RESTRICTIVE` removes it.
CREATE POLICY "no_update_answers" ON quiz_session_answers
  FOR UPDATE USING (false);

CREATE POLICY "no_delete_answers" ON quiz_session_answers
  FOR DELETE USING (false);

-- ❌ WRONG — This allows INSERT, which lets students forge is_correct values
CREATE POLICY "students_insert_answers" ON quiz_session_answers
  FOR INSERT
  WITH CHECK (session_id IN (SELECT id FROM quiz_sessions WHERE student_id = auth.uid()));
  -- ^ Removed in migration 006: students must not insert directly

-- ❌ WRONG — a permissive policy with no FOR clause is FOR ALL (SELECT, INSERT, UPDATE, DELETE).
-- It does not "override" no_update/no_delete — those were never protective. It simply ADDS a
-- permitting path, and PostgreSQL ORs permissive policies, so the write is allowed.
-- This is the same mechanism that let an unqualified tenant_isolation defeat the is_admin()
-- write gate on `questions` (migration 20260809000100).
CREATE POLICY "students_own_answers" ON quiz_session_answers
  USING (session_id IN (SELECT id FROM quiz_sessions WHERE student_id = auth.uid()));
  -- ^ This applies to ALL operations, making INSERT/UPDATE/DELETE possible!
```

**Critical rule:** On immutable tables, block all direct writes. A write command is denied when NO permissive policy permits it — so the reliable form is a `FOR SELECT` read policy and no write policy at all:
- `FOR SELECT` — allow reads only; grant no permitting INSERT/UPDATE/DELETE policy

A permissive `WITH CHECK (false)` / `USING (false)` policy does **not** block anything — it matches zero rows, so the outcome is identical to having no policy at all. It is belt-and-braces, not a guard, and would not stop a permitting policy added beside it: an unqualified (`FOR ALL`) `tenant_isolation` on the same table permits the write regardless. To deny a command *on top of* an existing permitting policy you need a RESTRICTIVE policy — `AS RESTRICTIVE ... WITH CHECK (false)` for INSERT, `AS RESTRICTIVE ... USING (false)` for UPDATE/DELETE (the per-command clause rule above binds RESTRICTIVE policies exactly as it binds permissive ones) — which is AND-ed rather than OR-ed.

Write operations go only through SECURITY DEFINER RPCs that enforce business logic.

### RLS Verification Checklist
Before any migration is merged, run:
```sql
-- Verify RLS is enabled
SELECT tablename, rowsecurity, forcerowsecurity
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;
-- Every row must show: rowsecurity = true, forcerowsecurity = true

-- Verify policies exist and have FOR clauses
SELECT tablename, policyname, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;
-- For immutable tables: every policy must have a specific cmd (SELECT, INSERT, UPDATE, DELETE)
-- Never a policy with cmd = NULL (that's ALL operations!)
```

### Red-Team Testing
After schema or Server Action changes, verify RLS actually enforces tenant isolation:
```bash
pnpm --filter @repo/web e2e:redteam
```

This runs a suite of adversarial tests that exploit cross-tenant access, RLS bypass, session forgery, and other attack vectors. If a test fails, the defense doesn't hold — treat as blocking.

### Multiple Permissive SELECT Policies — RPCs Must Scope Explicitly

`public.counted_student_responses` (mig `20261130000850`) is `security_invoker`: the explicit `student_id = (select auth.uid())` scope in readers stays load-bearing through it. A non-invoker view over a student table is forbidden (it runs as owner and returns every org's rows).

PostgreSQL combines multiple **permissive** RLS policies with **OR**. When a table carries more than one permissive `SELECT` policy — typically a narrow per-user policy plus a broader role policy — RLS alone does **not** restrict a read to the calling user. A `SECURITY INVOKER` or `SECURITY DEFINER` function meant to return the **caller's own** rows from such a table MUST add an explicit predicate: `WHERE <owner_col> = (select auth.uid())`, or `WHERE <owner_col> = p_student_id` PAIRED WITH an `auth.uid() = p_student_id` identity guard. The identity guard on its own only validates the parameter — a query keyed on a session id or record id still reads whatever RLS allows, which is the whole defect. The explicit filter is load-bearing, not redundant.

**Why:** `student_responses` has both `students_read_responses` (`student_id = (select auth.uid())`) and `instructors_read_students` (org + admin). `get_student_mastery_stats` (SECURITY INVOKER) aggregated it relying on RLS, so an admin caller received **every** student's counts instead of their own (#540 / red-team BW3). Fix: explicit `WHERE sr.student_id = (select auth.uid())` in the numerator CTE.

**Tables with multiple permissive SELECT policies** (audit when adding an RPC that reads one) — as of 2026-05-26: `student_responses`, `quiz_sessions`, `exam_configs`, `audit_events`; as of 2026-10-26 also `course_enrolments`; as of 2026-11-15 also `student_groups`, `student_group_members`; as of 2026-11-17 also `exam_sitting_candidates`, `exam_sitting_entries` (admin + own-row). The admin policy on `exam_sittings` has no `deleted_at` filter (cancelled sittings are listable), so every admin query on it states its scope. This set GROWS with any migration adding a second permissive SELECT policy, so re-derive it rather than trusting this line:

```sql
-- cmd IN ('SELECT','ALL'): an unqualified CREATE POLICY is FOR ALL and permits SELECT as well,
-- so filtering on cmd='SELECT' alone silently omits tables whose second read path is a FOR ALL policy.
SELECT tablename, count(*) FROM pg_policies
WHERE schemaname = 'public' AND cmd IN ('SELECT','ALL') AND permissive = 'PERMISSIVE'
GROUP BY tablename HAVING count(*) > 1;
```

**Migration discipline:** when porting a client-side Supabase query to an RPC, replicate the old query's explicit ownership filters (`.eq('student_id', userId)`) in SQL — do not assume RLS subsumes them. Admin/org-wide RPCs behind an `is_admin()` gate are intentionally broad and exempt.

Verified repo-wide at promotion (2026-05-26): the only offender was `get_student_mastery_stats` (fixed); all other per-caller readers (`get_daily_activity`, `get_subject_scores`, `list_my_*`, report RPCs) already carry explicit `auth.uid()` scoping.

---

## 4. Correct Answer Stripping (Critical)

**Multiple-choice answer keys are now stored in the `correct_option_id` column (mig 111, #823), not in the `options` JSONB. The `options` field stores only `{id, text}` — the `correct` key is stripped on every write by a trigger. This MUST NEVER reach a student's browser during an active session.**

### The Problem (Pre-Mig-109)
```jsonc
// OLD: stored in JSONB (mig 094 and earlier)
{
  "options": [
    { "id": "a", "text": "Cumulus", "correct": false },
    { "id": "b", "text": "Nimbostratus", "correct": true },  // ← exposed if leaked!
    { "id": "c", "text": "Cirrus", "correct": false },
    { "id": "d", "text": "Altocumulus", "correct": false }
  ]
}
```

### The Fix (Post-Mig-109): Dedicated Column + Trigger
```jsonc
// NEW: stored in dedicated column (mig 111)
{
  "correct_option_id": "b",  // ← privilege-layer REVOKE-gated
  "options": [
    { "id": "a", "text": "Cumulus" },
    { "id": "b", "text": "Nimbostratus" },
    { "id": "c", "text": "Cirrus" },
    { "id": "d", "text": "Altocumulus" }
  ]
}
```

The `correct_option_id` column is **protected by two layers:**
1. **Privilege layer (mig 111):** `REVOKE SELECT (correct_option_id) ON questions FROM authenticated` — direct PostgREST reads return 42501.
2. **Trigger (mig 111):** `trg_sanitize_question_options` strips any stray `correct` key on every write (defense-in-depth for raw SQL/PostgREST writes that bypass the app layer).

### The Fix: Server-Side RPC

All question serving for active sessions must go through a Postgres function that strips the `correct` field:

```sql
-- Latest definition: supabase/migrations/20260702000300_get_quiz_questions_diagram_label.sql
-- (supabase/migrations/ is the sole source of truth; packages/db/migrations/ is frozen/historical.
--  Snippet below is abridged — the current body also returns question_type, dialog_template,
--  blanks_safe, ordering_items_shuffled, diagram_config_public.)

CREATE OR REPLACE FUNCTION get_quiz_questions(p_question_ids uuid[])
RETURNS TABLE (
  id uuid, question_text text, question_image_url text,
  options jsonb,          -- 'correct' field stripped
  subject_code text, topic_name text, subtopic_name text,
  lo_reference text, difficulty text,
  explanation_text text, explanation_image_url text,
  question_number text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  RETURN QUERY
  SELECT q.id, q.question_text, q.question_image_url,
    jsonb_agg(
      jsonb_build_object('id', opt->>'id', 'text', opt->>'text')
      -- 'correct' intentionally excluded
      ORDER BY random()
    ) AS options,
    s.code, t.name, st.name, q.lo_reference, q.difficulty,
    q.explanation_text, q.explanation_image_url, q.question_number
  FROM questions q
  JOIN easa_subjects s ON s.id = q.subject_id
  JOIN easa_topics t ON t.id = q.topic_id
  LEFT JOIN easa_subtopics st ON st.id = q.subtopic_id,
  LATERAL jsonb_array_elements(q.options) AS opt
  WHERE q.id = ANY(p_question_ids)
    AND q.deleted_at IS NULL
    AND q.status = 'active'
  GROUP BY q.id, q.question_text, q.question_image_url,
           s.code, t.name, st.name, q.lo_reference, q.difficulty,
           q.explanation_text, q.explanation_image_url, q.question_number;
END;
$$;
```

**Randomization:** Options are returned in random order via `ORDER BY random()`. This prevents students from memorising positional patterns. Each call produces an independent random arrangement.

**Rule:** Any Server Action or Route Handler that serves questions **during an active session** must use `get_quiz_questions()` — never a raw `SELECT * FROM questions`.

Correct answers are only fetched server-side when validating a submitted answer, never returned to the client during an active session.

**dialog_fill answer-key strip (mig 105/118; hardened mig 125-127, #951):** For `dialog_fill` questions the student-facing `dialog_template` carries `{{n|canonical;syn1;syn2}}` tokens; the serving RPCs (`get_quiz_questions`, `get_vfr_rt_exam_questions`) rewrite each token to a plain `{{n}}` marker via `regexp_replace` so canonicals/synonyms never reach the student (`blanks_safe` is emitted index-only). The token delimiters `{ } | ;` are structural and a value cannot represent them, so an unescaped `}` in a value used to terminate the strip early and leak a partial key. Two layers close this (#951): (1) the **mig-125 `questions_dialog_fill_template_wellformed` CHECK** rejects, at INSERT, any dialog_fill row whose template tokens contain a stray `}`/`|` — the primary leak guard; and (2) the **strip regex is delimiter-hardened** (mig 126/127, value class `(?:[^}]|\}(?!\}))*` anchors on `}}`) as in-RPC defense-in-depth. The CHECK is a superset of the hardened strip's residue, so the two are co-dependent — do not weaken either independently.

**ordering answer-key item ids (mig 20260928000100, #1045):** For `ordering` questions the canonical answer key IS the stored array order of `ordering_items`; each item's `id` is CHECK-enforced to equal `ordering_item_id(text)` (a SHA-256-derived hash of the item's own normalized text, byte-identical to `apps/web/scripts/content-ids.ts` `deriveContentId('o', [text])`). Delivery is a uniform `ORDER BY random()` shuffle and is never re-sampled away from the canonical order (Decision 106).

**diagram_label answer-key ids (mig 20261106000100, #1215):** Label `id` is CHECK-enforced to `'l1' || substr(ordering_item_id(text), 3)` and zone `id` to the derivation of `(image_ref, canonical index)` with zones ascending, byte-identical to `deriveLabelId` / `deriveZoneId` in `apps/web/scripts/diagram-content.ts`. Sorting delivered label ids therefore yields no pairing.

### Post-Session Exception: Invigilation Report RPCs (#1924)

`get_invigilation_report_session`, `list_invigilation_report_answers`, `list_invigilation_report_questions`, `get_invigilation_report_answer_keys` (mig `20261203000300`) return a finished attempt's report to staff. Guard: `private.invigilation_report_guard` = `sitting_staff_guard` → `invigilated_attempt` → the attempt's own `ended_at IS NOT NULL AND deleted_at IS NULL` (one token `sitting_not_found`). Other candidates of the sitting may still be writing. Instructors cannot be candidates (`resolve_sitting_students` requires `role = 'student'`), so the Study Mode Exception item 6 (mid-exam answer-oracle guard) does not apply. `list_invigilation_report_questions` returns no key and only questions this session answered (1-500 ids). A voided attempt returns NULL score fields only.

### Post-Session Exception: Report RPCs (Mig 109, #823)

Post-session report queries may read the `correct_option_id` from questions server-side, provided:

1. The query verifies the session is **completed** (`ended_at IS NOT NULL` — student has already answered all questions)
2. The correct option ID is returned only as a scalar (`a`, `b`, `c`, or `d`) — never as a boolean or nested in options
3. The query runs in a **Server Component** (data never hits the client as raw DB rows)

**Implementation:** Use `get_report_correct_options()` (mig 114) or `get_vfr_rt_exam_results()` (mig 115) RPCs to fetch correct option IDs. These RPCs:
- Require `ended_at IS NOT NULL` or `session already ended` checks before reading the key
- Return the option ID only (not the full row with the column exposed)
- Run as `SECURITY DEFINER` (postgres owner), which bypasses the privilege-layer REVOKE
- Enforce student/owner scoping in SQL so the caller cannot read another student's answers

**Why it's safe:** The privilege layer (`REVOKE SELECT (correct_option_id)`) prevents accidental exposure via direct PostgREST reads (42501 on `.select('correct_option_id')`). The RPC-only path means the answer key reaches the client **only after the session ends**, when feedback is intended. Direct `SELECT *` from `questions` never returns `correct_option_id` anyway — it's not in the `authenticated` role's granted columns.

This is intentional feedback — showing which answer was correct after the student has answered is the core learning loop, not a data leak.

### Study Mode Exception: On-Demand Answer Keys (`start_discovery`, mig `20261020000100`)

> **UI label:** this feature is surfaced as **Discovery** (first/default segment of the New Quiz `ModeToggle`). The action and internal identifiers remain `study`/`startStudy`; the start RPC is `start_discovery`.

Study Mode is a **self-paced MC flashcard practice surface** where students request questions on-demand and are shown the correct answer immediately, with no score. The Study flow runs on a **real ephemeral `mode='discovery'` `quiz_sessions` row** (#1011, §11d) created by `start_discovery` (mig `20261020000100`, #1548); it is non-resumable and nothing-scored. `start_discovery` returns MC questions WITH `correct_option_id` and `explanation_text` in its response payload (ids and payload come from one statement). This is **DELIBERATE answer-key exposure** — equivalent to the post-session report loop but triggered on-demand. It is the only Study/Discovery answer-key path; `get_study_questions` and `start_discovery_session` were dropped in #1548 PR3.

**Exam-integrity is NOT automatic here** — it is enforced by the single-active-session check below. Mock, internal, and VFR-RT exams grade from the **same org MC pool**, and the exam runner legitimately hands the client each question's `id` (`get_quiz_questions` / `get_vfr_rt_exam_questions` return `q.id`). Without a guard, a student mid-exam could start Discovery and read the answer keys of their live exam's questions — a mid-exam answer oracle that would nullify the practice-only guard in `check_quiz_answer` (mig 117).

**Guard set (`start_discovery`, SECURITY DEFINER, `SET search_path = public, pg_temp`, EXECUTE TO `authenticated`; REVOKE FROM PUBLIC, anon):**
1. Auth check `not_authenticated` + active-user gate `user_not_found_or_inactive` (security.md rules 7 + 12)
2. Own-org explicit join (`q.organization_id = v_org_id`; the owner `postgres` has BYPASSRLS) so a foreign-org ID cannot leak
3. Soft-delete + status filters — `q.deleted_at IS NULL AND q.status = 'active'` (required; see note below)
4. Type filter — `q.question_type = 'multiple_choice'`
5. Options returned in **stored order** (no shuffle — the answer is visible anyway)
6. **Mid-exam answer-oracle guard** — the single-active-session check (§11d): any live (`ended_at IS NULL AND deleted_at IS NULL`) session of a mode other than `discovery`, exam modes included, raises `another_session_active` before the payload is returned. Deny-by-default (`qs.mode <> 'discovery'`), so a future exam-like mode is blocked automatically. The caller's own `discovery` row is excluded so a restart replaces it (soft-deletes it) instead of self-tripping. The `unique_violation` handler also raises `another_session_active` (no replay branch). Red-team coverage: Vectors JA (mock_exam), JI (quick_quiz), JJ (internal_exam, vfr_rt_exam, smart_review). An empty draw returns `session_id` null before this check and has no side effect.

**§15 carve-out does NOT apply.** `start_discovery` draws by filter, not from an immutable, write-once boundary (§15), so the soft-delete filter and `status='active'` guard are **REQUIRED** — a caller must not be able to surface a soft-deleted or retired question's answer key.

**Why it's safe:** The privilege layer (`REVOKE SELECT (correct_option_id)`) still prevents accidental exposure via direct PostgREST reads (42501). `start_discovery` is the *intended* path for answer keys in this context. The single-active-session check (item 6) ensures the keys can never be read while a graded exam is in progress, so the immediate-feedback design has no exam-integrity impact. Outside an exam, students requesting questions they already know the answer to is the intended behavior — not a failure mode.

---

## 5. Service Role Key

The service role key **bypasses RLS entirely**. It must never reach a browser.

| Key | Where it lives | Who can use it |
|-----|---------------|----------------|
| `SUPABASE_ANON_KEY` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` — safe in browser | Client-side Supabase queries (subject to RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only env var, never `NEXT_PUBLIC_` | Server Actions, migration scripts, import tool only |

```ts
// packages/db/src/admin.ts — server-only, never import in client components
import { createClient } from '@supabase/supabase-js'

if (typeof window !== 'undefined') {
  throw new Error('admin client must not be used in the browser')
}

export const adminClient = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!  // no NEXT_PUBLIC_ prefix
)
```

---

## 6. Security Headers

Configure in `apps/web/next.config.ts`:

```ts
const isDev = process.env.NODE_ENV !== 'production'
// Allow localhost connections in production builds that target local Supabase (E2E CI)
const isLocalSupabase = process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith('http://localhost')
const allowLocal = isDev || isLocalSupabase

const securityHeaders = [
  { key: 'X-DNS-Prefetch-Control',    value: 'on' },
  { key: 'X-Frame-Options',           value: 'DENY' },
  { key: 'X-Content-Type-Options',    value: 'nosniff' },
  { key: 'Referrer-Policy',           value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy',        value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      // Development: allows unsafe-eval for Next.js HMR
      // Local Supabase: allows localhost connections (dev + E2E CI with local target)
      // Production (remote): blocks unsafe-eval and localhost, allows Supabase only
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob: https://*.supabase.co${allowLocal ? ' http://localhost:* http://127.0.0.1:*' : ''}`,
      "font-src 'self'",
      `connect-src 'self' https://*.supabase.co wss://*.supabase.co${allowLocal ? ' http://localhost:* http://127.0.0.1:* ws://localhost:*' : ''}`,
      "frame-ancestors 'none'",
    ].join('; '),
  },
]
```

**Per-route override.** `/auth/set-password` carries `Referrer-Policy: no-referrer` (second `headers()` entry in `apps/web/next.config.ts`; the last matching entry wins) so the `token_hash` query does not leak via `Referer`; `headers()` returns the global group plus this override.

**Edge Middleware responses (3xx redirects, 4xx/5xx errors).** Next.js `headers()` only applies to routed responses; middleware-emitted responses bypass it. `apps/web/proxy.ts` re-emits the static headers on every response it BUILDS ITSELF, via `applySecurityHeaders` (the `res.headers.set` block at the top of the file; read it rather than trusting a count here, since a new header joins it). Coverage is complete and rests on a funnel, not on repetition: every redirect exit returns through the shared `redirectWithCookies` helper, which applies them once. The invariant to preserve is therefore the funnel — a hand-built `NextResponse` that bypasses `redirectWithCookies` must call `applySecurityHeaders` itself or it ships with no CSP and no HSTS. Those responses get a **reduced CSP** of `default-src 'none'; frame-ancestors 'none'` (not the full routed-response CSP). The reduction is intentional: no scripts execute on a 3xx/4xx/5xx, so locking `default-src` to `'none'` is at least as strict as the routed policy and prevents accidental subresource loading on error pages. `frame-ancestors 'none'` matches the routed CSP so legacy browsers ignoring `default-src` still see the framing deny intent. The red-team spec `apps/web/e2e/redteam/header-validation.spec.ts` asserts both response classes; do not assume routed-response CSP rules apply to middleware responses when reviewing security changes.

---

## 7. Input Validation

**Rule: Validate at every trust boundary. Trust nothing from the client.**

- All Server Actions must validate input with Zod before touching the database. Use `safeParse()` or wrap `.parse()` in try/catch — bare `.parse()` throws a `ZodError` that escapes the typed return contract.
- All Route Handlers must validate body, query and path params with Zod
- Never use `as SomeType` to cast unvalidated external data
- Escape `%` and `_` wildcards before interpolating user input into `.ilike()` / `.like()` calls — use an `escapeLike()` helper. This is not SQL injection (PostgREST parameterizes), but it prevents users from broadening query scope via wildcard characters.
- **`start_quiz_session.p_question_ids` array cap** — `start_quiz_session` enforces a 500-element cap at the DB layer (`too_many_questions`, mig 086 / #275). The Server Action Zod schema enforces the same cap so a direct RPC caller cannot bypass it to mount a resource-exhaustion attack.

```ts
// Pattern for every Server Action
'use server'
import { z } from 'zod'

const CheckAnswerSchema = z.object({
  questionId: z.uuid(),
  sessionId:  z.uuid(),
  selectedOptionId: z.enum(['a', 'b', 'c', 'd']),
})

export async function checkAnswer(raw: unknown) {
  const parsed = CheckAnswerSchema.safeParse(raw)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  // ... proceed with parsed.data only
}
```

### Route Handler reads

Client-initiated reads (after render, on interaction or focus, polling) are GET Route Handlers (`route.ts`). Not covered: `apps/web/app/auth/**` handlers, webhooks, and `apps/web/app/api/version/route.ts` (public, returns no user data). Routes: `/api/internal-exam/entry-status`, `/api/internal-exam/session-status` (the caller's own `quiz_sessions` row by `?sessionId`, read with the user client and an explicit `student_id` predicate; 404 for absent, foreign, soft-deleted and non-`internal_exam` rows; no item 1 exception). Every one:

1. GET only, no side effects.
   Exception: `/api/internal-exam/entry-status` calls `list_my_active_internal_exam_codes`, whose body runs `private.close_expired_sittings(v_org)` (each call closes at most 3 day-ended sittings, `FOR UPDATE SKIP LOCKED`; the only write the handler permits).
2. Lives outside the `proxy.ts` matcher (e.g. `apps/web/app/api/**`). Calls `verifySessionUser()` first; returns 401 JSON when unauthenticated. Then enforces, itself, the two gates `proxy.ts` applies to `/app/*` by redirect, returning 403 JSON instead: the `__recovery_pending` cookie is `1`, or the `__consent_u` cookie (`CONSENT_COOKIE`) does not equal `buildConsentCookieValue(userId)` (`apps/web/lib/consent/check-consent.ts`). The client reloads the page on a 403, after two consecutive 401s, or when the list gains a sitting code. Never delegated to `proxy.ts`.
3. Parses query and path params with Zod `safeParse`; returns 400 on failure.
4. Applies the same answer-stripping as the equivalent RPC (§4).
5. Applies the same active-user gate, tenant scope (§13) and soft-delete filter as the equivalent RPC.
6. Returns sanitized errors; never `error.message`.
7. No CORS headers; `Cache-Control: private, no-store`; no `force-static`.
8. Ships a co-located `*.integration.test.ts` per `.from()` / `.rpc()` site.

---

## 8. Secret Management

| Environment | Secret location |
|-------------|----------------|
| Local dev   | `apps/web/.env.local` (gitignored — see `.gitignore`) |
| Production  | Vercel Environment Variables (encrypted at rest) |
| CI/CD       | GitHub Actions secrets (never in workflow YAML) |

**`.gitignore`:** `.env*` except `.env.example`, plus `*.pem` and `*.key`. Derive: `git check-ignore -v <path>`.

**No pre-commit secret scan.** Pushes are checked by:
- the pre-push security-auditor (`.claude/hooks/run-security-auditor.sh`), fail-closed. An LLM review, not
  a scan: above `MAX_DIFF_LINES` it reviews only security-path globs, truncated if still over. Its secret-literal grep
  runs only when the LLM call times out or fails: `grep -n 's[k]_live_' .claude/hooks/run-security-auditor.sh`.
- GitHub secret scanning with push protection: `gh api repos/okpilot/lmsplus_v2 -q .security_and_analysis`.
- CodeRabbit's `no-secrets` custom check (`.coderabbit.yaml`).

---

## 9. Rate Limiting

Configure in Supabase dashboard (Auth → Rate Limits):

| Endpoint | Limit |
|----------|-------|
| Sign-in attempts | Prod: Supabase dashboard (Auth → Rate Limits); local: 30 per 5 min per IP (`supabase/config.toml` `sign_in_sign_ups`) |
| Password reset | 3 per hour per account, enforced in-app via Auth `app_metadata` (Decision 103) |
| Token verification | Prod: 20 per 5 min per IP (`rate_limit_verify`, Decision 152); local: 30 (`token_verifications`) |

Proxy-level limiting (add to `apps/web/proxy.ts`):
```ts
// Use Vercel's built-in rate limiting or upstash/ratelimit for:
// - /api/* routes: 60 req/min per IP
// - /auth/* routes: 5 req/min per IP
```

---

## 10. Audit Log

Compliance requires attendance, progress test scores, and final exam results to be auditable by a CAA inspector.

### Audit Events Table

```sql
CREATE TABLE audit_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  actor_id        uuid NOT NULL REFERENCES users(id),
  actor_role      text NOT NULL,
  event_type      text NOT NULL,   -- see event types below
  resource_type   text NOT NULL,   -- 'quiz_session' | 'lesson_session' | 'user' etc.
  resource_id     uuid,
  metadata        jsonb,           -- event-specific data
  ip_address      inet,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- Audit log is append-only: no UPDATE or DELETE ever
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "audit_no_update" ON audit_events FOR UPDATE USING (false);
CREATE POLICY "audit_no_delete" ON audit_events FOR DELETE USING (false);
-- Block all direct client INSERTs. Only SECURITY DEFINER RPCs can write audit events.
CREATE POLICY "audit_no_direct_insert" ON audit_events
  FOR INSERT WITH CHECK (false);
-- Admin-only audit log (mig 20261115000400, #1776, Decision 235). Instructors read only their own events (audit_read_own).
CREATE POLICY audit_read_admins ON audit_events
  FOR SELECT TO authenticated
  USING (
    (SELECT is_admin())
    AND organization_id IN (
      SELECT u.organization_id FROM users u
      WHERE u.id = (SELECT auth.uid()) AND u.deleted_at IS NULL
    )
  );
-- audit_read_own (actor_id = auth.uid()) lets any caller read their own events (GDPR Art. 15).
```

### Required Event Types

| Event | Trigger |
|-------|---------|
| `student.login` | Successful email + password sign-in (via `record_login()` RPC, 60s rate-limited) |
| `user.password_changed` | User sets or changes their own password (via the `setPasswordFromLink`, `resetOwnPassword` or `changePassword` Server Action, recorded by `record_auth_event()` RPC through `recordOwnPasswordSet`) |
| `user.password_reset` | Whitelisted in `record_auth_event()`; emitted by admin Send/Resend (`sendLoginInstructions`) when the set-password token is issued — emitters: `git grep -n "user.password_reset" -- apps/web ':!*.test.*'` |
| `user.deactivated` | Admin deactivates a student account (via `toggleStudentStatus` deactivate path, recorded by `record_auth_event()` RPC) |
| `user.created` | Admin creates a new student account (via `createStudent` Server Action, recorded by `record_auth_event()` RPC) |
| `user.enrolments_changed` | An admin replaces a user's course enrolments (via `set_user_enrolments()` RPC, migrations `20261027000100`, `20261028000500`; metadata `{added, removed, sessions_ended, saved_cleared}`; none when the set is unchanged and the sweep ended nothing) |
| `user.login_instructions_sent` | Admin sends/resends login instructions (set-password link) to a student or instructor (via `record_login_instructions_sent()` RPC, migration `20260925000100`) |
| `quiz_session.started` | Student begins any quiz mode |
| `quiz_session.saved` | Student parks an open practice quiz (`save_quiz_for_later`; none on an idempotent re-save) |
| `quiz_session.resumed` | Student resumes a saved quiz or re-opens their own open practice quiz (`resume_saved_quiz`; metadata `already_active`) |
| `quiz_session.saved_discarded` | Student discards a saved quiz (`discard_saved_quiz`) |
| `quiz_session.batch_submitted` | Student finishes a practice session via `finish_quiz_session` (score recorded) |
| `exam.started` | Mock exam begins |
| `exam.completed` | Mock exam ends (score + pass/fail recorded) |
| `exam.expired` | Mock exam past deadline auto-completed (Layer 1) |
| `internal_exam.code_issued` | Admin issues a sitting code (`issue_sitting_exam_codes`); legacy rows only for pre-2e codes (`issue_internal_exam_code` dropped, mig `20261119000100`) |
| `internal_exam.started` | Student consumes a code; new `internal_exam` session created; metadata carries `sitting_id`, `sitting_entry_id` (null for legacy codes) |
| `internal_exam.completed` | Internal-exam session submitted (score + pass/fail recorded) |
| `internal_exam.expired` | Internal-exam session ended past deadline (Layer 1) or via admin void of an active session |
| `internal_exam.code_voided` | Admin voids a code or staff (admin or the sitting's invigilator) ends an attempt as technical (`end_internal_attempt`) (always written; the ordinary admin void of an active attempt pairs it with `internal_exam.expired`; a technical end pairs with `internal_exam.attempt_ended`, no `expired`) |
| `internal_exam.attempt_ended` | `end_internal_attempt` ends a running attempt (resource `quiz_session`; metadata `{sitting_id, student_id, reason}` where reason is `misconduct` or `technical`; no `end_reason_text`) or `end_finished_attempt_misconduct` (admin, finished attempt; metadata adds `was_finished: true`; no text); `actor_role` is the caller's role (`admin` or `instructor`); `quiz_sessions.end_actor` stores `admin` or `invigilator`; `technical` also writes `internal_exam.code_voided` (resource `internal_exam_code`; metadata `{reason: attempt_ended_technical, was_consumed, session_ended, sitting_id, student_id}`) |
| `question.created` | Instructor adds a question |
| `question.edited` | Instructor modifies a question |
| `question.deleted` | Instructor deletes a question |
| `syllabus.item_deleted` | Admin soft-deletes an `easa_subjects` / `easa_topics` / `easa_subtopics` row (`soft_delete_syllabus_item()` RPC, migration `20261107000100`; metadata `{code, name}`) |
| `student_group.created` | Admin creates a student group (`create_student_group()` RPC, migration `20261115000200`; metadata `{name}`) |
| `student_group.updated` | Admin renames or redescribes a group (`update_student_group()` RPC; metadata `{old_name, name, old_description, description}`; none when nothing changed) |
| `student_group.deleted` | Admin soft-deletes a group and its active memberships (`delete_student_group()` RPC; metadata `{name, members_removed, user_ids}`) |
| `student_group.members_added` | Admin adds students to a group (`add_student_group_members()` RPC, migration `20261115000300`; metadata `{user_ids}`; none when 0 added) |
| `student_group.members_removed` | Admin removes students from a group (`remove_student_group_members()` RPC; metadata `{user_ids}`; none when 0 removed) |
| `exam_sitting.created` | Admin creates a sitting (`create_exam_sitting()`, #1777; metadata `{scheduled_at, mode, invigilator_id, permitted_materials_set}`) |
| `exam_sitting.updated` | Admin changes time, mode or materials (materials not sent by product code, Decision 260) (`update_exam_sitting()`; metadata `{scheduled_at:{old,new}, mode:{old,new}, permitted_materials_changed, codes_restamped}`; none when nothing changed) |
| `exam_sitting.invigilator_reassigned` | Invigilator changed (`update_exam_sitting()`; metadata `{from, to}`) |
| `exam_sitting.started` | `start_exam_sitting()`; metadata `{codes_restamped, invigilator_active, entries_without_code}` |
| `exam_sitting.entry_admitted` | `admit_sitting_entry()`; resource = the sitting; metadata `{entry_id, user_id, subject_id, remote}`; one row per entry (re-admit writes none) |
| `exam_attempt.note_added` | `add_attempt_note()`; resource = the session; metadata `{note_id, sitting_id, student_id}`; never the text |
| `exam_attempt.note_edited` | `edit_attempt_note()`; metadata `{note_id, sitting_id, student_id}`; never new or previous text; a no-op edit writes none |
| `exam_attempt.note_deleted` | `delete_attempt_note()`; metadata `{note_id, sitting_id, student_id}` |
| `exam_sitting.incident_added` | `add_sitting_incident()`; resource = the sitting; metadata `{incident_id, category}`; never the text |
| `exam_sitting.incident_edited` | `edit_sitting_incident()`; resource = the sitting; metadata `{incident_id, category}`; never new or previous text; a no-op edit writes none |
| `exam_sitting.incident_deleted` | `delete_sitting_incident()`; resource = the sitting; metadata `{incident_id}` |
| `exam_sitting.closed` | `close_exam_sitting()` or lazy auto-close; metadata `{codes_voided, attempts_running, absent_count, automatic}` |
| `exam_sitting.cancelled` | `cancel_exam_sitting()` or lazy auto-cancel of a never-started sitting; metadata `{codes_voided}` plus, when automatic, `{automatic, reason, emailed_codes_pending_notice}` |
| `exam_sitting.candidates_added` | `add_exam_sitting_candidates()`; metadata `{added, skipped_existing, skipped_deactivated, group_ids}` |
| `exam_sitting.candidates_removed` | `remove_exam_sitting_candidates()`; metadata `{removed, entries_removed, codes_voided}` |
| `exam_sitting.entries_removed` | `remove_exam_sitting_entries()`; metadata `{entry_ids, removed, codes_voided}` |
| `exam_sitting.entry_auto_removed` | A passed pair's entry removed on a read path (`prune_passed_entries`); metadata `{entry_id, user_id, subject_id, sitting_id, passing_session_id, passed_at}`; `resource_id` = sitting |
| `exam_sitting.entries_added` | `add_exam_sitting_entries()`; metadata counts only `{added, skipped_existing, skipped_not_candidate, skipped_deactivated, skipped_not_enrolled, skipped_passed, skipped_entered_elsewhere, skipped_attempt_running}`; written also when `added` is 0 |
| `exam_sitting.notice_emailed` | `record_exam_sitting_notice()`; one row per id, metadata `{kind, code_id or entry_id, student_id}` |

`internal_exam.code_issued` for a sitting code (`issue_sitting_exam_codes()`) carries metadata `{sitting_id, entry_id, subject_id, student_id, expires_at}`; no `code` key, ever. `internal_exam.code_voided` gains reasons `sitting_closed`, `sitting_cancelled`, `entry_removed`, `passed_elsewhere`, `reissued_after_expiry`, `attempt_ended_technical`, plus the admin's free-text reason (1–500 chars, those six tokens refused with `invalid_input`) from `void_sitting_code` (metadata `{reason, was_consumed, sitting_id, entry_id, student_id, subject_id}`). `exam_sitting.closed` carries an `automatic` flag (true when a lazy read path wrote it); an automatic `exam_sitting.cancelled` carries `automatic: true`, a manual one has no flag.

### Write-on-read RPCs (sittings, #1777)

`list_exam_sittings`, `get_exam_sitting_summary`, `start_exam_sitting`, `list_my_active_internal_exam_codes` and `list_my_invigilation_sittings` (lazy close), `get_invigilation_sitting` and `list_invigilation_roster` (lazy close, and their own sitting through the core when it is open and day-ended; an effectively cancelled sitting raises `sitting_not_found` before any write to that sitting), `get_exam_sitting_summary` / `get_invigilation_sitting` / `list_invigilation_roster` / `admit_sitting_entry` / `start_exam_sitting` (prune), and a lazy or manual close of an open sitting (prune, via `close_exam_sitting_core`), are the only sanctioned write-on-read RPCs; `issue_sitting_exam_codes` is a mutating RPC that also runs the prune first. Idempotency basis: `private.close_exam_sitting_core` is a no-op on closed or cancelled sittings and takes a plain `FOR UPDATE`; `private.close_expired_sittings` selects at most 3 sittings per call with `LIMIT 3 … FOR UPDATE SKIP LOCKED`; `get_exam_sitting_summary`, `get_invigilation_sitting` and `list_invigilation_roster` also close their own requested sitting through the core, so each can close up to 4 per call; a lost write is redone by the next call. `start_exam_sitting` run by an instructor invigilator executes the org-wide lazy close (`close_expired_sittings`, up to 3 sittings; actor = each sitting's `started_by`, else `created_by`) and the prune of its own sitting with the instructor as actor.

---

## 11. Exam Session Integrity

Mock exam sessions are single-use. A `quiz_session` with `mode = 'mock_exam'` must enforce:

1. **Single activation** — once `started_at` is set, cannot be reset
2. **No answer changes** — `student_responses` is immutable (no UPDATE policy)
3. **Time enforcement** — exam end time is set server-side at `started_at + time_limit_seconds`. Server validates no answers accepted after `started_at + time_limit_seconds` + 30 s grace; item 5 covers `extra_seconds` at the SQL sites.
4. **Question set locked** — question IDs are written to `quiz_sessions.config` at session start and cannot change mid-session
5. **Extension via `extra_seconds`** — an invigilator-set deadline extension (0-1800 s, `internal_exam` only, CHECKs `quiz_sessions_extra_seconds_range` and `quiz_sessions_extra_seconds_internal_chk`) is honoured by the SQL deadline sites via `private.session_deadline` (grace 30 s); derive: `git grep -n 'session_deadline(' -- supabase/migrations`. The app (`isExamOverdue`, countdown) honours it via `apps/web/lib/session-deadline.ts`; the session loader passes `extra_seconds` to the countdown. The column has no `authenticated` UPDATE or INSERT grant: a student-direct write returns 42501. Writers: postgres / SECURITY DEFINER / `service_role`. `private.session_deadline`: EXECUTE revoked from PUBLIC, anon, authenticated.

```sql
-- Enforce single-use exam sessions (via trigger, not RLS — NEW/OLD are trigger-only)
CREATE OR REPLACE FUNCTION prevent_exam_restart()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.mode = 'mock_exam' AND OLD.started_at IS NOT NULL
     AND NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'Cannot restart a mock exam session';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_exam_no_restart
  BEFORE UPDATE ON quiz_sessions
  FOR EACH ROW EXECUTE FUNCTION prevent_exam_restart();
```

---

## 11a. Server Action Session Ownership

Any Server Action that operates on a quiz session or its questions must verify **both** ownership and membership before proceeding — RLS alone is not sufficient because Server Actions run with the user's session token but accept arbitrary input.

**Required checks (in order):**
1. `quiz_sessions.student_id = auth.uid()` — session belongs to the authenticated user
2. `quiz_sessions.ended_at IS NULL` — session is still active
3. `quiz_sessions.deleted_at IS NULL` — session is not discarded
4. `questionId IN session.config.question_ids` — question belongs to this session

**Enforced in:** the RPCs. `checkAnswer` and `checkNonMcAnswer` run no app-side pre-select: `check_quiz_answer` and `check_non_mc_answer` enforce checks 1–3 in one session lookup and check 4 by raising `question % does not belong to session %`. `finish_quiz_session` takes no question id: it scopes the session by `student_id = auth.uid()` (check 1), raises `session_saved` when `saved_at` is set and `session_discarded` when `deleted_at` is set (check 3), replays the stored result when `ended_at` is set instead of rejecting (check 2), and grades only progress rows in `config.question_ids` (check 4). `saveQuizAnswer`, `saveQuizPosition` and `claimQuizSession` run no app-side pre-select: their RPCs enforce checks 1–3 in `_lock_session_for_progress`; `saveQuizAnswer` and `saveQuizPosition` enforce check 4 by raising `question_not_in_session` (`claimQuizSession` takes no question id).

**Runtime guard:** When reading `config.question_ids` from the DB, use `Array.isArray()` before `.includes()` — the `as unknown as` TypeScript cast provides no runtime guarantee against malformed JSONB.

---

## 11b. Internal Exam Mode

`mode = 'internal_exam'` reuses the mock-exam integrity rules above (single activation, immutable responses, server-side deadline, locked question set) and adds:

- **Code-gated entry.** Sessions can only start via `start_internal_exam_session(p_code, p_declaration_version)`. The RPC validates `code_not_yours`, `code_voided`, `code_already_used`, `code_expired`, `not_admitted`, and consumes the code with a race-safe `WHERE consumed_at IS NULL` clause. There is no client-side path that bypasses code validation.
- **Single-use codes.** `internal_exam_codes` has no INSERT, UPDATE, or DELETE RLS policy for the authenticated role — writes happen only via SECURITY DEFINER RPCs (`start_internal_exam_session`, `void_internal_exam_code`, `record_internal_exam_code_emailed`, `update_exam_sitting`, `start_exam_sitting`, `issue_sitting_exam_codes` (INSERT via the non-DEFINER helper `private.insert_internal_exam_code`), and the non-DEFINER helper `private.void_unused_sitting_codes` (also called by the cancel, close, prune and remove paths); re-derive with `git grep -lE '(INSERT INTO|UPDATE) (public\.)?internal_exam_codes' -- supabase/migrations`). FORCE ROW LEVEL SECURITY (migration `20260429000009`) is not a control here: the owner `postgres` has BYPASSRLS. Migration `20260521000004` additionally `REVOKE UPDATE ON internal_exam_codes FROM authenticated` for defense-in-depth at the GRANT layer.
- **Plaintext code storage.** Codes are stored unhashed because the active-code window is short (24h, or to the end of the sitting day for a sitting code; single-use) and admins must be able to re-display a code they just issued. Codes are never returned to students through any read-path query — students fetch their active codes via the `list_my_active_internal_exam_codes()` SECURITY DEFINER RPC, which omits the `code` column from its return signature. The student SELECT RLS policy was dropped in migration `20260521000004` (closes #577), so direct PostgREST reads on `internal_exam_codes` now return 0 rows for the authenticated role; the RPC is the only sanctioned read path. The student "Available" tab lists active codes by subject + expiry only, never the code value.
- **Admin void = no result.** Voiding a consumed code with an active session ends it, sets `voided_at`, grades nothing and writes no student progress. The RPC refuses to retroactively change a session whose `ended_at` is already set (`cannot_void_finished_attempt`).
- **No discard.** Server Action `discardQuiz` rejects the modes in `NON_DISCARDABLE_MODES` (`apps/web/app/app/quiz/actions/_discard-guard.ts`). At the DB layer, `students_update_sessions` excludes the same modes from its `USING` (mig `20261015000100`, red-team IE), so a direct PostgREST soft-delete matches 0 rows. The student-side discard button is hidden by mode in the session header. Internal-exam attempts are auditable artefacts and cannot be removed by the student.
- **No flag during internal exam.** Server Action `toggleFlag` rejects flagging when the caller has an active `internal_exam` session (`ended_at IS NULL AND deleted_at IS NULL`) — derived server-side from the caller's own session, so it holds against a direct call. The runner flag button is hidden by mode, and the internal-exam report drops the flag UI entirely (no `ReportFlagProvider`), so there is no post-exam flag path on that report either. Because the guard is global-per-student (it looks for *any* live internal_exam session, not a specific question), while an internal exam is live *all* flag toggles are rejected — including from a past practice-report tab reachable by URL — a benign, security-positive consequence (the `cannot_flag_internal_exam` sentinel is never surfaced to the user; the client swallows it). Outside a live internal exam, mock-exam and practice flagging are unchanged.
- **Admin-only issue/void.** `issue_sitting_exam_codes`, `void_sitting_code` and `void_internal_exam_code` gate via `is_admin()` AND org-scope; `void_internal_exam_code` refuses a sitting code unless its attempt is running (Decision 264) (`sitting_code`, mig `20261119000200`). `start_internal_exam_session` requires `code.student_id = auth.uid()` — students cannot redeem another student's code.
- **Sitting codes (#1777).** Sitting codes are issued only by `issue_sitting_exam_codes` (admin-only, one live code per entry, expiry 23:59:59.999999 UTC of the sitting day); the issue and preview results and the audit rows carry no plaintext code. `list_exam_sitting_roster` and `list_invigilation_roster` (also `email`; NULL for instructors; `code_expires_at`, `code_emailed_at` to all staff, Decision 299) return the plaintext code to admins only (same exposure as the admin codes tab), never to instructors or students, and only while the code is unvoided and consumed or unexpired. Redemption (`start_internal_exam_session`) is refused unless the sitting is open and its UTC day has not ended (`sitting_not_open`), the entry is admitted (`not_admitted`, mig `20261129000410`; a sitting code requires a declaration version matching the sitting mode: omitted or NULL raises `declaration_required` (mig `20261129000420`), a mismatch `invalid_declaration_version`; `quiz_sessions.declaration_version` / `declaration_accepted_at` have no `authenticated` UPDATE grant) and, checked after the active-session guard (`private.sitting_pass_gate`), the student has not passed the subject (`already_passed`); lock order is sitting `FOR SHARE`, entry `FOR SHARE`, then code `FOR UPDATE`, the start RPC's lock order; every writer that locks the sitting and an entry or code takes the sitting lock first (the legacy `void_internal_exam_code` takes no sitting lock). Cancel is admin-only; start and close are admin or the sitting's invigilator (Decision 274). Start is refused before the sitting's UTC day (`sitting_not_due`). Disabling, soft-deleting or moving (subject or org) an exam config is blocked by `trg_exam_config_sitting_block` while a scheduled or open sitting whose UTC day has not ended uses it (`exam_config_in_use`). Both rosters (`list_exam_sitting_roster`, `list_invigilation_roster`) and the Print codes page (`/app/admin/internal-exams/sittings/{id}/print`: admin-only, 404 unless the sitting is scheduled or open and its UTC day has not ended) are the only sitting-scoped plaintext-code reads besides the email path (`getSittingCodesForEmail` bulk, `getInternalExamCodeForEmail` one code), which reads the plaintext only to email it to its own student; the admin codes tab (`apps/web/app/app/admin/internal-exams/queries.ts`) also reads `code` for every code of the org, sitting codes included. `voidSittingCode` calls `void_sitting_code` (admin-only, audited): it takes the sitting lock (editable sitting only: `sitting_closed`, `sitting_day_ended`) and refuses a consumed code (`code_in_use`), a voided code (`code_voided`) and a code of another sitting (`code_not_found`); it never ends a session. The legacy `void_internal_exam_code` (admin codes tab) takes no sitting lock. It refuses the system tokens (`sitting_closed`, `sitting_cancelled`, `entry_removed`, `reissued_after_expiry`, `passed_elsewhere`, `attempt_ended_technical`) with `invalid_input` (mig `20261119000200`; `attempt_ended_technical` mig `20261130000500`), as `void_sitting_code` does — three notice readers key on `sitting_cancelled`, so free text must not be able to forge one. `voidInternalExamCode` also runs `checkSittingCode` (`apps/web/app/app/admin/internal-exams/actions/sitting-code-guard.ts`) before the RPC as an app-side pre-check that refuses a reserved reason for EVERY code, legacy ones included, before it looks the code up (`RESERVED_VOID_REASONS`, `packages/db/src/schema.ts`).

### Known residual exam-mode vectors (red-team AJ: document-only / AL: constraint-enforced)

These two **LOW-severity** vectors from the exam-mode red-team review (issue #517) are bounded away from the high-value student-facing threats in §1, so neither has a dedicated automated red-team test yet. They differ in current enforcement state: **AJ** is document-only (an admin-only action inside the admin's own org — a trusted boundary, not student-reachable, no answer exposure or privilege escalation), while **AL**'s data-integrity invariant is already enforced by a DB-level partial unique index — only a cosmetic error-message refinement remains. The residual hardening for each is tracked (AJ → #755, AL → #754); the entries below record the current state and the concrete refinement each issue will apply.

- **AJ — Admin can reactivate a soft-deleted config outside `upsert_exam_config`, bypassing its controlled de-duplication path. ENFORCED (mig 089, #755).** `exam_configs` enforces one active config per (org, subject) via the partial unique index `uq_exam_configs_org_subject_active … WHERE deleted_at IS NULL` (migration `20260411000007`). An admin who directly `UPDATE`s a soft-deleted config to clear `deleted_at` — instead of going through `upsert_exam_config` — reactivates it without the RPC's soft-delete-aware lookup and conditional insert/update branch. The partial unique index still applies to that UPDATE, so a *second* concurrently-active config for the same (org, subject) is **rejected with `23505`** — the data-integrity invariant (≤1 active config per org+subject) holds at the DB layer. What the bypass skips is only the RPC's controlled reactivation flow, **not** the uniqueness guarantee. **Severity LOW:** admin-only within the admin's own org, unreachable by students; worst case is an uncontrolled reactivation, not duplicate configs or a security-boundary breach. **Hardening applied in mig 089 (#755):** trigger `trg_block_exam_config_reactivation` raises `'exam_config reactivation must go through upsert_exam_config'` when `OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS NULL` (unconditional — no role exemption). Direct reactivation attempts now fail at the DB layer. `upsert_exam_config` is unaffected because its UPDATE branch never writes `deleted_at` (it would INSERT a fresh row rather than clear the flag), so the trigger's reactivation condition is never met on the sanctioned path.
- **AL — Concurrent duplicate `start_exam_session` race is constraint-enforced; error mapping now applied. ENFORCED (mig 088, #754).** `start_exam_session` checks for an existing active session with an `IF EXISTS … RAISE` guard (migration `20260411000005`, persisted in the latest definition `20260428000004`) before inserting. Defense-in-depth backs this with the partial unique index `uq_active_exam_session` on `quiz_sessions`, now on `(student_id, organization_id, subject_id) WHERE mode = 'mock_exam' AND ended_at IS NULL AND deleted_at IS NULL` (index column list widened in mig 088 to include `organization_id`, aligning with `uq_internal_exam_session_active`). Two concurrent active mock sessions for the same (student, org, subject) are **impossible** at the DB layer. **Hardening applied in mig 088 (#754):** the RPC now catches `unique_violation` (`23505`) from the index and maps it to the friendly domain error `'an exam session is already in progress for this subject'`; callers receive a consistent message regardless of whether they hit the sequential EXISTS check or the concurrent index rejection. The TOCTOU window is now fully closed at both the application-logic and error-surface layers.

### `is_admin()` soft-delete fix (migration `20260429000001`)

`public.is_admin()` was missing `AND deleted_at IS NULL` on the `users` lookup. A soft-deleted admin previously satisfied `is_admin()` for every admin RLS policy and admin-gated RPC. Migration `20260429000001` adds the filter. _Pattern hit count = 1 for `is_admin()` specifically; not promoted to a new rule yet — flag and watch for a second occurrence in any other admin-gated function._

### Privilege-Layer Column REVOKE/GRANT (Defense-in-Depth)

**Rule:** Answer-key columns on questions are critical — they must never be exposed to students. RLS cannot restrict columns, only rows. Apply Postgres privilege layer as a second defense:

```sql
-- Questions table answer-key columns (mig 094, mig 111):
-- canonical_answer, accepted_synonyms, dialog_template, blanks_config (short_answer & dialog_fill keys)
-- correct_option_id (multiple_choice key, added in mig 111 / #823)
-- These are readable by SECURITY DEFINER RPCs (postgres owner) and service role (admin scripts).
-- For authenticated role (students + admins): REVOKE SELECT on these columns.

REVOKE SELECT ON questions FROM authenticated;
GRANT SELECT (
  id, organization_id, bank_id, subject_id, topic_id, subtopic_id,
  lo_reference, question_number, question_text, question_image_url,
  options, explanation_text, explanation_image_url,
  difficulty, status, version, question_type, has_calculations,
  created_by, deleted_at, deleted_by, created_at, updated_at
) ON questions TO authenticated;
-- canonical_answer, accepted_synonyms, dialog_template, blanks_config, correct_option_id are omitted.
```

**Consequence:** A direct `.select('correct_option_id')`, `.select('canonical_answer')`, or `.select('*')` from an authenticated client returns `42501 (permission denied for column)` before RLS evaluation. Admins read answer-key columns through the `get_question_authoring_fields()` RPC (mig 094b / 114, is_admin()-gated). Students read the correct option ID post-session via `get_report_correct_options()` and `get_vfr_rt_exam_results()` RPCs (mig 114 / 113, #823), gated to `ended_at IS NOT NULL`; in their open practice session (`smart_review` / `quick_quiz`) for an answered question via `check_quiz_answer` / `check_non_mc_answer` and `get_restored_feedback`; and in Study/Discovery mode via `start_discovery()` — `.claude/rules/security.md` rule 1.

**Rationale for relocation (mig 111, #823):** The MC answer key was originally stored as `correct: boolean` inside the `options` JSONB array. Column-level REVOKE cannot target keys nested in JSONB, only top-level columns. Moving the key to a dedicated `correct_option_id` column allows the privilege layer to protect it consistently alongside the other answer-key columns. The `options` column no longer carries `correct`; a trigger (`trg_sanitize_question_options`) strips it on every write.

**`student_groups` (mig `20261115000100`, #1776):** `REVOKE ALL … FROM PUBLIC, anon, authenticated`, then `GRANT SELECT (id, organization_id, name, created_at, updated_at, deleted_at)`. `description`, `created_by`, `deleted_by` are not selectable by `authenticated` (admins included).

**Precedent:** Mig 20260605000001 applied the same pattern to `quiz_sessions` scoring columns (`ended_at`, `correct_count`, `score_percentage`, `passed`) — students cannot UPDATE them directly, only SECURITY DEFINER RPCs can write scores. The `questions` column REVOKE/GRANT extends this pattern from write-protection to read-protection.

---

## 11c. Sibling SECURITY DEFINER RPC Guard-Set Consistency

SECURITY DEFINER functions accrue defensive guards over time, one migration at a time. The recurring failure mode (count=3) is a NEW guard being added to one member of a feature family while its siblings — which need the same guard — are left unpatched, so a pre-existing exposure silently persists. Worst case: a function is rewritten as a verbatim copy of its own older, weaker body and ships missing guards a sibling already enforces (PR #856, `check_quiz_answer`).

**Rule:** when rewriting or extending any SECURITY DEFINER RPC, compare its guard set against ALL siblings in the same feature family **before committing**; when introducing a NEW guard class into one member, audit every other member for the same guard **in the same commit**. A guard present in any sibling and absent in the target is a gap, not an intentional difference — unless justified (below).

**Guard-class checklist** (apply per function; mark each ✓ / N-A / justified-exception):

| Guard | Form |
|-------|------|
| `auth.uid()` null-check | `IF auth.uid() IS NULL THEN RAISE` (".claude/rules/security.md" rule 7 "Auth check in RPCs") |
| Mode / whitelist | `IF v_mode NOT IN (...) THEN RAISE` (fail-closed `NOT IN`) |
| Soft-delete filter | `AND deleted_at IS NULL` on every SELECT of a soft-deletable table (docs/security.md §15; exceptions: write-once column, syllabus parents — §15 (d); group member counts — §15 (e); sitting reads of `users` — §15 (f); cancelled sittings — §15 (g); own-row reads of the edit/delete writers named in §15 (h)) |
| **Active-user / soft-deleted-caller gate** | `PERFORM 1 FROM users WHERE id = <uid> AND deleted_at IS NULL; IF NOT FOUND THEN RAISE 'user not found or inactive'` — or fold `AND deleted_at IS NULL` into a `SELECT … INTO` on `users` with a `NOT FOUND` guard (existing gates stay inline; a new function may instead call `(select private.is_active_user())`, Decision 151). Progressively added by the mig-076 family (076/078/085/087/088/095b/095c/099/100/103/104/105/106 — an as-of list, not a census; the set is OPEN and later migrations keep joining it, e.g. `20260824000200`/`20260824000300`, so re-derive per the sweep paragraph below rather than reading this as complete). It closes the "deactivated account with a still-valid JWT" window. Note the token spelling splits by RPC family and BOTH are correct. Each family is an OPEN set — over twenty migrations apiece and still growing — so DERIVE membership rather than reading any list as complete: `grep -rln "RAISE EXCEPTION 'user not found or inactive'" supabase/migrations/` for the space-separated form, and the same grep with `'user_not_found_or_inactive'` for the underscore form. As of 2026-09-01 the space-separated form covers the exam-session / report / batch-submit family plus the internal-exam student reads and the analytics readers (`20260824000200` / `20260824000300`); the underscore form covers the VFR-RT / quiz-question-serving family. Match the family you are editing. |
| Enrolment scope | SECURITY DEFINER readers keyed by raw ids filter `subject_id IN (SELECT private.accessible_subject_ids())` (`get_quiz_questions`); functions that insert into or revive `quiz_sessions` are gated by `trg_quiz_sessions_enforce_enrolment` / `_revive`; session- and caller-keyed readers are not re-checked (Decision 162). Classified by `definer-enrolment-classification.integration.test.ts` |
| Ownership / identity scope | `WHERE <owner_col> = (select auth.uid())`, or `WHERE <owner_col> = p_student_id` PAIRED WITH an `auth.uid() = p_student_id` guard — the guard alone validates only the parameter (".claude/rules/security.md" rule 11 "Multiple Permissive RLS SELECT Policies"; docs/security.md §3 Row Level Security) |
| Org / config-membership | `q.organization_id = v_caller_org_id`, config-membership checks |
| Sitting RPCs (#1777) | The admin sitting RPCs share `private.sitting_admin_guard()` (`auth.uid()`, `is_admin()`, org + cached role with `deleted_at IS NULL`). The 11 writes that change a sitting (8 on the admin guard, plus `start_exam_sitting`, `close_exam_sitting` and `admit_sitting_entry` on the staff guard: `update_exam_sitting`, `start_exam_sitting`, `close_exam_sitting`, `cancel_exam_sitting`, `add_exam_sitting_candidates`, `remove_exam_sitting_candidates`, `remove_exam_sitting_entries`, `add_exam_sitting_entries`, `issue_sitting_exam_codes`, `void_sitting_code`, `admit_sitting_entry`) take `private.sitting_lock()` (sitting by id + org + `deleted_at IS NULL`, `FOR UPDATE`, `sitting_closed` first). Org scope on every read; the new reads (`get_exam_sitting_issue_preview`, `get_exam_sitting_subject_eligibility`, `list_exam_sitting_roster`, `list_exam_sitting_removed_entries`) are STABLE. Re-derive the set with `git grep -ln "private.sitting_lock(" -- supabase/migrations ':!*guard_helpers*'`. Staff set (#1778): `list_my_invigilation_sittings`, `get_invigilation_sitting`, `list_invigilation_roster`, `start_exam_sitting`, `close_exam_sitting`, `admit_sitting_entry`, `end_internal_attempt` use `private.sitting_staff_guard()` (`auth.uid()`, active admin or instructor in `users`, else `not_staff`); `get_invigilation_sitting` and `list_invigilation_roster` also call `private.sitting_invigilator_check()` (admin: any live org sitting; instructor: own invigilated sittings; every miss `sitting_not_found`); `start_exam_sitting`, `close_exam_sitting` and `admit_sitting_entry` also call `private.sitting_invigilator_check()` before `private.sitting_lock()` and re-check `invigilator_id` on the locked row (instructor: own invigilated sittings; admin: any live org sitting; every miss `sitting_not_found`); `add_attempt_note`, `edit_attempt_note` and `delete_attempt_note` call `private.invigilated_attempt()` (session to sitting, then the invigilator check), and `add_sitting_incident`, `edit_sitting_incident` and `delete_sitting_incident` call `private.sitting_invigilator_check()` (the incident edit/delete resolve the sitting from the incident row first), each before `private.lock_open_sitting()` (locked invigilator re-check, then status; no `sitting_lock`); `list_attempt_notes` calls `private.invigilated_attempt()` and `list_sitting_incidents` calls `private.sitting_invigilator_check()`, both without a lock; `list_my_invigilation_sittings` applies the same predicate inline; the remaining sitting RPCs stay admin-guard. Derive: `grep -ln "sitting_staff_guard()" supabase/migrations/*.sql` |
| Invigilation report (#1924) | The four `*_invigilation_report_*` RPCs call only `private.invigilation_report_guard()`: `sitting_staff_guard()` → `invigilated_attempt` → `ended_at IS NOT NULL AND deleted_at IS NULL`; `session`, `answers` and `questions` repeat the session-scoped `ended_at`/`deleted_at` filter in their own query; `answer_keys` relies on the guard plus an `IF NOT EXISTS` pre-check on the session (ended, not deleted). |
| `end_internal_attempt` (#1778) | `private.sitting_staff_guard()`, `private.invigilated_attempt` (one token `sitting_not_found` for every miss), `private.lock_open_sitting` (sitting `FOR SHARE`, locked invigilator re-check); then code `FOR UPDATE`, session `FOR UPDATE`; past `private.session_deadline` technical is refused for everyone, misconduct only for `staff_role = 'admin'`, the invigilator ends only before the deadline; `end_reason`/`end_reason_text` have no UPDATE grant; text readable by the owning student via the own `quiz_sessions` row (RLS) and staff |
| `end_finished_attempt_misconduct` (#1778) | `private.sitting_admin_guard()` (instructors get `not_admin`), `private.invigilated_attempt`, `private.lock_open_sitting`; then code `FOR UPDATE`, session `FOR UPDATE`; refuses an unfinished (`attempt_not_finished`) or already voided (`attempt_voided`) attempt; voids with `end_reason = 'misconduct'`, code stays unvoided; recomputes `fsrs_cards.last_was_correct` from `counted_student_responses`; audit carries no text |
| Audit-subquery soft-delete | `deleted_at IS NULL` on FK lookups inside `INSERT INTO audit_events` (".claude/rules/security.md" rule 10 "Audit-event INSERT subqueries") |
| `SET search_path = public, pg_temp` | on the function declaration |

**Justified exceptions:** admin / org-wide RPCs behind `is_admin()` are exempt from per-caller ownership scoping; a function that reads no soft-deletable table needs no soft-delete filter; a function with no `audit_events` INSERT has no audit-subquery concern. `SET search_path = public, pg_temp` has no exceptions — every SECURITY DEFINER function requires it.

**Promotion sweep (#883) — what it fixed.** The count=3 promotion fixed 4 legacy read-RPCs old enough to predate the mig-076 gate family: `check_quiz_answer` (mig 117, #823), `get_report_correct_options` (mig 114, #856), `get_quiz_questions` (mig 118, folded into the org-scope `SELECT … INTO`), and `get_session_reports` (mig 122). Each of those four is covered by a soft-deleted-caller rejection test. mig 122 aliases `users u` (`u.id`) because `get_session_reports`'s `RETURNS TABLE` declares an `id` OUT param — an unqualified `id` in the gate would be ambiguous (42702 at execution, code-style.md §5(c)).

**What it MISSED — this paragraph previously said the sweep had covered "every SECURITY DEFINER RPC by family" and was CLOSED. That was false.** A mechanical re-derivation on 2026-09-01 found 4 more, none carrying the active-user check: `list_my_internal_exam_history` and `list_my_active_internal_exam_codes`, which had only the `auth.uid()` null-check (gated by mig `20260824000200`), and `get_daily_activity` and `get_subject_scores`, which had that plus the pre-existing Decision-24 `IS DISTINCT FROM p_student_id` identity guard (gated by mig `20260824000300`; the same migration added the rule-9 `deleted_at IS NULL` filter `get_subject_scores` never had on `quiz_sessions`).

**Do not trust that list either — RE-DERIVE it.** The set is OPEN, so this rule states the derivation rather than an enumeration (`code-style.md` §10 rule 2). Take each function's LATEST definition across every supersession form (`.claude/skills/review-gate/agent-workflow.md` § "name EVERY supersession form"); keep those that are SECURITY DEFINER, not `is_admin()`-gated, and `GRANT`ed to `authenticated`; then check each for a `users` lookup filtered on `deleted_at IS NULL` whose miss raises. Exempt classes include: trigger functions, which no caller invokes directly (`stamp_last_active_on_session_complete`), and helpers `REVOKE`d from `authenticated`/`anon`/`public` (`answer_matches`, the `_grade_record_*` family).

**Progress-RPC family (#1026).** `save_quiz_answer`, `save_quiz_position`, `claim_quiz_session` share `_lock_session_for_progress`. `save_quiz_for_later`, `resume_saved_quiz`, `discard_saved_quiz` (migration `20261003000200`) join the family: each carries the `auth.uid()` check, the active-user gate (token `user_not_found_or_inactive`), `student_id = auth.uid()` scope, `SET search_path = public, pg_temp`. `save_quiz_for_later` takes its guards from `_lock_session_for_progress`; `resume_saved_quiz` and `discard_saved_quiz` inline them because the helper refuses a saved row (`session_saved`, migration `20261003000300`).

**Scope bound — this rule covers SECURITY DEFINER only; SECURITY INVOKER is closed by RLS (#1258, #1607).** A SECURITY INVOKER function has RLS evaluated for it. Student-owned tables (`quiz_sessions`, `student_responses`, `quiz_session_answers`, `quiz_session_progress`, `quiz_drafts`, `flagged_questions`, `fsrs_cards`, `user_consents`; the user-keyed `course_enrolments` (any role, Decision 161) and `student_group_members` (students only); and the actor-keyed log `audit_events`) carry an `AS RESTRICTIVE` SELECT policy on `private.is_active_user()` (migration `20261025000100`; `course_enrolments` via `20261027000100`; `student_group_members` via `20261115000100`), so `get_student_streak` returns no student-derived data (zero counts) to a deactivated caller; the `student_responses` and `questions` joins in `get_student_mastery_stats` / `get_student_last_practiced` are closed by `student_responses_select_active_caller` and `tenant_isolation`. `questions` (hence `get_question_counts`, `get_filtered_question_counts`, `get_random_question_ids`, `_filtered_question_pool` and the `questions` joins) is closed by `tenant_isolation`: it reads `organization_id` from the caller's `users` row, which `users_select` hides once `deleted_at` is set. List the INVOKER set: `SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND NOT prosecdef AND has_function_privilege('authenticated', oid, 'EXECUTE')`. A new INVOKER function needs no manual gate when every table it reads carries a `<table>_select_active_caller` policy or is reached through `users`; a new student-owned table gets that policy. App layer: `requireAuthUser()` and `proxy.ts` do not read `users.deleted_at`, so they stay bounded by the token lifetime (Decision 129); the `/app` layout's profile read ends a deactivated caller's session at the next document render (Decision 153); RLS is the read enforcement.

---

## 11d. Single-Active-Session Invariant (Answer-Oracle Structural Defense)

**Rule:** a student may hold **at most one active (`ended_at IS NULL AND deleted_at IS NULL`) `quiz_sessions` row, across all modes** (#1011, mig 136). This is the **structural complement** to the mid-exam answer-oracle guard in §4 item 6 (`start_discovery` → `another_session_active`) and the practice-only guard in `check_quiz_answer` (mig 117): those rules deny *reading* an answer key while an exam is live; this rule denies *starting* a second session at all, so an answer-revealing Discovery/practice session can never **coexist** with a graded exam on the shared org MC pool in the first place.

**Why it matters:** mock/internal/VFR-RT exams grade from the same org MC pool, and the exam runner hands the client each question's `id`. The per-RPC guards already block the live oracle, but defense-in-depth wants the two session classes mutually exclusive at the schema level.

**Mechanism (three layers):**
1. **Schema backstop** — global partial unique index `uq_one_active_session_per_student (student_id) WHERE ended_at IS NULL AND deleted_at IS NULL` (mig 136). Subsumes the three per-mode partial indexes (retained for friendly `unique_violation` messages — see §11 AL). The mode CHECK was widened to add `'discovery'`; a one-time dedup soft-deleted pre-existing multi-active rows (exams never sacrificed) so the index could build.
2. **Per-start-RPC guard** — every start RPC raises `another_session_active` if any *other*-mode active session exists (`git grep -n another_session_active -- supabase/migrations`), except a `start_discovery` / `start_practice_quiz` call whose draw is empty (only the active-user gate runs; no row is created). The others soft-delete the caller's own abandoned `discovery` rows before that check; `start_discovery` excludes `discovery` rows from its check and soft-deletes them before its INSERT. The index is the concurrent-race backstop.
3. **Discovery as a real row** — Discovery/Study Mode is now a real ephemeral `mode='discovery'` session (created by `start_discovery`, mig `20261020000100`) so it participates in the invariant; it stays non-resumable (the localStorage firewall rejects `discovery`; Discovery keys arrive in the `start_discovery` payload, mig `20261020000100`) and nothing-scored, torn down by the `endDiscovery` Server Action on Exit.

**Saved quizzes (#1026 PR 1b):** a saved quiz is a soft-deleted row (`saved_at` set), so it is outside the index and the invariant. `resume_saved_quiz` is the only path that clears `deleted_at` on it; its UPDATE is arbitrated by `uq_one_active_session_per_student` and raises `another_session_active` when another session is active. A student cannot revive any soft-deleted row directly: `students_update_sessions` reaches live rows only (`deleted_at IS NULL`, migration `20261003000400`, red-team GP). CHECK `(saved_at IS NULL OR deleted_at IS NOT NULL)` keeps a saved row soft-deleted for every writer.

**Read path (#1026 PR 3):** `/app/quiz/session/<id>` loads through `get_quiz_progress` (raises `session_not_found` for a session the caller does not own) and an authed `quiz_sessions` read carrying an explicit `.eq('student_id', userId)` (rule 11); the id is uuid-validated before any query; an exam-mode payload carries no answer key and no correctness. A resumed practice session's feedback comes from `get_restored_feedback` (practice modes only, the caller's own saved answers only), called in the server load; exam modes never call it and the RPC refuses them (`unsupported_session_mode`). The Saved tab reads only the caller's own `quiz_sessions` and `quiz_session_progress` rows (RLS own-row SELECT plus the explicit `student_id` predicate).

**One-RPC starts (#1548, mig `20261020000100`):** `start_practice_quiz` (SECURITY INVOKER) delegates every guard to `start_quiz_session` except the auth null-check (`Not authenticated`) and the active-user gate on the empty-draw path (`user not found or inactive`), which it carries itself. `start_discovery` (SECURITY DEFINER) carries the auth null-check, the active-user gate `user_not_found_or_inactive`, the `another_session_active` pre-check, `SET search_path = public, pg_temp`, audit `actor_role` from the cached role read and the own-org scope; the `another_session_active` check is also the active-exam deny, so it has no `active_exam_session` token. It has no replay branch: the `unique_violation` handler always raises `another_session_active`, so a concurrent second start fails instead of sharing the winner's session.

**Behavioral consequence:** a student can no longer run a practice/Discovery quiz and an exam simultaneously. See `docs/decisions.md` Decision 49 and §4 item 6.

---

## 12. GDPR & Data Privacy

We store student PII: email address, full name, learning history, exam scores.

### Consent Tracking (GDPR Legal Compliance)

**`user_consents` table (migration 057):**
- Immutable append-only log of consent decisions: Terms of Service and Privacy Policy — with version, acceptance flag, timestamp, IP, and user agent. Since `20260606000001_record_consent_idempotency.sql`, `record_consent()` skips an `accepted=true` INSERT when an accepted row for the same (user, document_type, document_version) already exists, so a *sequential* retry does not append a duplicate. That is a best-effort guard, **not** a uniqueness invariant: a declined decision (`accepted=false`) is always inserted as a distinct event, and two truly-concurrent accepted calls can both pass the `EXISTS` pre-check and insert. Nothing in the schema enforces it — `idx_user_consents_lookup` is a NON-unique partial index, which is why that migration used an `EXISTS` pre-check rather than `ON CONFLICT` (see `code-style.md` §5, arbiter table). (Cookie Analytics was removed from the `document_type` CHECK by `20260327000058_remove_cookie_analytics.sql`.)
- Direct client inserts blocked by RLS. Writes via `record_consent()` SECURITY DEFINER RPC only.
- First-login: `/auth/login-complete` calls `check_consent_status()` → if user hasn't accepted current TOS/Privacy versions → redirect to `/consent` page.
- `/consent` page: two required checkboxes (TOS, Privacy). Server Action calls `record_consent()` twice and sets the cookie with the version tokens and the caller's user id; the form then navigates client-side to the validated `next` destination (`safeNextPath`), else `/app/dashboard` (`consent-form.tsx` — the action itself does not redirect).
- Proxy check: the `__consent_u` cookie must equal `<tos>:<privacy>:<signed-in user id>` (`buildConsentCookieValue`), so a cookie left by another user on a shared browser never matches. No DB hit in the proxy. On a mismatch the proxy redirects (307) to `/auth/consent-refresh` (GET and POST, so a Server Action is replayed), which calls `check_consent_status()` and either reissues the cookie (consented) or redirects to `/consent`. The pre-#1377 cookie `__consent` (`<tos>:<privacy>`) is neither read nor written, so a deployment still serving the old code keeps working during rollout.
- Re-consent trigger: bump `CURRENT_TOS_VERSION` or `CURRENT_PRIVACY_VERSION` in `lib/consent/versions.ts` → cookie mismatch → `/auth/consent-refresh` → `/consent` (the DB holds no consent for the new version).
- **Rationale:** Audit trail for legal proof of consent. Append-only pattern prevents accidental history loss. Version strings allow fast re-consent detection.

### Required Capabilities
- **Data export:** admin Server Action `exportStudentData` (`apps/web/app/app/admin/students/actions/export-student-data.ts`); student self-export Server Action `exportMyData` (`apps/web/app/app/settings/gdpr-actions.ts`)
- **Export key `student_group_memberships`** (`group_name` null when the group is unreadable): self-export (user client) returns active rows only via the own-row policies; admin export also returns removed rows and deleted groups' names.
- **Export keys `exam_sitting_candidacies`, `exam_sitting_entries`**: `sitting_scheduled_at`/`sitting_mode`/`sitting_status` are null in the student self-export (no student SELECT policy on `exam_sittings`) (#1845); self-export returns live rows only (own-row policies filter `deleted_at IS NULL`); admin export also returns removed rows and resolves date/mode/status regardless of the sitting's `deleted_at`; `sitting_status` is the stored `exam_sittings.status` (`scheduled|open|closed|cancelled`); a day-ended sitting the lazy close has not reached still reads `scheduled`/`open`; entries carry no date/mode, join on `sitting_id`.
- **Export keys `exam_attempt_notes`, `exam_attempt_notes_authored`, `exam_sitting_incidents`**: present only in the admin export (`collectUserData` `staffRecords` option, org-scoped, removed rows included); never in `exportMyData` (the tables have no `authenticated` grant); `exam_attempt_notes` holds the current note text about the subject; the two authored keys are metadata only, no text (Art. 15(4)); a student's own export excludes notes about them (Decision 283).
- **Non-training data erasure on deactivation:** NOT BUILT (#1030); deactivation soft-deletes only. Privacy policy §6 keeps non-training data only while the account is active.

### Erasure and Retention
- **Erasure:** training records exempt under Art. 17(3)(b) (Decision 33); no erasure path.
- **Retention:** training records kept as EASA Part ORA requires (Decision 33; privacy policy §6, `apps/web/app/legal/privacy/_components/privacy-policy-content.tsx`).

### Data Minimisation
- Do not store IP addresses in `student_responses` — only in `audit_events` and `user_consents` (for consent proof)
- Do not store device fingerprints
- `full_name` is optional — require only `email` at signup

---

## 13. Tenant Scoping (Auth ≠ Scope)

**Rule: After `verifySessionUser()` / `requireAuthUser()` / `requireAdmin()`, scope every query and mutation to the actor's tenant ID (`student_id` or `organization_id`). Authentication confirms identity; it does not scope the data set.**

This applies to:
- Student-facing queries: add `.eq('student_id', userId)` or equivalent
- Admin operations via `adminClient` (service role, RLS bypassed): add `.eq('organization_id', organizationId)`
- Query functions called from Server Components: add `requireAdmin()` or `requireAuthUser()` as the first line — the function must be self-defending regardless of where it's called from

```ts
// ❌ WRONG — authenticated but unscoped
const { userId } = await requireAdmin()
const { data } = await adminClient.from('users').select('*').eq('id', targetId)

// ✅ CORRECT — scoped to admin's org
const { userId, organizationId } = await requireAdmin()
const { data } = await adminClient.from('users').select('*')
  .eq('id', targetId)
  .eq('organization_id', organizationId)
```

**Why:** `adminClient` bypasses RLS entirely. Without explicit org-scoping, an admin at org A who knows a user UUID from org B can read, update, or deactivate that user. Three occurrences of this gap across different sessions (2026-03-13, 2026-03-14, 2026-03-25) prompted this rule.

### Accepted exception: `question-images` storage bucket is public-read (Decision 69)

The `question-images` bucket is intentionally **not** tenant-scoped on read. Two independent facts
combine here, and they are established DIFFERENTLY — do not cite one for the other:

- **The SELECT policy `question_images_public_read` is unscoped**
  (`supabase/migrations/20260324000053`; `20260324000055` org-scoped only the INSERT/UPDATE/DELETE
  policies and left this one standing). Any authenticated user can read any org's images. This one
  the repo does establish.
- **The bucket carries `public = true`, so the object endpoint serves files by path with no auth at
  all.** `supabase/migrations/20260410000009` sets that flag — but under
  `ON CONFLICT (id) DO NOTHING`, which makes it a NO-OP wherever the bucket already exists. That
  includes PRODUCTION: the migration's own header records that the bucket "was only created
  manually in the dashboard", so the migration guarantees the flag for FRESH environments (local,
  CI) and asserts nothing about prod. Prod's flag was confirmed `true` by unauthenticated probe on
  2026-09-15: `GET /storage/v1/object/public/question-images/<absent-key>` returns `NoSuchKey`,
  whereas a private bucket returns `NoSuchBucket` (discriminator verified against a local control
  bucket). Re-derive it that way rather than citing the migration.

This is an **accepted risk for the current single-org deployment** (`docs/decisions.md` Decision 69):
question images are non-sensitive (correct answers are stripped by `get_quiz_questions()`; the image
is a diagram), and org-scoping the SELECT policy alone is theatre while the bucket is public — the
public GET endpoint bypasses RLS. A security audit should treat the unscoped read as
documented-and-intentional, **not** a gap.

The genuine fix — private bucket plus signed URLs — is a **P1 gate that must land before a second
organization is onboarded**, tracked in **#814** (which carries the current implementation approach;
**#847** is a hard prerequisite, because the import script writes images outside any org-id folder). **#847 as currently scoped does NOT close this loop** — its acceptance criteria randomize the FILENAME (`${subjectCode}/${randomUUID()}.${ext}`) and keep the `subjectCode` folder, so the path still never becomes `{org_id}`; its scope must widen before #814 can land. The accepted-risk lapse condition — the single-org limit above, not #847's scope gap — is **not mechanically enforced by any gate** — nothing can see the org count at review time — so it holds until a human retires it; tracked in #1282.

---

## 14. Dependency Security

Add to Lefthook `pre-push` hook:

```yaml
# lefthook.yml
pre-push:
  commands:
    audit:
      run: pnpm audit --audit-level=high
      fail_text: "High severity vulnerabilities found. Run 'pnpm audit' to review."
```

Monthly: run `pnpm audit --fix` and review outdated packages with `pnpm outdated`.

---

## 15. Database Rules — Companion Document

All database design rules (soft delete, immutability, idempotency, RPC conventions, full schema SQL) live in `docs/database.md`. Key security-relevant rules from that document:

- No hard `DELETE` anywhere in application code — always `UPDATE SET deleted_at = now()`
- Immutable tables (`student_responses`, `quiz_session_answers`, `audit_events`) have no permitting UPDATE or DELETE policy, so both commands are denied by default (see §3)
- `SECURITY DEFINER` RPCs must always include a manual `auth.uid()` check + `SET search_path = public, pg_temp`. Exempt: trigger functions (`RETURNS trigger`) with EXECUTE revoked from PUBLIC, anon and authenticated; they still set `search_path` (Decision 251).
- **SECURITY DEFINER soft-delete rule:** Every SELECT inside a SECURITY DEFINER function must explicitly filter `AND deleted_at IS NULL` on all soft-deletable tables. These functions are owned by `postgres`, which holds `BYPASSRLS`, so RLS is not evaluated at all — soft-delete policies are not applied automatically and must be replicated manually in every query. (`SECURITY DEFINER` *alone* does not bypass RLS: it re-runs as the owner, and under `FORCE ROW LEVEL SECURITY` not even the owner is exempt. The bypass here comes from the owner's `BYPASSRLS` attribute.) **Narrow exception:** SELECTs that retrieve records by IDs stored in an immutable, write-once column may omit the filter, because the accessible ID set is bounded by the immutable prior write rather than by the deleted-at predicate. Examples include: (a) `finish_quiz_session` reads `questions` for `results` via `quiz_session_answers.question_id`, and its helpers `_grade_session_progress` / `_score_graded_session` read `questions` via `quiz_sessions.config.question_ids` (both immutable write-once boundaries — migrations `20261004000100` / `20261004000200` / `20261004000300`, #1026); `check_quiz_answer` reading `questions` via `quiz_sessions.config.question_ids` (written once at session start; `check_quiz_answer` verifies `p_question_id = ANY(config.question_ids)` before the read, so a question soft-deleted mid-session is still answerable for immediate feedback — mig 117 / #823; `save_quiz_answer` reads `questions.question_type` via the same frozen `config.question_ids` after a `config.question_ids` membership check (`question_not_in_session` before the read), so a question soft-deleted mid-session stays answerable — migration 20261002000400 / #1026; `check_non_mc_answer` (the short_answer + dialog_fill + ordering + diagram_label immediate-feedback grader) reads `questions` via the same frozen `config.question_ids` after a membership check, so a question soft-deleted mid-session stays gradeable — mig 119 / #697, widened for `ordering` mig 146 and `diagram_label` mig 153; `get_restored_feedback` reads `questions` via the same frozen `config.question_ids` for the caller's answered progress rows of an open practice session only — the same keys `check_quiz_answer` / `check_non_mc_answer` return for those questions in that session, same practice-mode whitelist, migration 20261020000500 / #1549); (b) `get_vfr_rt_exam_questions`, `get_vfr_rt_exam_results` reading `questions` via the same frozen `config.question_ids` — both derive the question IDs server-side from the caller-owned session row, never from client input (`get_vfr_rt_exam_questions` since migration `20260611000100` / mig 105, which dropped its caller-supplied `p_question_ids uuid[]` signature for `(p_session_id uuid)`; `get_vfr_rt_exam_results` since its creation in mig 103); (c) `get_report_correct_options`, `get_admin_report_correct_options`, `get_report_answer_keys`, `get_admin_report_answer_keys`, `list_invigilation_report_questions`, `get_invigilation_report_answer_keys` (staff, mig `20261203000300` / #1924, same boundary, scoped by `invigilated_attempt`) reading `questions` via `quiz_session_answers.question_id` — a write-once FK on the immutable, append-only `quiz_session_answers` table (no UPDATE/DELETE policies; resubmits are `ON CONFLICT DO NOTHING`), so a completed-session report still reveals the key for a question soft-deleted after it was answered (`get_report_correct_options`/`get_admin_report_correct_options`: MC key, mig 114 / #823; `get_report_answer_keys`: the non-MC sibling delivering short_answer `canonical_answer` + dialog_fill per-blank `blanks_config` canonicals + ordering per-slot `ordering_items` canonical text [mig 149] + diagram_label per-zone canonical label text via a 2-hop resolve on `diagram_config` [mig 156], mig 133 / #697; `get_admin_report_answer_keys`: the ADMIN, org-scoped sibling of `get_report_answer_keys`, whose four `RETURN QUERY` branches it copies verbatim and whose carve-out it therefore inherits unchanged — same `quiz_session_answers.question_id` write-once FK boundary, scoped by the caller's `organization_id` instead of by `student_id`, migration `20260824000100` / #991). Historical scoring and review then need access to records that may have been soft-deleted after the session was sampled. Any new instance of this exception must (a) cite the immutable, write-once column it relies on, (b) include an inline comment at the call site, and (c) cross-reference `docs/database.md` §3 "Scoring Soft-Deleted Questions". The `config.question_ids` write-once guarantee is enforced by trigger `trg_quiz_sessions_immutable_columns` (migration 079) — see `docs/database.md` §1 column-level immutability table.
- **Exception (d) — syllabus parents** (`easa_subjects` / `easa_topics` / `easa_subtopics`; separate from the write-once exception above): a SECURITY DEFINER read may omit `deleted_at IS NULL` when it reaches the syllabus row only (i) as the FK parent (`subject_id` / `topic_id` / `subtopic_id`) of a live row (question, exam config, or a distribution of a live exam config) — `soft_delete_syllabus_item` refuses `in_use` while a live row references it and the `syllabus_live_parent` triggers block pointing a question, exam config or distribution at a deleted parent; a lookup by code (e.g. `exam_configs.parts_config` topic codes) is not covered and filters; (ii) as a name lookup for history (sessions, reports, exam codes, sitting entries); (iii) in `set_user_enrolments`, sweeping a course's subjects to end sessions; (iv) in `private.accessible_subject_ids()`, as a membership test (it returns soft-deleted subjects too; the queries that list subjects filter `deleted_at` themselves). A read that LISTS syllabus rows still filters. Each new instance names (i)–(iv) in an inline comment; requirements (a)–(c) of the write-once exception do not apply to (d). See `docs/database.md` easa syllabus section.
- **Exception (e) — student-group member counts** (`users`): `get_student_groups_with_counts` reads `users` without `deleted_at IS NULL` to count deactivated members (deactivated students keep group memberships). Admin-gated, org-scoped, aggregate counts only, no user column returned; the `student_group_members` row itself is filtered. The call site names (e) in an inline comment; requirements (a)–(c) of the write-once exception do not apply to (e).
- **Exception (f) — sitting reads of `users`** (#1777): sitting RPCs read `users` without `deleted_at IS NULL` for the invigilator inactive badge, deactivated candidates, the same-day candidate name read in `get_exam_sitting_same_day_people`, the inactive filter, the automatic-close actor role, the deactivated-user skip in `sitting_issue_plan`, deactivated group members in `resolve_sitting_students` and `get_exam_sitting_group_add_counts`, and the names and deactivated badge in `list_exam_sitting_roster`, `get_exam_sitting_issue_preview` and `list_exam_sitting_removed_entries`, and the deactivated classification in `sitting_pair_state`, and the invigilator name in the staff-gated `list_my_invigilation_sittings` and `get_invigilation_sitting`, and the candidate names and, for admins only, emails in the staff-gated `list_invigilation_roster`, the student name in the staff-gated `get_invigilation_report_session` and the note and incident author and editor names in the staff-gated `list_attempt_notes` and `list_sitting_incidents` (admin: all org; instructor: own invigilated sittings, org-scoped; names only, never emails; `list_invigilation_roster` adds the candidate email for admins only, Decision 299), and the app-side service-role `users` reads that name (f) at the call site (`git grep -n 'exception (f)' apps/web`; admin-gated, org and id predicates). Admin-gated (instructors only via the staff RPCs above) and org-scoped; the active-caller gate is unchanged for students. Each call site names (f) in an inline comment; list them with `git grep -n 'exception (f)' supabase/migrations apps/web`.
- **Exception (g) — cancelled sittings** (#1777): cancel soft-deletes `exam_sittings` (`deleted_at`). Sitting reads that must show or act on a cancelled sitting read it without `deleted_at IS NULL`: the cancelled list, the summary, the roster, the removed-entries list, pending notices, notice recording and the close/prune helpers that return `noop` for it. Admin-gated, org-scoped; live writers still lock through `private.sitting_lock` (`deleted_at IS NULL`). The call site names (g) in an inline comment.
- **Exception (h) — note/incident writers' own row** (#1778): `edit_attempt_note` and `delete_attempt_note` (table `exam_attempt_notes`, token `note_not_found`) and `edit_sitting_incident` and `delete_sitting_incident` (table `exam_sitting_incidents`, token `incident_not_found`) read their target row by id without `deleted_at IS NULL` twice: once to resolve its sitting or session, once `FOR UPDATE`. Both reads are `organization_id`-scoped and staff-gated. A missing scoped row raises `sitting_not_found`. The writer raises its `<x>_not_found` token for a soft-deleted row after the author check; it never returns the row, never clears `deleted_at`, and there is no un-delete path. The list is closed: only the functions named here. Each call site names (h) in an inline comment.
- All multi-table mutations go through RPCs for atomicity — never multi-step application calls

## 16. What Supabase Handles For Us

These are covered by Supabase infrastructure — no additional work needed:

- TLS/HTTPS for all connections
- Encryption at rest (AES-256)
- Postgres connection pooling (PgBouncer)
- Auth token signing (HMAC-SHA256)
- Storage bucket access control
- Automatic backups (daily, 7-day retention on free tier)

---

<<<<<<< HEAD
*Last updated: 2026-12-03 (`*_invigilation_report_*` staff report RPCs, mig `20261203000300`, #1924) | 2026-12-03 (`list_invigilation_roster` code and email admin only, mig `20261203000200`, #1916) | 2026-12-01 (`end_actor`, migs `20261130000890`–`20261130000894`, #1778) | 2026-12-01 (`end_finished_attempt_misconduct`, mig `20261130000900`, #1778) | 2026-12-01 (GDPR export keys `quiz_sessions.end_reason`/`end_reason_text`, #1778) | 2026-12-01 (`counted_student_responses` is `security_invoker`, mig `20261130000850`, #1778) | 2026-11-30 (`list_my_internal_exam_history` returns own-rows `end_reason` category, mig `20261130000800`, #1778) | 2026-11-30 (`end_internal_attempt`, `quiz_sessions.end_reason`/`end_reason_text`, mig `20261130000600`, #1778) | 2026-11-30 (reserved void reason `attempt_ended_technical`, mig `20261130000500`, #1778) | 2026-11-30 (GDPR export keys `exam_attempt_notes`, `exam_attempt_notes_authored`, `exam_sitting_incidents`, #1778) | 2026-11-30 (notes + incidents readers, incident edit/delete audit rows, mig `20261130000400`, #1778) | 2026-11-30 (notes + incidents writers, tables deny-all, audit rows, mig `20261130000300`, #1778) | 2026-11-30 (app honours `extra_seconds` via `lib/session-deadline.ts`, #1778) | 2026-11-30 (`extra_seconds` SQL deadline sites, mig `20261130000200`, #1778) | 2026-11-30 (`extra_seconds`, `private.session_deadline`, `finish_quiz_session`, mig `20261130000100`, #1778) | 2026-11-29 (sitting start requires the declaration, #1778) | 2026-11-29 (start admit gate, #1778) | 2026-11-29 (`exam_sitting.entry_admitted`, #1778) | 2026-11-29 (start/close sitting staff-gated, #1778) | 2026-11-29 (staff guard and invigilation read RPCs, write-on-read list, #1778) | 2026-11-28 (admin void = no result, #1781) | 2026-11-19 (§15 (f) app-side call sites by grep, #1777) | 2026-11-18 (§15 (f) `readUserNames`, #1777) | 2026-11-18 (`void_sitting_code` lock order and exception (f), sitting plaintext-code reads, #1777) | 2026-11-17 (§15 (g), sitting-code redeem gate and lock order, #1777) | 2026-11-17 (§10 `exam_sitting.entries_added`, `reissued_after_expiry`, §11b/§11c sitting entries and codes, #1777) | 2026-11-17 (§3 sitting tables, §10 `exam_sitting.*` events and write-on-read RPCs, §11b sitting codes, §11c sitting guard set, §15 exceptions (f) and (g), #1777) | 2026-11-15 (§15 exception (e): student-group member counts, `get_student_groups_with_counts`, mig `20261115000500` / #1776) | 2026-11-15 (#1776: audit events `student_group.created`/`updated`/`deleted`/`members_added`/`members_removed`, migs `20261115000200`–`20261115000300`) | 2026-11-08 (§15 exception (d): syllabus parents, migration `20261107000100`) | Earlier: 2026-11-06 (diagram_label answer-key ids: `is_valid_diagram_config` derived label/zone ids, migration `20261106000100` / #1215) | Earlier: 2026-11-05 (§3 RESTRICTIVE census: `flagged_questions` INSERT/UPDATE visible-question policies, migration `20261105000100` / #1177) | Earlier: 2026-10-27 (§3 enrolment gate: `start_quiz_session` pre-gate + hidden questions invalid, migration `20261028001100` / #1637) | Earlier: 2026-10-27 (§3 enrolment gate: start RPCs raise `not_enrolled` before subject-scoped reads, migrations `20261028000700`–`20261028001000` / #1637) | Earlier: 2026-10-26 (§3 `exam_configs_select_enrolled`, migration `20261028000600` / #1637, Decision 167) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` metadata `sessions_ended`, `saved_cleared`, migration `20261028000500` / #1637, Decision 163) | Earlier: 2026-10-26 (§3 enrolment gate and RESTRICTIVE census, §11c enrolment-scope guard, migrations `20261028000100`–`20261028000300` / #1637, Decision 162) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` event, §3 `courses`/`lessons` drop noted, migration `20261027000100` / #1635) | Earlier: 2026-10-25 (§3 deactivated-caller render redirect to /auth/signout and §9 rate-limit table, Decision 152/153, #1608) | Earlier: 2026-10-25 (§11c scope bound closed, §3 active-caller gate, RESTRICTIVE census: `private.is_active_user()` + RESTRICTIVE SELECT policies on student-owned tables, migration `20261025000100` / #1607, Decision 151) | Earlier: 2026-08-30 (§15 example (c): `get_admin_report_answer_keys` added — the admin, org-scoped sibling of `get_report_answer_keys`, inheriting the same `quiz_session_answers.question_id` write-once carve-out, migration `20260824000100` / #991) | Earlier: 2026-08-20 (§3 rewritten: `tenant_isolation` is `FOR SELECT` on either of TWO INDEPENDENT grounds — role-gated writes exist, OR there is no intended user-scoped write path — stated so the first is not read as a precondition for the second, plus the invariant that no table in `public` carries an unqualified `tenant_isolation`; the policy TEMPLATE now leads with `FOR SELECT` and demotes `FOR ALL` to a commented-out justify-first exception, since Decision 53 identified that template as what propagated the shape; `organizations`/`question_banks`/`courses`/`lessons` narrowed by mig `20260820000100`, closing GHSA-hjp9-x868-7wgw §2 and #1175) | Earlier: 2026-08-19 (three open-set enumerations replaced with their derivations — the multiple-permissive-SELECT table list is now dated and carries its `pg_policies` query, the "no `AS RESTRICTIVE` policies (0 of 62)" census is framed as a measurement with the query to re-run, and the middleware header count points at the code; `code-style.md` §10 open-set clause, learner count=2) | Earlier: 2026-08-09 (§3 rewritten to per-command policy coverage — the rule is now "a policy for each command the table is INTENDED to permit", `FOR INSERT` takes `WITH CHECK` only and inherits nothing, and the immutable-table "Critical rule" no longer claims a PERMISSIVE `WITH CHECK (false)` blocks a write beside a permitting policy; `FOR SELECT` tenant-isolation carve-out added for `questions`, mig `20260809000100`) | Earlier: 2026-07-02 (§15 example (a)/(c) corrected — the `ordering` [mig 146/149] and new `diagram_label` [mig 153/156] widenings of `check_non_mc_answer` / `get_report_answer_keys` had never been reflected here since VFR RT Phase 5; both closed in the same pass as the Phase 6 diagram_label doc sync) | Earlier: 2026-06-29 (§11d added — single-active-session invariant, #1011: global partial unique index `uq_one_active_session_per_student` + per-start-RPC `another_session_active` guard + Discovery-as-real-row; structural complement to the §4 item 6 answer-oracle guard) | Earlier: 2026-06-24 (§15 example (c) expanded for `get_report_answer_keys` / mig 133 — non-MC report answer-key delivery, same immutable quiz_session_answers.question_id FK boundary) | Earlier: 2026-06-13 (§15 clarified: batch_submit_quiz replay JOIN removed deleted_at filter, justified by immutable quiz_session_answers.question_id FK boundary; check_quiz_answer added active-user gate + practice-mode guard — mig 117 hardening PR #856) | Previous: 2026-06-11 (§15 example (b) updated for mig 105 / 20260611000100); 2026-06-06 (migs 085–090) | Owner: Claude (security-auditor agent reviews every push, red-team agent tests every security change)* 
||||||| parent of 589ea6d0b (feat(invigilation): student exam polls its status, shows granted time, lands on report (#1778))
*Last updated: 2026-12-01 (`end_actor`, migs `20261130000890`–`20261130000894`, #1778) | 2026-12-01 (`end_finished_attempt_misconduct`, mig `20261130000900`, #1778) | 2026-12-01 (GDPR export keys `quiz_sessions.end_reason`/`end_reason_text`, #1778) | 2026-12-01 (`counted_student_responses` is `security_invoker`, mig `20261130000850`, #1778) | 2026-11-30 (`list_my_internal_exam_history` returns own-rows `end_reason` category, mig `20261130000800`, #1778) | 2026-11-30 (`end_internal_attempt`, `quiz_sessions.end_reason`/`end_reason_text`, mig `20261130000600`, #1778) | 2026-11-30 (reserved void reason `attempt_ended_technical`, mig `20261130000500`, #1778) | 2026-11-30 (GDPR export keys `exam_attempt_notes`, `exam_attempt_notes_authored`, `exam_sitting_incidents`, #1778) | 2026-11-30 (notes + incidents readers, incident edit/delete audit rows, mig `20261130000400`, #1778) | 2026-11-30 (notes + incidents writers, tables deny-all, audit rows, mig `20261130000300`, #1778) | 2026-11-30 (app honours `extra_seconds` via `lib/session-deadline.ts`, #1778) | 2026-11-30 (`extra_seconds` SQL deadline sites, mig `20261130000200`, #1778) | 2026-11-30 (`extra_seconds`, `private.session_deadline`, `finish_quiz_session`, mig `20261130000100`, #1778) | 2026-11-29 (sitting start requires the declaration, #1778) | 2026-11-29 (start admit gate, #1778) | 2026-11-29 (`exam_sitting.entry_admitted`, #1778) | 2026-11-29 (start/close sitting staff-gated, #1778) | 2026-11-29 (staff guard and invigilation read RPCs, write-on-read list, #1778) | 2026-11-28 (admin void = no result, #1781) | 2026-11-19 (§15 (f) app-side call sites by grep, #1777) | 2026-11-18 (§15 (f) `readUserNames`, #1777) | 2026-11-18 (`void_sitting_code` lock order and exception (f), sitting plaintext-code reads, #1777) | 2026-11-17 (§15 (g), sitting-code redeem gate and lock order, #1777) | 2026-11-17 (§10 `exam_sitting.entries_added`, `reissued_after_expiry`, §11b/§11c sitting entries and codes, #1777) | 2026-11-17 (§3 sitting tables, §10 `exam_sitting.*` events and write-on-read RPCs, §11b sitting codes, §11c sitting guard set, §15 exceptions (f) and (g), #1777) | 2026-11-15 (§15 exception (e): student-group member counts, `get_student_groups_with_counts`, mig `20261115000500` / #1776) | 2026-11-15 (#1776: audit events `student_group.created`/`updated`/`deleted`/`members_added`/`members_removed`, migs `20261115000200`–`20261115000300`) | 2026-11-08 (§15 exception (d): syllabus parents, migration `20261107000100`) | Earlier: 2026-11-06 (diagram_label answer-key ids: `is_valid_diagram_config` derived label/zone ids, migration `20261106000100` / #1215) | Earlier: 2026-11-05 (§3 RESTRICTIVE census: `flagged_questions` INSERT/UPDATE visible-question policies, migration `20261105000100` / #1177) | Earlier: 2026-10-27 (§3 enrolment gate: `start_quiz_session` pre-gate + hidden questions invalid, migration `20261028001100` / #1637) | Earlier: 2026-10-27 (§3 enrolment gate: start RPCs raise `not_enrolled` before subject-scoped reads, migrations `20261028000700`–`20261028001000` / #1637) | Earlier: 2026-10-26 (§3 `exam_configs_select_enrolled`, migration `20261028000600` / #1637, Decision 167) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` metadata `sessions_ended`, `saved_cleared`, migration `20261028000500` / #1637, Decision 163) | Earlier: 2026-10-26 (§3 enrolment gate and RESTRICTIVE census, §11c enrolment-scope guard, migrations `20261028000100`–`20261028000300` / #1637, Decision 162) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` event, §3 `courses`/`lessons` drop noted, migration `20261027000100` / #1635) | Earlier: 2026-10-25 (§3 deactivated-caller render redirect to /auth/signout and §9 rate-limit table, Decision 152/153, #1608) | Earlier: 2026-10-25 (§11c scope bound closed, §3 active-caller gate, RESTRICTIVE census: `private.is_active_user()` + RESTRICTIVE SELECT policies on student-owned tables, migration `20261025000100` / #1607, Decision 151) | Earlier: 2026-08-30 (§15 example (c): `get_admin_report_answer_keys` added — the admin, org-scoped sibling of `get_report_answer_keys`, inheriting the same `quiz_session_answers.question_id` write-once carve-out, migration `20260824000100` / #991) | Earlier: 2026-08-20 (§3 rewritten: `tenant_isolation` is `FOR SELECT` on either of TWO INDEPENDENT grounds — role-gated writes exist, OR there is no intended user-scoped write path — stated so the first is not read as a precondition for the second, plus the invariant that no table in `public` carries an unqualified `tenant_isolation`; the policy TEMPLATE now leads with `FOR SELECT` and demotes `FOR ALL` to a commented-out justify-first exception, since Decision 53 identified that template as what propagated the shape; `organizations`/`question_banks`/`courses`/`lessons` narrowed by mig `20260820000100`, closing GHSA-hjp9-x868-7wgw §2 and #1175) | Earlier: 2026-08-19 (three open-set enumerations replaced with their derivations — the multiple-permissive-SELECT table list is now dated and carries its `pg_policies` query, the "no `AS RESTRICTIVE` policies (0 of 62)" census is framed as a measurement with the query to re-run, and the middleware header count points at the code; `code-style.md` §10 open-set clause, learner count=2) | Earlier: 2026-08-09 (§3 rewritten to per-command policy coverage — the rule is now "a policy for each command the table is INTENDED to permit", `FOR INSERT` takes `WITH CHECK` only and inherits nothing, and the immutable-table "Critical rule" no longer claims a PERMISSIVE `WITH CHECK (false)` blocks a write beside a permitting policy; `FOR SELECT` tenant-isolation carve-out added for `questions`, mig `20260809000100`) | Earlier: 2026-07-02 (§15 example (a)/(c) corrected — the `ordering` [mig 146/149] and new `diagram_label` [mig 153/156] widenings of `check_non_mc_answer` / `get_report_answer_keys` had never been reflected here since VFR RT Phase 5; both closed in the same pass as the Phase 6 diagram_label doc sync) | Earlier: 2026-06-29 (§11d added — single-active-session invariant, #1011: global partial unique index `uq_one_active_session_per_student` + per-start-RPC `another_session_active` guard + Discovery-as-real-row; structural complement to the §4 item 6 answer-oracle guard) | Earlier: 2026-06-24 (§15 example (c) expanded for `get_report_answer_keys` / mig 133 — non-MC report answer-key delivery, same immutable quiz_session_answers.question_id FK boundary) | Earlier: 2026-06-13 (§15 clarified: batch_submit_quiz replay JOIN removed deleted_at filter, justified by immutable quiz_session_answers.question_id FK boundary; check_quiz_answer added active-user gate + practice-mode guard — mig 117 hardening PR #856) | Previous: 2026-06-11 (§15 example (b) updated for mig 105 / 20260611000100); 2026-06-06 (migs 085–090) | Owner: Claude (security-auditor agent reviews every push, red-team agent tests every security change)* 
=======
*Last updated: 2026-12-01 (`end_actor`, migs `20261130000890`–`20261130000894`, #1778) | 2026-12-01 (`end_finished_attempt_misconduct`, mig `20261130000900`, #1778) | 2026-12-01 (GDPR export keys `quiz_sessions.end_reason`/`end_reason_text`, #1778) | 2026-12-01 (`counted_student_responses` is `security_invoker`, mig `20261130000850`, #1778) | 2026-11-30 (`list_my_internal_exam_history` returns own-rows `end_reason` category, mig `20261130000800`, #1778) | 2026-11-30 (`end_internal_attempt`, `quiz_sessions.end_reason`/`end_reason_text`, mig `20261130000600`, #1778) | 2026-11-30 (reserved void reason `attempt_ended_technical`, mig `20261130000500`, #1778) | 2026-11-30 (GDPR export keys `exam_attempt_notes`, `exam_attempt_notes_authored`, `exam_sitting_incidents`, #1778) | 2026-11-30 (notes + incidents readers, incident edit/delete audit rows, mig `20261130000400`, #1778) | 2026-11-30 (notes + incidents writers, tables deny-all, audit rows, mig `20261130000300`, #1778) | 2026-11-30 (app honours `extra_seconds` via `lib/session-deadline.ts`, #1778) | 2026-11-30 (`extra_seconds` SQL deadline sites, mig `20261130000200`, #1778) | 2026-11-30 (`extra_seconds`, `private.session_deadline`, `finish_quiz_session`, mig `20261130000100`, #1778) | 2026-11-29 (sitting start requires the declaration, #1778) | 2026-11-29 (start admit gate, #1778) | 2026-11-29 (`exam_sitting.entry_admitted`, #1778) | 2026-11-29 (start/close sitting staff-gated, #1778) | 2026-11-29 (staff guard and invigilation read RPCs, write-on-read list, #1778) | 2026-11-28 (admin void = no result, #1781) | 2026-11-19 (§15 (f) app-side call sites by grep, #1777) | 2026-11-18 (§15 (f) `readUserNames`, #1777) | 2026-11-18 (`void_sitting_code` lock order and exception (f), sitting plaintext-code reads, #1777) | 2026-11-17 (§15 (g), sitting-code redeem gate and lock order, #1777) | 2026-11-17 (§10 `exam_sitting.entries_added`, `reissued_after_expiry`, §11b/§11c sitting entries and codes, #1777) | 2026-11-17 (§3 sitting tables, §10 `exam_sitting.*` events and write-on-read RPCs, §11b sitting codes, §11c sitting guard set, §15 exceptions (f) and (g), #1777) | 2026-11-15 (§15 exception (e): student-group member counts, `get_student_groups_with_counts`, mig `20261115000500` / #1776) | 2026-11-15 (#1776: audit events `student_group.created`/`updated`/`deleted`/`members_added`/`members_removed`, migs `20261115000200`–`20261115000300`) | 2026-11-08 (§15 exception (d): syllabus parents, migration `20261107000100`) | Earlier: 2026-11-06 (diagram_label answer-key ids: `is_valid_diagram_config` derived label/zone ids, migration `20261106000100` / #1215) | Earlier: 2026-11-05 (§3 RESTRICTIVE census: `flagged_questions` INSERT/UPDATE visible-question policies, migration `20261105000100` / #1177) | Earlier: 2026-10-27 (§3 enrolment gate: `start_quiz_session` pre-gate + hidden questions invalid, migration `20261028001100` / #1637) | Earlier: 2026-10-27 (§3 enrolment gate: start RPCs raise `not_enrolled` before subject-scoped reads, migrations `20261028000700`–`20261028001000` / #1637) | Earlier: 2026-10-26 (§3 `exam_configs_select_enrolled`, migration `20261028000600` / #1637, Decision 167) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` metadata `sessions_ended`, `saved_cleared`, migration `20261028000500` / #1637, Decision 163) | Earlier: 2026-10-26 (§3 enrolment gate and RESTRICTIVE census, §11c enrolment-scope guard, migrations `20261028000100`–`20261028000300` / #1637, Decision 162) | Earlier: 2026-10-26 (§10 `user.enrolments_changed` event, §3 `courses`/`lessons` drop noted, migration `20261027000100` / #1635) | Earlier: 2026-10-25 (§3 deactivated-caller render redirect to /auth/signout and §9 rate-limit table, Decision 152/153, #1608) | Earlier: 2026-10-25 (§11c scope bound closed, §3 active-caller gate, RESTRICTIVE census: `private.is_active_user()` + RESTRICTIVE SELECT policies on student-owned tables, migration `20261025000100` / #1607, Decision 151) | Earlier: 2026-08-30 (§15 example (c): `get_admin_report_answer_keys` added — the admin, org-scoped sibling of `get_report_answer_keys`, inheriting the same `quiz_session_answers.question_id` write-once carve-out, migration `20260824000100` / #991) | Earlier: 2026-08-20 (§3 rewritten: `tenant_isolation` is `FOR SELECT` on either of TWO INDEPENDENT grounds — role-gated writes exist, OR there is no intended user-scoped write path — stated so the first is not read as a precondition for the second, plus the invariant that no table in `public` carries an unqualified `tenant_isolation`; the policy TEMPLATE now leads with `FOR SELECT` and demotes `FOR ALL` to a commented-out justify-first exception, since Decision 53 identified that template as what propagated the shape; `organizations`/`question_banks`/`courses`/`lessons` narrowed by mig `20260820000100`, closing GHSA-hjp9-x868-7wgw §2 and #1175) | Earlier: 2026-08-19 (three open-set enumerations replaced with their derivations — the multiple-permissive-SELECT table list is now dated and carries its `pg_policies` query, the "no `AS RESTRICTIVE` policies (0 of 62)" census is framed as a measurement with the query to re-run, and the middleware header count points at the code; `code-style.md` §10 open-set clause, learner count=2) | Earlier: 2026-08-09 (§3 rewritten to per-command policy coverage — the rule is now "a policy for each command the table is INTENDED to permit", `FOR INSERT` takes `WITH CHECK` only and inherits nothing, and the immutable-table "Critical rule" no longer claims a PERMISSIVE `WITH CHECK (false)` blocks a write beside a permitting policy; `FOR SELECT` tenant-isolation carve-out added for `questions`, mig `20260809000100`) | Earlier: 2026-07-02 (§15 example (a)/(c) corrected — the `ordering` [mig 146/149] and new `diagram_label` [mig 153/156] widenings of `check_non_mc_answer` / `get_report_answer_keys` had never been reflected here since VFR RT Phase 5; both closed in the same pass as the Phase 6 diagram_label doc sync) | Earlier: 2026-06-29 (§11d added — single-active-session invariant, #1011: global partial unique index `uq_one_active_session_per_student` + per-start-RPC `another_session_active` guard + Discovery-as-real-row; structural complement to the §4 item 6 answer-oracle guard) | Earlier: 2026-06-24 (§15 example (c) expanded for `get_report_answer_keys` / mig 133 — non-MC report answer-key delivery, same immutable quiz_session_answers.question_id FK boundary) | Earlier: 2026-06-13 (§15 clarified: batch_submit_quiz replay JOIN removed deleted_at filter, justified by immutable quiz_session_answers.question_id FK boundary; check_quiz_answer added active-user gate + practice-mode guard — mig 117 hardening PR #856) | Previous: 2026-06-11 (§15 example (b) updated for mig 105 / 20260611000100); 2026-06-06 (migs 085–090) | Owner: Claude (security-auditor agent reviews every push, red-team agent tests every security change) | 2026-12-03 (Route Handler reads: `/api/internal-exam/session-status`, #1778)*
>>>>>>> 589ea6d0b (feat(invigilation): student exam polls its status, shows granted time, lands on report (#1778))
