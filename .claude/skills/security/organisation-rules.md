# Organisation rules (R-ORG)

Read this file before you write or review a read or a write of organisation data, a stored file or a use of the privileged key.
- Row rule, permitting rule, person-owned record and staff: `.claude/skills/supabase-rls/access-rules.md`. A read rule is a permitting rule for SELECT.
- Organisation data is each row that belongs to one organisation, by `organization_id` or through its parent row. An organisation table has an `organization_id` column.
- The privileged key is the service role key. The privileged client is `adminClient`.
- App code is `apps/web` without tests, `apps/web/e2e/` and `apps/web/scripts/`.

### R-ORG-01 Scope every request to the caller's organisation
Rule: Every read and write of organisation data is limited to the caller's organisation. Within that organisation, a person-owned record is read only by the user it belongs to and by staff. A path that skips row rules (the privileged key) filters by organisation, by the caller's own id, or by an id from an organisation-filtered row. Each query helper checks the caller first.
Why: One missed filter shows one organisation's data to another.
Check: existing check: CHK-SEC-06 (job `lint`, `.github/workflows/ci.yml`) runs `.claude/hooks/check-privileged-queries.mjs`: in app code, a query of the privileged client, or a call that passes the client on, fails when it is not on the exact list `.claude/privileged-queries.json`. A query without an organisation filter fails when the list gives no reason for it. The reviewer judges each new or changed line and its reason. Not covered: that an id or an organisation comes from a checked row or from the caller; a new caller of a listed function that takes an id; the plain columns of a query; the content of a row that a variable or a function holds; for an update this includes its organisation; a `helper` reason of an insert or an upsert; what a caller adds to a query that a function returns, when the function has no plain name (a callback, a property of an object), is a method or is called by another name; a function that a later statement puts in an object of functions; embeds in a column list from outside app code (a package, a request); an embed whose name is put together from parts; a function with a column-list parameter that is called by another name or passed on; an `import()` or `require()` with an address that is not a literal text; a client made from the `SupabaseClient` class; and the check of the caller (#2306). `packages/db/src/__integration__/write-rules-catalog.serial.integration.test.ts` (CHK-DB-03) checks the organisation test of the admin row rules; R-ORG-04 gives its limits. Tests of named cases: `rpc-cross-tenant-isolation.spec.ts`, `rpc-cross-tenant-reports.spec.ts` and `*-idor.spec.ts` in `apps/web/e2e/redteam/`; `packages/db/src/__integration__/rls-tenant-isolation.integration.test.ts`.
Derive: `cat .claude/privileged-queries.json`
Sources: https://supabase.com/docs/guides/database/postgres/row-level-security ("A secret key bypasses RLS only when the request carries no user access token"); https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html ("Treat client-supplied tenant identifiers as selectors only"); `docs/security.md` §13
- Query helper: as `sign-in-rules.md` defines it.
- A sign-in account file may look up a user before sign-in without an organisation filter. Example: `apps/web/lib/auth/recovery-code.ts`. R-ORG-02 names these files.
- Comments on questions are shared: a user reads the comments of each question that the user can see (Decisions 31 and 165).
- Review: the limit may be in a row rule or in a filter. An id from the request is not a filter.
- Review: a definer function skips row rules too, so it needs one of the same filters.

### R-ORG-02 Organisation data does not use the privileged key
Rule: In app code, the privileged key serves only user-account administration in the sign-in service. Reads and writes of organisation data go through database functions. This applies to new files now, and to older files before a second organisation goes live.
Why: Row rules then scope every request; a forgotten app filter can no longer leak.
Check: existing check: CHK-SEC-06 (job `lint`, `.github/workflows/ci.yml`) runs `.claude/hooks/check-privileged-queries.mjs`: an app file that imports or receives the privileged client fails when it is not on the list `.claude/privileged-queries.json`; a call of the sign-in service with this client fails outside the sign-in account files below; the name of the key fails in each app file and in each file of `packages/*/src`, except `packages/db/src/admin.ts` and tests. The reviewer refuses a new file on the list, unless it is a sign-in account file. Not covered: a key that is read under another name.
Derive: `grep -o '"file": "[^"]*"' .claude/privileged-queries.json | sort -u`
Sources: https://supabase.com/docs/guides/database/postgres/row-level-security ("for administrative tasks that need to bypass RLS")
- Sign-in account files: `create-student-profile.ts`, `create-student.ts` and `toggle-student-status-mutations.ts` in `apps/web/app/app/admin/students/actions/`; `recovery-code.ts` and `password-pending-marker.ts` in `apps/web/lib/auth/`.
- A file uses the privileged key when it imports the privileged client, receives it as an argument or builds a client from the key.
- A new file is a file that does not use the privileged key on `master`. A renamed file is not new.
- Code from before this rule: #2305.

### R-ORG-03 Stored files are private to their organisation
Rule: A stored file of an organisation is readable only by signed-in users of that organisation. No user can list all files of a store. A file path starts with the organisation id and a storage policy checks it. A name or prefix alone is no protection.
Why: A public store shows every file to anyone who has its address.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/stored-files-catalog.serial.integration.test.ts`: a public store other than `question-images` fails. A `FOR ALL` rule in `storage` fails. A permitting INSERT, UPDATE or DELETE rule on a table of `storage` that is not always false fails when one of its expressions does not compare the first folder of the path with the caller's organisation in the exact stored form. For the read rules of `storage`, the step runs `packages/db/src/__integration__/write-rules-catalog.serial.integration.test.ts`: every row rule of `public` and `storage`, and so each read rule of a stored file, is on the exact list `packages/db/src/__integration__/row-rules.known.ts`. The reviewer checks each change of the list of public stores and each changed line of `storage` in that exact list. Not covered: the stores, the row rules and the settings of the hosted project that no migration makes, whether row security is on for `storage.objects`, and the file path of an upload in app code. The reviewer checks them. Supabase lint `0025_public_bucket_allows_listing` looks for the same fault. `storage-question-images-write.spec.ts` and `admin-direct-config-storage-writes.spec.ts` in `apps/web/e2e/redteam/` test writes only.
Derive: `SELECT id, public FROM storage.buckets; SELECT policyname, cmd, roles, qual, with_check FROM pg_policies WHERE schemaname = 'storage'`
Sources: https://supabase.com/docs/guides/storage/security/access-control ("A public bucket exposes every file it holds to anyone who has the file's path, whatever policies you write"; "A single select policy covers both listing and downloading"); https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html ("Object naming or prefixes alone are not authorization boundaries")
- Exception with an end date: the `question-images` store (Decision 69, #814, #1282). The full text and its end condition are in `docs/security.md` §13. It covers no other store.
- Review: a public store is a bucket with `public = true`. Check the file path of each upload in app code too.
- Review: do not flag the unscoped read of the `question-images` store while its exception holds. The write rules of that store stay in scope.
- Review: a diff does not show how many organisations exist. Treat the exception as valid until a person retires it (#1282), except in the case of the next bullet.
- Review: the exception ends for a diff that would let a second organisation exist at runtime. Flag then the unscoped read, and name #814 as the work that must land first. Examples: a migration that adds a second row to `organizations`; a sign-up endpoint, a provisioning endpoint or an admin tool that creates one.
- Review: ordinary work does not end it: an `ALTER TABLE organizations`, a new row rule on that table, or a function that only reads it.

### R-ORG-04 An organisation-wide row rule permits reads only
Rule: A row rule that opens all rows of the caller's organisation permits reads only. It never permits writes and is never on person-owned records.
Why: An organisation-wide write rule lets any user of the organisation change any other user's data.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/write-rules-catalog.serial.integration.test.ts`; it does not go by the policy name. A permitting INSERT, UPDATE or DELETE rule in `public` or `storage` that is not always false fails when one of its expressions has no role test and no owner test. The owner test compares `student_id`, `user_id`, `author_id` or `actor_id` of the row, or `id` on `users`, with `(select auth.uid())`. A permitting SELECT rule on a person-owned table (R-ACCESS-06) fails without one of these tests, except the two rules of `SHARED_READS` in that test. On a `public` table with `organization_id`, a permitting read rule, or a permitting write rule that is not always false, fails when an expression with the role test does not also compare that column with the caller's organisation, in one of two exact stored forms. The exact list `packages/db/src/__integration__/row-rules.known.ts` holds every row rule of `public` and `storage`; a new, changed or removed rule fails until the list has the same line. The reviewer judges each such line against this rule too. Not covered: whether a listed predicate is too wide in another way (R-ORG-05), a table that has its organisation only through a parent row, a rule for the own row that does not compare the organisation of the new row (the reviewer judges its line on the exact list), and the rules of other schemas. `packages/db/src/__integration__/rls-tenant-isolation.integration.test.ts` tests reads across organisations.
Derive: `SELECT tablename, policyname, cmd FROM pg_policies WHERE schemaname = 'public' AND (coalesce(qual,'') || coalesce(with_check,'')) ILIKE '%organization_id%' AND (coalesce(qual,'') || coalesce(with_check,'')) !~* 'is_admin' ORDER BY 1`
Sources: https://www.postgresql.org/docs/current/sql-createpolicy.html (permissive policies combine "using the Boolean “OR” operator"); `docs/security.md` §3
- The role test is `is_admin()`. A person test uses `auth.uid()`, `student_id`, `user_id` or `author_id`.
- An admin write rule tests the organisation and the role, so this rule allows it.
- Person-owned tables are, for example, `student_responses`, `quiz_session_answers` and `flagged_questions`.
- The policy name `tenant_isolation` marks an organisation-wide read rule.
- Review: judge the predicate, not the policy name. A person test compares an owner column with the caller.
- Review: a `tenant_isolation` policy with no `FOR` clause is `FOR ALL`. Flag it on any table (two grounds: `docs/security.md` §3).

### R-ORG-05 Filter by user where several read rules apply
Rule: Read rules combine with OR. On a table with more than one read rule, a read meant for one user's rows filters by that user explicitly. A caller-supplied user id is checked against the caller.
Why: The union of read rules can return other users' rows.
Check: not mechanisable: which read is for one person is intent. Supabase lint `0006_multiple_permissive_policies` lists the tables. `packages/db/src/__integration__/rls-active-user-reads.integration.test.ts` tests staff and student reads.
Derive: `SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd IN ('SELECT', 'ALL') GROUP BY 1 HAVING count(*) > 1`
Sources: https://www.postgresql.org/docs/current/sql-createpolicy.html (permissive policies combine "using the Boolean “OR” operator")
- The case behind this rule and the tables: `docs/security.md` §3, "Multiple Permissive SELECT Policies — RPCs Must Scope Explicitly".
- Filter in a database function: `WHERE <owner> = (select auth.uid())`, or `WHERE <owner> = p_student_id` together with the check `auth.uid() = p_student_id`. That check alone only tests the parameter; it does not limit the read.
- Filter in app code: `.eq('<owner>', userId)` with the verified user id.
- No filter is needed in a function for admins or for a whole organisation behind `is_admin()`, or in an app read behind `requireAdmin()`. The same is true after an earlier check that finds the owner row and also limits the later reads.
- Review: caller-rights functions, definer functions and app reads all follow this rule.
- Review: never go by a fixed list of tables. Without a database, find the permissive SELECT and `FOR ALL` policies of the table in `supabase/migrations/` and in the diff.
- Review: a reader of the view `counted_student_responses` needs the filter too.
- Review: when a query moves from the app to a function, its owner filter moves with it.

### R-ORG-06 One content bank per organisation
Rule: Each organisation has exactly one content bank. A second bank for one organisation needs a decision first.
Why: Content scope and reports assume one bank per organisation.
Check: not mechanisable: no script is needed, because the unique constraint `question_banks_organization_id_key` enforces it in the database. No test names it.
Derive: `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.question_banks'::regclass AND contype = 'u'`
Sources: https://www.postgresql.org/docs/current/ddl-constraints.html (unique constraints); `docs/database.md` §3 (`question_banks`)
- Review: flag a migration that removes this constraint without a decision.

### R-ORG-07 A link stays inside one organisation
Rule: A write that links to a row by an id from the caller checks that this row belongs to the caller's organisation. A new link between two organisation tables uses a composite key `(id, organization_id)` or a trigger.
Why: A single-column key accepts a row of another organisation, and no row rule sees it.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/table-rules-catalog.integration.test.ts`: a foreign key between two `public` tables with `organization_id` fails when it does not pair that column with that column and it is on none of three lists: links from before this rule, links that wait for a repair (#2352), and links that triggers check. A link through `deleted_by` alone passes. A new link that triggers check goes on the third list with their names. The test fails when one of them is not on the table, is off, is not `FOR EACH ROW` or has a `WHEN`, and when they do not run on both INSERT and UPDATE. A trigger with a column list (`UPDATE OF`) does not count for UPDATE. The reviewer checks that no line is added to the first two lists. Not covered: that a write checks an id from the caller, what a trigger checks, that the writer of `deleted_by` does not take the id from the request, a link without a foreign key, a link to or from a table of another schema, and a composite key whose `organization_id` can be NULL. The reviewer and the attack specs look for them. `packages/db/src/__integration__/exam-sitting-constraints.integration.test.ts` tests the composite keys of exam sittings.
Derive: `SELECT k.conrelid::regclass, k.conname, k.confrelid::regclass FROM pg_constraint k JOIN pg_attribute own ON own.attrelid = k.conrelid AND own.attname = 'organization_id' AND NOT own.attisdropped JOIN pg_attribute target ON target.attrelid = k.confrelid AND target.attname = 'organization_id' AND NOT target.attisdropped WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND k.confrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace) AND NOT EXISTS (SELECT FROM unnest(k.conkey, k.confkey) pair(col, ref) WHERE pair.col = own.attnum AND pair.ref = target.attnum) AND k.conkey <> ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid = k.conrelid AND attname = 'deleted_by')`
Sources: https://www.postgresql.org/docs/current/ddl-constraints.html (example `FOREIGN KEY (tenant_id, author_id) REFERENCES users`); https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html ("A composite key (tenant_id + resource_id) is one option, not a universal requirement")
- The standard column `deleted_by` (`docs/database.md` §1) keeps its single-column key, when the writer takes the id from the caller or from a stored row, never from the request.
- Review: a link from before this rule is not a finding (#2303).
