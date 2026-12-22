// Spawned, graded controls for run-security-auditor.sh (Decision 79, code-style.md §7).
//
// The auditor's only suite is bash (run-security-auditor.test.sh) — run-mutations.mjs only
// reads `//` CONTROL/GROUP markers and only runs `node --test` suites, so the guard was
// registered EXEMPT ("bash suite; parser reads // markers only"). This file gives it a
// spawned red and green control the harness CAN grade, without touching the shell script or
// its existing bash test suite.
//
// Builds a throwaway git repo and PATH-shims `claude` exactly the way
// run-security-auditor.test.sh's run_cli_failure_case / run_cli_success_case do, then spawns
// the real hook the way lefthook runs it at pre-push: `bash .claude/hooks/run-security-auditor.sh`
// with no arguments, cwd inside the repo. Never touches the network or the real `claude` CLI.
//
// Run: node --test .claude/hooks/run-security-auditor.controls.test.mjs

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  commitInit,
  gitFactory,
  HOOK,
  initBareRemote,
  initShimScratch,
  KILL_AFTER_TIMEOUT_SHIM,
  runHookAndCleanup,
  TIMEOUT_MS,
  TIMEOUT_SHIM,
} from './run-security-auditor.testkit.mjs'
import { assertUsable } from './spawn.testkit.mjs'

/** The default committed change — no secret, no `.env`, no `SELECT *`, no `adminClient`. */
const DEFAULT_COMMITTED_CONTENT = 'base\nchanged\n'

/**
 * Bind the `hide` textconv driver to `pattern` on the attacker's own machine: the driver in the
 * repo's local config, the attribute in `.git/info/attributes`. Neither is ever committed.
 *
 * @param {string} repoDir  the test's temp repo
 * @param {string} pattern  attribute pattern the driver applies to (e.g. `secret.txt`)
 */
function bindLocalTextconvDriver(repoDir, pattern) {
  gitFactory(repoDir)(['config', 'diff.hide.textconv', 'sh -c true'])
  mkdirSync(join(repoDir, '.git', 'info'), { recursive: true })
  writeFileSync(join(repoDir, '.git', 'info', 'attributes'), `${pattern} diff=hide\n`)
}

/**
 * Build a repo with a real `origin` upstream with `master` pushed, then a COMMITTED change on
 * top — the hook's `"$RANGE"` diff is a commit-to-commit comparison, not a
 * working-tree one, so content must land in a real commit to be visible on it at all. Without an
 * upstream the hook blocks before the LLM call, so every fixture here has one.
 *
 * @param {string} prefix       `mkdtempSync` prefix
 * @param {string} shimBody     a full shebang script written to the shim's `claude` executable
 * @param {Record<string, string>} files  path -> content committed on top of the pushed base
 * @param {boolean} [textconv]  also hide `secret.txt` behind a local, never-committed
 *                              `diff.hide.textconv` driver and `.git/info/attributes` entry,
 *                              mirroring an attacker's own machine
 */
function buildUpstreamRepo(prefix, shimBody, files, textconv = false) {
  const { scratch, shimDir, repoDir } = initShimScratch(prefix, shimBody)
  const remoteDir = join(scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  git(['branch', '-M', 'master'])
  git(['push', '-q', '-u', 'origin', 'master'])
  if (textconv) bindLocalTextconvDriver(repoDir, 'secret.txt')
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(repoDir, name)), { recursive: true })
    writeFileSync(join(repoDir, name), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'leak'])
  const upstreamRef = 'origin/master'
  return { scratch, shimDir, repoDir, upstreamRef }
}

/**
 * An upstream repo whose committed change to `file.txt` holds `committedContent`.
 *
 * @param {string} shimBody      a full shebang script written to the shim's `claude` executable
 * @param {string} committedContent  `file.txt`'s committed content — what the hook's diff carries
 */
function setupShimRepo(shimBody, committedContent) {
  return buildUpstreamRepo('sec-aud-controls-', shimBody, { 'file.txt': committedContent })
}

/**
 * Spawn the real hook inside a fresh upstream repo, with no arguments.
 *
 * @param {string} shimBody      a full shebang script written to the shim's `claude` executable
 * @param {string} [committedContent]  `file.txt`'s committed content — defaults to no secret/`.env`
 */
function runHookWithShim(shimBody, committedContent = DEFAULT_COMMITTED_CONTENT) {
  return runHookAndCleanup(setupShimRepo(shimBody, committedContent))
}

