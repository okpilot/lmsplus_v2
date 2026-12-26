# Server endpoint rules (R-ENTRY)

Read this file before you write or review a server action, a route handler, a page that reads data, a database call or a catch block. The request gate is `apps/web/proxy.ts`.
- Server endpoint and query helper: `sign-in-rules.md`. New and older code: `input-rules.md`.
- An app read is a GET handler that gives data to our own app. A webhook is a handler that a third-party service calls.
- An exam session is a sitting (`exam_sittings`). An attempt is one `quiz_sessions` row.

### R-ENTRY-01 Browser-started reads use a fixed read path
Rule: A read that the browser starts after the page is shown is a GET route handler outside the request gate. It checks identity, then account gates, then input. It applies the same scope and removes the same fields as the matching database function. Existing server-action reads move when they are next reworked.
Why: One order and one scope stop each new read from making its own checks.
Check: existing check: CHK-TEST-05 (job `unit-tests`, `.github/workflows/ci.yml`) fails when a shard of the job `unit-shard` fails, and the shards run `apps/web/scripts/code-rules/endpoints.test.ts`: the test fails when a `route.ts` outside `app/auth/` and `api/version` has no awaited `guardRouteRequest()` before its first database call, does not return the refusal of the guard in the next statement, builds an answer without `headers: NO_STORE` (`private, no-store`), holds `force-static` or a cross-origin header, or is not on the list of known handlers. Not covered: the order of the input check; the scope and the removed fields; the role in `api/invigilation/attempt-notes` (its database function checks it); an answer that another file or Next builds; a header that changes after the answer is built; `Response['json']`; an answer class with another local name; a handler in a `.js` or `.jsx` file. Tests: `apps/web/lib/auth/guard-route-request.test.ts`, the `route.integration.test.ts` beside each handler, and `*-route.spec.ts` in `apps/web/e2e/redteam/`.
Derive: `git ls-files 'apps/web/app/api/**/route.ts'`
Sources: https://nextjs.org/docs/app/getting-started/mutating-data (server functions "are designed for server-side mutations. The client dispatches and awaits them one at a time"); https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html ("Cache-Control: no-store"; "Disable CORS headers if cross-domain calls are not supported"); Decisions 144, 262, 277 and 301
- Order and answers: no identity 401; recovery gate or consent gate 403; bad input 400. The handler does these checks itself with `guardRouteRequest()` and `safeParse`. It does not trust the request gate for them.
- The handler does not repeat the live-exam block of the request gate. The database function applies it.
- Scope means: active user, organisation, own rows, deleted rows and answer keys, as in the function.
- The answer has `Cache-Control: private, no-store` and no cross-origin headers. The handler is never static.
- Each database call of a handler has an integration test next to it.
- Not in this rule: sign-in routes, webhooks, and `/api/version`, which is public and returns no user data.
- A read that the server starts is a Server Component (R1 in `.claude/skills/code-style/nextjs.md`).
- A change to an old server-action read does not force its move.
- Facts of single handlers: `docs/security.md` § Route Handler reads.
- Review: a handler under a path of the `matcher` of the gate, for example `apps/web/app/app/`, is a finding.
- Review: flag a new server action that only reads for the browser.

### R-ENTRY-02 Route handlers serve reads, sign-in routes and webhooks
Rule: A route handler serves an app read, a sign-in route or a webhook. A sign-in route changes only sign-in session state and writes sign-in events. An app read changes nothing except the housekeeping of R-ENTRY-03. Every other change that the app starts goes through a server action.
Why: A link or a preload can open a GET address without the wish of the person.
Check: existing check: CHK-SEC-03 (step "Biome check (lint + format)", job `lint`, `.github/workflows/ci.yml`) runs the plugin `biome-plugins/no-mutation-route.grit`, which blocks exported POST, PUT, PATCH and DELETE in a `route.ts`. It does not see a re-export, a typed `const`, or a later name in one `const` line. CHK-TEST-05 runs `apps/web/scripts/code-rules/endpoints.test.ts`: the test fails when a `route.ts` other than `apps/web/app/auth/consent-refresh/route.ts` switches off `lint/plugin` or all of `lint`.
Derive: `git ls-files 'apps/web/app/**/route.ts'`
Sources: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.1 (GET is safe: "the client does not request, and does not expect, any state change"); https://nextjs.org/docs/app/guides/data-security ("Next.js uses POST requests to handle mutations. This prevents accidental side-effects from GET requests"); https://nextjs.org/docs/app/api-reference/file-conventions/route ("You can use a Route Handler to receive webhooks from third-party services"); Decisions 144, 148 and 277
- Sign-in routes are the handlers under `apps/web/app/auth/`. `consent-refresh` also answers POST, because the request gate can send a POST there.
- The one app read with housekeeping: `/api/internal-exam/entry-status` (Decision 277). Its only write is the `private.close_expired_sittings` call of its function.
- R-AUTH-04 and R-INPUT-01 also apply to sign-in routes and webhooks.
- An exception to the plugin has a `// biome-ignore lint/plugin: <reason>` comment.

