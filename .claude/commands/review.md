Review the current feature or recent changes for code quality, security, and correctness.

Load the `review-gate` skill first.

## What to do
1. Run `git fetch origin` (abort if it fails — see `.claude/skills/review-gate/agent-workflow.md` § "Always diff against `origin/master`, never the bare local `master`"), then `git diff origin/master...HEAD` (full branch diff) or `git diff --staged` to see recent changes
2. Check against `.claude/skills/code-style/SKILL.md` and its linked files, and for screens `.claude/skills/user-feedback/SKILL.md` and `.claude/skills/ui-ux/SKILL.md` — flag any violations
3. Check against `docs/security.md` — flag any security issues
4. Look for: missing tests, missing error handling at boundaries, type safety gaps
5. **Plan compliance** — verify the implementation matches the saved plan under `.work/`.
6. **Doc drift** — note any DRIFT findings from the doc-updater agent (stale docs, mismatched schemas). Flag for resolution before merge.
7. Output a structured review with: PASS / WARNING / BLOCKING items

Be specific: include file:line references for every issue found.
