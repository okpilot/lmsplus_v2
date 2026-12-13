Release master to production: migrations, then Vercel deploy.

Input: `vX.Y.Z`.

1. `git fetch origin`
2. `git push origin origin/master:refs/heads/production` (fast-forward only; never force).
3. `gh release create vX.Y.Z --target production --generate-notes`
4. List in the release notes every migration in the release that drops or renames (contract step: no fast rollback).
5. Report the `Release` run; the user approves the `production` environment.

Hotfix: merge the fix to master, then release.
