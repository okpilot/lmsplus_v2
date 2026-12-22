## 5. TypeScript Rules
### No Deprecated React Event Types
`React.FormEvent` is deprecated in React 19. Use `React.SubmitEvent<HTMLFormElement>` for form submit handlers.
```tsx
// ❌ WRONG — deprecated in React 19
function handleSubmit(e: React.FormEvent) { ... }
function handleSubmit(e: React.FormEvent<HTMLFormElement>) { ... }

// ✅ CORRECT
function handleSubmit(e: React.SubmitEvent<HTMLFormElement>) { ... }
```
### Mark Component Props as `Readonly`
React function-component props are an immutable contract. Wrap the props parameter's type in `Readonly<…>`, covering both inline-object and named-type annotations.
```tsx
// ❌ WRONG — mutable props
export function QuestionCard({ prompt }: { prompt: string }) { ... }
function ActivePracticeBanner({ session }: ActivePracticeProps) { ... }

// ✅ CORRECT — Readonly props
export function QuestionCard({ prompt }: Readonly<{ prompt: string }>) { ... }
function ActivePracticeBanner({ session }: Readonly<ActivePracticeProps>) { ... }
```
Applies to every React function component, including `page.tsx`/`layout.tsx` default exports (their `params`/`searchParams`/`children` props), `_components/*.tsx`, and `apps/web/components/**`.
Enforced by Biome plugin `biome-plugins/readonly-props.grit` (error; tests excluded) and the CI reviewer. Plugin limits: generic components, `memo`/`forwardRef` wrappers `function` expressions and variable-typed arrows (`const X: FC<P> =`) are not checked; a `Readonly<...>` alias still needs `Readonly<Props>` at the parameter.
### No `any`
Use `unknown` with narrowing, or define the correct type.
```ts
// ❌ WRONG
function processData(data: any) { return data.value }

// ✅ CORRECT
function processData(data: unknown) {
  if (typeof data === 'object' && data !== null && 'value' in data) {
    return (data as { value: string }).value
  }
}
```
### No Non-Null Assertions Without Comment
```ts
// ❌ WRONG
const userId = session.user!.id

// ✅ CORRECT — justified with why it's safe
// requireAuthUser() above redirects when there is no session
const userId = session.user!.id
```
- No Type Casting Unvalidated External Data → R-INPUT-03 in `.claude/skills/security/input-rules.md`
### Fan-Out/Dispatch: Guard Array-Valued Fields with `Array.isArray`
In any fan-out/dispatch function that switches on a discriminated question-type tag and maps an optional array-valued field into a submission row, gate the field with `Array.isArray(x)` — never a bare truthy or length-only check. The two bare forms fail differently: `if (x && x.length > 0)` routes an EMPTY array to the default path (`[]` is truthy but length 0). `if (x)` avoids that specific failure — it lets `[]` through to the array branch — but it still isn't an array check: any other truthy non-array value reaches the array branch too. A string, or an object with no callable `map`, throws at `.map()`; an object that happens to define one can produce a wrong submission row without throwing at all. `Array.isArray(x)` is the only form correct for both cases.
```ts
// ❌ WRONG — empty array is truthy; a length-only check drops the empty case down a wrong branch
if (a.blankAnswers && a.blankAnswers.length > 0) row.blanks = a.blankAnswers.map(...)

// ✅ CORRECT — Array.isArray keeps the empty array in the array branch, not a wrong default
if (Array.isArray(a.blankAnswers)) row.blanks = a.blankAnswers.map(...)
```
When adding a NEW question-type branch, copy the guard shape from an EXISTING array-valued branch, not the nearest branch by position.
- Soft-Delete Filter Requires the Column to Exist → `.claude/rules/security.md` rule 16
### Prefer `type` Over `interface`
Use `interface` only for objects that will be extended/implemented. Use `type` for everything else.
- Destructure Supabase Mutation Results → R-ENTRY-04 in `.claude/skills/security/entry-rules.md`
- Destructure SELECT Query Results Too → R-ENTRY-04 in `.claude/skills/security/entry-rules.md`
- Run Every New Function Before Push → R-MIG-05 in `.claude/skills/supabase-rls/SKILL.md`
### PostgREST Embedded Resources: Use `!` (FK-hint), Not `:` (alias)
`:` aliases the result key but does NOT expand a foreign key — on resolution failure (FK ambiguous, schema drift) it returns null silently. Use `!fk_column_name` to hint the FK explicitly; resolution failures then error loudly.
```ts
// ❌ WRONG — `:` is an alias, returns null on resolution failure
.select('id, consumed_session_id, quiz_sessions:consumed_session_id (ended_at)')

// ✅ CORRECT — `!` is the FK hint, errors loudly on resolution failure
.select('id, consumed_session_id, quiz_sessions!consumed_session_id (ended_at)')
```
Same shape applies to nested resources, joined columns, and renamed embeds. Reserve `:` for genuine column-rename in the result, never as a substitute for `!` on FK expansion.
### Coerce BIGINT / NUMERIC Columns with `Number()`
PostgREST serializes `BIGINT` (`int8`), `NUMERIC`, and `DECIMAL` columns as JSON **strings**, not numbers — to preserve precision. Reading them into a `number`-typed field without coercion produces silent bugs: `===`/`<`/`>` comparisons fail (`"1" === 1` is `false`), arithmetic yields `NaN`, and `.toFixed()` throws. Coerce with `Number()` at the read site, before any comparison, arithmetic, or method call. Preserve `null` explicitly (`Number(null)` is `0`, not `null`).
```ts
// ❌ WRONG — total_count is BIGINT, arrives as "42"; the singular check never fires
const totalCount = rows[0]?.total_count ?? 0
if (totalCount === 1) renderSingular()        // "1" === 1 is false

// ✅ CORRECT — coerce at the read site
const totalCount = Number(rows[0]?.total_count ?? 0)

// ✅ CORRECT — NUMERIC with null preserved
scorePercentage: r.score_percentage === null ? null : Number(r.score_percentage)
```
Type the wire shape honestly (`count: number | string`) so a future reader can't strip the coercion thinking TypeScript already guarantees a number.
- Sanitize Error Messages Returned to Callers → R-ENTRY-05 in `.claude/skills/security/entry-rules.md`
- Escape Dynamic Values in HTML/SVG/XML Templates → R-INPUT-06 in `.claude/skills/security/input-rules.md`
- Log Every Error Path, Including Rollbacks → R-ENTRY-05 in `.claude/skills/security/entry-rules.md`
- No Hardcoded Supabase URLs → `.claude/rules/security.md` rule 23
### Export Types Next to Their Functions
```ts
// actions.ts
export type ScoreAnswerResult = { isCorrect: boolean; explanation: string }

export async function scoreAnswer(...): Promise<ScoreAnswerResult> { ... }
```
