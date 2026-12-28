---
name: ops
description: Operations rules of this repo. Load before planning or making a release, going back to an older version, or working on backups, restore, monitoring, alerts, an incident, a data breach, request ids in logs, a load test or a page budget.
---

# Operations Rules — LMS Plus v2

"New" marks a duty that these rules add. Further work: #2313.

### R-OPS-01 Service objectives and alerts
Rule: New: each service has a written objective for availability and for speed, and an alert fires before the objective is missed. No text claims an availability that nobody measures.
Why: Without a measured target, the users find the fault first.
Check: new check: an objective file, and one outside monitor for each objective (#1423, #2313).
Derive: none
Sources: https://sre.google/sre-book/service-level-objectives/ ("a target value or range of values for a service level that is measured by an SLI"; "It's better to start with a loose target that you tighten"; "Compare the SLIs to the SLOs, and decide whether or not action is needed")
- Error reports in Sentry are not a measure of availability.
- New: an alert goes to a named person.

### R-OPS-02 A backup counts only after a restore
Rule: No text says that data can be restored until a restore test has passed. New: data is copied on a written scheme that covers the database and the stored files. New: a restore is tested on a schedule.
Why: A backup that was never restored can be empty or broken.
Check: new check: a scheduled restore drill with a stored result (#1427, #2313).
Derive: `git grep -niE 'backup' -- docs .claude .github`
Sources: https://supabase.com/docs/guides/platform/backups ("We automatically back up all Pro, Team, and Enterprise Plan projects on a daily basis"; "We recommend that free tier plan projects regularly export their data"; "Database backups do not include objects you store via the Storage API"); https://nvlpubs.nist.gov/nistpubs/Legacy/SP/nistspecialpublication800-34r1.pdf (CP-9: "tests backup information"); http://publications.europa.eu/resource/celex/32016R0679 (GDPR Article 32(1): "the ability to restore the availability and access to personal data in a timely manner"; "a process for regularly testing, assessing and evaluating the effectiveness of technical and organisational measures")
- New: a restore drill runs on a separate project, never over production. The Supabase page says that a restore makes the project inaccessible.
- New: a drill copy holds personal data. It gets the same protection and is removed after the drill.
- New: the drill result records the date, the age of the backup, the time to restore and the row counts.

### R-OPS-03 Incidents are handled, reported and reviewed
Rule: Report an incident or a personal-data breach within the time that the law sets. New: a written plan says who acts, who is told and how. New: after each incident, a written review names the cause and the follow-up.
Why: In an incident there is no time to find out who must be told.
Check: not mechanisable: this is work of people. A yearly exercise of the plan shows if it works.
Derive: none
Sources: http://publications.europa.eu/resource/celex/32016R0679 (GDPR Article 33: "not later than 72 hours after having become aware of it"; "unless the personal data breach is unlikely to result in a risk to the rights and freedoms of natural persons"; "The processor shall notify the controller without undue delay after becoming aware of a personal data breach"; "The controller shall document any personal data breaches"; Article 34: "the controller shall communicate the personal data breach to the data subject without undue delay"); https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-61r3.pdf (ID.IM-04: "Incident response plans and other cybersecurity plans that affect operations are established, communicated, maintained, and improved"); https://sre.google/sre-book/postmortem-culture/ ("the follow-up actions to prevent the incident from recurring")
- The 72 hours bind the controller, to the authority, unless a risk to people is unlikely. A processor tells the controller without undue delay. New: the plan says which role we have for which data.
- The controller also tells the persons when the risk to them is high.
- Details of an open gap stay private: R-SECRET-04.
- Aviation information-security law can add duties and times. New: the plan names them.

### R-OPS-04 One request can be followed
Rule: New: each server log line and error report carries the id of its request, and the same id reaches the database call. The id holds no personal data.
Why: Without a shared id, nobody can join the log lines of one fault.
Check: new check: a test that a server log line and an error report hold the request id (#2313).
Derive: `git grep -niE 'request-?id\b|x-vercel-id|traceparent' -- apps/web packages/db/src`
Sources: https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html ("method of linking all (relevant) events for a single user interaction"); https://vercel.com/docs/logs/runtime (runtime logs have a request id, "Unique identifier of the request")
- Use the id that the host already gives. Do not invent one.
- What a log line may hold: R-LOG-03. The privacy settings of Sentry stay (Decisions 120, 121, 138).

### R-OPS-05 Load test an exam change
Rule: New: a release that changes an exam path passes a load test first, with as many users as the largest exam session that we promise. A load test never runs against production.
Why: In an exam many people press start in the same minute.
Check: new check: a load test job with a stored result (#1424, #2313).
Derive: none
Sources: https://supabase.com/docs/guides/deployment/going-into-prod ("Perform load testing (preferably on a staging env)"; "Tools like k6 can simulate traffic from many different users.")
- An exam path is code that starts, saves, submits, ends or watches an exam.

### R-OPS-06 Page budgets block a release
Rule: A release goes out only after the Lighthouse run of its commit passed, or after the product owner said go. New: each page type has a budget for speed and size, and a page over budget fails that run.
Why: Pages get slower in small steps that nobody sees.
Check: new check: budgets as errors in the job "Lighthouse Audit", `.github/workflows/lighthouse.yml` (#2313). The run fails on accessibility and on best practices, and `/release` waits for a passed run.
Derive: `cat .github/lighthouse/lighthouserc.json .github/lighthouse/student.cjs`
Sources: https://raw.githubusercontent.com/GoogleChrome/lighthouse-ci/main/docs/configuration.md (`warn`: "failure will not result in a non-zero exit code"; `error`: "failure will result in a non-zero exit code"; `resource-summary:<resourceType>:(size|count)`)
- Behind the sign-in, the run opens the dashboard, quiz, progress and reports pages of a student without quiz history, as a phone. Size budgets: Decision 155.

### R-OPS-07 Every release can go back
Rule: The previous app version works on the new database schema. The release notes list each migration that drops or renames something. New: `/release` has written steps to go back to the previous app version.
Why: Going back must take minutes, not a search for the right command.
Check: existing check: CHK-DB-06 stops a migration that renames or retypes a column in one step. new check: `/release` holds the steps to go back, and a rehearsal is recorded (#2313). The notes list is a step of `/release`.
Derive: `cat .claude/commands/release.md`
Sources: https://vercel.com/docs/instant-rollback ("quickly revert to a previous production deployment"; "After a rollback, Vercel turns off auto-assignment of production domains"; "Vercel won't update environment variables if you change them in the project settings"); Decision 318
- Something is dropped or renamed one release after the app stops using it (Decision 318). `/release` marks such a release: it has no fast way back.
- A security fix can remove an old function at once (R-MIG-03). Then the previous app version can fail; the release notes list it.
- Going back changes the app only. The database and stored data stay as they are. The old deployment runs with the environment values of its own build, and Vercel restores its scheduled jobs.
- After going back, promote the next good deployment in Vercel. Until then, new deployments do not reach the users by themselves.
- New: the product owner approves going back, as for a release.
