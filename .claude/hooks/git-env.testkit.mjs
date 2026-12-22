// Import this first in every hook test suite (#2262).
// It removes the repo-local GIT_* variables (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...) from
// process.env, so a suite started with them set never writes to the real repo.
// https://git-scm.com/docs/git-rev-parse#Documentation/git-rev-parse.txt---local-env-vars
import { execFileSync } from 'node:child_process'

const out = execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' })
for (const name of out.split('\n').filter(Boolean)) delete process.env[name]
