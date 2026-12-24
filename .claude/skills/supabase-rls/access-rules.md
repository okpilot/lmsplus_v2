# Access rules (R-ACCESS)

Read this file before you write or review a policy, a view, a grant or a client read. A row rule is a row level security policy, and a permitting rule is a `PERMISSIVE` one.
- A person-owned record belongs to one user, by a column such as `student_id` or `user_id`, or through its parent row (`quiz_session_answers`).
- Staff are admins and instructors.
- A history read may return deleted rows, because its purpose needs the history (R-ACCESS-09).

### R-ACCESS-01 Row security is on for every table
Rule: Every table turns row security on, and forced, in the migration that creates it.
Why: A table without row security is open to every signed-in user; forced mode binds only a table owner role without bypass rights.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/row-rules-catalog.integration.test.ts`: a `public` table without enabled and forced row security fails, and so does a foreign table in `public`, which cannot have it. Not covered: that the migration that creates the table turns it on. The reviewer compares each `CREATE TABLE` with its migration.
Derive: `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p','f')`
Sources: https://www.postgresql.org/docs/current/ddl-rowsecurity.html ("a default-deny policy is used"; "roles with the BYPASSRLS attribute always bypass the row security system"); https://supabase.com/docs/guides/database/postgres/row-level-security ("Enable RLS on every table in an exposed schema")
- The table owner role `postgres` has `BYPASSRLS`, so `FORCE` has no effect today. It works only when the owner role has no bypass right. No text claims that `FORCE` protects today.
- Review: flag also a statement that turns row security or its forced mode off. Do not accept `FORCE` as a protection.

### R-ACCESS-02 A row rule for each permitted command
Rule: Each table has at least one permitting row rule for each command it must permit, never `FOR ALL`. An UPDATE or DELETE rule needs a permitting SELECT rule beside it. A rule names its roles with `TO` and matches only the caller's own rows or the caller's organisation's rows; shared reference data with no owner and no organisation may be open to every signed-in user. A command is denied by having no permitting rule or by a restrictive rule, never by an always-false permitting rule.
Why: Default deny; a too-wide predicate is a leak; permitting rules combine with OR, so a false one blocks nothing; a rule with no `TO` also reaches `anon`. UPDATE and DELETE read rows, so they need a SELECT rule (PostgreSQL CREATE POLICY; the Supabase page names UPDATE only).
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/row-rules-catalog.integration.test.ts`: in `public`, a `FOR ALL` rule fails, and so does a permitting UPDATE or DELETE rule that is not always false and has no permitting SELECT rule for its roles that is not always false. In `public`, an always-false permitting rule and a rule for PUBLIC or `anon` fail when they are not on the lists of older rules (#2304). Always-false means the literal `false`. The reviewer checks that no line is added to the lists. Not covered: whether a predicate is too wide. That is judgement; R-ORG-04 and R-ORG-05 own the organisation case.
Derive: `SELECT tablename, policyname, cmd, roles FROM pg_policies WHERE schemaname = 'public' AND (cmd = 'ALL' OR roles = '{public}' OR (permissive = 'PERMISSIVE' AND (qual = 'false' OR with_check = 'false')))`
Sources: https://www.postgresql.org/docs/current/sql-createpolicy.html ("The default is PUBLIC"; permissive policies combine "using the Boolean “OR” operator", restrictive ones with "AND"; "queries that require SELECT permissions, such as UPDATE, DELETE, and MERGE, will also only see those records that are allowed by the SELECT policy"); https://supabase.com/docs/guides/database/postgres/row-level-security ("Always name the role a policy applies to"); https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Deny by Default")
- Code from before this rule: #2304. A reviewer does not flag an old rule that the change does not touch.
- Clause for each command: SELECT and DELETE take `USING` only. INSERT takes `WITH CHECK` only. UPDATE takes both, and an omitted `WITH CHECK` reuses `USING`. A missing clause is never a finding.
- A command may have more than one permitting rule. R-ORG-05 owns the duty to filter such a read.
- A restrictive rule adds an AND gate. A gate for all commands needs one restrictive rule for each command.
- Reference data: `courses` and the syllabus tables. R-ACCESS-08 limits the syllabus by enrolment.
- `exam_attempt_notes` and `exam_sitting_incidents` have no row rule by design. Clients reach them only through definer functions.
- Review: a policy with no `FOR` clause is `FOR ALL`. `TO public` and `TO anon` are findings too.
- Review: judge by the access that the table is meant to give. Do not flag the absent write rules of an immutable or read-only table, because a command with no permitting rule is denied.
- Review: check the predicate of each UPDATE rule. A reused `USING` limits only the columns that it names, so every other column can stay writable (example: `docs/security.md` §3). Flag it when the write needs a narrower predicate than the read.

### R-ACCESS-03 Wrap caller checks in row rules
Rule: A row rule wraps every call that depends on the caller in a sub-select. The calls are `auth.uid()`, `auth.jwt()`, `is_admin()`, `private.is_active_user()`, `private.live_exam_mode()` and `private.accessible_subject_ids()`.
Why: A wrapped call runs once for each statement; a bare call runs once for each row.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/row-rules-catalog.integration.test.ts`: in the rules of every schema, a call of one of the six functions outside the form `(select <call>)` fails. Supabase lint `0003_auth_rls_initplan` looks for the same fault.
Derive: `SELECT schemaname, tablename, policyname FROM pg_policies WHERE regexp_replace(coalesce(qual,'') || ' ' || coalesce(with_check,''), '\( SELECT [a-z_.]+\(\)[^)]*\)', '', 'gi') ~ '(auth\.uid\(\)|auth\.jwt\(\)|is_admin\(\)|is_active_user\(\)|live_exam_mode\(\)|accessible_subject_ids\()'`
Sources: https://supabase.com/docs/guides/database/postgres/row-level-security ("Wrapping the function causes an `initPlan`")
- A call outside a sub-select is a performance finding (MEDIUM).
- Review: a row filter (`WHERE` or `JOIN`) of a caller-rights function over a table with row rules follows the same form. Flag a bare `auth.uid()` or `is_admin()` there.
- Review: not a finding: a bare call in a null check (`IF auth.uid() IS NULL THEN RAISE`), in a comparison in a row trigger (`IF auth.uid() = NEW.student_id`) or in the body of a definer function.
- Review: judge only the policies and function bodies in the diff.

