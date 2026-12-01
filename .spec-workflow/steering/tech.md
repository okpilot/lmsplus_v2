# Technology Stack

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

## Project Type

Multi-tenant SaaS web application for EASA PPL aviation training. Serves Approved Training Organisations (ATOs) with a question bank trainer, quiz engine, progress tracking, admin tools, and regulatory audit trail. Deployed as a monorepo with shared packages.

## Core Technologies

### Primary Language(s)

- **Language**: TypeScript (strict mode: `strict: true` + `noUncheckedIndexedAccess`)
- **Runtime**: Node.js (via Next.js on Vercel serverless)
- **SQL**: plpgsql for Postgres RPCs and migrations
- **Package manager**: pnpm (workspace protocol for monorepo)

### Key Dependencies/Libraries

- **Next.js (App Router)**: Full-stack React framework. Server Components for data fetching, Server Actions for mutations, `proxy.ts` for route protection (Next.js 16 convention).
- **Tailwind CSS v4**: Utility-first CSS with oklch color space. `@theme inline` in `globals.css`.
- **shadcn/ui v4**: Component library built on Base UI (not Radix). Colour, radius and type tokens generated from `apps/web/lib/design` into `apps/web/app/tokens.css` (Slate neutrals, one blue accent, Decisions 171 and 172).
- **Supabase JS (`@supabase/supabase-js`, `@supabase/ssr`)**: Typed Postgres client, auth helpers, storage SDK.
- **Zod**: Runtime input validation on every Server Action input and Route Handler body/query/path param.
- **next-themes**: Dark mode via `attribute="class"`, system preference default.
- **@sentry/nextjs v11**: Error tracking with source maps, trace sampling (rates: `apps/web/sentry-traces-sampler.ts`), tunnel route.
- **@dnd-kit** (`@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`): Accessible, touch-capable drag-and-drop for the VFR RT Part-3 `ordering` question type. Sensors: PointerSensor, TouchSensor (delay 250ms / tolerance 5px, iPad), KeyboardSensor.
- **Turborepo**: Monorepo orchestration with task caching and dependency graphs.

### Application Architecture

**Monorepo structure (Turborepo + pnpm workspaces):**
```
lmsplusv2/
  apps/web/           -- Next.js App Router application
  packages/db/        -- Supabase schema, migrations, typed clients, admin client
  packages/ui/        -- Shared shadcn/ui components
  packages/typescript-config/  -- Shared tsconfig (base, nextjs, react-library)
```

