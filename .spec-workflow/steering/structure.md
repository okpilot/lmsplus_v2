# Project Structure

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

## Directory Organization

```
lmsplusv2/                          # Monorepo root (Turborepo + pnpm)
├── apps/
│   └── web/                        # Next.js App Router application
│       ├── app/                    # App Router pages and layouts
│       │   ├── _components/        # Shared app-level components
│       │   ├── app/                # Protected routes (auth-gated via proxy.ts)
│       │   │   ├── _components/    # Shared protected-area components
│       │   │   ├── _hooks/         # Shared protected-area hooks
│       │   │   ├── _types/         # Shared protected-area types
│       │   │   ├── admin/          # Admin features
│       │   │   │   ├── dashboard/  # Admin dashboard (student overview)
│       │   │   │   ├── exam-config/ # Per-subject mock exam configuration
│       │   │   │   ├── internal-exams/ # Internal exam codes, attempts & sittings
│       │   │   │   ├── questions/  # Question editor (CRUD)
│       │   │   │   ├── students/   # Student manager (CRUD)
│       │   │   │   └── syllabus/   # Syllabus manager (CRUD)
│       │   │   ├── dashboard/      # Student dashboard
│       │   │   ├── internal-exam/  # Student internal exam entry (code-based)
│       │   │   ├── quiz/           # Quiz trainer (core feature)
│       │   │   │   ├── _components/
│       │   │   │   ├── _hooks/
│       │   │   │   ├── actions/    # Server Actions (per-action files)
│       │   │   │   ├── report/     # Quiz report page
│       │   │   │   ├── session/    # Active quiz session page
│       │   │   │   └── types.ts    # Feature-scoped types
│       │   │   ├── progress/       # Progress tracking
│       │   │   ├── reports/        # Historical reports
│       │   │   ├── settings/       # User settings
│       │   │   ├── vfr-rt/         # VFR RT training (practice setup/report)
│       │   │   └── vfr-rt-exam/    # VFR RT exam Server Actions
│       │   ├── auth/               # Auth pages (login, callback, password reset)
│       │   ├── consent/            # GDPR consent page
│       │   └── legal/              # Terms, privacy policy
│       ├── lib/                    # Shared logic (not components)
│       │   ├── audit/              # Auth audit-event recording
│       │   ├── auth/               # Auth guards (verifySessionUser, requireAuthUser, requireAdmin, requireStaff)
│       │   ├── consent/            # Consent helpers
│       │   ├── constants/          # Shared constants (exam modes)
│       │   ├── email/              # Email sending (Resend) + templates
│       │   ├── gdpr/               # GDPR utilities
│       │   ├── grading/            # Answer normalization for grading
│       │   ├── integration-support/ # Integration-test harness + fixtures
│       │   ├── queries/            # Read-only query functions
│       │   ├── utils/              # General utilities
│       │   ├── supabase-rpc.ts     # RPC paging helpers
│       │   └── utils.ts            # Misc shared utils
│       ├── scripts/                # Import and seed scripts
│       ├── e2e/                    # Playwright E2E specs
│       │   └── redteam/            # Security red-team specs
│       └── proxy.ts                # Next.js middleware (auth/consent gating)
│
├── packages/
│   ├── db/                         # Database package
│   │   └── src/
│   │       ├── client.ts           # Anon Supabase client (browser)
│   │       ├── server.ts           # Server Supabase client (SSR)
│   │       ├── middleware.ts        # Middleware Supabase client
│   │       ├── admin.ts            # Service role client (ONLY location for service key)
│   │       ├── schema.ts           # Zod validation schemas
│   │       ├── import-schema.ts    # ECQB import schemas
│   │       ├── database.ts         # Database type: generated + NULL-accepting RPC args
│   │       └── types.ts            # Generated Supabase types
│   ├── ui/                         # Shared shadcn/ui components
│   └── typescript-config/          # Shared tsconfig presets
│
├── supabase/
│   └── migrations/                 # Forward-only SQL migrations (timestamped)
│
├── docs/                           # Project documentation
│   ├── decisions.md                # Architecture decision ledger
│   ├── database.md                 # Full schema + RPC reference
│   └── security.md                 # Binding security rules
│
├── .claude/                        # Claude Code agent system
│   ├── agents/                     # Agent definitions
│   ├── rules/                      # Binding rules (code-style, security)
│   ├── skills/                     # Skills (review-gate, github-projects, nextjs-patterns, supabase-rls, redteam, tdd)
│   └── commands/                   # Custom slash commands
│
├── .work/                          # Gitignored working notes (plans, handovers, triage)
│
├── .spec-workflow/                 # Spec-driven development artifacts
│   ├── steering/                   # Steering documents (this file)
│   ├── specs/                      # Feature specifications (new ones gitignored)
│   ├── approvals/                  # Approval records
│   ├── templates/                  # Document templates
│   └── user-templates/             # User-customized templates
│
├── biome.json                      # Biome lint + format config
├── turbo.json                      # Turborepo pipeline config
├── lefthook.yml                    # Git hooks (pre-commit, commit-msg, pre-push)
├── pnpm-workspace.yaml             # pnpm workspace definition
└── sonar-project.properties        # SonarCloud configuration
```