### R-ACCESS-04 Views run with the caller's rights
Rule: Every view in an exposed schema is created `WITH (security_invoker = true)`. It grants `SELECT` to `authenticated` and to no other client role. It permits no writes. Redefine a view after a column is added to its base table.
Why: A view with its owner's rights skips the row rules of its tables and shows every organisation.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) covers the grants of `anon` and the write grants of `authenticated` on `public` views. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/client-rights-catalog.integration.test.ts`: a `public` view without `security_invoker=true` fails, and so does a materialized view. A table or view in `graphql_public` fails too. `packages/db/src/__integration__/counted-responses-readers.integration.test.ts` and `apps/web/e2e/redteam/counted-responses-view-dml-denied.spec.ts` test one view.
Derive: views in `public`: `SELECT c.relname, c.reloptions, c.relacl FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('v','m')`; tables and views in `graphql_public`: `SELECT relname, relkind FROM pg_class WHERE relnamespace = 'graphql_public'::regnamespace AND relkind IN ('r','p','v','m','f')`
Sources: https://www.postgresql.org/docs/current/sql-createview.html (`security_invoker`: base relations are "checked against the privileges of the user of the view rather than the view owner"); https://supabase.com/docs/guides/database/postgres/row-level-security ("Views bypass RLS by default")
- The owner role and `service_role` are not client roles. They keep their default rights on a view.
- `CREATE OR REPLACE VIEW` without the option removes it. A materialized view cannot carry the option.
- Review: judge the latest definition of the view. Flag a materialized view in an exposed schema.

