#!/usr/bin/env node
/**
 * SessionStart hook (#2243). Warns when the main checkout is not on `master`, or `master` is
 * behind `origin/master`. CLAUDE.md and the guards load from the main checkout, so a lab branch
 * there silently changes the rules. SessionStart cannot block: always exits 0. Silent when clean.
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

function git(cwd, args, timeout) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', timeout }).trim()
}

function check() {
  const warnings = []
  let main
  try {
    const common = git(SESSION_ROOT, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    main = path.dirname(common)
  } catch {
    return [
      'Could not locate the main checkout (git rev-parse failed). Not verified: main checkout is on master.',
    ]
  }

  let branch = ''
  try {
    branch = git(main, ['symbolic-ref', '--short', '-q', 'HEAD'])
  } catch {
    // detached HEAD: symbolic-ref exits 1 with empty output
  }
  const onMaster = branch === 'master'
  if (branch !== 'master') {
    warnings.push(
      `Main checkout is on ${branch || 'detached HEAD'}, not master. CLAUDE.md and the guards load from it. Run: git -C "${main}" switch master`,
    )
  }

  try {
    git(main, ['fetch', 'origin', 'master', '--quiet'], 20000)
  } catch {
    warnings.push('Could not fetch origin/master. Not verified: main checkout is up to date.')
    return warnings
  }

  if (onMaster) {
    try {
      const behind = Number(git(main, ['rev-list', '--count', 'master..origin/master']))
      if (behind > 0) {
        warnings.push(
          `master is ${behind} commits behind origin/master. Run: git -C "${main}" pull --ff-only`,
        )
      }
    } catch {
      warnings.push(
        'Could not run git rev-list master..origin/master. Not verified: main checkout is up to date.',
      )
    }
  }
  return warnings
}

try {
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
} catch (err) {
  const text = `session-start-checkout.js failed: ${err.message}. Not verified: main checkout is on master.`
  process.stdout.write(
    JSON.stringify({
      systemMessage: text,
      hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text },
    }),
  )
}
process.exit(0)
