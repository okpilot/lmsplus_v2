# Agent Rules — critic (plan-critic)
> Model: **Sonnet — always; review work never drops to Haiku** (§ Model tier) | Trigger: plan-critic before user approval | Blocking: on CRITICAL/ISSUE
## Purpose
Plan-critic first challenges the plan's approach (`plan-critic.md § Approach Check`), then reviews it against the codebase, before user approval.
## Severity Levels
CRITICAL, ISSUE, SUGGESTION. No additional levels.
## Loop Round Discipline
Governs every reviewer in the pre-push gate. NOT plan-critic, which runs ONCE (§ Model tier).
- A *clean round* = zero APPLY-worthy findings (CRITICAL/ISSUE, or a SUGGESTION chosen to apply). **Stop on the FIRST clean round**, or at the round cap below. No minimum, no floor.
- **Round cap — non-security branches.** A branch whose diff touches no `securityPaths` or `redTeamExtraPaths` (`.claude/pipeline.json`) stops after round 2. A round-2 finding the reviewer or the triage rates CRITICAL, or the triage rates security-relevant, still extends the loop; every other open finding is DEFERRED, not fixed on the branch, with an issue per `agent-workflow.md` § Apply-vs-Defer (its criteria do not apply). A post-cap fix commit with an executable change (CI) gets ONE round; its findings follow the same rule. A fixup with no executable change starts no round and does not count. Security branches: no cap.
- **Extend on finding; not on skip.** An APPLY finding **extends the loop by one round**: fix it, run one more round to confirm nothing new. Cannot stop *on* a round that still carries an APPLY verdict, except at the round cap. A validated skip-with-reason neither extends nor blocks.
- **A fixup with NO executable change starts NO round.** Scope by CONTENT, not extension. Covers an `.md`-only fix, a `//`-comment-only fix in a source file, and any mix. FAIL CLOSED: anything this derivation does not prove inert starts the round. Derive it, do not judge it — both steps, in order:
  ```
  # 1. A mode change or rename starts a round whatever the lines say: chmod can enable or disable a
  #    hook, and a rename moves the path a caller invokes. Any output here ends the derivation.
  git diff --summary -M <fixup>^ <fixup> | grep -E 'mode change|rename'
  # 2. Prose paths never count. Every other changed path keeps any line that is not a block or
  #    `//` comment. `#` is NOT stripped — it opens a JS/TS private field and a shell directive,
  #    so a `#` line is treated as code.
  git diff --name-only -M <fixup>^ <fixup> | grep -vE '\.(md|txt)$' | while read -r f; do
    git diff -U0 -M <fixup>^ <fixup> -- "$f" | grep -E '^[+-]' | grep -Ev '^(\+\+\+|---)' \
      | grep -Ev '^[+-][[:space:]]*(//|\*|/\*|\*/|--)' | grep -Ev '^[+-][[:space:]]*$'
  done
  ```
  Both steps empty → commit, run the `/fullpush` checks, push; Claude Review covers the prose. Any output from either → the round runs as normal.
- **Wording-refinement findings are bounded to ONE round — a FALSE claim is not a wording finding.**
  - **Refinement** — prose is true but could be clearer. If a round returns a refinement on prose the PREVIOUS round just rewrote, LOG IT AND STOP.
  - **False claim** — prose asserts something the code does not do. **Never bounded**, whatever round it lands on. Same for an enumeration standing in for a derivation of an OPEN set (`.claude/skills/code-style/docs-and-comments.md` §10 cl.2): a rule violation, never refinement; the test is whether the set can gain a member.
  - **Bounded-out findings do not extend the loop.** Not skips-with-reason, but carry the same burden: record the finding and the one-line basis the prose is TRUE.
  - **This is an ORCHESTRATOR duty.** A fresh critic has no memory of prior rounds.
- **Model tier — EVERY subagent runs Sonnet (or Haiku for mechanical checks), with TWO named exceptions: `code-review (skill)` and `red-team` (the attacker — it exploits, it does not review) run opus (`agent-code-review.md`, `agent-red-team.md`). Otherwise Opus is the orchestrator, plus the CI reviewer (`.github/workflows/claude-review.yml`, Decision 78), which is not a subagent. No other security-path exception: a security diff needing Opus-grade REVIEW is read by the orchestrator.**
  - Opus is ~1.67x-2.5x Sonnet, not 5-10x. Dropping tier saves ~40-60%. Re-verify current rates before quoting.
  - **Never run critic ROUNDS on plan PROSE.** plan-critic runs ONCE per plan, skipped for single-file changes under 10 lines that are not a fixup after a review round.
  - **Prefer "execute / grep / diff and report the output" over "analyse and assess".** `code-review-skill.md § Verify by Executing` requires an `EVIDENCE:` line on any runtime claim. plan-critic stays read-only by design — grep / `git show` / `git diff` only.
  - **The backstop:** the orchestrator validates every finding before acting (`agent-workflow.md § Finding Validation`).
  - Sonnet is the floor for review work; Haiku stays for mechanical checks (doc-updater).
## Handling Results
### DO
- Run plan-critic on every plan except a single-file edit under 10 lines that is not a fixup after a review round, after validation and before user approval.
- Fix all ISSUE and CRITICAL findings before proceeding to execution.
- Run plan-critic **ONCE** per plan — no rounds, no ceiling. Fix APPLY-worthy findings and proceed. A redraft severe enough to be a different plan gets its own single run.
- Treat SUGGESTION findings as non-blocking — note in the summary, do not gate.
- Validate critic findings before acting on them (`agent-workflow.md § Finding Validation`).
- For plan-critic CRITICAL findings, the orchestrator resolves directly — no revision round exists with a single run. An ISSUE **or** CRITICAL it cannot resolve escalates to the user.
- Report critic findings in the gate's pooled triage table (agent / severity / count / status).
- Trace the supersession chain — EVERY form, enumerated in `agent-workflow.md` § "name EVERY supersession form" — to the latest definition FOR THE MATCHING SIGNATURE before flagging a missing-pattern finding on a Postgres function (see "Pre-Flag Verification" in `plan-critic.md`, `code-review-skill.md`).
### NEVER
- Plan-critic may be skipped for single-file changes under 10 lines that are not a fixup after a review round.
- Re-run plan-critic on the same plan to chase a clean round — it runs ONCE.
- Punt a finding to another reviewer — up to three run in one round, so "someone else will catch it" is how a finding reaches nobody. Every finding gets a terminal disposition in the round's pooled triage.
- Let critics modify code or plans directly. Critics report findings; the orchestrator changes.
- Run plan-critic on single-file changes under 10 lines that are not a fixup after a review round.
