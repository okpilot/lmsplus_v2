Pre-push quality gate. Run this BEFORE pushing to catch drift, lazy triage, and missed issues.

Load the `review-gate` skill first.

## Self-Audit Checklist

Before doing anything else, answer these questions honestly. Do NOT skip any. Print each answer.

### Verification quality
1. **For every reviewer/agent finding on this branch:** Did you READ the actual source file and cross-reference tests, specs, and related files — or did you rely on labels/summaries?
2. **For every SKIP or DEFER verdict:** Can you cite the specific line numbers that support your verdict? If not, go back and verify now.
3. **Did you apply the default-APPLY rule** (`.claude/skills/review-gate/agent-workflow.md` § Apply-vs-Defer Discipline) before marking anything SKIP or DEFER?

### Completeness
4. **Does any finding block the push** per CLAUDE.md § NEVER DO — Workflow hard stops?
5. **Did the pre-push review gate reach a CLEAN round or the round-2 cap?** Run `git fetch origin` (ABORT if it fails). Per `.claude/skills/review-gate/agent-workflow.md` § Pre-Push Review Gate and `.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline, name the rounds that ran, the range each read, each round's pooled-triage verdicts, and the issues filed at the cap. A bare "yes" does not answer this; paste the verdicts. Did red-team run once after the loop when the branch diff matched `.claude/skills/review-gate/agent-workflow.md` § Red-Team Agent Trigger (`.claude/skills/review-gate/agent-red-team.md` § Trigger Conditions)?
5a. **Tests first** per `.claude/skills/review-gate/agent-test-author.md`.
6. **Did every round's fixup commit get re-read by the NEXT round, with no edit after the final round?** (`.claude/skills/review-gate/agent-workflow.md` § Pre-Push Review Gate; the no-executable-change exemption is `.claude/skills/review-gate/agent-critic.md` § Loop Round Discipline.) Re-run red-team when its trigger paths entered the diff via a fixup.
7. **For every DEFER verdict on this branch:** Did you create a GitHub Issue to track it? List the issue numbers. No silent deferrals — every deferred item gets a ticket or it's not really deferred, it's forgotten.
### Docs, rules and mirrors — land them BEFORE the push, not in wrap-up
7b. **Every doc, rule and mirror update this change requires is committed on this branch** (a pre-push gate, not a wrap-up item). Check, and fix now if missing:
    - `docs/` — anything the change makes inaccurate.
    - The rule text: `.claude/rules/*.md`, `.claude/skills/review-gate/*.md`, `docs/security.md`, `.claude/agents/security-auditor.md`.
    - Every mirror row and sweep-completeness check in `.claude/skills/review-gate/agent-workflow.md` § Rule-Mirror Sync.

### Cross-file consistency (every branch, whatever its commit count)
8. Run `git fetch origin` (ABORT if it fails — a stale `origin/master` distorts PR scope, see `.claude/skills/review-gate/agent-workflow.md` § "Always diff against `origin/master`, never the bare local `master`"), then `git diff origin/master...HEAD` and read the full branch diff yourself — the same artifact the gate's reviewers read.
9. Check: do test assertions match production code changed elsewhere in the diff?
10. Check: do doc matrices/tables match the schema changes in the diff?
11. Check: are fallback values and error handling consistent across the whole diff?

## Actions

After answering the checklist:

1. **If any answer is "no"** — fix it before proceeding. Do not rationalize.
2. **Lint (does not modify tracked files)**: `git fetch origin && pnpm lint:ci` — a failed fetch aborts. Runs the CI job `lint` steps only; other `ci.yml` jobs are not run (single guard: `node .claude/hooks/run-mutations.mjs --guard <name>`). Report every FAIL or ABORT line. It is NOT `biome check .`. ⚠️ Do NOT use `pnpm check` here — that is `biome check --write .`, a fixer that rewrites files repo-wide. The gate must not modify tracked files.
3. **Run type check**: `pnpm check-types`
4. **Run the new, changed or failing unit tests**, each file by path: `pnpm --filter @repo/web exec vitest run <file> …` (a `packages/db` file: `--filter @repo/db`) — report pass/fail count. The files: the `*.test.*` files of `git diff --name-only --diff-filter=d origin/master...HEAD`, the test files next to its changed source files, and each file that a CI run reported failing. None: run nothing and print `4: no new, changed or failing unit test`. The full set runs on GitHub CI. UNIT ONLY: `vitest.config.ts` excludes `**/*.integration.test.ts`. The integration tier is a separate config (`test:integration`) that runs real query code against a REAL local Postgres with NO Supabase mocking, and this gate never invokes it — CI's `integration-tests` job is where those first execute.
5. **Build the app**: `pnpm build` (`turbo run build`). Always run it — catches RSC / Server-vs-Client boundary / static-generation errors that `tsc` misses. Turbo caches unchanged packages, so incremental builds are fast. A build failure blocks the push.
5b. **Fetch and capture the changed-path list ONCE, fail-closed.** Before the conditionals below, run:

    ```bash
    git fetch origin || { echo 'fetch failed — ABORT'; exit 1; }
    git rev-parse --verify origin/master^{commit} >/dev/null || { echo 'origin/master unresolvable — ABORT'; exit 1; }
    # FAIL CLOSED on an unclean worktree FIRST: $CHANGED is a committed-only diff, so a staged,
    # unstaged or untracked mirror edit is invisible to it and silently bypasses the 7b docs gate.
    # Capture separately: a command substitution that FAILS yields an empty string, and `set -e`
    # does not fire inside `[[ ... ]]` — so an errored `git status` would read as "clean" and pass.
    # `--untracked-files=all` is load-bearing, not decoration: `--porcelain` honours
    # `status.showUntrackedFiles`, so a repo or user setting it to `no` drops every `??` line and an
    # untracked mirror edit leaves $STATUS empty — the gate then PASSES on exactly the case this
    # comment says it fails closed on (`.claude/skills/code-style/docs-and-comments.md` §10 clause 4, same mechanism).
    STATUS=$(git status --porcelain --untracked-files=all) || { echo 'git status failed — ABORT'; exit 1; }
    if [[ -n "$STATUS" ]]; then
      echo 'Uncommitted changes — commit docs, rules and mirrors before pushing. ABORT'; exit 1
    fi
    # --name-status -M, NOT --name-only: the latter prints only a rename's DESTINATION, so moving a
    # file OUT of a security path reads as "no security path" and skips the MANDATORY red-team run
    # at 7b. cut -f2- drops the R<score> column so BOTH sides of a rename reach $CHANGED.
    # Capture FIRST, transform second. A pipeline's exit status is its LAST command's, and neither
    # file sets `pipefail`, so `$(git diff ... | cut | tr) || abort` reads a failed diff as zero
    # paths — the exact emptiness-vs-error conflation the paragraph below forbids.
    RAW=$(git diff --name-status -M origin/master...HEAD) || { echo 'diff failed — ABORT'; exit 1; }
    CHANGED=$(printf '%s\n' "$RAW" | cut -f2- | tr '\t' '\n')
    # Existing spec files in the diff, printed as `SPEC <path relative to apps/web>`.
    TOP=$(git rev-parse --show-toplevel) || { echo 'rev-parse failed — ABORT'; exit 1; }
    printf '%s\n' "$CHANGED" | grep -E '^apps/web/e2e/(redteam/)?[^/]+\.spec\.ts$' | while read -r f; do [ -f "$TOP/$f" ] && echo "SPEC ${f#apps/web/}"; done
    printf '%s\n' "$CHANGED"
    ```
    Steps 6, 7 and 7b then match against the paths 5b printed — a shell variable does not survive into a later Bash call. Do NOT re-run the diff per step. A guarded diff that EXITS non-zero aborts (above); a diff that succeeds with zero paths is a legitimate no-op that PROCEEDS and matches no conditional — branch on the exit code, never on emptiness (see `.claude/skills/review-gate/agent-workflow.md` § "Always diff against `origin/master`, never the bare local `master`"). 7b (Red Team) is MANDATORY: on a stale, unresolvable, or errored base an unguarded conditional silently evaluates false and the required gate is skipped (see `.claude/skills/review-gate/agent-workflow.md` § "Always diff against `origin/master`, never the bare local `master`").

6. **Migration validation (conditional)**: if the paths 5b printed include `supabase/migrations/`, validate the migrations on a clean local DB before push. If a local Supabase instance is running, run `pnpm supabase db reset --no-seed` — the same command CI's "Migration Test (clean reset)" job runs (`e2e.yml`) — and confirm every migration applies cleanly. A clean local reset is a **preflight, not a proof**: local `pnpm supabase` runs the CI-pinned CLI (the `supabaseCli` fact in `.claude/pipeline.json`), and the CI job stays authoritative. A divergence remains: CI wraps that command in a storage-readiness gate plus one signature-scoped retry and local does not, so a local failure citing `storage/v1/bucket` + `context deadline exceeded` is that known CI flake, not your migration — re-run it. If step 7/7b will run locally after this reset, re-seed first (`tsx scripts/seed-e2e.ts`, after the local grant-fix if needed) — the reset leaves the DB empty and an E2E run against it fails spuriously. If no local instance is up, do NOT silently skip — print a loud `⚠️ MIGRATIONS CHANGED — VALIDATE ON A CLEAN DB BEFORE MERGE` and tell the user (CI's migration test is otherwise the first place a bad migration surfaces).
7. **E2E (conditional)**: if the paths 5b printed include `apps/web/e2e/` (excluding `redteam/`), derive specs = each `SPEC e2e/<name>.spec.ts` line 5b printed, plus any spec a CI run reported failing, typed by path (`SPECS-DERIVATION` below). None: print `7: no new, changed or failing E2E spec — full suite runs on GitHub CI (E2E Tests (Playwright))`. Else run `pnpm --filter @repo/web e2e <e2e/<name>.spec.ts …>` with literal paths and `:3000` free — Playwright starts its own server and never reuses a running one.
7b. **Red Team (MANDATORY to evaluate — do NOT skip)**: if the paths 5b printed include `apps/web/e2e/redteam/**` (red-team spec changes) OR `apps/web/e2e/helpers/**` (red-team specs import them) OR any security path (the shared set in `.claude/skills/review-gate/agent-workflow.md § Red-Team Agent Trigger`: `supabase/migrations/**`, `packages/db/src/**`, `apps/web/app/app/quiz/actions/**`, `apps/web/app/auth/**`, `apps/web/app/**/route.ts`, `apps/web/proxy.ts`, `docs/security.md`, `.github/review/security-rules.md`, `.github/workflows/secret-scan.yml`, `.gitleaks.toml`, `.gitleaksignore`, `.github/workflows/claude-review.yml`), derive specs = each `SPEC e2e/redteam/<name>.spec.ts` line 5b printed, each spec the red-team agent's `SPECS AFFECTED` report line names, plus any spec a CI run reported failing, typed by path (`SPECS-DERIVATION` below). None: print `7b: no new, changed or failing red-team spec — full suite runs on GitHub CI (Red Team Specs, required)`. Else run `pnpm --filter @repo/web e2e:redteam <e2e/redteam/<name>.spec.ts …>` with literal paths and `:3000` free, and confirm **every named spec passes** before pushing. `Red Team Specs` is a **required** status check. If the local Supabase stack is down and specs are named, bring it up (`pnpm supabase start`, re-seed via `scripts/seed-e2e.ts`) — do NOT skip with a warning.

   `SPECS-DERIVATION`: type the `SPEC` paths 5b printed literally, plus any other named spec (`guard-bash.js` refuses `$SPECS`). Step 7 takes `SPEC e2e/<name>.spec.ts` lines, 7b takes `SPEC e2e/redteam/<name>.spec.ts` lines.
8. **Show the review-gate findings summary table** for this BRANCH — every reviewer the gate ran, across every round.

```
| Reviewer               | Rounds | Severity | Count | Status      |
|------------------------|--------|----------|-------|-------------|
| doc-updater            | 1-N    | ...      | ...   | clean       |
| test-writer            | 1-N    | ...      | ...   | added N/n-a |
| code-review (skill)    | 1-N    | ...      | ...   | fixed/clean |
```

10. **Ask for explicit push approval.**
11. **After the approved push has succeeded** (pre-push hook passed), with no further round pending, clear the review-gate lock: `node "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.claude/hooks/clear-review-gate-lock.mjs"` (run it in the pushed checkout; the script must exist in the main checkout's working tree). A blocked or failed push leaves it set. Exit 0 can leave other branches' lines (named on stdout); they are not this push's concern. Exit 1 `armed for <other branch>` is expected, not a failure: the lock stays set for every branch until that round's plan-critic or push. Lines of branches that no longer exist locally are dropped only by a push of another branch that had its own line; otherwise plan-critic.

## What this gate does NOT cover (left to CI on purpose)

These run in CI and are intentionally not replicated locally — they are slow/infra-heavy quality gates, not "broken code" checks:
- Lighthouse performance audit (`lighthouse.yml`, run by `/release`)
- CodeQL deep static/security analysis (`codeql.yml`)
- Dead-code / unused-export scan (`dead-code.yml`)
- Weekly coverage trend (`coverage-trend.yml`)
- Full unit, E2E and red-team suites (`ci.yml`, `e2e.yml`, `redteam.yml`)

The local gate ensures the code compiles, lints, type-checks, passes the named unit tests, and builds — i.e. that it is not *broken*. What it does NOT establish, in two distinct senses: **integration tests** never run here at all (step 4 is unit-only — `vitest.config.ts` excludes `**/*.integration.test.ts`; CI's `integration-tests` job runs them first); and **migrations** are only a preflight even when step 6 does fire — CI's clean-reset job is authoritative, so never read a green local reset as "migrations pass". The CI-only checks above track quality/perf trends and are fine to surface post-push.
