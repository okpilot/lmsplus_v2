## 6. Next.js App Router Patterns
### R1 — Server-Initiated Reads: Server Components
```tsx
// ✅ CORRECT — no useEffect, no loading state, no client-side fetch
export default async function DashboardPage() {
  const progress = await getStudentProgress()  // direct DB call, server-side
  return <SubjectGrid subjects={progress.subjects} />
}
```
### R2 — Client-Initiated Reads: GET Route Handler
Reads started after render (interaction, focus, polling) go through a GET Route Handler that follows `docs/security.md` § Route Handler reads. Never a Server Action. Existing Server Action reads (first: #1527) migrate when next reworked; editing one does not require migrating it.
### R3 — Mutations: Server Actions Only
```ts
// ✅ CORRECT
'use server'
export async function submitAnswer(input: unknown) { ... }
```
### R4 — No `useEffect` for Data Fetching
Use R1 or R2. `useEffect` is for hydration guards and external-system sync.
### R5 — No Mutating Route Handlers
NEVER create a Route Handler that mutates. Exceptions: `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1). Enforced by Biome plugin `biome-plugins/no-mutation-route.grit` (limits: `export { x as POST }` re-exports, type-annotated `export const POST: T =` and later declarators of a multi-declarator export are not checked); exceptions take `// biome-ignore lint/plugin: <reason>`.
### R6 — Cite Before Adding Cache, TTL, Timeout, Retry or Module-Level Store
Cite in the PR body the Next/React/Supabase doc page that lacks the behaviour.
### Approved `useEffect` Pattern: Hydration Guard
`useEffect` is valid and required for guarding client-only interactions against SSR hydration mismatches. It is not data fetching.
```tsx
// ✅ CORRECT — prevents hydration mismatch on client-only state
const [hydrated, setHydrated] = useState(false)
useEffect(() => { setHydrated(true) }, [])
if (!hydrated) return <Skeleton />
```
Use this pattern when a component's initial render differs between server and client (e.g., reading `localStorage`, `window`, or client-only browser APIs).
- Re-throw Redirect Errors in Server Component Catch Blocks → `.claude/rules/security.md` rule 24
### Mirror Callback-Critical State in a Ref (stale-closure guard)
A React state variable read inside a callback captures the **render-time snapshot** — stale if the callback can fire before the next render commits (hook-stored handlers, timers, async continuations). Mirror callback-critical state in a `useRef` and read `ref.current` inside the callback. Danger case: one callback in a hook updates state via `setState`; a different callback in the same hook, same closure, reads it before the next render — and gets the stale snapshot.
```tsx
// ❌ WRONG — wrappedNavigateTo closes over the render-time `feedback`; if the user
// answers then immediately navigates, the checkpoint persists the pre-answer Map.
function useExamNavigation() {
  const wrappedNavigateTo = (i: number) => {
    checkpoint(currentAnswer, idx, feedback)   // stale: last render's `feedback`
    navigateTo(i)
  }
  return { wrappedNavigateTo }
}

// ✅ CORRECT — the produce-site eagerly mirrors into a ref; the read-site reads
// ref.current, so it sees the latest value even before React re-renders.
function useExamNavigation() {
  const feedbackRef = useRef<FeedbackMap>(new Map())
  const onAnswerRecorded = (a: Answer, fb: FeedbackMap) => {
    feedbackRef.current = fb                    // produce-site updates the ref
  }
  const wrappedNavigateTo = (i: number) => {
    checkpoint(currentAnswer, idx, feedbackRef.current)   // read-site reads the live value
    navigateTo(i)
  }
  return { onAnswerRecorded, wrappedNavigateTo }
}
```
The same applies to any scalar captured across a hook split (e.g. a `currentIndex` read in a save handler defined in a different hook). When in doubt: if a value is read inside a callback and also changes via `setState`, mirror it.
When the latest committed value is sufficient, a ref read only inside an Effect (or a callback the Effect registers) uses `useEffectEvent` instead; keep the eagerly updated ref when that callback must see a value before the next commit. Handler and async reads keep the mirrored ref.
### Await Server Actions Before Terminal Navigation
A **terminal navigation** (`router.push`/`replace`, `window.location.assign` to a page the user can't return to) must be the **last statement** on its path. `router.refresh()` is not terminal — it revalidates in place, so a racing Server Action can't cancel it. Sequencing a Server Action before a terminal nav is not sufficient: a slow revalidation can still cancel the pending soft-nav even when invoked first.
- **Critical mutations** (must settle before leaving, e.g. `discardQuiz`): **await** before the terminal navigation.
- **Non-critical cleanup** (e.g. an analytics ping — `logQuizExit`, illustrative): fire it before the nav at minimum; bound a slow one (`Promise.race` + timeout) and pair with a `window.location.assign` fallback.
```ts
// ❌ WRONG — a Server Action fired AFTER the terminal navigation can cancel the soft-nav
router.replace('/app/quiz')
discardQuiz({ sessionId }).catch(() => {})

// ✅ CORRECT — await the critical mutation; non-critical cleanup fires before; nav is last
logQuizExit().catch(() => {})                              // non-critical: fire before nav
await discardQuiz({ sessionId }).catch(() => {})           // critical: await to settle (best-effort)
router.replace('/app/quiz')                                // terminal nav: last statement

// ✅ CORRECT — no critical mutation; non-critical cleanup fires before, nav is last (save path)
logQuizExit().catch(() => {})
router.push('/app/quiz')
```
`.catch(() => {})` above is for **ordering**, not a success guarantee — best-effort cleanup navigates regardless of outcome. When success IS a precondition, branch on the error instead of swallowing it. A sync state update (e.g. `setLoading(false)`) between action and nav is fine — not a Server Action, doesn't displace the nav as the last effectful statement.
### Synchronous Re-Entry Guard for Multi-Source Async Handlers
An async handler firing from **more than one source** (timer, click, keyboard, form submit) must gate re-entry with a **synchronous `useRef` one-shot lock**, checked-and-set before the first `await`. Async state (`useState`, `isPending`) is **not** a valid lock — a window exists where two sources both read stale "not pending" and both run the action. `disabled={pending}` only blocks the button path; a timer bypasses it.
```tsx
// ❌ WRONG — isPending/loading is async; a timer fire + a click in the same tick both pass
const [isPending, startTransition] = useTransition()
function handleSubmit() {
  if (isPending) return          // stale until React commits — both callers proceed
  startTransition(() => submit())
}

// ✅ CORRECT — useRef is synchronous; the second caller sees current=true immediately
const submittedRef = useRef(false)
function handleSubmit() {
  if (submittedRef.current) return
  submittedRef.current = true     // set before any await/transition
  startTransition(async () => {
    try { await submit() }
    catch { submittedRef.current = false }   // reset ONLY on the retryable failure path
  })
}
```
Reset `ref.current = false` only on a **retryable failure**; omit the reset when the action is terminal (so a late duplicate can't re-fire after success). For an early-returning validator, set the ref **after** validation passes, never on the early-return.
