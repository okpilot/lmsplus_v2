Release master to production: migrations, then Vercel deploy.

> **RULE 0 — NO PROSE.** State what is true; delete the rest. No justification, no precedent, no archaeology — that is what `git log` is for. Every sentence is a claim that can be false, so fewer sentences means fewer defects. If a fact is derivable, ship the command, not the paragraph. Evidence is not prose: a skip reason, an `EVIDENCE:` line, a finding's stated basis or a required status/summary stays wherever a rule asks for it.

Input: `vX.Y.Z`.

1. `git fetch origin`; `git rev-parse origin/master` → write down the 40-hex SHA. Every later `<SHA>` is that literal value.
2. `gh run list --workflow lighthouse.yml --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId'` → `<PREV>`. `gh workflow run lighthouse.yml --ref master`. Poll `gh run list --workflow lighthouse.yml --event workflow_dispatch --branch master --limit 1 --json databaseId,headSha` until `databaseId` ≠ `<PREV>`; its `headSha` must equal `<SHA>` (else master moved: start again at step 1). `gh run watch <databaseId> --exit-status`. A failed run: stop; continue only on the user's explicit go.
3. `git push origin <SHA>:refs/heads/production` (fast-forward only; never force).
4. `gh release create vX.Y.Z --draft --target "$(git rev-parse origin/production)" --generate-notes`
5. Edit the draft notes (`gh release edit vX.Y.Z --notes-file …`): list every migration in the release that drops or renames (contract step: no fast rollback).
6. Report the Lighthouse category scores and the `Release` run; the user approves the `production` environment. After the run is green: `gh release edit vX.Y.Z --draft=false`.

Hotfix: merge the fix to master, then release.

Run fails after `Apply migrations`: fix on master, release again; or re-run the job (migrations no-op, deploy retries).
