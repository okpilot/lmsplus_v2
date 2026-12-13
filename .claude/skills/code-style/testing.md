## 7. Testing Rules
### Co-locate Tests
```
question-card.tsx
question-card.test.tsx     ← same folder
```
### No Weak-Only Tests
A test needs ≥1 strong assertion (`toEqual`, `toBe`, `toHaveBeenCalledWith(...)`); `toBeDefined`/`toBeTruthy`/`toBeFalsy`/`.not.toBeNull`/`.not.toBeUndefined`/no-arg `toHaveBeenCalled`/`toBeCalled` alone fail `.claude/hooks/check-weak-assertions.mjs`; baseline only shrinks. Vitest `expect.requireAssertions` is on in all four configs; a test with no assertion fails.

### One Test File Per Source File
Do not put all tests in a single `__tests__` folder.
### New Hooks and Utilities Must Ship With Tests
Any new file in `_hooks/`/`_utils/`, or new utility in `lib/`, ships a co-located `.test.ts` in the same commit — do not rely on test-writer to backfill.
### Test Naming: Describe Behaviour, Not Implementation
```ts
// ❌ WRONG
it('calls updateFsrsState', () => { ... })

// ✅ CORRECT
it('schedules a shorter review interval when the answer is wrong', () => { ... })
```
**Disallowed in `it(...)` titles** (impl-detail leakage):

| Pattern | Why it leaks impl |
|---------|-------------------|
| `forwards X to <InternalName>` (camelCase or PascalCase) | Names an internal helper, hook, or component the test calls into (e.g., `to handleSubmitSession`, `to AnswerOptions`, `to QuizSession`). Describe the *outcome*, not the call. |
| `from <PascalCaseType>(?:Opts\|Config\|Args)` | Names an internal type. The behavior is the populated output, not the input type's name. |
| `through <camelCaseName>(` or `via <camelCaseName>(` | Names the function under test. The enclosing `describe(...)` already provides that context. |
| `(non-positive\|typeof\|isFinite\|NaN) guard` | Names a specific `\|\|` branch in a validator. Describe what input is rejected, not which branch fires. |
| `(activates\|does not activate) the guard` | Refers to internal navigation/validation guard machinery. Describe the user-observable consequence (e.g., "does not warn when no answers exist"). |
| `matches <PascalCaseType>` (internal helper OR external library/standard type, e.g. `ZodError`) | Names a type instead of describing the result. Describe the externally observable behavior (e.g. "rejects invalid input"), not the type it matches. |
| `maps <snake_case_token>` (e.g. `maps admin_not_found`, `maps question_type`) | Names a snake_case identifier — an error code (RPC `RAISE`/SDK code) or a DB field — not the user-facing result. Describe what the user sees (e.g. "shows a not-found message when the student is soft-deleted"). |

**Permitted** (these are *contracts*, not impl):
- `it('calls onClick when the button is clicked', ...)` — `onClick` is a public prop / public callback contract.
- `it('calls signInWithPassword on valid submit', ...)` — names a public SDK method the user expects.
- `it('does not call the RPC when the input is empty', ...)` — describes the externally observable side-effect.

