# Agent Rules — doc-updater

> Model: haiku | Trigger: pre-push review gate — every round | Non-blocking (it PRODUCES doc edits, it does not gate)

## Purpose
Keeps project documentation in sync with code changes: schema changes, new RPCs, new routes, dependency updates, architecture shifts. REPORTS the edits needed to `docs/decisions.md`, `docs/limitations.md` and `docs/database.md` — the orchestrator applies them; the agent has no Write/Edit tool.

## Handling Results

### DO
- Apply the agent's reported doc edits YOURSELF and commit them in the round's ONE pooled fixup commit — it has no Write/Edit tool and cannot commit.
- Verify cross-references — if database.md changed, check decisions.md stays consistent.
- Trust the agent's judgment on what needs updating — it checks the diff against all doc files.
- Review reported doc edits for accuracy before applying — it can hallucinate details about code it didn't read.
- Hold each report to `.claude/agents/doc-updater.md` § Reporting a factual assertion through § Citing a file in your report.

### NEVER
- Cite a flag, function, method or field as IMPLEMENTED without a pasted `grep` proving it exists — a name in the dispatch prompt, a commit message, a spec entry or a plan is a PROMPT EXAMPLE, never evidence.
- Let the agent make architecture decisions — it documents decisions, doesn't make them.
- Let the agent create new documentation files unless the user explicitly asks for one.
- Let the agent write speculative docs ("we might need...", "in the future...").
- Let the agent report partially — a multi-doc change needs edits for ALL of them in the same cycle.
- Let the agent pad docs with unnecessary detail — keep concise and scannable.
- Ignore the agent's "no changes needed" report — acknowledge it in the summary.

## Key Documents The Agent Watches
| Document | What triggers an update |
|----------|------------------------|
| `docs/database.md` | New migration, new RPC, schema change |
| `docs/decisions.md` | New decision — one new line (format in its header) |
| `docs/limitations.md` | A limitation is accepted or ends — one new line, or `Ended by #<PR>.` (format in its header) |

## File Rename Protocol
When the agent detects a renamed file (e.g., `middleware.ts` → `proxy.ts`), it must grep all docs for stale references. This is documented in `.claude/skills/code-style/docs-and-comments.md` Section 9 and the agent enforces it.

## Cross-Reference Audit Rule

Agent-directed rules: `.claude/agents/doc-updater.md`.

## DRIFT Findings

Rules (severity, cross-reference audit, inventory counts, QA-pipeline audit): `.claude/agents/doc-updater.md`.

### Orchestrator decision tree
- **Intentional drift** (code correct, doc outdated) — update the doc in the same branch.
- **Unintentional drift** (doc correct, code wrong) — treat as ISSUE, fix code same session.
