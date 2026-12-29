# Agent Rules — review triage (CI reviewer)

> `github-actions[bot]` reviewer on the pushed PR (`claude-review.yml`) | Trigger: every push to an open PR | A standing `CHANGES_REQUESTED` blocks the merge

## Purpose
The CI reviewer reviews the PR diff on GitHub against `.claude/skills/code-style/*.md`, the `ui-ux` and `user-feedback` skills, `docs/security.md` and `.github/review/security-rules.md`. Catches: observability gaps on `.select('id')` chains, runtime guard omissions on RPC casts, cleanup ordering, helper hoisting, error-path consistency.

Triage runtime: `/reviewtriage`. Reply runtime: `/replyreview`. This file is binding.

## Trigger Conditions
Runs on every push to an open PR. Nothing local invokes it and no internal round waits on it — its findings arrive after the pre-push gate has already ended.
- **Silence is not a pass.** Confirm a verdict review exists for the CURRENT head SHA before reading an absence of findings as clean.

## Apply-vs-Defer

The triage table below decides class; verdict is bound by `agent-workflow.md § Apply-vs-Defer Discipline`. **Default to APPLY.** DEFER needs ALL three: ≥30 LOC, separate concern, a design decision the PR doesn't establish.

## Verify Before Acting — MANDATORY GATE

A reviewer finding is a HYPOTHESIS, never an observation. It may not trace
a `CREATE OR REPLACE` chain, know which directories are frozen, or avoid a superseded definition. Confirm the factual premise against source before ANY edit, including
"obviously right" ones (same defect class as an unverified comment, `.claude/skills/code-style/docs-and-comments.md` §10 — worse,
since the finding arrives pre-argued and reads as already-checked).

### Which claims REQUIRE source verification (not optional, not "if unsure")

| Claim shape | Required check |
|---|---|
| "function X does / does not do Y" | Trace to the LATEST definition — EVERY supersession form (an OPEN set, enumerated in `agent-workflow.md`), sorted by timestamp prefix, and for the MATCHING SIGNATURE — an overloaded function has a different body per argument list. Never the first match. |
| "file X writes / reads column Y" | `grep` the column in that file. Absence is proof; do not infer from the filename. |
| "constraint / index / policy Z enforces W" | Read the constraint body. Which constraint carries a rule is frequently NOT the one its name suggests. |
| "this is a type error" / "this is a syntax error" | Run a **scoped** type-check that actually INCLUDES the file (see `agent-workflow.md § Plan Validation`). A green `tsc` from a config that excludes the path proves nothing. |
| "cite X instead" | Verify X exists AND is current. |
| A count, total, line number, or an EXTENT quantifier (`most`, `every`, `neither`) | Recompute the count; establish the extent against a case that could falsify it (`.claude/skills/code-style/docs-and-comments.md` §10 cl.7). Line numbers drift; prefer citing a grep-able predicate. |

### Which may be applied on the strength of a green test

Purely mechanical edits where a wrong value fails immediately — literal-to-constant, a rename, a
comment relocation. The test IS the check. **A behaviour change is never in this class:** pair it
with a mutation test (break the mechanism, confirm exactly the intended test goes red) before
committing.

## Finding Classification (read source, do not trust labels)

Severity labels (`trivial`, `minor`, `major`, `critical`, `nitpick`, `potential_issue`) are advisory — verify against the actual code.

| Class | What it looks like | Verdict |
|---|---|---|
| **Real safety** | Missing error path, missing runtime guard on `as unknown as T` cast, unhandled rejection, race condition, leak, silent zero-row no-op | **APPLY** |
| **Project rule alignment** | Violates a rule in the `code-style` skill (`.claude/skills/code-style/`) or `security.md` (e.g. R-ENTRY-04 mutation `{ error }` destructure, R-INPUT-03 cast guard pairing, §10 audit-event subquery soft-delete filter), or a screen rule that `.github/review/security-rules.md` marks CRITICAL | **APPLY** |
| **Readability that aids a future reader** | Helper hoisted out of a loop, name clarifies a non-obvious branch, comment explains a hidden invariant | **APPLY if < 10 lines** |
| **Aesthetic preference** | Pure style choice with no observable behaviour change; prefers a different but equivalent shape | **SKIP with reason** |
| **Contradicts the codebase pattern** | Suggestion would diverge from how 5+ similar files do the same thing (codebase consistency wins). Not for a breach of a written rule: a screen rule wins over older screens (R-UI-08) | **SKIP with reason** |
| **Scope expansion** | "While you're here, also rewrite X" — outside the PR's purpose | **DEFER to GitHub Issue** |

## Where the Loop Stops

The CI reviewer on the pushed PR is the authoritative gate. Never merge on `CHANGES_REQUESTED`, and bind the verdict to the CURRENT head SHA: a `CHANGES_REQUESTED` on a
superseded commit is cleared by a later review on HEAD.

