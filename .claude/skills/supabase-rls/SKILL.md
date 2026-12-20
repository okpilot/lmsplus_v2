---
name: supabase-rls
description: Supabase RLS and SECURITY DEFINER patterns for this repo. Load when writing or reviewing migrations, policies or RPCs, running local integration/E2E tests, `supabase db push --local` or `db reset`.
---

# Supabase RLS Patterns — LMS Plus v2

## Every table needs a policy per PERMITTED command

The clause is per command: `SELECT`/`DELETE` take `USING` only, `INSERT` takes `WITH CHECK` only,
`FOR ALL`/`FOR UPDATE` take both — and omitting `WITH CHECK` on those two is SAFE, since PostgreSQL
reuses `USING`, so the write check then equals `USING`. Spell out a `WITH CHECK` only when the write
predicate must DIFFER from the read one. Findings: `.claude/rules/security.md` rule 2.
A command with no permitting policy is denied by default — so on
an immutable table, a read-only policy set is correct by design, not a gap.

**`tenant_isolation` is `FOR SELECT` — two independent grounds.** An unqualified `CREATE POLICY` is
`FOR ALL`. **(a)** On a table that also carries `is_admin()`-gated write policies, Postgres ORs
permissive policies, so it supplies a second, weaker write path and the role gate never binds —
case `questions` (mig `20260809000100`). **(b)** On a table with no intended user-scoped write path,
there is no role gate to dissolve because the unqualified policy IS the entire access control —
cases `organizations`, `question_banks` (mig `20260820000100`), written
service-role only, where even an authenticated admin is denied. Do not read (a) as a precondition
for (b). **Invariant: no table in `public` carries an unqualified `tenant_isolation`.**
See `docs/security.md` §3.

```sql
-- ✅ CORRECT: student_responses is IMMUTABLE — read policy only.
-- Rows are written solely by SECURITY DEFINER RPCs owned by postgres. Note the
-- mechanism: SECURITY DEFINER alone does NOT bypass RLS, and under FORCE ROW
-- LEVEL SECURITY not even the table owner is exempt — these RPCs bypass it
-- because postgres holds BYPASSRLS.
-- No deleted_at filter: immutable tables carry no deleted_at column.
-- No organization_id predicate: this mirrors the shipped policy, and
-- student_id = (select auth.uid()) already scopes to a single user.
CREATE POLICY "students_read_responses"
  ON student_responses FOR SELECT
  USING (student_id = (select auth.uid()));

-- ❌ WRONG: never grant students a direct INSERT here. Exactly this policy
-- shipped in mig 20260311000005 and was dropped for security in
-- 20260311000006_restrict_immutable_inserts.sql.
-- CREATE POLICY "students_insert_responses"
--   ON student_responses FOR INSERT
--   WITH CHECK (student_id = (select auth.uid()));
```

A non-invoker view over a student table is forbidden: it runs as owner and returns every org's rows. Use `WITH (security_invoker = true)` (`docs/security.md` §3).

## Soft delete filter — the default, not an absolute
```sql
-- A SELECT policy on a soft-delete table normally includes:
AND deleted_at IS NULL
```
Deliberate exceptions exist, so verify the table before adding it. `quiz_sessions`'
`students_select_sessions` (mig `20260313000023`) omits the filter on purpose — students must
still read soft-deleted sessions for report access — and `flagged_questions` filters in app code
instead (`docs/database.md` §3). Adding the filter to either would break a shipped flow.

Inside a SECURITY DEFINER function the filter is both the default AND the only enforcement left —
those RPCs run as `postgres`, which holds `BYPASSRLS`, so RLS is never evaluated. `docs/security.md`
§15 carries these exceptions: reads bounded by an immutable, write-once ID column (e.g. the
frozen `quiz_sessions.config.question_ids`; any new instance cites that column at the call site);
syllabus-parent reads of `easa_subjects`/`easa_topics`/`easa_subtopics` (§15 (d)); the aggregate group member-count read of `users` in `get_student_groups_with_counts` (§15 (e)); sitting-RPC reads of `users` (§15 (f)); and sitting reads of cancelled `exam_sittings` (§15 (g)); own-row reads of the edit/delete writers named in docs/security.md §15 (h). Shipped RPCs under
any of them are not violations.

