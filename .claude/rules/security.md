---
paths:
  - "apps/**"
  - "packages/**"
  - "supabase/**"
  - ".github/**"
  - ".claude/**"
  - "docs/**"
  - ".env.example"
  - ".gitignore"
  - "lefthook.yml"
  - "package.json"
  - "turbo.json"
  - ".npmrc"
  - ".mcp.json"
  - ".claudeignore"
  - "commitlint.config.js"
  - "CLAUDE.md"
  - "biome.json"
  - "knip.json"
  - "pnpm-workspace.yaml"
  - ".gitattributes"
  - ".github/review/security-rules.md"
---
# Security Rules — LMS Plus v2
> Full binding security reference: `docs/security.md`
> This file is a quick summary. When writing any DB/auth/API code, read `docs/security.md` first.
> **Citing these rules in code, docs, or migrations:** the §N numbers in *this* file do **not** match `docs/security.md`. When citing outside this file, use the rule **title** or cite `docs/security.md §N` directly — never `security.md §N` pulled from here.
## Critical rules (memorise these)
1. **Correct answers** — R-ASSESS-01 to R-ASSESS-05, `.claude/skills/security/exam-rules.md`. Facts: `docs/security.md` §4.
2. **RLS** — R-ACCESS-01 to R-ACCESS-10, `.claude/skills/supabase-rls/access-rules.md`. Organisation-wide policies: R-ORG-04; links: R-ORG-07; stored files: R-ORG-03, all in `.claude/skills/security/organisation-rules.md`. Clause facts and forms: `docs/security.md` §3. The time-bound `question-images` exception: `docs/security.md` §13.
3. **Service role key** — R-SECRET-03, `.claude/skills/security/SKILL.md`. Which app code may use it: R-ORG-02; scope of each use: R-ORG-01, `.claude/skills/security/organisation-rules.md`.
4. **Zod validation** — R-INPUT-01, `.claude/skills/security/input-rules.md`. Lengths, list sizes, search patterns, exports, reserved values: R-INPUT-02, R-INPUT-04, R-INPUT-05, R-INPUT-07, R-INPUT-08, same file.
5. **Audit log** — answers, events and consents are append-only: R-REC-03, `.claude/skills/supabase-rls/record-rules.md`.
6. **Soft delete** — removal of records, new tables, training records, test clean-up, syllabus items, reads that show deleted records: R-REC-01, R-REC-02 and R-REC-04 to R-REC-07, `.claude/skills/supabase-rls/record-rules.md`. Permitted real deletes: `docs/database.md` §3.
7. **Auth check in RPCs** — which definer functions check the caller, and `search_path`: R-FN-03, `.claude/skills/supabase-rls/SKILL.md`.
8. **Secrets** — R-SECRET-01; scanner false positives: R-SECRET-02, `.claude/skills/security/SKILL.md`. How the pushes are checked: `docs/security.md` §8.
9. **Soft-delete in RPCs** — definer reads hide deleted rows: R-FN-05, `.claude/skills/supabase-rls/SKILL.md`. Exceptions: `docs/security.md` §15, the authoritative list.
10. **Audit-event INSERT subqueries** — a lookup that feeds an audit event hides deleted rows: R-FN-05, `.claude/skills/supabase-rls/SKILL.md`.
11. **Multiple permissive RLS SELECT policies** — R-ORG-05, `.claude/skills/security/organisation-rules.md`. The case and the tables: `docs/security.md` §3 "Multiple Permissive SELECT Policies".
12. **Sibling SECURITY DEFINER RPC guard-set consistency** — compare the guard set with every sibling: R-FN-04, `.claude/skills/supabase-rls/SKILL.md`. Guard table, justified exceptions, token families and scope: `docs/security.md` §11c.
13. **Single-active-session invariant** — R-ASSESS-06; read side: R-ASSESS-05, `.claude/skills/security/exam-rules.md`. Facts: `docs/security.md` §11d and §4.
14. **Route Handler reads** — browser-started reads: R-ENTRY-01; what a Route Handler may change: R-ENTRY-02; writes in a read: R-ENTRY-03, `.claude/skills/security/entry-rules.md`. Facts of single handlers: `docs/security.md` § Route Handler reads.
15. **No Type Casting Unvalidated External Data**
R-INPUT-03, `.claude/skills/security/input-rules.md`.
16. **Soft-Delete Filter Requires the Column to Exist**
Only apply `.is('deleted_at', null)` to a table with a real `deleted_at` column — a non-existent column passes mocked Vitest chains, `tsc`, and Biome, and breaks only in production (`42703`). Mechanically enforced at pre-commit + CI (`.claude/hooks/check-soft-delete-guard.mjs`): parses `packages/db/src/types.ts` and blocks `.is('<column>')` on any table missing it, generalized beyond `deleted_at`. `docs/database.md` §3 has the fuller matrix.
17. **Destructure Supabase Mutation Results**
R-ENTRY-04, `.claude/skills/security/entry-rules.md`.
18. **Destructure SELECT Query Results Too**
R-ENTRY-04, `.claude/skills/security/entry-rules.md`.
19. **Run Every New Function Before Push**
Run each new or changed plpgsql function once before push; some SQL errors appear only at run time. R-MIG-05, `.claude/skills/supabase-rls/SKILL.md`.
20. **Sanitize Error Messages Returned to Callers**
R-ENTRY-05, `.claude/skills/security/entry-rules.md`.
21. **Escape Dynamic Values in HTML/SVG/XML Templates**
R-INPUT-06, `.claude/skills/security/input-rules.md`.
22. **Log Every Error Path, Including Rollbacks**
R-ENTRY-05, `.claude/skills/security/entry-rules.md`. What a log line may hold: R-LOG-03, `.claude/skills/security/SKILL.md`.
23. **No Hardcoded Supabase URLs**
Never hardcode Supabase project-ref URLs. Derive from `process.env.NEXT_PUBLIC_SUPABASE_URL` (client) or server-only env vars (Server Actions) — a hardcoded URL breaks local dev (`http://localhost:54321`).
24. **Re-throw Redirect Errors in Server Component Catch Blocks**
R-ENTRY-06, `.claude/skills/security/entry-rules.md`.
25. **Details of an open security gap stay private** — R-SECRET-04, `.claude/skills/security/SKILL.md`.
26. **Sign-in, headers and logs** — sign-in, roles, identity, passwords, redirects: R-AUTH-01 to R-AUTH-10, `.claude/skills/security/sign-in-rules.md`. Security headers: R-HDR-01. Event log and server log: R-LOG-01 to R-LOG-03. Both in `.claude/skills/security/SKILL.md`.
27. **Attempts, grading and supervised exams** — R-ASSESS-07 to R-ASSESS-15, `.claude/skills/security/exam-rules.md`. Facts: `docs/security.md` §11 to §11b.
28. **Privacy** — consent, minimum data, data export, staff notes, privacy notice, health data: R-PRIV-01 to R-PRIV-08, `.claude/skills/security/privacy-rules.md`. Facts: `docs/security.md` §12.

## When the security-auditor agent runs
On every `git push` via Lefthook pre-push hook. Blocks on CRITICAL and HIGH findings. Audits the whole branch of each pushed ref. See `.claude/agents/security-auditor.md` for full checklist.
