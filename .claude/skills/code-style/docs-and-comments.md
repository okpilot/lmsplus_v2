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
9. **Test Comments: Audit After Renaming.** Omit narrative comments above `it(...)` when the name fully describes the behaviour; reserve comments for non-obvious WHY. When renaming a title to be behavior-first, audit inline body comments too — a comment describing the old, broader scenario goes stale once the title narrows. Drop it unless it carries a non-obvious WHY.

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
