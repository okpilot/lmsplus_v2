---
paths:
  - "apps/**"
  - "packages/**"
  - "supabase/**"
  - ".github/**"
  - ".claude/**"
  - "docs/**"
  - ".env.example"
  - ".gitignore"
  - "lefthook.yml"
  - "package.json"
  - "turbo.json"
  - ".npmrc"
  - ".mcp.json"
  - ".claudeignore"
  - "commitlint.config.js"
  - "CLAUDE.md"
  - "biome.json"
  - "knip.json"
  - "pnpm-workspace.yaml"
  - ".gitattributes"
  - ".github/review/security-rules.md"
  - ".spec-workflow/**"
---
# Security Rules — LMS Plus v2
> Full binding security reference: `docs/security.md`
> This file is a quick summary. When writing any DB/auth/API code, read `docs/security.md` first.
> **Citing these rules in code, docs, or migrations:** the §N numbers in *this* file do **not** match `docs/security.md`. When citing outside this file, use the rule **title** or cite `docs/security.md §N` directly — never `security.md §N` pulled from here.
## Critical rules (memorise these)
1. **Correct answers** — strip via `get_quiz_questions()` RPC only. Never `SELECT *` questions for students. The MC key lives in `questions.correct_option_id` (column-REVOKE-gated), kept out of the `options` JSONB by `trg_sanitize_question_options`. Student paths expose it, each deliberate: the `ended_at`-gated report RPCs post-session; practice-mode feedback (`smart_review` / `quick_quiz`) for a question answered in the caller's open session — `check_quiz_answer` / `check_non_mc_answer` after an answer, `get_restored_feedback` on resume; and Study/Discovery mode — `start_discovery()` (#1548) — GRANTed to `authenticated` with NO `ended_at` requirement; its integrity guard is the live-exam deny (`another_session_active`; rule 13 Single-active-session invariant), not post-session gating. The report RPCs raise `live_exam_in_progress` while the caller has a live internal exam (`docs/security.md` §4 "Live-Exam Read Closure"); the practice feedback RPCs and `start_discovery()` are closed by the single-active-session invariant (rule 13); `get_quiz_questions()` withholds both explanation columns while any exam is live; the RESTRICTIVE SELECT `questions_select_not_live_internal_exam` closes the direct table read while an internal exam is live. Admins read it via `get_question_authoring_fields()`. For `ordering`, the stored array order IS the key: each item `id` is CHECK-enforced to equal `ordering_item_id(text)`, and delivery is a uniform shuffle.
2. **RLS** — every table needs a policy for each command it is INTENDED to permit; a command with no permitting policy is denied by default. Clauses are PER COMMAND: `SELECT`/`DELETE` take `USING` only; `INSERT` takes `WITH CHECK` only; `UPDATE`/`FOR ALL` accept both — omitting `WITH CHECK` there is SAFE, PostgreSQL reuses `USING`. **Absent clause: never a finding. Too-broad predicate: always one** — a reused `USING` constrains only the columns it names, leaving every other column writable. An unqualified policy is `FOR ALL`. **Invariant: no table in `public` carries an unqualified `tenant_isolation`** — on a table with role-gated writes, permissive policies OR together so the unqualified one supplies a weaker write path; on a table with no intended user-scoped write path, the unqualified policy IS the entire access control. See `docs/security.md` §3. **Storage carve-out — TIME-BOUND:** the `question-images` bucket is `public = true`, its SELECT policy deliberately unscoped — on a public bucket the object endpoint bypasses RLS. Intentional **while the deployment is single-org**; write policies are the real enforcement. LAPSES when a second org is onboarded — private bucket + signed URLs is P1 gate #814, must land first. Covers THIS bucket only. Not mechanically enforced — holds until a human retires it (#1282). `docs/security.md` §13 is authoritative, not this summary. Policy predicates and `SECURITY INVOKER` row filters use `(select auth.uid())` / `(select is_admin())` (`docs/security.md` §3). A non-invoker view over a student table is forbidden: it runs as owner and returns every org's rows (`docs/security.md` §3).
3. **Service role key** — `packages/db/src/admin.ts` only. Never `NEXT_PUBLIC_`. Never client-side.
4. **Zod validation** — every Server Action parses input with Zod before using it; every Route Handler parses body, query and path params with Zod.
5. **Audit log** — `audit_events` is append-only. No PERMITTING UPDATE or DELETE policy. Ever.
6. **Soft delete** — never hard DELETE. Always `UPDATE SET deleted_at = now()`, except the hard-delete-by-design exceptions derived in `docs/database.md` §3 (derive that set there, never from a list here).
7. **Auth check in RPCs** — every SECURITY DEFINER function calls `auth.uid()` and raises if null. Exempt: trigger functions (`RETURNS trigger`) with EXECUTE revoked from PUBLIC, anon and authenticated; they still set `search_path` (Decision 251).
8. **Secrets** — never commit `.env*`. `.gitignore` ignores them (except `.env.example`). No pre-commit secret scan exists; pushes are checked by GitHub push protection, the `Secret Scan` CI check (gitleaks, every PR (its commits), every push to master, weekly, manual), the pre-push security-auditor (an LLM review, partial on large diffs) and the CI reviewer's `no-secrets` check (`.github/review/security-rules.md`, every PR into master). See `docs/security.md` §8.
9. **Soft-delete in RPCs** — every SELECT inside a SECURITY DEFINER function includes `AND deleted_at IS NULL` on soft-deletable tables (owned by `postgres`/`BYPASSRLS`, so RLS is not evaluated). **Exceptions:** (1) SELECTs fetching records by IDs stored in an immutable, write-once column may omit it; any new instance must cite the immutable column at the call site. (2) Syllabus-parent reads of `easa_subjects`/`easa_topics`/`easa_subtopics` per `docs/security.md` §15 (d). (3) Aggregate member-classification counts over `users` in `get_student_groups_with_counts` per §15 (e). (4) Sitting-RPC reads of `users` per §15 (f). (5) Sitting reads of cancelled `exam_sittings` per §15 (g). (6) The edit/delete writers named in `docs/security.md` §15 (h): own-row read. `docs/security.md` §15 is the authoritative list.
10. **Audit-event INSERT subqueries** — every `INSERT INTO audit_events` block in a SECURITY DEFINER function filters `deleted_at IS NULL` on any user/session/question/membership FK lookup feeding `actor_id`, `actor_role`, or session-derived columns.
11. **Multiple permissive RLS SELECT policies** — permissive policies OR together. A table with more than one permissive SELECT policy needs a per-caller RPC to scope explicitly: `WHERE <owner_col> = (select auth.uid())`, or `WHERE <owner_col> = p_student_id` TOGETHER WITH an `auth.uid() = p_student_id` identity guard (the identity guard alone validates the parameter but leaves a query keyed on another identifier free to read another owner's rows). Admin/org-wide RPCs behind `is_admin()` are exempt. Derive the table set from the DB, not prose: `SELECT tablename FROM pg_policies WHERE schemaname='public' AND cmd IN ('SELECT','ALL') AND permissive='PERMISSIVE' GROUP BY tablename HAVING count(*) > 1` — `ALL` is the unqualified form and permits SELECT, so a `cmd='SELECT'`-only query fails OPEN.
12. **Sibling SECURITY DEFINER RPC guard-set consistency** — before committing, compare the RPC's guard set against ALL siblings in its feature family. Guard classes: `auth.uid()` null-check (7); mode/whitelist guard; soft-delete filter (9); **active-user gate** (`PERFORM 1 FROM users WHERE id = <uid> AND deleted_at IS NULL; IF NOT FOUND THEN RAISE`); ownership scope (11); org/config membership; audit-subquery soft-delete (10); `SET search_path = public, pg_temp`. A guard present in a sibling and absent here is a **gap, not an intentional difference**, unless justified (`is_admin()` RPCs exempt from per-caller scoping; a function reading no soft-deletable table needs no filter; no `audit_events` INSERT means no audit-subquery concern). Introducing a NEW guard class into one member means auditing every other member **in the same commit**. The active-user gate's RAISE token spelling splits by family: exam-session/report/batch-submit plus internal-exam student reads and analytics readers raise `'user not found or inactive'`; VFR-RT/quiz-question-serving raise `'user_not_found_or_inactive'` — match the family you are editing, derive membership by grepping the token in `supabase/migrations/`, never from this list. **Scope: SECURITY DEFINER only** — a SECURITY INVOKER function has RLS evaluated and needs no manual gate when every table it reads carries a `<table>_select_active_caller` policy or is reached through `users`: the `AS RESTRICTIVE` SELECT policies on `private.is_active_user()` (student-owned tables) and `tenant_isolation` (`questions`) exclude a deactivated account; a new student-owned table gets that policy. New functions and policies use `(select private.is_active_user())`; a SECURITY DEFINER caller still RAISEs its family's active-user token when it is false; see `docs/security.md` §11c.
13. **Single-active-session invariant** — at most ONE active (`ended_at IS NULL AND deleted_at IS NULL`) `quiz_sessions` row per student, across all modes: a global partial unique index plus each start RPC raising `another_session_active`. Structural complement to rule 1. Read side: a live internal exam also closes the caller's old answers, reports and explanations (`private.live_exam_mode()`, RESTRICTIVE SELECT `*_not_live_internal_exam` incl. `questions`, `get_quiz_progress`). See `docs/security.md` §11d and §4.
14. **Route Handler reads** — client-initiated reads are GET Route Handlers meeting every requirement in `docs/security.md` § Route Handler reads. A Route Handler never mutates, except `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1).
15. **No Type Casting Unvalidated External Data**
```ts
// ❌ WRONG
const body = input as z.infer<typeof CheckAnswerSchema>

// ✅ CORRECT
const parsed = CheckAnswerSchema.safeParse(input)
if (!parsed.success) return { success: false, error: 'Invalid input' }
const body = parsed.data
```
When casting DB/RPC results via `as unknown as T`, pair the cast with a runtime guard before using the data. `as unknown as` silences TypeScript but creates no runtime guarantee.
```ts
// ❌ WRONG — cast assumes shape, .includes() throws on non-array
const config = (session as unknown as { ids: string[] }).ids
if (!config?.includes(questionId)) { ... }

// ✅ CORRECT — runtime guard matches the assumption
const config = (session as unknown as { ids: unknown }).ids
if (!Array.isArray(config) || !config.includes(questionId)) { ... }
```
**Applies in test files too** — an unguarded cast on an RPC/`.select()` result throws an opaque `TypeError` instead of a clean assertion failure. Guard first: `expect(data).not.toBeNull()` then cast, or `Array.isArray(...)` / `typeof`.
16. **Soft-Delete Filter Requires the Column to Exist**
Only apply `.is('deleted_at', null)` to a table with a real `deleted_at` column — a non-existent column passes mocked Vitest chains, `tsc`, and Biome, and breaks only in production (`42703`). Mechanically enforced at pre-commit + CI (`.claude/hooks/check-soft-delete-guard.mjs`): parses `packages/db/src/types.ts` and blocks `.is('<column>')` on any table missing it, generalized beyond `deleted_at`. `docs/database.md` §3 has the fuller matrix.
17. **Destructure Supabase Mutation Results**
All Supabase mutation calls (`.insert()`, `.update()`, `.delete()`, `.upsert()`) must destructure `{ error }` from the return value — the client never throws on query errors, so awaiting without destructuring silently drops them.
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
**Zero-row no-op check:** any DELETE/UPDATE expected to mutate rows chains `.select('id')` and checks the returned length — Supabase returns 200 OK with zero affected rows on a filter miss or RLS block, so a cross-user or wrong-ID call otherwise silently succeeds.
```ts
// ❌ WRONG — RLS blocks cross-user delete, but returns no error
const { error } = await supabase.from('comments').delete().eq('id', commentId)
if (error) return { success: false }
return { success: true }  // silent no-op if RLS blocked it

// ✅ CORRECT — verify a row was actually deleted
const { data, error } = await supabase.from('comments').delete().eq('id', commentId).select('id')
if (error) return { success: false }
if (!data?.length) return { success: false, error: 'Not found or not owned' }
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
18. **Destructure SELECT Query Results Too**
`.select()` reads follow the same rule — destructuring only `{ data }` silently treats an RLS-blocked or transport-failed query as an empty result (`200 OK` with `null`/`[]`).
Match the surrounding error posture:
- **Server Component query helpers** (e.g. `lib/queries/*`) — `throw new Error(\`Failed to fetch X: ${error.message}\`)`, mirroring the sibling reads in the same file. The throw surfaces via `app/error.tsx` + Sentry.
- **Server Actions** — `console.error` server-side and return a generic domain message (never return `error.message` — see *Sanitize Error Messages Returned to Callers*).
```ts
// ❌ WRONG — RLS-blocked read looks like an empty list
const { data: topics } = await supabase.from('easa_topics').select('id').eq('subject_id', id)
return (topics ?? []).map(...)

// ✅ CORRECT — query helper throws
const { data: topics, error } = await supabase.from('easa_topics').select('id').eq('subject_id', id)
if (error) throw new Error(`Failed to fetch topics: ${error.message}`)
return (topics ?? []).map(...)
```
**`.single()` / `.maybeSingle()` exception:** when a "no rows" result is an expected branch (e.g. computing the next `sort_order` on the first insert), `PGRST116` is not a failure — exempt it explicitly and handle real errors only:
```ts
const { data: maxRow, error } = await supabase
  .from('easa_subjects').select('sort_order').order('sort_order', { ascending: false }).limit(1).single<{ sort_order: number }>()
// PGRST116 (no rows) is the expected first-insert case — only a real error is a failure.
if (error && error.code !== 'PGRST116') {
  console.error('[upsertSubject] sort_order lookup error:', error.message)
  return { success: false, error: 'Failed to create subject' }
}
const sortOrder = (maxRow?.sort_order ?? -1) + 1
```
**Exception:** read-only test/setup helpers may wrap multiple chained reads in a single try/catch when the entire setup is atomic.
19. **`ON CONFLICT` Requires a UNIQUE Inference Target — Validate at Execution, Not Apply**
An `INSERT ... ON CONFLICT (col, ...) [WHERE pred] DO ...` needs a **UNIQUE** index/constraint matching exactly that column set. A plain `CREATE INDEX` (non-unique) does **not** qualify — Postgres raises `42P10`.
**Which constraint class arbitrates which form:**

| Form | Valid arbiter | Notes |
|---|---|---|
| `ON CONFLICT DO NOTHING` (no `conflict_target`) | any usable constraint or unique index, **including exclusion constraints** | Only `NOT DEFERRABLE` constraints and unique indexes are usable as arbiters. |
| `ON CONFLICT (col, …) DO NOTHING` / `DO UPDATE` (column inference) | a matching **NOT DEFERRABLE UNIQUE** constraint or index | An exclusion constraint **cannot** arbitrate a `DO UPDATE`; `42P10` otherwise. |
| `EXCEPTION WHEN unique_violation` (`23505`) | a **UNIQUE** constraint or index specifically | An exclusion constraint raises `exclusion_violation` (`23P01`) instead — a `unique_violation` handler never fires for it. |

A replay/idempotency branch is only *reachable* when its arbiter above actually exists, so any comment asserting replay behaviour depends on that constraint as much as on the function body.
Inside a **plpgsql function body**, the inference target is **not validated at `CREATE OR REPLACE FUNCTION` time — only at execution**: `supabase db reset` applies clean and a structural grep confirms the clause, yet the function throws `42P10` on first run. Clean apply + structural grep is **insufficient** for any plpgsql body with `ON CONFLICT`, `EXECUTE format(...)`, regex literals, or other deferred-validation SQL — you must **execute the function** before trusting it.
Other execution-only failure modes (illustrations, not a checklist — any plpgsql body validated at EXECUTION):
- **`42702` ambiguous column** — an unqualified column shadowed by a same-named `RETURNS TABLE` OUT
  parameter. Always alias the source table: `FROM users u WHERE u.id = (select auth.uid())`.
- **`42804` result-type mismatch** — dropping a `::int` cast on an aggregate feeding a
  `RETURNS TABLE (col int)` widens it to `bigint`. Keep the cast when touching such an aggregate.
- **`23502` NOT NULL** — NULL propagating through a helper (`normalize_answer(NULL)`) into a NOT NULL
  column. Coalesce at the call site; check whether sibling callers already do.

Before using `ON CONFLICT (cols) [WHERE pred]`, confirm a matching **UNIQUE** index exists AND is non-deferrable (`indisunique = true AND indimmediate = true`) — a `DEFERRABLE` unique constraint passes an `indisunique`-only check while unusable as an arbiter. If making an existing index unique requires destructive de-duplication, prefer a guarded `IF EXISTS (...) THEN RETURN; END IF;` pre-check instead.
20. **Sanitize Error Messages Returned to Callers**
Every `if (error)` in a Server Action or exported function/SDK wrapper must match a known code (e.g. `23505`, `PGRST116`) and return a domain-specific message, or log server-side and return a generic string. Never return `error.message` through an exported result type — it can expose internal implementation details.
```ts
// ❌ WRONG — raw DB error leaked to client
if (error) return { success: false, error: error.message }

// ✅ CORRECT — log server-side, return generic string
if (error) {
  console.error('[actionName] DB error:', error.message)
  return { success: false, error: 'Failed to save question' }
}
```
21. **Escape Dynamic Values in HTML/SVG/XML Templates**
Any HTML/SVG/XML template-literal builder must escape caller-supplied or DB-derived parameters with an HTML-entity escape helper before interpolation — even when current call sites are server-trusted. Escape at the interpolation site, not the call sites: a future caller is the injection vector.
```ts
// ❌ WRONG — DB-derived value interpolated raw into SVG markup
return `<text x="10" y="20">${question.prompt}</text>`

// ✅ CORRECT — escape at the interpolation site. esc() is an HTML-entity escaper —
// apps/web/lib/email/templates/internal-exam-code.ts exports `esc`; apps/web/scripts/seed-quiz-setup-eval.ts defines a local `esc`.
return `<text x="10" y="20">${esc(question.prompt)}</text>`
```
22. **Log Every Error Path, Including Rollbacks**
Every error path, including compensating (rollback) paths, must emit `console.error` before returning — a silent rollback failure leaves an inconsistent state with no signal.
```ts
// ❌ WRONG — rollback failure is invisible
if (insertErr) {
  await adminClient.auth.admin.deleteUser(authData.user.id)
  return { success: false, error: 'Failed to create student' }
}

// ✅ CORRECT — rollback failure is logged
if (insertErr) {
  console.error('[createStudent] Profile insert failed:', insertErr.message)
  const { error: rollbackErr } = await adminClient.auth.admin.deleteUser(authData.user.id)
  if (rollbackErr) {
    console.error('[createStudent] Rollback failed — orphaned auth user:', authData.user.id, rollbackErr.message)
  }
  return { success: false, error: 'Failed to create student' }
}
```
23. **No Hardcoded Supabase URLs**
Never hardcode Supabase project-ref URLs. Derive from `process.env.NEXT_PUBLIC_SUPABASE_URL` (client) or server-only env vars (Server Actions) — a hardcoded URL breaks local dev (`http://localhost:54321`).
24. **Re-throw Redirect Errors in Server Component Catch Blocks**
Next.js uses throw-based control flow for `redirect()` and `notFound()`. Any `catch` block wrapping such a call must re-throw them: `unstable_rethrow(error)` from `next/navigation`, first statement in the `catch`. A bare `catch {}` that does not check turns a redirect into a 500 or stale render.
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
## When the security-auditor agent runs
On every `git push` via Lefthook pre-push hook. Blocks on CRITICAL and HIGH findings. Audits the whole branch of each pushed ref. See `.claude/agents/security-auditor.md` for full checklist.
