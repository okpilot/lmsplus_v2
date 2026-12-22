// Unit test for the PreToolUse Bash guard. Run:
//   node .claude/hooks/guard-bash.test.mjs
// Spawns the real hook as a child process and feeds the Claude Code hook payload
// ({"tool_input":{"command":"..."}}) on STDIN — the channel the harness actually
// uses — so these tests pin the input contract, not just the pattern matching.
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'guard-bash.js')

const TIMEOUT_MS = 5_000

// runNode throws NO VERDICT on a signal, a timeout or a failed spawn — `status: null` otherwise
// reaches `assert.equal(r.status, 2)` and reports a kill as a wrong exit code. It also grades a run
// whose `input:` pipe broke, which the >1MB case below provokes: the hook stops reading, the
// parent's write gets EPIPE, and the run still exited 0 with its warning on stderr.
function runHook(stdin) {
  return runNode('guard-bash.js', [HOOK], { input: stdin, timeout: TIMEOUT_MS })
}

// CONTROL: red
// GROUP: guard-bash-always-passes
test('blocks a dangerous command delivered via stdin JSON with exit 2 and a BLOCKED stderr', () => {
  const r = runHook('{"tool_input":{"command":"DROP DATABASE x"}}')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /BLOCKED/)
})

// CONTROL: green
// GROUP: guard-bash-always-blocks
test('allows a benign command with exit 0', () => {
  const r = runHook('{"tool_input":{"command":"ls -la"}}')
  assert.equal(r.status, 0)
})

test('fails open but loud on unparseable stdin (exit 0 + unparseable warning)', () => {
  const r = runHook('not-json')
  assert.equal(r.status, 0)
  assert.match(r.stderr, /unparseable/)
})

test('fails open but loud on empty stdin (exit 0 + stderr warning)', () => {
  const r = runHook('')
  assert.equal(r.status, 0)
  assert.match(r.stderr, /unparseable hook payload/)
})

// GROUP: guard-bash-oversize-allowed
test('fails closed on a payload over 1MB (exit 2 + size message)', () => {
  const r = runHook('x'.repeat(1_100_000))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /exceeds 1MB/)
})

test('blocks a dangerous command in flat JSON shape (backward-compat path)', () => {
  // guard-bash.js falls back to toolInput?.command when tool_input is absent.
  // This compatibility path must block just like the nested shape does.
  const r = runHook('{"command":"DROP DATABASE x"}')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /BLOCKED/)
})

test('blocks a non-string command payload (array) with exit 2 and a "non-string command" stderr diagnostic', () => {
  // RegExp.test coerces non-strings, so ["rm","-rf","/"] stringifies to "rm,-rf,/"
  // and could dodge the denylist patterns — the hook must refuse to pattern-match it.
  const r = runHook('{"tool_input":{"command":["rm","-rf","/"]}}')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /non-string command/)
})

// GROUP: guard-bash-oversize-allowed
test('fails closed on an oversized payload whose valid JSON carries a blocked command (exit 2 + size message)', () => {
  // Exit 2 is the INTENDED outcome: a denylist cannot be trusted on a payload it has only partly
  // seen, and padding in front of a destructive command is how one gets bypassed. The size branch
  // is what this pins — `guard-bash-oversize-allowed` flips its exit and reddens this test.
  // The `if (oversizedPayload) return` short-circuit in the 'end' handler is pinned by no test: it
  // is unreachable, because `process.stdin.destroy()` plus the exit queued in the stderr-write
  // callback end the process first. See guard-bash.mutations.json `notEncoded`.
  const pad = 'x'.repeat(2_000_000)
  const bigBlockedPayload = `{"tool_input":{"command":"DROP DATABASE x","pad":"${pad}"}}`
  const r = runHook(bigBlockedPayload)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /exceeds 1MB/)
})

// GROUP: guard-bash-oversize-allowed
test('fails closed on a 1.1MB payload ending in a destructive command after a no-op prefix', () => {
  const r = runHook(`{"tool_input":{"command":": ${'x'.repeat(1_100_000)}; ${'rm -rf'} /"}}`)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /exceeds 1MB/)
})

// ---- #1901: commit-gate bypass routes ----
const payload = (command) => JSON.stringify({ tool_input: { command } })
const OLD_STEP_11 =
  'rm -f "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.claude/review-gate.lock"'

function expectBlocked(command) {
  const r = runHook(payload(command))
  assert.equal(r.status, 2, `expected block: ${command}\n${r.stderr}`)
  assert.match(r.stderr, /BLOCKED/)
}
function expectAllowed(command) {
  const r = runHook(payload(command))
  assert.equal(r.status, 0, `expected allow: ${command}\n${r.stderr}`)
}

// GROUP: guard-bash-no-verify-allowed, guard-bash-refusal-exit-nonblocking
test('blocks git commit --no-verify', () => expectBlocked('git commit --no-verify -m x'))
// GROUP: guard-bash-no-verify-allowed
test('blocks git push --no-verify', () => expectBlocked('git push --no-verify origin b'))
// GROUP: guard-bash-no-verify-prefix-allowed
test('blocks an abbreviated --no-ver flag', () => expectBlocked('git commit --no-ver -m x'))

// GROUP: guard-bash-short-n-allowed
test('blocks git commit -n -m', () => expectBlocked('git commit -n -m x'))
// GROUP: guard-bash-short-n-allowed
test('blocks clustered git commit -nm', () => expectBlocked('git commit -nm x'))
// GROUP: guard-bash-short-n-allowed
test('blocks a short cluster with an attached message value', () =>
  expectBlocked('git commit -nmfirst123'))
