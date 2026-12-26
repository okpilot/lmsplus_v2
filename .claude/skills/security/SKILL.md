---
name: security
description: Security rules of this repo. Load before writing or reviewing sign-in or password code, a role check, a server action, a route handler, input checks, search, email or export text, error handling, an event or server log line, a security header, a secret or key, any read or write of organisation data, a stored file, a use of the privileged key, or code that serves questions, saves or grades answers, shows an answer key, or starts, ends, extends or voids an attempt. Load it for new personal data, consent, the data export, staff notes and the privacy notice. Load before a security review, before you act on a security finding and before you write or move a security rule. Load also before writing public text about a security gap - an issue, pull request, review reply, commit message, branch name, test or red-team row.
---

# Security Rules — LMS Plus v2

This file holds the rules for secrets, headers and logs. The other rules are in the files beside it, in `.claude/skills/security/`.

| File | Read before |
|---|---|
| `sign-in-rules.md` (R-AUTH-01 to R-AUTH-10) | sign-in, passwords, role and identity checks, the request gate, redirect addresses |
| `input-rules.md` (R-INPUT-01 to R-INPUT-08) | input from a browser, search, text built as HTML, SVG or XML, exported files |
| `entry-rules.md` (R-ENTRY-01 to R-ENTRY-06) | server actions, route handlers, page reads, database calls, error handling |
| `organisation-rules.md` (R-ORG-01 to R-ORG-07) | reads and writes of organisation data, stored files, uses of the privileged key |
| `exam-rules.md` (R-ASSESS-01 to R-ASSESS-15) | questions, answers, grading, answer keys, attempts, supervised exams, entry codes |
| `privacy-rules.md` (R-PRIV-01 to R-PRIV-08) | new personal data, consent, the data export, staff notes, the privacy notice, health data |
| `review-rules.md` (R-REV-04 to R-REV-10) | a security review, a security finding, a new or moved security rule |

## Secrets

### R-SECRET-01 Never commit a secret
Rule: Never commit a secret and never write one in source code, tests included. The only environment file in the repo is the example file, and it holds only placeholders. Real secrets live in local environment files that git ignores, the hosting environment store and the CI secret store.
Why: The repo is public, so a committed key is a leaked key.
Check: existing check: CHK-SEC-02 (job `gitleaks`, `.github/workflows/secret-scan.yml`) scans every pull request, every push to master and, each week, the repo. Its rule `env-file-committed` finds each environment file except the example.
Derive: `git ls-files | grep -E '(^|/)\.env'`
Sources: https://nextjs.org/docs/app/guides/environment-variables ("You almost never want to commit these files to your repository"); https://supabase.com/docs/guides/api/api-keys ("Never put one in a browser, a shipped application, or source control"); https://docs.github.com/en/code-security/secret-scanning/introduction/about-push-protection ("push protection blocks pushes that contain secrets before they reach your repository"); https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html ("Keys that were exposed should undergo immediate revocation"); https://supabase.com/docs/guides/security/rotate-leaked-api-keys ("Fix the root cause of the leak before you rotate anything"); https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x22-V13-Configuration.md (13.3.1, level 2: "Secrets must not be included in application source code")
- Stores: `apps/web/.env.local`; Vercel environment variables; GitHub Actions secrets, never a value in a workflow file.
- Ignored by git: `.env*` except `.env.example`, `*.pem`, `*.key`.
- Allowed in tests: a value that is clearly fake (`test-service-role-key`, `fake-key`, `mock-token`) and the public demo key of the local Supabase.
- No scan runs before a commit. After it: GitHub push protection, the CI scan, the pre-push security auditor (partial on a large change) and the CI reviewer. The CI reviewer does not run on fork and Dependabot pull requests.
- A leaked key is replaced at once. Fix the cause of the leak first, or the new key leaks too.
- Review: search the diff for `eyJ` (JWT), `sk_live_`, `sbp_`, `service_role`, `SUPABASE_SERVICE_ROLE`, `-----BEGIN`, other forms of API keys and database addresses.
- Review: a value with the prefix of a real key (`sk_live_`, `sbp_`) is a finding everywhere, also when the rest looks made up. A word such as `fake-key` or a placeholder with no real prefix is not a finding.
- Review: in a test file, ignore only the allowed values above. Look there for every other pattern.