The distinction: external contracts (props, public callbacks, public SDK calls, RPC names visible at the integration boundary) are part of behavior. Internal helpers, validator branches, and private types are implementation.
### Test Comments: Audit After Renaming
Omit narrative comments above `it(...)` when the name fully describes the behaviour; reserve comments for non-obvious WHY. When renaming a title to be behavior-first, audit inline body comments too — a comment describing the old, broader scenario goes stale once the title narrows. Drop it unless it carries a non-obvious WHY.
### jsdom Limitation: Pre-Hydration State Is Not Testable
`render()` wraps in `act()`, flushing all effects synchronously — a hydration guard's pre-hydration state is never observable in jsdom. Do not write tests for the pre-hydration branch; only the post-hydration state. jsdom constraint, not a missing test.
### Assert URL on Router-Navigation Mocks
A test mocking `router.push`/`replace`/`redirect` must assert the URL/path argument, not just `.toHaveBeenCalled()`. `router.back()` is zero-argument and excluded — assert the observable result instead. **Scope: tests added from 2026-04-27 onward.** Existing tests are migrated as touched, never in a sweep.
```ts
// ❌ WRONG — counts calls but misses wrong redirect target
expect(mockPush).toHaveBeenCalled()

// ✅ CORRECT — asserts the exact destination
expect(mockPush).toHaveBeenCalledWith('/app/exam/results/abc123')
```
### Lifecycle Integration Test for New Feature Modes
Every new feature mode/flag branching behavior at component/hook/RPC level requires ≥1 integration test exercising the full lifecycle: entry → in-progress → exit → post-exit state. Component-level tests with the flag toggled on are necessary but not sufficient.
```ts
// ❌ INSUFFICIENT — tests the flag in isolation, not the flow
it('shows countdown timer when isExam is true', () => { ... })

// ✅ REQUIRED — tests the full flow end-to-end
it('routes to results page after exam timer expires and auto-submits', () => {
  // 1. render with exam session active
  // 2. advance timer to expiry
  // 3. assert auto-submit was called
  // 4. assert router.push called with '/app/exam/results/<id>'
})
```
### Refresh / Reload Test for Stateful UI
Any UI flow holding client-side state across renders requires a test simulating **page reload mid-flow**: Vitest — mount with empty `localStorage` + an active-session fixture, assert recovery render; Playwright — explicit `page.reload()` mid-spec, assert resume.
```ts
// ✅ CORRECT — Vitest reload simulation
it('recovers in-progress exam from server session when localStorage is empty', () => {
  localStorage.clear()
  mockGetActiveSession.mockResolvedValue(fixtureActiveExamSession)
  render(<ExamPage />)
  // assert the in-progress UI is shown, not a blank/start screen
  expect(screen.getByRole('timer')).toBeInTheDocument()
})
```
### E2E Spec Hermiticity
Every Playwright E2E spec mutating shared seed data **must** restore state in `test.afterEach` (or `afterAll`) — otherwise downstream specs see polluted state that looks like flakiness but is deterministic coupling. Required shape:
1. **Stable marker constant** for test-created rows, exported from a shared helper module — never a magic string inlined per test. Examples: `E2E_STUDENT_EMAIL_PREFIX = 'e2e-student-mgmt-'`, `E2E_ADMIN_Q_MARKER = '[E2E_ADMIN_Q]'`.
2. **Test-created rows carry the marker** in a queryable column (text prefix preferred over JSON metadata so PostgREST `.like()` works).
3. **Single `afterEach` at the describe level** calls a shared cleanup helper. `afterEach` runs even after a failed test — that is what we want.
4. **Soft-delete, not hard-delete**, when the table has FK children (`student_responses`, `quiz_session_answers`, `flagged_questions`, `question_comments` reference `questions(id)`) — hard DELETE risks `23503` and violates `docs/security.md` rule 6. **Exception:** a table documented as hard-delete-by-design in `docs/database.md` §3 uses `.delete()` — derive that set there, never from a list here. A MISSING `deleted_at` column is a schema fact, never on its own the authorization: `question_comments` HAS the column and is hard-delete by policy, while a soft-delete attempt on a table lacking it errors at runtime (`column "deleted_at" does not exist`).
5. **Helper has unit tests** (Vitest) covering: org-lookup error path, each update error path, no-op silence, each log path. Use the `vi.hoisted` + `buildChain` queue/shift pattern when the helper makes multiple sequential calls on the same table.
```ts
// ✅ CORRECT — admin-questions.spec.ts pattern
import { restoreSeededQuestionsState } from './helpers/supabase'

test.describe('Admin Question Editor', () => {
  test.afterEach(async () => {
    await restoreSeededQuestionsState()
  })
  // tests that may mutate seeded questions...
})

// ✅ CORRECT — admin-students.spec.ts pattern
test.describe('Admin Student Management — Create', () => {
  test.afterEach(async () => {
    await cleanupE2eStudents()  // hard-deletes rows matching prefix marker
  })
  // tests that create students...
})
```
Dependent cleanup steps (FK order, or a value from an earlier step) run only when no earlier step failed; hook steps push their error and continue (the guard blocks log-only checks there); helpers such as `cleanupTestData` may log and continue by design; the collected errors throw at the end; each step resets its tracking ids/flags in `finally` (`createdIds.clear()`, `mutated = false`) so a failed step cannot replay stale ids into the next cleanup.
### Paginated Fetch Needs a Caller-Level Page-Error Test
Any caller of `fetchAllRows` (or a `.range()` pagination helper) needs a co-located test asserting a **page-fetch error after a successful count** propagates: mock the count to succeed non-zero and the first page to return `{ data: null, error }` (real helper), or mock `fetchAllRows` to return `{ data: [], error }` (mocked dependency). Assert the caller surfaces the error. A null payload with no error is equally an error — `fetchAllRows` rejects it as a count/page disagreement rather than passing it as an empty page. Guards against a silently-truncated result that looks complete (e.g. a GDPR export missing rows with no signal).
### Isolation/Negative Assertions Must Be Non-Vacuous
ANY test asserting a **negative** (`.not.toContain(victim)`, empty cross-tenant result, unmodified row, `toHaveLength(0)`) must first assert the **protected state genuinely exists** — otherwise the negative passes vacuously on an empty collection. Scope is every tier: red-team specs, `*.integration.test.ts`, and unit tests. See also *Integration-Test Negative Assertions Must Be Reachable* below for reachability conditions beyond empty-collection vacuity.
- **`.every()` / `.some()` on a possibly-empty array:** `[].every(pred)` is `true` and `[].some(pred)` is `false` for ANY predicate. An assertion expecting `.every()` to be true, or `.some()` to be false, following an assertion that the same array is empty can never fail — delete it, or guard it with a `length > 0` assertion first.
- **Isolation:** assert the attacker's own result is non-empty AND/OR the victim's row exists via service-role client, so "0 rows" proves RLS rejection, not an empty table.
- **State-flip/no-op:** read the protected value before the blocked mutation, assert unchanged after, and confirm the row existed first.
```ts
// ❌ WRONG — vacuous if the cross-org admin simply has no students
expect(rows.map((r) => r.id)).not.toContain(victimUserId)

// ✅ CORRECT — non-vacuous: the admin sees their own org's students, just not the victim
expect(rows.length).toBeGreaterThan(0)
expect(rows.map((r) => r.id)).not.toContain(victimUserId)
```
### Red-Team RPC Specs Must Assert the Full Output Contract
A red-team spec exercising an RPC's **success or idempotent-replay** path must assert the RPC's documented **return payload**, not merely that it executed without error:
1. **Output shape** — assert returned fields match the documented contract, not just `error === null`.
2. **Idempotent/re-read paths** — seed ≥2 distinct fixture values so a hardcoded-return regression fails at least one case.
3. **Numeric fields** — assert expected bounds; zero-case scenarios assert exact equality (BIGINT/NUMERIC wire values regress silently).
### New Supabase Query Sites Require an Integration Test (HARD)
Every NEW `.from('<table>')`/`.rpc('<fn>')` site in app-layer code (`apps/web/lib/queries/**`, `apps/web/app/**` Server Actions) ships with a co-located `*.integration.test.ts` against real local Postgres (`apps/web/vitest.integration.config.ts`) — mocked clients can't see the real schema, so schema-contract bugs pass mocked tests and `tsc`. Scope: app-layer only, not `packages/db` migration/RPC PRs (own suite). Applies to new code; pre-existing sites are backlog.
### Integration-Test Negative Assertions Must Be Reachable
Verify every negative/isolation assertion is reachable given real DB semantics:
1. **RLS already enforces the exclusion** the helper re-filters → untestable via the restricted client; use service-role to assert the helper's own filtering.
2. **Shared `beforeAll` seeding** makes count-isolation one-sided → assert from BOTH actor and victim perspective.
3. **A DISTINCT-aggregate caps the observed value** → verify the leaked value is distinguishable from expected before asserting a bound.
### A Test Must Fail If Its Mechanism Is Removed
Before trusting any assertion: if the protected code were deleted, would the test go red? If not, it documents an outcome rather than pins a mechanism. Recurring shape: a SECOND guard reaches the same result first, so the guard under test is never consulted (e.g. a length floor rejects a fixture before the rule under test fires; a REVOKE test asserting only `error != null` passes on a misspelled RPC name too). Cheapest proof: revert the production change locally, watch the test fail, restore. Otherwise pick a fixture whose expected value differs from every value an unrelated guard could produce.
### Verification Must Construct the FAILING Configuration, Not Only the Passing One
A gate, mode or flag exists to catch a CLASS of input. The suite needs a fixture that IS that
input, not one the input is logically derivable from. A green suite and a live defect coexist
whenever every fixture is drawn from the subset the gate already passes — the run reports success
and has checked nothing.
Two shapes that produce it: an option that NARROWS the run (a `--guard`-style single-file filter
makes a cross-file defect unreachable from the corpus), and a fixture that satisfies the assertion
by a path the flag under test does not sit on (a dirty-tree check edited a TRACKED file, so the
flag guarding UNTRACKED ones was never consulted).
Before trusting a gate's tests: name the defect class, name the input that triggers it, point at
the fixture that builds it. No such fixture, no coverage — whatever the pass count says.
### Every Guard Carries a Planted Red and a Planted Green Control
A guard's suite holds a `// CONTROL: red` test (planted violation → the guard, SPAWNED, exits with
its blocking code) and a `// CONTROL: green` test (clean input → exit 0). A test importing a pure
function is not a control: it never reaches the exit wiring.
A control is graded, not declared. The guard's `.mutations.json` carries `<base>-always-passes`
(blocking exit forced to 0 — every red control goes red) and `<base>-always-blocks` (every green
control goes red); each control links to its entry with `// GROUP:`.
`.claude/controls.test.mjs` enforces this in CI against `.claude/pipeline.json` `guards`, which
must equal the wired guard set. An exemption states its reason there.
A commit adding a code path to an existing guard adds, in the same commit, a `.mutations.json`
entry breaking that path and a test linked to it by `// GROUP:`.
### A `MUTATION:` Comment Is a Prose Claim, Subject to §10
A `// MUTATION: <break>` line asserts `<break>` turns THIS test red — a behaviour claim, governed by §10 like any other comment. List only mechanisms the fixture can actually REACH: naming two mechanisms where one is unreachable (an earlier guard rejects the input first) silently overclaims. Verify by reverting ONLY the named mechanism — exactly those tests should go red; a superset is under-specific, green is false. Where a mechanism can't be reached, say so rather than implying coverage.
**Naming a reachable mechanism isn't enough — the described FAILURE MODE must be true too.** A comment can name a real break yet mischaracterize how it fails (claims "pass silently", actually throws downstream). Reddening proves the mechanism, not the account of HOW — verify by reading the actual output, not predicting it.
**A guard that splits a file into lines strips the `\r` first.** No `$`-anchored pattern matches past a CRLF carriage return, so a Windows-authored file reads as having none of what the guard looks for — silently, and fail-open.
**Verify the mutation actually APPLIED before reading the result** — a `sed` with a non-matching anchor is a silent no-op, indistinguishable from an unpinned test (both report SURVIVED). Check the edit landed before concluding anything.
Re-derive rather than trust an audit claim: `node .claude/hooks/run-mutations.mjs` re-runs every encoded claim; `--coverage` reports each suite's claim sites, how many a marker links, and the encoded count.
**Link a comment to the mutations that grade it with `// GROUP: <id>, <id>` above or inside the test.** Every id must name a mutation in the data file: `--coverage` reports a dangling one and exits non-zero; the grading run throws on it before anything is graded. `--coverage` is the only claim count — a `grep` for the token also counts test titles and string fixtures, which the parser excludes, so the two disagree by construction.
### Both Halves of a Two-Sided Gate Must Compare Tokens the Same Way
When one half of a check decides what a change ADDED and another decides what SURVIVES elsewhere, both must use IDENTICAL matching semantics — a split is invisible per-half in review and shows up only as a wrong verdict on a crossing input. (E.g., one half anchored token boundaries, the other used substring `grep -F`; an unrelated superstring then counted as a surviving occurrence.) The tell is a fix applied to one side of a comparison — find the other place that must agree and correct both, or state why they legitimately differ.
### Guard Against COALESCE/Fallback-Coincidence Test Vacuity
When a test asserts a value producible by BOTH the correct-guard path AND a `COALESCE`/fallback default, it's partially vacuous — a regression dropping the guard still yields the fallback and passes. Seed a fixture whose REAL value differs from the fallback, or document the limitation inline.
```ts
// ❌ VACUOUS — the fixture's real actor_role is also 'student', so a regression dropping the
// `deleted_at IS NULL` filter (security.md rule 10) from the role lookup still returns 'student'
expect(row.actor_role).toBe('student')

// ✅ NON-VACUOUS — seed the actor with a role that differs from the fallback default, so a
// filter-drop regression changes the observed value (or add an inline comment stating the limitation)
seedActor({ role: 'admin' })            // real role ≠ the 'student' fallback
expect(row.actor_role).toBe('admin')
```
