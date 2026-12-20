// #2256: the pre-push auditor's `claude --print` call is locked to Read, Grep and Glob.
// Run: node --test .claude/hooks/run-security-auditor.tools.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  commitInit,
  gitFactory,
  initBareRemote,
  initShimScratch,
  masterBase,
  pushLine,
  runHookAndCleanup,
} from './run-security-auditor.testkit.mjs'

const argvShim = (argvFile) =>
  `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "${argvFile}"\ncat > /dev/null\nprintf '## Security Audit Findings\\n\\n--- VERDICT ---\\nAPPROVED\\n'\n`

/** Run the hook on a one-file branch; returns the argv the `claude` shim received, one entry per line. */
function claudeArgv(prefix) {
  const built = initShimScratch(prefix, '')
  const argvFile = join(built.scratch, 'prompt.txt')
  writeFileSync(join(built.shimDir, 'claude'), argvShim(argvFile), { mode: 0o755 })
  const remoteDir = join(built.scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  masterBase(git)
  git(['checkout', '-q', '-B', 'B', 'master'])
  writeFileSync(join(built.repoDir, 'a.txt'), 'benign text\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'branch'])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  const lines = readFileSync(argvFile, 'utf8').split('\n').filter(Boolean)
  assert.notEqual(lines.length, 0, 'the hook never reached the claude CLI')
  return lines
}

const flagValues = (lines, flag) => lines.flatMap((l, i) => (l === flag ? [lines[i + 1]] : []))

// GROUP: run-security-auditor-restricted-dropped
// MUTATION: dropping --restricted lets settings files widen the auditor and bypassPermissions through
test('passes --restricted exactly once to the claude CLI', () => {
  const lines = claudeArgv('sec-aud-t1-')
  assert.deepEqual(
    lines.filter((l) => l === '--restricted'),
    ['--restricted'],
  )
})

// GROUP: run-security-auditor-strict-mcp-config-dropped
// MUTATION: dropping --strict-mcp-config loads MCP servers from .mcp.json, user config and plugins
test('passes --strict-mcp-config exactly once to the claude CLI', () => {
  const lines = claudeArgv('sec-aud-t2-')
  assert.deepEqual(
    lines.filter((l) => l === '--strict-mcp-config'),
    ['--strict-mcp-config'],
  )
})

// GROUP: run-security-auditor-tools-widened
// MUTATION: adding Bash to the --tools list gives the auditor a shell
test('passes exactly one --tools with the value Read,Grep,Glob to the claude CLI', () => {
  const lines = claudeArgv('sec-aud-t3-')
  assert.deepEqual(flagValues(lines, '--tools'), ['Read,Grep,Glob'])
})

// GROUP: run-security-auditor-bypass-mode-added
// MUTATION: adding --permission-mode bypassPermissions to the call widens what the auditor may do
test('passes no --allowedTools, --dangerously-skip-permissions, --permission-mode or --settings to the claude CLI', () => {
  const lines = claudeArgv('sec-aud-t4-')
  assert.equal(lines.includes('--model'), true)
  for (const flag of [
    '--allowedTools',
    '--dangerously-skip-permissions',
    '--permission-mode',
    '--settings',
  ]) {
    assert.equal(lines.includes(flag), false, `${flag} must not be passed`)
  }
})
