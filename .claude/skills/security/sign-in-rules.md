# Sign-in rules (R-AUTH)

Read this file before you write or review sign-in code, a password step, a role check, an identity check, the request gate or a redirect address. The request gate is `apps/web/proxy.ts`. A "New" sentence in a rule is decided and not built yet.
- A server endpoint is an exported function of a server action file, or a route handler.
- A query helper is an exported function that reads data in `queries.ts`, in `*-queries.ts` or in `apps/web/lib/queries/`, and also, whatever its file, each exported function that reads data and that a page, a layout or a metadata function calls. Each other function that reads or writes data and is no server endpoint is an internal helper.
- Review: the absence of what a "New" sentence asks is not a finding, except in the case that R-AUTH-07 and R-AUTH-09 name.
- Definer function, caller-rights function and wrapper: R-FN-01 and R-FN-02, `.claude/skills/supabase-rls/SKILL.md`.

### R-AUTH-01 The request gate is a first check only
Rule: The request gate sends a signed-out visitor of an app page to the start page. It checks no role and reads no user record, so it never counts as the check of a page or an endpoint. Each redirect that it builds carries the refreshed sign-in cookies and the no-cache headers.
Why: One gate is easy to pass by; a lost cookie signs the user out, and a cached one can reach another user.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/configuration.test.ts`: the test fails when the `matcher` of the gate has no entry `'/app/:path*'`. Not covered: what the gate does with a request that it matches. Tests: `apps/web/scripts/code-rules/configuration.test.ts`, `apps/web/proxy.test.ts`; `proxy-forged-access-token.spec.ts`, `proxy-build-jwks-alg-confusion.spec.ts`, `token-refresh-anti-cache.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `sed -n '/matcher/,/]/p' apps/web/proxy.ts`
Sources: https://nextjs.org/docs/app/guides/authentication (Proxy "should not be your only line of defense in protecting your data"); https://supabase.com/docs/guides/auth/server-side/creating-a-client ("copy the cookies and the cache headers onto it first"); Decision 133
- The gate has four more first checks: password reset pending, consent, running exam, and a signed-in user on the start page.
- The running-exam check asks the database for the exam only. An error or a timeout lets the page open (Decision 338).
- The start page gets one extra value: the requested address, checked by R-AUTH-05.
- API reads are outside the gate and check for themselves (R-ENTRY-01).
- `redirectWithCookies` copies the cookies and the no-cache headers. Every redirect of the gate goes through it.
- Review: flag a change that takes app pages out of the `matcher`.