**Key architectural patterns:**
- **Server Components by default** -- server-initiated reads happen in Server Components (R1). Client-initiated reads go through a GET Route Handler per `docs/security.md` § Route Handler reads, never a Server Action (R2). No `useEffect` for data loading (R4); external-system sync and hydration guards exempt (e.g. `apps/web/app/app/internal-exam/_hooks/use-entry-status-poll.ts`, Decision 277).
- **Server Actions only for mutations** (R3) -- no Route Handler mutates (R5); exceptions: `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1). Route handlers (`route.ts`) otherwise serve GET reads (R2) and external consumers.
- **Caching** -- before adding a cache, TTL, timeout, retry or module-level store, cite in the PR body the Next/React/Supabase doc page that lacks the behaviour (R6).
- **ACID via Postgres RPCs** -- any multi-table operation runs in a single Postgres function (`finish_quiz_session`, `start_quiz_session`, `record_consent`, etc.). No multi-step application-level transactions.
- **Server-saved quiz progress** -- each answer is saved to `quiz_session_progress` as the student works (`save_quiz_answer`); position and pins go to `quiz_sessions` (`save_quiz_position`); one active device per session via `claim_quiz_session`; `finish_quiz_session()` grades the saved progress atomically on finish.
- **Feature-based folder organisation** -- co-located `_components/`, `_hooks/`, `actions.ts`, `types.ts` per route segment.
- **Defense in depth** -- proxy auth guard + `requireAdmin()` (render + Server Action/query) + RLS + DB triggers + RPC auth checks.

### Data Storage

- **Primary storage**: Supabase (managed Postgres). 17+ tables with RLS on every table. Soft delete (`deleted_at`) on all mutable tables.
- **File storage**: Supabase Storage (`question-images` bucket). Access model — including which
  operations are org-scoped — is `docs/security.md` §13; do not restate it here.
- **Client-side persistence**: none for quiz answers. An open quiz lives on the server (`quiz_session_progress`, plus position and pins on `quiz_sessions`); any device continues from `/app/quiz/session/<id>`. Only the Discovery start uses a tab-scoped sessionStorage handoff. Legacy `quiz-active-session:<userId>` copies are read only to decide whether to clear them; their answers are not uploaded.
- **Caching**: Turborepo build cache. Vercel edge cache for static assets. No application-level Redis.
- **Data formats**: JSON/JSONB (question options, session config, audit metadata), SQL for all persistence.

### External Integrations

- **Supabase Auth**: Email + password authentication. JWT sessions (1hr expiry, 7-day sliding refresh). PKCE flow for password recovery.
- **Supabase Storage**: Image upload for question images. Policy model: `docs/security.md`
  §13.
- **Sentry**: Error tracking and performance monitoring. Source map upload during build.
- **Vercel**: Hosting with Skew Protection (7-day max age). Serverless functions for Server Actions.
- **SonarCloud**: Static analysis with 80% new-code coverage gate.
- **Codecov**: Coverage reporting with per-package flags (web, db).

### Monitoring & Dashboard Technologies

- **Error tracking**: Sentry (`@sentry/nextjs` v11) with error boundaries and trace sampling (rates: `apps/web/sentry-traces-sampler.ts`).
- **CI dashboards**: GitHub Actions for all pipelines. Codecov and SonarCloud dashboards for coverage/quality.
- **Lighthouse CI**: Performance/accessibility audits on PRs (min scores: a11y 0.9, best-practices 0.9, SEO 0.85).
- **State management**: React Server Components (server state) + React hooks (client state). No Redux or external state library.

## Development Environment

### Build & Development Tools

- **Build system**: Turborepo (`turbo.json`) with task graph: `build` depends on `^build`, `test` depends on `^build`, `e2e` depends on `build`. Outputs cached: `.next/**`, `dist/**`, `coverage/**`.
- **Package management**: pnpm workspaces. `pnpm dev` for hot-reload, `pnpm build` for production.
- **Development workflow**: `pnpm dev` starts Next.js dev server with hot reload. Local Supabase via `supabase start` (Docker). Mailpit at `localhost:54324` for auth emails. Supabase Studio at `localhost:54323`.

### Code Quality Tools

- **Lint & format**: Biome v2.6.6 (`biome.json`). Single binary replacing ESLint + Prettier. Rules: `noUnusedVariables`, `noUnusedImports`, `noExplicitAny`, `noVar` (all error). Formatting: 2-space indent, 100-char line width, single quotes, no semicolons, trailing commas.
- **Static analysis**: SonarCloud (CI), GitHub CodeQL (weekly + on PRs), Biome's 450+ built-in rules.
- **Testing**:
  - **Unit/integration**: Vitest with v8 coverage provider. 2000+ tests across 165+ files. Co-located with source files (no `__tests__/` directories). A second **app-layer DB integration tier** (`apps/web/vitest.integration.config.ts`, `*.integration.test.ts`) runs the real `apps/web` query code against a real local Postgres under RLS — closing the mocked-client schema blind spot (#925).
  - **E2E**: Playwright (17 specs covering login, quiz flow, admin tools, internal exams, settings, consent).
  - **Red-team**: 53 Playwright attack specs for adversarial security testing (`e2e/redteam/`), covering OWASP A01 access control, A02 security misconfiguration, A03 injection (SQL + XSS), A07 auth, A09 logging/monitoring, A10:2025 exceptional-condition handling (error-path information disclosure).
- **Type checking**: `tsc --noEmit` per package via `pnpm check-types`. Strict mode with `noUncheckedIndexedAccess`.

### Version Control & Collaboration

- **VCS**: Git on GitHub (`okpilot/lmsplus_v2`). Public repository.
- **Branching strategy**: Feature branches + PRs to `master`. Branch protection: PRs required, 8 required checks (Lint & Format, Type Check, Unit Tests, E2E Tests (Playwright), Analyze (javascript-typescript), Red Team Specs, Integration Tests (Supabase), Migration Test (clean reset)), strict mode (branch must be up-to-date), no force push, enforce admins.
- **Commit format**: Conventional Commits enforced via commitlint in Lefthook `commit-msg` hook,
  alongside the other gates on that stage; do not count the gates —
  "a second gate" stood here and went stale the moment a third landed. The stage's command list is
  DATA in `.claude/pipeline.json`.
- **Code review**: CodeRabbit and the CI reviewer `.github/workflows/claude-review.yml` (Decision 78) on PRs, + in-session Claude Code subagents. The GATE runs once per branch over `git diff origin/master...HEAD`; every round runs one parallel batch — semantic-reviewer, doc-updater, test-writer, `code-review (skill)` (the built-in `/code-review` skill, dispatched as `subagent_type: code-review-skill` in an isolated worktree on opus), and e2e-writer (conditional on the diff touching `apps/web/app/**`, `apps/web/components/**` or `apps/web/proxy.ts`) — and the loop stops on the first round with no APPLY-worthy finding (`.claude/skills/review-gate/agent-workflow.md § Pre-Push Review Gate`). red-team (opus) runs once post-loop on security-path diffs — it attacks the local stack and writes+runs a failing spec per proven exploit.
- **Git hooks (Lefthook v2, `lefthook.yml`)**:
  - `pre-commit` (SERIAL — `parallel: false`; biome restages files while the file-size guard grades
    the INDEX for the paths it is passed, and the guard's ratchet is exact-match): the stage's command list is DATA in
    `.claude/pipeline.json`, and
    `.claude/pipeline.test.mjs` fails if it disagrees with `lefthook.yml` in either direction.
    Read it there — this line used to enumerate the hooks and went stale the first time one was
    added. (Unit tests run in CI, not pre-commit.)
  - `commit-msg`: the stage's command list is DATA in `.claude/pipeline.json`, same as pre-commit
    above. Read it there — this line used to enumerate the gates and went stale the first time one
    was added. What they enforce, rather than which commands run, is that an existing
    `docs/decisions.md` line is never edited except to append a marker (Decision 86), and that a
    commit is refused while the review-gate lock is set.
  - `pre-push` (parallel): security-auditor agent + `pnpm audit --audit-level=high`

## Deployment & Distribution

- **Target platform**: Vercel Pro (serverless, edge network). Skew Protection enabled with 7-day max age.
- **Distribution**: SaaS -- users access via `https://lmsplus.app`.
- **CI/CD pipelines** (GitHub Actions):
  - `ci.yml`: lint, type-check, coverage (Vitest + v8), Codecov upload, dependency audit -- every PR + push to master
  - `e2e.yml`: migration test (`supabase db reset --no-seed`), integration tests, Playwright E2E -- PRs + master + nightly
  - `sonarcloud.yml`: SonarCloud static analysis -- PRs + master
  - `lighthouse.yml`: Lighthouse CI audits (3 runs, min scores enforced) -- PRs + master
  - `redteam.yml`: red-team security tests -- branches touching security-sensitive paths
  - `codeql.yml`: GitHub CodeQL for JS/TS -- PRs + master + weekly Monday 05:30 UTC
  - `dependabot.yml`: weekly dependency updates (Actions + npm), `tech-debt` label, conventional commit prefixes
- **Database migrations**: Forward-only SQL files in `supabase/migrations/` (timestamped) — the sole source of truth, applied via Supabase CLI. `packages/db/migrations/` (numbered) is frozen/historical as of 2026-07-11.
- **Secret management**: `.env.local` (gitignored) for local dev, Vercel Environment Variables (encrypted) for production, GitHub Actions secrets for CI.

## Technical Requirements & Constraints

### Performance Requirements

- Lighthouse CI gates: accessibility >= 0.9, best-practices >= 0.9, SEO >= 0.85, performance >= 0.6 (warn)
- Quiz question serving must strip correct answers server-side via RPC (no client-side filtering)
- Batch quiz submission must be atomic (single Postgres transaction)
- Consent gate checks cookie only (no DB hit per request)

### Compatibility Requirements

- **Browser support**: Modern browsers (Chrome, Firefox, Safari, Edge). No IE support.
- **Platform**: Responsive web (desktop + mobile frames designed). No native mobile app.
- **Node.js**: Version per Vercel's Next.js runtime requirements.
- **Supabase**: Managed Postgres. Local dev via Docker (`supabase start`).
- **Standards**: EASA Part ORA compliance for training record retention. GDPR compliance (with Article 17(3)(b) exemption for erasure).

### Security & Compliance

- **Authentication**: Email + password via Supabase Auth. JWT sessions (1hr expiry, 7-day sliding refresh with rotation). Pre-created users only (no self-registration).
- **Authorization**: RLS on every table, with a policy for each command the table is INTENDED to permit — the clause is per command (`SELECT`/`DELETE` take `USING` only, `INSERT` takes `WITH CHECK` only, `FOR ALL`/`FOR UPDATE` take both, and a merely absent `WITH CHECK` on those two is safe since PostgreSQL reuses `USING`). See `docs/security.md` §3. Admin routes require `requireAdmin()` in the admin layout and every admin `page.tsx` (render), and in every admin Server Action and query helper.
- **Correct answer protection**: `get_quiz_questions()` RPC strips `correct` field from options JSONB. `get_report_correct_options()` RPC for post-session feedback (completed sessions only).
- **Service role key**: Server-only in `packages/db/src/admin.ts` with runtime browser guard. Never `NEXT_PUBLIC_`.
- **Input validation**: Zod on every Server Action input (`safeParse`, or `.parse()` in try/catch) and Route Handler body/query/path param (`safeParse`, 400 on failure). LIKE metacharacter escaping. Free-text ILIKE fields capped at 200 chars.
- **Security headers**: CSP, HSTS (2yr + preload), X-Frame-Options (DENY), X-Content-Type-Options (nosniff), Referrer-Policy, Permissions-Policy. The 6 static headers are emitted by `next.config.ts` on routed responses and re-emitted by `apps/web/proxy.ts` on Edge Middleware redirect / 5xx responses. The CSP differs by response class: routed responses get the full policy from `next.config.ts` (`default-src 'self'`, scoped script-src, supabase.co connect-src, etc.); middleware-only responses get a reduced lock-down CSP (`default-src 'none'; frame-ancestors 'none'`) since no scripts execute on a 3xx/4xx/5xx, so the stricter policy is safe and prevents accidental subresource loading on error pages.
- **Immutable tables**: `student_responses`, `quiz_session_answers`, `audit_events`, `user_consents` -- no UPDATE, no DELETE, ever. Exception: service-role test-teardown helpers (`docs/database.md` §3). There is no permitting UPDATE or DELETE policy, so both are denied by default (the `USING (false)` policies match zero rows and are not the denial mechanism); inserts only via SECURITY DEFINER RPCs owned by `postgres`, which holds `BYPASSRLS`.
- **Soft delete**: All mutable tables use `deleted_at TIMESTAMPTZ NULL`. No hard DELETE in product code; `docs/database.md` §3 is the authority on the approved exceptions, which cover both hard-delete-by-design tables and the service-role test-teardown helpers.
- **SECURITY DEFINER RPCs**: Always include `auth.uid()` IS NULL check + `SET search_path = public, pg_temp` (trigger functions with EXECUTE revoked from PUBLIC, anon and authenticated: `search_path` only). Must manually filter `deleted_at IS NULL` on soft-deletable tables (owned by `postgres`, which holds `BYPASSRLS`, so RLS is not evaluated). **Carve-outs:** (1) a SELECT fetching records by IDs stored in an immutable, write-once column may omit the filter; (2) syllabus-parent reads of `easa_subjects`/`easa_topics`/`easa_subtopics` per `docs/security.md` §15 (d); (3) aggregate member-count reads of `users` in `get_student_groups_with_counts` per `docs/security.md` §15 (e); (4) sitting reads of `users` per `docs/security.md` §15 (f); (5) sitting reads of cancelled `exam_sittings` per `docs/security.md` §15 (g); (6) own-row reads of the edit/delete writers named in docs/security.md §15 (h) — see `docs/security.md` §15 for the qualifying conditions of each carve-out and `docs/database.md` §3 "Scoring Soft-Deleted Questions".
- **Audit trail**: Append-only `audit_events` table for CAA compliance. `user_consents` append-only for GDPR proof.
- **GDPR**: Consent audit trail with versioned re-consent. Data export (self-service + admin). Erasure declined under EASA Part ORA (Article 17(3)(b) exemption).
- **Threat model**: exam answer exposure, cross-tenant data access, PII leaks, audit record tampering, service role key exposure, session replay.
- **Red-team testing**: 53 adversarial Playwright specs covering RLS bypass, RPC boundary breach, session forgery, race conditions, audit tampering, draft injection, SQL fuzzing of RPC text params, XSS in cross-user rendering, response-header validation, audit-event completeness, error-path information disclosure (OWASP A10).

### Scalability & Reliability

- **Expected load**: Class sizes up to 10 students per ATO. Multi-tenant but not high-scale initially.
- **Availability**: Vercel serverless with edge network. Supabase managed Postgres with daily backups (7-day retention).
- **Idempotency**: All INSERTs use `ON CONFLICT DO NOTHING` or upsert. Safe to retry on network failure.
- **Session recovery**: server-side. An open session loads by id from `get_quiz_progress` (answers, position, pins, time); a saved session resumes on the same id via `resume_saved_quiz`.

## Technical Decisions & Rationale

Decisions: `docs/decisions.md` (one line each).

## Known Limitations

- **No real-time features**: No WebSocket/Realtime subscriptions. All data fetching is request-response via Server Components or GET Route Handlers (existing Server Action reads migrate when reworked).
- **Single-org assumption**: Some RLS policies assume single-org deployment. Multi-tenancy scoping deferred.
- **No offline mode**: quiz progress is saved to the server as the student works; a failed save blocks the quiz until the connection returns.
- **jsdom limitation**: Pre-hydration state (disabled button, skeleton) is not testable in jsdom -- `useEffect` runs synchronously in `act()`.
- **No rate limiting at application layer**: Relies on Supabase Auth rate limits and `record_login()` RPC 60s rate limit. No Vercel/upstash rate limiting on API or auth routes yet.
- **EASA subject seed data**: Full taxonomy tree completeness unconfirmed -- currently 9 PPL(A) subjects imported.
- **Linting**: Biome is the sole linter (no ESLint; the former `packages/eslint-config/` placeholder was removed).