/**
 * Build an upstream repo where a COMMITTED `secret.txt` is hidden from the `"$RANGE"`
 * diff by a local `diff.hide.textconv` driver. `file.txt` also changes so the overall diff isn't
 * emptied outright.
 *
 * @param {string} shimBody  a full shebang script written to the shim's `claude` executable
 */
function setupUpstreamShimRepo(shimBody) {
  return buildUpstreamRepo(
    'sec-aud-upstream-',
    shimBody,
    { 'file.txt': 'base\nchanged\n', 'secret.txt': 'sk_live_FAKE_TEST_KEY_1234567890\n' },
    true,
  )
}

/**
 * Prove the textconv driver is ACTIVE before trusting a test built on it: without
 * `--no-textconv`, the diff must lack the secret; with it, the diff must contain it.
 *
 * @param {string} repoDir              the prepared repo's directory
 * @param {string[]} diffArgs           ref args appended to `git diff` (e.g. `['HEAD']`)
 */
function assertTextconvDriverActive(repoDir, diffArgs) {
  const hidden = spawnSync('git', ['diff', ...diffArgs], { cwd: repoDir, encoding: 'utf8' })
  const shown = spawnSync('git', ['diff', '--no-textconv', ...diffArgs], {
    cwd: repoDir,
    encoding: 'utf8',
  })
  assert.doesNotMatch(hidden.stdout, /sk_live_FAKE_TEST_KEY/)
  assert.match(shown.stdout, /sk_live_FAKE_TEST_KEY/)
}

const BLOCKED_SHIM = `#!/usr/bin/env bash
cat <<'EOF'
## Security Audit Findings

[HIGH] simulated finding for the red control
--- VERDICT ---
BLOCKED: simulated finding.
EOF
exit 0
`

const APPROVED_SHIM = `#!/usr/bin/env bash
cat <<'EOF'
## Security Audit Findings

No CRITICAL or HIGH issues found.

--- VERDICT ---
APPROVED
EOF
exit 0
`

// Any non-zero exit except 124 and 137 takes the CLI-failure branch, not the timeout branch.
const CLI_FAILURE_SHIM = `#!/usr/bin/env bash
echo "simulated claude CLI failure" >&2
exit 1
`

/** A `timeout` stand-in: reports a timeout (124) only when called with `-k`, else exits 3. */
const KILL_AFTER_CHECKING_TIMEOUT = `#!/usr/bin/env bash
if [ "$1" = "-k" ]; then exit 124; fi
exit 3
`

// An added line matching the fallback scan's secret pattern
// (`eyJ|sk_live_|service_role|-----BEGIN`) — routes the diagnostic scan to "Found N issue(s)"
// instead of falling through to fail_closed_no_llm_output.
const SECRET_COMMITTED_CONTENT = 'base\nsk_live_FAKE_TEST_KEY_1234567890\n'

// A validating shim: reads the prompt piped to it via stdin (the security-auditor.md prefix
// + the DIFF being pushed) and only returns APPROVED when the diff section contains the
// secret token — used to prove the LLM receives the unmasked diff content.
const DIFF_VALIDATING_SHIM = `#!/usr/bin/env bash
stdin=$(cat)
if printf '%s' "$stdin" | sed '/^# secret-pattern candidates/,$d' | grep -q 'sk_live_FAKE_TEST_KEY'; then
  printf 'APPROVED\\n'
  exit 0
else
  printf 'BLOCKED: secret not found in diff sent to LLM\\n'
  exit 0
fi
`

// CONTROL: red
// GROUP: run-security-auditor-always-passes
test('blocks the push when the security audit returns a BLOCKED verdict', () => {
  const r = runHookWithShim(BLOCKED_SHIM)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Push blocked/)
})

