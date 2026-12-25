## 9. Critical Lifecycle Rule: File Renames & Documentation
**When renaming core files** (e.g., `middleware.ts` → `proxy.ts`), **always grep all docs for stale references before committing**. Pattern to check:
- `docs/*.md` for code examples
- `.claude/rules/*.md` for file paths
- `.claude/commands/*.md` and `.claude/agents/*.md` for references

`.claude/hooks/check-prose-paths.mjs` runs at pre-commit and in CI. It blocks a file path written
in PROSE that does not resolve on disk. Its suppression marker is `prose-path-ok: <reason>`.
Read the guard's header for its mechanics and bounds.
---
## 10. Comment Accuracy — any claim, not just SQL

### R-CMT-01 Comment only what the code cannot say
Rule: A code comment states only what the code cannot say. It holds no history, no closed issue number and no "for now". It does not repeat the name of a test.
Why: Old and obvious comments hide the few that matter.
Check: new check: a pull request that closes an issue leaves no reference to it in source comments outside tests (#2234). The rest is review.
Derive: `git grep -n -E '(//|\*).*#[0-9]{3,5}' -- 'apps/web/*.ts' 'apps/web/*.tsx' 'packages/db/src/*.ts' ':!*.test.*' ':!*.spec.*' ':!apps/web/e2e/*'`
Sources: https://google.github.io/eng-practices/review/reviewer/looking-for.html ("comments are for information that the code itself can't possibly contain, like the reasoning behind a decision"; "regular expressions and complex algorithms often benefit greatly from comments"); `CLAUDE.md` RULE 0; Decision 387 (comments that stay, workarounds that are filed)
- Allowed: a limit from outside (browser, library, law), a security reason, a public contract (what a function does, takes and returns), and a complex algorithm or regular expression.
- Allowed: a comment that a tool reads. Examples: `biome-ignore`, `@ts-expect-error`, `prose-path-ok:`, `@vitest-environment`, `Check-id:`, `MUTATION:`, `GROUP:`, `CONTROL:`, types in JavaScript files.
- Allowed: a comment that another rule asks for. Examples: the reason for a non-null assertion, for more than three parameters, for a function with owner rights, for a missing deleted-row filter, for a sign-in check inside the function, for a new dependency.
- An open issue number is allowed only as R-CMT-02 says.
- When you rename a test, check the comments in its body too.
- Never edit a merged migration for its comments (R-MIG-01). Clean tests, end-to-end specs and scripts when you next edit them.
- Code from before this rule: #2234.

### R-CMT-02 A workaround names its reason and its open issue
Rule: Fix a workaround or file an issue for it. Its comment gives the reason and the open issue number. A new workaround needs the approval of the product owner. New: the number of suppressions for each lint rule never rises.
Why: A shortcut without an owner stays for ever.
Check: existing check: CHK-TEST-07 (`check-suppressions`) compares the number of suppressions of each kind with its limit in `.claude/suppression-limits.json`, and refuses `eslint-disable`, `@ts-ignore` and `@ts-nocheck`. CHK-SEC-03 also refuses `@ts-ignore` where Biome sees it (`noTsIgnore`). Biome needs a reason text; TypeScript refuses an unneeded `@ts-expect-error`. Not covered: a rule that is switched off in `biome.json`; if the reason and the issue are right; a limit that rises in the same pull request as other work (the diff of the limits file shows it).
Derive: `node .claude/hooks/check-suppressions.mjs`
Sources: https://biomejs.dev/analyzer/suppressions/ ("The reason, after the colon. It is required, so write something that helps your teammates"); https://www.typescriptlang.org/docs/handbook/release-notes/typescript-3-9.html ("if there's no error, TypeScript will report that `// @ts-expect-error` wasn't necessary"; "`// @ts-ignore` will do nothing if the following line is error-free"); Decisions 387 (fix or file) and 389 (limits never rise)
- A workaround is code that we would remove if a known fault or a missing part were fixed.
- A suppression that is not a workaround needs its reason only. The number still counts it.
- An old workaround needs only its open issue, no approval.
- New: only the product owner raises a limit, in a separate pull request.
- When the issue closes, the workaround and its comment go in the same pull request. If the workaround stays, the issue stays open.
- The reason names the cause, not the rule that is switched off.
- Code from before this rule: #2234, #1619.

### R-CMT-03 A comment is proven in the code
Rule: Check each claim of a comment in the code before you write it. When you change a claim, search the repo for its other copies. For a list that can grow, give the command that finds it.
Why: The next reader trusts a comment when deciding if a guard can go.
Check: not mechanisable: only a reader can compare the meaning of a comment with the code. A path in a text is checked by `.claude/hooks/check-prose-paths.mjs`.
Derive: none
Sources: `CLAUDE.md` RULE 00 point 2 ("Check each claim in the code or a source")
- The rule covers comments, documents and commit messages.
- A closed list may name its members. An open list may name examples, or members with a date.
- The working steps are clauses 1 to 8 below, with the paragraph on the latest definition of a database function.

### Working steps of R-CMT-03

A comment or doc that asserts behaviour the code does not have. A wrong comment is worse than none —
it is what the next reader trusts when deciding whether a guard can safely be removed.
1. **Never propagate a claim from another doc — re-derive it from the code.** A doc is evidence of
   what someone believed, never of what the code does.
2. **Never enumerate an OPEN set — state how to derive it.** A set that can gain a member (files in
   a directory, tables carrying a policy, sites matching a pattern) gets a DERIVATION: a command, a
   query, a pointer to the authoritative list. Name members only as explicit ILLUSTRATIONS or with
   an as-of date. CLOSED sets are fine.
3. **A partial comment edit is the tell.** Editing part of a comment block means reading the whole
   block, then grepping the retracted phrase repo-wide: `git grep -nF -- '<retracted phrase>' -- :/`
   (or `grep -RFn -- '<phrase>' .` from the root). Both `-F` and the repo-wide path are load-bearing
   — without them a regex or a subtree-only search fails open. A claim re-typed unchanged inside a reflowed block is a NEW assertion on a `+` line
   that reads as old text. Reviewer-judged; the grep above is yours to run.
   **Grep the CLAIM, not only the STRING that expressed it** — a sweep anchored on the retracted
   wording reports clean on every paraphrase of the same assertion. Search a distinctive TOKEN of
   the subject (the command, the filename, the field), not the sentence that carried it. Partial
   remedy for "Grep-blind: paraphrase" in `.claude/skills/review-gate/agent-workflow.md § Rule-Mirror Sync`.
4. **Verify the fix is STAGED, not merely written** — `git grep` reads the working tree and goes
   clean the moment text is on disk. Run `git diff --staged` AND
   `git status --short --untracked-files=all` (the flag is needed because
   `status.showUntrackedFiles=no` silently drops `??` lines).
5. **Re-reading finds incoherence; only re-deriving finds a claim that's coherent and false.**
   While a source file is open to verify one claim, re-derive every OTHER claim in the block that
   file can answer before closing it. Evidence must hold for the situation the claim applies
   to, not only for the artifact cited: a migration guarded by `ON CONFLICT DO NOTHING`
   establishes nothing about an environment where the row already existed.
6. **A commit message may not cite a SHA that does not resolve.** Verify with
   `git rev-parse --verify <sha>` (no `--quiet`, which conflates ambiguous and absent). It proves
   the commit EXISTS, never that the claim about it is true. An existence claim ("<sha> already
   carries X"): `git grep -nF -- '<X>' <sha> -- <path>` before writing it. Reviewer-judged.
7. **Recompute any count, and test any EXTENT QUANTIFIER, as the LAST authoring step, against
   the final diff.** Distinct from cl.2 (enumerating an open set): this governs a count you've
   decided to state — measuring it before your commit's remaining edits land makes it stale on
   arrival. Prefer shipping the derivation as a runnable command over stating the number
   (`check-file-size-guard.mjs --stats`). **"Count" includes EXTENT QUANTIFIERS** (`most`, `every`,
   `neither` — an open, illustrative set, governed by cl.2): replace the word with the command that
   establishes the extent, or test it against a falsifying fixture — a UNIVERSAL needs the case
   expected to FAIL.
8. **A correction is the likeliest place to write a NEW inaccuracy.** Clauses 1-3 target text you
   did not rewrite; the commoner failure is the sentence you just wrote to FIX one. Re-derive a
   correction before committing it, on the same terms as the claim it replaces.

Before asserting any DB/RPC guard, ownership, replay/idempotency, or invariant behaviour, trace to
the LATEST definition for the MATCHING SIGNATURE — supersession forms are an OPEN set
(`.claude/skills/review-gate/agent-workflow.md § "name EVERY supersession form"`) reaching beyond the function body
(`ALTER FUNCTION`, `ALTER POLICY`, triggers, constraints, indexes, GRANTs). A replay branch is only
reachable while its NOT DEFERRABLE unique index or constraint exists.
This is the WRITE-side companion to the review-side "Pre-Flag Verification" rules in
`.claude/skills/review-gate/agent-*.md` and `.claude/agents/*.md`.

---
## 11. Words in text
Write "organisation", never "school". Write "training organisation" only when the kind of organisation matters. This applies to text we write; quotes stay as written.
