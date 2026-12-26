---
name: supabase-rls
description: Supabase RLS and SECURITY DEFINER patterns for this repo. Load when writing or reviewing migrations, tables, foreign keys, policies, views, grants, RPCs, deletes, client reads or reads that show deleted records, running local integration/E2E tests, `supabase db push --local` or `db reset`.
---

# Supabase RLS Patterns — LMS Plus v2

## Access rules (R-ACCESS)

Functions for questions, answers, grading, answer keys, attempts and entry codes: `.claude/skills/security/exam-rules.md` (R-ASSESS-01 to R-ASSESS-15).
R-ACCESS-01 to R-ACCESS-10 are in `.claude/skills/supabase-rls/access-rules.md`. Read it before a policy, a view, a grant or a client read.
Organisation-wide policies, links between organisations and stored files: `.claude/skills/security/organisation-rules.md` (R-ORG-01 to R-ORG-07). The two grounds for `tenant_isolation` as `FOR SELECT`: `docs/security.md` §3.

Deletes, new tables, append-only rows, foreign keys, test clean-up and reads that show deleted records: `.claude/skills/supabase-rls/record-rules.md` (R-REC-01 to R-REC-07). Personal data: `.claude/skills/security/privacy-rules.md` (R-PRIV-01 to R-PRIV-08).

```sql
-- ✅ CORRECT: student_responses is append-only (R-REC-03) — read policy only.
-- Rows are written solely by SECURITY DEFINER RPCs owned by postgres. SECURITY
-- DEFINER alone does NOT bypass RLS: these RPCs bypass it because postgres
-- holds BYPASSRLS. FORCE does not change that (R-ACCESS-01).
-- No deleted_at filter: immutable tables carry no deleted_at column.
-- No organization_id predicate: student_id = (select auth.uid()) already
-- scopes to a single user. A deactivated caller: R-ACCESS-06.
CREATE POLICY "students_read_responses"
  ON student_responses FOR SELECT TO authenticated
  USING (student_id = (select auth.uid()));

-- ❌ WRONG: never grant students a direct INSERT here. Exactly this policy
-- shipped in mig 20260311000005 and was dropped for security in
-- 20260311000006_restrict_immutable_inserts.sql.
-- CREATE POLICY "students_insert_responses"
--   ON student_responses FOR INSERT
--   WITH CHECK (student_id = (select auth.uid()));
```

A new view: R-ACCESS-04.

## Soft delete filter — the default, not an absolute
R-ACCESS-09 owns the rule. The reads that may show deleted records: R-REC-07.
```sql
-- A SELECT policy on a soft-delete table normally includes:
AND deleted_at IS NULL
```
Deliberate exceptions exist, so verify the table before adding it. `quiz_sessions`'
`students_select_sessions` (mig `20260313000023`) omits the filter on purpose — students must
still read soft-deleted sessions for report access — and `flagged_questions` filters in app code
instead (`docs/database.md` §3). Adding the filter to either would break a shipped flow.

Inside a SECURITY DEFINER function: R-FN-05 below. Exceptions: `docs/security.md` §15.

## RPC pattern (SECURITY DEFINER)
```sql
-- The definer function: private schema, checks the caller itself.
CREATE FUNCTION private.get_example(p_session_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student_id UUID := auth.uid();
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  IF NOT (SELECT private.is_active_user()) THEN
    RAISE EXCEPTION 'user_not_found_or_inactive'; -- the token of the function family (R-FN-04)
  END IF;
  -- reads: scope by v_student_id, AND deleted_at IS NULL (R-FN-05); answer keys: R-ASSESS-04
  RETURN '{}'::jsonb;
END;
$$;
REVOKE EXECUTE ON FUNCTION private.get_example(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_example(UUID) TO authenticated;

-- The wrapper: the only part the API exposes, with the caller's rights.
CREATE FUNCTION public.get_example(p_session_id UUID)
RETURNS JSONB
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT private.get_example(p_session_id) $$;
REVOKE EXECUTE ON FUNCTION public.get_example(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_example(UUID) TO authenticated;
```