### Feature folder anatomy

Every feature under `app/app/` follows this pattern:

```
feature/
├── _components/          # Private components (underscore = not a route)
│   ├── feature-card.tsx
│   └── feature-card.test.tsx
├── _hooks/               # Private hooks
│   ├── use-feature.ts
│   └── use-feature.test.ts
├── actions/              # Server Actions (one file per action or actions.ts)
│   ├── check-answer.ts
│   └── check-answer.test.ts
├── types.ts              # Feature-scoped type definitions
├── page.tsx              # Route page (composition only)
└── loading.tsx           # Suspense fallback
```

### Private directory prefix

Directories prefixed with `_` (underscore) are not treated as route segments by Next.js App Router. Use `_components/`, `_hooks/`, `_types/` for feature-private code that should not create URL routes.

## Naming Conventions

### Files

| Category | Convention | Example |
|----------|-----------|---------|
| React component | `kebab-case.tsx` | `question-card.tsx` |
| Hook | `use-*.ts` | `use-quiz-session.ts` |
| Server Action | `actions.ts` or `kebab-case.ts` in `actions/` | `actions/check-answer.ts` |
| Utility/helper | `kebab-case.ts` | `format-score.ts` |
| Type definitions | `types.ts` | per feature folder |
| Test file | `*.test.ts` or `*.test.tsx` | `question-card.test.tsx` |
| SQL migration | `YYYYMMDDHHMMSS_description.sql` | `20260311000001_initial_schema.sql` |
| Config files | standard names | `biome.json`, `turbo.json` |

### Code

| Category | Convention | Example |
|----------|-----------|---------|
| Component export | `PascalCase` | `export function QuestionCard` |
| Function/method | `camelCase` | `submitAnswer`, `requireAuthUser` |
| Type/interface | `PascalCase` | `type QuizSession = ...` |
| Constants | `SCREAMING_SNAKE_CASE` | `MAX_QUIZ_QUESTIONS` |
| Variables | `camelCase` | `const studentId = ...` |
| Zod schemas | `PascalCase` + `Schema` suffix | `CheckAnswerSchema` |
| Server Action results | `PascalCase` + `Result` suffix | `type ScoreAnswerResult` |
| DB table names | `snake_case` (plural) | `quiz_sessions`, `student_responses` |
| RPC function names | `snake_case` | `get_quiz_questions`, `finish_quiz_session` |

### Prefer `type` over `interface`

Use `type` for all type definitions. Reserve `interface` only for objects that will be extended or implemented by classes.

## Import Patterns

### Import order

1. External packages (`react`, `next`, `@supabase/supabase-js`)
2. Internal monorepo packages (`@repo/db`, `@repo/ui`)
3. Project absolute imports (`@/lib/...`, `@/app/...`)
4. Relative imports (`./`, `../`)

### Package aliases

| Alias | Resolves to |
|-------|-------------|
| `@repo/db` | `packages/db/src/` — import specific files, not barrel |
| `@repo/ui` | `packages/ui/src/` |
| `@/` | `apps/web/` root (Next.js path alias) |

### No barrel files

