Enter planning mode for the next task.

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

Load the `review-gate` and `github-projects` skills.

## What to do
1. **Check the board** — is there a related issue? If yes, move to **In Progress**. If no, create one.
2. **Read context** — relevant docs (database.md, security.md, decisions.md); official docs + industry practice for the libraries/areas touched (CLAUDE.md § Research first)
3. **Root cause check** — trace the code, understand *why* the problem exists. Is the described fix the RIGHT fix? (see `.claude/skills/review-gate/agent-workflow.md`)
4. **Requirement interview** — surface ambiguities in 3 categories: scope boundaries, behavioral ambiguities, priority trade-offs. Skip per the auto-skip list in `.claude/skills/review-gate/agent-workflow.md` § Requirement Interview; state the condition that applies.
5. **Create spec** — if 3+ files affected, create a spec via spec-workflow MCP (`spec-workflow-guide`). Skip for small changes.
6. **Break into steps** — ordered by dependency, identify files to create vs modify
7. **Run plan validation** — impact analysis, contract check, pattern scan, doc/schema check, security surface (see `.claude/skills/review-gate/agent-workflow.md § Plan Validation`)
8. **Plan-critic review** — run plan-critic agent to challenge the plan: approach first (`plan-critic.md § Approach Check`), then details. Skip for single-file changes under 10 lines that are not a fixup after a review round.
9. **Present to user** — concise plan with files, risks, validation results and Sources. Confirm before executing.
10. **Tests first** — after approval, save the plan under `.work/`, then test-author writes failing tests from it (`.claude/skills/review-gate/agent-test-author.md`); a plan with no behaviour change records `Tests first: SKIP — <reason>`.
11. **Flag blockers** — dependencies, open questions, or risks that need resolution before work starts.

Always plan before touching code. A 2-minute plan prevents 20 minutes of rework.