## Multi-tenant isolation
**Org-scoped tables only.** Not every table carries `organization_id`, and where
one does its policy does not necessarily key on it. `quiz_session_answers` and
`flagged_questions` have no such column at all. `student_responses` does have one,
and describing its policy SET matters: its student-facing policy keys on
`student_id = (select auth.uid())` (`students_read_responses`), while a second, admin-gated
policy DOES key on `organization_id` (`instructors_read_students`, mig 001:393,
never dropped) — which is why `docs/security.md` §3 "Multiple Permissive SELECT
Policies — RPCs Must Scope Explicitly" requires a per-caller RPC reading it to
scope explicitly, the `get_student_mastery_stats` leak (#540). (Cite the rule
TITLE, not a number carried over from `.claude/rules/security.md`, whose §N are
local to that quick-summary — this is its rule 11 but `docs/security.md` §11 is
Exam Session Integrity.)
None of the three has ever carried a `tenant_isolation` policy. Applying the
org-wide predicate below to a per-student table would let every member of an
organisation read every peer's submitted answers — and on the two lacking the
column it raises 42703 at CREATE.

Other exceptions exist; do not treat this as a closed list. `organizations`, the
tenant root, carries the policy but keys on its own `id`, having no
`organization_id`. `users` carries `organization_id` yet its live policies key on
`id = (select auth.uid())` (`users_select`, `users_update_own`) — its `tenant_isolation`
policy was dropped TWICE (migs `20260311000004`, `20260312000012`) because the
self-referential subquery recursed, making it the one table where applying this
template actually broke. Derive the current set from the `docs/database.md` §3
query rather than from any list.

For a genuinely org-scoped table (reads only, R-ORG-04):
```sql
CREATE POLICY "tenant_isolation" ON table_name
  FOR SELECT TO authenticated
  USING (
    organization_id = (SELECT organization_id FROM users WHERE id = (select auth.uid()))
    AND deleted_at IS NULL -- when the table has the column; not when a client role soft-deletes its rows
  );
```
An UPDATE that needs read access (a WHERE or RETURNING clause) also tests the new row against the read rule, so with the filter a soft delete by a client role fails. Without the filter, each reader filters (R-ACCESS-09).

## Local migrations
`pnpm supabase db push --local` skips migrations already in the ledger — editing one in place is a
silent no-op. Run `pnpm supabase db reset` + re-seed before local integration/E2E. Only `migration-test`
CI runs `db reset`; others just `supabase start`; re-derive via
`grep -rn 'db reset\|supabase start' .github/`.

## Migration rules (R-MIG)

### R-MIG-01 A merged migration is never edited
Rule: A migration on the main branch is never edited or deleted; write a new one. A migration not yet merged can be edited, and then the local database is reset and seeded again.
Why: A deploy applies only new files, so an edited old file never runs.
Check: existing check: CHK-DB-05 (job `lint`, `.github/workflows/ci.yml`, step "Migration-immutable guard (PR commits, R-MIG-01)"). CI fails when a pull request modifies, deletes or renames a `supabase/migrations/*.sql` file that exists on `master` (diff with `--no-renames`, so a rename shows as a delete).
Derive: `git diff --name-status --no-renames --diff-filter=MD origin/master...HEAD -- supabase/migrations`
Sources: https://supabase.com/docs/guides/deployment/database-migrations (db push runs only migrations not yet applied)

