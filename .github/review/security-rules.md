# Security rules

Per-path security checks. For each changed file, apply every block whose glob matches; the `## Check` sections apply to every changed file. A violation is CRITICAL, unless its line says SUGGESTION. SUGGESTION is for the breach of the rule alone. Data loss, a security gap or a concrete misbehaviour keeps its normal severity. A CRITICAL of this file stays CRITICAL, also without a concrete scenario. Adds to `docs/security.md` and `docs/database.md`, which stay binding.

Where a line names a rule id, read that rule, its bullets and its "Review:" bullets in the named file before you check it. A breach that the diff adds, changes or causes is a violation, unless the rule or one of its bullets exempts it.

One cause is one finding: name the rule that fits best.

Content of a security finding: R-REV-06 and R-REV-07 (`.claude/skills/security/review-rules.md`).

## `apps/web/app/**/route.ts`

Route Handler. Facts of single handlers: docs/security.md Route Handler reads. Enforce:
- R-ENTRY-01, browser-started reads (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-02, what a route handler may do (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-INPUT-01, input check (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-ENTRY-05, error text and error logs (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-AUTH-04, sign-in check (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-05, sign-in return path and redirects (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-REV-08, siblings of a new endpoint (`.claude/skills/security/review-rules.md`): CRITICAL.

## `apps/web/app/**/actions.ts`, `apps/web/app/**/actions/**/*.ts` (excluding `*.test.ts`)

Server Action file. Enforce:
- R-AUTH-04, sign-in check (`.claude/skills/security/sign-in-rules.md`): CRITICAL. SUGGESTION when only the comment of condition 4 is missing.
- R-INPUT-01, input check (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-AUTH-03, identity (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-AUTH-02, role check (`.claude/skills/security/sign-in-rules.md`): CRITICAL.
- R-ENTRY-01, browser-started reads (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-ENTRY-04, database results (`.claude/skills/security/entry-rules.md`): CRITICAL.
- R-INPUT-08, reserved void reasons (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-REV-08, siblings of a new endpoint (`.claude/skills/security/review-rules.md`): CRITICAL.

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

## `apps/web/app/**/*.ts`, `apps/web/app/**/*.tsx`, `apps/web/app/**/*.css`, `apps/web/components/**/*.ts`, `apps/web/components/**/*.tsx`, `apps/web/lib/**/*.ts` (excluding tests)

Screens and the texts that they show. Enforce:
- R-UF-01, level of a message (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-02, how long a message stays (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-03, save state (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-04, place of a success (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-05, content of a message (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-06, words (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-07, typed values (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-08, control that is not available (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-09, slow work (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-10, way out (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-11, try again or refuse (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-12, empty and partial screens (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UF-13, the app speaks first (`.claude/skills/user-feedback/SKILL.md`): SUGGESTION.
- R-UI-01, tokens and shared parts (`.claude/skills/ui-ux/SKILL.md`): CRITICAL.
- R-UI-02, control states (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-03, accessibility (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-04, screen width and touch size (`.claude/skills/ui-ux/SKILL.md`): CRITICAL.
- R-UI-05, place in the app and on the screen (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-06, one word (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-07, one text, dates (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-08, same as the other screens (`.claude/skills/ui-ux/SKILL.md`): CRITICAL.
- R-UI-09, undo or ask first (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-10, nothing jumps (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-11, each thing once (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-12, own page of a thing (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.
- R-UI-13, page change (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.

## `apps/web/content/docs/**/*.md`

- R-UI-06, one word (`.claude/skills/ui-ux/SKILL.md`): SUGGESTION.

## `**/*.ts`, `**/*.tsx`, `**/*.mjs`, `**/*.sql` (comments only)

- R-CMT-01, what a comment states (`.claude/skills/code-style/docs-and-comments.md`): SUGGESTION.
- R-CMT-02, workarounds and suppressions (`.claude/skills/code-style/docs-and-comments.md`): SUGGESTION.
- R-CMT-03, claims of a comment (`.claude/skills/code-style/docs-and-comments.md`): SUGGESTION.

## `CLAUDE.md`, `docs/*.md`, `.claude/**/*.md`, `.github/review/*.md`

- R-REV-04, one home for a security rule (`.claude/skills/security/review-rules.md`): SUGGESTION.
- R-REV-10, text about a control (`.claude/skills/security/review-rules.md`): SUGGESTION.
- R-CMT-03, claims of a text (`.claude/skills/code-style/docs-and-comments.md`): SUGGESTION.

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
- R-SECRET-03, service role key (`.claude/skills/security/SKILL.md`): CRITICAL.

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
- R-FN-03, caller check and search path (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-02, new definer function in `public` (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-05, deleted rows in definer reads and audit-event lookups (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-FN-08, bounded list functions (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-FN-09, functions in check constraints (`.claude/skills/supabase-rls/SKILL.md`): SUGGESTION.
- R-FN-10, function rights and STRICT (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.

## `supabase/migrations/*.sql`

Database migration (SECURITY AUDIT), continued. Enforce:
- R-INPUT-08, reserved void reasons (`.claude/skills/security/input-rules.md`): CRITICAL.
- R-FN-04, guards of the function family (`.claude/skills/supabase-rls/SKILL.md`): CRITICAL.
- R-REV-08, siblings of a new endpoint (`.claude/skills/security/review-rules.md`): CRITICAL.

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

## Check `exam-rules`

- R-ASSESS-01, serving functions (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-02, closed key columns (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-03, order and ids (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-04, paths to an answer key (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-05, running supervised exam (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-06, one open attempt (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-07, who changes an attempt (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-08, voids (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-09, deadline (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-10, entry codes (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-11, lock and check order (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-12, exam setup (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-13, grading (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-14, staff scope (`.claude/skills/security/exam-rules.md`): CRITICAL.
- R-ASSESS-15, answers in an open attempt (`.claude/skills/security/exam-rules.md`): CRITICAL.

## Check `record-rules`

- R-REC-01, soft delete (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-02, deletion columns of a new table (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-03, append-only rows (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-04, training records (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-05, test data (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-06, deleted syllabus items (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.
- R-REC-07, reads that show deleted records (`.claude/skills/supabase-rls/record-rules.md`): CRITICAL.

## Check `privacy-rules`

- R-PRIV-01, consent (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-02, minimum data (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-03, own data export (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-04, formal request for staff notes (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-05, staff notes on screens (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-06, privacy notice (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-07, deletion of personal data (`.claude/skills/security/privacy-rules.md`): CRITICAL.
- R-PRIV-08, health data (`.claude/skills/security/privacy-rules.md`): CRITICAL.
