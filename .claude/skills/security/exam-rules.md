# Exam rules (R-ASSESS)

Read this file before you write or review code that serves questions, saves or grades answers, shows an answer key, or starts, ends, extends or voids an attempt. A "supervised exam" is an attempt with mode `internal_exam`, and an "exam session" is a row of `exam_sittings`. Code from before these rules: #2301, #2302.

Reviewers: a breach of a `Rule:` line is a finding. The other bullets give definitions and exemptions. A bullet that starts with "Review:" adds what to flag, what not to flag or how to search. Judge the code that the diff adds or changes. The severity is in the file of the reviewer.

### R-ASSESS-01 During an attempt, items come only from a serving function
Rule: During an attempt, student code reads items only through a serving function. Student code never reads items with a select-all, and never reads a key or explanation column. A serving function sends no answer key. It sends no explanation while the caller has a running exam in any exam mode.
Why: A student who reads the key before the answer makes the exam worthless.
Check: existing check: CHK-SEC-03 (step "Biome check (lint + format)", job `lint`, `.github/workflows/ci.yml`) runs the plugin `biome-plugins/no-question-key-read.grit`: outside `apps/web/app/app/admin/questions/` and `apps/web/lib/queries/admin-report-helpers.ts`, and test and spec files, a direct read of `questions` fails unless its column list is one plain text with permitted columns only, and a read of `questions` inside a read of another table (by table, foreign-key column or constraint) fails. Not covered: a direct read of permitted columns during an attempt, code outside `apps/web/app`, `apps/web/components` and `apps/web/lib`, a file in those three folders that is not `.ts` or `.tsx`, a query that is stored in a variable before `.select(`, a table name in a variable, a column list in a variable or with `${...}` in a read of another table, `biome-ignore`, a foreign key to `questions` with another column than `question_id` or with a constraint name of its own, and a student page that calls an admin file. A comment inside `.select(...)` that names `questions (` is reported too. Tests: `apps/web/lib/queries/question-key-read-lint.test.ts` (the plugin); `rpc-get-quiz-questions.integration.test.ts`, `rpc-get-quiz-questions-ordering.integration.test.ts`, `rpc-get-quiz-questions-diagram.integration.test.ts` in `packages/db/src/__integration__/`; `get-quiz-questions-id-oracle.spec.ts`, `rpc-vfr-rt-exam-id-oracle.spec.ts`, `rsc-vfr-rt-exam-questions-key-strip.spec.ts`, `live-exam-direct-explanation-read.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `git grep -nE "from\('questions'\)" -- apps/web/app apps/web/lib ':!*.test.*'`
Sources: https://api-security.owasp.org/editions/2023/en/0xa3-broken-object-property-level-authorization ("Keep returned data structures to the bare minimum"); https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x24-V15-Secure-Coding-and-Architecture.md (15.3.1: "only returns the required subset of fields from a data object"); Decision 336; `docs/security.md` §4
- Serving functions: `get_quiz_questions` and `get_vfr_rt_exam_questions`. `start_discovery` also serves items, with the key, under R-ASSESS-04.
- After the attempt, the student report reads question text directly. Keys and explanations come from report functions.
- The explanation columns are `explanation_text` and `explanation_image_url`. A student gets an explanation only from a serving function, or on a path of R-ASSESS-04.
- Review: flag `SELECT * FROM questions` or `.select('*')` on `questions` in student-facing code. Flag a read of a key column or an explanation column there. An `authenticated` client never selects `explanation_text` or `explanation_image_url` from `questions`.
- Review: flag a Server Action, a Route Handler or other code that returns the raw `options` JSONB with `correct: true/false` to a student-facing endpoint.
- Review: not a finding: a report query that selects `questions` on the server (for example `getQuizReport`), when both conditions are true. It removes `correct` from the options before it returns them to the client. It confirms that the attempt ended (`ended_at IS NOT NULL`) before it reads question data. Flag the query if one condition is missing.
- Review: outside an attempt too, flag a new function that returns question items to a student and is neither a serving function nor a path of R-ASSESS-04.

### R-ASSESS-02 Answer keys stay in closed columns
Rule: An answer key is stored only in a key column that signed-in users cannot read. Stored answer options never hold a key. Admins read keys for editing only through the authoring function. Protections of the same value change together; none is weakened alone.
Why: One open column or one weak strip step gives away every answer.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/question-key-columns-catalog.integration.test.ts`: no client role has the right to read a key column of the table, and a new column of `questions` fails until a person puts it on one of two lists. Not covered by it: a view or a function that returns a key column (R-ASSESS-04), that stored options hold no key (the trigger test below), and that protections of the same value change together. Tests: `rpc-diagram-config-column-revoke.integration.test.ts`, `trigger-sanitize-question-options.integration.test.ts`, `rpc-vfr-rt-mig125-delimiter-guard.integration.test.ts`, `rpc-get-question-authoring-fields.integration.test.ts` in `packages/db/src/__integration__/`; `rpc-correct-option-id-isolation.spec.ts`, `diagram-config-check-bypass.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT attname FROM pg_attribute WHERE attrelid = 'public.questions'::regclass AND attnum > 0 AND NOT attisdropped AND NOT has_column_privilege('authenticated', 'public.questions', attname, 'SELECT')`
Sources: https://www.postgresql.org/docs/current/sql-grant.html ("the table-level grant is unaffected by a column-level operation"); https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x17-V8-Authorization.md (8.2.3: "field-level access is restricted to consumers with explicit permissions to specific fields"); Decision 41; `docs/security.md` §4
- Do not grant SELECT on the whole `questions` table: a table grant opens every key column.
- The authoring function is `get_question_authoring_fields`.
- A key column holds the correct answer, or lets a reader work it out. Example: the stored order of `ordering_items` is the key. The Derive lists the closed columns.
- Example of a pair: the check of the gap text in a dialog template, and the step that strips the gap text at delivery.

