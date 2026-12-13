---
name: tdd
description: Test-driven development loop (red -> green) for every behaviour change: unit (Vitest), integration (Vitest + local Supabase) and E2E (Playwright).
---

# Test-Driven Development

Adapted from mattpocock/skills `skills/engineering/tdd` (MIT). Read [tests.md](tests.md) and [mocking.md](mocking.md) before the loop.

## Loop

Per acceptance criterion, one slice at a time:
1. Test at the seam's tier. Test-author tests are the RED set: read-only (`// GROUP:` markers excepted).
2. Run it. RED by assertion; module-not-found only for a module the plan creates. `EVIDENCE:` rules: `agent-test-author.md` § Handling Results.
3. Minimal code to pass. GREEN.
4. Next criterion.

Done: every criterion has a passing test; `pnpm lint`, `pnpm check-types` and the touched tiers are green. Refactoring belongs to the review stage.

## Seams

Seam = the public boundary the criterion names: Server Action, Route Handler, RPC, query helper, component output, page flow. No test below a seam.

| Tier | Seam |
|---|---|
| Vitest unit, co-located `x.test.ts` | pure logic, components, Server Actions with the Supabase client mocked at the boundary |
| `*.integration.test.ts`, local stack | RPCs, RLS, migrations, grants |
| Playwright, `apps/web/e2e/` (`redteam/` for attacks) | browser flows, security boundaries |

Assertion strength: `.claude/rules/code-style.md` § 7.

## Anti-patterns

- Implementation-coupled: mocks internal collaborators or tests private functions.
- Tautological: expected value recomputed as the code computes it. Use a literal or worked example.
- Mock drift: mock shape the real dependency never returns. Take shapes from `packages/db/src/types.ts` or the RPC's SQL.
- Horizontal slicing: all tests, then all code.
