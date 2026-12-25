// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
// #1902/#1918: run-security-auditor.sh audits the WHOLE branch of every ref git pushes
// (git's pre-push stdin), fail-closed. Run: node --test .claude/hooks/run-security-auditor.refs.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path, { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  commitInit,
  gitFactory,
  HOOK,
  initBareRemote,
  initShimScratch,
  masterBase,
  pushLine,
  runHookAndCleanup,
  TIMEOUT_MS,
  ZERO_SHA,
} from './run-security-auditor.testkit.mjs'
import { assertUsable } from './spawn.testkit.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const VERDICT_BLOCKED = '--- VERDICT ---\\nBLOCKED: simulated finding.'
const VERDICT_APPROVED = '--- VERDICT ---\\nAPPROVED'

/** A `claude` shim that records its args + stdin into `capture`, then prints `verdict`. */
const capturingShim = (capture, verdict = VERDICT_APPROVED) =>
  `#!/usr/bin/env bash\n{ printf '%s\\n' "$@"; cat; } > "${capture}" 2>/dev/null\nprintf '## Security Audit Findings\\n\\n${verdict}\\n'\n`

/**
 * Repo with `origin` (bare), `master` pushed, and `feature` checked out. `capture` exists only
 * once the claude shim has run.
 */
function refsRepo(prefix, verdict) {
  const built = initShimScratch(prefix, '')
  const capture = join(built.scratch, 'prompt.txt')
  writeFileSync(join(built.shimDir, 'claude'), capturingShim(capture, verdict))
  const remoteDir = join(built.scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  masterBase(git)
  return { built, git, capture, repoDir: built.repoDir, remoteDir }
}

/** Create `branch` off master with `file` committed; returns its sha. HEAD ends on `back`. */
function commitOn(git, repoDir, branch, file, content, back = 'master') {
  git(['checkout', '-q', '-B', branch, 'master'])
  mkdirSync(path.dirname(join(repoDir, file)), { recursive: true })
  writeFileSync(join(repoDir, file), content)
  git(['add', '-A'])
  git(['commit', '-qm', `add ${file}`])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  git(['checkout', '-q', back])
  return sha
}

const realGit = () => spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()

// GROUP: run-security-auditor-base-is-remote-sha
test('audits the pushed branch even when HEAD is a different, clean branch', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r1-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'leak-b.ts', 'const k = "AKIAIOSFODNN7EXAMPLE"\n')
  git(['checkout', '-q', '-b', 'A', 'master'])
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /No diff to audit/)
  assert.match(readFileSync(capture, 'utf8'), /leak-b\.ts/)
})