### R-ASSESS-03 Order and ids do not show the key
Rule: Delivery shuffles answer options, ordering items and diagram labels in a fair random order. It never draws again because the result equals the stored order. The id of an ordering item or a diagram label comes from its text, never from its position. Test data follows the same rule.
Why: An order that is never the stored order removes one wrong answer. A position in an id is the answer itself.
Check: not mechanisable: a new item type needs a person to say what its key is. Tests: `rpc-get-quiz-questions-ordering.integration.test.ts`, `rpc-get-quiz-questions-diagram.integration.test.ts`, `check-constraint-diagram-config.integration.test.ts` in `packages/db/src/__integration__/`; `ordering-item-derived-ids.spec.ts` in `apps/web/e2e/redteam/`. The ordering test proves the shape only, not that the shuffle is fair.
Derive: `SELECT proname FROM pg_proc WHERE prosrc ~ 'ORDER BY random\(\)'`
Sources: Decision 106; `docs/security.md` §4 (options, ordering items, diagram labels); https://www.postgresql.org/docs/current/functions-math.html (`random()` is "not suitable for cryptographic applications"; here it only shuffles)
- Study mode sends the options in stored order, because it shows the answer at once.
- The id of a diagram zone comes from the image and the place of the zone. It does not show which label is correct.
- Review: an ordering delivery is a uniform `ORDER BY random()` shuffle. Flag any other form.
- Review: flag an `ordering` item id that is not equal to `ordering_item_id(text)`, test data included (#1045).
- Review: flag a `diagram_label` label id that is not equal to `'l1' || substr(ordering_item_id(text), 3)`, test data included. Flag a zone id that is not equal to the `deriveZoneId` derivation, test data included. An id written by hand can encode the key (#1215).

### R-ASSESS-04 An answer key reaches a student by three paths
Rule: A student gets an answer key by three paths: own ended attempt, practice feedback, or a study mode that shows answers. Practice feedback works only in practice modes. It needs the caller's own open attempt and an item of its frozen item set. Each path keeps every guard of its function family (R-FN-04).
Why: Each extra path is a new way to read the answers of an exam.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/answer-key-functions-catalog.integration.test.ts`: a function that a client can run and that names a key column, `_answer_feedback` or a grading helper fails when it is not on the known list. The reviewer compares a new line on the list with the Rule. Not covered: that a listed function keeps its guards (the tests below), a function that reads the whole row (`SELECT *`, `to_jsonb(q)`, `SETOF questions`), a function that reads through a view or builds dynamic SQL, a key or a score that it gets from a function without one of these names, including a function in the `private` schema, and a value that shows the key and comes from a table, such as `is_correct`. Tests: `rpc-check-answer.integration.test.ts`, `rpc-check-non-mc-answer.integration.test.ts`, `rpc-get-restored-feedback.integration.test.ts`, `rpc-report-answer-keys.integration.test.ts`, `rpc-voided-attempt-report-keys.integration.test.ts` in `packages/db/src/__integration__/`; `check-answer-rpc-sole-guard.spec.ts`, `rpc-report-answer-keys.spec.ts`, `rpc-get-restored-feedback.spec.ts`, `rpc-start-discovery-exam-modes.spec.ts`, `rpc-voided-finished-attempt-report-keys.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', oid, 'EXECUTE') AND COALESCE(pg_get_function_sqlbody(oid), prosrc) ~* 'correct_option_id|canonical_answer|accepted_synonyms|dialog_template|blanks_config|ordering_items|diagram_config|_answer_feedback|_grade_|_score_graded_session|_part_scores|answer_matches'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html ("Deny by Default"); Decision 134; `docs/security.md` §4 (report functions, study mode)
- Own ended attempt: `finish_quiz_session` (result), `get_report_correct_options`, `get_report_answer_keys`, `get_report_explanations`, `get_vfr_rt_exam_results`, `complete_overdue_exam_session` (score). A report gives the key as a separate value, never inside the answer options.
- Voided attempt: `finish_quiz_session` and the three `get_report_*` functions of the own ended attempt give no key rows (R-ASSESS-08). `get_vfr_rt_exam_results` needs no such check: only an `internal_exam` attempt can be voided.
- Practice feedback: `check_quiz_answer`, `check_non_mc_answer`, `get_restored_feedback` (answered items only). Practice modes: `smart_review`, `quick_quiz`.
- Study mode: `start_discovery`. It refuses while another attempt is open. It gives only live, active multiple-choice items of the caller's organisation. A new mode that shows answers needs the approval of the product owner.
- A value that tells a student if an answer is correct shows the key too. Examples: `is_correct`, a score before the end, a statistic of the answers of other students. The student's own graded answers of a voided attempt are closed.
- The Derive also finds functions that are no path for a student. The serving functions of R-ASSESS-01 read key columns but send no key. The authoring function and the staff report readers serve staff (R-ASSESS-02, R-ASSESS-14).
- Review: the app reads a report key on the server only. Flag a read in the browser.
- Review: own ended attempt: check `finish_quiz_session`, `get_report_correct_options`, `get_report_answer_keys`, `get_report_explanations` and `get_vfr_rt_exam_results`. Each needs the own attempt, `ended_at IS NOT NULL` and the `live_exam_in_progress` raise for an ended attempt. Each except `get_vfr_rt_exam_results` returns no key rows for a voided attempt. `finish_quiz_session` can end the attempt itself. The key is a separate value, never inside `options`. Flag a missing condition.
- Review: practice feedback: the function refuses exam modes (`unsupported_session_mode`). It reads only the caller's own open session (`student_id` and `ended_at IS NULL`) and only questions in the frozen `config.question_ids`. `get_restored_feedback` reads only own answered progress rows. Flag a missing condition.
- Review: study mode: `start_discovery` raises `another_session_active` for any other open attempt. It filters `deleted_at IS NULL AND status = 'active'` and multiple-choice items, and joins the own organisation explicitly. It never uses `SELECT *` or the raw `options` JSONB. Flag a missing condition.
- Review: search: for a new or widened function that returns keys or grading data (`correct_option_id`, `is_correct`, graded results) to a student, do not stop at its own guards. List every other function and session type that reads the same question pool. Verify that a student cannot combine the function with data that the client sees, for example `q.id` in the exam runner, to get answers during an exam.
- Review: if an exam session type shares the pool, the function needs a guard that denies by default: `mode NOT IN (<practice modes>) AND ended_at IS NULL AND deleted_at IS NULL` raises, as in `check_quiz_answer` (mig 117). Exception: a report of the caller's own ended attempt closes only during a running supervised exam (R-ASSESS-05, Decision 336).

### R-ASSESS-05 A running supervised exam closes the rest of the app
Rule: While a candidate has a running supervised exam, no other part of the app gives item content or answer data. One database function decides "running" and is never copied. A new table that holds answers gets the same restrictive row rule.
Why: Old reports and practice use the same questions as the exam.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/live-exam-closure-catalog.serial.integration.test.ts`: a relation that a client can read, a readable column of an open relation, or a function that a client can run fails when it is not on the known lists, and so does a closed table whose rule changed. For each function with the owner's rights that does not call the closure, the names of answer data in its body are an exact list too. The reviewer compares a new line with the Rule. Not covered: that a function on the list really closes or gives no answer data (the tests below); a listed function whose body changes and names the same words as before (it can start to give the data that it reads); a listed function that gives item content, or answer data without one of these words; another change of a function that calls the closure or runs with the caller's rights; a staff function whose guard is lost (#2292); a changed row rule of an open relation (`packages/db/src/__integration__/row-rules-catalog.serial.integration.test.ts` holds each rule); stored files; reads in app code, with the service role included, and the refusals there that use `get_live_internal_exam` (their unit tests and specs). Tests: `live-exam-closure-catalog.serial.integration.test.ts`, `rpc-live-internal-exam-guards.integration.test.ts`, `rls-live-internal-exam-history.integration.test.ts` in `packages/db/src/__integration__/`; `live-exam-history-closure.spec.ts`, `live-exam-discovery-history-oracle.spec.ts` in `apps/web/e2e/redteam/`.
Derive: tables: `SELECT tablename FROM pg_policies WHERE policyname LIKE '%not_live_internal_exam'`; functions: `SELECT p.oid::regprocedure FROM pg_proc p WHERE COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~ 'private\.live_exam_mode\('`
Sources: Decisions 336 and 338; `docs/security.md` §4 "Live-Exam Read Closure"
- The function is `private.live_exam_mode()`. The error word is `live_exam_in_progress`; `start_discovery` uses `another_session_active`.
- `get_quiz_progress` does not raise this word. It gives an empty answer list for an attempt that is not open. The answers of the running exam itself stay readable.
- Staff reads of other people's attempts stay open.
- A new table with a student's own history, for example progress or comments on questions, counts as a table that holds answers.
- The rule covers supervised exams (mode `internal_exam`). During a mock exam or a VFR RT exam only the explanations in the serving function close (R-ASSESS-01, Decision 336).
- Review: flag a new or changed student reader of old answers, reports or explanations (`get_report_*`, `get_vfr_rt_exam_results`, `finish_quiz_session` on an ended attempt) without the `live_exam_in_progress` raise. It raises while `private.live_exam_mode() = 'internal_exam'`, after the ownership and ended guard. `get_vfr_rt_exam_questions` raises after the ownership check. `get_quiz_questions` does not raise: it returns only the ids of the running attempt. `start_discovery` raises before the draw.
- Review: flag a new table that holds answers or a student's own history without a RESTRICTIVE SELECT policy on `(select private.live_exam_mode()) IS DISTINCT FROM 'internal_exam'`. The policy of `questions` is `questions_select_not_live_internal_exam`.

### R-ASSESS-06 One open attempt per student
Rule: A student has at most one open attempt across all modes. A unique index enforces it. Each start function also checks first and turns the unique error into the family error word. It first discards the student's own open study attempt.
Why: Two open attempts let a student read answers in one and use them in the other.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/one-open-attempt-catalog.integration.test.ts`: the unique index stands as the rule says, and a function that inserts an attempt fails when its text has no look at the open attempts with the family error word before the insert, or no handler in the form `WHEN unique_violation THEN … RAISE EXCEPTION 'another_session_active'` around the insert, or when its name is not on the known list. Not covered: that the two parts of a new function work (its own tests), such as the direction of the condition, the look at `student_id` and `deleted_at`, or the discard of the own open study attempt, an insert through dynamic SQL, nested block comments, a backslash before an apostrophe in an `E''` string, an apostrophe, `--` or `/*` in a quoted name or in a dollar-quoted text, and a second insert in the same function. A handler in an outer block, or with a `CASE WHEN` before the RAISE, counts as missing. Tests: `rpc-single-active-session.integration.test.ts`, `rpc-single-active-cross-mode.integration.test.ts` in `packages/db/src/__integration__/`; `single-active-session.spec.ts`, `session-race-condition.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace::regnamespace::text !~ '^(pg_|information_schema)' AND COALESCE(pg_get_function_sqlbody(p.oid), p.prosrc) ~* 'insert\s+into\s+("?public"?\.)?"?quiz_sessions\M'` (the start functions; the test reads the two parts)
Sources: Decision 49; https://www.postgresql.org/docs/current/indexes-partial.html ("This enforces uniqueness among the rows that satisfy the index predicate"); `docs/security.md` §11d
- Open = not ended and not deleted. A saved quiz is deleted with a save mark, so it is not open.
- The index is `uq_one_active_session_per_student`. The family error word is `another_session_active`.
- For an open attempt of the same subject and mode, a start function may raise its own error word or give that attempt back.
- `start_discovery` leaves the own study attempt out of its check and discards it before the insert. A practice or study start that finds no items creates no attempt and needs no check of this rule.
- An insert that sets `ended_at` (a backfill or an already ended row) makes no open attempt, so this rule does not apply to it.
- Review: flag a new or changed function that inserts an active `quiz_sessions` row (`ended_at IS NULL`, any mode) and lacks one of two parts. Part 1 is a check that raises `another_session_active` when another active session (`ended_at IS NULL AND deleted_at IS NULL`) exists. Part 2 is an `EXCEPTION WHEN unique_violation` handler that maps the index `uq_one_active_session_per_student` (mig 136) to `another_session_active`. The index stops two starts at the same time. Model: `start_exam_session` in the `*_single_active_guard` migrations.
- Review: flag a start function that does not soft-delete the caller's own abandoned `discovery` row before the check. That row would block the next start of the student.

### R-ASSESS-07 A student changes an attempt only through functions
Rule: A student creates no attempt directly. The only field that a student can change directly is the discard mark of an own open attempt that is not supervised or VFR RT. Only database functions write scores, end state, timing and the frozen setup.
Why: A student who can write the row can write the result.
Check: existing check: CHK-DB-11 (step "Verify anon/authenticated table and function privileges match least-privilege grants", job `migration-test`, `.github/workflows/e2e.yml`) fails when signed-in users can insert into or delete from `quiz_sessions`. CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/attempt-columns-catalog.integration.test.ts`: the columns that a client can write, and the trigger that freezes them. Not covered: the body of the trigger function (`quiz-session-config-injection.spec.ts` proves each column); the other three row triggers beyond their names; the rows that the UPDATE rule permits (`row-rules-catalog.serial.integration.test.ts` pins `students_update_sessions`). Tests: `apps/web/app/app/quiz/actions/discard-mode-parity.integration.test.ts`; `quiz-session-direct-insert.spec.ts`, `quiz-session-score-forgery.spec.ts`, `quiz-session-config-injection.spec.ts`, `quiz-session-extra-seconds-forgery.spec.ts`, `student-direct-soft-delete-exam-session.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT attname FROM pg_attribute WHERE attrelid = 'public.quiz_sessions'::regclass AND attnum > 0 AND NOT attisdropped AND has_column_privilege('authenticated', 'public.quiz_sessions', attname, 'UPDATE')`
Sources: https://api-security.owasp.org/editions/2023/en/0xa3-broken-object-property-level-authorization ("Allow changes only to the object's properties that should be updated by the client"); `docs/database.md` §1 (column-level immutability)
- The discard mark is `deleted_at`. A mock exam can be discarded.
- The trigger `trg_quiz_sessions_immutable_columns` freezes the other columns of the Derive.
- Review: flag a client INSERT or DELETE right on `quiz_sessions`, and a client UPDATE right on a further column.
- Review: flag a column taken out of `trg_quiz_sessions_immutable_columns`.
- Review: flag code that restarts or reopens an attempt.
- Review: not a finding: `resume_saved_quiz`, which opens a saved quiz again.

### R-ASSESS-08 A void gives no result and stays in the record
Rule: Only the named staff functions void an attempt. A void gives no result. Progress and statistics leave a voided attempt out; the record and the data export keep it. An admin can void a finished attempt only as misconduct.
Why: A void must be fair to the candidate and visible to an inspector.
Check: not mechanisable: a new statistic needs a person to route it through the counted view. Tests: `counted-responses-readers.integration.test.ts`, `rpc-void-internal-exam-code-voids-attempt.integration.test.ts`, `rpc-end-internal-attempt.integration.test.ts`, `rpc-end-finished-attempt-misconduct.integration.test.ts` in `packages/db/src/__integration__/`; `apps/web/lib/queries/counted-responses-sites.test.ts`; `quiz-session-self-void.spec.ts`, `void-attempt-student-post-void-tamper.spec.ts`, `exam-end-reason-report-idor.spec.ts`, `exam-sitting-declaration-version-forgery.spec.ts`, `server-action-toggle-flag-internal-exam.spec.ts` in `apps/web/e2e/redteam/`.
Derive: writers of a void: `SELECT proname FROM pg_proc WHERE prosrc ~* 'UPDATE (public\.)?quiz_sessions' AND prosrc ~ 'voided_at\s*=\s*now'`; readers of the counted view: `SELECT proname FROM pg_proc WHERE prosrc ~ 'counted_student_responses'`
Sources: Decisions 271 (no result), 286 (end a running attempt), 288 (reason in the own export), 289 to 291 (counted view), 292 (misconduct), 293 (who ended it)
- Writers of the void: `end_internal_attempt`, `end_finished_attempt_misconduct`, `void_internal_exam_code`. The last one refuses a finished attempt. A finished attempt can be voided only if it started from an exam session (Decision 292).
- An attempt that ended for misconduct still has an attempt number (Decisions 286, 292).
- Evidence fields have no client write right. The end reason, its text and its actor come from the two end functions. The declaration comes from `start_internal_exam_session`.
- The free-text reason reaches the candidate only in the own record and the own data export.
- A candidate cannot flag an item during a running supervised exam (Decision 37).
- Review: flag a client write, or a grant for one, on `end_reason`, `end_reason_text`, `end_actor`, `declaration_version` or `declaration_accepted_at`. The only writers of the end reason are `end_internal_attempt` and `end_finished_attempt_misconduct` (admin only, finished attempts).
- Review: in `end_internal_attempt`, after `private.session_deadline`, a `technical` end is refused for everyone. `misconduct` is accepted only for `staff_role = 'admin'`. Flag any relaxation.
- Review: flag a student-facing read (function or route) that returns `end_reason_text`. Not a finding: the student's own `quiz_sessions` row under RLS, and the own data export. `list_my_internal_exam_history` returns only the `end_reason` category and `end_actor`.

### R-ASSESS-09 The server owns the deadline
Rule: The server sets the deadline from the start, the limit, the extension and a fixed grace. One database function gives it, and the app has one copy. Only an admin or that exam session's invigilator extends a running supervised attempt, in fixed steps up to a cap. New: a timer or an automatic submit never waits for a save. The server refuses an answer that arrives after the deadline, grace included.
Why: A clock in the browser belongs to the candidate. Equal time is fair to all.
Check: not mechanisable: a deadline that a query calculates inline has no fixed form. Tests: `deadline-sites.integration.test.ts`, `deadline-sites-start.integration.test.ts`, `rpc-extend-internal-attempt.integration.test.ts` in `packages/db/src/__integration__/`; `apps/web/lib/session-deadline.test.ts`; `exam-extend-attempt.spec.ts`, `quiz-session-extra-seconds-forgery.spec.ts` in `apps/web/e2e/redteam/`. No test covers the sentence marked "New" (#2220).
Derive: database: `SELECT oid::regprocedure FROM pg_proc WHERE prosrc ~ 'session_deadline\('`; app: `git grep -n "SESSION_GRACE_SECONDS = " -- apps/web`
Sources: https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x11-V2-Validation-and-Business-Logic.md (2.2.2: client-side validation "must not be relied upon as a security control"; 2.3.2: "business logic limits are implemented per the application's documentation"); Decision 302; Decision 370 (a timer or an automatic submit never waits for a save); `docs/security.md` §11
- The database function is `private.session_deadline`. The app copy is `apps/web/lib/session-deadline.ts`.
- Values: grace 30 seconds; extension 5, 10 or 15 minutes; cap 30 minutes in total; a reason of 1 to 500 characters.
- An extension must come before the time is over. It gets no grace, so `extend_internal_attempt` compares the time itself (Decision 302). It also works after the exam session is closed.
- The limit comes from the exam setup, or from the start function for VFR RT. It never comes from the caller.
- After the deadline the server grades the saved answers.
- Review: flag server code that accepts an answer after the deadline.
- Code from before this rule: #1945, #2163, #2220.
- Review: not a finding: a deadline calculation that the base version of the function already has, except in a finish or answer deadline of an `internal_exam`.
- Review: the finish or answer deadline of an `internal_exam` in SQL is `private.session_deadline(started_at, time_limit_seconds, extra_seconds)`. Flag one that omits `extra_seconds` or the 30 s grace, or writes `started_at + time_limit_seconds` inline.
- Review: not a finding: `extend_internal_attempt` compares `started_at + (time_limit_seconds + extra_seconds)` inline without grace (Decision 302). Its app gate does the same: `extendDeadlineMs` in `apps/web/app/app/invigilation/_utils/notes.ts` uses `effectiveLimitSeconds`.
- Review: only `extend_internal_attempt` writes `extra_seconds`: steps of 300, 600 or 900, total at most 1800, running attempts only. Flag another writer, a missing guard, and an INSERT or UPDATE grant on `extra_seconds` for `authenticated`.
- Review: app deadlines read the stored `extra_seconds` through `apps/web/lib/session-deadline.ts`: the countdown, `isExamOverdue` through `isSessionOverdue`, the session loader and the session-status poll (Decision 301). Flag an app deadline of an `internal_exam` built from `time_limit_seconds` alone.
- Review: flag a grant of EXECUTE on `private.session_deadline` to PUBLIC, `anon` or `authenticated`.
- Review: not a finding: a timer or an automatic submit that the diff does not touch (#2220).
- Review: admins and the actor read the reason text of the event `internal_exam.time_extended`. The invigilator of the exam session reads it after the attempt ends, through `list_invigilation_report_extensions`. Flag a student-facing read, or a copy of the text to a place that a candidate sees (Decision 302).

### R-ASSESS-10 Entry codes are one-use and private
Rule: An entry code starts one attempt, by a conditional update, and has a fixed life. Only an admin or that exam session's invigilator reads it in the app. No student read and no issue result contains it. Only database functions write codes.
Why: A code that is shared or used twice lets the wrong person sit the exam.
Check: not mechanisable: a function can return the code under any column name. Tests: `rpc-start-internal-exam-session-sitting.integration.test.ts`, `rpc-issue-sitting-exam-codes.integration.test.ts`, `private-insert-internal-exam-code.integration.test.ts` in `packages/db/src/__integration__/`; `rpc-internal-exam-codes.spec.ts`, `invigilation-roster-code-reach.spec.ts` in `apps/web/e2e/redteam/`.
Derive: writers: `SELECT proname FROM pg_proc WHERE prosrc ~* '(UPDATE|INSERT INTO) (public\.)?internal_exam_codes'`; row rules: `SELECT policyname, cmd FROM pg_policies WHERE tablename = 'internal_exam_codes'`
Sources: Decisions 37 (one use, plain text), 243 (life), 254 and 255 (issue results, students), 337 (who sees the code); https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x15-V6-Authentication.md (for comparison, 6.5.1: "only successfully usable once")
- Life: to the end of the UTC day of the exam session. An old code without an exam session: 24 hours.
- The two rosters show a code only while it is not voided, and is used or not expired. The codes list of an admin shows every code of the organisation.
- A start needs all of these: the code of this candidate, an open exam session on its day, an admitted candidate and the correct declaration version. The candidate has not passed the subject.
- An old code without an exam session is exempt from the exam session, the admission, the declaration version (it accepts NULL) and the passed-subject check. All other checks of a start apply.
- The code reaches the candidate by e-mail, by print or from the invigilator.
- Codes are stored as plain text because staff must show them again (Decision 37).
- A code comes from a cryptographic random source (`extensions.gen_random_bytes`), never from `random()`.
- Review: flag `internal_exam_codes.code` also in a preview result and in the metadata of an event (R-LOG-01).
- Review: an admin read may return the code, for example `list_exam_sitting_roster`. `list_invigilation_roster` may return it to an admin or to the assigned invigilator, nothing wider. Flag a code that reaches the browser of anyone else.
- Review: `start_internal_exam_session` refuses a code of an exam session unless its entry is admitted (`not_admitted`). It needs a `p_declaration_version` that matches the mode of the exam session: NULL gives `declaration_required`, a wrong one gives `invalid_declaration_version`. Flag a start that skips one of these conditions.

### R-ASSESS-11 One lock order and one check order
Rule: A writer that takes several locks takes them in this order: exam session, entry, code. An exam-session function checks in this order: sign-in, role, live user, input, scope, record state under the lock. A staff write calls the family guard first (R-FN-04).
Why: Two writers with different lock orders can block each other. A fixed check order gives the same refusal each time.
Check: not mechanisable: the order of locks and checks needs a reader. Tests: `exam-sittings-concurrency.integration.test.ts`, `exam-sittings-entries-concurrency.integration.test.ts`, `rpc-start-internal-exam-session-guard-order.integration.test.ts` in `packages/db/src/__integration__/`; `exam-sitting-redeem-close-race.spec.ts`, `exam-sitting-redeem-remove-race.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT oid::regprocedure FROM pg_proc WHERE prosrc ~ 'sitting_lock\(|lock_open_sitting\(|sitting_invigilator_check\(|sitting_staff_guard\(|sitting_admin_guard\('`
Sources: https://www.postgresql.org/docs/current/explicit-locking.html ("acquire locks on multiple objects in a consistent order"); Decision 257; `docs/database.md` §4 (check order of each function); `docs/security.md` §11b
- A start function checks sign-in, live user and enrolment before it reads the subject. The supervised start checks the code before the enrolment.
- `start_quiz_session` checks the mode before the live user, so that the error does not show if an account is active.
- The start of a supervised exam checks "already passed" after the check for an open attempt.
- An older function gets this check order when it is next edited.
- `void_internal_exam_code` takes no lock on the exam session. It locks the code, then the attempt.
- Review: flag a writer for an exam session that touches `internal_exam_codes` and does not first lock the `exam_sittings` row. The lock is `private.sitting_lock()` with FOR UPDATE.
- Review: the lock is FOR SHARE in `start_internal_exam_session` (inline) and, through `private.lock_open_sitting`, in `extend_internal_attempt`, `end_internal_attempt`, `end_finished_attempt_misconduct` and the note and incident writers. Flag any other lock mode.
- Review: `start_internal_exam_session` locks `exam_sittings` FOR SHARE, then `exam_sitting_entries` FOR SHARE, then `internal_exam_codes` FOR UPDATE. Flag any other order.
- Review: flag a start with a code of an exam session that checks `already_passed` (`private.sitting_pass_gate`) before the `active_session_exists` guard.
- Review: `end_internal_attempt`, `extend_internal_attempt` and the note and incident writers call `private.sitting_staff_guard()` first. Writers for one attempt (end, extend, notes) then find it through `private.invigilated_attempt`. Incident writers check the exam session through `private.sitting_invigilator_check`. Flag a writer that does not.

### R-ASSESS-12 One live exam setup per subject
Rule: Each organisation has at most one live exam setup for a subject. A deleted setup is never made live again; the setup function makes a new one. A setup that a scheduled or open exam session uses cannot be disabled, deleted or moved.
Why: A planned exam must not lose its setup.
Check: not mechanisable: the index and the triggers enforce it; only a test proves the refusal. Tests: `exam-config-sitting-block.integration.test.ts` in `packages/db/src/__integration__/`; `exam-config-reactivation-guard.spec.ts`, `exam-config-sitting-block-subject-move.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.exam_configs'::regclass AND NOT tgisinternal`
Sources: Decision 247 (setup in use); `docs/security.md` §11 (deleted setup); https://www.postgresql.org/docs/current/indexes-partial.html ("This enforces uniqueness among the rows that satisfy the index predicate")
- The setup function is `upsert_exam_config`. The triggers are `trg_block_exam_config_reactivation` and `trg_exam_config_sitting_block`.
- The block ends when the UTC day of the exam session ends.
- An admin can still change the numbers of a setup in use. A started attempt keeps the numbers of its start.

### R-ASSESS-13 Grade against the frozen item set and keep saved answers
Rule: Grading uses the item set that the start froze, so an item deleted later is still scored. An overdue attempt is graded from its saved answers. A finish call on an ended attempt returns the stored result. The tolerance for typed answers changes only by a decision, in all graders together.
Why: A candidate must not lose marks because of an editor, a network or a late click.
Check: not mechanisable: "same tolerance in all graders" is behaviour. Tests: `rpc-finish-quiz-session-soft-deletes.integration.test.ts`, `rpc-finish-quiz-session-expiry.integration.test.ts`, `rpc-overdue-grades-progress.integration.test.ts`, `rpc-settle-overdue-internal-attempts.integration.test.ts`, `grading-properties.integration.test.ts`, `rpc-check-non-mc-answer.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `SELECT oid::regprocedure FROM pg_proc WHERE prosrc ~ 'answer_matches\(|normalize_answer\('`
Sources: Decisions 43 (frozen item set), 56 (tolerance), 117 (saved answers, overdue), 224 (pass mark of VFR RT), 304 (overdue attempts); `docs/database.md` §3 "Scoring Soft-Deleted Questions"
- Tolerance: a word with a digit must be exact. A typed word may have one edit when the matching word of the correct answer has 5 or more characters. The length of the typed word does not count. A swap of two neighbours is one edit. One answer may have two edits in total. The number of words must match. A word of more than 255 characters must be exact.
- If the frozen item set cannot be read, the overdue attempt gets score 0 with the reason `overdue_config_unusable`. The overdue function refuses while the attempt is inside its grace.
- The frozen item set is `config.question_ids` of the attempt. In an exam mode the start function draws it; the caller does not send it.
- Pass marks: VFR RT 75 % in each part, in 30 minutes (Decisions 43, 224). Other exams: the exam setup of the organisation. There is no limit on attempts, but a code of an exam session cannot start a passed subject again.

### R-ASSESS-14 Staff scope of an exam session
Rule: Only an admin of the organisation or that exam session's invigilator acts on it. Contact details are for admins only. Staff cannot close an exam session while attempts run. Staff readers of a report share one guard, and only one of them returns answer keys.
Why: An instructor who is not in the room has no reason to see or change that exam.
Check: not mechanisable: scope is different for each function. Tests: `rpc-invigilation-staff-reads.integration.test.ts`, `rpc-invigilation-staff-start-close.integration.test.ts` in `packages/db/src/__integration__/`; `invigilation-attempt-report-scope.spec.ts`, `invigilation-roster-admin-only-details.spec.ts`, `exam-sitting-close-guard.spec.ts`, `rpc-admin-report-answer-keys-idor.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT oid::regprocedure FROM pg_proc WHERE prosrc ~ 'invigilation_report_guard\('`
Sources: https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x17-V8-Authorization.md (8.2.1: "function-level access is restricted to consumers with explicit permissions"); Decisions 299 and 337 (contact details), 300 (report), 339 (close)
- Admission needs an open exam session. Notes and incidents need an open or closed one.
- The automatic close at the end of the day does not wait for running attempts (Decision 339).
- Staff read a report only after the attempt ended. For a voided attempt only the score fields are empty (Decision 300).
- The shared guard is `private.invigilation_report_guard`. The reader with keys is `get_invigilation_report_answer_keys`. The admin report outside exam sessions has its own two key readers.
- Review: not a finding: the candidate's own start.
- Review: check `get_invigilation_report_session`, `list_invigilation_report_answers`, `list_invigilation_report_questions`, `get_invigilation_report_answer_keys` and `list_invigilation_report_extensions`. Each calls `private.invigilation_report_guard`: `sitting_staff_guard`, `invigilated_attempt`, then `ended_at IS NOT NULL AND deleted_at IS NULL`. Flag a staff report reader without this guard, a second reader that returns keys, and a voided attempt that empties more than the score fields.

### R-ASSESS-15 Answers change only in an own open attempt
Rule: An action on an attempt checks in this order: owner, open and not deleted, item in the frozen item set. It tests that a stored list is an array before it searches the list. A late or repeated save never replaces a newer answer. After the end, answers are append-only.
Why: A changed answer after the end is a false exam record.
Check: not mechanisable: a new save path needs a person to compare it with the family. Tests: `rpc-quiz-progress-guards.integration.test.ts`, `rpc-save-quiz-answer-sequence.integration.test.ts` in `packages/db/src/__integration__/`; `rpc-save-quiz-answer-sequence.spec.ts`, `rpc-quiz-progress-late-resend.spec.ts`, `exam-end-attempt-post-end.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `SELECT oid::regprocedure FROM pg_proc WHERE prosrc ~ '_lock_session_for_progress\('`
Sources: Decisions 26 (checks) and 345 (save number); `docs/security.md` §11a; https://raw.githubusercontent.com/OWASP/ASVS/v5.0.0/5.0/en/0x24-V15-Secure-Coding-and-Architecture.md (15.4.2: checks and actions "are performed as a single atomic operation")
- The rows of an ended attempt: R-REC-03, `.claude/skills/supabase-rls/record-rules.md`.
- A finish of an ended attempt gives the stored result (R-ASSESS-13). A saved quiz has its own functions; they check the owner and the save mark.
- The database function makes these checks. A server action that calls it does not repeat them.
- In SQL the array test is `jsonb_typeof(…) = 'array'`; in the app it is `Array.isArray()`.
- Decision 345 accepts three limits: a save without a number (until #2212), two pages before one has claimed the attempt, and a page that claims the attempt again.
