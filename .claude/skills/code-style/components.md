## 1. File Size Limits
Limits are data: `.claude/limits.json`, enforced by `.claude/hooks/check-file-size-guard.mjs` at pre-commit and in CI.
Never restate a cap VALUE from `limits.json` in PROSE as a claim about that cap; reviewers flag it.
- **RATCHET, not a gate.** Fails on a NEW over-limit file; on a grandfathered one whose count no
  longer EXACTLY matches its `baseline` row, in EITHER direction; and on a stale `baseline` row
  (its file gone, now compliant, or excluded). Pre-existing violations are frozen in `limits.json`
  `baseline`. A SHRINK must be RECORDED via `check-file-size-guard.mjs --update-baseline`. A GROWTH
  needs an argument in the PR body — the guard prints it as a `+` line. Green means *you did not
  make it worse*, never *the repo is clean*.
  `--update-baseline` rewrites the whole file through `JSON.stringify`. Take the rows it computes,
  apply them as TEXT, check `git diff --numstat`.
- The suppression marker is unavailable for a broken invocation — that route exits 2, not 1, so a
  waiver can never stand in for a check that did not run.
- **`'use server'` defines a Server Action file, not the `actions/` folder.** A helper beside an
  action is ungraded; a Server Action outside `actions/` still takes the action cap.
- The guard grades SQL migrations and `'use server'` files only. Other TS/TSX files have no file-length cap; function length is Biome's limit (§3), off in the paths §3 excludes.

**Same-commit extraction.** If a change grows a SQL migration or a `'use server'` file already
at/over its cap — or within ~10 lines — include the extraction in the SAME commit. Does NOT apply to
an unsplittable-DDL migration (see the note on the SQL migration rule in `.claude/limits.json`). Run
`wc -l` on every such file you plan to grow during Plan Validation and budget the split up front.
**The golden rule:** if you need to scroll to understand a file, it's too long.
A page file should look like this:
```tsx
// app/dashboard/page.tsx — CORRECT: pure composition, no logic
import { getProgressData } from '@/lib/queries/progress'
import { DashboardHeader } from './_components/dashboard-header'
import { SubjectGrid } from './_components/subject-grid'

export default async function DashboardPage() {
  const subjects = await getProgressData()
  return (
    <main>
      <DashboardHeader />
      <SubjectGrid subjects={subjects} />
    </main>
  )
}
```

