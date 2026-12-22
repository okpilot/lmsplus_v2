# Security rules

Per-path security checks. For each changed file, apply every block whose glob matches; the `## Check` sections apply to every changed file. A violation is CRITICAL. Adds to `docs/security.md` and `docs/database.md`, which stay binding.

## `apps/web/app/**/route.ts`

Route Handler. Enforce (`.claude/skills/code-style/nextjs.md` §6 R2/R5, docs/security.md Route Handler reads) on GET handlers serving client-initiated reads. Not covered: apps/web/app/auth/** handlers, webhooks, apps/web/app/api/version/route.ts (public, returns no user data).
- GET only, no side effects except the `private.close_expired_sittings` call in `/api/internal-exam/entry-status` (docs/security.md Route Handler reads item 1). The only mutating exceptions are `apps/web/app/auth/**` handlers, webhooks and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md Route Handler reads item 1).
- Lives outside the proxy.ts matcher (e.g. apps/web/app/api/**). verifySessionUser() first, 401 JSON when unauthenticated; then the proxy.ts /app/* gates (__recovery_pending cookie, __consent_u cookie vs buildConsentCookieValue(userId)), 403 JSON; never delegated to proxy.ts.
- Zod safeParse on query and path params, 400 on failure.
- Same answer-stripping, active-user gate and tenant/soft-delete scope as the equivalent RPC.
- Sanitized errors, never error.message.
- No CORS headers; Cache-Control private, no-store; no force-static.

## `apps/web/app/**/actions.ts`, `apps/web/app/**/actions/**/*.ts` (excluding `*.test.ts`)

Server Action file. Enforce:
- 'use server' directive at top of file.
- ALL inputs validated with Zod (safeParse, or .parse() in try/catch) before use.
- Auth check first: verify the session identity (requireAuthUser() / verifySessionUser(), or getUser() where docs/security.md "Identity lookup" keeps it) before any mutation. Exception: `apps/web/app/auth/set-password/actions.ts` takes the user from its own `verifyOtp` (docs/security.md "Identity lookup").
- Admin Server Actions (apps/web/app/app/admin/**): call `requireAdmin()` before any data access (docs/security.md "Admin Route Protection").
- No service role key (adminClient) — that lives in packages/db/src/admin.ts only.
- Destructure { error } from ALL Supabase calls — mutations (.insert/.update/.delete/.upsert)
  AND reads (.select()) — and check it before consuming data. Supabase does not throw on query
  errors. For .single()/.maybeSingle() where "no rows" is an expected branch (e.g. first-insert
  sort_order), exempt PGRST116 explicitly (error.code !== 'PGRST116'); only a real error fails.
- For ANY DELETE or UPDATE expected to mutate rows (RLS-scoped, admin-context, or test-cleanup),
  chain .select('id') and verify data?.length. Supabase returns 200 OK with zero rows when the
  filter matches nothing or RLS blocks — no error is thrown.
- Reserved void reasons (docs/security.md §11b "Sitting codes"): `void_internal_exam_code` and
  `void_sitting_code` refuse an exact match for a system token in `RESERVED_VOID_REASONS`
  (`packages/db/src/schema.ts`) with `invalid_input`; notice readers key on `sitting_cancelled`.
  `checkSittingCode` (`apps/web/app/app/admin/internal-exams/actions/sitting-code-guard.ts`) is
  the app-side pre-check.

## `**/*.ts`

TypeScript source. Enforce:
- HTML/SVG/XML template builders: any function building an HTML/SVG/XML string via template
  literals must escape caller-supplied or DB-derived `${...}` interpolations with an HTML-entity
  escape helper (esc() or an equivalent entity-encoder) at the interpolation site — even when
  current call sites are server-trusted (.claude/rules/security.md rule 21).
- Never return a raw SDK `error.message` through an exported result type — from ANY source
  (Postgres, Resend, Stripe, any third-party SDK). Log the raw error server-side (console.error)
  and return a generic domain string or a closed error-literal union (.claude/rules/security.md rule 20).

## `packages/db/src/**/*.ts`

Database utility (SECURITY CRITICAL). Enforce:
- SECURITY DEFINER RPCs must have manual auth.uid() check + SET search_path = public, pg_temp (trigger functions with EXECUTE revoked from PUBLIC, anon and authenticated: search_path only).
- No hard DELETE anywhere — always UPDATE SET deleted_at = now(),
  except the hard-delete-by-design exceptions derived in docs/database.md §3.
  EXCEPTION: packages/db/src/__integration__/** teardown helpers
  (cleanupTestData/cleanupReferenceData) MAY hard-DELETE ephemeral
  per-suite fixtures — including the immutable tables audit_events /
  student_responses / quiz_session_answers — because it is the
  sanctioned service-role integration-DB reset (soft-delete can't
  reset accumulating fixtures); this is NOT production. See
  docs/database.md §3 (Soft Delete — hard-delete-by-design exception) +
  `.claude/skills/code-style/testing.md` R-TEST-05. Do not flag hard DELETE in this directory; the
  "no hard DELETE" rule still applies to the rest of packages/db/src.
- Service role key (adminClient): ONLY in packages/db/src/admin.ts. Flag if used elsewhere.
- Never return raw question options with correct answers to student-facing code.
- Use get_quiz_questions() RPC which strips correct answers. Exceptions are listed in the
  `no-answer-exposure` pre-merge check (report RPCs, practice-mode feedback, `start_discovery`).

## `supabase/migrations/**/*.sql`

Database migration (SECURITY AUDIT). Enforce:
- Every CREATE TABLE must have ALTER TABLE ... ENABLE ROW LEVEL SECURITY + FORCE ROW LEVEL SECURITY.
- RLS needs a policy for each command the table is INTENDED to permit — a command
  with no permitting policy is denied by default, so an immutable/read-only table
  carrying only a FOR SELECT policy is correct; do not flag its absent write
  policies. The clause is PER COMMAND: SELECT and DELETE take USING only;
  INSERT takes WITH CHECK only; UPDATE and FOR ALL accept both. Do not flag a
  policy for lacking a clause its command cannot carry. On UPDATE and FOR ALL,
  omitting WITH CHECK is SAFE — PostgreSQL reuses USING, so the write check then
  equals USING — do not flag that either. WITH CHECK is genuinely required only
  when the write predicate must DIFFER from the read one; flag a too-broad
  predicate, never a merely absent clause. The recognizer: a reused USING
  constrains only the columns it NAMES, so a too-broad predicate leaves every
  other column writable — that is the finding. tenant_isolation applies to
  ORG-SCOPED tables ONLY — those carrying an organization_id whose rows every
  member of the org may legitimately read, or the tenant root organizations
  itself, keyed on its own id. The per-student tables student_responses,
  quiz_session_answers and flagged_questions must NOT carry one, and never have:
  on student_responses the org-wide predicate would let every member of an
  organisation read every peer's submitted answers, and on the other two it
  raises 42703 at CREATE because neither has an organization_id column — that
  failure is itself the signal the template does not belong there. Flag any
  migration adding a tenant_isolation policy to a per-student table.
  (docs/security.md §3.) Policy predicates and SECURITY INVOKER function row
  filters call (select auth.uid()) / (select is_admin()), never bare auth.uid() /
  is_admin() (Supabase lint 0003 auth_rls_initplan); IF auth.uid() IS NULL
  null-guards and per-row trigger comparisons stay bare (docs/security.md §3). tenant_isolation MUST be
  declared FOR SELECT, on either of TWO INDEPENDENT GROUNDS — do not treat the
  first as a precondition for the second: (a) the table ALSO has role-gated write
  policies (is_admin() etc.), so an unqualified CREATE POLICY, which is FOR ALL,
  supplies a second weaker write path and the role gate never binds, since Postgres
  ORs permissive policies together — case public.questions
  (20260809000100_questions_tenant_isolation_select_only.sql); (b) the table has NO
  intended user-scoped write path, so the unqualified policy IS the entire access
  control — cases public.organizations, public.question_banks
  (20260820000100_tenant_isolation_select_only_four_tables.sql),
  which have no write policy at all and are written service-role only, so even an
  authenticated admin is denied. A FOR SELECT policy takes USING only; do NOT flag
  it for a missing WITH CHECK. DO flag any unqualified (FOR ALL) tenant_isolation
  policy: the invariant is that no table in public carries one. (docs/security.md §3.)
  ACCEPTED EXCEPTION — storage: the question-images bucket is public (public = true,
  verified on prod 2026-09-15; migration 20260410000009 sets it for fresh environments
  only, being ON CONFLICT DO NOTHING over a pre-existing bucket) and its SELECT policy
  question_images_public_read
  (20260324000053) is deliberately UNSCOPED. Do NOT flag it, or an equivalent
  unscoped read on that bucket, as a too-broad predicate: on a PUBLIC bucket the
  object endpoint serves by path without consulting RLS, so org-scoping the SELECT
  policy alone changes nothing and would falsely signal "fixed". The org-scoped
  INSERT/UPDATE/DELETE policies (20260324000055) are the real enforcement and DO
  stay in scope. TIME-BOUND, and NOT a permanent carve-out: it holds ONLY while the
  deployment is single-org, and the acceptance LAPSES the moment a second
  organization is onboarded, at which point the unscoped read is a real finding
  again — private bucket + signed URLs (#814) must land first. It covers the
  question-images bucket ONLY and does not transfer to any other public bucket. The
  lapse is NOT mechanically enforced — you see a diff, not live org state — so this
  exception stays active after multi-org onboarding until a human retires it (#1282).
  ONE PARTIAL TRIGGER YOU CAN APPLY, because it needs only the diff: if the diff
  would let a SECOND ORGANIZATION EXIST at runtime — a migration seeding a second
  row in organizations, a signup or provisioning endpoint that creates one, admin
  tooling that creates one — treat this exception as SPENT for that diff and raise
  the unscoped question-images read as a real finding, citing #814 as the gate that
  must land first. The test is whether a second org can come into existence, NOT
  whether the diff touches org-related code: an ALTER TABLE organizations, a new RLS
  policy on it, or a function that merely READS it is ordinary work — do not fire on
  those. This does NOT make the lapse mechanically enforced, and closes the
  likeliest path rather than the class: an organization created
  through the dashboard or the Management API never passes through a diff, so for
  that case the preceding text holds unchanged and this exception stays active
  until a human retires it.
  (docs/decisions.md Decision 69, docs/security.md §13.)
- Mutable tables must have deleted_at TIMESTAMPTZ NULL column.
- Immutable tables (student_responses, quiz_session_answers, audit_events): no PERMITTING
  UPDATE or DELETE policy. (Each does carry permissive USING (false) policies; those match
  zero rows and are not what denies the write — the absence of a permitting policy is.)
- audit_events is append-only. No PERMITTING UPDATE/DELETE policy. Ever. (It does carry
  audit_no_update / audit_no_delete USING (false); those match zero rows and are not the
  denial mechanism — the absence of a permitting policy is.)
- SECURITY DEFINER functions: auth.uid() check + SET search_path = public, pg_temp (trigger functions with EXECUTE revoked from PUBLIC, anon and authenticated: search_path only).
- Audit-event INSERT subqueries: every INSERT INTO audit_events block inside a
  SECURITY DEFINER function must filter deleted_at IS NULL on any user, session,
  question or membership FK lookup used to populate actor_id, actor_role, or
  session-derived columns. The outer auth guard does not cover these independent
  subqueries. Flag any INSERT INTO audit_events subquery missing AND deleted_at IS NULL.
- Multi-policy RLS table reads: when a SECURITY INVOKER/DEFINER function reads a
  table with more than one permissive SELECT policy and returns the caller's OWN rows,
  it must scope the SELECT explicitly: WHERE <owner_col> = (select auth.uid()), or
  WHERE <owner_col> = p_student_id PAIRED WITH an auth.uid() = p_student_id identity
  guard. The identity guard alone only validates the parameter and does not scope the
  read. Postgres ORs permissive policies, so RLS
  alone over-scopes to the broader admin policy. Admin/org-wide RPCs behind
  is_admin() are exempt. Flag any per-caller RPC reading SUCH a table without one of
  the two scoping forms above — do not limit the check to a fixed list. The set is
  derived from pg_policies (cmd IN ('SELECT','ALL'), permissive, GROUP BY tablename
  HAVING count(*) > 1) and grows with any migration adding a second read policy;
  docs/security.md §3 carries the current members, which as of 2026-05-26 were
  student_responses, quiz_sessions, exam_configs and audit_events. Note cmd 'ALL' is
  the unqualified CREATE POLICY form and permits SELECT too.
- Views over student-owned tables: must be security_invoker = true (a non-invoker view
  runs as owner and returns every org's rows). public.counted_student_responses (mig
  20261130000850) is security_invoker; readers over it keep the explicit
  student_id = (select auth.uid()) scope. Flag any CREATE VIEW over a student table
  without security_invoker = true.
- SECURITY DEFINER soft-delete SELECT filter: every SELECT inside a SECURITY DEFINER
  function must filter AND deleted_at IS NULL on soft-deletable tables. These functions
  are owned by postgres, which holds BYPASSRLS, so RLS is not evaluated at all and the
  soft-delete filter must be replicated manually in every query. (SECURITY DEFINER ALONE
  does not bypass RLS — it re-runs as the owner, and under FORCE ROW LEVEL SECURITY not
  even the owner is exempt; the bypass comes from the owner's BYPASSRLS attribute.) Write-once carve-out: SELECTs fetching records by IDs
  stored in an immutable, write-once column may omit the filter. Examples include
  (docs/security.md §15 is the authoritative list, not this enumeration): (a) finish_quiz_session (via _grade_session_progress and _score_graded_session),
  check_quiz_answer, check_non_mc_answer, and save_quiz_answer reading
  questions via quiz_sessions.config.question_ids (written once at session start), and
  get_restored_feedback reading questions via the same frozen config.question_ids for the
  caller's answered progress rows of an open practice session only;
  (b) get_vfr_rt_exam_questions and get_vfr_rt_exam_results reading questions via the
  same frozen config.question_ids, with IDs derived server-side from the caller-owned
  session row, never from client input; (c) get_report_correct_options,
  get_admin_report_correct_options, get_report_answer_keys,
  get_admin_report_answer_keys, get_report_explanations, and finish_quiz_session's results join, reading questions via
  quiz_session_answers.question_id — a write-once FK on the immutable, append-only
  quiz_session_answers table. quiz_sessions.config.question_ids is write-once via
  trg_quiz_sessions_immutable_columns (mig 079); quiz_session_answers.question_id via the
  absence of any permitting UPDATE or DELETE policy. Any new write-once carve-out
  instance must (a) cite the immutable write-once column, (b) include that citation in
  an inline comment at the call site, and (c) cross-reference docs/database.md §3
  "Scoring Soft-Deleted Questions" (per docs/security.md §15). Syllabus-parent carve-out (docs/security.md §15 (d)): a read of
  easa_subjects/easa_topics/easa_subtopics may omit the filter only as (i) the FK parent of a live
  row — question, exam config, or a distribution of a live exam config (a lookup by code, e.g. parts_config topic codes, still filters), (ii) a history name lookup, (iii) set_user_enrolments sweeping a course's subjects, or
  (iv) private.accessible_subject_ids() membership; it names the case inline, and a read that
  LISTS syllabus rows still filters; (a)-(c) above do not apply to it. Flag any SECURITY DEFINER
  SELECT on a soft-deletable table missing AND deleted_at IS NULL that lacks a cited
  write-once carve-out or a named §15 (d)/(e)/(f)/(g)/(h) case, and flag any write-once carve-out missing the docs/database.md §3 cross-reference.
  Member-count carve-out (docs/security.md §15 (e)): get_student_groups_with_counts may read users without the filter to count deactivated group members (admin-gated, org-scoped, aggregate counts only, named inline).
  Sitting carve-out (docs/security.md §15 (f)): sitting RPCs may read users without the filter for the purposes §15 (f) lists (admin-gated, org-scoped, named inline).
  Cancelled-sitting carve-out (docs/security.md §15 (g)): sitting reads may reach a cancelled (soft-deleted) exam_sittings row without the filter (admin-gated, org-scoped, named inline).
  Carve-out for the edit/delete writers named in docs/security.md §15 (h): they may read their own target row by id without the filter, only to raise <x>_not_found after the author check (org-scoped, named inline).
  (security.md §9 / docs/security.md §15; docs/database.md §3.)

## `supabase/migrations/*.sql`

Database migration (SECURITY AUDIT), continued. Enforce:
- Plaintext exam codes (docs/security.md §11b "Plaintext code storage", "Sitting codes"):
  flag `internal_exam_codes.code` in a student-callable RPC's result, in any `audit_events`
  metadata, or in an issue/preview RPC result. Admin-gated reads (e.g. `list_exam_sitting_roster`)
  may return it; `list_invigilation_roster` may return it to an admin or the sitting's assigned
  invigilator, nothing wider.
- Sitting lock and redeem-gate order (docs/security.md §11b): flag a sitting writer that touches
  `internal_exam_codes` without first locking its `exam_sittings` row (`private.sitting_lock()`
  FOR UPDATE; FOR SHARE inline in `start_internal_exam_session` and via
  `private.lock_open_sitting` in `end_internal_attempt`, `end_finished_attempt_misconduct` and the note and incident writers);
  flag any other mode. `void_internal_exam_code`
  takes no sitting lock by design. `start_internal_exam_session`
  locks `exam_sittings` FOR SHARE, then the `exam_sitting_entries` row FOR SHARE, then
  `internal_exam_codes` FOR UPDATE; flag any other order. Any writer that locks the sitting
  and an entry or code takes the sitting lock first.
  Flag a sitting redeem that checks `already_passed` (`private.sitting_pass_gate`) before the
  `active_session_exists` guard.
- Start-RPC admit gate: `start_internal_exam_session` refuses a sitting code unless its entry is
  admitted (`not_admitted`, mig `20261129000410`); a sitting code requires a non-NULL
  `p_declaration_version` matching the sitting mode (`declaration_required` when NULL,
  `invalid_declaration_version` when wrong; migs `20261129000410`, `20261129000420`); a legacy
  code (no sitting) is exempt and accepts a NULL version. `quiz_sessions.declaration_version` and
  `declaration_accepted_at` have no `authenticated` UPDATE grant. `quiz_sessions.extra_seconds`
  (mig `20261130000100`) has no `authenticated` UPDATE or INSERT grant. Flag a redeem path that
  skips the admit check, any client/student write to these columns, and any GRANT that adds
  `extra_seconds`. An `internal_exam` finish/answer deadline in SQL must be
  `private.session_deadline(started_at, time_limit_seconds, extra_seconds)`; flag one that
  omits `extra_seconds` or the 30 s grace, or inlines `started_at + time_limit_seconds`.
  Exception: `extend_internal_attempt` (mig `20261203000400`) compares
  `started_at + (time_limit_seconds + extra_seconds)` inline with no grace by design (Decision 302).
  `quiz_sessions.extra_seconds` is written only by `extend_internal_attempt` (presets 300/600/900,
  total <= 1800, running attempts only); flag any other writer.
  App deadlines read stored `extra_seconds` through `apps/web/lib/session-deadline.ts` (countdown,
  `isExamOverdue` via `isSessionOverdue`, the session loader and the session-status poll, Decision 301);
  the roster Extend gate (`extendDeadlineMs` in `apps/web/app/app/invigilation/_utils/notes.ts`) uses
  `effectiveLimitSeconds` with no grace, matching `extend_internal_attempt`. Flag an `internal_exam` app
  deadline built from `time_limit_seconds` alone.
  `quiz_sessions.end_reason` and `end_reason_text` have no `authenticated` UPDATE grant;
  `end_internal_attempt` (mig `20261130000890`) and `end_finished_attempt_misconduct` (mig `20261130000900`, admin only, finished attempts) are the only writers. Flag any client/student
  write to them and any GRANT adding them.
  Sitting-staff write RPCs (`end_internal_attempt`, `extend_internal_attempt`, note and incident writers) call
  `private.sitting_staff_guard()` first; attempt-scoped writers (`end_internal_attempt`, `extend_internal_attempt`, note
  writers) resolve the attempt via `private.invigilated_attempt`, incident writers check the
  sitting via `private.sitting_invigilator_check`; flag one that does not. In `end_internal_attempt`, past `private.session_deadline` a
  `technical` end is refused for everyone and `misconduct` is accepted only for
  `staff_role = 'admin'`; flag any relaxation. Flag a student-facing read (RPC or route) that
  returns `end_reason_text`, except the student's own `quiz_sessions` row under RLS and the
  student GDPR export; `list_my_internal_exam_history` returns the `end_reason` category only, plus `end_actor`.
  The `internal_exam.time_extended` audit reason text is readable by admins and the actor, and by the
  sitting's invigilator after the attempt ends via `list_invigilation_report_extensions`; flag
  any student-facing read or copy of it into a candidate-visible surface (Decision 302).
  `private.session_deadline` keeps EXECUTE revoked from PUBLIC, anon and authenticated; flag
  any GRANT of it.
- Reserved void reasons (docs/security.md §11b "Sitting codes"): the system tokens
  in `RESERVED_VOID_REASONS` (`packages/db/src/schema.ts`) are refused with `invalid_input` by
  `void_sitting_code` and `void_internal_exam_code`. Notice readers key on `sitting_cancelled`,
  so flag any new RPC that writes a caller-supplied `void_reason` without the same refusal.
- Sibling SECURITY DEFINER RPC guard-set consistency: when a migration adds or
  rewrites a SECURITY DEFINER function, compare its guard set against the siblings
  in its feature family. A guard present in any sibling and absent here is a GAP.
  Especially flag a MISSING active-user / soft-deleted-caller gate — a `PERFORM 1`
  or (the common codebase form) a `SELECT … INTO … FROM users WHERE id = <uid> AND
  deleted_at IS NULL; IF NOT FOUND THEN RAISE 'user not found or inactive'` that
  also captures org_id/role — on a per-caller read/write RPC whose siblings have it; it
  leaks data/answer-keys to a deactivated account with a live JWT. Justified
  exceptions: is_admin()-gated admin/org-wide RPCs (no per-caller scoping);
  functions reading no soft-deletable table; functions with no audit_events INSERT.
  The RAISE token spelling splits by RPC family and BOTH are correct — as of
  2026-09-01 the exam-session / report / batch-submit family, the internal-exam
  student reads and the analytics readers all raise the space-separated
  'user not found or inactive', while the VFR-RT / quiz-question-serving family
  raises 'user_not_found_or_inactive'. Both families are OPEN and keep gaining
  members, so treat this as an as-of list, not a census. Do NOT flag either
  spelling as wrong; flag only a MISMATCH with the family the function belongs to. This rule covers SECURITY DEFINER
  functions only: a SECURITY INVOKER function has RLS evaluated for it and needs no
  manual gate when every table it reads carries a <table>_select_active_caller
  policy or is reached through users (a new student-owned table gets that
  policy): RESTRICTIVE SELECT policies on private.is_active_user() cover the
  student-owned tables and tenant_isolation covers questions (Decision 151). New
  policies and functions use (select private.is_active_user()); a SECURITY
  DEFINER caller still RAISEs its family's active-user token when it is false;
  existing inline gates stay.
  (security.md rule 12 / docs/security.md §11c; precedent #856, gaps #883.)
- Single-active-session invariant (docs/security.md §11d): any NEW start-session RPC
  that INSERTs an active quiz_sessions row (ended_at IS NULL, any mode) must first
  soft-delete the caller's own abandoned 'discovery' row (the documented §11d
  transition), then raise 'another_session_active' when any OTHER active
  (ended_at IS NULL AND deleted_at IS NULL) session exists. The global partial unique index
  uq_one_active_session_per_student (mig 136) is the concurrent-race backstop —
  a NEW start-session RPC must carry BOTH the explicit pre-check AND an
  EXCEPTION WHEN unique_violation handler mapping violations of that index to
  'another_session_active' (the deployed pattern in the 20260629
  *_single_active_guard migrations, e.g. start_exam_session); flag a new start
  RPC missing either.
- Live-exam read closure (docs/security.md §4 "Live-Exam Read Closure", #1397): a NEW or
  modified student reader of old answers, reports or explanations (get_report_*,
  get_vfr_rt_exam_results, finish_quiz_session on an ended session) raises
  'live_exam_in_progress' while private.live_exam_mode() = 'internal_exam', after the
  ownership and ended guard (get_quiz_progress returns answers [] instead); a NEW
  student-owned history table gets a RESTRICTIVE SELECT on
  (select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam' (questions carries
  questions_select_not_live_internal_exam); an authenticated client never selects
  explanation_text or explanation_image_url from questions.
- Enrolment gate (docs/security.md § 3, bullet "Enrolment gate"; Decisions 162/165/167): student
  reads of easa_subjects, easa_topics, easa_subtopics, questions and exam_configs are
  AND-ed with an AS RESTRICTIVE *_select_enrolled policy over
  private.accessible_subject_ids() (migs 20261028000100, 20261028000600); a NEW
  reference-data table keyed by subject gets the same policy. A SECURITY DEFINER reader
  keyed by raw question/subject ids filters subject_id IN (SELECT
  private.accessible_subject_ids()) (get_quiz_questions, mig 20261028000300);
  session- and caller-keyed readers are not re-checked. quiz_sessions INSERT and the deleted_at
  revive pass trg_quiz_sessions_enforce_enrolment / _revive ('not_enrolled'; no-op
  when auth.uid() IS NULL). The start RPCs (start_exam_session, start_discovery,
  start_vfr_rt_exam_session, start_quiz_session, start_internal_exam_session) raise
  'not_enrolled' before any subject-scoped read, and start_quiz_session counts a hidden
  question as invalid (migs 20261028000700-20261028001100); flag a start RPC that reads
  subject-scoped data or raises a subject-specific error before that pre-gate.
  question_comments SELECT/INSERT follow question visibility
  (mig 20261028000400). RESTRICTIVE census: _select_active_caller on student-owned
  tables plus *_select_enrolled on reference data, and
  question_comments_select_visible_question / question_comments_insert_visible_question.
  Flag a new subject-scoped read path missing the filter.

## `**/.env*`

`.env.example`: placeholders only; flag a real-looking value.
Any other `.env*` file: CRITICAL, never committed. Block this PR immediately.
Check for leaked secrets: API keys, service role keys, database URLs.

## `apps/web/next.config.ts`

Check that security headers are preserved:
- Content-Security-Policy, X-Frame-Options, X-Content-Type-Options
- Strict-Transport-Security, Referrer-Policy, Permissions-Policy
Flag if any security header is removed or weakened.

## Check `no-secrets`

Scan for leaked secrets in the diff:
- Patterns: eyJ (JWT), sk_live_, service_role, sbp_, -----BEGIN, SUPABASE_SERVICE_ROLE
- .env files committed
- Any added `gitleaks:allow` comment and any `.gitleaks.toml`/`.gitleaksignore`/`.github/workflows/secret-scan.yml` change.
- NEXT_PUBLIC_ env vars containing secret keys
- Hardcoded Supabase URLs or API keys in source files
In test files, ignore only explicit fake placeholder values
(e.g., 'test-service-role-key', 'fake-key', 'mock-token').
Continue scanning test files for all other secret patterns.
Block if any real secret value is found.

## Check `no-answer-exposure`

Check for correct answer exposure:
- Direct SELECT * FROM questions or .select('*') on questions table
- Returning raw options JSONB with correct:true to student-facing code
- Any path that bypasses get_quiz_questions() RPC for active quiz sessions
- An `ordering` item id not equal to `ordering_item_id(text)` (fixtures included), or
  an ordering delivery that is not a uniform `ORDER BY random()` shuffle — the stored
  array order IS the answer key (docs/security.md, #1045)
- A `diagram_label` label id not equal to `'l1' || substr(ordering_item_id(text), 3)`, or
  a zone id not equal to the `deriveZoneId` derivation (fixtures included) — a hand id
  can encode the answer key (docs/security.md, #1215)
EXCEPTION: Post-session report queries (e.g. getQuizReport) that SELECT
questions server-side and strip the correct field before returning to the
client are acceptable. The student has already answered — showing the correct
answer is intentional feedback. Verify BOTH: (1) the stripping logic removes
`correct` from options before returning to the client, AND (2) the query
confirms the session is completed (ended_at IS NOT NULL) before fetching
question data. Block if either condition is missing.
EXCEPTION: `start_discovery` (Study/Discovery mode) returns
`correct_option_id` by design (docs/security.md §4). Verify the function keeps the
single-active-session deny (`another_session_active` for a live exam), the `deleted_at IS NULL AND status = 'active'` filters, and the explicit
own-org join; never `SELECT *` or raw `options` JSONB. Block if any is missing.
EXCEPTION: practice-mode feedback (`smart_review` / `quick_quiz` only) for a question
answered in the caller's OPEN session — `check_quiz_answer` / `check_non_mc_answer` after
an answer, `get_restored_feedback` on resume — returns the key by design (.claude/rules/security.md
rule 1). Verify the RPC refuses exam modes (`unsupported_session_mode`), reads only the
caller's own open session (`student_id` + `ended_at IS NULL`), and only questions in the
frozen `config.question_ids` (`get_restored_feedback`: only own answered progress rows).
Block if any is missing.
EXCEPTION: the invigilation report RPCs `get_invigilation_report_session`,
`list_invigilation_report_answers`, `list_invigilation_report_questions`,
`get_invigilation_report_answer_keys`, `list_invigilation_report_extensions` (mig
20261205000100) (docs/security.md § Post-Session Exception:
Invigilation Report RPCs, #1924). Verify each calls `private.invigilation_report_guard`
(sitting_staff_guard, invigilated_attempt, the attempt's `ended_at IS NOT NULL AND
deleted_at IS NULL`), only `get_invigilation_report_answer_keys` returns keys, and a
voided attempt nulls the score fields only. Block if any is missing.

## Check `soft-delete-only`

Flag any hard DELETE in application code or migrations on a soft-delete table;
it must use UPDATE SET deleted_at = now() instead.
Derive the set, do not trust a list: a table is soft-delete when it has a
deleted_at column in packages/db/src/types.ts AND docs/database.md §3 does not
record it as a hard-delete exception. Re-derive when a migration adds or drops
deleted_at. As of 2026-08-19 (UTC) the set was organizations, users, question_banks,
questions, courses, lessons, quiz_sessions, flagged_questions, exam_configs,
internal_exam_codes. As of 2026-10-26 (UTC, mig 20261027000100) lessons is dropped,
courses is recreated without deleted_at, and course_enrolments is added.
As of 2026-11-08 (UTC, mig 20261107000100) easa_subjects, easa_topics and
easa_subtopics are added (soft-deleted via soft_delete_syllabus_item).
As of 2026-11-15 (UTC, mig 20261115000100, #1776) student_groups and
student_group_members are added. As of 2026-11-17 (UTC, mig 20261116000100, #1777)
exam_sittings, exam_sitting_candidates and exam_sitting_entries are added.
As of 2026-11-30 (UTC, mig 20261130000300, #1778) exam_attempt_notes and
exam_sitting_incidents are added.
Hard-delete-by-design (docs/database.md §3): quiz_drafts,
exam_config_distributions, question_comments — the last of these DOES have a
deleted_at column, so it is absent from the set above by policy, not by oversight;
the column is an unused safety net and §3 records the exception.
Teardown exceptions (docs/database.md §3): hard DELETE in `packages/db/src/__integration__/**` and `apps/web/e2e/helpers/**` fixture teardown is allowed.
