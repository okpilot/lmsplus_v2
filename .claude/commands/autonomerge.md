Complete the described work autonomously through the full pipeline, open the PR, report status — and then **stop. You do NOT merge.** The user keeps merge authority.

Load the `review-gate` skill first.

> ## ⚠️ THIS COMMAND DOES **NOT** MERGE.
> Same autonomous work as `/automerge`, but it **halts at the open, green PR** and hands off to the user. Never run `gh pr merge` under this command.
> If you want it to merge itself once CI is green and the CI reviewer is clean, use **`/automerge`** instead.

**Pairs with `/goal`.** Invoke `/goal` with the same intent (e.g. *"complete this work autonomously per our pipeline; open the PR but do NOT merge — I will merge"*) so it keeps the work going until the terminal state — **an open PR with all gates green, awaiting the user's merge.** The Stop condition is satisfied by the open PR, NOT by a merge. If invoked without an active goal, still drive the work to the open-PR terminal state within the session.

**Scope:** `$ARGUMENTS` describes the work. If empty, continue the current in-flight task. Treat the goal/condition as the directive — do not pause to ask "should I proceed?"; only stop to ask the user when a genuine requirement ambiguity blocks correct execution.

---

## The pipeline

Run `/automerge`'s `## The pipeline` and `## Pre-push gate`, with the Approval stage replaced by: invoking `/autonomerge` approves building and pushing only; with no active goal the orchestrator still asks; this command never merges.

## Merge policy — 🛑 DO NOT MERGE

**Migration PRs are the permanent reason this gate exists:** a PR touching `supabase/migrations/**` reaches the PRODUCTION database on the next release (`release.yml`, behind the `production` environment approval) — such PRs are ALWAYS user-gated, even if this command's no-merge rule is ever loosened.

After the PR is open, **do everything `/automerge` does to reach a mergeable state, but never merge it:**

1. Wait for CI and the CI reviewer. Check each merge-condition bullet in `.claude/commands/automerge.md` § Merge policy (CI green … `mergeable`/`CLEAN`). Report each failed one as `⛔ blocked by <the bullet's title>`; report the manual-evaluation bullet only in the handoff's "Manual-eval required?" line. Do not merge.
2. **Triage and fix anything blocking** (failing CI, CI reviewer change requests, unresolved findings (CLAUDE.md § NEVER DO — Workflow hard stops)) — push fixes and re-route each through the gate per `.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline, then `/fullpush`, before re-evaluating readiness, exactly as `/automerge` would. The goal is to leave the PR in a *ready-to-merge* state.
   - **Run `/replyreview` after each such push.** As soon as a fix commit resolving those comments is pushed (and re-routed through the gates), reply on the CI reviewer threads: every inline thread gets a reply referencing the fix commit (or a skip-with-reason), and every verdict line with no inline thread gets a single general-PR-comment reply. This runs on **every** fix push that touches CI reviewer comments — not as a one-time step — so the user inherits a PR where every finding has a documented response. (Replying resolves the *threads* but does NOT flip a sticky `CHANGES_REQUESTED`; one on HEAD needs a new commit or the user's dismissal — note it in the handoff. `Unread files:` — see `.claude/skills/review-gate/agent-review-triage.md` § Unread files.)
3. **Then STOP.** Hand off to the user with a concise report:
   - PR link + merged-readiness verdict (`✅ ready to merge` / `⛔ blocked by <X>`).
   - CI summary (all green / which checks failing).
   - CI-reviewer verdict on HEAD (commented / changes requested + what; the CI reviewer never approves).
   - CI reviewer threads: unanswered count from `/replyreview` step 6 (must be 0).
   - **Manual-eval required? yes/no** — if the PR adds user-facing behavior a human should click through before merge, say so and name what to verify (the user is merging blind otherwise).
   - Deferred follow-up issue numbers.
   - One line: *"Ready for your merge — run `/automerge` to have me merge it, or merge it yourself."*

Do NOT run `gh pr merge`, do NOT squash, do NOT delete the branch, do NOT reset local master. Those are the user's call (or `/automerge`'s). If the user later merges, a subsequent session handles the local-master sync.
