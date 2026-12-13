Complete the described work autonomously through the full pipeline, open the PR, report status — and then **stop. You do NOT merge.** The user keeps merge authority.

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

Load the `review-gate` skill first.

> ## ⚠️ THIS COMMAND DOES **NOT** MERGE.
> Same autonomous work as `/automerge`, but it **halts at the open, green PR** and hands off to the user. Never run `gh pr merge` under this command.
> If you want it to merge itself once CI is green and the CI reviewer is clean, use **`/automerge`** instead.

**Pairs with `/goal`.** `/goal` is the built-in harness goal mechanism (a session Stop hook that re-drives work until a condition holds — not a project command file). Invoke `/goal` with the same intent (e.g. *"complete this work autonomously per our pipeline; open the PR but do NOT merge — I will merge"*) so it keeps the work going until the terminal state — **an open PR with all gates green, awaiting the user's merge.** The Stop condition is satisfied by the open PR, NOT by a merge. If invoked without an active goal, still drive the work to the open-PR terminal state within the session.

**Scope:** `$ARGUMENTS` describes the work. If empty, continue the current in-flight task. Treat the goal/condition as the directive — do not pause to ask "should I proceed?"; only stop to ask the user when a genuine requirement ambiguity blocks correct execution.

---

## The pipeline

