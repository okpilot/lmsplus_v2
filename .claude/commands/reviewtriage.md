Triage CI reviewer (`github-actions[bot]`) review comments on the current PR and decide what to fix, skip, or defer to GitHub Issues.

Load the `review-gate` skill first.

## What to do

1. Find the open PR for the current branch:
   ```bash
   gh pr list --head $(git branch --show-current) --state open --json number,url --jq '.[0]'
   ```

2. Fetch the CI reviewer signals (run both `gh api` calls in parallel):
   ```bash
   # Inline review comments (Severity CRITICAL/ISSUE/SUGGESTION)
   gh api repos/{owner}/{repo}/pulls/NUMBER/comments --paginate --jq '.[] | select(.user.login == "github-actions[bot]") | {type:"inline", id, path, body}'

   # Verdict review
   gh api repos/{owner}/{repo}/pulls/NUMBER/reviews --paginate --jq '.[] | select(.user.login == "github-actions[bot]" and ((.body // "") | startswith("<!-- claude-review-verdict -->"))) | {type:"review", id, state, submitted_at, body}'
   # Verdict body: one finding per line after the `<!-- claude-review-verdict -->` marker, plus one `Unread files:` line (rules: agent-review-triage.md § Unread files); triage a line with no inline thread like an inline finding.
   ```

3. **Investigate each comment against the source code** (MANDATORY — applies to inline comments and verdict lines):
   - Do NOT triage based on the reviewer's severity labels, category tags, or summary alone
   - For every comment: read the actual file and lines referenced, verify the claim is true
   - Check whether the thing the reviewer says is missing actually exists somewhere else in the codebase (grep for it)
   - Check whether the suggestion contradicts an existing project rule or decision
   - Only after reading the source can you assign a verdict — never skip or dismiss based on labels
   - **Verifying the FILE PATH is not verifying the CLAIM.** A finding can cite a correct path and
     correct line numbers and still be wrong on the merits — that is the common case, not the rare
     one. Follow the claim-shape table in `.claude/skills/review-gate/agent-review-triage.md`
     § Verify Before Acting — MANDATORY GATE: trace a function to its LATEST definition (both
     `CREATE OR REPLACE` and `DROP`+`CREATE`), grep for a column said to exist, read the constraint
     body rather than trusting its name, run a SCOPED type-check for a claimed type error, confirm a
     proposed citation is current, recompute any count, and establish any asserted extent.

4. For each comment, extract:
   - **Severity**: Trivial / Minor / Major (the leading CRITICAL / ISSUE / SUGGESTION token — verify against source)
   - **Category**: Bug, Security, Refactor, Test, Docs, UX, Nitpick
   - **File + lines** affected
   - **One-line summary** of the issue

5. Triage into three buckets:
   - **FIX NOW** — real bugs, security issues, rule violations from the `code-style` skill (`.claude/skills/code-style/`) / `security.md`, or a screen rule that `.github/review/security-rules.md` marks CRITICAL
   - **DEFER** — valid improvements that don't block merge (create GitHub Issues)
   - **SKIP** — false positives, already handled, or disagree with reasoning

6. Present a structured triage table to the user with columns: #, File, Severity, Issue, Verdict, Why

7. After user approval:
   - For FIX NOW items: plan and implement fixes (use subagents for multi-file changes)
   - For DEFER items: search first (`.claude/skills/review-gate/agent-workflow.md` § Before an issue), then create GitHub Issues with the reviewer's context (`gh issue create`). An open security gap: `.claude/skills/security/SKILL.md`, R-SECRET-04.
   - For SKIP items: reply to the comment with the reason (`/replyreview`)

## Triage guidelines

### Fix now if:
- Real bug (wrong output, crash, data loss)
- Security gap (auth bypass, injection, DoS, answer exposure)
- Violates a rule in the `code-style` skill (`.claude/skills/code-style/`) or `security.md`, or a screen rule that `.github/review/security-rules.md` marks CRITICAL
- Any finding the default-APPLY rule covers (`.claude/skills/review-gate/agent-workflow.md` § Apply-vs-Defer Discipline > When to APPLY)

### Defer if:

`.claude/skills/review-gate/agent-workflow.md` § Apply-vs-Defer Discipline is binding here: default APPLY; DEFER criteria and the deferred-issue contents are in § When to DEFER and § What every deferred issue must include.

### Skip if:
- False positive (the reviewer misread the code)
- Already handled by existing defense-in-depth
- Disagree with the suggestion (explain why)