### R-AUTH-02 Check the role at every endpoint
Rule: Every admin page, layout, metadata function, server endpoint and query helper checks the admin role itself, before any data access. Every staff page, staff action and staff query does the same for the staff role. The check of a layout or a page never counts for another endpoint. An internal helper without its own check is called only by code that checked first.
Why: The framework can run a page without its layout, and anyone can call an endpoint directly.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/endpoints.test.ts`: the test fails when a server action of the admin, docs and invigilation areas has no role check, its own or in a helper that it awaits, before its first database or sign-in admin call, when a page, layout, template or default of these areas has no role check, when a check does not fit its area, when a new area folder of `apps/web/app/app` is not on its list, when another exported function there or in `apps/web/lib/queries/admin-*` makes such a call first and is not on its named list, and when a server action file exports something else than an `async function`. The test follows a call of a named function, of a function in `cache()` or `React.cache()`, and of a function written in an object literal, and work in a function that a call gets by its plain name or inline. Another way to reach a function is not covered, such as another wrapper, a cast, `new`, a call of a short property of an object (`helpers.read()` with `{ read }`), a callback given as a property (`queries.read`) or by its name inside an object, or a callback by its name in `Array.from`. Not covered either: the callers of the helpers on the list (a review looks at them when the list changes); a caller that goes on after a helper returned before its check, or after a `catch` took a service failure of the check; `gateStaff()` in staff code outside a page; an `auth.admin` call through a variable that holds `auth`, or through one declared outside the function; an exported class or destructured name; `db['from']`; a check in a default value or an optional call; a `finally` that returns; an endpoint in a `.js` or `.jsx` file; folders named `test-support` or `integration-support`; an area beside `app/app`; an action in a `_` folder of `app/app` or directly in it; a query file with a new prefix; the staff check in a branch of admin code; a component that another component renders; an exported name or spread that stands for an object; a call at the top level of a file; a labelled block. Tests: `admin-pages-guard.test.ts` (pages, layouts, routes and metadata of admin and docs) and `admin-pages-runtime-guard.test.ts` in `apps/web/app/app/admin/`; `require-admin.test.ts` and `require-staff.test.ts` in `apps/web/lib/auth/`; `apps/web/e2e/redteam/admin-render-gate.spec.ts`.
Derive: `git grep -L requireAdmin -- 'apps/web/app/app/admin/**/actions/*.ts' 'apps/web/app/app/admin/**/queries.ts' 'apps/web/app/app/admin/**/*-queries.ts' ':!*.test.*'`
Sources: https://nextjs.org/docs/app/guides/authentication (layouts "don't re-render on navigation"); https://nextjs.org/docs/app/guides/data-security ("A page-level authentication check does not extend to the Server Actions defined within it"); Decisions 133 and 332
- The Derive lists helper files that do not name the check. Each one must have only callers that checked first.
- Admin check: `requireAdmin()`. It reads only a live account, so a deleted admin fails.
- Staff check: `requireStaff()` (admin or instructor), or `gateStaff()` on a page. It only redirects. The invigilation database functions enforce the staff role (R-FN-04).
- The staff read `/api/invigilation/attempt-notes` checks the sign-in itself and leaves the role to its database function. It answers 403 for `not_staff`.
- The admin area includes `/app/docs` (Decision 332).
- Both checks are remembered for one page render only. A server endpoint never relies on that.

### R-AUTH-03 Verify identity from signed claims
Rule: Server code takes the user's identity from the signed claims of the sign-in session, after it verifies the signature. It never trusts the unverified session object. A step that needs the current account state asks the sign-in service instead; the list below names these steps. A page, route or action that the request gate sends a user to uses the same identity check as the gate; the bullets name the two exceptions.
Why: The browser holds the session cookie, so an unverified value can be forged.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/endpoints.test.ts`: the test fails when a call of `auth.getSession` or `auth.getUser` of a Supabase client in `apps/web` is not on its list of files, with the number of calls for each file. Not covered: tests, `apps/web/scripts`, `apps/web/e2e`, and folders named `test-support` or `integration-support`; `packages/db`; a client with a cast type; a method that is taken out of its object before the call; a call that the types do not resolve; the target of a redirect of a gate (last sentence of the rule). Tests: `apps/web/lib/auth/verify-session-user.test.ts`; `proxy-forged-access-token.spec.ts`, `server-action-deactivated-student-claims.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `git grep -n "auth.getUser(" -- apps/web ':!*.test.*' ':!apps/web/e2e/*'`
Sources: https://supabase.com/docs/guides/auth/server-side/creating-a-client ("Never trust `supabase.auth.getSession()` inside server code"; "`getClaims()` verifies the token's signature on every call"); https://supabase.com/docs/reference/javascript/auth-getclaims ("Extracts the JWT claims present in the access token by first verifying the JWT"); Decisions 128, 129, 132, 136 and 153
- Use `verifySessionUser()`, or `getSessionUser()` in render code.
- These steps ask the sign-in service with `getUser()`: password reset, password change, data export, the sign-in return routes `/auth/callback` and `/auth/login-complete`, and the admin check. In the browser: the check after a failed quiz save (`classify-failure.ts`).
- The two password forms behind a gate redirect use a stronger check. The reset form asks the sign-in service. The set-password form takes the user from its own one-time link check (`verifyOtp`).
- The database refuses the token of an ended sign-in and of a deactivated person at the next request (`api_guard.check_request`). A change of `users.deleted_at` ends the sign-ins of the person (`trg_users_end_sign_ins`). Known limit (Decision 136): a withdrawn signing key is trusted until the next release.
- Review: flag `auth.getSession()` as identity in server code, and `auth.getUser()` in a step that the list above does not name.
- Review: only the two password forms above may use a stronger identity check than the gate. A weaker check is always a finding.

### R-AUTH-04 Server endpoints check the sign-in before work
Rule: Every server endpoint checks the sign-in before any read or write, itself or in the first helper that it calls. It may leave the check to its database function only under the four conditions below. An endpoint that a signed-out person needs is on the list of the Check. A file of server actions starts with the server directive.
Why: Anyone on the internet can call a server endpoint directly.
Check: new check: every exported function in a `'use server'` file reaches a sign-in check before the first `.from(` or `.rpc(`, or is on the list (#2306). The list for signed-out people: `requestRecoveryCode`, `verifyRecoveryCode`, `setPasswordFromLink`, `/auth/callback`, `/auth/reset-password/done` (it only clears a cookie), `/api/version` (no user data). Tests: the unit tests beside the actions; `apps/web/lib/auth/guard-route-request.test.ts`. `apps/web/e2e/redteam/server-action-unauthenticated.spec.ts` calls the database only.
Derive: `git grep -lE "^'use server'" -- apps/web`
Sources: https://nextjs.org/docs/app/guides/data-security ("treat Server Actions as reachable via direct POST requests and verify authentication and authorization inside each one"); https://nextjs.org/docs/app/guides/authentication ("verify if the user is allowed to access the Route Handler"); https://react.dev/reference/rsc/use-server (the directive is "at the very beginning")
- A server action may leave the check to its database function only when all four conditions are true:
  1. The action checks its input with a schema before the call.
  2. The function is a definer function that refuses a caller with no sign-in, or a caller-rights wrapper (R-FN-02) whose private definer function does.
  3. The answer holds no personal data, no answer key, no admin-only field and no data of another student.
  4. A comment in the action says why this is safe.
- The first helper that the action calls may make the check. Examples: `requireAuthUser()`, `requireAdmin()`.
- Example of the comment: `// Delegated auth: Zod-validated input, RPC has SECURITY DEFINER + auth.uid(), non-sensitive response`.
- Review: read the function in the diff or in `supabase/migrations/` for conditions 2 and 3. A condition that you cannot verify is not met.

### R-AUTH-05 Protect the sign-in return path
Rule: The sign-in callback and the set-password step check the account before they send the user into the app. If that check fails after a sign-in session exists, they sign the user out first. A redirect address that comes from the request must pass an allow-list check; otherwise the app uses its default page.
Why: A half-finished sign-in must not leave a working session, and an open redirect helps phishing.
Check: not mechanisable: the order of the checks is judgement. Tests: `apps/web/app/auth/callback/route.test.ts`, `apps/web/lib/auth/safe-next-path.test.ts`; `open-redirect-next.spec.ts`, `pkce-state.spec.ts`, `set-password-link-session.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `git grep -n "safeNextPath(\|ALLOWED_NEXT_PATHS" -- apps/web ':!*.test.*' ':!apps/web/e2e/*'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Unvalidated_Redirects_and_Forwards_Cheat_Sheet.html ("For local return URLs, use a framework helper that rejects non-local destinations"); Decisions 16, 90, 132 and 153
- There are two allow-lists. `safeNextPath()` accepts only paths under `/app`. `/auth/callback` accepts only `/auth/reset-password`.
- A fixed address in the code needs no check and is not an open redirect.
- In `/auth/callback`, all account checks stand before the first redirect of a branch. A new branch goes below them.
- After a sign-in with a password, the next app page does the account check. It signs out a user with no live account (Decision 153).
- `/auth/callback` calls `exchangeCodeForSession` before any database access.

### R-AUTH-06 Password policy
Rule: Every place that sets a password applies the same minimum length. New: the minimum is 8 characters, and a leaked password is refused. Opening a set-password link changes nothing; only the form submit uses it. A password reset gives one answer for known and unknown e-mail addresses, and its code step never answers sooner than a fixed minimum time.
Why: Short passwords fall to guessing, mail scanners open links, and different answers show who has an account.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/configuration.test.ts`: a password field of a schema that is not on an exact list with its minimum fails, and so does a minimum in the section `[auth]` of `supabase/config.toml` that is not the minimum of that list. A spread in a schema object is on the list too. A call of `updateUser`, `createUser`, `updateUserById`, `signUp` or `generateLink` in app code fails when it is not on an exact list that says if it sets a password. The code review before the push checks each change of the two lists. Not covered: a password field with another name or a computed name, a schema that `z.object`, `z.strictObject`, `z.looseObject`, `.extend` or `.safeExtend` does not build from an object literal, a schema or a call in `apps/web/scripts` or `apps/web/e2e`, a method under another name or after destructuring, that the password of a listed call still comes from its schema, and the password minimum of production (R-AUTH-08). Not covered yet (#2321): the minimum of 8 characters and the refusal of a leaked password. The test does not check three parts, and other tests hold them: opening a set-password link changes nothing, the reset gives one answer, and the code step has a minimum time. Tests: `apps/web/scripts/code-rules/configuration.test.ts`, `apps/web/lib/auth/new-password-schema.test.ts`, `apps/web/app/app/settings/password-actions.test.ts`, `apps/web/app/auth/set-password/page.test.tsx`, `apps/web/app/auth/forgot-password/actions.test.ts`, `apps/web/e2e/redteam/recovery-code-enumeration.spec.ts`, `apps/web/e2e/set-password.spec.ts`.
Derive: `git grep -nE "minimum_password_length|password: z.string\(\).min\(" -- supabase/config.toml apps/web ':!*.test.*'`
Sources: https://supabase.com/docs/guides/auth/password-security ("Anything less than 8 characters is not recommended"); https://pages.nist.gov/800-63-4/sp800-63b.html (new passwords are compared "against a blocklist"); https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html ("Return a consistent message for both existent and non-existent accounts"); Decisions 103, 104, 132 and 365
- Today the minimum in the code is 6. The sign-in form sets no password, so this rule does not cover its field.
- The check for leaked passwords needs the Supabase Pro plan.
- The set-password page sends no address to other sites (`Referrer-Policy: no-referrer`).
- A set-password link and a reset code replace each other. Both live as long as the e-mail code setting.
- The fixed minimum time is 1.5 seconds. A wrong code, an unknown e-mail address and too many tries give one answer.
- Accepted limits of the sign-in service itself: Decisions 152 and 220.
- Review: `minimum_password_length` in `supabase/config.toml` is one of the places that must have the same minimum.

### R-AUTH-07 Second factor for staff
Rule: New: before a second organisation goes live, admins and invigilators sign in with a second factor. The admin and staff checks then refuse a session without it.
Why: These accounts see the data of a whole organisation and the exam entry codes.
Check: new check: an integration test for each gate, that a session below assurance level `aal2` is refused, also by the database functions (#2306).
Derive: `grep -nA2 'auth.mfa.totp' supabase/config.toml`
Sources: https://supabase.com/docs/guides/auth/auth-mfa ("Adding MFA to your app's UI does not in-and-of-itself offer a higher level of security"; "You also need to enforce the MFA rules in your application's database, APIs, and server-side rendering"); https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html (MFA is "by far the best defense against the majority of password-related attacks"); https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x15-V6-Authentication.md (6.3.3, level 2: "either a multi-factor authentication mechanism or a combination of single-factor authentication mechanisms, must be used"); Decision 366
- A page sends the user to the second-factor page. It does not answer with an error.
- Review: flag a diff that would let a second organisation exist at runtime while the second factor is not built. The test for such a diff: the "Review:" bullets of R-ORG-03.

### R-AUTH-08 Sign-in session settings are written down
Rule: The sign-in session settings of production are written down in the repo. New: the list includes the inactivity limit and the longest session life, also when there is no limit. The local configuration uses the same values.
Why: A dashboard value can change without a review.
Check: new check: a scheduled read of the production sign-in settings, compared with `supabase/config.toml` (#2306).
Derive: `grep -nE "jwt_expiry|refresh_token|timebox|inactivity" supabase/config.toml`
Sources: https://supabase.com/docs/guides/auth/sessions ("Most applications should use the default expiration time of 1 hour"; on the reuse interval: "we do not recommend changing this value"); https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x16-V7-Session-Management.md (7.1.1, level 2: the "session inactivity timeout and absolute maximum session lifetime are documented"); https://owasp.org/Top10/2025/A02_2025-Security_Misconfiguration/ ("Development, QA, and production environments should all be configured identically"); Decisions 152 and 153
- The written place is `docs/security.md` § "Session Configuration".
- Write down the reason when a value differs from the limits of NIST SP 800-63B (ASVS 7.1.1).
- Rate limits are not in this rule. Their local values differ on purpose (Decision 152).
- Review: flag a changed session setting in `supabase/config.toml` without the same change in the written place.

### R-AUTH-09 Limit sign-in and costly server work
Rule: Sign-in, token checks and password resets have a rate limit. New: before a second organisation goes live, every other costly server endpoint gets one too, such as an endpoint that sends e-mail.
Why: Without a limit, one caller can guess codes or use up a paid service.
Check: new check: a test for each limited endpoint that the call after the limit is refused (#2306). Tests of the password reset limit: `apps/web/lib/auth/recovery-code.test.ts`, `apps/web/e2e/redteam/recovery-code-enumeration.spec.ts` (its send-limit test does not run in CI).
Derive: `sed -n '/^\[auth.rate_limit\]/,/^\[auth.email\]/p' supabase/config.toml | grep -E '^[a-z]'`
Sources: https://supabase.com/docs/guides/auth/rate-limits ("Password, refresh token, ID token, and PKCE grants share one limit"); https://nextjs.org/docs/app/guides/data-security ("For expensive operations (sending emails, writing to a database), consider adding rate limiting"); https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x11-V2-Validation-and-Business-Logic.md (2.4.1, level 2: "overuse of costly resources"); Decisions 103, 152 and 364
- Password reset: 3 codes in an hour for each account, counted in the app (Decision 103).
- Sign-in and token checks: the limits of the sign-in service. The values are in `docs/security.md` §9.
- Open work: #760.
- Review: flag a removed rate limit. For the "New" sentence, flag a diff that would let a second organisation exist at runtime while these limits are not built (test: R-ORG-03).

### R-AUTH-10 A field gates only what its use says
Rule: A field controls only what its written purpose says. A reminder field never blocks or allows anything.
Why: A reminder with a name like an expiry date looks like a control that does not exist.
Check: not mechanisable: purpose is meaning. Tests: `packages/db/src/__integration__/rpc-record-login-instructions-sent.integration.test.ts`, `apps/web/e2e/redteam/rpc-record-login-instructions-sent.spec.ts`.
Derive: `git grep -n temp_password_expires_at -- apps/web packages supabase/migrations ':!*.test.*' ':!apps/web/e2e/*'`
Sources: Decision 132
- The known case is `users.temp_password_expires_at`. It means "login instructions sent, own password not set yet". No code compares it with the current time.
- Each change of the own password clears it. A failed clearing does not stop the change.