// CONTROL: green
// GROUP: run-security-auditor-always-blocks
test('approves the push when the security audit returns a clean APPROVED verdict', () => {
  const r = runHookWithShim(APPROVED_SHIM)
  assert.equal(r.status, 0)
  assert.match(r.stdout, /Push approved/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fail-closed-no-llm-output
// MUTATION: forcing fail_closed_no_llm_output's `exit 1` to `exit 0` turns a CLI failure with
// nothing for the diagnostic scan to find into an approved push.
test('fails closed when the CLI fails and the diagnostic scan finds nothing', () => {
  const r = runHookWithShim(CLI_FAILURE_SHIM)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Fix the Claude CLI/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout
// MUTATION: forcing the timeout branch's "Found N issue(s)" `exit 1` to `exit 0` turns a
// timed-out CLI run with a secret in the diff into an approved push.
test('blocks the push via the fallback scan when the CLI times out and a secret is in the diff', () => {
  const r = runHookWithShim(TIMEOUT_SHIM, SECRET_COMMITTED_CONTENT)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout, run-security-auditor-kill-after-timeout
// MUTATION: dropping the exit-137 test from the timeout branch routes a CLI that `timeout -k` had
// to SIGKILL into the CLI-failure branch, which never prints "Timed out".
test('reports a timeout when the CLI is killed after the grace period', () => {
  const r = runHookWithShim(KILL_AFTER_TIMEOUT_SHIM, SECRET_COMMITTED_CONTENT)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Timed out after/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-fail-closed-no-llm-output, run-security-auditor-no-kill-after
// MUTATION: dropping `-k 10` from the `timeout` call reaches this `timeout` shim without `-k`, so it
// exits 3 instead of 124 and the hook never prints "Timed out".
test('passes a kill-after grace period to timeout', () => {
  const built = setupShimRepo(APPROVED_SHIM, DEFAULT_COMMITTED_CONTENT)
  writeFileSync(join(built.shimDir, 'timeout'), KILL_AFTER_CHECKING_TIMEOUT)
  chmodSync(join(built.shimDir, 'timeout'), 0o755)
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Timed out after/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-cli-failure
// MUTATION: forcing the CLI-failure branch's "Found N issue(s)" `exit 1` to `exit 0` turns a
// failed CLI run with a secret in the diff into an approved push.
test('blocks the push via the fallback scan when the CLI fails and a secret is in the diff', () => {
  const r = runHookWithShim(CLI_FAILURE_SHIM, SECRET_COMMITTED_CONTENT)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-textconv-upstream
// MUTATION: dropping --no-textconv from `DIFF_FLAGS` lets a local
// textconv driver empty a leaking file's diff, hiding its secret from the fallback scan.
test('fallback scan still finds a secret a textconv driver hides on the upstream diff', () => {
  const built = setupUpstreamShimRepo(TIMEOUT_SHIM)
  assertTextconvDriverActive(built.repoDir, [`${built.upstreamRef}...HEAD`])
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes
test('fallback scan still finds a secret GIT_EXTERNAL_DIFF hides on the upstream diff', () => {
  const built = setupShimRepo(TIMEOUT_SHIM, SECRET_COMMITTED_CONTENT)
  const extEnv = { ...process.env, GIT_EXTERNAL_DIFF: 'true' }
  const range = `${built.upstreamRef}...HEAD`
  const hidden = spawnSync('git', ['diff', range], {
    cwd: built.repoDir,
    encoding: 'utf8',
    env: extEnv,
  })
  const shown = spawnSync('git', ['diff', '--no-ext-diff', range], {
    cwd: built.repoDir,
    encoding: 'utf8',
    env: extEnv,
  })
  assert.doesNotMatch(hidden.stdout, /sk_live_FAKE_TEST_KEY/)
  assert.match(shown.stdout, /sk_live_FAKE_TEST_KEY/)
  const r = runHookAndCleanup(built, { GIT_EXTERNAL_DIFF: 'true' })
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// ── Large-diff path: filtered call (>3000 lines triggers the security-sensitive-only pathspec) ──

/**
 * Scratch repo with an upstream, a diff over MAX_DIFF_LINES, and a secret in a migration file
 * the hook's large-diff pathspec keeps. A `diff.hide.textconv` driver hides that file's content.
 *
 * @param {string} shimBody  a full shebang script written to the shim's `claude` executable
 */
function setupLargeTextconvUpstreamShimRepo(shimBody) {
  const { scratch, shimDir, repoDir } = initShimScratch('sec-aud-large-tc-', shimBody)
  const remoteDir = join(scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  git(['branch', '-M', 'master'])
  git(['push', '-q', '-u', 'origin', 'master'])
  // Local driver and attribute — never committed (mirrors the attacker's own machine config)
  bindLocalTextconvDriver(repoDir, '*.sql')
  // Large file: >3000 lines triggers the hook's large-diff filtered-pathspec branch
  const bigContent = `${Array.from({ length: 3001 }, (_, i) => `dummy line ${i + 1}`).join('\n')}\n`
  writeFileSync(join(repoDir, 'bigfile.txt'), bigContent)
  // Secret in a security-sensitive file matching `**/migrations/**` and `**/*.sql` pathspecs
  mkdirSync(join(repoDir, 'supabase/migrations'), { recursive: true })
  writeFileSync(
    join(repoDir, 'supabase/migrations/001_init.sql'),
    'sk_live_FAKE_TEST_KEY_1234567890\n',
  )
  git(['add', '-A'])
  git(['commit', '-qm', 'large diff with secret'])
  const upstreamRef = 'origin/master'
  return { scratch, shimDir, repoDir, upstreamRef }
}

/**
 * Build the same large-diff upstream repo without a textconv driver. Used by the ext-diff
 * fixture, where GIT_EXTERNAL_DIFF is the only driver hiding content.
 *
 * @param {string} shimBody  a full shebang script written to the shim's `claude` executable
 */
function setupLargeExtDiffUpstreamShimRepo(shimBody) {
  const { scratch, shimDir, repoDir } = initShimScratch('sec-aud-large-ed-', shimBody)
  const remoteDir = join(scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  git(['branch', '-M', 'master'])
  git(['push', '-q', '-u', 'origin', 'master'])
  // Large file: >3000 lines triggers the hook's large-diff filtered-pathspec branch
  const bigContent = `${Array.from({ length: 3001 }, (_, i) => `dummy line ${i + 1}`).join('\n')}\n`
  writeFileSync(join(repoDir, 'bigfile.txt'), bigContent)
  // Secret in a security-sensitive file matching `**/migrations/**` and `**/*.sql` pathspecs
  mkdirSync(join(repoDir, 'supabase/migrations'), { recursive: true })
  writeFileSync(
    join(repoDir, 'supabase/migrations/001_init.sql'),
    'sk_live_FAKE_TEST_KEY_1234567890\n',
  )
  git(['add', '-A'])
  git(['commit', '-qm', 'large diff with secret'])
  const upstreamRef = 'origin/master'
  return { scratch, shimDir, repoDir, upstreamRef }
}

// CONTROL: green
// GROUP: run-security-auditor-always-blocks, run-security-auditor-textconv-filtered-large-diff
// MUTATION: dropping --no-textconv from the large-diff filtered-pathspec call lets a local
// textconv driver empty the SQL file's diff, so the LLM receives no secret and the validating
// shim returns BLOCKED.
test('LLM receives the secret from the filtered diff under a textconv driver (large diff path)', () => {
  const built = setupLargeTextconvUpstreamShimRepo(DIFF_VALIDATING_SHIM)
  // NON-VACUITY: without --no-textconv the textconv driver hides the SQL file's content.
  const hiddenSql = spawnSync(
    'git',
    ['diff', `${built.upstreamRef}...HEAD`, '--', 'supabase/migrations/001_init.sql'],
    { cwd: built.repoDir, encoding: 'utf8', timeout: TIMEOUT_MS },
  )
  const shownSql = spawnSync(
    'git',
    [
      'diff',
      '--no-textconv',
      `${built.upstreamRef}...HEAD`,
      '--',
      'supabase/migrations/001_init.sql',
    ],
    { cwd: built.repoDir, encoding: 'utf8', timeout: TIMEOUT_MS },
  )
  assert.doesNotMatch(hiddenSql.stdout, /sk_live_FAKE_TEST_KEY/)
  assert.match(shownSql.stdout, /sk_live_FAKE_TEST_KEY/)
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0)
  assert.match(r.stdout, /Push approved/)
})

// CONTROL: green
// GROUP: run-security-auditor-always-blocks, run-security-auditor-extdiff-filtered-large-diff
// MUTATION: dropping --no-ext-diff from the large-diff filtered-pathspec call lets
// GIT_EXTERNAL_DIFF discard all diff content, so the LLM receives only a stat and the
// validating shim returns BLOCKED.
test('LLM receives the secret from the filtered diff under GIT_EXTERNAL_DIFF (large diff path)', () => {
  const built = setupLargeExtDiffUpstreamShimRepo(DIFF_VALIDATING_SHIM)
  const extEnv = { ...process.env, GIT_EXTERNAL_DIFF: 'true' }
  // NON-VACUITY: without --no-ext-diff, GIT_EXTERNAL_DIFF discards the SQL file's content.
  const hiddenSql = spawnSync(
    'git',
    ['diff', `${built.upstreamRef}...HEAD`, '--', 'supabase/migrations/001_init.sql'],
    { cwd: built.repoDir, encoding: 'utf8', timeout: TIMEOUT_MS, env: extEnv },
  )
  const shownSql = spawnSync(
    'git',
    [
      'diff',
      '--no-ext-diff',
      `${built.upstreamRef}...HEAD`,
      '--',
      'supabase/migrations/001_init.sql',
    ],
    { cwd: built.repoDir, encoding: 'utf8', timeout: TIMEOUT_MS, env: extEnv },
  )
  assert.doesNotMatch(hiddenSql.stdout, /sk_live_FAKE_TEST_KEY/)
  assert.match(shownSql.stdout, /sk_live_FAKE_TEST_KEY/)
  const r = runHookAndCleanup(built, { GIT_EXTERNAL_DIFF: 'true' })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /Push approved/)
})

// A diff whose prompt exceeds the pipe buffer: one added line, no NUL, no secret pattern.
const LARGE_COMMITTED_CONTENT = `base\n${'x'.repeat(1_100_000)}\n`

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-stdin-pipe
// MUTATION: feeding the prompt through `cat "$TMPFILE" |` lets a CLI that exits without reading
// stdin SIGPIPE the writer; pipefail then reports "Agent failed (exit 141)" over the verdict.
test('blocks on a BLOCKED verdict from a CLI that never reads a prompt larger than the pipe buffer', () => {
  const r = runHookWithShim(BLOCKED_SHIM, LARGE_COMMITTED_CONTENT)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /Push blocked/)
  assert.doesNotMatch(r.stdout, /Agent failed/)
})

// CONTROL: green
// GROUP: run-security-auditor-always-blocks, run-security-auditor-stdin-pipe
test('approves on an APPROVED verdict from a CLI that never reads a prompt larger than the pipe buffer', () => {
  const r = runHookWithShim(APPROVED_SHIM, LARGE_COMMITTED_CONTENT)
  assert.equal(r.status, 0)
  assert.match(r.stdout, /Push approved/)
  assert.doesNotMatch(r.stdout, /Agent failed/)
})

// Transcript/diff bigger than the pipe buffer, on ONE line: a `printf | grep -q` reader exits at
// the first match and SIGPIPEs the writer; pipefail then reports "no match".
const OVERSIZE_FILLER = 'x'.repeat(300_000)

/** Bytes after the `adminClient` line: awk exits at that line, so printf must still have more than pipe buffer + awk read-ahead to write. */
const ADMIN_TRAILING_FILLER = 'x'.repeat(1_000_000)

// GROUP: run-security-auditor-always-passes, run-security-auditor-verdict-pipe
// MUTATION: restoring `printf '%s\n' "$transcript" | grep -qE '^[[:space:]]*BLOCKED'` skips the
// BLOCKED branch on a transcript larger than the pipe buffer; the later APPROVED line then wins.
test('reports BLOCKED when an early BLOCKED line precedes a pipe-buffer-sized body and a later APPROVED line', () => {
  const r = spawnSync('bash', [HOOK, '--parse-verdict'], {
    input: `BLOCKED: x\n${OVERSIZE_FILLER}\nAPPROVED\n`,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  })
  assertUsable('run-security-auditor.sh --parse-verdict', r, TIMEOUT_MS)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /BLOCKED verdict found/)
})

// GROUP: run-security-auditor-approved-pipe
// MUTATION: restoring `printf '%s\n' "$transcript" | grep -qE '^[[:space:]]*APPROVED...'` reads an
// early APPROVED line on a transcript larger than the pipe buffer as no match and blocks the push.
test('approves when an early APPROVED line precedes a pipe-buffer-sized body with no BLOCKED line', () => {
  const r = spawnSync('bash', [HOOK, '--parse-verdict'], {
    input: `APPROVED\n${OVERSIZE_FILLER}\n`,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  })
  assertUsable('run-security-auditor.sh --parse-verdict', r, TIMEOUT_MS)
  assert.equal(r.status, 0)
})

const LARGE_SECRET_CONTENT = `base\nsk_live_FAKE_TEST_KEY_1234567890\n${OVERSIZE_FILLER}\n`

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-cli-failure, run-security-auditor-failed-scan-pipe
// MUTATION: restoring the `printf | grep -q` secret check in the agent-failed branch drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the secret in the agent-failed branch when the diff is larger than the pipe buffer', () => {
  const r = runHookWithShim(CLI_FAILURE_SHIM, LARGE_SECRET_CONTENT)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[CRITICAL\] Potential secret\/credential in diff!/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout, run-security-auditor-timeout-scan-pipe
// MUTATION: restoring the `printf | grep -q` secret check in the timeout branch drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the secret in the timeout branch when the diff is larger than the pipe buffer', () => {
  const r = runHookWithShim(TIMEOUT_SHIM, LARGE_SECRET_CONTENT)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[CRITICAL\] Potential secret\/credential in diff!/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout, run-security-auditor-timeout-env-pipe
// MUTATION: restoring the `printf | ...` pipe on the timeout branch's `.env` header check drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the .env finding in the timeout branch when the diff is larger than the pipe buffer', () => {
  const built = buildUpstreamRepo('sec-aud-oversize-env-', TIMEOUT_SHIM, {
    '.env': `FOO=bar\n${OVERSIZE_FILLER}\n`,
  })
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[CRITICAL\] \.env file being committed!/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout, run-security-auditor-timeout-select-pipe
// MUTATION: restoring the `printf | ...` pipe on the timeout branch's `SELECT *` check drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the SELECT * finding in the timeout branch when the diff is larger than the pipe buffer', () => {
  const r = runHookWithShim(TIMEOUT_SHIM, `SELECT * FROM questions\n${OVERSIZE_FILLER}\n`)
  assert.notEqual(r.status, 0)
  assert.match(
    r.stdout,
    /\[CRITICAL\] Direct SELECT \* on questions table \(answer exposure risk\)!/,
  )
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-timeout, run-security-auditor-timeout-admin-pipe
// MUTATION: restoring the `printf | ...` pipe on the timeout branch's `adminClient` awk check drops the
// [HIGH] line when the diff is larger than the pipe buffer.
test('names the adminClient finding in the timeout branch when the diff is larger than the pipe buffer', () => {
  const built = buildUpstreamRepo('sec-aud-oversize-admin-', TIMEOUT_SHIM, {
    'apps/web/app/x.ts': `adminClient.from('x')\n${ADMIN_TRAILING_FILLER}\n`,
  })
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[HIGH\] adminClient used in app\/ code!/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-cli-failure, run-security-auditor-failed-env-pipe
// MUTATION: restoring the `printf | ...` pipe on the agent-failed branch's `.env` header check drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the .env finding in the agent-failed branch when the diff is larger than the pipe buffer', () => {
  const built = buildUpstreamRepo('sec-aud-oversize-env-', CLI_FAILURE_SHIM, {
    '.env': `FOO=bar\n${OVERSIZE_FILLER}\n`,
  })
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[CRITICAL\] \.env file being committed!/)
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-cli-failure, run-security-auditor-failed-select-pipe
// MUTATION: restoring the `printf | ...` pipe on the agent-failed branch's `SELECT *` check drops the
// [CRITICAL] line when the diff is larger than the pipe buffer.
test('names the SELECT * finding in the agent-failed branch when the diff is larger than the pipe buffer', () => {
  const r = runHookWithShim(CLI_FAILURE_SHIM, `SELECT * FROM questions\n${OVERSIZE_FILLER}\n`)
  assert.notEqual(r.status, 0)
  assert.match(
    r.stdout,
    /\[CRITICAL\] Direct SELECT \* on questions table \(answer exposure risk\)!/,
  )
})

// CONTROL: red
// GROUP: run-security-auditor-always-passes, run-security-auditor-fallback-scan-cli-failure, run-security-auditor-failed-admin-pipe
// MUTATION: restoring the `printf | ...` pipe on the agent-failed branch's `adminClient` awk check drops the
// [HIGH] line when the diff is larger than the pipe buffer.
test('names the adminClient finding in the agent-failed branch when the diff is larger than the pipe buffer', () => {
  const built = buildUpstreamRepo('sec-aud-oversize-admin-', CLI_FAILURE_SHIM, {
    'apps/web/app/x.ts': `adminClient.from('x')\n${ADMIN_TRAILING_FILLER}\n`,
  })
  const r = runHookAndCleanup(built)
  assert.notEqual(r.status, 0)
  assert.match(r.stdout, /\[HIGH\] adminClient used in app\/ code!/)
})