// GROUP: guard-bash-short-n-allowed
test('blocks a short cluster with a quoted attached message value', () =>
  expectBlocked("git commit -nm'fix: thing 2'"))
// GROUP: guard-bash-short-value-stops-scan
test('allows an n inside the attached value of -m', () => expectAllowed('git commit -mn1'))
// GROUP: guard-bash-short-value-skips-next-arg
test('allows -n as the value of -m', () => expectAllowed('git commit -m -n'))
test('allows an n inside the attached value of -S', () => expectAllowed('git commit -Sn1 -m x'))
test('allows an n inside the attached value of -u', () => expectAllowed('git commit -un -m x'))

// GROUP: guard-bash-lefthook-env-allowed, guard-bash-refusal-exit-nonblocking
test('blocks LEFTHOOK=0 env prefix', () => expectBlocked('LEFTHOOK=0 git commit -m x'))
// GROUP: guard-bash-lefthook-env-allowed
test('blocks LEFTHOOK_EXCLUDE env prefix', () =>
  expectBlocked('LEFTHOOK_EXCLUDE=review-gate-lock git commit -m x'))
// GROUP: guard-bash-lefthook-env-allowed
test('blocks export LEFTHOOK=0', () => expectBlocked('export LEFTHOOK=0'))
// GROUP: guard-bash-lefthook-env-allowed
test('blocks LEFTHOOK_CONFIG env prefix', () => expectBlocked('LEFTHOOK_CONFIG=x git commit -m x'))

// GROUP: guard-bash-hookspath-allowed
test('blocks git -c core.hooksPath override', () =>
  expectBlocked('git -c core.hooksPath=/dev/null commit -m x'))
// GROUP: guard-bash-hookspath-allowed, guard-bash-refusal-exit-nonblocking
test('blocks git config core.hooksPath', () => expectBlocked('git config core.hooksPath x'))
// GROUP: guard-bash-lefthook-uninstall-allowed
test('blocks lefthook uninstall', () => expectBlocked('lefthook uninstall'))
// GROUP: guard-bash-clean-x-allowed
test('blocks git clean -fdX', () => expectBlocked('git clean -fdX'))

// GROUP: guard-bash-lock-target-allowed, guard-bash-refusal-exit-nonblocking
test('blocks rm -f of the lock', () => expectBlocked('rm -f .claude/review-gate.lock'))
// GROUP: guard-bash-lock-target-allowed
test('blocks rm of a quoted absolute lock path', () =>
  expectBlocked('rm "/abs/path/.claude/review-gate.lock"'))
// GROUP: guard-bash-lock-target-allowed
test('blocks rm -f of a quoted absolute lock path', () =>
  expectBlocked('rm -f "/abs/p/.claude/review-gate.lock"'))