### R-SECRET-02 Scanner false positives are allowed by path or pattern
Rule: A new false positive of the secret scanner is allowed by path or pattern in the scanner configuration. Never add a fingerprint to the ignore list. A mark in the code that silences the scanner has no effect. A review flags every change of the scanner configuration, its ignore list or its CI job.
Why: A fingerprint names a finding but not why it is safe, so a real leak can hide in the list.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/configuration.test.ts`: each change of `.gitleaksignore` that is not in the exact list of that test fails, also a removed line or a comment. Not covered: a pull request that changes the ignore list and the list of the test together. The reviewer flags it. The scan of CHK-SEC-02 runs with `--ignore-gitleaks-allow`, and a pull request is scanned with the configuration of master.
Derive: `cat .gitleaksignore`
Sources: https://github.com/gitleaks/gitleaks/blob/v8.24.3/README.md (allow-lists by `paths` and `regexes`; on the ignore file: "this feature is experimental and is subject to change in the future"); Decision 314; `docs/security.md` §8
- The configuration is `.gitleaks.toml`. The ignore list is `.gitleaksignore`.
- The old lines of the ignore list are test values in old commits. They stay, because the commits stay.
- Review: flag each added `gitleaks:allow` comment. The CI job is `.github/workflows/secret-scan.yml`.

### R-SECRET-03 The privileged key stays on the server
Rule: The privileged database key comes only from a server environment variable, never from a public one. App code reaches it only through one client module, and that module refuses to load in a browser. Scripts, tests and CI read the key directly.
Why: The key skips every row rule of the database.
Check: new check: `import 'server-only'` at the top of `packages/db/src/admin.ts`, so that a browser import fails the build (#2306). Tests: `packages/db/src/admin.test.ts` (it refuses to load in a browser). The rule `next-public-secret-env` in `.gitleaks.toml` finds a public variable with a secret name.
Derive: `git grep -l SUPABASE_SERVICE_ROLE_KEY -- apps packages ':!*.md' ':!*.test.*' | grep -vE 'e2e|__integration__|scripts/'`
Sources: https://supabase.com/docs/guides/api/api-keys ("A secret key bypasses every Row Level Security policy you have"); https://nextjs.org/docs/app/guides/data-security (`server-only`: "a build error if the module is imported in the client environment")
- The privileged database key is the service role key (`SUPABASE_SERVICE_ROLE_KEY`). App code: `organisation-rules.md`.
- The one client module is `packages/db/src/admin.ts`. The variable never has the prefix `NEXT_PUBLIC_`.
- Which app code may use the client: R-ORG-02.
- Planned change of the key: #2309.
- Review: flag an import of the client in a file that can run in a browser. Flag a change that removes the refusal of the module to load there.
- Review: flag a `NEXT_PUBLIC_` variable that holds any other secret.

### R-SECRET-04 Details of an open security gap stay private
Rule: Until the fix runs in production, public text about a security gap names only the area, the priority and the effort. The way to use the gap, its proof and the exact place go in a private security advisory of the repository. After that, the details may be public.
Why: The repository is public, so a description of an open gap is a manual for an attacker.
Check: not mechanisable: a script cannot tell a gap from a normal defect. The author of the text checks it.
Derive: none
Sources: https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/creating-a-repository-security-advisory; https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/permission-levels-for-repository-security-advisories; https://docs.github.com/en/rest/security-advisories/repository-advisories

- "Public text": every GitHub text (issue, pull request, review comment, reply, commit message, branch name) and every tracked file, with code comments, tests and `apps/web/e2e/redteam/attack-surface.md`. Exception: the code and the tests of the pull request that fixes the gap.
- "Runs in production": released. A merge alone releases nothing (Decision 318).
- The public issue links the advisory. The acceptance criteria and the source link are in the advisory.
- A pull request that fixes a gap names only the area in its title, text and commit messages. Its code and tests are public from the push on, so start the release right after the merge.
- The CI reviewer may write its findings in public (Decision 358).

## Headers

### R-HDR-01 Security headers on every response
Rule: Every response of the app carries the six security headers of the list below. A response that the request gate builds itself carries them too. A review flags a change that removes or weakens a header.
Why: The headers stop framing, content guessing and insecure connections.
Check: new check: the header names and values in `apps/web/proxy.ts` equal those in `apps/web/next.config.ts`, except the content policy (#2306). Tests: `apps/web/next.config.test.ts`, `apps/web/e2e/redteam/header-validation.spec.ts` (pages and the redirect of a signed-out visitor).
Derive: `grep -n "res.headers.set(" apps/web/proxy.ts`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html ("Proper HTTP response headers can help prevent security vulnerabilities like Cross-Site Scripting, Clickjacking, Information disclosure and more"); https://nextjs.org/docs/app/api-reference/config/next-config-js/headers ("the last header key will override the first"); https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x12-V3-Web-Frontend-Security.md (3.4.1 and 3.4.3 to 3.4.6)
- The six: `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Strict-Transport-Security`, `Referrer-Policy`, `Permissions-Policy`. The one source of the values is `apps/web/next.config.ts`.
- The app also sends `X-DNS-Prefetch-Control: on`. That is for speed, not protection.
- A response that the gate builds has a stricter content policy: `default-src 'none'; frame-ancestors 'none'`. All its redirects go through `redirectWithCookies`. A new hand-built response must call `applySecurityHeaders`.
- Stricter page: `/auth/set-password` sends no referrer, because its address holds a one-time link (R-AUTH-06).
- Looser only outside production: `'unsafe-eval'` in development, and local addresses in development or when the build uses the local Supabase.
- Further work: #2308.
- Review: check every file that sets one of the six headers, not only `apps/web/next.config.ts` and `apps/web/proxy.ts`. The stricter and looser cases above are not findings.

## Logs

The event log is the table `audit_events`. The server log is what the program writes with `console`.

### R-LOG-01 Required events, with ids and counts only
Rule: A database function writes each required event. The metadata of a new event holds only ids, numbers, times, yes/no values and fixed words, never text that a person typed. No event holds an access code, a person's name or an email. The list of required events is in one place.
Why: Nobody can change or delete an event, so personal data in it stays for as long as the event.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/event-log-catalog.integration.test.ts`: the event names in the functions of `public` and `private` that insert events are exactly those of the required list, without its three question events (#2299). Not covered yet (#2306): a metadata key outside an allowed list. Not covered: the metadata keys and what they hold, which only the tests of single functions read; an event name without a dot, or with another sign than letters, digits, `_` and `-`; which function writes which event; a name that such a function only reads; a name that is built at run time, or that one function hands to another one. The reviewer checks these. Tests: `audit-event-forgery.spec.ts`, `audit-completeness.spec.ts`, `audit-completeness-vfr-rt.spec.ts`, `audit-auth-events.spec.ts` in `apps/web/e2e/redteam/`; `packages/db/src/__integration__/rpc-record-auth-event.integration.test.ts`.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace) AND p.prosrc ~* 'insert into (public\.)?audit_events'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html (events to log: "Authentication successes and failures", "User administration actions"; data to leave out: "Access tokens", "Sensitive personal data and some forms of personally identifiable information"); https://www.legislation.gov.uk/eur/2016/679/article/5 (GDPR Art. 5(1)(c), UK text: data "limited to what is necessary"); Decisions 254, 281 and 302
- A new event is an event type, or a metadata key of an older event type, that does not stand in the base version (`origin/master`).
- The required list is `docs/security.md` § Required Event Types. Its question events: #2299.
- These events keep the text that staff type: `internal_exam.code_voided` (reason), `internal_exam.time_extended` (reason, Decision 302), and `student_group.created`, `student_group.updated`, `student_group.deleted` (name and description of the group).
- The text of a note or an incident is never in an event (Decision 281).
- The code, name and number of a syllabus item are not personal data and may be in an event.
- Which user an event may name: R-FN-05.
- Further work: #2296.
- Review: flag a change that removes a required event. A missing question event is not a finding (#2299).
- Review: flag a new feature for sign-in, quiz sessions or exam results that writes no event.
- Review: an older event that keeps typed text is not a finding in the form of the base version.

### R-LOG-02 Who reads the event log
Rule: An admin reads the events of the own organisation. Every active user reads the own events, except the event with the result of an own voided attempt (R-ASSESS-08). Any other reader gets only named fields of one event type, through a database function, by a decision of the product owner.
Why: The event log shows what people did, so few people may read it.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/event-log-catalog.integration.test.ts`: a function of `public` or `private` that names `audit_events` other than as the target of an INSERT, or that names the helper `pending_notice_rows`, fails when it is not on the list in the test, and so does each view that reads the table directly. It also runs `packages/db/src/__integration__/write-rules-catalog.serial.integration.test.ts`: the row rules of the table are exactly the ones in `row-rules.known.ts`. Not covered: which fields a listed function gives back, and to whom; a second function with a listed name (CHK-DB-07 finds it in `public`); a function that gets event data from another listed function; SQL that builds the name of the table at run time; a function of another schema; a read by app code with the service role key. The reviewer checks these. Tests: `audit-event-forgery.spec.ts` (a student and the events of others) and `student-groups-audit-instructor-read.spec.ts` (an instructor and the events of others) in `apps/web/e2e/redteam/`; `rpc-invigilation-report-extensions.integration.test.ts` and `rls-audit-events-voided-attempt.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `SELECT policyname, permissive, qual FROM pg_policies WHERE tablename = 'audit_events' AND cmd IN ('SELECT', 'ALL')`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html ("The privileges to read log data should be restricted and reviewed periodically"); https://www.legislation.gov.uk/eur/2016/679/article/15 (GDPR Art. 15, UK text: "The data subject shall have the right to obtain from the controller confirmation"); Decisions 235 and 305
- An instructor reads only the own events (Decision 235). A deactivated user reads nothing.
- The one other reader: staff of an exam session (its invigilator, or an admin) read the minutes, the reason and the name of the giver for extra time of a finished attempt, through `list_invigilation_report_extensions` (Decision 305). The candidate never sees the reason.
- The personal-data export gives a user the own events without metadata, without the event with the result of a voided attempt, and without the name of another person.

### R-LOG-03 Keep secrets and personal data out of logs
Rule: No line of the server log holds a secret, a token, an access code, an answer key or personal data. This also covers an error object that holds such data.
Why: More people and services read a server log than the database.
Check: new check: a Biome plugin that flags a `console` call with a whole object, an `email`, `name`, `token`, access code or `password` value, or `error.details` (#2306). `error.code` and `error.message` are allowed.
Derive: `git grep -nE "console\.(log|error|warn|info)\(" -- apps/web packages/db/src ':!*.test.*' ':!apps/web/e2e/*' ':!apps/web/scripts/*' ':!packages/db/src/__integration__/*'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html (data that should be "removed, masked, sanitized, hashed, or encrypted": "Session identification values", "Access tokens", "Authentication passwords"; user identity: "user database table primary key-value"); https://docs.postgrest.org/en/stable/references/errors.html (`details` can hold the row: "Failing row contains (null, foo, null)"); Decisions 120 and 121
- Log the message or the code of a database error, not its `details`.
- The internal id of a user may be in a log line where a failure needs it. Example: the undo step in R-ENTRY-05.
- The error service (Sentry) must receive no user IP address and no identity (Decisions 120 and 121). A sign-in token in an address is removed before sending (`apps/web/sentry-token-scrub.ts`).