### R-MIG-02 Rename or retype a column in steps
Rule: Never rename a column or change its type in one step. Change it by expand/contract (Decision 318): the old and the new column both work until no app code uses the old one, and no write is lost in between. Move every dependent (policy, index, constraint, view, function) to the new column before the old one is dropped.
Why: Migrations run before the deploy, so the old app runs on the new schema. The old app's writes after the copy would otherwise be lost, because it writes only the old column.
Check: existing check: CHK-DB-06 (step "Migration column-steps guard (PR commits, R-MIG-02)", job `lint`, `.github/workflows/ci.yml`). It flags `RENAME [COLUMN|ATTRIBUTE] … TO` and `ALTER [COLUMN|ATTRIBUTE] … [SET DATA] TYPE` in the whole text of each added migration, strings included and SQL comments excluded, case-insensitive.
Derive: `git diff --name-only --no-renames --diff-filter=A origin/master...HEAD -- supabase/migrations | xargs -r grep -niE "rename([[:space:]]+column)?[[:space:]]+[a-z0-9_\"]+[[:space:]]+to|alter([[:space:]]+column)?[[:space:]]+[a-z0-9_\"]+[[:space:]]+(set[[:space:]]+data[[:space:]]+)?type"`
Sources: Decision 318 (expand/contract); https://www.postgresql.org/docs/17/sql-altertable.html; https://supabase.com/docs/guides/deployment/database-migrations

### R-MIG-03 Change a function signature beside the old one
Rule: Change a function signature by expand/contract (Decision 318): callers of the old signature keep working until none remain. A return-type change needs a new function name; `CREATE OR REPLACE` cannot change it. A security fix removes or revokes the old version in the same migration. A recreated or new function keeps the old function's privileges, including its revokes, and its settings; a new `public` function gets EXECUTE for authenticated by default (`docs/security.md:179-181`). No two versions may be ambiguous to PostgreSQL or PostgREST. DROP … CASCADE is allowed only when every dropped object is recreated in the same migration.
Why: Migrations run before the deploy, so the running app still calls the old signature.
Check: existing check: CHK-DB-07 (step "Function signature transitions guard", job `integration-tests`, `.github/workflows/e2e.yml`). It fails when two `public` functions share a name and `.claude/function-transitions.json` does not list the change.
Derive: `SELECT proname, count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace GROUP BY 1 HAVING count(*) > 1`
Sources: Decision 318 (expand/contract); https://www.postgresql.org/docs/17/sql-createfunction.html; https://www.postgresql.org/docs/17/sql-dropfunction.html; https://www.postgresql.org/docs/17/typeconv-func.html; https://www.postgresql.org/docs/17/ddl-depend.html; https://docs.postgrest.org/en/stable/references/api/functions.html; `docs/security.md` § 3 Required Policy Pattern (`:180-181`: "A new postgres-owned function defaults to `authenticated` EXECUTE and nothing for `anon`"); `supabase/migrations/20260621000300_batch_submit_grade_helpers.sql:97` (an old function with `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`)

### R-MIG-04 Migration file names carry a timestamp
Rule: A migration file name is a timestamp followed by a short description.
Why: Files apply in name order.
Check: existing check: CHK-DB-08 (step "Migration-name guard (R-MIG-04)", job `lint`, `.github/workflows/ci.yml`). File name pattern: `^[0-9]{14}_[a-z0-9_]+\.sql$`.
Derive: `ls supabase/migrations | grep -vE '^[0-9]{14}_[a-z0-9_]+\.sql$'`
Sources: https://supabase.com/docs/guides/deployment/database-migrations (files apply in timestamp order; the 14-digit format is repo convention, not defined upstream: not verified)

### R-MIG-05 Run every new function before push
Rule: Before push, apply a new or edited migration to the local database and run each new or changed function once. Procedural code is checked only when it runs.
Why: A missing conflict index, an ambiguous name or a bad cast fails only at run time.
Check: existing check: CHK-DB-09 (step "Database lint", job `migration-test`, `.github/workflows/e2e.yml`): `supabase db lint --local --fail-on error` after the clean reset. `packages/db/src/__integration__/definer-caller-refusal.integration.test.ts` calls each user-callable SECURITY DEFINER function in `public` and `private` as a caller with no sign-in and as a deactivated caller. No check proves that a test runs each new or changed function. Errors seen: `42P10` (`ON CONFLICT` supports only NOT DEFERRABLE constraints and unique indexes as arbiters), `42702` (alias tables in `RETURNS TABLE` functions), `42804` (keep `::int` on aggregates), `23502` (coalesce NULLs), `23P01` (a `unique_violation` handler does not catch an exclusion constraint).
Derive: none
Sources: https://www.postgresql.org/docs/17/sql-insert.html; https://www.postgresql.org/docs/17/errcodes-appendix.html ("23P01 exclusion_violation" is its own row, apart from `unique_violation`)

