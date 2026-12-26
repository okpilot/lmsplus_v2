# Input and output rules (R-INPUT)

Read this file before you write or review code that takes a value from a browser, searches with it, builds HTML, SVG or XML text, or exports a file.
- Older code stands in the base version (`origin/master`). All other code is new, also in a file that the change edits.
- Review: older code that the diff does not touch is not a finding.
- Server endpoint: `sign-in-rules.md`. App code: `organisation-rules.md`.

### R-INPUT-01 Check every input on the server
Rule: Every server action and route handler checks its input with a schema before use. Input means arguments, form data, body, query and path values. A page checks its address values with a schema or a fixed check before use. A failed check returns a refusal; it never throws to the caller.
Why: A person can change everything that a browser sends.
Check: new check: each exported function with a parameter in a `'use server'` file, and each `route.ts` handler that reads input, reaches `.safeParse(` or `.parse(` before the first `.from(` or `.rpc(`, also when a helper parses (#2306). Tests: the unit tests beside each action.
Derive: `git grep -lE "^'use server'" -- apps/web ':!*.test.*'` and `git ls-files 'apps/web/app/**/route.ts'`
Sources: https://nextjs.org/docs/app/guides/data-security ("You should always validate input from client, as they can be easily modified. For example, form data, URL parameters, headers, and searchParams"); https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html ("Validate on the server even when the browser checks the same fields"); https://zod.dev/basics ("To avoid a try/catch block, you can use the .safeParse() method")
- A server action uses `safeParse`, or `.parse()` inside try/catch. A route handler uses `safeParse` and answers 400 on failure.
- A bare `.parse()` throws a `ZodError` past the typed answer of the action.
- After the check, code uses only `parsed.data`.
- For a page, a fixed check is a list of allowed values, an id pattern or `safeNextPath()`. A page answers a bad value with a default, a redirect or "not found".
- An action with input check and sign-in check: `.claude/skills/nextjs-patterns/SKILL.md` § Server Actions.
- Code from before this rule: #2307.
- Review: a check in a helper that the endpoint calls counts, when it runs before the first use.

### R-INPUT-02 Every free-text input has a maximum length
Rule: Every free-text field in an input schema has a maximum length. A search field has a smaller maximum. New fields follow this at once; older fields without a maximum get one.
Why: Text without a limit costs storage and time.
Check: new check: each text field in an input schema has `.max(`, `.length(` or a pattern with a fixed size (#2306). Tests: `packages/db/src/exam-sittings-schema.test.ts` (exam session fields only).
Derive: `git grep -nE "z\.(string|email|url)\(" -- packages/db/src/schema.ts 'apps/web/app/**/actions*' apps/web/lib/auth ':!*.test.*'`
Sources: https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption ("Define and enforce a maximum size of data on all incoming parameters and payloads, such as maximum length for strings"); Decision 367
- The maximum for a search field is 200 characters.
- Code from before this rule: #2201, #2297.

### R-INPUT-03 No type assertions on data
Rule: New code never asserts a value to another type. A schema or a runtime guard checks data from outside the code. `as const` on a literal is allowed. The count of older assertions never goes up.
Why: The compiler removes an assertion, so wrong data fails later and far away.
Check: existing check: CHK-TEST-01 blocks, in integration and e2e tests, an assertion on `.rpc()` data with no guard before it. CHK-TEST-05 runs `apps/web/scripts/code-rules/type-assertions.test.ts`: the assertions of the app code are exactly the list in `older-assertions.known.json`, so one more assertion, or another text, fails. Not covered: scripts and tests; files that are not `.ts` or `.tsx`; a pull request that adds a line to the list (the diff of the list shows it); a new assertion that takes the place of a removed one with the same text in the same file; a wrong type guard; the non-null mark `!`; a value of the type `any` that gets another type without `as`.
Derive: none
Sources: https://www.typescriptlang.org/docs/handbook/2/everyday-types.html ("type assertions are removed by the compiler and won't affect the runtime behavior of your code"); Decision 368
- Until an older assertion is removed, a runtime guard (`Array.isArray`, `typeof`) stands before the first use of the data.
- In a test, an assertion on a query result comes after a check that the data is there. Example: `expect(data).not.toBeNull()`. The counter holds app code only.
- Review: trace the value of an older assertion to its origin. A schema check earlier in the same function counts as its guard. A new assertion is a finding also after a schema check: the code must use the parsed value.

Input of an endpoint:
```ts
// ❌ WRONG
const body = input as z.infer<typeof CheckAnswerSchema>

// ✅ CORRECT
const parsed = CheckAnswerSchema.safeParse(input)
if (!parsed.success) return { success: false, error: INVALID_INPUT }
const body = parsed.data
```
An older assertion on database data, with its guard:
```ts
// ❌ WRONG — cast assumes shape, .includes() throws on non-array
const config = (session as unknown as { ids: string[] }).ids
if (!config?.includes(questionId)) { ... }

// ✅ CORRECT — runtime guard matches the assumption
const config = (session as unknown as { ids: unknown }).ids
if (!Array.isArray(config) || !config.includes(questionId)) { ... }
```

### R-INPUT-04 Cap list sizes in both layers
Rule: Every list that a client sends has a maximum size. The database function and the schema of the endpoint both enforce it. New code follows this at once; older lists without a maximum get one.
Why: A list without a limit can use up the server, and a client can call the function without the app.
Check: new check: a catalogue test that each function with a list parameter that signed-in users can run is on a list with its maximum, and a lint rule for `.max(` on each list in an input schema (#2306). Tests: `packages/db/src/exam-sittings-schema.test.ts`, `apps/web/e2e/redteam/exam-sitting-array-cap-duplicates.spec.ts` (exam session lists only).
Derive: `SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', p.oid, 'EXECUTE') AND EXISTS (SELECT 1 FROM unnest(p.proargtypes) t JOIN pg_type y ON y.oid = t WHERE y.typcategory = 'A')`
Sources: https://api-security.owasp.org/editions/2023/en/0xa4-unrestricted-resource-consumption ("maximum number of elements in arrays"); https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html (arrays: "Minimum and maximum item counts and validation of every item"); `docs/security.md` §7
- The maximum counts different ids, or all ids. Both are correct when the function says which one.
- Code from before this rule: #2297.

### R-INPUT-05 Escape pattern characters
Rule: A caller value in a pattern match is escaped first. A caller value in a filter string is also put in quotes.
Why: A special sign in the value makes the search wider or changes the filter.
Check: new check: a Biome plugin that flags `.ilike(`, `.like(` and `.or(` with a value that did not pass through the one search helper (#2201, #2306). Tests of the two helpers: `escape-like.test.ts`, `quote-or-value.test.ts` in `apps/web/lib/utils/`.
Derive: `git grep -nE "\.(ilike|like|or)\(" -- apps/web ':!*.test.*' ':!apps/web/e2e/*'`
Sources: https://www.postgresql.org/docs/current/functions-matching.html (to match a literal `_` or `%`, "the respective character in pattern must be preceded by the escape character"); https://docs.postgrest.org/en/stable/references/api/tables_views.html (`*` is "an alias of the percent sign"; "If the filter value has a reserved character, then you need to wrap it in double quotes"); Decision 307
- `escapeLike()` escapes `%`, `_` and `\`. It changes `*` to `_`, because `*` cannot be escaped, so `*` matches one character.
- `quoteOrValue()` puts a value for `.or(` in quotes.
- An exact search (one account by e-mail address) returns nothing when the value contains `*` (Decision 307).
- This is not SQL injection: the API sends the value as a parameter. The rule keeps the search as narrow as the caller typed it.

### R-INPUT-06 Encode output where it is inserted
Rule: Code that builds HTML, SVG or XML text encodes each value from a caller or the database. It encodes at the place of insertion, also when today's callers are trusted.
Why: A value without encoding becomes markup in an email or a picture, and the next caller may not be trusted.
Check: existing check: CHK-TEST-05 runs `apps/web/lib/email/templates/escaping.test.ts`: in the app code, only the listed template files have markup in a template literal, and each of their builders encodes a text with markup in each of its text fields, in each mode. Not covered: scripts and tests; markup in a plain string; markup that is joined with `+` or read from a file; a link with a wrong address in valid text; a text that shows only with an empty field, or with an equal old and new time or mode; a text that a template makes itself; the subject line and the plain text of an e-mail; files that are not `.ts` or `.tsx`; the sign `'`. Test: `apps/web/e2e/redteam/injection-xss.spec.ts` (screens only).
Derive: `git grep -lE "esc\(" -- apps/web/lib/email/templates ':!*.test.*'`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html ("use HTML entity encoding for that variable")
- React screens encode text by themselves, except through `dangerouslySetInnerHTML`. This rule is for text that our own code builds.
- Do not encode at the call sites. A later caller can forget it.
- Review: another HTML-entity encoder counts as much as `esc()`.

```ts
// ❌ WRONG — DB-derived value interpolated raw into SVG markup
return `<text x="10" y="20">${question.prompt}</text>`

// ✅ CORRECT — escape at the interpolation site. esc() is an HTML-entity escaper —
// apps/web/lib/email/templates/internal-exam-code.ts exports `esc`; apps/web/scripts/seed-quiz-setup-eval.ts defines a local `esc`.
return `<text x="10" y="20">${esc(question.prompt)}</text>`
```

### R-INPUT-07 Exported files carry no executable content
Rule: A value in a new export file cannot run as a formula or script in the program that opens the file.
Why: A spreadsheet runs a cell that starts with a formula sign on the computer of the reader.
Check: new check: a unit test on each export writer with cells that start with `=`, `+`, `-`, `@`, tab, CR, LF or a full-width form of these signs, and with a separator and a quote inside the text (#2306). It comes with the first spreadsheet export.
Derive: `git grep -nE "text/csv|\.csv|xlsx" -- apps/web/app apps/web/lib packages/db/src`
Sources: https://community.owasp.org/attacks/CSV_Injection ("ensure that no cells begin with any of the following characters"; "There is no universal CSV sanitization strategy")
- The personal-data export is a JSON file, not a spreadsheet.
- Review: a JSON export is not a finding.

### R-INPUT-08 Refuse values reserved for the system
Rule: A caller cannot send a value that the system keeps for itself. Every function that writes such a field from a caller refuses the value. The app checks it first.
Why: A false system value makes a manual action look automatic.
Check: not mechanisable: only a person knows which values are reserved. Tests: `apps/web/e2e/redteam/exam-sitting-void-reason-reserved.spec.ts`; `rpc-void-sitting-code.integration.test.ts`, `rpc-void-internal-exam-code-sitting.integration.test.ts` in `packages/db/src/__integration__/`.
Derive: `git grep -n RESERVED_VOID_REASONS -- packages/db/src apps/web supabase/migrations`
Sources: Decision 285; `docs/security.md` §11b "Sitting codes"
- The one set today: the words in `RESERVED_VOID_REASONS` (`packages/db/src/schema.ts`).
- `void_sitting_code` and `void_internal_exam_code` refuse them with `invalid_input`, also with spaces around them. `checkSittingCode` checks first in the app.
- A new function that writes a void reason from a caller needs the same refusal.
- The code that sends notices looks for the word `sitting_cancelled`. `checkSittingCode` is in `apps/web/app/app/admin/internal-exams/actions/sitting-code-guard.ts`.
