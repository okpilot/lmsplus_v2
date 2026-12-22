# Security review in the gate (R-REV-01 to R-REV-03)

Read this file before you run the pre-push gate, add a check or judge a dependency advisory. The rules for the findings themselves: `.claude/skills/security/review-rules.md`.

### R-REV-01 Security regression specs block the merge
Rule: The red-team specs run in CI on every pull request to `master`. A failing spec blocks the merge. The red-team agent still attacks each branch that its trigger list names, once, after the review loop, and writes new specs.
Why: A closed gap can come back with any later change.
Check: existing check: CHK-SEC-04 (job "Red Team Specs", `.github/workflows/redteam.yml`), a required status check on `master`.
Derive: `gh api repos/{owner}/{repo}/branches/master/protection/required_status_checks --jq '.contexts[]'`
Sources: https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-218.pdf (PW.8.2: "Incorporate tests for previously reported vulnerabilities into the project's test suite to ensure that errors are not reintroduced"); https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches ("all required status checks must pass before collaborators can merge changes into the protected branch"); Decisions 27, 105, 344
- A pull request with another base branch gets no run. It gets one when its base becomes `master`.
- On a developer computer, run the new, changed or failing specs by name. The full suite runs in CI (Decision 344).
- A skipped spec protects nothing. It needs a reason and an open issue: R-TEST-09.
- The spec of an open security gap in released code is not committed before its fix: R-SECRET-04.

### R-REV-02 Known-vulnerable dependencies block the push
Rule: A dependency advisory of high or critical severity blocks the push. Automated update requests keep the dependencies current. An added dependency has a comment that gives its trust reason.
Why: A known hole in a library is public, so attackers look for it.
Check: existing check: CHK-SEC-05 (job "Dependency Audit", `.github/workflows/ci.yml`). The pre-push command `audit` in `lefthook.yml` runs the same audit and blocks the push.
Derive: `pnpm audit --audit-level=high`
Sources: https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-218.pdf (PW.4.4: "Build into the toolchain automatic detection of known vulnerabilities in software components"); Decision 40
- Socket.dev checks the behaviour of packages (Decision 40). It does not replace this check.
- A version bump follows the `dependency-bump` skill.
- The monthly step: `docs/security.md` § 14.

### R-REV-03 Machine checks before AI judgement
Rule: A rule that a machine can check gets a machine check, and that check blocks. AI review covers what no machine can check. An AI reviewer still reports a security break that a machine check missed.
Why: A machine check gives the same answer each time.
Check: not mechanisable: whether a rule can be checked by a machine is a judgement. The `Check:` line of each rule names its check or gives the reason why there is none.
Derive: `node .claude/hooks/catalogue.mjs q CHK`
Sources: https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-218.pdf (PW.7.2: "Use a static analysis tool to automatically check code for vulnerabilities and compliance with the organization's secure coding standards"); `CLAUDE.md` RULE 00 point 4; Decision 386 (machine checks before AI judgement)
- A check reads structure: configuration, types, schema, syntax tree. It does not guess meaning from text. An exact text check is allowed: a path exists, a fixed word is present.
- The "do not flag" lists of the reviewers stay. Style and lint errors belong to the linter.
- A check whose `Check:` line says "new check" does not exist yet. AI review covers the rule until then.
- Review: flag a planned check that infers meaning from source text, for example a regex that judges semantics, when configuration, types, a schema or a lint rule can check it.
