Reply directly to all CodeRabbit and CI reviewer (`github-actions[bot]`) review comments on the current PR, inline on the exact comment thread.

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

A non-security PR (no diff path in `.coderabbit.yaml` `reviews.path_filters` includes) has no CodeRabbit threads; handle CI reviewer threads only.


## What to do

1. Find the open PR for the current branch:
   ```bash
   gh pr list --head $(git branch --show-current) --state open --json number,url --jq '.[0]'
   ```

2. Fetch all CodeRabbit and CI reviewer inline comments and extract their IDs:
   ```bash
   gh api repos/{owner}/{repo}/pulls/NUMBER/comments --paginate \
     --jq '.[] | select(.user.login == "coderabbitai[bot]" or .user.login == "github-actions[bot]") | {id, path, body: (.body | split("\n")[0:3] | join(" "))}'
   ```

3. Also fetch the review body for any "outside diff range" comments:
   ```bash
   gh api repos/{owner}/{repo}/pulls/NUMBER/reviews --paginate \
     --jq '.[] | select(.user.login == "coderabbitai[bot]" or (.user.login == "github-actions[bot]" and ((.body // "") | startswith("<!-- claude-review-verdict -->")))) | {id, state, body: (if ((.body // "") | startswith("<!-- claude-review-verdict -->")) then .body else ((.body // "") | split("\n")[0:5] | join(" ")) end)}'
   ```

4. Run step 6 for each LOGIN first. Reply once on each row it returns (step 2 is context only), directly on the comment thread:
   ```bash
   gh api repos/{owner}/{repo}/pulls/NUMBER/comments/COMMENT_ID/replies \
     -f body="Fixed in COMMIT_SHA. Brief description of what was done."
   ```
   - Reference the specific commit hash that contains the fix
   - Keep replies concise — one sentence describing the fix
   - If the finding was skipped, explain why (e.g., "False positive — the guard already exists at line X")

5. For **outside-diff-range comments, and CI verdict lines after the `<!-- claude-review-verdict -->` marker with no inline thread (including `Not reviewed:`)** (mentioned in the review body from step 3, not addressable inline), post a single **general PR comment** that addresses all of them:
   ```bash
   gh api repos/{owner}/{repo}/issues/NUMBER/comments \
     -f body="## Addressing outside-diff review comments

   All outside-diff findings have been fixed in COMMIT_SHA:

   **1. file.tsx (lines X-Y)** — description of fix
   **2. file.ts (lines X-Y)** — description of fix
   ..."
   ```

6. List unanswered threads, once per LOGIN (`coderabbitai[bot]`, `github-actions[bot]`); zero rows for both = done:
   ```bash
   set -o pipefail
   gh api "repos/{owner}/{repo}/pulls/NUMBER/comments" --paginate | jq -s --arg who 'LOGIN' '
     add
     | (map(select(.in_reply_to_id != null and .user.type != "Bot") | .in_reply_to_id)) as $answered
     | map(select(.user.login == $who and .in_reply_to_id == null and ((.id | IN($answered[])) | not)))
     | .[] | {id, path, line, first: (.body | split("\n")[0][:100])}'
   ```
   A non-zero exit is a failed check, not zero rows.

## Rules

- **Always reply inline** when the comment has a comment ID from the pulls/comments endpoint. Use the `/replies` sub-endpoint.
- **Never** leave a CodeRabbit or CI reviewer comment without a response — every finding gets a reply.
- **Reference the fix commit** hash in every reply so reviewers can verify.
- If a finding was **not fixed** (skipped or deferred), still reply explaining the decision.
- Run all reply API calls in parallel when possible for speed.
- Run step 6; expect zero rows.
