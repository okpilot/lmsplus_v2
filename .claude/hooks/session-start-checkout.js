#!/usr/bin/env node
/**
 * SessionStart hook (#2243). Warns when the main checkout is not on `master`, or `master` is
 * behind `origin/master`. CLAUDE.md and the guards load from the main checkout, so a lab branch
 * there silently changes the rules. SessionStart cannot block: the hook never throws and always
 * exits 0. Silent when clean.
 * A session started in a linked work tree still checks the main checkout.
 * Docs: https://code.claude.com/docs/en/hooks (SessionStart output).
 */

const { execFileSync } = require('node:child_process')
const path = require('node:path')

/** `SESSION_START_ROOT` lets the test suite point this at a fixture — production callers never set it. */
const SESSION_ROOT =
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
  process.env.SESSION_START_ROOT ||
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: not a Turborepo task — runs outside turbo.
  process.env.CLAUDE_PROJECT_DIR ||
  path.join(__dirname, '..', '..')

/** No credential or passphrase prompt: git docs, `GIT_TERMINAL_PROMPT`. */
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

/** Never throws. Non-fetch calls get 5 s, fetch 20 s: under the 30 s hook timeout. */
function run(cwd, args, timeout = 5000) {
  try {
    return {
      ok: true,
      out: execFileSync('git', args, {
        cwd,
        env: GIT_ENV,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout,
      }).trim(),
    }
  } catch {
    return { ok: false, out: '' }
  }
}

function fail(args) {
  return `Could not run git ${args.join(' ')}. Not verified: main checkout is on an up-to-date master.`
}

function check() {
  const listArgs = ['worktree', 'list', '--porcelain']
  const list = run(SESSION_ROOT, listArgs)
  // The first entry is the main checkout; the path may contain spaces.
  const first = list.out.split('\n')[0]
  if (!list.ok || !first.startsWith('worktree ')) return [fail(listArgs)]
  const main = first.slice('worktree '.length)

  const warnings = []
  // Exit 1 with no output is the documented detached-HEAD result.
  const branch = run(main, ['symbolic-ref', '--short', '-q', 'HEAD']).out
  if (branch !== 'master') {
    warnings.push(
      `Main checkout is on ${branch || 'detached HEAD'}, not master. CLAUDE.md and the guards load from it. Run: git -C "${main}" switch master`,
    )
  }

  // --no-write-fetch-head: do not overwrite FETCH_HEAD in the user's checkout.
  const fetch = run(main, ['fetch', '--no-write-fetch-head', 'origin', 'master', '--quiet'], 20000)
  if (!fetch.ok) {
    warnings.push('Could not fetch origin/master. Not verified: main checkout is up to date.')
    return warnings
  }

  if (branch === 'master') {
    const countArgs = ['rev-list', '--count', 'origin/master', '^master']
    const count = run(main, countArgs)
    const behind = Number(count.out)
    if (!count.ok || !Number.isFinite(behind)) return [...warnings, fail(countArgs)]
    if (behind > 0) {
      warnings.push(
        `master is ${behind} commits behind origin/master. Run: git -C "${main}" pull --ff-only`,
      )
    }
  }
  return warnings
}

const warnings = check()
if (warnings.length > 0) {
  const text = warnings.join('\n')
  process.stdout.write(
    JSON.stringify({
      systemMessage: text,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text },
    }),
  )
}
process.exit(0)
// Check-id: CHK-GATE-03 — Warns when the main checkout is off master
