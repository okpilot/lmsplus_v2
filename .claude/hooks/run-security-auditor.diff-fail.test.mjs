// F3: run-security-auditor.sh fails closed when the diff cannot be computed.
// Run: node --test .claude/hooks/run-security-auditor.diff-fail.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  commitInit,
  gitFactory,
  initBareRemote,
  initShimScratch,
  runHookAndCleanup,
} from './run-security-auditor.testkit.mjs'

const APPROVE_SHIM = '#!/usr/bin/env bash\necho APPROVED\n'

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 when the upstream ref and origin/master are both unresolvable', () => {
  const built = initShimScratch('sec-aud-noref-', APPROVE_SHIM)
  commitInit(gitFactory(built.repoDir))
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.doesNotMatch(r.stdout, /No diff to audit/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 when git diff against the remote ref fails (no merge base)', () => {
  const built = initShimScratch('sec-aud-nobase-', APPROVE_SHIM)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['checkout', '-q', '--orphan', 'unrelated'])
  git(['rm', '-rfq', '.'])
  writeFileSync(join(built.repoDir, 'other.txt'), 'x\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'unrelated'])
  git(['update-ref', 'refs/remotes/origin/master', 'HEAD'])
  git(['checkout', '-q', '-f', '-b', 'work', 'HEAD~0'])
  git(['checkout', '-q', '--orphan', 'work2'])
  git(['rm', '-rfq', '.'])
  writeFileSync(join(built.repoDir, 'work.txt'), 'y\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'work'])
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.doesNotMatch(r.stdout, /No diff to audit/)
})

// GROUP: run-security-auditor-noop-blocks
test('exits 0 when the diff succeeds and is empty', () => {
  const built = initShimScratch('sec-aud-empty-', APPROVE_SHIM)
  const { scratch, repoDir } = built
  const remoteDir = join(scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  git(['branch', '-M', 'master'])
  git(['push', '-q', '-u', 'origin', 'master'])
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0)
  assert.match(r.stdout, /No diff to audit/)
})

/**
 * A repo with a real `origin` upstream: `files` are committed on top of the pushed base, so the
 * hook's `"$REMOTE_REF"...HEAD` diff carries them. Without an upstream the hook blocks before the
 * LLM call, so every fixture whose verdict matters needs one.
 *
 * @param {string} prefix    `mkdtempSync` prefix
 * @param {string} shimBody  a full shebang script written to the shim's `claude` executable
 * @param {Record<string, string>} files  path -> content committed on top of the pushed base
 */
function upstreamRepo(prefix, shimBody, files) {
  const built = initShimScratch(prefix, shimBody)
  const remoteDir = join(built.scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  git(['branch', '-M', 'master'])
  git(['push', '-q', '-u', 'origin', 'master'])
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(built.repoDir, name), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'change'])
  return built
}

// GROUP: run-security-auditor-always-passes, run-security-auditor-stat-fail-passes
test('exits 1 when the diff stat fails', () => {
  const lines = Array.from({ length: 3500 }, (_, i) => `export const v${i} = ${i}`)
  const built = upstreamRepo('sec-aud-statfail-', APPROVE_SHIM, {
    'big.ts': `${lines.join('\n')}\n`,
  })
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  writeFileSync(
    join(built.shimDir, 'git'),
    `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in *stat*) exit 1;; esac; done\nexec "${realGit}" "$@"\n`,
  )
  chmodSync(join(built.shimDir, 'git'), 0o755)
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
})

const BIG_LINES = Array.from({ length: 3500 }, (_, i) => `export const v${i} = ${i}`)

function bigDiffRepo(prefix, gitShimBody) {
  const built = upstreamRepo(prefix, APPROVE_SHIM, { 'big.ts': `${BIG_LINES.join('\n')}\n` })
  const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
  writeFileSync(join(built.shimDir, 'git'), gitShimBody(realGit))
  chmodSync(join(built.shimDir, 'git'), 0o755)
  return built
}

// GROUP: run-security-auditor-always-passes, run-security-auditor-filter-fail-passes
test('exits 1 and names the filter when filtering a large diff to security-sensitive files fails', () => {
  const built = bigDiffRepo(
    'sec-aud-filterfail-',
    (realGit) =>
      `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in *.env*) exit 1;; esac; done\nexec "${realGit}" "$@"\n`,
  )
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /filtering .* failed/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-empty-stat-passes
test('exits 1 when a large diff has no security-sensitive file and its stat is empty', () => {
  const built = bigDiffRepo(
    'sec-aud-emptystat-',
    (realGit) =>
      `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in --stat) exit 0;; esac; done\nexec "${realGit}" "$@"\n`,
  )
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /nothing to audit/)
})