Never create `index.ts` files that re-export from other modules. Import directly from the source file.

```ts
// WRONG — barrel re-export
import { QuestionCard } from '@repo/ui'

// CORRECT — direct import
import { QuestionCard } from '@repo/ui/question-card'
```

### Supabase client imports

| Context | Import from |
|---------|-------------|
| Browser/client component | `@repo/db/client` |
| Server Component / Server Action | `@repo/db/server` |
| Middleware (proxy.ts) | `@repo/db/middleware` |
| Admin operations (service role) | `@repo/db/admin` |

The service role client (`admin.ts`) must never be imported outside `packages/db/src/admin.ts` consumers on the server. Never use in client components.

## Code Structure Patterns

### Server Action file structure

```ts
'use server'

// 1. Imports
import { z } from 'zod'
import { createServerSupabaseClient } from '@repo/db/server'
import { verifySessionUser } from '@/lib/auth/verify-session-user'

// 2. Validation schema
const SubmitSchema = z.object({
  questionId: z.string().uuid(),
  selectedOptionId: z.string().uuid(),
})

// 3. Result type (exported, co-located)
export type SubmitResult = { success: true; isCorrect: boolean } | { success: false; error: string }

// 4. Action function — orchestrator pattern
export async function submitAnswer(input: unknown): Promise<SubmitResult> {
  const parsed = SubmitSchema.parse(input)         // validate first
  const supabase = await createServerSupabaseClient() // client second
  const user = await verifySessionUser(supabase)       // auth third
  if (!user) return { success: false, error: 'Not authenticated' }
  // ... core logic (delegate to helpers if > 30 lines)
  return { success: true, isCorrect: true }
}
```

### React component file structure

```tsx
// 1. 'use client' directive (only if needed — push down, not up)
'use client'

// 2. Imports
import { useState } from 'react'

// 3. Types (if small; otherwise in types.ts)
type Props = {
  question: Question
  onSubmit: (optionId: string) => void
}

// 4. Component (single export per file)
export function AnswerOptions({ question, onSubmit }: Props) {
  // ... render logic
}
```

### Page file structure (composition only)

```tsx
// 1. Imports — data fetching + components only
import { getStudentProgress } from '@/lib/queries/progress'
import { DashboardHeader } from './_components/dashboard-header'
import { SubjectGrid } from './_components/subject-grid'

// 2. Page component — fetch data, compose components, nothing else
export default async function DashboardPage() {
  const progress = await getStudentProgress()
  return (
    <main>
      <DashboardHeader />
      <SubjectGrid subjects={progress.subjects} />
    </main>
  )
}
```

### Function organization

1. Input validation (Zod `.parse()`)
2. Auth check (`verifySessionUser()` / `requireAuthUser()` / `requireAdmin()` / `requireStaff()`)
3. Core logic (delegate to named helpers if complex)
4. Error handling (log server-side, return generic message to client)
5. Return result

Use early returns to keep nesting shallow (max 3 levels).

## Code Organization Principles

### Feature-based, not type-based

Group by feature (quiz, dashboard, admin/students), not by type (components, hooks, utils). Each feature folder is self-contained with its own components, hooks, actions, and types.

### Co-located tests

Every test file lives next to its source file. No `__tests__/` directories.

```
actions/check-answer.ts
actions/check-answer.test.ts
_components/question-card.tsx
_components/question-card.test.tsx
```

### Server Components by default

All components are Server Components unless they need interactivity. Add `'use client'` at the lowest possible level in the component tree.

### Data fetching: Server Components, GET Route Handlers for client-initiated reads

