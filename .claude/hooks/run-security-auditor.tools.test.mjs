// #2256: the pre-push auditor's `claude --print` call is locked to Read, Grep and Glob.
// Run: node --test .claude/hooks/run-security-auditor.tools.test.mjs
import './git-env.testkit.mjs'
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
  `#!/usr/bin/env bash\nprintf '%s\\0' "$@" > "${argvFile}"\ncat > /dev/null\nprintf '## Security Audit Findings\\n\\n--- VERDICT ---\\nAPPROVED\\n'\n`

/** Run the hook on a one-file branch; returns the argv the `claude` shim received, one entry per NUL-separated token. */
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
  const argv = readFileSync(argvFile, 'utf8').split('\0')
  argv.pop()
  assert.notEqual(argv.length, 0, 'the hook never reached the claude CLI')
  return argv
}

// GROUP: run-security-auditor-restricted-dropped, run-security-auditor-strict-mcp-config-dropped, run-security-auditor-tools-widened, run-security-auditor-bypass-mode-added, run-security-auditor-tools-extra-token, run-security-auditor-add-dir-added
// MUTATION: any added, dropped, reordered or changed token in the claude call (a dropped --restricted or --strict-mcp-config, a widened --tools list, a token after --tools, --permission-mode, --add-dir, an =-form flag) widens what the auditor may do.
test('passes exactly the locked argument list to the claude CLI', () => {
  assert.deepEqual(claudeArgv('sec-aud-t1-'), [
    '--print',
    '--model',
    'sonnet',
    '--restricted',
    '--strict-mcp-config',
    '--tools',
    'Read,Grep,Glob',
    '--no-session-persistence',
  ])
})