### R-MIG-06 Regenerate database types after a migration
Rule: After a migration, regenerate `packages/db/src/types.ts` against a local database and commit it.
Why: Stale types hide schema changes from the compiler.
Check: existing check: CHK-DB-04 (step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`). Command `pnpm db:types`; CLI pinned to CI's version.
Derive: none
Sources: https://supabase.com/docs/guides/api/rest/generating-types (`supabase gen types typescript`); CI step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`

## Table rules (R-MODEL)

### R-MODEL-01 Constraints are in the database
Rule: Every table states its keys, links, required fields and value checks in the database. Every table has a primary key. A column that must always have a value is NOT NULL. Never rely on app checks alone.
Why: Every client and script passes through the database.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/table-rules-catalog.integration.test.ts`: a `public` table or partitioned table without a primary key fails. Not covered: whether each link, required field and value check is in the database. The reviewer looks for them. Tests of single constraints: `check-constraint-diagram-config.integration.test.ts`, `questions-mc-correct-option-id-check.integration.test.ts`, `questions-ordering-items-check.integration.test.ts`, `exam-sitting-constraints.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p')`
Sources: https://www.postgresql.org/docs/current/ddl-constraints.html ("Relational database theory dictates that every table must have a primary key. This rule is not enforced by PostgreSQL, but it is usually best to follow it.")

### R-MODEL-02 A new table has an id and a creation time
Rule: A new table has an id primary key of type `uuid` and a creation time `created_at`, NOT NULL, default `now()`. A link table with a natural key can omit the id, and can name the time `added_at`. The migration says so.
Why: Records must show when a row was made.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/table-rules-catalog.integration.test.ts`: a `public` table or partitioned table fails when its `id` is not `uuid`, is not the whole primary key or has no default, or when its `created_at` is not `timestamptz`, can be NULL or does not have the default `now()`. The differences from before this rule are on a list, one line for each table and column. A new line is for a link table with a natural key only. The reviewer checks that, and that the migration says why the table has no `id`. Not covered: the column `added_at` of a link table, and that the default of `id` gives a new value.
Derive: `SELECT c.relname, k.col, a.atttypid::regtype, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) FROM pg_class c CROSS JOIN (VALUES ('id'), ('created_at')) k(col) LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = k.col AND NOT a.attisdropped LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND (a.attnum IS NULL OR d.adbin IS NULL OR (k.col = 'id' AND (a.atttypid <> 'uuid'::regtype OR NOT EXISTS (SELECT FROM pg_constraint p WHERE p.conrelid = c.oid AND p.contype = 'p' AND p.conkey = ARRAY[a.attnum]))) OR (k.col = 'created_at' AND (a.atttypid <> 'timestamptz'::regtype OR NOT a.attnotnull OR pg_get_expr(d.adbin, d.adrelid) <> 'now()')))`
Sources: `docs/database.md` "Standard Columns" (`gen_random_uuid()`); https://www.postgresql.org/docs/current/ddl-constraints.html (primary keys); https://www.postgresql.org/docs/current/functions-uuid.html

### R-MODEL-03 Items are filed at the most specific live level
Rule: An item filed under a topic that has live subtopics names one of those subtopics.
Why: Reports and course scope use the most specific level.
Check: not mechanisable: no script is needed, because the trigger `questions_require_subtopic` enforces it in the database. `packages/db/src/__integration__/trg-questions-require-subtopic.integration.test.ts` tests the trigger.
Derive: none
Sources: `docs/database.md` "Subtopic required" (#1181)
- Review: flag a migration that removes the trigger behind `questions_require_subtopic` without a decision.

## Function rules (R-FN)

### R-FN-01 Prefer caller rights
Rule: A database function runs with definer rights only when its task needs access that row rules block. Every other function runs with caller rights.
Why: Caller rights keep row rules in force.
Check: not mechanisable: whether a task needs definer rights is judgement.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prosecdef`
Sources: https://supabase.com/docs/guides/database/functions ("Prefer `security invoker`, which is also the default."); https://www.postgresql.org/docs/current/sql-createfunction.html

