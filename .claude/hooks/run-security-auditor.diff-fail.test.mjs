// F3: run-security-auditor.sh fails closed when the diff cannot be computed.
// Also: the files a large diff shows the auditor.
// Run: node --test .claude/hooks/run-security-auditor.diff-fail.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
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
    (realGit) => `#!/usr/bin/env bash
# The read of the test file names passes: this case is about the filter.
[[ " $* " == *" --no-color "* && " $* " == *" --name-only "* ]] && exec "${realGit}" "$@"
for a in "$@"; do case "$a" in *.env*) exit 1;; esac; done
exec "${realGit}" "$@"
`,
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
// GROUP: run-security-auditor-stat-replaced-by-added, run-security-auditor-added-spec-inherited
// GROUP: run-security-auditor-added-tests-kept
test('shows the LLM a changed server action file of a large diff, without its test file', () => {
  const built = upstreamRepo('sec-aud-added-', CAPTURE_SHIM, {
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
    'apps/web/app/app/notes/actions/save-note.test.ts': 'export const fromActionTest = 1\n',
  })
  // An ADDED_SPEC of the caller's environment selects no file.
  const r = runHookAndCleanup(built, { ADDED_SPEC: 'big.ts' })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assert.match(prompt, /^\+export const fromAction = 1$/m)
  assert.doesNotMatch(prompt, /fromActionTest/)
  // No file of the present selection changed: the stat of every file stays.
  assert.match(prompt, /^ big\.ts +\| +3500 /m)
  assert.doesNotMatch(prompt, /^\+export const v0 = 0$/m)
})

/** Each of `lines` is a whole line of `prompt`, shown once, in this order. */
function assertInOrder(prompt, lines) {
  const all = prompt.split('\n')
  for (const line of lines) assert.equal(all.filter((l) => l === line).length, 1, line)
  const at = lines.map((line) => all.indexOf(line))
  assert.deepEqual(
    at,
    at.toSorted((a, b) => a - b),
    lines.join(' | '),
  )
}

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

/** The first line that the auditor gets for the pushed ref `refs/heads/HEAD`. */
function lineAfterRefHeader(prompt) {
  const all = prompt.split('\n')
  return all[all.findIndex((l) => l.startsWith('# ref refs/heads/HEAD ')) + 1]
}

// One changed test file of each kind, in a folder of the present selection that sorts before
// the production file of that selection. The last one is in a top folder with a leading `:`.
const TEST_FILES = [
  'a/auth/x.test.tsx',
  'a/auth/x.spec.ts',
  'a/auth/x.testkit.mjs',
  'a/auth/x.mutations.json',
  ':a/auth/x.test.ts',
]
// Production files of the present selection with a name like a test file.
const LOOK_ALIKES = [
  'db/migrations/x.test.ts.sql',
  'db/migrations/x.mutations.json.sql',
  'a/auth/y.test.ts/notes.ts',
]

