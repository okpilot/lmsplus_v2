Complete the described work autonomously through the full pipeline — and **merge it yourself** once CI is fully green and the CI reviewer has requested no changes (conditions: see below).

Load the `review-gate` skill first. Load the `github-projects` skill.

> ## ⚠️ THIS COMMAND **MERGES**.
> It will squash-merge the PR without further confirmation once the gate below passes.
> If you want to keep merge authority yourself, use **`/autonomerge`** instead (same work, stops at the open PR).

**Pairs with `/goal`.** `/goal` is the built-in harness goal mechanism (a session Stop hook that re-drives work until a condition holds — not a project command file). Invoke `/goal` with the same intent (e.g. *"complete this work autonomously per our pipeline; you may merge only if CI is fully green and the CI reviewer requested no changes"*) so it keeps the work going until the terminal state — **a merged PR**. This command defines *how* (the pipeline + merge policy); `/goal` provides the persistence. If invoked without an active goal, still drive the work to the terminal state within the session.

**Scope:** `$ARGUMENTS` describes the work. If empty, continue the current in-flight task. Treat the goal/condition as the directive — do not pause to ask "should I proceed?"; only stop to ask the user when a genuine requirement ambiguity blocks correct execution (use AskUserQuestion sparingly).

---

## The pipeline (binding)

