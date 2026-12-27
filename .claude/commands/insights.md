Weekly self-review: analyse project health and audit the agent system.

## Part 1 — Project Health
1. Run `git log --oneline --since="7 days ago"` — what was built this week

## Part 2 — Agent System Health
2. Cross-reference agent health:
   - **Red-team**: list spec files in `apps/web/e2e/redteam/` vs mentions in `apps/web/e2e/redteam/attack-surface.md` — flag orphans and stale mappings
   - **Test-writer**: verify mock patterns still match codebase (Supabase client shape, auth helpers)
   - **Doc-updater**: confirm watched file list matches actual doc files in repo; note any unresolved DRIFT findings
   - **Security-auditor**: compare the rule ids in the agent definition with the rule files that its § Inputs names (R-REV-04, `.claude/skills/security/review-rules.md`) and with `docs/security.md`
   - **Inline guard waivers** — live waivers, never a count (the quoting set is OPEN, §10 cl.2):
     `git grep -n -e 'prose-path-ok:' | grep -v "git grep -n -e"`
     Quotations of the command, re-derive with:
     `git grep -n -e 'prose-path-ok:' | grep "git grep -n -e"`
     Do NOT exclude `.claude/hooks/`: it carries live waivers.
     Non-waiver residue (guard `WAIVER_RE`, help text, suite fixtures) is an
     OPEN set: a waiver carries a written reason, a description carries a `<placeholder>`.
     READ every reason. Growth means the detector must be RE-NARROWED, never baselined.
   - **Plan-critic**: review recent plan validations — were plans challenged effectively? Any false positives or missed issues?
3. **Delegation protocol** — review any logged subagent failures. Were they addressed? Any patterns in delegation breakdowns?

## Part 3 — Synthesis
4. List the insights for the product owner: do or drop. Each "do": `.claude/skills/review-gate/agent-workflow.md` § Before an issue. Edit a rule only at 2+ repeats and with the product owner's confirmation (`CLAUDE.md`).
5. Suggest: any new rules to add, any patterns to codify, any tech debt to prioritise

## Output Format
- 10-15 project health bullet points
- Agent health table (one row per agent):

| Agent | Status | Last Finding | Notable |
|-------|--------|-------------|---------|
| code-review (skill) | ✅/⚠️ | date | summary |
| test-writer | ✅/⚠️ | date | summary |
| doc-updater | ✅/⚠️ | date | summary |
| red-team | ✅/⚠️ | date | summary |
| security-auditor | ✅/⚠️ | date | summary |
| plan-critic | ✅/⚠️ | date | summary |
