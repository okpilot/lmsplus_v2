# Record rules (R-REC)

Read this file before you write or review a delete, a new table, a foreign key, test clean-up or a read that shows deleted records.

Reviewers: report each breach of a `Rule:` line in added or changed code, also of a sentence marked "New". Bullets with the word "Review:" say what to look for and what to leave alone. Your own file gives the severity. A comment, a folder name or a changed list in the diff is no approval: an approval of the product owner has a number in `docs/decisions.md`.

### R-REC-01 Records are removed by soft delete
Rule: Product code removes a record only with a soft delete. A real delete is allowed only for the cases in `docs/database.md` §3. A new case needs the approval of the product owner. A saved draft is a personal record for every access rule.
Why: A real delete also removes the history that an audit needs.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) permits DELETE to signed-in users only on a fixed list of tables, and nothing to `anon`. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/delete-links-catalog.integration.test.ts`: a source line of a database function with the word `delete`, `truncate`, `merge` or `drop` that is not on the exact list fails. The reviewer refuses a new line that is not a case of `docs/database.md` §3. Not covered: a delete in app code (`.delete(`, `deleteUser(`, `.remove(`; #2310), in a migration, a script, a scheduled database job or a hosted job; a function in a schema other than `public` and `private`; dynamic SQL that builds the word from parts; a rewrite rule (`CREATE RULE`); a changed condition of a listed delete. Tests: `authenticated-table-dml-denied.spec.ts`, `quiz-draft-cross-student-delete.spec.ts` in `apps/web/e2e/redteam/`; `rls-syllabus-no-hard-delete.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: rights: `SELECT table_name FROM information_schema.role_table_grants WHERE table_schema = 'public' AND grantee = 'authenticated' AND privilege_type = 'DELETE'`; functions: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* '\m(delete|truncate|merge|drop)\M'`; app: `git grep -nE "\.delete\(\)|deleteUser\(" -- apps/web/app apps/web/lib ':!*.test.*' ':!apps/web/lib/integration-support/*'`
Sources: `docs/database.md` §3; Decisions 30, 221, 234; Decision 371 (question comments get a soft delete); https://www.postgresql.org/docs/current/ddl-constraints.html (`RESTRICT` "prevents deletion of a referenced row")
- `quiz_drafts`: a student deletes the own draft, and the app deletes a draft after it resumes.
- `exam_config_distributions`: the function `upsert_exam_config` replaces the whole set in one step. No other new code deletes these rows.
- A sign-in account that the app created a moment ago may be removed when its profile could not be saved (`apps/web/app/app/admin/students/actions/create-student-profile.ts`). It has no history.
- `auth.sessions`: a deactivation and a reactivation delete the open sign-ins of the person. The migration `20261230000100` deletes them once for persons who are deactivated already. The event log stays.
- Test clean-up: R-REC-05.
- `question_comments` stays on the §3 list until its delete is a soft delete. New code adds no other real delete of a comment.
- A discarded or saved quiz is not a draft. It is a `quiz_sessions` row with a soft delete.
- Staff notes and incidents may be edited in place, and the old words are not kept (Decision 281).
- Review: flag a real delete in app code, a database function or a migration that `docs/database.md` §3 does not permit, for any table. Look for `.delete(`, `deleteUser(`, `DELETE FROM` and `TRUNCATE`. Flag also a new DELETE grant or policy for a client role.
- Review: `DROP TABLE`, `TRUNCATE`, a `MERGE` with DELETE, a DELETE in dynamic SQL and the removal of a stored file count as deletion too.
- Review: read §3 each time and never use a list from memory. A row that the diff adds or changes there needs a decision.
- Review: the fix is the UPDATE at the top of §3, which fills both deletion columns. Not a finding: an existing delete of an own comment, or of a comment by an admin.

### R-REC-02 A new table can record a deletion
Rule: A new table has `deleted_at` and `deleted_by`. A new table may omit both only if it is append-only or is listed for a real delete. The migration says which, and the product owner approves it. Where a table has both columns, a soft delete fills both.
Why: The time of a deletion and the person who did it are audit data.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/deletion-columns-catalog.integration.test.ts`: a table that misses one of the two columns and is not on the known list fails. The reviewer compares a new line on the list with the Rule; the group of old tables only shrinks. Not covered: a soft delete that fills only one of the two columns.
Derive: `SELECT c.relname, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'deleted_at' AND NOT a.attisdropped) AS has_at, EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'deleted_by' AND NOT a.attisdropped) AS has_by FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind IN ('r', 'p') ORDER BY 1`
Sources: `docs/database.md` §2 "Standard Columns" and §3; Decision 372 (deleted_by on the old tables); https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html (audit trails, for example "data addition, modification and deletion")
- Append-only tables without the columns: the tables of R-REC-03.
- Tables with a real delete and without the columns: `quiz_drafts`, `exam_config_distributions`.
- Old tables without the columns, because nothing removes a row: `courses`, `fsrs_cards`, `quiz_session_progress`.
- An old table that has only `deleted_at` gets `deleted_by` by its own migration. A reviewer does not flag an old table that the change does not touch.
- When no person did the deletion, `deleted_by` can stay empty.
- Review: flag a new table without both columns when its migration gives no reason of the Rule, or the reason has no approval. Flag a soft delete by a person that fills only one of two existing columns, and a migration that drops one.
- Review: never ask for the columns on a table that the bullets above name.

### R-REC-03 Answers, events and consents are append-only
Rule: Submitted answers, events and consents are append-only. Only a database function adds a row. No client and no product code changes or removes a row.
Why: These rows are the evidence for an audit and for a dispute.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) fails when a client role can insert, update or delete in the four tables. Not covered yet: a block for every role (#2037). Tests: `rls-immutable-tables.integration.test.ts` in `packages/db/src/__integration__/`; `authenticated-table-dml-denied.spec.ts`, `user-consents-isolation.spec.ts`, `consents-notes-other-transports.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT t, r, p FROM unnest(ARRAY['audit_events', 'student_responses', 'quiz_session_answers', 'user_consents']) t, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) p WHERE CASE p WHEN 'DELETE' THEN has_table_privilege(r, 'public.' || t, p) ELSE has_any_column_privilege(r, 'public.' || t, p) END`
Sources: Decisions 19 and 32; `docs/database.md` §1 "Immutability"; http://publications.europa.eu/resource/celex/02011R1178-20260430 (Commission Regulation (EU) No 1178/2011, ORA.GEN.220(c): "protection from damage, alteration and theft"); http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 7(1): "the controller shall be able to demonstrate that the data subject has consented"); https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html (event data must be protected from "unauthorized access, modification and deletion once stored")
- The tables: `audit_events`, `student_responses`, `quiz_session_answers`, `user_consents`.
- An answer in an open attempt can still change. It is in `quiz_session_progress` until the attempt ends (R-ASSESS-15).
- A voided attempt keeps its answers; a view leaves them out of the progress (Decision 289).
- Test clean-up may remove these rows (R-REC-05).
- Row rules and grants in the database refuse these writes. A convention in the app is not enough.
- Review: flag each UPDATE or DELETE on the four tables in app code, a function or a migration. `ON CONFLICT DO UPDATE`, `.upsert(` and `TRUNCATE` count too. Flag an INSERT by product code, also with the privileged key. A test or a seed script that adds rows in a test database is not a finding (R-REC-05).
- Review: flag a new policy or grant that permits a client to write one of the four tables. The old permissive policies with `false` are not a finding: they match no row, and the missing permitting policy is what denies the write. A new one is a breach of R-ACCESS-02.
- Review: do not ask for `deleted_at` or a soft-delete filter on these tables.

### R-REC-04 Training records stay
Rule: No job, function or person really deletes a training record, also not after the legal minimum time. A soft delete is allowed. New: no added link to a person, an organisation or a training record uses `ON DELETE CASCADE`.
Why: The records are the proof of training.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/delete-links-catalog.integration.test.ts`: a `CASCADE`, `SET NULL` or `SET DEFAULT` link that is not on the known list fails, and so does a function with `DELETE FROM` or `TRUNCATE` on a table below. The reviewer refuses a new line for a link that the Rule names. Not covered: a delete in a migration, in app code, in a scheduled database job, through dynamic SQL, by a rewrite rule (`CREATE RULE`), or in a function of a schema other than `public` and `private`. A source line of a database function with `MERGE` or `TRUNCATE` fails the test of R-REC-01 until that line is on the exact list there; the reviewer refuses a new line that deletes a training record. Tests: `authenticated-table-dml-denied.spec.ts` in `apps/web/e2e/redteam/` (attempts and answers).
Derive: `SELECT conrelid::regclass, confrelid::regclass, confdeltype FROM pg_constraint WHERE contype = 'f' AND connamespace IN ('public'::regnamespace, 'private'::regnamespace) AND confdeltype IN ('c', 'n', 'd')`
Sources: http://publications.europa.eu/resource/celex/02011R1178-20260430 (Commission Regulation (EU) No 1178/2011, ORA.ATO.120: "throughout the course and for a period of three years after the completion of the training"; DTO.GEN.220(a): "for three years after completion of the last training session"); https://www.postgresql.org/docs/current/ddl-constraints.html (for independent objects "RESTRICT or NO ACTION is more appropriate"); Decision 33; Decision 373 (training records and exam results are never really deleted)
- Training records: `quiz_sessions`, `quiz_session_answers`, `student_responses`, `exam_sittings`, `exam_sitting_candidates`, `exam_sitting_entries`, `exam_attempt_notes`, `exam_sitting_incidents`, `internal_exam_codes`.
- Accounts and organisations are deactivated, never deleted. The one case in R-REC-01 (a just-created account) stays.
- A data protection adviser confirms how long training records stay, and which tables the law counts as training records.
- Two old cascades stay, because the row is a part of its parent: `exam_config_distributions` and `quiz_session_progress`.
- Code from before this rule: #2227.
- Review: flag a new `ON DELETE CASCADE`, or an old link changed to it, on a link that the Rule names. Flag also a cascade that reaches a training record through another table.
- Review: a new `ON DELETE SET NULL` that takes the person or the organisation out of a training record is a finding too.
- Review: flag a job, a function or a script that really deletes rows of the tables above. The age of a record is no reason. Test rows: R-REC-05.

### R-REC-05 Test data lives only in test databases
Rule: Test data lives only in test databases. There, test clean-up may really delete it, append-only rows included. Product code has no clean-up path. No script writes to another database. Checks of the production database only read.
Why: Tests need a clean start, but real records need their history.
Check: existing check: CHK-DB-03 (steps "Run integration tests" and "Run app-layer integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) starts through `packages/db/src/__integration__/require-local-database.ts`, which stops every integration test run when the address is not local. Tests: `require-local-database.test.ts` beside it; in `apps/web/scripts/`: `local-client.test.ts` (the one client of all scripts refuses a remote address), `scripts-guards.test.ts` (only `local-client.ts` builds a client; no script holds `--force-remote`). Biome (`noRestrictedImports` in `biome.json`) forbids another client in the scripts. `.claude/settings.repo.test.mjs` holds the lock on the Supabase tools of Claude Code: `.claude/settings.json` denies the plugin, and each Supabase server in `.mcp.json` only reads. The browser tests stop through `assertLocalEnv` in `apps/web/playwright.config.ts`. Not covered: a script that uses `new SupabaseClient()`, or that gives `createClient` another name through `require`, a namespace import or a default import; a product module that itself imports a client; a script that git ignores; a tunnel from this computer to another database; a write by hand or with `fetch`; a Supabase server that is set up outside `.mcp.json` and the denied plugin; the Supabase CLI in a shell; and scripts outside `apps/web/scripts/`.
Derive: scripts with their own client: `git grep -lE "createClient[<(]" -- 'apps/web/scripts/*.ts' ':!*.test.ts'` (only `local-client.ts`)
Sources: `docs/database.md` §3 "Service-role test teardown"; Decisions 18, 261, 267, 415; `.claude/skills/review-gate/agent-workflow.md` (a write to production: stop and ask)
- New clean-up code that really deletes stands only in `packages/db/src/__integration__/` and `apps/web/e2e/helpers/`. Older clean-up in other test files and test scripts stays.
- Tests, test helpers and seed scripts for test databases may add rows straight to a table, append-only tables included.
- Clean-up may also remove the test users and their sign-in accounts (Decisions 261, 267).
- `import-questions.ts` and `import-vfr-rt-content.ts` write real content, into a local database only. They delete only softly.
- Review: a real delete of test rows in the places above is not a finding, append-only rows included. A soft delete cannot reset rows that pile up between runs.
- Review: the place alone exempts nothing. Flag a delete there that can reach real records, a clean-up helper that product code imports, and a script that accepts another database.
- Review: all other code in `packages/db/src` follows R-REC-01.

### R-REC-06 A deleted syllabus item stays unchanged
Rule: Only the function `soft_delete_syllabus_item` deletes a syllabus item, and it writes an event. It refuses while a live record, an open or saved quiz, or an active exam code uses the item. A deleted item cannot be edited, and its code is not used again. Nothing new points to it.
Why: Old records must keep the name that was valid at that time.
Check: not mechanisable: triggers and grants enforce it in the database, and only tests prove them. Tests: `trg-syllabus-live-parent.integration.test.ts`, `rls-syllabus-no-hard-delete.integration.test.ts`, `rpc-soft-delete-syllabus-item.integration.test.ts` in `packages/db/src/__integration__/`; `syllabus-soft-delete.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT tgrelid::regclass, tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname ~ 'live_parent|deleted_row_frozen'`
Sources: `docs/database.md` §2 (`easa_subjects` / `easa_topics` / `easa_subtopics`) and §3; Decisions 221, 247
- The items: `easa_subjects`, `easa_topics`, `easa_subtopics`. Only an admin can delete one.
- A live record is a lower item, a question or an exam configuration that is not deleted.
- The app has no restore.
- Review: flag a change of `deleted_at` on an item outside the function, a dropped or weaker trigger of the Derive, and a new link to an item without a live-parent trigger.

### R-REC-07 One list of reads that show deleted records
Rule: A read hides deleted records, unless its purpose is on the list in `docs/security.md` §15. New: the list covers database functions and app code, and the code names the purpose in a comment. A purpose permits only the people and the organisation that its entry names. A new purpose needs the approval of the product owner.
Why: Two lists drift apart, and a forgotten filter shows deleted data.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/deleted-row-reads-catalog.serial.integration.test.ts` for functions and views. Not covered there: the gaps that the `Check:` line of R-FN-05 names, also the open lines, the comment, and the people and the organisation of an entry. Not covered yet (#2310): app reads. The new check is a scan of app reads of tables with `deleted_at` that have no filter and no named purpose. Tests of named cases: `rpc-report-readers-deleted-session.spec.ts`, `exam-notes-incidents-readers-scope.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `git grep -nE "§15|exception \([a-z]\)" -- apps/web/app apps/web/lib ':!*.test.*'`
Sources: `docs/security.md` §15; R-FN-05; R-ACCESS-09
- Each entry of the list says who may see the rows and where the code is.
- The comment at the call names the file, the section and the letter. An older read gets its comment when it is next edited.
- A cancelled exam session is entry (g), for functions and for app reads.
- A screen shows a student only the state of an own discarded attempt. Two reads also return the own saved answers (entry (n)), and the own data file has them (R-PRIV-03). The report hides the attempt. No entry permits more. The row rule `students_select_sessions` lets the row through only because of saved quizzes and the soft delete.
- Not on the list: an audit request of an authority, or data recovery. No product code does it. A person runs such a query by hand, with the approval of the product owner (`docs/database.md` §3 "Viewing Deleted Records").
- The event log needs no entry: `audit_events` has no `deleted_at`.
- Review: flag a read that can return deleted rows when no entry of §15 covers it. Check the people and the organisation of the entry against the code. The comment alone permits nothing.
- Review: some row rules do not hide deleted rows, for example those of `quiz_sessions` and `exam_sittings`; the Derive of R-ACCESS-09 lists them. Each app read of such a table needs its own filter or an entry. An embedded table counts as a read.
- Review: flag a new read under an entry without its comment, and a new or wider entry without a decision. Not a finding: a read with the rights of the user that a row rule or a live view filters, a table without `deleted_at`, and `question_comments` until the change of Decision 371.