Run the **identical pipeline as `/automerge`** — every stage in its `## The pipeline` and `## Pre-push gate` sections (Explore → root cause → interview → spec → plan + validate → plan-critic → approval (invoking `/autonomerge` is the approval to BUILD and PUSH, and nothing more — this command never merges, and with no active goal the orchestrator still asks) → tests first (test-author) → execute (briefs name `.claude/skills/tdd/SKILL.md`) → commit → the pre-push review gate's round loop over the branch diff (every round: doc-updater + test-writer + code-review (skill) — the built-in `/code-review` skill, dispatched as `subagent_type: code-review-skill` in an isolated worktree on opus — + e2e-writer when the diff touches `apps/web/app/**`, `apps/web/components/**` or `apps/web/proxy.ts`) → validate findings → plan the fixup → plan-critic (the review round's lock refuses the commit until it runs) → ONE pooled fixup commit per round → stop on the first round with no APPLY-worthy finding → [red-team (opus, the attacker — attacks the local stack and writes+runs a failing spec per proven exploit; a proven exploit's fix re-enters the round loop)] → Apply-vs-Defer discipline → `/fullpush` → push to a feature branch → open the PR).

All the same rules bind: never push to `master`, never `--no-verify`, never amend after a hook failure, a commit triggers no review round on its own, no in-flight findings at push, default APPLY / DEFER-with-issue / SKIP-with-reason.

## Merge policy — 🛑 DO NOT MERGE

**Migration PRs are the permanent reason this gate exists:** a PR touching `supabase/migrations/**` reaches the PRODUCTION database on the next release (`release.yml`, behind the `production` environment approval) — such PRs are ALWAYS user-gated, even if this command's no-merge rule is ever loosened.

After the PR is open, **do everything `/automerge` does to reach a mergeable state, but never merge it:**

1. Wait for CI and the CI reviewer; **report** their status (don't act on merge).
   - `gh pr checks <n>` — list any non-passing check. A failure may be re-run **only** when the log proves it is transient infra (e.g. Supabase `502` on container start, before any test executed) — at most twice; a failure that persists is real. Don't reclassify a real failure as flaky. (`.github/scripts/wait-for-supabase.sh` now readiness-gates the Supabase-API jobs, so a startup-502 should be waited out automatically — if it persists past the gate timeout, it is a real infra failure.)
   - CI reviewer verdict review on the **exact HEAD SHA** (`gh api .../pulls/<n>/reviews`, compare `commit_id` to HEAD, body starts `<!-- claude-review-verdict -->`) — a `CHANGES_REQUESTED` on a superseded commit is cleared by a later verdict on HEAD. An absent review is not an approval.
   - `gh pr view <n> --json mergeable,mergeStateStatus` — poll until `mergeable` is no longer `UNKNOWN` (GitHub computes it async after a push).
   - CI reviewer (`github-actions[bot]`) threads: `/replyreview` step 6 for `github-actions[bot]` exits 0 and returns zero rows. A row is `⛔ blocked by unanswered CI-reviewer thread <id>`.
   - CI reviewer verdict review on HEAD (body starts `<!-- claude-review-verdict -->`, `commit_id` == HEAD): CHANGES_REQUESTED is `⛔ blocked by CI-reviewer verdict`. For each line after the `<!-- claude-review-verdict -->` marker other than `No findings.` with no inline `github-actions[bot]` comment at its `path:line` (and for its `Not reviewed:` line), an issue comment posted after the verdict's `submitted_at` names that path (or `Not reviewed:`) — `gh api repos/{owner}/{repo}/issues/NUMBER/comments`. A miss is `⛔ blocked by unanswered CI-reviewer verdict line`.
   - Mutation report: keyed on the `comment` job of the `mutation-pr.yml` run for HEAD. Job conclusions (`gh run view <run> --json jobs`): no run for HEAD, `report` skipped (dependabot), or `report` success with `comment` skipped (fork): no condition; name it in the handoff. Job ran: the `<!-- mutation-report -->` comment's `head:` line must equal the PR head SHA. Rows `nothing to mutate`: no condition, unless the run log (`gh run view <run> --log`) holds `##[warning]not mutated (glob metacharacter in path)`: that blocks until #2067 is fixed; name the path in the handoff. A `failed` row whose run log holds `No tests were executed` is not SKIP-able: add a unit test for the mutated file, then comment `APPLY <commit>`. Each `failed or timed out` or `no report` row needs an issue comment, posted after the report comment's `updated_at`, naming the row's label with `SKIP — <reason>`; a re-run clears the row only through its own report on the same head. Each Survived/NoCoverage mutant in the run artifact `mutation-<label>/mutation.json` (not only table rows; the table has a row cap): an issue comment posted after the report comment's `updated_at` names its `path:line` and mutator with `APPLY <commit>` or `SKIP — <reason>`. A miss is `⛔ blocked by untriaged surviving mutant` or `⛔ blocked by unexplained mutation row` or `⛔ blocked by unmutated path`.
2. **Triage and fix anything blocking** (failing CI, CI reviewer change requests, unresolved CRITICAL/BLOCKING/ISSUE) — push fixes, and **re-route each fix through the gate** — a fix commit triggers no review round itself; another round of the review loop reads it over the re-diffed branch and runs to a clean round or the round-2 cap, then `/fullpush`, before re-evaluating readiness, exactly as `/automerge` would. Re-run the once-per-branch conditionals (red-team) only if the fix brought their trigger paths into the diff. The goal is to leave the PR in a *ready-to-merge* state.
   - **After each push that addresses CI reviewer PR comments, run `/replyreview`.** As soon as a fix commit resolving those comments is pushed (and re-routed through the gates), reply on the CI reviewer threads: every inline thread gets a reply referencing the fix commit (or a skip-with-reason), and every verdict line with no inline thread gets a single general-PR-comment reply. This runs on **every** fix push that touches CI reviewer comments — not as a one-time step — so the user inherits a PR where every finding has a documented response. (Replying resolves the *threads* but does NOT flip a sticky `CHANGES_REQUESTED`; that still needs the user's dismiss — note it in the handoff.)
3. **Then STOP.** Hand off to the user with a concise report:
   - PR link + merged-readiness verdict (`✅ ready to merge` / `⛔ blocked by <X>`).
   - CI summary (all green / which checks failing).
   - CI-reviewer verdict on HEAD (commented / changes requested + what; the CI reviewer never approves).
   - CI reviewer threads: unanswered count from `/replyreview` step 6 (must be 0).
   - **Manual-eval required? yes/no** — if the PR adds user-facing behavior a human should click through before merge, say so and name what to verify (the user is merging blind otherwise).
   - Deferred follow-up issue numbers.
   - One line: *"Ready for your merge — run `/automerge` to have me merge it, or merge it yourself."*

Do NOT run `gh pr merge`, do NOT squash, do NOT delete the branch, do NOT reset local master. Those are the user's call (or `/automerge`'s). If the user later merges, a subsequent session handles the local-master sync.