---
## 2. Component Rules
### Single Responsibility
One component does one thing. If you can describe what a component does and need the word "and", split it.
```
✅ QuestionCard          — displays a single question
✅ AnswerOptions         — handles option selection + submit
✅ FeedbackPanel         — shows result after submission
❌ QuestionWithAnswersAndFeedback  — does all three
```
### No Business Logic in Components
Components handle display and user interaction. All logic lives elsewhere.
```tsx
// ❌ WRONG — logic inside component
export function SubjectCard({ subjectId }: Props) {
  const [mastery, setMastery] = useState(0)
  useEffect(() => {
    supabase.from('student_progress')
      .select('mastery_percentage')
      .eq('subject', subjectId)
      .then(({ data }) => setMastery(data?.[0]?.mastery_percentage ?? 0))
  }, [subjectId])
  return <div>{mastery}%</div>
}

// ✅ CORRECT — data fetched in Server Component or hook, component just renders
export function SubjectCard({ mastery }: Props) {
  return <div>{mastery}%</div>
}
```
### Extract at 3 Repetitions
If a JSX pattern appears 3+ times, extract it into a component.
### `'use client'` Boundary — Push Down, Not Up
Default to Server Components. Add `'use client'` only at the lowest component that needs interactivity.
```
✅ Page (server) → Section (server) → InteractiveButton (client)
❌ Page (client) → everything is client-side rendered
```
### UI Rules — Redesign (#1416)
Enforced by prevention (Decision 111) and a class-scan guard for class tokens (Decision 212).
- Font is Geist only. `apps/web/app/globals.css` maps `--font-mono` to `--font-sans` and sets `code`/`kbd`/`samp`/`pre` to `font-family: inherit`. Use `tabular-nums` where digits must align.
- Raw `<button>`, `<input>`, `<select>`, `<textarea>`, `<h1>`, `<h2>`, `<h3>` outside test files — use `Button`, `Input`, `Select`, `Textarea`, `Heading`. Biome `noRestrictedElements` (error); a deliberate exception, `components/ui/**` included, is a per-line `biome-ignore` naming its reason or issue.
- `window.confirm|alert|prompt` and bare `confirm|alert|prompt` — use `ConfirmDialog`. Biome `noJsRestrictedProperties` / `noRestrictedGlobals` (error).
- Reduced motion: one global `prefers-reduced-motion: reduce` rule in `apps/web/app/globals.css`. No per-class `motion-reduce:` needed.
- Every page directory (one with `page.tsx`) has its own `error.tsx` and `loading.tsx`. `apps/web/app/segment-boundaries.test.ts` fails on a new gap and on a listed gap that is fixed.
- Tailwind palette colour classes (e.g. `bg-red-500`) — use theme tokens. `apps/web/app/tokens.css` resets every stock hue, so a hue class compiles to nothing; white and black stay.
- Class tokens (spacing steps, z-index, border/ring widths, `/NN` colour modifiers, arbitrary values, stock names of reset namespaces, raw radius and text sizes, native `title=`, numeric `strokeWidth`, email hex) — `.claude/hooks/check-design-tokens.mjs` at pre-commit and CI (Decision 212); exceptions go in its allowlist with a reason and owner.
- Design reference: Apple Human Interface Guidelines (https://developer.apple.com/design/human-interface-guidelines/).

---
## 3. Function Rules
### Max 30 Lines Per Function
If a function is longer than 30 lines, extract steps into named helper functions. Named helpers are self-documenting. Biome enforces 50 lines/function and 3 params (`biome.json`; tests, e2e, `__integration__`, `lib/integration-support`, `apps/web/scripts`, `.claude/**` excluded); the 30-line target is reviewer-judged.
```ts
// ❌ WRONG — 60-line function doing everything
export async function checkAnswer(input: unknown) {
  // validation (10 lines)
  // auth check (8 lines)
  // fetch question (6 lines)
  // check correctness (10 lines)
  // update FSRS (15 lines)
  // write audit log (8 lines)
  // return result (3 lines)
}

// ✅ CORRECT — orchestrator + focused helpers
export async function checkAnswer(input: unknown) {
  const parsed = CheckAnswerSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: 'Invalid input' }
  const { questionId, sessionId, selectedOptionId } = parsed.data
  const supabase = await createServerSupabaseClient()
  const student = await verifySessionUser(supabase)
  if (!student) return { success: false, error: 'Not authenticated' }
  const isCorrect = await isCorrectOption(questionId, selectedOptionId)
  await updateFsrsState(student.id, questionId, isCorrect)
  await logAuditEvent({ type: 'quiz.answer_submitted', actorId: student.id, ... })
  return { isCorrect, explanation: await getExplanation(questionId) }
}
```
**At the boundary:** Server Action orchestrators (30–35 lines) are acceptable when each line is a single responsibility (validation, auth, RPC call, side effect). If adding a new step requires scrolling, extract it.
**Exception — React render/return bodies (pure JSX composition).** A React function-component or custom-hook **render/return body** may reach **30–35 lines** when the body is **pure JSX/element composition** — laying out and wiring child elements/props — with **no branching logic and no data transformation**. This mirrors the Server-Action-orchestrator boundary above (each line one responsibility).
The exception is **hard-bounded at 35 lines**: anything past 35 is still a violation, and any non-composition logic disqualifies the whole body regardless of length. If the body needs an `if`/loop/`.map` **with logic** (a conditional branch, a computed value, a data reshape), the cap stays 30 and the logic is extracted into a helper or a child component. A bare `.map(item => <Row key={item.id} {...item} />)` rendering a list is composition (allowed); a `.map` that computes or transforms is logic (not allowed).
### Max 3 Parameters
If a function needs more than 3 parameters, use an options object.
```ts
// ❌ WRONG
function scheduleReview(userId, questionId, wasCorrect, responseTime, sessionId) {}

// ✅ CORRECT
function scheduleReview(opts: {
  userId: string
  questionId: string
  wasCorrect: boolean
  responseTime: number
  sessionId: string
}) {}
```
**Exception:** a function whose parameters each map to a distinct domain role may exceed 3 with `// biome-ignore lint/complexity/useMaxParams: <reason>`.
### Early Returns Over Nesting
Fail fast. Avoid deeply nested if/else chains.
```ts
// ❌ WRONG — 3 levels deep
function processResult(session: Session | null) {
  if (session) {
    if (session.status === 'active') {
      if (session.answeredCount < session.totalQuestions) {
        return getNextQuestion(session)
      }
    }
  }
  return null
}

// ✅ CORRECT — flat, readable
function processResult(session: Session | null) {
  if (!session) return null
  if (session.status !== 'active') return null
  if (session.answeredCount >= session.totalQuestions) return null
  return getNextQuestion(session)
}
```
### Max Nesting: 3 Levels
Functions, loops, conditionals — count the levels of indent. At 4+, extract.
---
## 4. File and Folder Organisation
### Feature-Based, Not Type-Based
```
// ❌ WRONG — type-based (everything scattered)
components/
  QuestionCard.tsx
  SubjectGrid.tsx
  FeedbackPanel.tsx
hooks/
  useQuestion.ts
  useProgress.ts
types/
  question.ts
  progress.ts

// ✅ CORRECT — feature-based (related things co-located)
app/
  quiz/
    _components/
      question-card.tsx
      answer-options.tsx
      feedback-panel.tsx
    _hooks/
      use-quiz-session.ts
    actions/
      check-answer.ts   ← a Server Action file ('use server')
    page.tsx
  dashboard/
    _components/
      subject-grid.tsx
    page.tsx
```
### Import Boundaries
Imports: apps/web → packages/*; packages/db and packages/ui never import apps/web or each other; apps/web/lib has no .tsx.
### Naming Conventions
| Thing | Convention | Example |
|-------|-----------|---------|
| React component file | `kebab-case.tsx` | `question-card.tsx` |
| Component export | `PascalCase` | `export function QuestionCard` |
| Hook file | `use-*.ts` | `use-quiz-session.ts` |
| Server Action file | `kebab-case.ts` in an `actions/` folder (older folders still hold `actions.ts`) | `check-answer.ts` |
| Utility file | `kebab-case.ts` | `format-score.ts` |
| Type file | `types.ts` | per feature folder |
| Constants | `SCREAMING_SNAKE_CASE` | `MAX_QUIZ_QUESTIONS` |
| Zod schema | `PascalCase` + `Schema` | `StartQuizSessionSchema` |
| Server Action result type | `…Result` | `VoidCodeResult` |
| DB table, column, RPC | unquoted `snake_case` (≤63 bytes) | `quiz_sessions`, `start_vfr_rt_exam_session` |
| DB migration | `YYYYMMDDHHMMSS_description.sql` (R-MIG-04) | `20260311000001_initial_schema.sql` |
### No Barrel Files (index.ts re-exports)
Barrel files break tree-shaking, slow TypeScript, and create circular dependency risks. Biome `performance/noBarrelFile` flags value re-exports; a type-only barrel (`export type … from`) is reviewer-checked.
```ts
// ❌ WRONG — packages/ui/src/index.ts re-exporting everything
export * from './question-card'
export * from './answer-options'
export * from './feedback-panel'

// ✅ CORRECT — import directly
import { QuestionCard } from '@repo/ui/question-card'
```