// GROUP: run-security-auditor-always-passes
test('exits 1 when the auditor blocks a pushed branch that is not HEAD', () => {
  const { built, git, repoDir } = refsRepo('sec-aud-r1b-', VERDICT_BLOCKED)
  const sha = commitOn(git, repoDir, 'B', 'leak-b.ts', 'const k = "AKIAIOSFODNN7EXAMPLE"\n')
  git(['checkout', '-q', '-b', 'A', 'master'])
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 1)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-base-is-remote-sha
test('audits the commits of an earlier push when the second push line names the first as remote sha', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r2-', VERDICT_APPROVED)
  const c1 = commitOn(git, repoDir, 'B', 'first-push.ts', 'export const a = 1\n', 'B')
  writeFileSync(join(repoDir, 'second-push.ts'), 'export const b = 2\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'second'])
  const c2 = git(['rev-parse', 'HEAD']).stdout.trim()
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B', c2, 'refs/heads/B', c1) },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.match(prompt, /first-push\.ts/)
  assert.match(prompt, /second-push\.ts/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-delete-audited
test('exits 0 without calling the auditor for a deletion-only push', () => {
  const { built, capture } = refsRepo('sec-aud-r3-', VERDICT_BLOCKED)
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('(delete)', ZERO_SHA, 'refs/heads/B', 'b'.repeat(40)) },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.match(`${r.stdout}${r.stderr}`, /deletion/i)
  assert.equal(existsSync(capture), false)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-delete-audited
test('audits only the non-delete ref of a mixed delete and update push', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r3b-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'real-ref.ts', 'export const r = 1\n')
  const r = runHookAndCleanup(
    built,
    {},
    {
      input:
        pushLine('(delete)', ZERO_SHA, 'refs/heads/gone', 'c'.repeat(40)) +
        pushLine('refs/heads/B', sha),
    },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.match(prompt, /real-ref\.ts/)
  assert.doesNotMatch(prompt, /refs\/heads\/gone/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-empty-stdin-blocks
test('exits 0 with "no refs" and never calls the auditor on empty stdin', () => {
  const { built, capture } = refsRepo('sec-aud-r4-', VERDICT_BLOCKED)
  const r = runHookAndCleanup(built, {}, { input: '' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(`${r.stdout}${r.stderr}`, /no refs/i)
  assert.equal(existsSync(capture), false)
})

const SHA = 'a'.repeat(40)
for (const [name, line] of [
  ['3 fields', `refs/heads/B ${SHA} refs/heads/B\n`],
  ['non-hex sha', `refs/heads/B ${'z'.repeat(40)} refs/heads/B ${ZERO_SHA}\n`],
  ['5 fields', `refs/heads/B ${SHA} refs/heads/B ${ZERO_SHA} extra\n`],
  ['a lone token', 'garbage\n'],
]) {
  // GROUP: run-security-auditor-always-passes, run-security-auditor-unparseable-passes
  test(`exits 1 without calling the auditor on an unparseable stdin line (${name})`, () => {
    const { built, capture } = refsRepo('sec-aud-r5-', VERDICT_APPROVED)
    const r = runHookAndCleanup(built, {}, { input: line })
    assert.equal(r.status, 1)
    assert.equal(existsSync(capture), false)
  })
}

/** Assert the fail-closed scope failure: exit 1, "push scope", never "No diff to audit". */
function assertScopeFail(r, capture) {
  assert.equal(r.status, 1)
  assert.match(r.stderr, /push scope/)
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /No diff to audit/)
  assert.equal(existsSync(capture), false)
}

// GROUP: run-security-auditor-always-passes, run-security-auditor-mergebase-fail-passes
test('exits 1 with "push scope" when git diff fails', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r6a-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'x.ts', 'export const x = 1\n')
  writeFileSync(
    join(built.shimDir, 'git'),
    `#!/usr/bin/env bash\nd=0; s=0\nfor a in "$@"; do [ "$a" = diff ] && d=1; case "$a" in *${sha}*) s=1;; esac; done\n[ $d = 1 ] && [ $s = 1 ] && exit 1\nexec "${realGit()}" "$@"\n`,
  )
  chmodSync(join(built.shimDir, 'git'), 0o755)
  assertScopeFail(runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) }), capture)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-mergebase-fail-passes
test('exits 1 with "push scope" when the pushed ref shares no merge base with origin/master', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r6b-', VERDICT_APPROVED)
  git(['checkout', '-q', '--orphan', 'orphan'])
  git(['rm', '-rfq', '.'])
  writeFileSync(join(repoDir, 'orphan.txt'), 'x\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'orphan'])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  git(['checkout', '-q', '-f', 'master'])
  assertScopeFail(
    runHookAndCleanup(built, {}, { input: pushLine('refs/heads/orphan', sha) }),
    capture,
  )
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 with "push scope" when origin/master is absent', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r6c-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'x.ts', 'export const x = 1\n')
  git(['update-ref', '-d', 'refs/remotes/origin/master'])
  assertScopeFail(runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) }), capture)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-upstream-diff-fail-passes
test('exits 1 with "push scope" when the pushed sha is not a commit', () => {
  const { built, capture } = refsRepo('sec-aud-r6d-', VERDICT_APPROVED)
  assertScopeFail(
    runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', 'd'.repeat(40)) }),
    capture,
  )
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-ref-lines-ignored
test('audits both shas of a two-ref push under their own headers', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r7a-', VERDICT_APPROVED)
  const s1 = commitOn(git, repoDir, 'B1', 'one.ts', 'export const one = 1\n')
  const s2 = commitOn(git, repoDir, 'B2', 'two.ts', 'export const two = 2\n')
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B1', s1) + pushLine('refs/heads/B2', s2) },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.match(prompt, /# ref refs\/heads\/B1 /)
  assert.match(prompt, /# ref refs\/heads\/B2 /)
  assert.match(prompt, /one\.ts/)
  assert.match(prompt, /two\.ts/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-dedupe-dropped
test('audits a sha pushed under two refs once', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r7b-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'once.ts', 'export const once = 1\n')
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B', sha) + pushLine('refs/heads/B-copy', sha) },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.equal(prompt.match(/^diff --git a\/once\.ts/gm)?.length, 1)
  assert.equal(prompt.match(/^# ref /gm)?.length, 1)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-unparseable-passes
test('exits 1 without calling the auditor when one stdin line among good ones is unparseable', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r7c-', VERDICT_APPROVED)
  const sha = commitOn(git, repoDir, 'B', 'x.ts', 'export const x = 1\n')
  const r = runHookAndCleanup(
    built,
    {},
    { input: `${pushLine('refs/heads/B', sha)}garbage\n${pushLine('refs/heads/B2', sha)}` },
  )
  assert.equal(r.status, 1)
  assert.equal(existsSync(capture), false)
})

const CAP = 3000
const bigLines = (tag, n = CAP + 500) =>
  `${Array.from({ length: n }, (_, i) => `-- ${tag} line ${i}`).join('\n')}\n`

// GROUP: run-security-auditor-always-passes, run-security-auditor-per-ref-budget
test("audits every pushed ref when the first ref's security diff alone exceeds the line cap", () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r8h-', VERDICT_APPROVED)
  const s1 = commitOn(git, repoDir, 'B1', 'supabase/migrations/big.sql', bigLines('refone'))
  const s2 = commitOn(
    git,
    repoDir,
    'B2',
    'supabase/migrations/small.sql',
    'select distinctive_second_ref_marker;\n',
  )
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B1', s1) + pushLine('refs/heads/B2', s2) },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.match(readFileSync(capture, 'utf8'), /distinctive_second_ref_marker/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-per-ref-stat
test('audits an over-cap ref with no security file by its stat while another ref has a security diff', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r8h2-', VERDICT_APPROVED)
  const s1 = commitOn(git, repoDir, 'B1', 'big.ts', bigLines('refone').replaceAll('-- ', '// '))
  const s2 = commitOn(
    git,
    repoDir,
    'B2',
    'supabase/migrations/small.sql',
    'select distinctive_second_ref_marker;\n',
  )
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B1', s1) + pushLine('refs/heads/B2', s2) },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.match(prompt, /^ ?big\.ts +\|/m)
  assert.match(prompt, /distinctive_second_ref_marker/)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-per-ref-share
test('keeps the filtered prompt within the line cap across refs', () => {
  const { built, git, capture, repoDir } = refsRepo('sec-aud-r8h3-', VERDICT_APPROVED)
  const s1 = commitOn(git, repoDir, 'B1', 'supabase/migrations/one.sql', bigLines('refone'))
  const s2 = commitOn(git, repoDir, 'B2', 'supabase/migrations/two.sql', bigLines('reftwo'))
  const r = runHookAndCleanup(
    built,
    {},
    { input: pushLine('refs/heads/B1', s1) + pushLine('refs/heads/B2', s2) },
  )
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  const diffLines = prompt.match(/^\+-- ref(one|two) line \d+$/gm) ?? []
  assert.ok(diffLines.length > 0, 'filtered diff content reached the prompt')
  assert.ok(diffLines.length <= CAP + 20, `diff lines ${diffLines.length} exceed cap`)
  assert.match(prompt, /^\+-- refone line 0$/m)
  assert.match(prompt, /^\+-- reftwo line 0$/m)
})

// GROUP: run-security-auditor-always-passes, run-security-auditor-per-ref-stat-untruncated
test('truncates the stat of an over-cap ref with no security path to its share of the cap', () => {
  const files = Object.fromEntries(
    Array.from({ length: CAP + 100 }, (_, i) => [
      `src/f${String(i).padStart(4, '0')}.ts`,
      `export const v${i} = ${i}\n`,
    ]),
  )
  const prompt = promptFor('sec-aud-r9s-', files)
  assert.match(prompt, /^ ?src\/f0000\.ts +\|/m)
  assert.doesNotMatch(prompt, /src\/f3099\.ts/)
  assert.match(
    prompt,
    /truncated refs\/heads\/B stat \u2014 31\d\d total lines, showing first 3000/,
  )
})

// Filtered mode: key-like added lines from ANY file reach the prompt under a candidates section.
const HEADER = /^# secret-pattern candidates/m
const filler = (n = CAP + 500) => bigLines('refone', n).replaceAll('-- ', '// ')

/** Commit `files` ({path: content}) on `branch` off master; returns the sha. */
function commitFiles(git, repoDir, branch, files) {
  git(['checkout', '-q', '-B', branch, 'master'])
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(join(repoDir, file)), { recursive: true })
    writeFileSync(join(repoDir, file), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', `add ${Object.keys(files).join(',')}`])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  git(['checkout', '-q', 'master'])
  return sha
}

/** Run the hook on one pushed branch holding `files`; returns the captured prompt. */
function promptFor(prefix, files) {
  const { built, git, capture, repoDir } = refsRepo(prefix, VERDICT_APPROVED)
  const sha = commitFiles(git, repoDir, 'B', files)
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  return readFileSync(capture, 'utf8')
}

/** The candidates section of `prompt`, asserting it exists. */
function section(prompt) {
  const at = prompt.search(HEADER)
  assert.ok(at >= 0, 'candidates section present')
  return prompt.slice(at)
}

const KEY = 'const k = "sk_live_abc123"'

// GROUP: run-security-auditor-secret-lines-dropped
test('shows the LLM a key-like line from a non-security file when the diff is filtered', () => {
  const prompt = promptFor('sec-aud-k1-', { 'big.ts': `${filler()}${KEY}\n` })
  const sec = section(prompt)
  assert.match(sec, /^\+\+\+ b\/big\.ts$/m)
  assert.match(sec, /^\+const k = "sk_live_abc123"$/m)
})

// GROUP: run-security-auditor-secret-lines-dropped
test('shows a real-length JWT from a non-security file when the diff is filtered', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwicm9sZSI6InNlcnZpY2Vfcm9sZSJ9'
  const prompt = promptFor('sec-aud-k0-', { 'big.ts': `${filler()}const j = "${jwt}"\n` })
  assert.ok(section(prompt).includes(jwt))
})

// GROUP: run-security-auditor-secret-lines-dropped
test('shows a quoted JSON password key from a non-security file when the diff is filtered', () => {
  const prompt = promptFor('sec-aud-k2b-', {
    'big.ts': `${filler()}  "password": "hunter2hunter2",\n`,
  })
  assert.match(section(prompt), /^\+ {2}"password": "hunter2hunter2",$/m)
})

test('does not add the secret-pattern section when the diff is under the cap', () => {
  const prompt = promptFor('sec-aud-k2-', { 'small.ts': `${KEY}\n` })
  assert.doesNotMatch(prompt, HEADER)
  assert.equal(prompt.split('sk_live_abc123').length - 1, 1)
})

// GROUP: run-security-auditor-secret-cap-dropped
test('caps the secret-pattern section at 200 lines with a notice for the rest', () => {
  const hits = Array.from({ length: 300 }, (_, i) => `const password${i} = "valuevalue${i}"`)
  const prompt = promptFor('sec-aud-k3-', { 'big.ts': `${filler()}${hits.join('\n')}\n` })
  const sec = section(prompt)
  const shown = sec.match(/^\+const password\d+ = /gm) ?? []
  assert.ok(shown.length > 0, 'some hits shown')
  assert.equal(shown.length, 200)
  assert.match(sec, /^\.\.\. \(100 more\)$/m)
})

// GROUP: run-security-auditor-secret-priority-dropped
test('shows a high-confidence key even after more than 200 generic hits', () => {
  const hits = Array.from({ length: 300 }, (_, i) => `const password${i} = "valuevalue${i}"`)
  const prompt = promptFor('sec-aud-k3b-', {
    'big.ts': `${filler()}${hits.join('\n')}\nconst a = "sk_live_zzz999"\n`,
  })
  assert.match(section(prompt), /sk_live_zzz999/)
})

// GROUP: run-security-auditor-secret-quoted-path-dropped
test('shows a key-like line from a path git quotes, after a security file in the same ref', () => {
  const prompt = promptFor('sec-aud-k4-', {
    'supabase/migrations/a.sql': 'select 1;\n',
    'a"b.ts': `${filler()}${KEY}\n`,
  })
  const sec = section(prompt)
  assert.ok(sec.includes('+++ b/a\\"b.ts'), 'quoted path header shown')
  assert.match(sec, /^\+const k = "sk_live_abc123"$/m)
})

// GROUP: run-security-auditor-secret-lines-dropped
test('shows key-like lines from both a security file and a non-security file', () => {
  const prompt = promptFor('sec-aud-k5-', {
    'supabase/migrations/a.sql': '-- sk_live_secfile99\n',
    'big.tsx': `${filler()}const t = "sk_live_tsxfile99"\n`,
  })
  assert.match(prompt, /sk_live_secfile99/)
  assert.match(section(prompt), /sk_live_tsxfile99/)
})

test('adds no secret-pattern section for a filtered diff without key-like lines', () => {
  const prompt = promptFor('sec-aud-k6-', { 'big.ts': filler() })
  assert.doesNotMatch(prompt, HEADER)
})

// GROUP: run-security-auditor-secret-truncate-dropped
test('truncates a key-like line longer than 200 characters in the section', () => {
  const long = `const token = "${'a'.repeat(300)}"`
  const prompt = promptFor('sec-aud-k7-', { 'big.ts': `${filler()}${long}\n` })
  const line = section(prompt)
    .split('\n')
    .find((l) => l.includes('aaaaaaaaaa'))
  assert.ok(line, 'long hit shown')
  assert.ok(line.length <= 201, `line length ${line.length}`)
  assert.ok(line.endsWith('…'))
})

// GROUP: run-security-auditor-secret-hunk-state-dropped
test('shows an added line whose content starts with "++" and a later hit under the right path', () => {
  const prompt = promptFor('sec-aud-k8-', {
    'big.ts': `${filler()}++ const k = "sk_live_abc123"\nconst o = "sk_test_second1"\n`,
  })
  const sec = section(prompt)
  assert.match(sec, /sk_live_abc123/)
  assert.match(sec, /sk_test_second1/)
  assert.doesNotMatch(sec, /^\+\+\+ b\/\?$/m)
  assert.match(sec, /^\+\+\+ b\/big\.ts$/m)
})

// GROUP: run-security-auditor-tty-stdin-passes
test('exits 1 and names pre-push when stdin is a terminal', (t) => {
  if (!existsSync('/usr/bin/script')) return t.skip('script(1) unavailable')
  const { built } = refsRepo('sec-aud-tty-', VERDICT_APPROVED)
  try {
    const quoted = `'${HOOK.replaceAll("'", "'\\''")}'`
    const r = spawnSync('script', ['-qec', `bash ${quoted}`, '/dev/null'], {
      cwd: built.repoDir,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      env: { ...process.env, PATH: `${built.shimDir}:${process.env.PATH}` },
    })
    assertUsable('script bash hook', r, TIMEOUT_MS)
    assert.equal(r.status, 1, r.stdout + r.stderr)
    assert.match(r.stdout + r.stderr, /must be run by git pre-push/)
  } finally {
    rmSync(built.scratch, { recursive: true, force: true })
  }
})

// GROUP: run-security-auditor-use-stdin-dropped
test('lefthook.yml gives pre-push security-auditor use_stdin: true and audit none', () => {
  const yml = readFileSync(join(ROOT, 'lefthook.yml'), 'utf8')
  const prePush = yml.slice(yml.indexOf('\npre-push:'))
  const sa = prePush.match(/\n {4}security-auditor:\n([\s\S]*?)(?=\n {4}\S|$)/)?.[1] ?? ''
  const audit = prePush.match(/\n {4}audit:\n([\s\S]*?)(?=\n {4}\S|$)/)?.[1] ?? ''
  assert.match(sa, /^\s+run:/m, 'security-auditor block found')
  assert.match(audit, /^\s+run:/m, 'audit block found')
  assert.match(sa, /^\s+use_stdin: true\s*$/m)
  assert.doesNotMatch(audit, /use_stdin/)
})

// --- AC9: real `git push` through real lefthook -------------------------------------------
function realLefthook() {
  let pkg
  try {
    pkg = JSON.parse(readFileSync(join(ROOT, 'node_modules', 'lefthook', 'package.json'), 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  for (const name of Object.keys(pkg.optionalDependencies ?? {})) {
    const r = spawnSync(
      process.execPath,
      ['-e', `console.log(require.resolve(${JSON.stringify(`${name}/bin/lefthook`)}))`],
      { cwd: join(ROOT, 'node_modules', 'lefthook'), encoding: 'utf8' },
    )
    if (r.status === 0) return r.stdout.trim()
  }
  return null
}

function lefthookOrSkip(t) {
  const real = realLefthook()
  if (real) return real
  if (process.env.CI)
    assert.fail('no lefthook platform package resolves — the pre-push stdin wiring is ungraded')
  t.skip('no lefthook platform binary packaged for this host')
  return null
}

/** refsRepo + the shipped lefthook.yml and hook installed as a real pre-push hook. */
function lefthookRepo(lefthookBin) {
  const ctx = refsRepo('sec-aud-r9-', VERDICT_APPROVED)
  const { built, repoDir } = ctx
  mkdirSync(join(repoDir, '.claude/hooks'), { recursive: true })
  copyFileSync(HOOK, join(repoDir, '.claude/hooks/run-security-auditor.sh'))
  copyFileSync(join(ROOT, 'lefthook.yml'), join(repoDir, 'lefthook.yml'))
  symlinkSync(lefthookBin, join(built.shimDir, 'lefthook'))
  writeFileSync(join(built.shimDir, 'pnpm'), '#!/usr/bin/env bash\nexit 0\n')
  chmodSync(join(built.shimDir, 'pnpm'), 0o755)
  const env = { ...process.env, PATH: `${built.shimDir}:${process.env.PATH}` }
  const install = spawnSync('lefthook', ['install'], { cwd: repoDir, encoding: 'utf8', env })
  assertUsable('lefthook install', install, TIMEOUT_MS)
  assert.equal(install.status, 0, install.stderr)
  const push = (...args) => {
    const r = spawnSync('git', ['push', ...args], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      env,
    })
    assertUsable(`git push ${args.join(' ')}`, r, TIMEOUT_MS)
    return r
  }
  return { ...ctx, push, cleanup: () => rmSync(built.scratch, { recursive: true, force: true }) }
}

// GROUP: run-security-auditor-use-stdin-dropped
test('a real git push through lefthook audits the pushed branch, not HEAD', (t) => {
  const bin = lefthookOrSkip(t)
  if (!bin) return
  const { git, capture, repoDir, push, cleanup } = lefthookRepo(realpathSync(bin))
  try {
    commitOn(git, repoDir, 'B', 'pushed-b.ts', 'export const b = 1\n')
    git(['checkout', '-q', '-b', 'A', 'master'])
    const r = push('origin', 'B')
    assert.equal(r.status, 0, r.stderr)
    assert.match(readFileSync(capture, 'utf8'), /pushed-b\.ts/)
  } finally {
    cleanup()
  }
})

// GROUP: run-security-auditor-use-stdin-dropped
test('a real no-op push and branch-deletion push through lefthook exit 0 without an audit', (t) => {
  const bin = lefthookOrSkip(t)
  if (!bin) return
  const { git, capture, repoDir, push, cleanup } = lefthookRepo(realpathSync(bin))
  try {
    commitOn(git, repoDir, 'B', 'pushed-b.ts', 'export const b = 1\n')
    git(['checkout', '-q', '-b', 'A', 'master'])
    assert.equal(push('origin', 'B').status, 0)
    rmSync(capture, { force: true })
    const noop = push('origin', 'B')
    assert.equal(noop.status, 0, noop.stderr)
    assert.equal(existsSync(capture), false)
    const del = push('origin', ':B')
    assert.equal(del.status, 0, del.stderr)
    assert.equal(existsSync(capture), false)
  } finally {
    cleanup()
  }
})
