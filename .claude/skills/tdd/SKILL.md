---
name: tdd
description: Test-driven development loop (red -> green) for every behaviour change: unit (Vitest), integration (Vitest + local Supabase) and E2E (Playwright).
---

# Test-Driven Development

Adapted from mattpocock/skills `skills/engineering/tdd` (MIT, see [LICENSE](LICENSE)).

## Loop

Per acceptance criterion that needs a new test or a new line in a test (four steps, R-TEST-10), one slice at a time:
1. Test at the seam's tier. Test-author tests are the RED set: read-only (`// GROUP:` markers excepted).
2. Run it. RED by assertion; module-not-found only for a module the plan creates. `EVIDENCE:` rules: `agent-test-author.md` § Handling Results.
3. Minimal code to pass. GREEN.
4. Next criterion.

Done: every criterion has a passing test, or the step of R-TEST-10 that needs none; `pnpm check-types` and the new or changed tests of the touched tiers are green. Refactoring belongs to the review stage.

## Seams

Seam = the public boundary the criterion names: Server Action, Route Handler, RPC, query helper, component output, page flow. New `_hooks/`/`_utils/` files and new `lib/` utilities are seams (R-TEST-10).

| Tier | Seam |
|---|---|
| Vitest unit, co-located `x.test.ts` | pure logic, components, Server Actions with the Supabase client mocked at the boundary |
| `*.integration.test.ts`, local stack | RPCs, RLS, migrations, grants; new app-layer `.from()`/`.rpc()` sites (R-TEST-10), in addition to the unit row |
| Playwright, `apps/web/e2e/` (never `redteam/`, red-team only) | browser flows, security boundaries |

Test rules: `.claude/skills/code-style/testing.md` wins on any conflict.

## Anti-patterns

- Implementation-coupled: tests private functions (R-TEST-02).
- Tautological: expected value recomputed as the code computes it. Use a literal or worked example (R-TEST-07).
- Mock drift: mock shape the real dependency never returns. Take shapes from `packages/db/src/types.ts` or the RPC's SQL (R-TEST-04).
- Horizontal slicing: all tests, then all code.
- A test that cannot fail: R-TEST-01.

Before local integration/E2E runs: `.claude/skills/supabase-rls/SKILL.md` § Local migrations.