No `useEffect` for data fetching. Server Components call query functions directly (R1); client-initiated reads use a GET Route Handler per `docs/security.md` § Route Handler reads (R2). Existing Server Action reads (first: #1527) migrate when next reworked; editing one does not require migrating it. Approved `useEffect` patterns: external-system sync (timers, subscriptions; e.g. `apps/web/app/app/_hooks/use-refresh-on-interval.ts`, Decision 273; `apps/web/app/app/internal-exam/_hooks/use-entry-status-poll.ts`, Decision 277; `apps/web/app/app/quiz/session/_hooks/use-session-status-poll.ts`, Decision 301) and the hydration guard:

```tsx
const [hydrated, setHydrated] = useState(false)
useEffect(() => { setHydrated(true) }, [])
```

### Mutations via Server Actions only

No Route Handler mutates (R5), except `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1). Use `'use server'` functions (R3). Route handlers (`route.ts`) serve webhooks, GET reads (R2) and external consumers.

### Types exported next to their functions

Export result types alongside the function that produces them, in the same file:

```ts
export type ScoreAnswerResult = { isCorrect: boolean }
export async function scoreAnswer(...): Promise<ScoreAnswerResult> { ... }
```

## Module Boundaries

### `packages/db` — Database layer

Owns all Supabase client creation, generated types, Zod schemas, and the admin (service role) client. No business logic lives here. The service role key exists **only** in `packages/db/src/admin.ts`.

**Exports:** see `packages/db/package.json` `exports`
**Never:** business logic, React components, Next.js imports

### `packages/ui` — Shared UI components

Owns reusable shadcn/ui components used across the app. Components here are presentational and stateless.

**Never:** data fetching, Server Actions, direct Supabase calls

### `apps/web/lib/` — Shared application logic

| Subdirectory | Responsibility |
|-------------|----------------|
| `lib/audit/` | Auth audit-event recording (`record_auth_event`) |
| `lib/auth/` | Auth guards (`verifySessionUser`, `requireAuthUser`, `requireAdmin`, `requireStaff`) |
| `lib/constants/` | Shared constants (exam modes) |
| `lib/design/` | Design tokens (colours, type, spacing, contrast); generates `apps/web/app/tokens.css` via `pnpm tokens:css` |
| `lib/email/` | Transactional email (Resend client + templates) |
| `lib/grading/` | Answer normalization for grading |
| `lib/integration-support/` | Integration-test harness + fixtures (#925 tier) |
| `lib/queries/` | Read-only query functions (Server Component data fetching) |
| `lib/consent/` | Consent checking helpers |
| `lib/gdpr/` | GDPR utilities |
| `lib/utils/` | General-purpose utilities |

**Never:** React components, route handlers

### `apps/web/app/` — Pages and features

Owns route pages, feature components, hooks, Server Actions. Each feature folder under `app/app/` is self-contained.

**Dependency direction:** Pages import from `lib/`, `packages/db`, `packages/ui`. Never the reverse.

### `apps/web/proxy.ts` — Middleware

Owns auth session refresh, consent gating, and route protection. This is the Next.js middleware file (named `proxy.ts`, not `middleware.ts` per Next.js 16 convention).

**Never:** business logic, data mutations, direct DB queries beyond session refresh

### `supabase/migrations/` — Database migrations

Forward-only, timestamped SQL files. Never modify an existing migration. Always create a new one.

**Never:** application code, TypeScript, rollback logic

### Cross-boundary rules

- `apps/web` may import from `packages/db` and `packages/ui`
- `packages/db` and `packages/ui` must not import from `apps/web`
- `packages/db` and `packages/ui` must not import from each other
- The service role key (`SUPABASE_SERVICE_ROLE_KEY`) is accessed only via `packages/db/src/admin.ts`
- Never prefix service role key with `NEXT_PUBLIC_`

## Code Size Guidelines

### File size limits (hard — mechanically enforced)

The caps are DATA in `.claude/limits.json`, enforced by
`.claude/hooks/check-file-size-guard.mjs` at pre-commit and in CI. No number is restated here.
It is a ratchet: a new over-limit file fails, and so does a grandfathered one whose recorded
size CHANGES — in either direction. The shrink half is what stops a baselined path absorbing
unrelated content silently.

### Function size limits

| Metric | Limit | Remedy |
|--------|-------|--------|
| Lines per function | 50 (Biome); 30 reviewer target | Extract named helper functions |
| Parameters | 3 | Use an options object for 4+ params |
| Nesting depth | 3 levels | Use early returns, extract helpers |

Server Action orchestrators may stretch to 30-35 lines when each line is a single responsibility (validate, auth, RPC call, side effect). If adding a step requires scrolling, extract it.

### The golden rule

If you need to scroll to understand a file, it is too long. Split it.
