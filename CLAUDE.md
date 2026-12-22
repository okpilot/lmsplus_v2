# LMS Plus v2 — Claude Code Guide

EASA PPL Training Platform. Monorepo: Turborepo + pnpm.

## RULE 00 — how we decide and build

RULE 00 comes first. If two rules conflict and no rule says which wins, stop and ask the product owner.

1. **Use the standard.** Follow the official docs and recognised standards. Do not invent your own way.
2. **Verify.** Check each claim in the code or a source. If you cannot, write "not verified".
3. **Fix the cause.** Change only what the task needs. Fix every instance in the files you edit. Record the rest in one issue.
4. **Prevent with machines.** A rule that must always hold has a machine check. Never bypass a check.
5. **Security first.** A security bug blocks feature work. Personal and health data get the strongest protection.
6. **Independent review.** At least two independent agents check every plan and every pushed change.
7. **Decide from what is known.** Decide what the rules and facts already decide. Ask the product owner only for an approval, a product decision or an unresolved rule conflict. Ask one question at a time.

## RULE 0 — NO PROSE (overrides everything below)

State what is true. Delete the rest.

- No justification, no precedent, no archaeology, no "why this changed". That is what `git log` is for.
- Fix the thing. Do NOT add a sentence explaining the fix.
- Fewer sentences, fewer defects.
- If a fact is derivable, ship the command, not the paragraph.
- Evidence is not prose. A skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.
- Applies to docs, rules, agent files, commit messages and replies. Docstrings are fine where they earn their place.
- Write every text (replies, commits, PRs, issues, docs, rules, agent files, code comments) to the ASD-STE100 writing rules (https://www.asd-ste100.org/): short sentences, active voice, one idea per sentence. Code, identifiers, error messages and quotes stay as written.
- One word per meaning (`.claude/skills/code-style/docs-and-comments.md` § 11).

## Working principles (github.com/multica-ai/andrej-karpathy-skills, MIT)
- **Simplicity first** — Minimum code that solves the problem. Nothing speculative.

## Stack
- Next.js App Router (`apps/web/`) + Tailwind v4 + shadcn/ui v4 (Base UI, oklch colors)
- Supabase (Postgres/Auth/Storage) — `packages/db/` | Email/password auth (not magic link)
- Biome (lint/format) | Vitest (tests) | Playwright (E2E)
- Commands: `pnpm dev` · `build` · `test` · `lint` · `check` (lint + format) · `check-types` · `tokens:css` (regenerates `apps/web/app/tokens.css`)
- Migration edited in place: `pnpm supabase db push --local` skips it — `pnpm supabase db reset` + re-seed before local integration/E2E.

## Critical rules
- page.tsx: composition only, no logic
- Reads: Server Components (R1); client-initiated reads via a GET Route Handler per `docs/security.md` § Route Handler reads, never a Server Action (R2); existing Server Action reads migrate when next reworked; editing one does not require migrating it. No `useEffect` data fetching (R4)
- All mutations via Server Actions only (R3)
- Before adding a cache, TTL, timeout, retry or module-level store, cite in the PR body the Next/React/Supabase doc page that lacks the behaviour (R6)

## NEVER DO — Security hard stops
- **NEVER** `SELECT *` from `questions` for students — use `get_quiz_questions()` RPC only
- **NEVER** prefix service role key with `NEXT_PUBLIC_` — lives in `packages/db/src/admin.ts` only
- **NEVER** hard DELETE — always `UPDATE SET deleted_at = now()`, except the hard-delete-by-design exceptions derived in `docs/database.md` §3
- **NEVER** UPDATE/DELETE `audit_events`, `student_responses`, `quiz_session_answers` — immutable
- **NEVER** commit `.env*` files — `.gitignore` ignores them (except `.env.example`); no pre-commit hook scans for secrets
- **NEVER** trust client input — Zod on every Server Action input (`safeParse`, or `.parse()` in try/catch) and Route Handler body/query/path param (`safeParse`, 400 on failure) before use
- **NEVER** create SECURITY DEFINER functions without `auth.uid()` check (in the function or in a guard that it calls) AND `SET search_path = public, pg_temp` (R-FN-03). `search_path` only: a trigger function with EXECUTE revoked from PUBLIC, anon and authenticated, and an internal function (R-FN-03). A check function (R-FN-03) may return false or nothing instead of raising

## NEVER DO — Code hard stops
- **NEVER** use `any` — use `unknown` with narrowing
- **NEVER** use `useEffect` for data fetching — use R1 or R2 (R4; hydration guards and external-system sync exempt)
- **NEVER** create barrel `index.ts` files — import directly
- **NEVER** create a Route Handler that mutates — Server Actions only (R5; exceptions: `apps/web/app/auth/**` handlers and webhooks, and `GET /api/internal-exam/entry-status` (only write: the `private.close_expired_sittings` call its RPC makes; docs/security.md § Route Handler reads item 1))
- **NEVER** put business logic in React components — components render, logic elsewhere
- **NEVER** create `__tests__/` folders — co-locate tests with source

## NEVER DO — Workflow hard stops
- Every non-trivial change follows the `review-gate` skill pipeline — load the `review-gate` skill before planning any change other than a single-file edit under 10 lines that is not a fixup after a review round, dispatching any gate agent, triaging findings, or editing a rule or its mirrors.
- Orchestrator plans/reviews — does NOT write code directly unless < 10 lines, single file.
- **NEVER** skip plan + plan-critic — every change except a single-file edit under 10 lines (fixup after a review round: always)
- Explore and execute via subagents (parallel when independent); read every subagent result before acting.
- **NEVER** execute before tests first (test-author), unless the plan records `Tests first: SKIP — <reason>`
- **NEVER** run a whole Playwright suite locally — name each new, changed or failing spec; full suites run on GitHub CI.
- **NEVER** skip the pre-push gate, or drop an agent from a round — branch size never exempts
- **NEVER** run a review round on an UNCHANGED artifact to chase a clean result — a round follows a FIX
- **NEVER** push or merge without explicit product owner approval
- **NEVER** push with an unresolved CRITICAL, BLOCKING or ISSUE finding. Never defer a CRITICAL or BLOCKING finding. An ISSUE is resolved when it is fixed, skipped with a reason, or deferred with a filed issue at the round-2 cap on a non-security branch (`.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline).
- **NEVER** use `--no-verify`; **NEVER** amend a commit after a pre-commit hook failure — create a NEW commit
- **NEVER** check out a branch other than `master` in the main checkout — labs and work use `.claude/worktrees/` (`.claude/hooks/session-start-checkout.js` warns).
- **NEVER** let agents change outside their scope (test-writer writes tests, not production code)
- **NEVER** change rules on a single occurrence — log/watch, change on 2+ repeats
- **NEVER** write or change rule text without the product owner's confirmation of that rule. Updating the copies of a confirmed rule in the same commit needs no new confirmation.
- Work stays in the repo or in local files. **NEVER** publish outside them (third-party tools, public web addresses, shared documents) without product owner approval; services this repo already uses are in scope.
- Before a `claude -p` batch or more than 5 parallel agents, state the calls, models and share of the weekly plan, and get product owner approval.
- The repo is the memory: decisions in `docs/decisions.md`, facts in issues, rules in `CLAUDE.md` and skills. **NEVER** write memory files. Automatic memory is off (`.claude/settings.json`).
- Give each writing task to one agent; review tasks may overlap.

## Pointers
- `docs/decisions.md` — confirmed decisions | `docs/database.md` — schema + RPC (binding) | `docs/security.md` — security rules (binding)
- `.claude/skills/code-style/SKILL.md` — file size limits, component rules (binding; on demand) | `.claude/rules/security.md` — security summary
- Checks and R-id rules, by category: `node .claude/hooks/catalogue.mjs q` lists the categories, `q <category>` lists its rules and checks
- Product plans, scope and build-plan status: private repo `okpilot/lmsplus-plans`, cloned at `.work/lmsplus-plans` in the main checkout.
- Skills (Read the file before the work it covers):
  - `.claude/skills/review-gate/agent-workflow.md` — pipeline, gate, triage, § QA pipeline incl. `Docs-unchanged:` / `Ledger-edit-ok:` trailers
  - `.claude/skills/tdd/SKILL.md` — tests first
  - `.claude/skills/security/SKILL.md` — public text about a security gap
  - `.claude/skills/supabase-rls/SKILL.md` — migrations, policies, RPCs, § Local migrations
  - `.claude/skills/nextjs-patterns/SKILL.md` — apps/web code | `.claude/skills/github-projects/SKILL.md` — board sync
  - `.claude/skills/dependency-bump/SKILL.md` — dep bumps; read before any bump
- `/review` after feature complete; `/insights` weekly
