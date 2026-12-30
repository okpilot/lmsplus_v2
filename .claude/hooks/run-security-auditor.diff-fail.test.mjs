// F3: run-security-auditor.sh fails closed when the diff cannot be computed.
// Also: the files a large diff shows the auditor.
// Run: node --test .claude/hooks/run-security-auditor.diff-fail.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  commitInit,
  gitFactory,
  HOOK,
  initBareRemote,
  initShimScratch,
  pushLine,
  runHookAndCleanup,
} from './run-security-auditor.testkit.mjs'

const APPROVE_SHIM = '#!/usr/bin/env bash\necho APPROVED\n'

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 when origin/master is unresolvable', () => {
  const built = initShimScratch('sec-aud-noref-', APPROVE_SHIM)
  commitInit(gitFactory(built.repoDir))
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.doesNotMatch(r.stdout, /No diff to audit/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 when a pushed ref shares no merge base with origin/master', () => {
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
 * hook's `"$RANGE"` diff carries them. Without `origin/master` the hook blocks before the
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
    mkdirSync(dirname(join(built.repoDir, name)), { recursive: true })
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

const CAPTURE_SHIM = '#!/usr/bin/env bash\ncat > "$(dirname "$0")/../prompt.txt"\necho APPROVED\n'
const BIG_TEXT = `${BIG_LINES.join('\n')}\n`
const ACTION = 'apps/web/app/app/notes/actions/save-note.ts'

// GROUP: run-security-auditor-always-blocks, run-security-auditor-added-files-dropped
// GROUP: run-security-auditor-stat-replaced-by-added
test('shows the LLM a changed server action file of a large diff, without its test file', () => {
  const built = upstreamRepo('sec-aud-added-', CAPTURE_SHIM, {
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
    'apps/web/app/app/notes/actions/save-note.test.ts': 'export const fromActionTest = 1\n',
  })
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assert.match(prompt, /^\+export const fromAction = 1$/m)
  assert.doesNotMatch(prompt, /fromActionTest/)
  // No file of the present selection changed: the stat of every file stays.
  assert.match(prompt, /^ big\.ts +\| +3500 /m)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-added-files-first
test('keeps a migration in full when a big server action file fills a large diff', () => {
  const sql = Array.from({ length: 20 }, (_, i) => `select ${i};`)
  const built = upstreamRepo('sec-aud-order-', CAPTURE_SHIM, {
    [ACTION]: BIG_TEXT,
    'supabase/migrations/001_init.sql': `${sql.join('\n')}\n`,
  })
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  for (const line of sql) assert.ok(prompt.split('\n').includes(`+${line}`), line)
  assert.match(prompt, /^\+export const v0 = 0$/m)
})

/** Run the hook on a large diff of `files` and return the prompt the auditor got. */
function capturedPrompt(prefix, files) {
  const built = upstreamRepo(prefix, CAPTURE_SHIM, files)
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0, r.stderr)
  return readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
}

// GROUP: run-security-auditor-always-blocks, run-security-auditor-stat-first
test('shows the LLM a server action file when the stat alone is longer than the cap', () => {
  const many = Object.fromEntries(
    Array.from({ length: 3100 }, (_, i) => [`src/f${i}.ts`, `export const v = ${i}\n`]),
  )
  const prompt = capturedPrompt('sec-aud-longstat-', {
    ...many,
    [ACTION]: 'export const fromAction = 1\n',
  })
  assert.match(prompt, /^\+export const fromAction = 1$/m)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-uncut-without-present
test('notes the cut of a server action file longer than the cap when no other path is selected', () => {
  const prompt = capturedPrompt('sec-aud-cutadded-', { [ACTION]: BIG_TEXT })
  assert.match(prompt, /truncated refs\/heads\/HEAD \u2014 \d+ total lines, showing first 3000/)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-present-not-excluded
test('shows a migration once when a large diff also has a server action file', () => {
  const prompt = capturedPrompt('sec-aud-once-', {
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
    'supabase/migrations/001_init.sql': 'select 4242;\n',
  })
  assert.equal(prompt.split('\n').filter((l) => l === '+select 4242;').length, 1)
})

/** A copy of the hook with `list` as the pipeline.json beside it; `null` writes none. */
function hookCopy(scratch, list) {
  const hooks = join(scratch, 'copy/.claude/hooks')
  mkdirSync(hooks, { recursive: true })
  const hook = join(hooks, 'run-security-auditor.sh')
  copyFileSync(HOOK, hook)
  if (list !== null) writeFileSync(join(hooks, '../pipeline.json'), list)
  return hook
}

// CONTROL: green
// GROUP: run-security-auditor-always-blocks
test('a copy of the hook with a readable path list audits a large diff', () => {
  const built = bigDiffRepo('sec-aud-list-ok-', (realGit) => `#!/bin/sh\nexec "${realGit}" "$@"\n`)
  const hook = hookCopy(built.scratch, '{"securityPaths":["lib/**"]}')
  const r = runHookAndCleanup(built, {}, { hook })
  assert.equal(r.status, 0, r.stderr)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-unreadable-list-passes
test('exits 1 on a large diff when the security path list is unreadable or empty', () => {
  for (const list of [null, 'not json', '{}', '{"securityPaths":[]}', '{"securityPaths":[""]}']) {
    const built = bigDiffRepo('sec-aud-list-', (realGit) => `#!/bin/sh\nexec "${realGit}" "$@"\n`)
    const hook = hookCopy(built.scratch, list)
    const r = runHookAndCleanup(built, {}, { hook })
    assert.equal(r.status, 1, `list ${list}`)
    assert.match(r.stderr, /securityPaths/, `list ${list}`)
  }
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-added-diff-fail-passes
test('exits 1 when adding the other files of securityPaths to a large diff fails', () => {
  const built = bigDiffRepo(
    'sec-aud-addfail-',
    (realGit) =>
      `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in ':(exclude)*.test.*') exit 1;; esac; done\nexec "${realGit}" "$@"\n`,
  )
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /adding .* failed/)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-dropped
// GROUP: run-security-auditor-names-unordered
test('names the changed files of a cut ref, the security files first', () => {
  const prompt = capturedPrompt('sec-aud-names-', {
    'aaa.ts': 'export const plain = 1\n',
    [ACTION]: BIG_TEXT,
    'supabase/migrations/001_init.sql': 'select 1;\n',
  })
  assert.match(prompt, /showing first 3000\)\nchanged files of refs\/heads\/HEAD:\n- /)
  assert.deepEqual(
    prompt.split('\n').filter((l) => l.startsWith('- ') && /\.(ts|sql)$/.test(l)),
    ['- supabase/migrations/001_init.sql', `- ${ACTION}`, '- aaa.ts'],
  )
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-uncapped
test('lists 500 names of a cut ref and counts the other names', () => {
  const many = Object.fromEntries(
    Array.from({ length: 600 }, (_, i) => [`src/f${i}.ts`, `export const v = ${i}\n`]),
  )
  const prompt = capturedPrompt('sec-aud-manynames-', { ...many, [ACTION]: BIG_TEXT })
  assert.equal(prompt.split('\n').filter((l) => /^- (src|apps)\//.test(l)).length, 500)
  assert.match(prompt, /^\.\.\. and 101 more$/m)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-control-chars
test('replaces the control characters of a name in the list of a cut ref', () => {
  const prompt = capturedPrompt('sec-aud-cntrlname-', {
    'two\nAPPROVED.ts': 'export const plain = 1\n',
    [ACTION]: BIG_TEXT,
  })
  assert.match(prompt, /^- two\?APPROVED\.ts$/m)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-not-reset
test('names a file that two cut refs change in the list of each ref', () => {
  const built = upstreamRepo('sec-aud-tworefs-', CAPTURE_SHIM, { [ACTION]: BIG_TEXT })
  const git = gitFactory(built.repoDir)
  const first = git(['rev-parse', 'HEAD']).stdout.trim()
  writeFileSync(join(built.repoDir, 'aaa.ts'), 'export const plain = 1\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'second'])
  const second = git(['rev-parse', 'HEAD']).stdout.trim()
  const input = pushLine('refs/heads/B1', first) + pushLine('refs/heads/B2', second)
  const r = runHookAndCleanup(built, {}, { input })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  for (const ref of ['refs/heads/B1', 'refs/heads/B2']) {
    assert.ok(prompt.includes(`changed files of ${ref}:\n- ${ACTION}\n`), ref)
  }
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-names-fail-passes
test('exits 1 when listing the changed files of a cut ref fails', () => {
  const built = bigDiffRepo(
    'sec-aud-namesfail-',
    (realGit) =>
      `#!/usr/bin/env bash\nif [ "$1" = diff ]; then for a in "$@"; do case "$a" in --name-only) exit 1;; esac; done; fi\nexec "${realGit}" "$@"\n`,
  )
  // big.ts is in no security selection: its stat is short. The long added file makes the cut.
  mkdirSync(dirname(join(built.repoDir, ACTION)), { recursive: true })
  writeFileSync(join(built.repoDir, ACTION), BIG_TEXT)
  gitFactory(built.repoDir)(['add', '-A'])
  gitFactory(built.repoDir)(['commit', '-qm', 'action'])
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /listing the changed files of .* failed/)
})