Its findings land after the pre-push gate has ended, so they are out of scope for this branch's
review loop.

### Unread files

- `Unread files: none` is not a finding: no triage, no reply, no comment.
- `Unread files: <paths>` is a `CHANGES_REQUESTED` verdict. An agent never dismisses it. The user reads
  the files and dismisses it with a reason, or a new commit gets a new review that passes the
  verdict check, which supersedes it (Decision 78). It gets no reply and no comment: a comment does not
  clear it.
- A red check on a `COMMENT` verdict clears by a new commit, or by a re-run within the limit of `.claude/commands/automerge.md` § Merge policy.

## Handling Results

### DO
- Triage via `/reviewtriage`; reply via `/replyreview` AFTER the fix is pushed — an unpushed SHA leaves the finding open.
- Verify the factual premise of every finding against source before triaging (§ Verify Before Acting).
- Give every finding a terminal disposition — APPLIED, DEFERRED with a filed issue, or SKIPPED with a written reason.
- For DEFER, file a GitHub Issue with the finding's context (`agent-workflow.md` § Before an issue). An open security gap: `.claude/skills/security/SKILL.md`, R-SECRET-04.
- Treat `nitpick`/`trivial` findings with the same source-reading rigour as `potential_issue`/`major`.
- When SKIPPING, give a concrete reason.

### NEVER
- Trust a severity label as a triage shortcut — read the code.
- Apply every finding to make the reviewer silent — refactor-induced bugs creep in.
- Skip a finding as "just a nit" — `nitpick`/`trivial` findings have been genuine rule violations.
- Merge on a standing `CHANGES_REQUESTED`, or read an absent review as an approval.
- Bypass the skip-with-reason requirement — every skip needs a one-line rationale.
- Defer something < 10 lines and clearly in scope — DEFER needs all three: ≥30 LOC, separate concern, design decision (`agent-workflow.md § Apply-vs-Defer Discipline`).

## Common Pitfalls Observed

Patterns observed triaging reviewer findings — what it catches that internal agents miss, and its failure modes. An open list; add as new ones surface.

1. **Service-role cleanup discarding `.select('id')` result.** R-ENTRY-04.
2. **Cast `as unknown as T` without runtime guard.** R-INPUT-03.
3. **Silent failure paths on cleanup.** `.update(...)` without `{ error }` destructure in afterEach.
4. **`.clear()` of an in-memory ID set unreachable on cleanup throw.** Needs try/finally.
5. **Helper functions defined inside a `for`-loop iteration.** Hoist out, pass as parameter.
6. **The reviewer flags a Postgres guard "missing" without tracing the supersession chain** (EVERY form,
   `agent-workflow.md`). Trace to the LATEST definition for the MATCHING SIGNATURE.
   Recheck against `supabase/migrations/`.
7. **The reviewer proposes a fix CONTRADICTING a documented rule/decision — verify first.** Check
   `.claude/skills/code-style/*.md`/`security.md`/`agent-*.md` before applying any guard-removing or
   value-relocating suggestion (the CI reviewer too). The contradiction may live in a code comment, not a
   rules file. For CSS layout/sizing, MEASURE (localhost repro + `getBoundingClientRect`), don't
   reason about the cascade.
8. **The reviewer can fabricate a construct that doesn't exist** — duplicate declaration, phantom import,
   non-existent call site, any severity. Before acting on a claimed SYNTAX/TYPE error, grep for the
   construct and check `tsc` is green under a config that INCLUDES the file (`apps/web/tsconfig.json`
   excludes integration tests; `apps/web/e2e/**` is under `tsconfig.e2e.json`; `apps/web/scripts/**` uses
   `tsconfig.scripts.json` and each client in a script has the type `<Database>`
   (`scripts-guards.test.ts`)). A green suite proves nothing unless a
   test loads the file. Mirror risk: the reviewer can also assert ABSENCE of a guard that exists — grep either way.
   **And a referent OUTSIDE repo-grep visibility** — an issue or PR number, a ticket, a dashboard.
   The reviewer reads the repository, so it may call a live `#1026` "unsupported" or "stale". Watch the
   FRAMING, not just the word "exist", and resolve it in the right namespace: `gh issue view <N>`,
   `gh pr view <N>` — confirming the referent exists AND that its subject matches the citation.
9. **A reviewer DISPOSITION suggestion is highest-risk to adopt verbatim — diff against 2-3 existing
   implementations first.** Disposition = the behavioural policy a fix encodes (return-on-error,
   fallback value, validation posture, retry-vs-fail); the reviewer sees only the diff, not the convention,
   and can invert the codebase's. Find 2-3 nearest same-operation implementations, match their
   disposition, record any divergence in the reviewer reply.
