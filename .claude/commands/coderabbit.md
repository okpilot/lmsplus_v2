Triage CodeRabbit and CI reviewer (`github-actions[bot]`) review comments on the current PR and decide what to fix, skip, or defer to GitHub Issues.

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

Load the `review-gate` skill first.

A non-security PR (no diff path in `.coderabbit.yaml` `reviews.path_filters` includes) has no CodeRabbit threads; handle CI reviewer threads only.


## What to do

1. Find the open PR for the current branch:
   ```bash
   gh pr list --head $(git branch --show-current) --state open --json number,url --jq '.[0]'
   ```

2. Fetch all CodeRabbit and CI reviewer signals (run these three `gh api` calls in parallel):
   ```bash
   # Inline review comments (file-level)
   gh api repos/{owner}/{repo}/pulls/NUMBER/comments --paginate --jq '.[] | select(.user.login == "coderabbitai[bot]" or .user.login == "github-actions[bot]") | {type:"inline", id, path, body}'
   # `github-actions[bot]` inline comments are the CI reviewer's findings (Severity CRITICAL/ISSUE/SUGGESTION); triage them like CR findings.

   # PR-level comments (summary, walkthrough, general remarks)
   gh api repos/{owner}/{repo}/issues/NUMBER/comments --paginate --jq '.[] | select(.user.login == "coderabbitai[bot]") | {type:"pr", id, body}'

   # Review metadata (approve/request-changes state + review body)
   gh api repos/{owner}/{repo}/pulls/NUMBER/reviews --paginate --jq '.[] | select(.user.login == "coderabbitai[bot]" or (.user.login == "github-actions[bot]" and ((.body // "") | startswith("<!-- claude-review-verdict -->")))) | {type:"review", id, state, submitted_at, body}'
   # CI verdict body: one finding per line after the `<!-- claude-review-verdict -->` marker, plus an optional `Not reviewed:` line; triage a line with no inline thread like an outside-diff finding.
   ```

2a. **ALWAYS extract the "Outside diff range comments" (MANDATORY — do not skip).**
   CodeRabbit cannot post inline comments on lines outside the PR diff, so it embeds those
   findings inside the **review body** instead (under a `⚠️ Outside diff range comments (N)`
   `<details>` block). They never appear in the `/comments` (inline) endpoint, so step 2's
   inline fetch alone WILL miss them. These are frequently the highest-severity findings
   (security/correctness on existing code the PR touches indirectly).

   - Do NOT triage from truncated review bodies — the `body` field is long and the outside-diff
     block is usually far down. Fetch each review body in FULL and search it:
     ```bash
     # For each review id that is CHANGES_REQUESTED/COMMENTED, dump the full body and locate the block
     gh api repos/{owner}/{repo}/pulls/NUMBER/reviews/REVIEW_ID --jq '.body' > /tmp/cr-review.txt
     grep -n "Outside diff range" /tmp/cr-review.txt   # then read that section in full
     ```
   - The header states the count (`Outside diff range comments (N)`) — confirm you extracted
     all N. Each entry has `file (k)`, a `` `line-range` `` + severity line, a bold title, and a
     suggested fix. Treat every one as a first-class comment in steps 3–7.
   - Also scan the same review bodies for any nested `<details>` finding blocks (CR sometimes
     nests additional remarks) so nothing is left untriaged.

3. **Investigate each comment against the source code** (MANDATORY — applies equally to inline AND outside-diff comments):
   - Do NOT triage based on the reviewer's severity labels, category tags, or summary alone
   - For every comment: read the actual file and lines referenced, verify the claim is true
   - Check whether the thing the reviewer says is missing actually exists somewhere else in the codebase (grep for it)
   - Check whether the suggestion contradicts an existing project rule or decision
   - Only after reading the source can you assign a verdict — never skip or dismiss based on labels
   - **Verifying the FILE PATH is not verifying the CLAIM.** A finding can cite a correct path and
     correct line numbers and still be wrong on the merits — that is the common case, not the rare
     one. Follow the claim-shape table in `.claude/skills/review-gate/agent-coderabbit.md`
     § Verify Before Acting — MANDATORY GATE: trace a function to its LATEST definition (both
     `CREATE OR REPLACE` and `DROP`+`CREATE`), grep for a column said to exist, read the constraint
     body rather than trusting its name, run a SCOPED type-check for a claimed type error, confirm a
     proposed citation is current, recompute any count, and establish any asserted extent.

4. For each comment, extract:
   - **Severity**: Trivial / Minor / Major (from CodeRabbit's own labels; CI reviewer findings: the leading CRITICAL / ISSUE / SUGGESTION token — but verify against source)
   - **Category**: Bug, Security, Refactor, Test, Docs, UX, Nitpick
   - **File + lines** affected
   - **One-line summary** of the issue

5. Triage into three buckets:
   - **FIX NOW** — real bugs, security issues, rule violations from `code-style.md` / `security.md`
   - **DEFER** — valid improvements that don't block merge (create GitHub Issues)
   - **SKIP** — false positives, already handled, or disagree with reasoning

6. Present a structured triage table to the user with columns: #, File, Severity, Issue, Verdict, Why

7. After user approval:
   - For FIX NOW items: plan and implement fixes (use subagents for multi-file changes)
   - For DEFER items: create GitHub Issues with the reviewer's context (`gh issue create`)
   - For SKIP items: reply to the comment with the reason (`/replycoderabbit`)

## Triage guidelines

### Fix now if:
- Real bug (wrong output, crash, data loss)
- Security gap (auth bypass, injection, DoS, answer exposure)
- Violates a rule in `code-style.md` or `security.md`
- **Any finding fixable in < 10 lines, regardless of category** — a one-line doc typo doesn't need a GitHub Issue, just fix it

### Defer if:

`.claude/skills/review-gate/agent-workflow.md § Apply-vs-Defer Discipline` is binding here and **default is APPLY**. DEFER
requires **all three** of: ≥ 30 LOC estimated (code + tests + docs), a genuinely separate concern
that could stand as its own PR, and a design decision this PR does not establish. A finding that
meets only one — "it's just a UX enhancement", "it's only a coverage gap", "it's a big doc rewrite" —
is an APPLY, not a defer. Each of these used to be listed here as an independent defer criterion;
they are not, and the looser list is what let deferrals accumulate.

Every deferred issue carries effort (S/M/L) + priority (P0–P2) + acceptance criteria + a link to the
originating finding.

### Skip if:
- False positive (the reviewer misread the code)
- Already handled by existing defense-in-depth
- Disagree with the suggestion (explain why)