### R-ENTRY-03 Reads write only idempotent housekeeping
Rule: A read writes only idempotent housekeeping that keeps stored state in step with time. The Check lists every function that does this. New housekeeping needs the approval of the product owner.
Why: A hidden write in a read must never change a result.
Check: existing check: CHK-DB-03 (step "Run integration tests", job `integration-tests`, `.github/workflows/e2e.yml`) runs `packages/db/src/__integration__/writing-functions-catalog.serial.integration.test.ts`: a function of `public` that `authenticated` can run and that writes, alone or through functions of `public` and `private`, fails when it is not on a list in `writing-functions.known.ts`. A listed name without such a function fails too. The list of housekeeping reads: `list_exam_sittings`, `get_exam_sitting_summary`, `list_my_active_internal_exam_codes`, `list_my_invigilation_sittings`, `get_invigilation_sitting`, `list_invigilation_roster`. The functions that write for them are on an exact list, and so are the direct calls of the housekeeping reads and of their helpers to functions that write. So a housekeeping read that writes itself, reaches one more writer, or calls one more of the listed ones fails. The reviewer refuses a read on the list of functions that change data. Not covered: a new write in a function that writes already; a call in SQL that is built at run time, and a write there when its words stand apart; a call in the default of a parameter; another statement that changes data, such as `CREATE`, `COPY` or `nextval`; a write by a trigger; a function of another schema, or one that `authenticated` cannot run; a page or a route that reads and calls a function that changes data. The reviewer checks these.
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosrc ~ 'close_expired_sittings|close_exam_sitting_core|prune_passed_entries|settle_overdue_internal_attempts'`
Sources: https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.1 ("the client did not request that additional behavior and cannot be held accountable for it"); Decisions 244, 245, 272, 274, 277 and 304
- The Derive also shows functions that change data by purpose: `admit_sitting_entry`, `close_exam_sitting`, `issue_sitting_exam_codes`, `start_exam_sitting`. They are not reads.
- Housekeeping is one of these: close or cancel an exam session whose day is over; soft-delete the entry of a student who passed elsewhere and void the unused code; grade an attempt after its deadline.
- Limits: a call closes at most 3 exam sessions, plus the one that the caller asked for. A settle call grades at most 25 attempts. The next call does a lost write. A cancelled exam session gets no write.
- Older than this rule: the page reads `getActiveExamSession` and `getActiveInternalExamSession` grade the student's own attempt after its deadline. They use `complete_overdue_exam_session`. Add no new page read that writes.
- Locks and actors: `docs/security.md` § Write-on-read RPCs.

### R-ENTRY-04 Check every database result
Rule: Every database call checks its error before it uses the data. A write that must change rows also checks that it changed them. When "no rows" is a valid answer, the code handles that answer by name and treats every other error as a failure.
Why: The client library does not throw, so a failed write looks like success.
Check: existing check: CHK-TEST-01 checks the clean-up writes of integration and e2e tests. CHK-TEST-05 runs `apps/web/scripts/code-rules/results-and-errors.test.ts`: the test reads the server code of `apps/web` (the files that no `'use client'` file imports) and fails when nothing reads the `error` of an answer of the database, of the sign-in service or of our own helper, and nothing returns the answer, throws it, gives it to a call or puts it in a literal, or when an awaited `.update(` or `.delete(` has no `.select(`. One known open place (#2307): `apps/web/app/auth/login-complete/route.ts`. Another form is not covered: browser code; `Promise.allSettled`; a query that nobody awaits; an answer that stays in an object or a list; an answer without `data` and `count`, such as `signOut()`; what the code does with the error; a variable that gets a second answer, when the code reads the error of one of them; an answer that can be `null` or `undefined`; an `error` that a destructuring takes and no code reads (Biome `noUnusedVariables` reports an unused name); a client with a hand-written type; `.upsert(`; a write inside `Promise.all` or inside a database function; an `.update(` or `.delete(` that ends in a call which changes the type of `data`, such as `.single()`, `.maybeSingle()`, `.csv()`, `.returns()` or `.overrideTypes()`; a write that an `async` function returns without `await`. A review checks if a write must change a row, and if the code checks the rows.
Derive: `git grep -cE "\.(from|rpc)\(" -- apps/web/app apps/web/lib ':!*.test.*'`
Sources: https://supabase.com/docs/reference/javascript/update ("By default, updated rows are not returned. To return it, chain the call with .select()"; example "Handling errors"); https://supabase.com/docs/reference/javascript/select (example "Handling errors"); https://docs.postgrest.org/en/stable/references/errors.html (`PGRST116`: "More than 1 or no items where returned when requesting a singular response")
- A filter that matches no row, or a row rule that blocks, gives no error and no row. The same is true for a read.
- After an error, a query helper throws. The error boundary shows the failure. A server action logs the detail and returns a fixed text (R-ENTRY-05).
- "No rows" for `.single()` is the code `PGRST116`. The code also means "more than one row".
- A write for which zero rows is valid (clean-up) still reads `error` and records how many rows changed.
- A set-up helper of a test that only reads may check several reads in one try/catch, when the whole set-up counts as one step.

A write that checks its error:
```ts
// ❌ WRONG — error silently dropped
await supabase.from('quiz_drafts').delete().eq('student_id', userId)
return { success: true }

// ✅ CORRECT — error checked
const { error } = await supabase.from('quiz_drafts').delete().eq('student_id', userId)
if (error) {
  console.error('[deleteDraft] Delete error:', error.message)
  return { success: false }
}
return { success: true }
```
A write that must change a row, and a clean-up for which zero rows is valid:
```ts
// ❌ WRONG — RLS blocks cross-user delete, but returns no error
const { error } = await supabase.from('comments').delete().eq('id', commentId)
if (error) return { success: false }
return { success: true }  // silent no-op if RLS blocked it

// ✅ CORRECT — verify a row was actually deleted
const { data, error } = await supabase.from('comments').delete().eq('id', commentId).select('id')
if (error) return { success: false }
if (!data?.length) return { success: false, error: 'This comment is not available. Load the page again.' }
return { success: true }

// ✅ CORRECT — service-role cleanup where zero rows IS valid; observability still required
const { data: discarded, error } = await admin
  .from('quiz_sessions')
  .update({ deleted_at: new Date().toISOString() })
  .eq('student_id', studentId)
  .is('ended_at', null)
  .select('id')
if (error) throw new Error(`cleanup: ${error.message}`)
if ((discarded?.length ?? 0) > 0) {
  console.log(`[cleanup] discarded ${discarded?.length} session(s)`)
}
```
A read:
```ts
// ❌ WRONG — RLS-blocked read looks like an empty list
const { data: topics } = await supabase.from('easa_topics').select('id').eq('subject_id', id)
return (topics ?? []).map(...)

// ✅ CORRECT — query helper throws
const { data: topics, error } = await supabase.from('easa_topics').select('id').eq('subject_id', id)
if (error) throw new Error(`Failed to fetch topics: ${error.message}`)
return (topics ?? []).map(...)
```
A read for which "no rows" is a valid answer:
```ts
const { data: maxRow, error } = await supabase
  .from('easa_subjects').select('sort_order').order('sort_order', { ascending: false }).limit(1).single<{ sort_order: number }>()
// PGRST116 (no rows) is the expected first-insert case — only a real error is a failure.
if (error && error.code !== 'PGRST116') {
  console.error('[upsertSubject] sort_order lookup error:', error.message)
  return { success: false, error: 'The subject is not saved. Try again.' }
}
const sortOrder = (maxRow?.sort_order ?? -1) + 1
```

### R-ENTRY-05 Never return raw error text
Rule: A server endpoint never returns a raw error message to its caller. It returns a generic text, or a fixed text or code for a known error. It logs the detail of every unexpected error on the server first, also when an undo step fails. A query helper throws instead.
Why: Raw error text shows the inside of the system, and a silent failure cannot be repaired.
Check: existing check: CHK-TEST-05 runs `apps/web/scripts/code-rules/results-and-errors.test.ts`: the test reads the server code of `apps/web` (the files that no `'use client'` file imports) and fails when a `return`, the body of an arrow function or the address of a redirect holds `.message`, `.details`, `.hint`, `.stack` or `.toString()` of an error. In a `'use server'` or `route.ts` file it also fails for a whole error, and for a whole answer of the database in a `return` of an exported function. The raw argument of a known function, the key of a table, a comparison and a condition may get the text. The lists of the known functions and of three harmless returns stand in the test. Another form is not covered: text that goes through a variable or a template before the `return`; a caught value of the type `unknown`; `throw new Error(error.message)` in a query helper (the error page shows its own text); `String(error)`, a template with the error and `JSON.stringify(error)` outside a `'use server'` or `route.ts` file; `searchParams.set('error', error.message)`; a whole answer in a call that gives no `Response`, such as `JSON.stringify(r)`; a read by a key (`error['message']`, `r['error']`); a whole error by an index (`errors[0]`); a whole error that a call gives; whole answers that a call such as `Promise.all` takes, or that a variable holds as a list or an object; an answer that can be `null` or `undefined`; `redirect` through another variable; browser code. A review checks that each unexpected error branch logs or throws. Tests: `apps/web/e2e/redteam/error-handling-disclosure.spec.ts`.
Derive: `git grep -nE "return .*error\.message" -- apps/web/app apps/web/lib ':!*.test.*'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Error_Handling_Cheat_Sheet.html ("when an unexpected error occurs then a generic response is returned by the application but the error details are logged server side for investigation, and not returned to the user"); https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html ("Respond with generic error messages")
- The rule covers every source of the message: database, email service, any other library. A shared function that wraps an outside service also follows it.
- Raw error text is the message, the details, the hint or the whole error object.
- A known error is one that the code names, for example `23505`, `PGRST116` or a token of our own function. It needs no log line.
- What a log line may hold: R-LOG-03.
- Code from before this rule: #2307.
- Review: an `error.message` that only selects a fixed text or code is not a finding.

An error of the database:
```ts
// ❌ WRONG — raw DB error leaked to client
if (error) return { success: false, error: error.message }

// ✅ CORRECT — log server-side, return generic string
if (error) {
  console.error('[actionName] DB error:', error.message)
  return { success: false, error: 'The question is not saved. Try again.' }
}
```
An undo step that fails:
```ts
// ❌ WRONG — rollback failure is invisible
if (insertErr) {
  await adminClient.auth.admin.deleteUser(authData.user.id)
  return { success: false, error: 'The student is not saved. Try again.' }
}

// ✅ CORRECT — rollback failure is logged
if (insertErr) {
  console.error('[createStudent] Profile insert failed:', insertErr.message)
  const { error: rollbackErr } = await adminClient.auth.admin.deleteUser(authData.user.id)
  if (rollbackErr) {
    console.error('[createStudent] Rollback failed — orphaned auth user:', authData.user.id, rollbackErr.message)
  }
  return { success: false, error: 'The student is not saved. Try again.' }
}
```

### R-ENTRY-06 Rethrow framework control signals
Rule: A catch block around a redirect or not-found call passes the framework signal on first. This also applies when a helper inside the try block makes the call.
Why: A caught redirect stops, and the person sees an error or old data.
Check: existing check: CHK-TEST-05 runs `apps/web/scripts/code-rules/results-and-errors.test.ts`: the test reads the server code of `apps/web` (the files that no `'use client'` file imports) and fails when a `catch` does not start with `unstable_rethrow(<its error>)` and its `try` block calls `redirect(`, `notFound(`, `permanentRedirect(` or one of our functions that reaches one of them, also when a call gets that function by its plain name. The same for `.catch(<inline function>)` on a call. The one exception is `gateStaff`. Another form is not covered: browser code; `.catch(` on a variable or with a named function; `.then(ok, onError)`; a signal inside `Promise.allSettled`; a promise that comes in as a parameter; `cookies()` and similar calls; `redirect`, `permanentRedirect` or `notFound` through another variable (`const go = redirect`).
Derive: `git grep -l unstable_rethrow -- apps/web ':!*.test.*'`
Sources: https://nextjs.org/docs/app/api-reference/functions/unstable_rethrow ("This method should be called at the top of the catch block, passing the error object as its only argument"); Decision 159
- Next.js marks this function as unstable. Decision 159 permits it.
- Guards that redirect: `requireAdmin`, `requireAuthUser`, `requireStaff`.
- Clean-up work goes before the call or into `finally`.
- Review: `unstable_rethrow(error)` is the first statement of the catch block. `permanentRedirect()` is a redirect call too.

```tsx
// ❌ WRONG — swallows redirect, shows fallback instead of redirecting
try {
  const data = await getProtectedData()
  return <DataView data={data} />
} catch {
  return <ErrorFallback />
}

// ✅ CORRECT — redirect propagates, only real errors show fallback
import { unstable_rethrow } from 'next/navigation'

try {
  const data = await getProtectedData()
  return <DataView data={data} />
} catch (error) {
  unstable_rethrow(error)
  return <ErrorFallback />
}
```