// GROUP: guard-bash-lock-target-allowed
test('blocks the former step-11 rm command', () => expectBlocked(OLD_STEP_11))
// GROUP: guard-bash-redirect-target-allowed
test('blocks truncating the lock with : >', () => expectBlocked(': > .claude/review-gate.lock'))
// GROUP: guard-bash-lock-target-allowed
test('blocks truncate -s0 on the lock', () =>
  expectBlocked('truncate -s0 .claude/review-gate.lock'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv of the lock', () => expectBlocked('mv .claude/review-gate.lock /tmp/x'))
// GROUP: guard-bash-lock-target-allowed
test('blocks rm with a glob matching the lock', () => expectBlocked('rm .claude/review-gate.*'))
// GROUP: guard-bash-find-delete-allowed
test('blocks find -delete on the lock', () =>
  expectBlocked('find .claude -name review-gate.lock -delete'))
// GROUP: guard-bash-find-delete-allowed
test('blocks find -path lock -delete', () =>
  expectBlocked("find . -path '*/.claude/review-gate.lock' -delete"))
// GROUP: guard-bash-find-exec-readonly-ignored
test('allows find .claude -exec grep (read-only exec verb)', () =>
  expectAllowed('find .claude -name "*.md" -exec grep -l foo {} +'))
// GROUP: guard-bash-find-exec-readonly-ignored
test('allows find .claude -exec cat (read-only exec verb)', () =>
  expectAllowed('find .claude -type f -exec cat {} +'))
// GROUP: guard-bash-find-exec-any-allowed
test('blocks find -exec rm on the lock', () =>
  expectBlocked('find .claude -name review-gate.lock -exec rm {} \\;'))
// GROUP: guard-bash-find-exec-any-allowed
test('blocks find -execdir sh -c rm on the lock', () =>
  expectBlocked(`find .claude -name review-gate.lock -execdir sh -c 'rm "$1"' _ {} \\;`))
// GROUP: guard-bash-find-exec-any-allowed
test('blocks find -exec cp /dev/null over the lock', () =>
  expectBlocked('find .claude -name review-gate.lock -exec cp /dev/null {} \\;'))
// GROUP: guard-bash-find-exec-any-allowed
test('blocks find -exec sudo rm on the lock', () =>
  expectBlocked('find .claude -name review-gate.lock -exec sudo rm {} \\;'))
// GROUP: guard-bash-lock-target-allowed
test('blocks rm -rf .claude', () => expectBlocked('rm -rf .claude'))
// GROUP: guard-bash-lock-target-allowed
test('blocks a lock rm chained after another command', () =>
  expectBlocked('echo hi; rm -f .claude/review-gate.lock'))

// GROUP: guard-bash-unterminated-quote-allowed, guard-bash-refusal-exit-nonblocking, guard-bash-parse-failure-allowed
test('fails closed on an unterminated quote (unparseable command)', () => {
  const r = runHook(payload('git commit -m "oops'))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /unparseable command/)
})

test('allows --no-verify inside a quoted commit message', () =>
  expectAllowed('git commit -m "use --no-verify never"'))
test('allows --no-verify inside a gh pr create body', () =>
  expectAllowed('gh pr create --body "git commit --no-verify"'))
test('allows LEFTHOOK=0 inside a commit message', () =>
  expectAllowed('git commit -m "docs: LEFTHOOK=0 skip"'))
test('allows LEFTHOOK=0 inside an echo string', () => expectAllowed('echo "LEFTHOOK=0 is bad"'))
test('allows a commit message containing n-th', () =>
  expectAllowed('git commit -m "fix: n-th item"'))
test('allows -n inside a quoted commit message', () => expectAllowed('git commit -m "a -n b"'))
test('allows git commit -am with -n inside the message value', () =>
  expectAllowed('git commit -am "x -n"'))
test('allows git commit --amend -m', () => expectAllowed('git commit --amend -m x'))
test('allows reading $LEFTHOOK', () => expectAllowed('echo $LEFTHOOK'))
test('allows git log --no-walk', () => expectAllowed('git log --no-walk'))
test('allows git log --grep=commit -n 3', () => expectAllowed('git log --grep=commit -n 3'))
test('allows head -n 5', () => expectAllowed('head -n 5 f'))
test('allows git clean -n', () => expectAllowed('git clean -n'))
test('allows cat of the lock', () => expectAllowed('cat .claude/review-gate.lock'))
test('allows cat of the lock with 2>&1', () => expectAllowed('cat .claude/review-gate.lock 2>&1'))
test('allows ls of the lock', () => expectAllowed('ls .claude/review-gate.lock'))
test('allows the clear-review-gate-lock script', () =>
  expectAllowed('node .claude/hooks/clear-review-gate-lock.mjs'))
test('allows a heredoc commit message that quotes blocked commands', () =>
  expectAllowed(
    "git commit -F - <<'EOF'\nfix: docs\n\ngit commit -n\nrm .claude/review-gate.lock\nEOF",
  ))

// ---- #1901 fixup 1 ----
const HEREDOC_MSG = "fix: it doesn't work"

// GROUP: guard-bash-heredoc-subst-scanned
test('allows git commit -m with a heredoc substitution whose body holds an apostrophe', () =>
  expectAllowed(`git commit -m "$(cat <<'EOF'\n${HEREDOC_MSG}\nEOF\n)"`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows gh pr create --body with a heredoc substitution whose body holds an apostrophe', () =>
  expectAllowed(`gh pr create --body "$(cat <<'EOF'\n${HEREDOC_MSG}\nEOF\n)"`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows an unquoted heredoc substitution whose body holds an apostrophe', () =>
  expectAllowed(`git commit -m $(cat <<'EOF'\n${HEREDOC_MSG}\nEOF\n)`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows an unquoted-delimiter heredoc inside a substitution', () =>
  expectAllowed(`echo "$(cat <<EOF\n${HEREDOC_MSG}\nEOF\n)"`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows a dash heredoc with a tab-indented terminator inside a substitution', () =>
  expectAllowed(`echo "$(cat <<-EOF\n\t${HEREDOC_MSG}\n\tEOF\n)"`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows a double-quoted-delimiter heredoc inside a substitution', () =>
  expectAllowed(`echo "$(cat <<"EOF"\n${HEREDOC_MSG}\nEOF\n)"`))
// GROUP: guard-bash-heredoc-subst-scanned
test('allows a heredoc body with unbalanced parentheses inside a substitution', () =>
  expectAllowed('echo "$(cat <<\'EOF\'\nsmile :) ((\nEOF\n)"'))
test('allows a heredoc body holding git commit --no-verify inside a substitution', () =>
  expectAllowed('echo "$(cat <<\'EOF\'\ngit commit --no-verify\nEOF\n)"'))
test('allows a here-string inside a substitution', () => expectAllowed('echo $(cat <<< foo)'))
test('allows arithmetic with a left shift', () => expectAllowed('echo $((1<<2))'))
test('blocks git commit --no-verify inside a substitution', () =>
  expectBlocked('echo $(git commit --no-verify -m x)'))
test('blocks git commit --no-verify after a heredoc inside a substitution', () =>
  expectBlocked("echo $(cat <<'EOF'\nbody\nEOF\ngit commit --no-verify -m x\n)"))
// GROUP: guard-bash-parse-failure-allowed
test('fails closed on a heredoc without a terminator inside a substitution', () => {
  const r = runHook(payload("echo $(cat <<'EOF'\nbody )"))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /unparseable command/)
})

// GROUP: guard-bash-wrapper-names-allowed, guard-bash-timeout-duration-allowed
test('blocks git commit --no-verify behind timeout and a duration', () =>
  expectBlocked('timeout 60 git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-names-allowed, guard-bash-wrapper-values-allowed, guard-bash-timeout-duration-allowed
test('blocks git commit --no-verify behind timeout -k and a duration', () =>
  expectBlocked('timeout -k 5 60 git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git commit -n behind nice -n', () => expectBlocked('nice -n 5 git commit -n -m x'))
test('blocks git commit -n behind nice -5', () => expectBlocked('nice -5 git commit -n -m x'))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git push --no-verify behind sudo -u', () =>
  expectBlocked('sudo -u me git push --no-verify'))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git commit --no-verify behind sudo -u', () =>
  expectBlocked('sudo -u me git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git commit --no-verify behind env -u', () =>
  expectBlocked('env -u FOO git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git commit --no-verify behind env -C', () =>
  expectBlocked('env -C /tmp git commit --no-verify -m x'))
// GROUP: guard-bash-env-split-allowed
test('blocks git commit --no-verify behind env -S', () =>
  expectBlocked("env -S 'git commit --no-verify -m x'"))
// GROUP: guard-bash-wrapper-values-allowed
test('blocks git commit --no-verify behind xargs -I', () =>
  expectBlocked('echo x | xargs -I X git commit --no-verify -m X'))
// GROUP: guard-bash-wrapper-names-allowed
test('blocks git commit --no-verify behind stdbuf', () =>
  expectBlocked('stdbuf -oL git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-names-allowed
test('blocks git commit --no-verify behind ionice', () =>
  expectBlocked('ionice -c 3 git commit --no-verify -m x'))
// GROUP: guard-bash-ionice-t-consumes
test('blocks ionice -t git commit -n', () => expectBlocked('ionice -t git commit -n -m x'))
// GROUP: guard-bash-wrapper-names-allowed
test('blocks git commit --no-verify behind setsid', () =>
  expectBlocked('setsid git commit --no-verify -m x'))
// GROUP: guard-bash-wrapper-names-allowed
test('blocks git commit --no-verify behind chronic', () =>
  expectBlocked('chronic git commit --no-verify -m x'))
// GROUP: guard-bash-package-runner-allowed
test('blocks npx lefthook uninstall', () => expectBlocked('npx lefthook uninstall'))
// GROUP: guard-bash-package-runner-allowed
test('blocks pnpm exec lefthook uninstall', () => expectBlocked('pnpm exec lefthook uninstall'))
// GROUP: guard-bash-package-runner-allowed
test('blocks pnpm dlx lefthook uninstall', () => expectBlocked('pnpm dlx lefthook uninstall'))
// GROUP: guard-bash-playwright-version-strip, guard-bash-package-runner-allowed
test('blocks npx lefthook@latest uninstall', () => expectBlocked('npx lefthook@latest uninstall'))
test('allows npx lefthook run pre-commit', () => expectAllowed('npx lefthook run pre-commit'))
test('allows timeout 60 git commit -m x', () => expectAllowed('timeout 60 git commit -m x'))
test('allows sudo -u me git status', () => expectAllowed('sudo -u me git status'))

// GROUP: guard-bash-lefthook-other-allowed
test('blocks LEFTHOOK_BIN assignment', () => expectBlocked('LEFTHOOK_BIN=true git commit -m x'))
// GROUP: guard-bash-lefthook-other-allowed
test('blocks export of LEFTHOOK_SKIP_OUTPUT', () => expectBlocked('export LEFTHOOK_SKIP_OUTPUT=1'))
// GROUP: guard-bash-lefthook-verbose-refused
test('allows LEFTHOOK_VERBOSE assignment', () =>
  expectAllowed('LEFTHOOK_VERBOSE=1 git commit -m x'))
// GROUP: guard-bash-lefthook-verbose-refused
test('allows LEFTHOOK_QUIET assignment', () => expectAllowed('LEFTHOOK_QUIET=1 git commit -m x'))

// ---- #1901 fixup 2 ----
const failsClosed = (command) => {
  const r = runHook(payload(command))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /unparseable command/)
}

// GROUP: guard-bash-heredoc-terminator-required, guard-bash-parse-failure-allowed
test('fails closed on a top-level heredoc without a terminator', () =>
  failsClosed('cat <<EOF\nfoo'))
// GROUP: guard-bash-heredoc-body-required, guard-bash-parse-failure-allowed
test('fails closed on a top-level heredoc without a body', () => failsClosed('cat <<EOF'))
test('allows a terminated top-level heredoc', () => expectAllowed('cat <<EOF\nfoo\nEOF'))
test('blocks git commit -n after a (( )) left shift', () =>
  expectBlocked('(( x = 1 << 2 ))\ngit commit -n -m x'))
test('blocks git commit -n after a let left shift', () =>
  expectBlocked('let x=1<<2\ngit commit -n -m x'))
// GROUP: guard-bash-heredoc-digit-shift
test('allows a command after a (( )) left shift', () => expectAllowed('(( x = 1 << 2 ))\necho ok'))
// GROUP: guard-bash-heredoc-digit-shift
test('allows a command after a let left shift', () => expectAllowed('let x=1<<2\necho ok'))

test('allows git config core.hooksPath (key only)', () =>
  expectAllowed('git config core.hooksPath'))
test('allows git config --get core.hooksPath', () =>
  expectAllowed('git config --get core.hooksPath'))
test('allows git config --global --get core.hooksPath', () =>
  expectAllowed('git config --global --get core.hooksPath'))
// GROUP: guard-bash-hookspath-write-refused
test('blocks git config --unset core.hooksPath', () =>
  expectBlocked('git config --unset core.hooksPath'))
// GROUP: guard-bash-hookspath-read-widened
test('blocks git config unset core.hooksPath', () =>
  expectBlocked('git config unset core.hooksPath'))
// GROUP: guard-bash-hookspath-read-widened
test('blocks git config set core.hooksPath x', () =>
  expectBlocked('git config set core.hooksPath x'))
test('blocks git config --add core.hooksPath x', () =>
  expectBlocked('git config --add core.hooksPath x'))
test('blocks git config --replace-all core.hooksPath x', () =>
  expectBlocked('git config --replace-all core.hooksPath x'))

// ---- #1901 fixup 3 ----
// GROUP: guard-bash-continuation-skipped
test('blocks --no-verify after a line continuation behind &&', () =>
  expectBlocked('echo a && \\\n  git commit --no-verify -m y'))
// GROUP: guard-bash-continuation-skipped
test('blocks a LEFTHOOK assignment after a line continuation', () =>
  expectBlocked('echo a && \\\nLEFTHOOK=0 git commit -m y'))
test('blocks git commit -n split by a continuation inside the command name', () =>
  expectBlocked('gi\\\nt commit -n -m x'))
test('blocks git commit -n after a continuation between words', () =>
  expectBlocked('git \\\n commit -n'))
test('blocks -n after a continuation inside a double-quoted message', () =>
  expectBlocked('git commit -m "a\\\nb" -n'))
test('allows a backslash-newline inside a single-quoted message', () =>
  expectAllowed("git commit -m 'a\\\nb'"))
test('allows a continuation before a commit message flag', () =>
  expectAllowed('git commit \\\n  -m "x"'))
test('allows a backslash at the end of input', () => expectAllowed('echo x \\'))
test('blocks git commit -n after a continuation inside a substitution', () =>
  expectBlocked('echo "$(echo a && \\\n git commit -n -m x)"'))

// GROUP: guard-bash-taskset-wrapper
test('blocks git commit -n behind taskset -c', () =>
  expectBlocked('taskset -c 0-3 git commit -n -m y'))
// GROUP: guard-bash-taskset-wrapper
test('blocks git commit -n behind taskset -c with an attached list', () =>
  expectBlocked('taskset -c0-3 git commit -n -m y'))
// GROUP: guard-bash-taskset-wrapper
test('blocks git commit -n behind taskset --cpu-list=', () =>
  expectBlocked('taskset --cpu-list=0-3 git commit -n -m y'))
// GROUP: guard-bash-taskset-wrapper
test('blocks git commit -n behind taskset with a mask', () =>
  expectBlocked('taskset 0x3 git commit -n -m y'))
// GROUP: guard-bash-unbuffer-wrapper
test('blocks git commit -n behind unbuffer', () => expectBlocked('unbuffer git commit -n -m y'))
test('allows taskset -p on a pid', () => expectAllowed('taskset -p 0x3 1234'))
test('allows taskset -c on a harmless command', () => expectAllowed('taskset -c 0-3 ls'))

// GROUP: guard-bash-arith-no-heredoc
test('allows arithmetic with a left shift by a name', () => expectAllowed('echo $((a<<b))'))
// GROUP: guard-bash-arith-no-heredoc
test('allows arithmetic with a spaced left shift', () => expectAllowed('echo $((1 << n))'))
test('blocks git commit -n after an arithmetic left shift', () =>
  expectBlocked('echo $((a<<b)) && git commit -n -m x'))
test('blocks git commit -n inside a substitution within arithmetic', () =>
  expectBlocked('echo $(( $(git commit -n -m x) + 1 ))'))
test('blocks git commit -n inside a backtick within arithmetic', () =>
  expectBlocked('echo $(( `git commit -n -m x` + 1 ))'))
test('blocks git commit -n inside a subshell substitution', () =>
  expectBlocked('echo $((git commit -n -m x) | cat)'))

// GROUP: guard-bash-lock-glob-dir
test('allows rm of a glob in an unrelated directory', () => expectAllowed('rm -f /tmp/foo/*.lock'))
test('blocks rm of a ./review-* glob', () => expectBlocked('rm ./review-*'))
test('blocks rm of a ./*.lock glob', () => expectBlocked('rm -f ./*.lock'))
test('blocks rm of an absolute .claude/*.lock glob', () =>
  expectBlocked('rm -f /abs/.claude/*.lock'))
// GROUP: guard-bash-glob-dot-candidate
test('blocks rm of a glob under a globbed .claude directory', () =>
  expectBlocked('rm -f .cl*/review-*'))
test('allows rm -f *', () => expectAllowed('rm -f *'))
test('blocks rm of a bare review-* glob', () => expectBlocked('rm review-*'))

// GROUP: guard-bash-glob-star-run-linear
test('blocks rm of the lock after a 40-star glob word', () =>
  expectBlocked(`rm ${'*'.repeat(40)}z; rm .claude/review-gate.lock`))

// GROUP: guard-bash-glob-dir-any-segment
test('allows rm -rf packages/*/dist/*', () => expectAllowed('rm -rf packages/*/dist/*'))
// GROUP: guard-bash-glob-dir-any-segment
test('allows rm -rf apps/*/.turbo/*', () => expectAllowed('rm -rf apps/*/.turbo/*'))
// GROUP: guard-bash-glob-dot-led-dropped
test('allows rm -f */*.lock', () => expectAllowed('rm -f */*.lock'))
// GROUP: guard-bash-glob-dot-candidate
test('blocks rm -f .c*/*.lock', () => expectBlocked('rm -f .c*/*.lock'))
// GROUP: guard-bash-glob-dot-candidate
test('blocks rm -f .*/*', () => expectBlocked('rm -f .*/*'))
// GROUP: guard-bash-glob-dot-candidate
test('blocks rm -f .*//*', () => expectBlocked('rm -f .*//*'))

// GROUP: guard-bash-cp-destination-only
test('allows cp of a file into the .claude directory', () => expectAllowed('cp foo.json .claude/'))
// GROUP: guard-bash-cp-destination-only
test('allows cp -r of .claude to a backup', () => expectAllowed('cp -r .claude /tmp/bak'))
// GROUP: guard-bash-cp-destination-only
test('allows cp of the lock to a temp file', () =>
  expectAllowed('cp .claude/review-gate.lock /tmp/x'))
// GROUP: guard-bash-cp-destination-only
test('allows cp -t with the lock as a source into an unrelated directory', () =>
  expectAllowed('cp -t /tmp .claude/review-gate.lock'))
test('allows cp --target-directory=.claude of an unrelated file', () =>
  expectAllowed('cp --target-directory=.claude x'))
// GROUP: guard-bash-cp-destination-only
test('allows cp -t .claude of an unrelated file', () => expectAllowed('cp -t .claude x'))
// GROUP: guard-bash-cp-destination-only
test('allows ln -s into .claude', () => expectAllowed('ln -s x .claude'))
// GROUP: guard-bash-cp-destination-only
test('allows ln of the lock to a temp file', () =>
  expectAllowed('ln .claude/review-gate.lock /tmp/x'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp over the lock', () => expectBlocked('cp /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp -T over the lock', () => expectBlocked('cp -T /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp with several sources over the lock', () =>
  expectBlocked('cp a b /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks ln -sf over the lock', () =>
  expectBlocked('ln -sf /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp of a lock-named file into .claude', () =>
  expectBlocked('cp /tmp/review-gate.lock .claude/'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp -t .claude of a lock-named file', () =>
  expectBlocked('cp -t .claude /tmp/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp -t with an attached directory', () =>
  expectBlocked('cp -t.claude /tmp/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp --target-directory .claude of a lock-named file', () =>
  expectBlocked('cp --target-directory .claude /tmp/review-gate.lock'))
// GROUP: guard-bash-cp-attached-target-directory, guard-bash-copy-overwrite-allowed
test('blocks cp --target-directory=.claude of a lock-named source', () =>
  expectBlocked('cp review-gate.lock --target-directory=.claude'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp after -- over the lock', () =>
  expectBlocked('cp -- /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-copy-overwrite-allowed
test('blocks cp -S X over the lock', () =>
  expectBlocked('cp -S .bak /dev/null .claude/review-gate.lock'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv of the lock', () => expectBlocked('mv .claude/review-gate.lock /tmp'))

// GROUP: guard-bash-paren-comment
test('allows an apostrophe in a comment inside $()', () => expectAllowed("x=$(ls # don't\n)"))
// GROUP: guard-bash-paren-comment
test('allows an apostrophe in a comment inside "$()"', () => expectAllowed('"$(ls # don\'t\n)"'))
test('blocks git commit -n on the line after a comment inside $()', () =>
  expectBlocked('x=$(ls # note\ngit commit -n -m y)'))
test('allows a hash inside a word in $()', () => expectAllowed('x=$(echo a#b)'))
test('allows a length expansion inside $()', () => expectAllowed(['$(echo $', '{#x})'].join('')))
test('allows the argument count inside $()', () => expectAllowed('$(echo $#)'))
test('allows a based number inside $(( ))', () => expectAllowed('$((16#ff))'))
test('allows an escaped hash inside $()', () => expectAllowed('$(echo \\#x)'))
test('allows a heredoc opened before a comment inside $()', () =>
  expectAllowed('x=$(cat <<EOF # c\ngit commit -n\nEOF\n)'))

// GROUP: guard-bash-shell-c-uppercase
test('blocks git commit -n inside bash -Ec', () => expectBlocked("bash -Ec 'git commit -n -m x'"))
test('allows bash -E with a script', () => expectAllowed('bash -E script.sh'))

test('refuses git commit --no-verify after 40 nested arithmetic expansions within the timeout', () => {
  const nested = `${'$(('.repeat(40)}1${'))'.repeat(40)}`
  const r = runHook(payload(`echo ${nested}; git commit --no-verify`))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /no-verify/)
})

// GROUP: guard-bash-arith-rescan, guard-bash-parse-failure-allowed
test('refuses 40 nested non-adjacent $(( openers within the timeout', () => {
  const nested = `${'$(( '.repeat(40)}true${' ) )'.repeat(40)}`
  const r = runHook(payload(`echo ${nested}; git commit -n -m x`))
  assert.equal(r.status, 2)
  assert.match(r.stderr, /unparseable command/)
})

// GROUP: guard-bash-push-no-verify-reason
test('names the pre-push gate when git push --no-verify is refused', () => {
  for (const cmd of ['git push --no-verify', 'git -C x push --no-verify']) {
    const r = runHook(payload(cmd))
    assert.equal(r.status, 2, cmd)
    assert.match(r.stderr, /pre-push gate/, cmd)
  }
})

// GROUP: guard-bash-eval-unscanned
// GROUP: guard-bash-no-verify-allowed
test('blocks git commit --no-verify inside eval', () =>
  expectBlocked("eval 'git commit --no-verify -m x'"))

// GROUP: guard-bash-git-config-env-assign-allowed
// GROUP: guard-bash-hookspath-allowed
test('blocks GIT_CONFIG_KEY_0=core.hooksPath assignment', () =>
  expectBlocked(
    'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=/dev/null git commit -m x',
  ))

// GROUP: guard-bash-attached-hookspath-allowed
// GROUP: guard-bash-hookspath-allowed
test('blocks git --config-env=core.hooksPath=HP commit', () =>
  expectBlocked('git --config-env=core.hooksPath=HP commit'))
// GROUP: guard-bash-hookspath-allowed
test('blocks git --config-env core.hooksPath=HP commit', () =>
  expectBlocked('git --config-env core.hooksPath=HP commit'))

// GROUP: guard-bash-git-global-arg-unskipped
// GROUP: guard-bash-short-n-allowed
test('blocks git -C dir commit -n', () => {
  const command = 'git -C /repo commit -n -m x'
  expectBlocked(command)
  assert.match(runHook(payload(command)).stderr, /Refusing git commit -n/)
})
// GROUP: guard-bash-git-global-arg-unskipped
// GROUP: guard-bash-hookspath-allowed
// GROUP: guard-bash-hookspath-read-widened
test('blocks git -C dir config core.hooksPath', () =>
  expectBlocked('git -C /repo config core.hooksPath /dev/null'))

// GROUP: guard-bash-heredoc-body-unscanned
test('blocks git commit -n inside $() in an unquoted heredoc body', () =>
  expectBlocked('cat <<EOF\n$(git commit -n -m x)\nEOF'))
test('allows git commit -n text in a quoted heredoc body', () =>
  expectAllowed("cat <<'EOF'\n$(git commit -n -m x)\nEOF"))
// GROUP: guard-bash-dd-of-unstripped
test('blocks dd of= a glob onto the lock', () =>
  expectBlocked('dd if=/dev/null of=.claude/review-gate.l*'))
// GROUP: guard-bash-amp-redirect-unread
test('blocks &> onto the lock', () => expectBlocked(': &> .claude/review-gate.lock'))
// GROUP: guard-bash-amp-redirect-unread
test('blocks &>> onto the lock', () => expectBlocked(': &>> .claude/review-gate.lock'))

// ---- #1901 round 14: read-only git subcommands, mv into .claude ----
// GROUP: guard-bash-read-subs-ignored
test('allows --no-verify as a git grep pattern after --', () =>
  expectAllowed('git grep -n -- --no-verify'))
// GROUP: guard-bash-read-subs-ignored
test('allows --no-verify as a git grep -e pattern', () =>
  expectAllowed('git grep -n -e --no-verify'))
// GROUP: guard-bash-read-subs-ignored
test('allows git log --grep --no-verify', () =>
  expectAllowed('git log --oneline --grep --no-verify'))
// GROUP: guard-bash-no-verify-allowed
test('blocks git merge --no-verify', () => expectBlocked('git merge --no-verify x'))
// GROUP: guard-bash-no-verify-allowed
test('blocks git ci --no-verify (unknown sub)', () => expectBlocked('git ci --no-verify'))
// GROUP: guard-bash-no-verify-allowed
test('blocks git -C x commit --no-verify', () => {
  const command = 'git -C x commit --no-verify'
  expectBlocked(command)
  assert.match(runHook(payload(command)).stderr, /Refusing --no-verify/)
})
// GROUP: guard-bash-no-verify-allowed
test('blocks git commit --no-verify chained after a git grep', () =>
  expectBlocked('git grep -n --no-verify; git commit --no-verify -m x'))

// GROUP: guard-bash-mv-any-target
test('allows mv of a file into .claude/', () => expectAllowed('mv /tmp/settings.json .claude/'))
test('allows mv of a file into .claude/agents/', () =>
  expectAllowed('mv /tmp/a.md .claude/agents/'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv of the .claude dir away', () => expectBlocked('mv .claude /tmp/x'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv of the .claude/ dir away', () => expectBlocked('mv .claude/ /tmp/x'))
// GROUP: guard-bash-mv-overwrite-allowed, guard-bash-mv-refusal-allowed
test('blocks mv onto the lock', () => expectBlocked('mv /tmp/x .claude/review-gate.lock'))
// GROUP: guard-bash-mv-refusal-allowed
test('blocks mv of a file named review-gate.lock into .claude/', () =>
  expectBlocked('mv /tmp/review-gate.lock .claude/'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv -t /tmp of the lock', () => expectBlocked('mv -t /tmp .claude/review-gate.lock'))
// GROUP: guard-bash-mv-sources-allowed, guard-bash-mv-refusal-allowed
test('blocks mv of a glob matching the lock', () => expectBlocked('mv .c*/review-gate.lock /tmp/x'))

// GROUP: guard-bash-playwright-nested-runner
test('blocks git commit --no-verify inside npx -c', () =>
  expectBlocked('npx -c "git commit --no-verify -m x"'))
// GROUP: guard-bash-playwright-nested-runner
test('blocks git commit --no-verify inside pnpm exec sh -c', () =>
  expectBlocked('pnpm exec sh -c "git commit --no-verify -m x"'))

// core.hooksPath refusal (#2262)
const hookDirs = []
after(() => {
  for (const d of hookDirs) rmSync(d, { recursive: true, force: true })
})

const ISOLATED = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function makeRepo(hooksPath) {
  const dir = mkdtempSync(path.join(tmpdir(), 'guard-hookspath-'))
  hookDirs.push(dir)
  const env = { ...process.env, ...ISOLATED }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k]
  const g = (args) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env })
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`)
  }
  g(['init', '-q', '.'])
  if (hooksPath) g(['config', 'core.hooksPath', hooksPath])
  return dir
}

function runIn(cwd, command) {
  return runNode('guard-bash.js', [HOOK], {
    input: JSON.stringify({ tool_input: { command }, cwd }),
    timeout: TIMEOUT_MS,
    env: { ...process.env, ...ISOLATED },
  })
}

// AC3
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-cwd-ignored
test('blocks git commit while core.hooksPath is set, naming the repair', () => {
  const r = runIn(makeRepo('/nonexistent-hooks'), 'git commit -m x')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
  assert.match(r.stderr, /--reset-hooks-path/)
})

// AC3
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-push-dropped, guard-bash-hookspath-cwd-ignored
test('blocks git push while core.hooksPath is set, naming the repair', () => {
  const r = runIn(makeRepo('/nonexistent-hooks'), 'git push')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
  assert.match(r.stderr, /--reset-hooks-path/)
})

// AC4
test('allows git commit and git push when core.hooksPath is not set', () => {
  const dir = makeRepo(null)
  assert.equal(runIn(dir, 'git commit -m x').status, 0)
  assert.equal(runIn(dir, 'git push').status, 0)
})

// AC4
test('allows git status while core.hooksPath is set', () => {
  assert.equal(runIn(makeRepo('/nonexistent-hooks'), 'git status').status, 0)
})

// AC5
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-dash-c-ignored
test('blocks git -C <repo with core.hooksPath> commit run from a clean directory', () => {
  const bad = makeRepo('/nonexistent-hooks')
  const clean = makeRepo(null)
  const r = runIn(clean, `git -C ${bad} commit -m x`)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
})

// AC5
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-dash-c-ignored, guard-bash-hookspath-cwd-ignored
test('resolves a relative git -C directory against the payload cwd', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'guard-hookspath-parent-'))
  hookDirs.push(parent)
  const env = { ...process.env, ...ISOLATED }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k]
  for (const args of [
    ['init', '-q', 'bad'],
    ['-C', 'bad', 'config', 'core.hooksPath', '/nonexistent-hooks'],
  ]) {
    const g = spawnSync('git', args, { cwd: parent, encoding: 'utf8', env })
    assert.equal(g.status, 0, g.stderr)
  }
  const r = runIn(parent, 'git -C bad commit -m x')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
  assert.match(r.stderr, /is set to \/nonexistent-hooks/)
})

// core.hooksPath refusal fails closed (#2262, Decision 296)
// B1
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-push-dropped, guard-bash-hookspath-cwd-ignored, guard-bash-hookspath-lookup-failed-allowed, guard-bash-refusal-exit-nonblocking
test('blocks git commit and git push when the payload cwd does not exist, naming core.hooksPath and the directory', () => {
  const missing = path.join(tmpdir(), 'guard-hookspath-missing-dir-b1')
  for (const command of ['git commit -m x', 'git push']) {
    const r = runIn(missing, command)
    assert.equal(r.status, 2, command)
    assert.match(r.stderr, /core\.hooksPath/)
    assert.ok(r.stderr.includes(missing), `stderr names ${missing}: ${r.stderr}`)
  }
})

// B2
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-dash-c-ignored, guard-bash-hookspath-lookup-failed-allowed, guard-bash-git-global-arg-unskipped, guard-bash-refusal-exit-nonblocking
test('blocks git -C <directory that does not exist> commit run from a clean repo', () => {
  const missing = path.join(tmpdir(), 'guard-hookspath-missing-dir-b2')
  const r = runIn(makeRepo(null), `git -C ${missing} commit -m x`)
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
})

// B3
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-lookup-failed-allowed, guard-bash-refusal-exit-nonblocking
test('blocks git commit when the git lookup exits 128', () => {
  const fakeBin = mkdtempSync(path.join(tmpdir(), 'guard-fake-git-'))
  hookDirs.push(fakeBin)
  writeFileSync(path.join(fakeBin, 'git'), '#!/bin/sh\nexit 128\n')
  chmodSync(path.join(fakeBin, 'git'), 0o755)
  const r = runNode('guard-bash.js', [HOOK], {
    input: JSON.stringify({ tool_input: { command: 'git commit -m x' }, cwd: makeRepo(null) }),
    timeout: TIMEOUT_MS,
    env: {
      ...process.env,
      ...ISOLATED,
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`,
    },
  })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
})

// B4
// GROUP: guard-bash-hookspath-refusal-removed, guard-bash-hookspath-commit-dropped, guard-bash-hookspath-cwd-ignored, guard-bash-hookspath-empty-value-allowed, guard-bash-refusal-exit-nonblocking
test('blocks git commit while core.hooksPath is set to an empty value', () => {
  const dir = makeRepo(null)
  const env = { ...process.env, ...ISOLATED }
  const g = spawnSync('git', ['config', 'core.hooksPath', ''], { cwd: dir, encoding: 'utf8', env })
  assert.equal(g.status, 0, g.stderr)
  const r = runIn(dir, 'git commit -m x')
  assert.equal(r.status, 2)
  assert.match(r.stderr, /core\.hooksPath/)
})

// B5
// GROUP: guard-bash-always-blocks
test('allows git commit when the payload cwd is outside any repository', () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'guard-hookspath-norepo-'))
  hookDirs.push(outside)
  assert.equal(runIn(outside, 'git commit -m x').status, 0)
})
