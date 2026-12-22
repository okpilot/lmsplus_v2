---
name: security
description: Security rules of this repo. Load before writing public text about a security gap - an issue, pull request, review reply, commit message, branch name, test or red-team row.
---

# Security Rules — LMS Plus v2

## Secrets

### R-SECRET-04 Details of an open security gap stay private
Rule: Until the fix runs in production, public text about a security gap names only the area, the priority and the effort. The way to use the gap, its proof and the exact place go in a private security advisory of the repository. After that, the details may be public.
Why: The repository is public, so a description of an open gap is a manual for an attacker.
Check: not mechanisable: a script cannot tell a gap from a normal defect. The author of the text checks it.
Derive: none
Sources: https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/creating-a-repository-security-advisory; https://docs.github.com/en/code-security/security-advisories/working-with-repository-security-advisories/permission-levels-for-repository-security-advisories; https://docs.github.com/en/rest/security-advisories/repository-advisories

- "Public text": every GitHub text (issue, pull request, review comment, reply, commit message, branch name) and every tracked file, with code comments, tests and `apps/web/e2e/redteam/attack-surface.md`. Exception: the code and the tests of the pull request that fixes the gap.
- "Runs in production": released. A merge alone releases nothing (Decision 318).
- The public issue links the advisory. The acceptance criteria and the source link are in the advisory.
- A pull request that fixes a gap names only the area in its title, text and commit messages. Its code and tests are public from the push on, so start the release right after the merge.
- The CI reviewer may write its findings in public (Decision 358).
