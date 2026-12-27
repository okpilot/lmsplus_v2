---
name: review-gate
description: Orchestrator-only rules for planning, the pre-push review gate, finding triage and rule edits. Load before planning any change other than a single-file edit under 10 lines that is not a fixup after a review round, dispatching any gate agent (plan-critic, reviewers, red-team, security-auditor), triaging findings, or editing a rule or its mirrors.
---

# Review gate — orchestrator rules

The orchestrator loads this skill; subagent definitions cite individual files in it.

| File | Read when |
|---|---|
| `agent-workflow.md` | Think First (every change, every ticket), planning, plan validation, the gate loop, finding validation, apply-vs-defer, PR/push batching, rule-mirror sync, delegation |
| `review-rules.md` (R-REV-01 to R-REV-03) | running the pre-push gate, adding a check, judging a dependency advisory |
| `agent-critic.md` | dispatching plan-critic; loop round discipline |
| `agent-code-review.md` | dispatching code-review (skill) |
| `agent-doc-updater.md` | applying doc-updater edits |
| `agent-test-author.md` | dispatching test-author before Execute; handling its output |
| `agent-test-writer.md` | handling test-writer output |
| `agent-red-team.md` | red-team trigger and results |
| `agent-review-triage.md` | triaging CI reviewer findings |
| `agent-security-auditor.md` | pre-push auditor results |