// GROUP: run-security-auditor-always-blocks, run-security-auditor-tests-first
// GROUP: run-security-auditor-tests-dropped, run-security-auditor-test-glob-test
// GROUP: run-security-auditor-test-glob-spec, run-security-auditor-test-glob-testkit
// GROUP: run-security-auditor-test-glob-mutations, run-security-auditor-test-name-unanchored
// GROUP: run-security-auditor-tests-not-literal, run-security-auditor-test-name-unanchored-mutations
test('shows every kind of test file, and no look-alike name, after the production files', () => {
  const prompt = capturedPrompt('sec-aud-testsorder-', {
    ...Object.fromEntries([...TEST_FILES, ...LOOK_ALIKES].map((p) => [p, `marker ${p}\n`])),
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
  })
  for (const production of LOOK_ALIKES) {
    for (const testFile of TEST_FILES) {
      assertInOrder(prompt, [
        `+marker ${production}`,
        '+export const fromAction = 1',
        `+marker ${testFile}`,
      ])
    }
  }
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-tests-not-reset
// GROUP: run-security-auditor-tests-text-not-reset, run-security-auditor-part-spec-not-reset
// GROUP: run-security-auditor-tests-read-without-name
test('keeps the test files of one pushed ref out of the part of the next ref', () => {
  const built = upstreamRepo('sec-aud-testsrefs-', CAPTURE_SHIM, {
    'a/auth/x.test.ts': 'marker first test\n',
    'big.ts': BIG_TEXT,
  })
  const git = gitFactory(built.repoDir)
  const first = git(['rev-parse', 'HEAD']).stdout.trim()
  // The second ref has a folder with the name of the test file of the first ref.
  git(['checkout', '-q', '-b', 'second', 'origin/master'])
  for (const [name, content] of Object.entries({
    'a/auth/x.test.ts/notes.ts': 'marker second folder\n',
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
  })) {
    mkdirSync(dirname(join(built.repoDir, name)), { recursive: true })
    writeFileSync(join(built.repoDir, name), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'second'])
  const second = git(['rev-parse', 'HEAD']).stdout.trim()
  const input = pushLine('refs/heads/B1', first) + pushLine('refs/heads/B2', second)
  const r = runHookAndCleanup(built, {}, { input })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assertInOrder(prompt, [
    '+marker first test',
    '+marker second folder',
    '+export const fromAction = 1',
  ])
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-tests-not-excluded
test('cuts a big test file and keeps the production files of a large diff whole', () => {
  const proxy = Array.from({ length: 20 }, (_, i) => `select ${i};`)
  const prompt = capturedPrompt('sec-aud-bigtest-', {
    'a/auth/x.test.ts': BIG_TEXT,
    'a/proxy.ts': `${proxy.join('\n')}\n`,
    [ACTION]: 'export const fromAction = 1\n',
  })
  const lines = prompt.split('\n')
  for (const line of proxy) assert.ok(lines.includes(`+${line}`), line)
  assert.match(prompt, /^\+export const fromAction = 1$/m)
  assert.match(prompt, /^\+export const v0 = 0$/m)
  assert.doesNotMatch(prompt, /^\+export const v3499 = 3499$/m)
  assert.match(prompt, /truncated refs\/heads\/HEAD \u2014 \d+ total lines, showing first 3000/)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-tests-cut-as-stat
// GROUP: run-security-auditor-added-leading-blank, run-security-auditor-tests-leading-blank
test('shows the other security files, then the test file, and no stat when a selected file is a test', () => {
  const prompt = capturedPrompt('sec-aud-teststat-', {
    'a/auth/x.test.ts': 'marker test\n',
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
  })
  assertInOrder(prompt, ['+export const fromAction = 1', '+marker test'])
  assert.doesNotMatch(prompt, /^ big\.ts +\|/m)
  assert.match(lineAfterRefHeader(prompt), /^diff --git /)
  // The cut of a long test file drops test code, so its note does not name the stat alone.
  const cut = capturedPrompt('sec-aud-testcut-', { 'a/auth/x.test.ts': BIG_TEXT })
  assert.match(cut, /truncated refs\/heads\/HEAD \u2014 \d+ total lines, showing first 3000/)
  assert.match(lineAfterRefHeader(cut), /^diff --git /)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-test-names-renamed
test('shows the removed lines of a renamed test file after the production files', () => {
  const lines = Array.from({ length: 10 }, (_, i) => `marker kept ${i}`)
  // The old file is on origin/master; the pushed branch moves it and changes one line.
  const built = upstreamRepo('sec-aud-testmove-', CAPTURE_SHIM, {
    'a/auth/old.test.ts': `${[...lines, 'marker old line'].join('\n')}\n`,
  })
  const git = gitFactory(built.repoDir)
  git(['push', '-q', 'origin', 'master'])
  git(['mv', 'a/auth/old.test.ts', 'a/auth/new.test.ts'])
  writeFileSync(
    join(built.repoDir, 'a/auth/new.test.ts'),
    `${[...lines, 'marker new line'].join('\n')}\n`,
  )
  writeFileSync(join(built.repoDir, 'a/proxy.ts'), 'marker proxy\n')
  writeFileSync(join(built.repoDir, 'big.ts'), BIG_TEXT)
  git(['add', '-A'])
  git(['commit', '-qm', 'move'])
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assertInOrder(prompt, ['+marker proxy', '-marker old line'])
})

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
// GROUP: run-security-auditor-cut-one-short, run-security-auditor-cut-at-share
// GROUP: run-security-auditor-empty-added-appended
test('notes the cut of a server action file longer than the cap when no other path is selected', () => {
  const prompt = capturedPrompt('sec-aud-cutadded-', { [ACTION]: BIG_TEXT })
  assert.match(prompt, /truncated refs\/heads\/HEAD \u2014 \d+ total lines, showing first 3000/)
  // Line 3000 of the part is the last one shown: six header lines, then v0 to v2993.
  assert.match(prompt, /^\+export const v2993 = 2993$/m)
  assert.doesNotMatch(prompt, /^\+export const v2994 = 2994$/m)
  // A part of exactly 3000 lines is not cut.
  const whole = capturedPrompt('sec-aud-exactcap-', {
    'supabase/migrations/001_init.sql': `${BIG_LINES.slice(0, 2994).join('\n')}\n`,
  })
  assert.doesNotMatch(whole, /truncated|changed files of/)
})

// Each path matches one glob of PRESENT_PATHS and no glob of securityPaths.
const ONE_PER_GLOB = [
  'cfg/prod.env',
  'db/migrations/note.txt',
  'a/admin.ts',
  'a/auth/x.ts',
  'a/middleware.ts',
  'a/proxy.ts',
  'a/actions.ts',
  'a/route.ts',
  'a/server.ts',
  'a/my-schema.ts',
  'a/my-security.ts',
  'a/next.config.ts',
  'a/query.sql',
  'a/fsrs.ts',
]

// GROUP: run-security-auditor-always-blocks, run-security-auditor-present-not-excluded
// GROUP: run-security-auditor-glob-env, run-security-auditor-glob-migrations
// GROUP: run-security-auditor-glob-admin, run-security-auditor-glob-auth
// GROUP: run-security-auditor-glob-middleware, run-security-auditor-glob-proxy
// GROUP: run-security-auditor-glob-actions, run-security-auditor-glob-route
// GROUP: run-security-auditor-glob-server, run-security-auditor-glob-schema
// GROUP: run-security-auditor-glob-security, run-security-auditor-glob-next-config
// GROUP: run-security-auditor-glob-sql, run-security-auditor-glob-fsrs
test('shows a migration once when a large diff also has a server action file', () => {
  const prompt = capturedPrompt('sec-aud-once-', {
    ...Object.fromEntries(ONE_PER_GLOB.map((p) => [p, `marker ${p}\n`])),
    'big.ts': BIG_TEXT,
    [ACTION]: 'export const fromAction = 1\n',
    'supabase/migrations/001_init.sql': 'select 4242;\n',
  })
  assert.equal(prompt.split('\n').filter((l) => l === '+select 4242;').length, 1)
  for (const p of ONE_PER_GLOB) assert.ok(prompt.split('\n').includes(`+marker ${p}`), p)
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
// GROUP: run-security-auditor-always-blocks, run-security-auditor-path-list-trimmed
// GROUP: run-security-auditor-path-list-unescaped, run-security-auditor-path-list-not-glob
test('a copy of the hook with a readable path list audits a large diff', () => {
  // A leading space, a backslash escape, and a `**/` that matches no directory.
  const list = [' pad/**', 'q\\[1]/**', 'lib/**/zz.ts']
  const files = [' pad/x.ts', 'q[1]/y.ts', 'lib/zz.ts']
  // The extra marker file is the one that `q[1]` without its backslash selects.
  const built = upstreamRepo('sec-aud-list-ok-', CAPTURE_SHIM, {
    ...Object.fromEntries([...files, 'q1/z.ts'].map((p) => [p, `marker ${p}\n`])),
    'big.ts': BIG_TEXT,
  })
  const hook = hookCopy(built.scratch, JSON.stringify({ securityPaths: list }))
  const r = runHookAndCleanup(built, {}, { hook })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  for (const p of files) assert.ok(prompt.split('\n').includes(`+marker ${p}`), p)
  assert.doesNotMatch(prompt, /^\+marker q1\/z\.ts$/m)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-unreadable-list-passes
// GROUP: run-security-auditor-list-entries-unchecked, run-security-auditor-list-entry-type
// GROUP: run-security-auditor-list-exit-zero, run-security-auditor-list-status-ignored
test('exits 1 on a large diff when the security path list is unreadable or empty', () => {
  const lists = [null, 'not json', '{}', '{"securityPaths":[]}', '{"securityPaths":[""]}']
  // One empty entry, or one that is no string, beside a good one.
  const entries = ['{"securityPaths":["lib/**",""]}', '{"securityPaths":["lib/**",5]}']
  for (const list of [...lists, ...entries]) {
    const built = bigDiffRepo('sec-aud-list-', (realGit) => `#!/bin/sh\nexec "${realGit}" "$@"\n`)
    const hook = hookCopy(built.scratch, list)
    const r = runHookAndCleanup(built, {}, { hook })
    assert.equal(r.status, 1, `list ${list}`)
    // An empty list is read without an error: the reader exits 0.
    const status = list === '{"securityPaths":[]}' ? 0 : 1
    assert.match(r.stderr, new RegExp(`securityPaths .*\\(exit ${status}\\)`), `list ${list}`)
  }
  // A reader that prints a path and then fails.
  const built = bigDiffRepo('sec-aud-list-rc-', (realGit) => `#!/bin/sh\nexec "${realGit}" "$@"\n`)
  writeFileSync(join(built.shimDir, 'node'), '#!/bin/sh\necho lib\nexit 1\n')
  chmodSync(join(built.shimDir, 'node'), 0o755)
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /securityPaths/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-added-diff-fail-passes
test('exits 1 when adding the other files of securityPaths to a large diff fails', () => {
  const built = bigDiffRepo(
    'sec-aud-addfail-',
    (realGit) =>
      `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in ':(glob)'*) exit 1;; esac; done\nexec "${realGit}" "$@"\n`,
  )
  const r = runHookAndCleanup(built)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /adding .* failed/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-tests-diff-fail-passes
// GROUP: run-security-auditor-test-names-fail-passes
test('exits 1 and says which read of the test files of a large diff failed', () => {
  const reads = [
    // The read of the names.
    [
      '[[ " $* " == *" --no-color "* && " $* " == *" --name-only "* ]] && exit 1',
      /listing the test files of '.+' failed/,
    ],
    // The read of the text: only it selects a file by its literal name.
    [
      `for a in "$@"; do case "$a" in ':(literal)'*) exit 1;; esac; done`,
      /adding the test files of '.+' failed/,
    ],
  ]
  for (const [fail, message] of reads) {
    const built = upstreamRepo('sec-aud-testsfail-', APPROVE_SHIM, {
      'a/auth/x.test.ts': 'marker test\n',
      'big.ts': BIG_TEXT,
    })
    const realGit = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    writeFileSync(
      join(built.shimDir, 'git'),
      `#!/usr/bin/env bash\n${fail}\nexec "${realGit}" "$@"\n`,
    )
    chmodSync(join(built.shimDir, 'git'), 0o755)
    const r = runHookAndCleanup(built)
    assert.equal(r.status, 1, String(message))
    assert.match(r.stderr, message)
  }
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-dropped
// GROUP: run-security-auditor-names-unordered, run-security-auditor-names-renamed
// GROUP: run-security-auditor-names-renamed-present, run-security-auditor-names-renamed-added
// GROUP: run-security-auditor-names-file-left
test('names the changed files of a cut ref, the security files first', () => {
  // The three old files are on origin/master; the pushed branch moves them.
  const built = upstreamRepo('sec-aud-names-', CAPTURE_SHIM, {
    'old-name.ts': 'export const moved = 1\n',
    'supabase/migrations/002_old.sql': 'select 2;\n',
    'apps/web/app/app/notes/actions/old-note.ts': 'export const old = 1\n',
  })
  const git = gitFactory(built.repoDir)
  git(['push', '-q', 'origin', 'master'])
  git(['mv', 'old-name.ts', 'new-name.ts'])
  git(['mv', 'supabase/migrations/002_old.sql', 'supabase/migrations/002_new.sql'])
  const notes = 'apps/web/app/app/notes/actions'
  git(['mv', `${notes}/old-note.ts`, `${notes}/new-note.ts`])
  writeFileSync(join(built.repoDir, 'aaa.ts'), 'export const plain = 1\n')
  for (const [name, content] of [
    [ACTION, BIG_TEXT],
    ['supabase/migrations/001_init.sql', 'select 1;\n'],
  ]) {
    mkdirSync(dirname(join(built.repoDir, name)), { recursive: true })
    writeFileSync(join(built.repoDir, name), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'move'])
  const tmpRoot = mkdtempSync(join(tmpdir(), 'sec-aud-names-tmp-'))
  const r = runHookAndCleanup(built, { TMPDIR: tmpRoot })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(readdirSync(tmpRoot), [], 'temp files left')
  rmSync(tmpRoot, { recursive: true, force: true })
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assert.match(prompt, /showing first 3000\)\nchanged files of refs\/heads\/HEAD:\n- /)
  assert.deepEqual(
    prompt.split('\n').filter((l) => l.startsWith('- ') && /\.(ts|sql)$/.test(l)),
    [
      '- supabase/migrations/001_init.sql',
      '- supabase/migrations/002_new.sql',
      '- supabase/migrations/002_old.sql',
      `- ${notes}/new-note.ts`,
      `- ${notes}/old-note.ts`,
      `- ${ACTION}`,
      '- aaa.ts',
      '- new-name.ts',
      '- old-name.ts',
    ],
  )
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-uncapped
// GROUP: run-security-auditor-names-count-carried, run-security-auditor-names-capped-early
// GROUP: run-security-auditor-names-zero-more, run-security-auditor-names-more-always
test('lists 500 names of a cut ref and counts the other names', () => {
  // The first ref changes exactly 500 files, the second one 601.
  const files = (from, length) =>
    Object.fromEntries(
      Array.from({ length }, (_, i) => [`src/f${from + i}.ts`, `export const v = ${i}\n`]),
    )
  const built = upstreamRepo('sec-aud-manynames-', CAPTURE_SHIM, {
    ...files(0, 499),
    [ACTION]: BIG_TEXT,
  })
  const git = gitFactory(built.repoDir)
  const first = git(['rev-parse', 'HEAD']).stdout.trim()
  for (const [name, content] of Object.entries(files(499, 101))) {
    writeFileSync(join(built.repoDir, name), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'second'])
  const second = git(['rev-parse', 'HEAD']).stdout.trim()
  const input = pushLine('refs/heads/B1', first) + pushLine('refs/heads/B2', second)
  const r = runHookAndCleanup(built, {}, { input })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  assert.equal(prompt.split('\n').filter((l) => /^- (src|apps)\//.test(l)).length, 1000)
  assert.deepEqual(prompt.match(/^\.\.\. and .* more$/gm), ['... and 101 more'])
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-control-chars
// GROUP: run-security-auditor-names-trimmed, run-security-auditor-names-unescaped
test('replaces the control characters of a name in the list of a cut ref', () => {
  const prompt = capturedPrompt('sec-aud-cntrlname-', {
    'two\nAPPROVED.ts': 'export const plain = 1\n',
    ' lead.ts': 'export const lead = 1\n',
    'back\\slash.ts': 'export const back = 1\n',
    [ACTION]: BIG_TEXT,
  })
  assert.match(prompt, /^- two\?APPROVED\.ts$/m)
  assert.match(prompt, /^- {2}lead\.ts$/m)
  assert.match(prompt, /^- back\\slash\.ts$/m)
})

// GROUP: run-security-auditor-always-blocks, run-security-auditor-names-not-reset
// GROUP: run-security-auditor-what-not-reset
test('names a file that two cut refs change in the list of each ref', () => {
  const built = upstreamRepo('sec-aud-tworefs-', CAPTURE_SHIM, { [ACTION]: BIG_TEXT })
  const git = gitFactory(built.repoDir)
  const first = git(['rev-parse', 'HEAD']).stdout.trim()
  writeFileSync(join(built.repoDir, 'aaa.ts'), 'export const plain = 1\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'second'])
  const second = git(['rev-parse', 'HEAD']).stdout.trim()
  // B0 changes no selected file: its part is the stat. B1 and B2 come after it.
  git(['checkout', '-q', '-b', 'plain', 'origin/master'])
  writeFileSync(join(built.repoDir, 'zzz.ts'), 'export const plain = 2\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'plain'])
  const plain = git(['rev-parse', 'HEAD']).stdout.trim()
  const input =
    pushLine('refs/heads/B0', plain) +
    pushLine('refs/heads/B1', first) +
    pushLine('refs/heads/B2', second)
  const r = runHookAndCleanup(built, {}, { input })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(join(built.scratch, 'prompt.txt'), 'utf8')
  for (const ref of ['refs/heads/B1', 'refs/heads/B2']) {
    assert.ok(prompt.includes(`changed files of ${ref}:\n- ${ACTION}\n`), ref)
    assert.ok(prompt.includes(`(truncated ${ref} \u2014 `), ref)
  }
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-names-fail-passes
// GROUP: run-security-auditor-names-first-fail-masked, run-security-auditor-names-second-fail-masked
test('exits 1 when listing the changed files of a cut ref fails', () => {
  // Each name listing fails alone: the argument that only that call has.
  for (const only of ['*.env*', ':(exclude)*.test.*', 'no pathspec']) {
    const built = bigDiffRepo(
      'sec-aud-namesfail-',
      (realGit) => `#!/usr/bin/env bash
if [ "$1" = diff ] && [[ " $* " == *" --name-only "* && " $* " != *" --no-color "* ]]; then
  last=1
  for a in "$@"; do [ "$a" = '${only}' ] && exit 1; [ "$a" = -- ] && last=0; done
  [ '${only}' = 'no pathspec' ] && [ $last = 1 ] && exit 1
fi
exec "${realGit}" "$@"
`,
    )
    // big.ts is in no security selection: its stat is short. The long added file makes the cut.
    mkdirSync(dirname(join(built.repoDir, ACTION)), { recursive: true })
    writeFileSync(join(built.repoDir, ACTION), BIG_TEXT)
    gitFactory(built.repoDir)(['add', '-A'])
    gitFactory(built.repoDir)(['commit', '-qm', 'action'])
    const r = runHookAndCleanup(built)
    assert.equal(r.status, 1, only)
    assert.match(r.stderr, /listing the changed files of .* failed/, only)
  }
})
