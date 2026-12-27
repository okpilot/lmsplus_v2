Enter planning mode for the next task.

Load the `review-gate` and `github-projects` skills.

## What to do
1. **Think First** — `.claude/skills/review-gate/agent-workflow.md` § Think First. Show the short answer and stop.
2. **Board** — move the ticket, if there is one, to **In Progress**.
3. **Read context** — relevant docs (database.md, security.md, decisions.md); official docs + industry practice for the libraries/areas touched (CLAUDE.md RULE 00 point 1)
4. **Break into steps** — ordered by dependency, identify files to create vs modify
5. **Run plan validation** — impact analysis, contract check, pattern scan, doc/schema check, security surface (see `.claude/skills/review-gate/agent-workflow.md § Plan Validation`)
6. **Plan-critic review** — save the plan under `.work/`, then run plan-critic per `.claude/skills/review-gate/agent-workflow.md` § Plan-Critic Review.
7. **Present to user** — concise plan with files, risks, validation results and Sources. Confirm before executing.
8. **Tests first** — after approval, test-author writes failing tests from the saved plan (`.claude/skills/review-gate/agent-test-author.md`).
9. **Flag blockers** — dependencies, open questions, or risks that need resolution before work starts.
