# Security rules

Per-path security checks. For each changed file, apply every block whose glob matches; the `## Check` sections apply to every changed file. A violation is CRITICAL, unless its line says SUGGESTION. Adds to `docs/security.md` and `docs/database.md`, which stay binding.

Where a line names a rule id, read that rule, its bullets and its "Review:" bullets in the named file before you check it. A breach that the diff adds, changes or causes is a violation, unless the rule or one of its bullets exempts it.

One cause is one finding: name the rule that fits best.

## `apps/web/app/**/route.ts`

Route Handler. Facts of single handlers: docs/security.md Route Handler reads. Enforce:
- R-ENTRY-01, browser-started reads (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-02, what a route handler may do (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-INPUT-01, input check (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-ENTRY-05, error text and error logs (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-AUTH-04, sign-in check (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-05, sign-in return path and redirects (`.claude/skills/security/sign-in-rules.md`): CRITICAL.

## `apps/web/app/**/actions.ts`, `apps/web/app/**/actions/**/*.ts` (excluding `*.test.ts`)

Server Action file. Enforce:
- R-AUTH-04, sign-in check (`.claude/skills/security/sign-in-rules.md`): CRITICAL. SUGGESTION when only the comment of condition 4 is missing.
- R-INPUT-01, input check (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-AUTH-03, identity (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-02, role check (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-ENTRY-01, browser-started reads (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-04, database results (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-INPUT-08, reserved void reasons (`.claude/skills/security/input-rules.md`): CRITICAL.

## `apps/web/**/*.ts`, `apps/web/**/*.tsx` (excluding tests, `apps/web/e2e/**` and `apps/web/scripts/**`)

App code. Enforce:
- A file with a 'use server' directive outside the paths of the Server Action block follows that block
  too, and so does an inline server action.
- R-ORG-01, organisation scope (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-02, use of the privileged key (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-03, stored files (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-05, filter by user (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-07, links between organisations (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ACCESS-09, deleted rows outside definer functions (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-10, listed fields only (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-SECRET-03, service role key (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-HDR-01, security headers (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-AUTH-01, request gate (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-02, role check (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-03, identity (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-05, sign-in return path and redirects (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-06, passwords (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-07, second factor (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-09, rate limits (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-10, reminder fields (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-INPUT-01, input check (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-INPUT-02, text length (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-INPUT-03, type assertions (`.claude/skills/security/input-rules.md`): SUGGESTION.
- R-INPUT-04, list size (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-INPUT-05, search patterns (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-INPUT-07, exported files (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-ENTRY-03, writes in a read (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-04, database results (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-05, error text and error logs (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-06, redirect in a try block (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-LOG-03, server log (`.claude/skills/security/SKILL.md`): SUGGESTION.

## `apps/web/proxy.ts`

- R-AUTH-01, request gate (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-HDR-01, security headers (`.claude/skills/security/SKILL.md`): CRITICAL.

## `supabase/config.toml`

- R-ACCESS-05, grants (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-AUTH-06, passwords (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-08, session settings (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-09, rate limits (`.claude/skills/security/sign-in-rules.md`): CRITICAL.

## `**/*.ts`

TypeScript source. Enforce:
- R-INPUT-06, encoded output (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-ENTRY-05, error text and error logs (`.claude/skills/security/entry-rules.md`): CRITICAL.

## `packages/db/src/**/*.ts`

Database utility (SECURITY CRITICAL). Enforce:
- R-FN-03, caller check and search path (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- No hard DELETE anywhere — always UPDATE SET deleted_at = now(),
  except the hard-delete-by-design exceptions derived in docs/database.md §3.
  EXCEPTION: packages/db/src/__integration__/** teardown helpers
  (cleanupTestData/cleanupReferenceData) MAY hard-DELETE ephemeral
  per-suite fixtures — including the immutable tables audit_events /
  student_responses / quiz_session_answers — because it is the
  sanctioned service-role integration-DB reset (soft-delete can't
  reset accumulating fixtures); this is NOT production. See
  docs/database.md §3 (Soft Delete — hard-delete-by-design exception).
  Do not flag hard DELETE in this directory; the
  "no hard DELETE" rule still applies to the rest of packages/db/src.
- R-SECRET-03, service role key (`.claude/skills/security/SKILL.md`): CRITICAL.
- Never return raw question options with correct answers to student-facing code.
- Use get_quiz_questions() RPC which strips correct answers. Exceptions are listed in the
  `no-answer-exposure` pre-merge check (report RPCs, practice-mode feedback, `start_discovery`).

## `supabase/migrations/**/*.sql`

Database migration (SECURITY AUDIT). Enforce:
- R-ACCESS-01, row security on (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-02, policy for each permitted command (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-03, wrapped caller checks (`.claude/skills/supabase-rls/access-rules.md`): SUGGESTION.
- R-ACCESS-04, views (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-05, grants (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-06, deactivated user (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-07, profile fields (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-08, enrolment (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-09, deleted rows outside definer functions (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ACCESS-10, listed fields only (`.claude/skills/supabase-rls/access-rules.md`): CRITICAL.
- R-ORG-01, organisation scope (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-03, stored files (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-04, organisation-wide policies (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-05, filter by user (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-ORG-06, one content bank (`.claude/skills/security/organisation-rules.md`): SUGGESTION.
- R-ORG-07, links between organisations (`.claude/skills/security/organisation-rules.md`): CRITICAL.
- R-MODEL-01, constraints (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-MODEL-02, id and creation time (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-MODEL-03, most specific level (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-AUTH-07, second factor (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-09, rate limits (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-LOG-01, required events and their metadata (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-LOG-02, readers of the event log (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-ENTRY-03, writes in a read (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-INPUT-04, list size (`.claude/skills/security/input-rules.md`): CRITICAL.
- Mutable tables must have deleted_at TIMESTAMPTZ NULL column.
- Immutable tables (student_responses, quiz_session_answers, audit_events): no PERMITTING
  UPDATE or DELETE policy. (Each does carry permissive USING (false) policies; those match
  zero rows and are not what denies the write — the absence of a permitting policy is. Do not
  flag these old policies; a new one is a breach of R-ACCESS-02.)
- audit_events is append-only. No PERMITTING UPDATE/DELETE policy. Ever. (It does carry
  audit_no_update / audit_no_delete USING (false); those match zero rows and are not the
  denial mechanism — the absence of a permitting policy is.)
- R-FN-03, caller check and search path (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-02, new definer function in `public` (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-05, deleted rows in definer reads and audit-event lookups (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-08, bounded list functions (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-FN-09, functions in check constraints (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-FN-10, function rights and STRICT (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.

## `supabase/migrations/*.sql`

Database migration (SECURITY AUDIT), continued. Enforce:
- Plaintext exam codes (R-LOG-01 for events; docs/security.md §11b "Plaintext code storage", "Sitting codes"):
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
- R-INPUT-08, reserved void reasons (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-FN-04, guards of the function family (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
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

## `**/.env*`

- R-SECRET-01, secrets in the repo (`.claude/skills/security/SKILL.md`): CRITICAL. Block this PR immediately.

## `apps/web/next.config.ts`

- R-HDR-01, security headers (`.claude/skills/security/SKILL.md`): CRITICAL.

## Check `no-secrets`

Scan the diff:
- R-SECRET-01, secrets in the repo (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-SECRET-02, scanner configuration (`.claude/skills/security/SKILL.md`): CRITICAL.
- R-SECRET-03, service role key (`.claude/skills/security/SKILL.md`): CRITICAL.
- Hardcoded Supabase URLs in source files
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
