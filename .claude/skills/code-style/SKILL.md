---
name: code-style
description: Code style rules for this repo. Load before writing or reviewing TS/TSX, React components, Server Actions, Route Handlers, tests (Vitest unit, integration test, Playwright E2E, red-team spec), migrations, docs or code comments, or before renaming a file.
---

# Code Style Rules — LMS Plus v2
Enforcers per rule: § 8. Violations are warnings (non-blocking) or errors (blocking on merge).

## Files
- [components.md](components.md) — §1–4: file size limits, component rules, function rules, file and folder organisation, import boundaries, naming conventions. Read before writing or reviewing a component, a function or a new file.
- [typescript.md](typescript.md) — §5: TypeScript rules, Supabase and PostgREST read/write shapes. Read before writing or reviewing TS/TSX.
- [nextjs.md](nextjs.md) — §6: Next.js App Router patterns R1–R6, `useEffect`, refs, Server Action ordering. Read before writing or reviewing `apps/web` pages, components, hooks, Server Actions or Route Handlers.
- [testing.md](testing.md) — §7: test rules R-TEST-01..10. Read before writing or reviewing a unit, integration, E2E or red-team test.
- [guard-tests.md](guard-tests.md) — §7: rules for tests of hooks and guards. Read before writing or reviewing a guard, its test, or a `MUTATION:` comment in any test.
- [red-team.md](../../agents/red-team.md) — output contract for red-team RPC specs. Read before writing or reviewing a red-team RPC spec.
- [docs-and-comments.md](docs-and-comments.md) — §9–11: file renames, comments (R-CMT-01 to R-CMT-03), words in text. Read before renaming a file or writing a doc, comment or commit message.
- `.claude/skills/security/input-rules.md` and `.claude/skills/security/entry-rules.md`: input, output, endpoints, database results and errors (rows below). Read before writing or reviewing a Server Action, a Route Handler, a page read or a database call.
- `.claude/skills/user-feedback/SKILL.md` (R-UF) and `.claude/skills/ui-ux/SKILL.md` (R-UI): messages and screens. Read before writing or reviewing a page, a component or a text that a user reads.
- `.claude/rules/security.md` rules 15–24: the short form of the security-adjacent §5 and §6 rules. Loads by `paths:`.

## §N map
Source comments cite `code-style.md §N`; find §N here.

| § | Rule | File |
|---|---|---|
| §1 | File Size Limits | [components.md](components.md) |
| §2 | Component Rules | [components.md](components.md) |
| §2 | UI Rules | `.claude/skills/ui-ux/SKILL.md` |
| §3 | Function Rules | [components.md](components.md) |
| §4 | File and Folder Organisation | [components.md](components.md) |
| §5 | TypeScript Rules | [typescript.md](typescript.md) |
| §5 | No Type Casting Unvalidated External Data | R-INPUT-03, `.claude/skills/security/input-rules.md` |
| §5 | Soft-Delete Filter Requires the Column to Exist | `.claude/rules/security.md` rule 16 |
| §5 | Destructure Supabase Mutation Results | R-ENTRY-04, `.claude/skills/security/entry-rules.md` |
| §5 | Destructure SELECT Query Results Too | R-ENTRY-04, `.claude/skills/security/entry-rules.md` |
| §5 | Run Every New Function Before Push | `.claude/rules/security.md` rule 19 |
| §5 | Sanitize Error Messages Returned to Callers | R-ENTRY-05, `.claude/skills/security/entry-rules.md` |
| §5 | Escape Dynamic Values in HTML/SVG/XML Templates | R-INPUT-06, `.claude/skills/security/input-rules.md` |
| §5 | Log Every Error Path, Including Rollbacks | R-ENTRY-05, `.claude/skills/security/entry-rules.md` |
| §5 | No Hardcoded Supabase URLs | `.claude/rules/security.md` rule 23 |
| §6 | Next.js App Router Patterns | [nextjs.md](nextjs.md) |
| §6 | Re-throw Redirect Errors in Server Component Catch Blocks | R-ENTRY-06, `.claude/skills/security/entry-rules.md` |
| §7 | Testing Rules | [testing.md](testing.md) |
| §7 | Guard Tests | [guard-tests.md](guard-tests.md) |
| §8 | Enforcement of these rules | [SKILL.md](SKILL.md) |
| §9 | Critical Lifecycle Rule: File Renames & Documentation | [docs-and-comments.md](docs-and-comments.md) |
| §10 | Comment Accuracy — any claim, not just SQL (R-CMT-01 to R-CMT-03) | [docs-and-comments.md](docs-and-comments.md) |
| §11 | Words in text | [docs-and-comments.md](docs-and-comments.md) |

## 8. Enforcement of these rules
Enforcers: Biome (`pnpm lint`), the CI reviewer (`claude-review.yml`), code-review (skill).
- Page files with logic instead of composition — the CI reviewer
- Components with direct Supabase queries (no Server Component pattern) — the CI reviewer
- Functions longer than 30 lines, including a pre-existing one the diff makes longer (EXCEPTION: React render/return bodies of pure JSX composition, no branching/data-transform — allowed up to 35 lines; see §3) — the CI reviewer (>50 lines: Biome `complexity/noExcessiveLinesPerFunction`)
- Functions with >3 parameters — Biome `complexity/useMaxParams`
- Nesting deeper than 3 levels — the CI reviewer
- `any` types — Biome
- Non-null assertions without a comment (not in `*.test.*` or `*.spec.*` files — biome.json override) — the CI reviewer
- Barrel `index.ts` files — Biome `performance/noBarrelFile` (value re-exports)
- Import boundaries (§4 Import Boundaries) — the CI reviewer, code-review (skill)
- Zod schema `…Schema` and Server Action `…Result` naming (§4 Naming Conventions) — the CI reviewer, code-review (skill)
- Component props not wrapped in `Readonly<…>` (ERROR — see Section 5) — Biome `biome-plugins/readonly-props.grit`
- Date/time display (R-UI-07) via `toLocale*String` or `Intl.DateTimeFormat` outside `formatUtc` (`apps/web/lib/utils/format-utc.ts`) in non-test `apps/web/{app,components,lib}` files — Biome `biome-plugins/no-locale-date-format.grit` (does not see `globalThis.Intl…`, a destructured `DateTimeFormat`, `Date#toString` or a `${date}` template; also flags `Number`/`Array#toLocaleString` and `Intl.DateTimeFormat().resolvedOptions()` — use `Intl.NumberFormat`, or `// biome-ignore` with a reason)
- `useEffect` used for data fetching (hydration guards are exempt — see Section 6) — the CI reviewer
- Missing tests for new utility functions — test-writer
- Database results without an error check (R-ENTRY-04, `.claude/skills/security/entry-rules.md`) — `apps/web/scripts/code-rules/results-and-errors.test.ts`, code-review (skill)
- Array-valued fields in fan-out/dispatch functions guarded with `Array.isArray(...)`, not a bare truthy/length check (see Section 5) — code-review (skill)
