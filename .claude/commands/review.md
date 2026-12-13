Review the current feature or recent changes for code quality, security, and correctness.

Load the `review-gate` skill first.

## What to do
1. Run `git fetch origin` (abort if it fails — see `.claude/skills/review-gate/agent-workflow.md` § "Always diff against `origin/master`, never the bare local `master`"), then `git diff origin/master...HEAD` (full branch diff) or `git diff --staged` to see recent changes
2. Check against `.claude/skills/code-style/SKILL.md` and its linked files — flag any violations
3. Check against `docs/security.md` — flag any security issues
4. Look for: missing tests, missing error handling at boundaries, type safety gaps
5. **Spec compliance** — if a spec exists for this feature (check via spec-workflow MCP `spec-status`), verify implementation matches the approved spec
6. **Steering drift** — note any drift findings from doc-updater agent (stale docs, mismatched schemas). Flag for resolution before merge.
7. Output a structured review with: PASS / WARNING / BLOCKING items

Be specific: include file:line references for every issue found.