### R-FN-02 A new definer function is kept in the private schema behind a wrapper
Rule: A new definer function is kept in the private schema. The API exposes only a thin caller-rights wrapper. Definer functions already in the public schema move later.
Why: A definer function in an exposed schema is callable by every client; the database vendor advises against it.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/definer-in-public-catalog.integration.test.ts`: a definer function in `public` whose name is not on the known list fails. CHK-DB-12 fails a new name on the list. A second function with a listed name needs a recorded transition (CHK-DB-07, R-MIG-03). Not covered: that the wrapper of a private function is thin and has caller rights. #2260 moves the functions that are in `public` today.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef`
Sources: https://supabase.com/docs/guides/api/securing-your-api ("Internal tables and helper functions remain in schemas that aren't exposed"); https://supabase.com/docs/guides/observability/advisors?queryGroups=lint&lint=0029_authenticated_security_definer_function_executable (also allows an intentional exposed function; this rule is stricter)
- After #2260 the caller-refusal test (R-FN-03) calls the wrapper, not the private function.
- Review: these changes also make a new definer function: a caller-rights function gets definer rights, also by `ALTER FUNCTION`; a definer function moves into `public`.
- Review: a function is old only when its latest definition before the change stands in schema `public` and is `SECURITY DEFINER`. Every other function is new.
- Review: search `supabase/migrations/` with Grep, case-insensitive: `CREATE (OR REPLACE )?FUNCTION (public\.)?<name>\b`. Open the latest match from before the change. Then look for a later `ALTER FUNCTION` that changes the schema or the security mode, and for a later `DROP FUNCTION` with no new `CREATE`.
- Review: the auditor has the branch on disk, so a match can be part of the change. In a migration that the diff edits, the `-` lines and the unchanged lines are the old definition, and the `+` lines do not count. A line that the diff does not show did not change: read it in the file.
- Review: the CI reviewer has the base on disk, so each match there is from before the change.
- Review: compare the argument types too (`.claude/skills/review-gate/agent-workflow.md` § "name EVERY supersession form").
- Review: a `CREATE OR REPLACE` of an old function with the same argument types is not a breach (#2260).
- Review: a new signature that takes the place of an old function is not a breach (#2260) in two cases: the same migration drops the old signature, or `.claude/function-transitions.json` has the entry for it (R-MIG-03, CHK-DB-07). A second signature with neither is a new definer function.

### R-FN-03 Every client-runnable function checks the caller
Rule: Every definer function sets `search_path = public, pg_temp`. Every trigger function and internal function sets a fixed search path. A definer function that a signed-in user can run, alone or through a wrapper, refuses a caller with no sign-in. It refuses in its own body or through a guard; a check function returns false or nothing instead.
Why: A definer function skips row rules, so it must check the caller itself.
Check: existing check: CHK-DB-10 (step "Verify SECURITY DEFINER functions set search_path = public, pg_temp", job `migration-test`, `.github/workflows/e2e.yml`) covers the path of definer functions in `public` and `private`. `packages/db/src/__integration__/definer-caller-refusal.integration.test.ts` calls each user-callable definer function in `public` and `private` with no sign-in. `packages/db/src/__integration__/function-search-path-catalog.integration.test.ts` covers the path of trigger and internal functions.
Derive: `SELECT p.oid::regprocedure, p.proconfig, has_function_privilege('authenticated', p.oid, 'EXECUTE') FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND (p.prosecdef OR p.prorettype = 'trigger'::regtype)`
Sources: https://www.postgresql.org/docs/current/sql-createfunction.html ("Writing SECURITY DEFINER Functions Safely"); https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Validate the Permissions on Every Request"); Decision 251
- A deactivated caller: R-ACCESS-06.
- A trigger function with EXECUTE revoked from PUBLIC, `anon` and `authenticated` needs no sign-in check (Decision 251). An internal function needs none either.
- A wrapper is the caller-rights function of R-FN-02. An internal function: EXECUTE is revoked from PUBLIC, `anon` and `authenticated`, and each function that a user runs to reach it refuses a caller with no sign-in. A trigger or another internal function may stand between them. When a direct table write fires the trigger, the grants and row rules of that table refuse a write with no sign-in.
- A check function tells a row rule or another function what the caller may do, and `ANSWERS_FALSE` or `ANSWERS_NOTHING` in `definer-caller-refusal.integration.test.ts` names it. A function that returns data to a client is not a check function; it raises. A check function whose answer only closes data may also answer a deactivated caller; `ANSWERS_DEACTIVATED` in the same test names it. A new name in one of these lists is a review point: the reviewer checks that it fits this definition.
- Supabase advises an empty `search_path`; definer functions in this repo use `public, pg_temp`, the form of the PostgreSQL page. A caller-rights trigger function may use `public` alone, because that path is fixed too. A caller-rights wrapper uses an empty path and full names, as in the example of § RPC pattern.
- Review: look at the top of the body for an `auth.uid()` null check that raises, or for a call to a guard that raises. Flag a definer function with neither, unless it is a trigger function, an internal function or a check function as these bullets define them. The search path has no such exemption.
- Review: a trigger function or an internal function has the exemption only with its own revoke. A new function needs one, and so does a function made again after a `DROP`. `CREATE OR REPLACE` keeps the rights.
- Review: when the diff has no revoke, search `supabase/migrations/` for an earlier one. It counts only when it names that signature, covers the three roles and stands after the last new `CREATE` of the function. A later `GRANT` of EXECUTE to one of the roles cancels it.
- Review: a revoke on all functions of a schema does not count.
- Review: an entry is a function that a user runs, or a table write that fires a trigger, to reach an internal function. Flag the internal function when an entry does not refuse a caller with no sign-in. When the entry is not in the diff, search `supabase/migrations/` for it.

### R-FN-04 One guard per function family
Rule: A new, rewritten or extended definer function in a function family calls the family guard and uses the family's error token. A guard that a sibling has and this one lacks is a defect. A new guard class goes to every function of the family at once.
Why: A missing guard on one sibling is the most common defect here.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/definer-guards-catalog.integration.test.ts`: the guard functions that each definer function and each guard calls, and those of each trigger function that calls one, are exactly the ones in `definer-guards.known.ts`, and each helper that a definer function or a trigger function reaches is named there as not a guard. `definer-caller-refusal.integration.test.ts` compares the refusal text of each user-callable function with the same map. Not covered: the calls of a function in `sql` (the map lists these functions), a guard written in the body, the order of the guards, a call whose answer is not used, a call inside SQL that is built at run time, which functions fire a trigger that calls a guard, a trigger function that no table uses, and whether the line of a new function is the right one: the reviewer compares it with its siblings, the guard table and the justified exceptions in `docs/security.md` §11c.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prosrc ~ 'user not found or inactive|user_not_found_or_inactive'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Validate the Permissions on Every Request"); `docs/security.md` §11c
- This rule covers definer functions. `docs/security.md` §11c, "Scope bound", says when a caller-rights function needs no gate by hand.
- The family guard may hold the active-user gate. Without such a guard, a new function calls `(select private.is_active_user())` itself and raises the family's token when the answer is false. An inline gate that exists stays.
- Compare a new, rewritten or extended definer function with every sibling before you commit.
- Review: look first for a missing active-user gate on a function that reads or writes for one caller, when its siblings have the gate. An inline form of the guard table in `docs/security.md` §11c counts in a function that exists.
- Review: the two spellings of the active-user token are both correct. Flag only a token that differs from the family's token.

### R-FN-05 Definer reads filter deleted rows
Rule: Inside a definer function, a read of a soft-deletable table hides deleted rows by default, also a lookup that feeds an event. A read may see deleted rows only when its purpose needs the history. It names that purpose in an inline comment, and the Check lists the purposes.
Why: Row rules do not run inside a definer function.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/deleted-row-reads-catalog.serial.integration.test.ts`: it fails when a function or a view of `public` or `private` reads a soft-deletable table without hiding deleted rows and the read is not on the list in `deleted-row-reads.known.ts` with its reason. The list has a group of open lines that wait for a decision (#2292). Not covered: one read without a filter that takes the place of another of the same table in the same function; a read through a view; a filter on a name that stands for another table, because a join with its own alias hides the first one; a column alias list that renames a column to `deleted_at`; whether a reason fits the read, its people and its organisation; the inline comment; the rows that an UPDATE or DELETE changes; SQL that a function builds at run time (the known functions stand in the list file); what a view or a trigger function does with a deleted row. The reviewer checks these. The purposes that may see deleted rows are in `docs/security.md` §15, the one list (R-REC-07).
Derive: none
Sources: https://www.postgresql.org/docs/current/sql-createfunction.html (a definer function runs with the privileges of its owner); `docs/security.md` §15
- Review: check each read in each definer function that the diff adds or changes. Flag a read of a soft-deletable table with no `deleted_at IS NULL` that no exception covers.
- Review: a table is soft-deletable when it has a `deleted_at` column in `packages/db/src/types.ts` and `docs/database.md` §3 does not name it as hard delete by design (`question_comments` has the column, but it is hard delete by design, so it is not soft-deletable). Derive this each time, with the columns that the diff adds or drops. Never flag a read of another table.
- Review: read §15 each time. Accept an exception only with every condition that §15 sets for it. A write-once read also needs its function named in §15.
- Review: the CI reviewer reads the lines of §15 that the diff changes too.
- Review: check each subquery of an `INSERT INTO audit_events` by itself: a user, session, question or membership lookup for `actor_id`, `actor_role` or a session-derived column. The sign-in check of the function does not cover it.
- Review: a second read of the caller's own `users` row after a live-caller guard in the same function is not a finding.

### R-FN-06 A write across tables is one function
Rule: A write that changes two or more tables runs in one database function. Use a function also for logic that must be the same for every client.
Why: The client library has no transactions.
Check: not mechanisable: which calls form one operation is intent.
Derive: none
Sources: https://www.postgresql.org/docs/current/tutorial-transactions.html ("bundles multiple steps into a single, all-or-nothing operation"); https://docs.postgrest.org/en/stable/references/transactions.html ("every request to an API resource runs inside a transaction"; a failure rolls it back)
- Review: flag a Server Action or Route Handler that inserts or updates rows in two or more tables with separate calls. The fix is one `LANGUAGE plpgsql` function.

### R-FN-07 A retry gives the same result
Rule: A change that a client can retry leaves the same data state on a retry. A retry returns the first result or a fixed already-done token. Where the change writes an event record, each try may write its own.
Why: Networks repeat requests.
Check: not mechanisable: which change a client can retry is design. Forms: `ON CONFLICT`; a unique index with a handled `unique_violation`; a replay of the stored result, when a unique index or a lock on the parent row makes the lookup and the write happen one at a time.
Derive: none
Sources: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2 (idempotent: many identical requests have the same intended effect as one; the server may log each request; the response may differ); https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/; https://www.postgresql.org/docs/current/sql-insert.html (`ON CONFLICT DO UPDATE` is atomic)
- Review: flag an `INSERT` into a mutable table that has none of the forms in the Check line. Never flag an `INSERT` into `student_responses`, `quiz_session_answers` or `audit_events`. An `INSERT` into `user_consents` needs a guard: a repeated "yes" adds no row (R-PRIV-01).

### R-FN-08 List functions are bounded
Rule: A new list function that a caller can page takes a page size and caps it at the row cap. It sorts only by a key from a fixed list, and a unique last key makes the order the same each time. A read whose rows can pass the server row cap is read page by page.
Why: Silent truncation and caller-controlled sorting.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/unpaged-functions-catalog.integration.test.ts`: the set-returning functions of `public` without an input argument `p_limit` are exactly the lists of `unpaged-functions.known.ts` in the same folder. Each stands with the reason why its rows are bounded, or under `open`, where the function does not stop them. A number for a final `LIMIT` is the one in the function, the text of each other cap stands in the function or in its named helper, and no number is above `max_rows` in `supabase/config.toml`. Not covered: that `p_limit` is used and capped, the sort key and its unique last key (#2293), a list inside a JSON value or an array, if the caller reads page by page, a new line on a list, also under `open` (the diff shows it), a reason without a number that is not true, that the text of a cap caps all the rows, and rows that a function with a final `LIMIT` returns before its last query. The reviewer reads the reasons. Functions from before this rule: #2293. Pager: `fetchAllRpcRows` in `apps/web/lib/supabase-rpc.ts`.
Derive: `grep -n max_rows supabase/config.toml`
Sources: https://docs.postgrest.org/en/stable/references/configuration.html (`db-max-rows`: "A hard limit to the number of rows PostgREST will fetch from a view, table, or function"); https://www.postgresql.org/docs/current/queries-limit.html (with `LIMIT`, an `ORDER BY` "that constrains the result rows into a unique order"); https://www.postgresql.org/docs/current/plpgsql-statements.html (names in dynamic SQL)

### R-FN-09 A function in a check constraint never raises
Rule: A function used in a check constraint never raises on bad input. It answers false to refuse the row. A NULL answer lets the row pass, so use it only on purpose. A limit the app also checks has the same value in both places.
Why: A raise breaks writes; two limits drift.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/check-constraint-functions-catalog.integration.test.ts`: each of our own functions that a CHECK constraint calls is immutable, and answers wrong JSON values without an error. A NULL answer fails, unless the test lists it as given on purpose. `check-constraint-diagram-config.integration.test.ts` and `questions-ordering-items-check.integration.test.ts` in the same folder test that wrong values are refused. Not covered: a built-in function that the constraint calls (#2328), a function that a check function calls in its body, and equal limits in the app and the database.
Derive: `SELECT DISTINCT p.oid::regprocedure, p.provolatile FROM pg_constraint c JOIN pg_depend d ON d.objid = c.oid AND d.classid = 'pg_constraint'::regclass AND d.refclassid = 'pg_proc'::regclass JOIN pg_proc p ON p.oid = d.refobjid WHERE c.contype = 'c' AND c.connamespace = 'public'::regnamespace`
Sources: https://www.postgresql.org/docs/current/ddl-constraints.html ("a check constraint is satisfied if the check expression evaluates to true or the null value")
- A change to a function that a CHECK uses drops and re-adds the constraint, so old rows are checked again (same ddl-constraints page).

### R-FN-10 Function rights are given on purpose
Rule: No function in `public` or `private` gives EXECUTE to PUBLIC or `anon`. No definer function is STRICT, so its body always runs.
Why: PostgreSQL gives EXECUTE to PUBLIC by default, and a STRICT function skips its body, with its caller check, on a NULL argument.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) fails when `anon`, directly or through PUBLIC, can run a function in `public`. `packages/db/src/__integration__/function-rights-catalog.integration.test.ts` covers functions in `private`, and STRICT definer functions.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'private'::regnamespace) AND p.prokind IN ('f','p') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') AND (p.proacl IS NULL OR has_function_privilege('anon', p.oid, 'EXECUTE') OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) OR (p.prosecdef AND p.proisstrict))`
Sources: https://www.postgresql.org/docs/current/sql-createfunction.html ("by default, execute privilege is granted to PUBLIC"; a STRICT function "is not executed when there are null arguments"); https://supabase.com/docs/guides/database/functions