Run every stage per `.claude/skills/review-gate/agent-workflow.md` § Think First, § Plan Validation Pipeline, § Pre-Push Review Gate, § Apply-vs-Defer Discipline and § Working Notes, and `.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline. Command-specific:

- **Think First** — the answer and its size go into the plan; at "Stop again" the item stops. In autonomous mode, ask the user only when an ambiguity genuinely blocks correctness.
- **Plan-critic** — an ISSUE or CRITICAL you cannot resolve is NOT self-resolved: stop that item and leave it for the user in the handoff report.
- **Approval** — the active `/goal` IS the approval. Do not block on user sign-off; record assumptions in the plan and proceed.
- **Commit** — the authoritative stage-to-command enumeration of hooks is `.claude/pipeline.json` `hooks`; unit tests do NOT run pre-commit (`/fullpush` runs the new, changed or failing ones). End messages with the `Co-Authored-By` trailer.
- **Red-team, ONCE per branch** — if the BRANCH DIFF matches `.claude/skills/review-gate/agent-workflow.md § Red-Team Agent Trigger` or the extra path in `.claude/skills/review-gate/agent-red-team.md § Trigger Conditions`.

## Pre-push gate

The review loop (`.claude/skills/review-gate/agent-workflow.md` § Pre-Push Review Gate) is the pre-push gate and reads the full branch diff; there is no separate PR-level sweep.

- **`/fullpush`** — run the full self-audit + read-only lint + check-types + build, plus conditional migration, and the new, changed or failing unit tests, E2E and red-team specs.
- **Push** — NEVER push to `master`; always a feature branch + PR. The pre-push hook (security-auditor + dep audit) must pass. After every successful push, with no further round pending, run `/fullpush` § Actions step 11.
- **Open the PR** — descriptive title + body per `.claude/skills/review-gate/agent-workflow.md` § PR body. End the body with the Claude Code attribution line.

## Merge policy — ✅ MERGE WHEN, AND ONLY WHEN, ALL HOLD

> ### ⛔ HARD STOP — migration PRs are NEVER merged autonomously
> If the PR diff touches `supabase/migrations/**` (the sole migration source of truth — `packages/db/migrations/` is frozen/historical), do NOT merge under this command — the migration reaches the **PRODUCTION database** on the next release (`release.yml`). Prepare the PR, verify CI is green, and leave it **OPEN** with an explicit handoff note: the user manually evals and merges. **No LLM judgment call overrides this — not "trivial migration", not "idempotent", not "CI proved it".** Mechanical backstop: `release.yml` runs through the GitHub `production` environment, which requires the user's approval before `db push` runs — but the backstop is a safety net, never a substitute for this hard stop. **After writing the handoff note, STOP — the terminal state for a migration PR under this command (or any `/goal`-driven run) is the open PR + handoff, not a merge. Do not loop waiting for it to become mergeable.**

After the PR is open, wait for CI and the CI reviewer, then merge if **every** condition is true.

- **CI is fully green** — zero non-passing checks (`gh pr checks <PR>`). A failure may be re-run **only** when the log proves it is transient infrastructure (e.g. Supabase `502` on container start, *before any test executed*) — not inferred from "looks flaky." **Bound: re-run a given check at most twice; if it still fails, treat it as a real failure regardless of appearance.** One more case: a `Claude Review` that failed only because of the form of its `Unread files:` line may be re-run one time, if the verdict names no unread file. A second failure goes to the product owner. Never merge while any check is non-green. (Note: `.github/scripts/wait-for-supabase.sh` now readiness-gates the Supabase-API jobs, so the startup-502 case should be waited out automatically — if a `502`/readiness failure persists past the gate timeout, treat it as a real infrastructure failure, not a re-runnable flake.)
- **Every CI reviewer (`github-actions[bot]`) inline thread has a reply** — `/replyreview` step 6 for `github-actions[bot]` exits 0 and returns zero rows — **and the CI reviewer's verdict review on HEAD (body starts `<!-- claude-review-verdict -->`, `commit_id` == HEAD) is not CHANGES_REQUESTED**; a standing one needs a new commit or the user's dismissal (Decision 78). For each line after the `<!-- claude-review-verdict -->` marker other than `No findings.`, `Unread files: none` and `Unread files: <paths>` with no inline `github-actions[bot]` comment at its `path:line`, an issue comment posted after the verdict's `submitted_at` names that path — `gh api repos/{owner}/{repo}/issues/NUMBER/comments`. An absent verdict on HEAD is not an approval. Only `.claude/skills/review-gate/agent-review-triage.md` § Unread files says how a line `Unread files: <paths>` is cleared.
- **Mutation report settled** — keyed on the `comment` job of the `mutation-pr.yml` run for HEAD. Job conclusions (`gh run view <run> --json jobs`): no run for HEAD, `report` skipped (dependabot), or `report` success with `comment` skipped (fork): no condition; name it in the handoff. Job ran: the `<!-- mutation-report -->` comment's `head:` line equals the PR head SHA. Rows `nothing to mutate`: no condition, unless the run log (`gh run view <run> --log`) holds `##[warning]not mutated (glob metacharacter in path)`: that blocks until #2067 is fixed; name the path in the handoff. A `failed` row whose run log holds `No tests were executed` is not SKIP-able: add a unit test for the mutated file, then comment `APPLY <commit>`. Each `failed or timed out` or `no report` row needs an issue comment, posted after the report comment's `updated_at`, naming the row's label with `SKIP — <reason>`; a re-run clears the row only through its own report on the same head. Each Survived/NoCoverage mutant in the run artifact `mutation-<label>/mutation.json` (not only table rows; the table has a row cap) has an issue comment posted after the report comment's `updated_at` naming its `path:line` and mutator with `APPLY <commit>` (test added, re-routed through the gate) or `SKIP — <reason>` (equivalent mutant, unreachable).
- **No finding requires manual evaluation** (no functional/UX behavior a human must click through). Behavior-preserving refactors and self-verifying changes qualify; new user-facing behavior usually does not. If manual eval IS required, do NOT auto-merge — fall back to the `/autonomerge` handoff (open PR, report, let the user merge).
- **`mergeable: MERGEABLE` and `mergeStateStatus: CLEAN`.** GitHub computes these asynchronously — right after a push they are often `UNKNOWN`. **Poll** (`gh pr view <n> --json mergeable,mergeStateStatus`, re-query after a short wait) until `mergeable` is no longer `UNKNOWN` before deciding.

**If any condition fails — fix, then RE-RUN THE GATE, not just CI**, per `.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline and `.claude/skills/review-gate/agent-workflow.md` § Pre-Push Review Gate, then `/fullpush`. Re-run red-team only if the fix brought its trigger paths into the diff. Never merge with an unresolved finding (CLAUDE.md § NEVER DO — Workflow hard stops), failing CI, a standing CI reviewer change request, or an unanswered CI-reviewer thread.

**After each push that addresses CI reviewer PR comments, run `/replyreview`.** As soon as a fix commit resolving those comments is pushed (and re-routed through the gates above), reply on the CI reviewer threads: every inline thread gets a reply referencing the fix commit (or a skip-with-reason), and every verdict line with no inline thread gets a single general-PR-comment reply. This runs on **every** fix push that touches CI reviewer comments — not as a one-time pre-merge step — so each finding has a documented response on the PR record. Note: replying resolves the *threads* but does NOT flip a sticky `CHANGES_REQUESTED` (GitHub keeps a reviewer's change request active until that reviewer `APPROVED`s or the review is dismissed). After a new verdict on HEAD that passes the verdict check, the workflow supersedes each `CHANGES_REQUESTED` verdict of an older commit.

**On merge:** `gh pr merge <n> --squash --delete-branch`. Then:
- **Sync local master — guarded, NOT a blind hard reset.** First inspect `git log origin/master..master --oneline`. If it is empty, `git checkout master && git fetch origin -q && git reset --hard origin/master`. If it lists commits, each is EITHER a commit that rode this branch (folded into the squash — safe to drop) OR a local-master commit cut after this branch that rides a *future* PR (e.g. an `/insights` commit — **must be preserved**). Verify each by content before discarding; cherry-pick/keep any survivor (do not let the reset destroy un-merged local-master work). Only hard-reset once survivors are preserved.
- Confirm the issue auto-closed (`Closes #N`); close it manually if needed.
- Update the board (move to Done; the squash's `Closes #N` usually automates this).
- Report: merged commit SHA, closed issues, and any deferred follow-up issue numbers.
