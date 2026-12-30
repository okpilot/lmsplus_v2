## 7. Testing Rules
Database behaviour rules for migrations: `.claude/skills/supabase-rls/SKILL.md`. Tests of hooks and guards: [guard-tests.md](guard-tests.md).
The rules apply to new and changed tests. Older tests are backlog (#2282).

### R-TEST-01 A test fails when the thing it protects breaks
Rule: A new or changed test is shown to fail when the behaviour it protects is broken: by the failing run before the change, or by a mutation. A line that runs in a test is not proof. When two guards protect the same thing, each has a test that fails without it. A refusal test has exactly one wrong thing in it.
Why: A test that cannot fail reports safety that does not exist.
Check: existing check: CHK-TEST-02 (`check-weak-assertions`; its baseline only shrinks). `expect.requireAssertions` is on in the four Vitest configs. Stryker reports on changed lines that `.github/scripts/mutation-ranges.mjs` selects and does not block (Decision 317). No check covers database functions.
Derive: none
Sources: https://google.github.io/eng-practices/review/reviewer/looking-for.html; https://testing.googleblog.com/2021/04/mutation-testing.html; ISO/IEC/IEEE 29119-4:2021 § 5.1 (one invalid value for each test)
- A fallback (`COALESCE`, default) can give the expected value too: use a value that differs from the fallback.

### R-TEST-02 A test checks what happens, not how the code is written
Rule: A test calls the code as its user does and checks that the result is correct. It never matches the text of the code, except for a listed reason (permissions, search path). A test name says what happens, without names of functions, props, hooks, DOM events or state variables.
Why: A test of the text breaks on a harmless change and misses a real one.
Check: not mechanisable: only a reader can judge a name.
Derive: `grep -rlE "prosrc|pg_get_functiondef|routine_definition" --include=*.test.ts --include=*.spec.ts apps packages`
Sources: https://abseil.io/resources/swe-book/html/ch12.html; https://playwright.dev/docs/best-practices
- Good: `shows an error message when the student ID is already registered`. Bad: `calls setError when createStudent rejects`.
- Exception: a public callback, a public SDK method or a database function may be named when it is what the test checks: `calls onClick when the button is clicked`.
- `render()` flushes effects, so the state before hydration cannot be tested in jsdom.

### R-TEST-03 A refusal test first proves that there is something to protect
Rule: A test that data is hidden, a change is refused or a value stays the same first shows that the data exists and that a permitted user can read or change it. Each kind of caller that may not do it has a test: other user, other role, other school, deactivated account, not signed in. A table of callers is allowed.
Why: An empty list also looks like a refusal.
Check: new check: a census of refusals for each database function (#2282). Today `definer-caller-refusal.integration.test.ts` calls each user-callable SECURITY DEFINER function with no sign-in and as a deactivated user.
Derive: none
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Testing_Automation_Cheat_Sheet.html; https://supabase.com/docs/guides/local-development/testing/overview. That the data exists first: rule of this repo.
- No `.every()` or `.some()` on a list that may be empty. Read a value that must not change before and after.
- When RLS already hides the row, test the filter of the helper with the service role.
- Count from the side of both users. A DISTINCT total can hide a second row.

### R-TEST-04 Use the real thing; fake only what is outside
Rule: A test uses the real code. Database behaviour is tested on the real local database. A test fakes only: a part outside our system, the clock, randomness, a failure that the real part cannot produce on demand, and, in a unit test, the database call. A fake returns what the real part really returns. The test checks the result. Where a call to the outside is the result (a page change, an e-mail), it checks what was sent.
Why: A fake behaves as we think, not as the real part does.
Check: not mechanisable: only a reader can judge what is outside.
Derive: none
Sources: https://abseil.io/resources/swe-book/html/ch13.html; https://martinfowler.com/articles/nonDeterminism.html
- A page change checks the address: `toHaveBeenCalledWith('/app/…')`. `router.back()` has none.

### R-TEST-05 Each test stands alone
Rule: A test makes its own data, or restores the shared data it changes, also after a failure. It passes alone, in any order and on any day.
Why: A test that depends on another one fails for the wrong reason.
Check: existing check: CHK-TEST-01 (cleanup in integration and E2E tests).
Derive: none
Sources: https://playwright.dev/docs/browser-contexts; https://martinfowler.com/articles/nonDeterminism.html
- Hermeticity (E2E): test rows carry a marker constant from a shared helper; one `afterEach` or `afterAll` calls the cleanup helper; the helper has a unit test for each error path.
- E2E: soft-delete the rows, except where `docs/database.md` §3 allows a hard delete. Limits of a clean-up: R-REC-05, `.claude/skills/supabase-rls/record-rules.md`.
- Dependent cleanup steps: a step that needs an earlier one runs only when that one worked; errors are collected and thrown at the end; each step resets its tracked ids in `finally`. A shared helper such as `cleanupTestData` may log an error and continue.

### R-TEST-06 Wait for a sign, never for time
Rule: A test waits for a visible result, never for a fixed real time or for a quiet network. A test of a timer moves a fake clock.
Why: A fixed time is too short on a slow day and wasted on a fast one.
Check: existing check: CHK-SEC-03 (Biome `noPlaywrightWaitForTimeout` and `noPlaywrightNetworkidle` are errors in `biome.json`). Not covered: a `biome-ignore` on a wait (CHK-TEST-07 limits their number; the reviewer judges the reason; old places: #2282), a wait by `setTimeout` or in a helper with another name, a wait on a receiver that Biome does not know (it knows `page`, `frame` and names that end in `Page` or `Frame`), such as `popup`, `page2` or `context.pages()[0]`.
Derive: `pnpm exec biome lint --only=suspicious/noPlaywrightWaitForTimeout apps packages`
Sources: https://playwright.dev/docs/api/class-page; https://playwright.dev/docs/clock; https://vitest.dev/guide/mocking/timers

### R-TEST-07 The expected value comes from the requirement
Rule: The expected value comes from the requirement, never from the code or its output. If no requirement is written, ask the product owner. The expected value is written out, not calculated; test data may be generated. A test has no condition around a check. A table of written-out cases is allowed.
Why: A value copied from the code repeats its mistake.
Check: existing check: CHK-SEC-03 (Biome `noConditionalExpect` is an error in `biome.json`; it also reports `assert(…)` and `assert.<method>(…)` behind a condition). Not covered: a file with a `biome-ignore-all` for it (CHK-TEST-07 limits their number; old files: #2282), a file that `pnpm lint` does not read (`.github/`), a condition without `expect` inside (an early `return`), `t.assert`, a named import such as `strictEqual`, `assert` under another name. No machine can see where a value comes from.
Derive: `pnpm exec biome lint --only=suspicious/noConditionalExpect apps packages`
Sources: ISO/IEC/IEEE 29119-4:2021 § 5.1; https://abseil.io/resources/swe-book/html/ch12.html; https://learn.microsoft.com/en-us/dotnet/core/testing/unit-testing-best-practices

### R-TEST-08 Find elements as a user does
Rule: A screen test finds an element by role, label or text. It uses a test id where none of these works, and CSS or position only with a stated reason.
Why: Users see roles and labels, not CSS.
Check: not mechanisable today: Biome has no stable rule for it.
Derive: none
Sources: https://testing-library.com/docs/queries/about/; https://playwright.dev/docs/locators

### R-TEST-09 No test is switched off silently
Rule: A skipped test names its reason; a temporary skip also names an open issue. A test limited to run alone is never merged. A test that passes only on a retry is repaired, or skipped with an issue.
Why: A skipped test looks green and checks nothing.
Check: existing check: CHK-SEC-03 (Biome `noSkippedTests` is an error in `biome.json`). CHK-SEC-04 and CHK-TEST-06 fail when a browser test passes only on a retry (`failOnFlakyTests` in `apps/web/playwright.config.ts`) and when a test is limited to run alone (`forbidOnly`). Vitest refuses such a test in CI (`allowOnly`, default). Not covered: a `biome-ignore` on a skip (CHK-TEST-07 limits their number; the reviewer judges the reason and issue; old places: #2282), `skip()` from the test context, `test.info().skip()`, `skipIf`, `runIf`, `todo`, a skip joined with `each` or `for`, and the option `{ skip: true }` or `{ todo: true }`.
Derive: `pnpm exec biome lint --only=suspicious/noSkippedTests apps packages`
Sources: https://playwright.dev/docs/api/class-testconfig; https://vitest.dev/config/allowonly; https://martinfowler.com/articles/nonDeterminism.html

### R-TEST-10 New behaviour comes with its test
Rule: New or changed behaviour has a test in the same pull request, next to the source file. Logic, a hook or a utility: a unit test. Each new database call of the app (`apps/web/lib/queries/**`, Server Actions): a `*.integration.test.ts` against the real local database. A user flow: a browser test. The cases of the case list below are chosen before the code is written, in the plan or, without a plan, in the pull request. The four steps below decide which tests are written.
Why: A bug hides in the case that nobody thought of.
Check: not mechanisable: a machine cannot know which cases a change has. Test-writer and the CI reviewer look for them.
Derive: none
Sources: ISO/IEC/IEEE 29119-4:2021 § 5.2.1, 5.2.3, 5.2.6, 5.2.8, 5.4.1; https://google.github.io/eng-practices/review/developer/small-cls.html; https://nextjs.org/docs/app/guides/testing. The database test for each call and the four steps: rules of this repo.
- Database calls from before this rule are backlog. Migrations and database functions in `packages/db` have their own test suite.
- A new mode of a feature has one test of the whole path: start, during, end, after the end.
- Paginated fetch: a caller of `fetchAllRows` or of a `.range()` query has a test for a page error after a good count. An empty answer without an error is an error too.

Four steps before each test:
1. What breaks for the user, the data or our checks if this goes wrong? Nothing: write no test.
2. Does another test already catch it? Yes: write no test, and name the test and the line that catches it.
3. Can an existing test catch it with one more line? Yes: add the line, no new test.
4. Otherwise write one short test. It covers as many cases as it can and stays easy to read.

The steps never remove a test for security, for a new database call, for a guard or for a main user flow, such as an exam. A test of a refusal tries one forbidden thing at a time. For all other tests the steps decide.

Case list:
1. one value from each group that must behave the same
2. each limit: on it and just outside it; for exams also just inside (pass mark, end of time, input length, page size, 1000-row limit of the API)
3. each combination of conditions that changes the result
4. each allowed and each forbidden step (for example an answer after the end of the exam)
5. empty, blank or wrong shape
6. a reported error, a call that throws, a call that never answers
7. deleted data
8. reload, or a second device
9. the same action twice, and two users at the same time
10. old state after a change, and answers in the wrong order

A case that does not apply is marked so, with the reason.