### R-ACCESS-05 Least privilege for client roles
Rule: Anonymous visitors hold no right on any table or function in the `public` and `private` schemas. Signed-in users hold only what a row rule needs. A new write path grants it explicitly, and a helper that clients must not call revokes execute. Internal objects live in the `private` schema, which the API never exposes and only signed-in users may use.
Why: Row rules do not take back grants; an exposed internal object is callable from the browser.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) covers tables and functions in `public`. `packages/db/src/__integration__/function-rights-catalog.integration.test.ts` covers functions in `private`. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/client-rights-catalog.integration.test.ts`: an `[api] schemas` list in `supabase/config.toml` other than `public` and `graphql_public` fails, and so does any right of a client role on a table or view of `private`; no row rule needs one today. A right of a client role on the schema `private` other than USAGE for `authenticated` fails too. Not covered: the exposed schemas in the settings of the hosted project, and sequences. Tests: `anon-function-execute-denied.spec.ts`, `anon-table-dml-denied.spec.ts`, `authenticated-table-dml-denied.spec.ts` in `apps/web/e2e/redteam/`; `rpc-grade-record-revoke.integration.test.ts`, `exam-sitting-private-execute.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: tables: `SELECT table_schema, table_name, grantee, privilege_type FROM information_schema.role_table_grants WHERE table_schema IN ('public','private') AND grantee IN ('anon','authenticated')`; functions: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'private'::regnamespace) AND has_function_privilege('authenticated', p.oid, 'EXECUTE')`; rights on the schema `private`: `SELECT r.role, p.privilege FROM unnest(ARRAY['anon','authenticated']) r(role) CROSS JOIN unnest(ARRAY['USAGE','CREATE']) p(privilege) WHERE has_schema_privilege(r.role, 'private', p.privilege)`; exposed schemas: `grep -n "^schemas" supabase/config.toml`
Sources: https://supabase.com/docs/guides/api/securing-your-api ("Grant the minimum privileges each role needs"; "Internal tables and helper functions remain in schemas that aren't exposed"); https://supabase.com/docs/guides/database/postgres/row-level-security ("Adding policies doesn't take those grants back"); https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Enforce Least Privileges")
- Default grants stay as they are. A new `public` table that `postgres` creates gives `authenticated` SELECT only. A new `public` function gives `authenticated` EXECUTE. `anon` gets nothing from both.
- Some tables give `authenticated` no SELECT on the whole table. Clients reach them through column grants or functions (R-ACCESS-10).
- Definer functions in `private`: R-FN-02. Execute rights of functions: R-FN-10.
- This rule does not cover the `storage` schema. R-ORG-03 owns stored files.
- Review: a grant to PUBLIC counts as a grant to `anon`. A grant on the schema `private` counts too.
- Review: flag a grant to `authenticated` of a table command that no permitting row rule uses.
- Review: flag `private` in the `[api] schemas` list of `supabase/config.toml`. Flag a change of the default privileges in `public` or `private`, of a role or of an owner that gives a client role more rights.
- Review: not a finding: the default grants of this rule and the rights of `service_role`.

### R-ACCESS-06 A deactivated user gets nothing
Rule: A deactivated user reads no person-owned record and passes no role check. Every client read path to a person-owned record tests for a live caller, and every client write path refuses a deactivated caller. The read test is a restrictive row rule, a live-caller test in each permitting read rule, or the caller check of the reading definer function. Every client-runnable definer function refuses a deactivated caller.
Why: Deactivation must stop all access at once.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/row-rules-live-rows-catalog.integration.test.ts`: a person-owned table fails when a client can read it without the restrictive rule and it is not on the list of three known read rules. The test finds a person-owned table by a column `student_id`, `user_id`, `actor_id` or `author_id`, by a foreign key to the `id` of `public.users` or `auth.users` in a column whose name does not end in `_by`, or by the two named tables `quiz_session_answers` and `users`. Not covered: a table whose only owner column ends in `_by`. It also runs `packages/db/src/__integration__/row-rules-catalog.integration.test.ts`, where a row rule of any schema fails when it has the form `auth.uid() IS NULL` or `(select auth.uid()) IS NULL`, with or without a cast to a built-in type, or an `IS NULL` test of an expression that ends in the caller id, and `definer-caller-refusal.integration.test.ts` (R-FN-03), which covers the definer functions and the caller-check functions below. Other tests: `rls-active-user-reads.integration.test.ts`, `rls-active-user-writes.integration.test.ts` in `packages/db/src/__integration__/`; `deactivated-student-direct-rls-writes.spec.ts`, `deactivated-student-live-token-reads.spec.ts`, `rpc-internal-exam-admin-soft-deleted.spec.ts` in `apps/web/e2e/redteam/`. Not covered yet (#2303): that each write rule refuses a deactivated caller, and a table that is person-owned only through its parent row, other than `quiz_session_answers`. The behaviour tests cover their own tables only.
Derive: `SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p') AND (c.relname IN ('quiz_session_answers','users') OR EXISTS (SELECT FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname IN ('student_id','user_id','actor_id','author_id') AND a.attnum > 0 AND NOT a.attisdropped) OR EXISTS (SELECT FROM pg_constraint k CROSS JOIN LATERAL unnest(k.conkey, k.confkey) pair(col, ref) JOIN pg_attribute own ON own.attrelid = k.conrelid AND own.attnum = pair.col JOIN pg_attribute target ON target.attrelid = k.confrelid AND target.attnum = pair.ref WHERE k.conrelid = c.oid AND k.contype = 'f' AND target.attname = 'id' AND k.confrelid IN ('public.users'::regclass, 'auth.users'::regclass) AND own.attname NOT LIKE '%\_by')) AND c.relname NOT IN (SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%select_active_caller')`
Sources: https://www.postgresql.org/docs/current/sql-createpolicy.html (restrictive policies combine "using the Boolean “AND” operator"); https://supabase.com/docs/guides/database/postgres/row-level-security (an `or auth.uid() is null` branch "returns every row to any request without a user ID"); https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Validate the Permissions on Every Request"); Decision 151
- The caller-check functions are `is_admin()`, `private.live_exam_mode()` and `private.accessible_subject_ids()`. For a session with a valid token but no user id they give `false` or nothing, never an error. `anon` has no EXECUTE on them. `is_admin()` filters `deleted_at IS NULL`.
- A new policy that restricts SELECT is `AS RESTRICTIVE`. Names: the restrictive rule is `<table>_select_active_caller`, and the helper is `private.is_active_user()`. The pattern for writes is in `supabase/migrations/20261015000100_student_writes_require_active_user.sql`.
- Other forms of the read test: `question_comments` has it in its permitting read rule. `internal_exam_codes` reads through `is_admin()`. `exam_attempt_notes` and `exam_sitting_incidents` give clients no read grant; the reading definer functions check the caller.
- No row rule has an `OR auth.uid() IS NULL` branch.
- The test also stops a deactivated caller whose sign-in token is still valid.
- An older inline `EXISTS` test in a row rule stays. A new live-caller test in a row rule is `(select private.is_active_user())`.
- Review: `is_admin()` in a permitting read rule counts as a live-caller test.
- Review: a definer function may refuse in a guard that it calls. A check function may return false or nothing instead; R-FN-03 says which check function may also answer.
- Review: flag a live-caller test that is removed without a replacement.

### R-ACCESS-07 Users change only their own safe profile fields
Rule: A user edits only the own user record, and only fields on the user-editable allow-list. No client connection can change role, organisation or deleted state; a wider edit goes through a function that accepts only allow-listed fields. No row rule and no function reads role or organisation from data that the user can edit, such as `user_metadata`.
Why: Stops self-promotion and a move to another organisation.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/client-rights-catalog.integration.test.ts`: a `users` column that a client can update and that is not on the allow-list fails, and so does a policy of any schema or a function of `public` or `private` that names `user_metadata` or `raw_user_meta_data`. Tests: `packages/db/src/__integration__/trigger-protect-users-columns.integration.test.ts`, `apps/web/e2e/redteam/users-role-forge.spec.ts`. CHK-DB-11 covers the table grants only.
Derive: `SELECT column_name FROM information_schema.column_privileges WHERE table_schema = 'public' AND table_name = 'users' AND grantee = 'authenticated' AND privilege_type = 'UPDATE'`
Sources: https://supabase.com/docs/guides/database/postgres/row-level-security (on `user_metadata`: "this information can be modified by authenticated end users")
- The allow-list is the UPDATE column grant on `users`: `full_name`, `date_of_birth`.
- Policy: `users_update_own`. Trigger: `trg_protect_users_sensitive_columns`.
- Review: the locked fields are the columns `role`, `organization_id` and `deleted_at`. `raw_user_meta_data` is user-editable data too.

### R-ACCESS-08 Enrolment decides what a student sees and starts
Rule: A student sees and starts only content of courses the student is enrolled in. Before any scoped read, a start refuses an item id that is not a live item of the caller's organisation and enrolment. A change of enrolment ends the student's open attempts and saved work outside the new set. Staff reach content by role, not by enrolment.
Why: Course access is sold for each student.
Check: not mechanisable: which reads are scoped is design. Tests: `definer-enrolment-classification.integration.test.ts`, `rpc-start-enrolment-guard.integration.test.ts`, `rls-course-enrolments.integration.test.ts`, `rpc-set-user-enrolments.integration.test.ts` in `packages/db/src/__integration__/`; `course-enrolment-gate.spec.ts`, `start-rpc-enrolment-pre-gate-oracle.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT tablename, policyname FROM pg_policies WHERE qual LIKE '%accessible_subject_ids%'`
Sources: Decisions 162, 165 and 167; https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Ensure Lookup IDs are Not Accessible Even When Guessed")
- Helper: `private.accessible_subject_ids()`. Refusal token: `not_enrolled`. A trigger on `quiz_sessions` also refuses an insert and a revive.
- `courses` is global reference data: no organisation, no soft delete, read-only to clients.
- A reader that takes a session id, or only the caller's id, does not check enrolment again (Decision 162).
- Only `set_user_enrolments` writes `course_enrolments`.
- Review: the restrictive rules, triggers and start functions that apply the enrolment stand in `docs/security.md` §3 ("Enrolment gate" and "Enrolment census"). Compare a new read or start with them.
- Review: a new reference table with a subject key gets a restrictive read rule `<table>_select_enrolled` over the helper. A definer function that takes question or subject ids filters `subject_id IN (SELECT private.accessible_subject_ids())`, as `get_quiz_questions` does.
- Review: flag a start that reads data of a subject, or raises an error about one subject, before it can raise `not_enrolled`.
- Review: a reader that takes a course id filters by the enrolment of the caller too.

### R-ACCESS-09 A deleted record is hidden by default
Rule: A soft-deleted record is hidden by default. Every read filters it out through the table's read rule, its live view or an explicit filter on a column the table has. A read may return it only when its purpose needs the history. The Check lists those purposes.
Why: A missing filter shows deleted data; a filter on a missing column fails the query.
Check: existing check: CHK-DB-01 (`.claude/hooks/check-soft-delete-guard.mjs`) blocks a `deleted_at` filter on a table that has no such column. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/row-rules-live-rows-catalog.integration.test.ts`: a permitting read rule without the exact text `(deleted_at IS NULL)` that is not on the list fails; the test does not see a filter under an `OR`. Not covered yet (#2303): privileged-client reads, which skip row rules and are not in the Derive. The purposes that need the history are in `docs/security.md` §15, the one list (R-REC-07). `packages/db/src/__integration__/rls-flagged-questions-scope.integration.test.ts` tests one table.
Derive: `SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT' AND tablename IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'deleted_at') AND coalesce(qual,'') NOT LIKE '%(deleted_at IS NULL)%'`
Sources: `docs/security.md` §15; `docs/database.md` §3; https://www.postgresql.org/docs/current/sql-createview.html
- The Derive is a text match, so a person reads its result. A listed table is correct when its readers filter or when the read has a history purpose.
- Flags are read through the view `active_flagged_questions`. Definer reads: R-FN-05.
- Review: check each new or changed permitting SELECT rule and each read with the privileged key. A new table whose read rule does not filter is a finding when the change shows no reader that filters.
- Review: not a finding: a table with no `deleted_at` column, and `question_comments` (hard delete by design, `docs/database.md` §3).

### R-ACCESS-10 Expose only listed fields
Rule: A table with a column that some of its readers must not see grants its columns by name, and a new column of that table gets no grant until a migration adds one. A response returns only the fields the caller may see. A bulk update accepts only listed fields.
Why: A column added later leaks through a table grant, a broad select or a mass update.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/client-rights-catalog.integration.test.ts`: in a table that signed-in users can read in part, a hidden column that is not on the list fails, and so does a listed column that they can read. Not covered yet (#2303): a ban on `.select('*')` and on `.select()` with no column list in app code. The reviewer checks every bulk update. Tests: `rls-student-groups.integration.test.ts`, `rpc-diagram-config-column-revoke.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `SELECT c.relname, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND has_any_column_privilege('authenticated', c.oid, 'SELECT') AND NOT has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT')`
Sources: https://supabase.com/docs/guides/api/securing-your-api ("Grant the minimum privileges each role needs"); https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Enforce Least Privileges")
- A table whose readers may see every column keeps the default SELECT grant (R-ACCESS-05).
- Code from before this rule: #2303.
- Review: flag a hidden column that is added to a table with a grant on the whole table. Flag a grant on a hidden column.
- Review: flag `.select('*')` and `.select()` with no column list in app code. A line that the diff does not touch is not a finding.
