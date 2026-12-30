# LMS Plus v2 — Claude Code Guide

EASA PPL Training Platform. Monorepo: Turborepo + pnpm.

## RULE 00 — how we decide and build

RULE 00 comes first. If two rules conflict and no rule says which wins, stop and ask the product owner.

1. **Use the standard.** Follow the official docs and recognised standards. Do not invent your own way.
2. **Verify.** Check each claim in the code or a source. If you cannot, write "not verified".
3. **Fix the cause.** Change only what the task needs. Fix every instance in the files you edit. Show the rest to the product owner: do or drop. A security fault is always recorded.
4. **Prevent with machines.** A rule that must always hold has a machine check. Never bypass a check.
5. **Security first.** Treat every browser and every part of the app as already hacked: each part checks for itself and trusts no other part. A security bug blocks feature work. Personal and health data get the strongest protection.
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
- Reads: Server Components (R1); client-initiated reads via a GET Route Handler, never a Server Action (R2; R-ENTRY-01, `.claude/skills/security/entry-rules.md`). No `useEffect` data fetching (R4)
- All mutations via Server Actions only (R3; exceptions: R-ENTRY-02)
- Before adding a cache, TTL, timeout, retry or module-level store, cite in the PR body the Next/React/Supabase doc page that lacks the behaviour (R6)

## NEVER DO — Security hard stops
- **NEVER** `SELECT *` from `questions` for students: R-ASSESS-01, `.claude/skills/security/exam-rules.md`
- **NEVER** let the service role key reach a browser (R-SECRET-03, `.claude/skills/security/SKILL.md`); app code that may use it: R-ORG-02 (`.claude/skills/security/organisation-rules.md`)
- **NEVER** hard DELETE: R-REC-01, `.claude/skills/supabase-rls/record-rules.md`
- **NEVER** UPDATE/DELETE `audit_events`, `student_responses`, `quiz_session_answers`, `user_consents` — immutable (R-REC-03)
- **NEVER** commit a secret or an `.env*` file other than `.env.example` (R-SECRET-01, `.claude/skills/security/SKILL.md`)
- **NEVER** trust client input — check it with a schema before use (R-INPUT-01, `.claude/skills/security/input-rules.md`)
- **NEVER** create a SECURITY DEFINER function without the caller check and `search_path` of R-FN-03 (`.claude/skills/supabase-rls/SKILL.md`)

## NEVER DO — Code hard stops
- **NEVER** use `any` — use `unknown` with narrowing
- **NEVER** use `useEffect` for data fetching — use R1 or R2 (R4; hydration guards and external-system sync exempt)
- **NEVER** create barrel `index.ts` files — import directly
- **NEVER** create a Route Handler that mutates — Server Actions only (R5; exceptions: R-ENTRY-02, `.claude/skills/security/entry-rules.md`)
- **NEVER** put business logic in React components — components render, logic elsewhere
- **NEVER** create `__tests__/` folders — co-locate tests with source

## NEVER DO — Workflow hard stops
- Every non-trivial change follows the `review-gate` skill pipeline — load the `review-gate` skill before planning any change, opening an issue, dispatching any gate agent, triaging findings, or editing a rule or its mirrors.
- Orchestrator plans/reviews — does NOT write code directly unless < 10 lines, single file.
- **NEVER** plan, build or open an issue before Think First (`.claude/skills/review-gate/agent-workflow.md` § Think First). No size is exempt. An issue that another rule requires: § Before an issue.
- **NEVER** skip plan + plan-critic — every change except a single-file edit under 10 lines (fixup after a review round: always)
- Explore and execute via subagents (parallel when independent); read every subagent result before acting.
- **NEVER** execute before tests first (test-author), unless the plan records `Tests first: SKIP — <reason>`
- **NEVER** run locally what GitHub runs on each PR: no app build, no full style check (`pnpm lint:ci`), no whole test suite, no whole test folder. Local: the type check and the new, changed or failing tests. A local build is allowed only for a manual evaluation. Exception: after you commit a change to a guard, its tests or its data file, run `node .claude/hooks/run-mutations.mjs --guard <name> --update-expected --jobs 4` for each affected `<name>.mutations.json` until it exits with 0. Then check each test name that the run adds or removes.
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
- `docs/decisions.md` — confirmed decisions | `docs/limitations.md` — accepted limitations | `docs/database.md` — schema + RPC (binding) | `docs/security.md` — security rules (binding)
- `.claude/skills/code-style/SKILL.md` — file size limits, component rules (binding; on demand) | `.claude/rules/security.md` — security summary
- Checks and R-id rules, by category: `node .claude/hooks/catalogue.mjs q` lists the categories, `q <category>` lists its rules and checks. Database: `q <table or function>` shows its rights, its row rules, and what uses it.
- Product plans, scope and build-plan status: private repo `okpilot/lmsplus-plans`, cloned at `.work/lmsplus-plans` in the main checkout.
- Skills (Read the file before the work it covers):
  - `.claude/skills/review-gate/agent-workflow.md` — pipeline, gate, triage, § QA pipeline incl. `Docs-unchanged:` / `Ledger-edit-ok:` trailers
  - `.claude/skills/tdd/SKILL.md` — tests first
  - `.claude/skills/security/SKILL.md` — security code, security findings, public text about a security gap
  - `.claude/skills/supabase-rls/SKILL.md` — migrations, policies, RPCs, § Local migrations
  - `.claude/skills/nextjs-patterns/SKILL.md` — apps/web code | `.claude/skills/github-projects/SKILL.md` — board sync
  - `.claude/skills/user-feedback/SKILL.md` — messages and feedback on screens (R-UF) | `.claude/skills/ui-ux/SKILL.md` — screens (R-UI)
  - `.claude/skills/ops/SKILL.md` — releases, going back to an older version, backups, monitoring, incidents (R-OPS)
  - `.claude/skills/dependency-bump/SKILL.md` — dep bumps; read before any bump
- `/review` after feature complete; `/insights` weekly
