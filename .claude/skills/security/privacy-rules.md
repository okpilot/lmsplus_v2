# Privacy rules (R-PRIV)

Read this file before you store new personal data, or change the consent, the data export, staff notes or the privacy notice. This text is not legal advice.

Reviewers: a breach of a `Rule:` line in added or changed code is a finding, a sentence marked "New" included. What to look for is in the "Review:" bullets, and the severity is in your own file. When a rule asks for the product owner, look for the number of the decision in `docs/decisions.md`.

### R-PRIV-01 Consent is recorded by one function
Rule: Only the function `record_consent` records a consent, with the user, the document, its version and the time. The consent cookie belongs to one user. A new version of the terms or the privacy notice asks every user again.
Why: We must be able to show who agreed to which text.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) fails when a client role can write to `user_consents`. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/consent-and-notes-catalog.integration.test.ts`: a function that names `user_consents` and is not on the exact list fails, and so does a listed function that starts to write in another way. A new trigger on the table fails too. Not covered: a write by app code with the privileged key or through a view; dynamic SQL that builds the table name from parts; a `;` in a comment or a text between the verb and the table name; a rewrite rule (`CREATE RULE`); the time of a consent. Only the tests below see the user, the document and the version of a consent. Tests: `consent-gate.spec.ts`, `consent-cookie-user-binding.spec.ts`, `record-consent-concurrent-pair.spec.ts`, `user-consents-isolation.spec.ts`, `consents-notes-other-transports.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* '\muser_consents\M'`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 7(1): "the controller shall be able to demonstrate that the data subject has consented"); https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_202005_consent_en.pdf (EDPB Guidelines 05/2020, paragraph 110: when the processing changes considerably, "new consent needs to be obtained"); Decisions 32 and 101
- A consent row is append-only (R-REC-03). A later repeated "yes" to the same version adds no row; a "no" always adds one.
- Versions: `apps/web/lib/consent/versions.ts`. Cookie `__consent_u`: terms version, privacy version, user id.
- Review: flag another writer of `user_consents`, a consent without one of the four fields, and a consent cookie that is not compared with the signed-in user.
- Review: flag a changed text of the terms or the privacy notice without a new version in `versions.ts`.

### R-PRIV-02 Collect the minimum
Rule: Store personal data only when a stated purpose needs it. Of our own tables, only the event log and the consent log may store a network address. Store no device fingerprint. The full name and the date of birth of a student are required, to identify the person in training and exam records. Store no passport data.
Why: Data that we do not have cannot leak.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/network-address-columns-catalog.integration.test.ts`: a column for a network address, a browser name or a device id outside the permitted five fails. It finds a column by its type or its name. Not covered: a column of a composite type that holds a network type, a domain over an array or over another domain, an array of a domain, a table outside `public` and `private`, a value under a name without these words or with the word joined to another (`clientip`, `hwaddr`), a text column with the name `mac`, a value in a JSON key (stated limits, no column is in one); and the rule on the required full name and date of birth. Tests of that rule: `schema-identity.test.ts` in `packages/db/src/`, `rpc-get-identity-step.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `SELECT c.relnamespace::regnamespace, c.relname, a.attname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped JOIN pg_type t ON t.oid = a.atttypid WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind IN ('r', 'p', 'v', 'm', 'f') AND (COALESCE(NULLIF(t.typbasetype, 0), NULLIF(t.typelem, 0), t.oid) IN ('inet'::regtype, 'cidr'::regtype, 'macaddr'::regtype, 'macaddr8'::regtype) OR a.attname ~* '(^|_)(ip(v?[46])?|ua)(_|$)' OR a.attname ~* '(^|_)(ip|mac|client|remote|network)_?addr|forwarded|agent|device|finger|browser')`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 5(1)(c): "limited to what is necessary"; Art. 25(2): "only personal data which are necessary for each specific purpose"); https://www.edpb.europa.eu/system/files/documents/files/file1/edpb_guidelines_202005_consent_en.pdf (EDPB Guidelines 05/2020, paragraph 106: proof of a consent should not "lead to excessive amounts of additional data processing"); Decisions 120 and 121
- Supabase Auth keeps the network address and the browser name of each sign-in session in its own tables (`auth.sessions`). The app does not write it.
- `user_consents` holds the network address and the browser name (`user_agent`) as proof of the consent.
- `quiz_sessions.active_device_id` and `quiz_session_progress.answer_device_id` are not fingerprints. They are random, new for each page load, and are never stored in the browser.
- The error service gets no network address and no identity (Decisions 120, 121; R-LOG-03).
- Review: flag a new column, JSON key, cookie or call to an outside service that keeps personal data when neither the diff nor the pull request states a purpose for it.
- Review: flag a network address, a browser name or a device fingerprint outside the two logs, whatever the column is called.

### R-PRIV-03 A user gets the own data at once
Rule: An active user can download, at once, a machine-readable file with the own data that the user can already see. The file names each part that failed. The download is closed while an internal exam of that user runs. New: a table with new personal data goes into the file in the same pull request.
Why: The right of access and the right to take data along need no staff work.
Check: existing check: the type check (CHK-TEST-08, `apps/web/lib/gdpr/export-coverage.ts`) fails when a table gets a new link to a person and nobody decided if it goes into the export. A test (CHK-TEST-05, `apps/web/lib/gdpr/export-coverage.test.ts`) fails when that list does not match the real export. Not covered: links that are still marked "open" (#2311); a new personal column in a table that is already listed. Tests: `live-exam-gdpr-export.spec.ts`, `gdpr-export-exam-sitting-scope.spec.ts` in `apps/web/e2e/redteam/`; the integration tests in `apps/web/lib/gdpr/`.
Derive: parts of the file: `git show HEAD:apps/web/lib/gdpr/types.ts`; tables with a link to a person: `SELECT conrelid::regclass, conname FROM pg_constraint WHERE contype = 'f' AND confrelid = 'public.users'::regclass ORDER BY 1`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 15(3): "in a commonly used electronic form"; Art. 20(1): "in a structured, commonly used and machine-readable format"); Decisions 33, 39, 234, 288; `docs/security.md` §12 "Required Capabilities"
- In both files: profile, changes of name and date of birth, attempts, answers, open progress, responses, question states, flags, comments, consents, courses, groups, places in exam sessions, entries, own events.
- The own file has live rows only, with one exception: the open progress also has rows of discarded quizzes. The admin file also has removed courses, groups, places and entries.
- An admin can download the file of a person of the own organisation only.
- The own file holds the category and the text of the reason why an attempt was ended (Decision 288).
- The own events come without their extra data (R-LOG-02).
- Code from before this rule: #2311.
- Review: flag a new table or column with personal data that is not in the file. Personal data in free text or JSON counts. Staff notes: R-PRIV-04.
- Review: flag an export that drops a failed part without its name, that works during an internal exam, or that takes a person without a check of the organisation.

### R-PRIV-04 Staff notes reach the user through a formal request
Rule: Staff notes about a user are personal data of that user. The own file leaves them out, and the admin file has their full text. New: the download screen says so and starts a formal request. An admin answers it within one month, and each removed part has a recorded reason.
Why: The user has a right to the content, but other people in a note have rights too.
Check: new check: an integration test of the request flow (task, deadline, each removal with its reason, each step in the event log) (#2310). Test of what each file holds: `apps/web/lib/gdpr/staff-records-export.integration.test.ts`.
Derive: `git show HEAD:apps/web/lib/gdpr/collect-staff-records-query.ts`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 12(3): "within one month of receipt of the request"; Art. 15(4): the copy "shall not adversely affect the rights and freedoms of others"); https://www.edpb.europa.eu/system/files/2023-04/edpb_guidelines_202201_data_subject_rights_access_v2_en.pdf (EDPB Guidelines 01/2022, paragraph 172: a general concern "is not enough to rely on Art. 15 (4) GDPR"; paragraph 174; Example 15); http://publications.europa.eu/resource/celex/62016CJ0434 (Court of Justice C-434/16, paragraph 42: the comments of an examiner "constitute information relating to that candidate"); Decisions 283 and 284; Decision 375 (one My data screen with a formal request)
- Until the flow exists, an admin answers a request by hand, with the admin file. The month starts when the request arrives. The law permits two more months for a difficult request, if the user is told in the first month (GDPR Art. 12(3)).
- Each step of the request is in the event log.
- "Other people could be affected" alone is not a reason to remove a part. The user is told the reason, and about the right to complain and to go to a court.
- The admin checks the names of the writer and of other users one by one, and hides a name with a recorded reason. A note is not left out only because it is "internal".
- The admin file includes deleted notes, and it names the writer only by id. An id is still data about the writer.
- A staff member's file lists the notes and incidents that this person wrote, without the text (Decision 283).
- An incident has no link to a student. The admin must look for incidents that name the user.
- A national law can set a shorter deadline. A data protection adviser confirms the deadline.
- Review: flag a change that puts a note into the own file, or takes a note or its text out of the admin file. Flag a removed part without a recorded reason.

### R-PRIV-05 Staff notes stay off normal screens
Rule: No normal screen shows a student a staff note or an incident. Only staff of that exam session and admins read them. Only the writer or an admin edits or deletes one, and a delete is soft. New: the note field tells staff that the student may read the text later.
Why: Staff write fairer notes when they know that the student may read them.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) fails when a client role can write to the two tables or `anon` can read them. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/consent-and-notes-catalog.integration.test.ts`: each right of a client role on the two tables fails, and so does a function that names one of them and is not on the exact list. A new trigger on one of the two tables fails too. The reviewer compares a new line with the Rule. Not covered: a read by app code with the privileged key or through a view (#2310); dynamic SQL that builds the table name from parts; a rewrite rule (`CREATE RULE`); a listed function that returns more than before; the reminder text (#2310). Only the tests below see a changed staff check in a listed function. Tests: `rpc-invigilation-notes-incidents-read.integration.test.ts`, `rpc-invigilation-notes-incidents-write.integration.test.ts`, `rpc-invigilation-incident-edit.integration.test.ts` in `packages/db/src/__integration__/`; `exam-notes-incidents-readers-scope.spec.ts`, `exam-attempt-notes-incidents-scope.spec.ts`, `consents-notes-other-transports.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT r, t, p FROM unnest(ARRAY['exam_attempt_notes', 'exam_sitting_incidents']) t, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p WHERE CASE p WHEN 'DELETE' THEN has_table_privilege(r, 'public.' || t, p) ELSE has_any_column_privilege(r, 'public.' || t, p) END`
Sources: http://publications.europa.eu/resource/celex/02011R1178-20260430 (Commission Regulation (EU) No 1178/2011, DTO.GEN.220(d): restrict the access "to persons who are duly authorised to access them"); http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 5(1)(f): "appropriate security of the personal data"); Decisions 281, 282, 283; Decision 375 (one My data screen with a formal request)
- Tables: `exam_attempt_notes`, `exam_sitting_incidents`. Text of 1 to 1000 characters; space, tab, CR, LF, FF and VT at the start and end are removed.
- An edit replaces the old words; the time and the editor are stored. Notes may change after the exam session is closed (Decision 281).
- Events about notes hold no note text (R-LOG-01).
- Reminder text: "Write as if the student will read this."
- The reason why an attempt was ended is not a staff note. The student sees it (Decisions 286, 295).
- Review: flag a page, a function, an e-mail or an event that gives a student the text of a note or an incident. The data export: R-PRIV-04.
- Review: flag a client grant or policy on the two tables, and an edit or delete by a person whom the Rule does not name.

### R-PRIV-06 The privacy notice is complete and true
Rule: New: the privacy notice says which personal data we keep, why, for how long and who receives it. It matches what the app does. A pull request that changes one of these also changes the notice. A changed notice gets a new version, so every user sees it.
Why: People must know what happens to their data, and a false notice is worse than none.
Check: not mechanisable: legal text. `apps/web/app/legal/privacy/_components/privacy-policy-content.test.tsx` tests the headings, the sections and the contact address only.
Derive: `git show HEAD:apps/web/app/legal/privacy/_components/privacy-policy-content.tsx`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 13(1); Art. 13(2)(a): "the period for which the personal data will be stored"; Art. 5(1)(a): "processed lawfully, fairly and in a transparent manner"; Art. 5(2); Art. 12(1)); Decision 374 (keep all data, state the reason in the notice and tell the users)
- The full list of what a notice needs is GDPR Art. 13(1) and 13(2). Examples: a transfer outside the EU, and the right to complain.
- A data protection adviser confirms the text of the notice.
- The version is in `apps/web/lib/consent/versions.ts` (R-PRIV-01).
- Text from before this rule: part 6 of the notice (#1030).
- Review: flag a new kind of personal data, a new purpose, a changed time or a new receiver when the notice and its version stay the same. A new outside service that gets personal data is a receiver.

### R-PRIV-07 No job deletes other personal data today
Rule: Today no job deletes or anonymises personal data, also not after an account is deactivated. No such job is built without a decision of the product owner.
Why: A wrong job destroys data that nobody can get back.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/delete-links-catalog.integration.test.ts`: a source line of a database function with the word `delete`, `truncate`, `merge` or `drop` that is not on the exact list fails. The times stay a product and legal choice. The Derive shows each function with one of the words. Not covered: a delete in app code (`.delete(`, `deleteUser(`, `.remove(`; #2310), in a migration, a script, a scheduled database job or a hosted job; a function in a schema other than `public` and `private`; dynamic SQL that builds the word from parts; a rewrite rule (`CREATE RULE`); a changed condition of a listed delete; an UPDATE that makes the person unknown.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* '\m(delete|truncate|merge|drop)\M'`
Sources: Decision 33; Decision 374 (keep all data, state the reason in the notice and tell the users); http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 12(3): "within one month of receipt of the request"; Art. 17(3)(b): "for compliance with a legal obligation"); #1030
- The law asks for an answer to a request to erase data within one month, also when the answer is a refusal (GDPR Art. 12(3), 12(4)). A data protection adviser confirms the answer for data that is not a training record.
- Training records are a separate case: R-REC-04. For them the right to erasure does not apply while a law asks for the record (GDPR Art. 17(3)(b), Decision 33).
- Other personal data, for example: comments, flags, drafts, question states, sign-in events, network address and browser name of a consent, last sign-in time.
- A user can delete an own draft and an own comment (R-REC-01).
- Review: flag a job, a function or a script that deletes personal data or overwrites it so that the person is unknown. Not a finding: a delete that `docs/database.md` §3 permits.

### R-PRIV-08 No health data before the protection is ready
Rule: New: no table, field or upload for health data or other special data is added without the approval of the product owner. Before that, an adviser confirms the legal basis and the risk assessment. Such data gets the strictest access and event log rules and the shortest list of fields. Security work for it goes before new features.
Why: The law forbids this data by default, and a leak of it cannot be undone.
Check: new check: with the first such table, a catalogue test that it is in the private schema, that a restrictive row rule admits only active users, and that its events are in the event log (#2310).
Derive: `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name ~ '(^|_)(health|medical|birth|gender|nationality|passport)'`
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Art. 9(1): processing of "data concerning health" "shall be prohibited"; Art. 9(2); Art. 32; Art. 35(3)(b): an assessment for "processing on a large scale of special categories of data"); `CLAUDE.md` RULE 00 point 5; Decision 376 (security work for sensitive data goes before new features)
- `users.date_of_birth` is not health data.
- The design of the first such table decides if each read of the data writes an event.
- Review: judge what a field holds, not its name. A JSON key, a file, a label or a hint that asks for health data counts as a field.
- Review: flag such a field when the diff names no decision of the product owner.