## RPC pattern (SECURITY DEFINER)
```sql
CREATE OR REPLACE FUNCTION get_quiz_questions(p_session_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_student_id UUID := auth.uid(); -- manual auth check
BEGIN
  IF v_student_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  -- strip correct answers from options
  -- ...
END;
$$;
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

For a genuinely org-scoped table:
```sql
USING (organization_id = (
  SELECT organization_id FROM users WHERE id = (select auth.uid())
))
```

## Local migrations
`pnpm supabase db push --local` skips migrations already in the ledger — editing one in place is a
silent no-op. Run `pnpm supabase db reset` + re-seed before local integration/E2E. Only `migration-test`
CI runs `db reset`; others just `supabase start`; re-derive via
`grep -rn 'db reset\|supabase start' .github/`.

## Migration rules (R-MIG)

### R-MIG-01 A merged migration is never edited
Rule: A migration on the main branch is never edited or deleted; write a new one. A migration not yet merged can be edited, and then the local database is reset and seeded again.
Why: A deploy applies only new files, so an edited old file never runs.
Check: new check: CI fails when a pull request modifies, deletes or renames a `supabase/migrations/*.sql` file that exists on `master` (diff with `--no-renames`, so a rename shows as a delete).
Derive: `git diff --name-status --no-renames --diff-filter=MD origin/master...HEAD -- supabase/migrations`
Sources: https://supabase.com/docs/guides/deployment/database-migrations (db push runs only migrations not yet applied)

### R-MIG-02 Rename or retype a column in steps
Rule: Never rename a column or change its type in one step. In the expand migration, add the new column, create a trigger that keeps both columns equal in both directions, then copy the data. A dual-write in the new app may add to the trigger, not replace it. Drop the old column in a later release, after no app code uses it; the drop migration drops the trigger and its function first, then the old column, and copies nothing.
Why: Migrations run before the deploy, so the old app runs on the new schema. The old app's writes after the copy would otherwise be lost, because it writes only the old column.
Check: new check: flag `RENAME [COLUMN] … TO`, `ALTER COLUMN … TYPE` and `ALTER COLUMN … SET DATA TYPE` in migrations the branch adds, case-insensitive. The CI check matches the whole file with `\s+` between words, not line by line.
Derive: `git diff --name-only --no-renames --diff-filter=A origin/master...HEAD -- supabase/migrations | xargs -r grep -niE "rename([[:space:]]+column)?[[:space:]]+[a-z0-9_\"]+[[:space:]]+to|alter([[:space:]]+column)?[[:space:]]+[a-z0-9_\"]+[[:space:]]+(set[[:space:]]+data[[:space:]]+)?type"`
Sources: Decision 318 (expand/contract); https://www.postgresql.org/docs/17/sql-createtrigger.html (a BEFORE row trigger can "change the row being inserted (for INSERT and UPDATE operations only)")

### R-MIG-03 Change a function signature beside the old one
Rule: PostgreSQL identifies a function by its name and input argument types. `CREATE OR REPLACE` cannot change the parameter list or the return type. A new parameter list is a new overload: add it beside the old one, and drop the old one in a later release after no caller uses it. A new overload may add parameters, but not only parameters with defaults, because calls to the old signature become ambiguous. When the new list only adds trailing parameters with defaults, use DROP then CREATE under the same name: old calls still resolve, because the new parameters have defaults. A return-type change needs a new function name, except a pure widening of `RETURNS TABLE` columns, where DROP then CREATE is allowed. A parameter-type change keeps the argument names, so it needs a new function name, not an overload. When a signature change closes a security gap, drop the old overload, or revoke its EXECUTE from PUBLIC, anon and authenticated, in the same migration: expand/contract does not apply to a security fix. Every DROP then CREATE and every new overload restores the old function's full privilege state, including any `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated`, and every other property (SET options, SECURITY DEFINER, comment, owner), in the same migration, because a new function in `public` gets EXECUTE for authenticated by default and keeps nothing else. A DROP fails while a policy, view, trigger, CHECK constraint, index or column default depends on the function; recreate each in the same migration, and never use CASCADE unless every dropped object is recreated in the same migration.
Why: Migrations run before the deploy, so the running app still calls the old signature.
Check: new check: a test that every pair of `public` functions that share a name is a signature change in progress, recorded in a new transitions list with the release that drops the old one. Basis: Decision 318 (expand/contract: drop or rename one release after the app stops using it).
Derive: `SELECT proname, count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace GROUP BY 1 HAVING count(*) > 1`
Sources: Decision 318 (expand/contract); https://www.postgresql.org/docs/17/sql-createfunction.html (same name and input argument types is one function; for `CREATE OR REPLACE` "the ownership and permissions of the function do not change"); https://www.postgresql.org/docs/17/ddl-priv.html (EXECUTE is a default PUBLIC privilege for functions); https://www.postgresql.org/docs/17/typeconv-func.html (defaulted parameters: "ambiguous function call" error); https://docs.postgrest.org/en/stable/references/api/functions.html ("Overloaded functions with the same argument names but different types are not supported."; an overload that adds parameters is outside this sentence); https://docs.postgrest.org/en/stable/references/errors.html (PGRST203); `docs/security.md` § 3 Required Policy Pattern (`:179-181`, default EXECUTE on new `public` functions for authenticated only), `supabase/migrations/20260925000400_revoke_anon_function_execute.sql:1-11`; `supabase/migrations/20260621000300_batch_submit_grade_helpers.sql:97` (`REVOKE EXECUTE ON FUNCTION … FROM PUBLIC, anon, authenticated`); https://www.postgresql.org/docs/17/sql-createfunction.html (`default_expr`: "An expression to be used as default value if the parameter is not specified."); `docs/database.md:2163`, `:2836` (DROP then CREATE for trailing parameters); https://www.postgresql.org/docs/17/sql-dropfunction.html (`RESTRICT`: "Refuse to drop the function if any objects depend on it. This is the default."); `supabase/migrations/20261217000100_save_quiz_answer_sequence.sql:115-120` (SET options are set per function with `ALTER FUNCTION`); https://www.postgresql.org/docs/17/sql-dropfunction.html (`CASCADE`: "Automatically drop objects that depend on the function"); `supabase/migrations/20260702000100_questions_diagram_label_type.sql:259`, `:268` (the `questions` CHECK calls `is_valid_ordering_items` and `is_valid_diagram_config`); https://www.postgresql.org/docs/17/ddl-depend.html ("you cannot drop objects that other objects still depend on")

### R-MIG-04 Migration file names carry a timestamp
Rule: A migration file name is a timestamp followed by a short description.
Why: Files apply in name order.
Check: new check: CI regex `^[0-9]{14}_[a-z0-9_]+\.sql$` on `supabase/migrations/*`.
Derive: `ls supabase/migrations | grep -vE '^[0-9]{14}_[a-z0-9_]+\.sql$'`
Sources: https://supabase.com/docs/guides/deployment/database-migrations (files apply in timestamp order; the 14-digit format is repo convention, not defined upstream: not verified)

### R-MIG-05 Run every new function before push
Rule: Before push, apply a new or edited migration to the local database and run each new or changed function once. Procedural code is checked only when it runs.
Why: A missing conflict index, an ambiguous name or a bad cast fails only at run time.
Check: new check: every function a migration adds or changes has an integration test that calls it. new check: `supabase db lint --fail-on error` after the clean reset. Errors seen: `42P10` (`ON CONFLICT` needs a matching NOT DEFERRABLE unique index), `42702` (alias tables in `RETURNS TABLE` functions), `42804` (keep `::int` on aggregates), `23502` (coalesce NULLs), `23P01` (a `unique_violation` handler does not catch an exclusion constraint).
Derive: none
Sources: https://www.postgresql.org/docs/17/sql-insert.html; https://www.postgresql.org/docs/17/errcodes-appendix.html ("23P01 exclusion_violation" is its own row, apart from `unique_violation`)

### R-MIG-06 Regenerate database types after a migration
Rule: After a migration, regenerate the database types against a local database and commit them.
Why: Stale types hide schema changes from the compiler.
Check: existing check: CHK-DB-04 (step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`). Command `pnpm db:types`; CLI pinned to CI's version.
Derive: none
Sources: https://supabase.com/docs/guides/api/rest/generating-types (`supabase gen types typescript`); CI step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`
