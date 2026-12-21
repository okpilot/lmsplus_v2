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
Check: existing check: CHK-DB-09 (step "Database lint", job `migration-test`, `.github/workflows/e2e.yml`): `supabase db lint --local --fail-on error` after the clean reset. `packages/db/src/__integration__/definer-caller-refusal.integration.test.ts` calls each user-callable SECURITY DEFINER function in `public` as a caller with no login and as a deactivated caller. No check proves that a test runs each new or changed function. Errors seen: `42P10` (`ON CONFLICT` supports only NOT DEFERRABLE constraints and unique indexes as arbiters), `42702` (alias tables in `RETURNS TABLE` functions), `42804` (keep `::int` on aggregates), `23502` (coalesce NULLs), `23P01` (a `unique_violation` handler does not catch an exclusion constraint).
Derive: none
Sources: https://www.postgresql.org/docs/17/sql-insert.html; https://www.postgresql.org/docs/17/errcodes-appendix.html ("23P01 exclusion_violation" is its own row, apart from `unique_violation`)

### R-MIG-06 Regenerate database types after a migration
Rule: After a migration, regenerate `packages/db/src/types.ts` against a local database and commit it.
Why: Stale types hide schema changes from the compiler.
Check: existing check: CHK-DB-04 (step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`). Command `pnpm db:types`; CLI pinned to CI's version.
Derive: none
Sources: https://supabase.com/docs/guides/api/rest/generating-types (`supabase gen types typescript`); CI step "Verify generated DB types are committed", job `integration-tests`, `.github/workflows/e2e.yml`
