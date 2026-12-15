// #2002: a secret added then removed inside the pushed commits must still reach the auditor.
// Run: node --test .claude/hooks/run-security-auditor.history.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path, { join } from 'node:path'
import test from 'node:test'
import {
  commitInit,
  gitFactory,
  initBareRemote,
  initShimScratch,
  masterBase,
  pushLine,
  runHookAndCleanup,
  TIMEOUT_SHIM,
} from './run-security-auditor.testkit.mjs'

const KEY = 'const k = "sk_live_hist2002"'
const HEADING =
  /^# key-like lines added by a pushed commit and not in the net diff at this path, and \.env paths a pushed commit adds or modifies \(stays in the pushed history; a real credential here is CRITICAL\)$/m

const capturingShim = (capture, exitCode = 0, verdict = 'APPROVED') =>
  `#!/usr/bin/env bash\n{ printf '%s\\n' "$@"; cat; } > "${capture}" 2>/dev/null\nif [ ${exitCode} != 0 ]; then echo "simulated claude CLI failure" >&2; exit ${exitCode}; fi\nprintf '## Security Audit Findings\\n\\n--- VERDICT ---\\n${verdict}\\n'\n`

const realGit = () => spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()

/** Repo with origin + pushed master (holding `baseFiles`) and `feature` checked out. */
function histRepo(prefix, { cliExit = 0, baseFiles = {} } = {}) {
  const built = initShimScratch(prefix, '')
  const capture = join(built.scratch, 'prompt.txt')
  writeFileSync(join(built.shimDir, 'claude'), capturingShim(capture, cliExit))
  for (const [f, c] of Object.entries(baseFiles)) writeFileSync(join(built.repoDir, f), c)
  const remoteDir = join(built.scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  masterBase(git)
  return { built, git, capture, repoDir: built.repoDir }
}

/** Commit `files` (null content = delete) on the current branch. */
function commitFiles(git, repoDir, files, msg = 'step') {
  for (const [file, content] of Object.entries(files)) {
    if (content === null) {
      rmSync(join(repoDir, file), { force: true })
    } else {
      mkdirSync(path.dirname(join(repoDir, file)), { recursive: true })
      writeFileSync(join(repoDir, file), content)
    }
  }
  git(['add', '-A'])
  git(['commit', '-qm', msg])
}

/** Branch B off master, one commit per step; returns the tip sha. B stays checked out. */
function buildBranch(git, repoDir, steps) {
  git(['checkout', '-q', '-B', 'B', 'master'])
  for (const files of steps) commitFiles(git, repoDir, files)
  return git(['rev-parse', 'HEAD']).stdout.trim()
}

const run = (r, sha, env = {}) =>
  runHookAndCleanup(r.built, env, { input: pushLine('refs/heads/B', sha) })

function historySection(prompt) {
  const m = HEADING.exec(prompt)
  assert.ok(m, 'history section heading present in the prompt')
  return prompt.slice(m.index + m[0].length)
}

const KEY_THEN_GONE = [{ 'a.ts': `${KEY}\n` }, { 'a.ts': null, 'other.ts': 'export const o = 1\n' }]

// CONTROL: green
// GROUP: run-security-auditor-history-dropped, run-security-auditor-always-blocks
test('shows the LLM the path and line of a key added in one pushed commit and removed in the next', () => {
  const r = histRepo('sec-aud-h1-')
  const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+\+\+ b\/a\.ts$/m)
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-dedupe-dropped
test('does not list a key line in the history section when the net diff still adds it', () => {
  const r = histRepo('sec-aud-h2-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n` },
    { 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.equal(prompt.split(KEY).length - 1, 1, 'key appears once, in the net diff')
  assert.doesNotMatch(prompt, HEADING)
})

// GROUP: run-security-auditor-history-dedupe-dropped
test('shows a removed file key line when the same line is still present in another file of the net diff', () => {
  const r = histRepo('sec-aud-h3-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n`, 'b.ts': `${KEY}\n` },
    { 'a.ts': 'export const a = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.match(prompt, /^\+\+\+ b\/b\.ts$/m)
  const section = historySection(prompt)
  assert.match(section, /^\+\+\+ b\/a\.ts$/m)
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-dedupe-dropped
test('lists a key line once when it is added and removed in two separate pushed commits', () => {
  const r = histRepo('sec-aud-h3b-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n` },
    { 'a.ts': 'export const a = 1\n' },
    { 'a.ts': `${KEY}\n` },
    { 'a.ts': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.equal(section.split(KEY).length - 1, 1)
})

// GROUP: run-security-auditor-history-empty-skip, run-security-auditor-always-passes
test('audits a push whose net diff is empty because a key was added and fully reverted', () => {
  const r = histRepo('sec-aud-h4-')
  const sha = buildBranch(r.git, r.repoDir, [{ 'a.ts': `${KEY}\n` }, { 'a.ts': null }])
  assert.equal(r.git(['diff', '--stat', `origin/master...${sha}`]).stdout.trim(), '')
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.doesNotMatch(res.stdout, /No diff to audit/)
  assert.match(historySection(readFileSync(r.capture, 'utf8')), /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-empty-skip
test('skips the audit when the net diff is empty and no pushed commit added a key-like line', () => {
  const r = histRepo('sec-aud-h4b-')
  const sha = buildBranch(r.git, r.repoDir, [{ 'a.ts': 'export const a = 1\n' }, { 'a.ts': null }])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /No diff to audit/)
  assert.equal(existsSync(r.capture), false)
})

// CONTROL: red
// GROUP: run-security-auditor-history-fallback-dropped, run-security-auditor-always-passes
test('blocks via the fallback scan when the CLI fails and the only key is in the pushed history', () => {
  const r = histRepo('sec-aud-h5-', { cliExit: 1 })
  const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.match(res.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// GROUP: run-security-auditor-history-fallback-dropped, run-security-auditor-always-passes
test('blocks via the fallback scan when the CLI times out and the only key is in the pushed history', () => {
  const r = histRepo('sec-aud-h5b-')
  writeFileSync(join(r.built.shimDir, 'claude'), TIMEOUT_SHIM)
  const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.match(res.stdout, /Timed out/)
  assert.match(res.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// GROUP: run-security-auditor-history-log-fail-passes, run-security-auditor-always-passes
test('exits 1 and never calls the auditor when reading the pushed commit history fails', () => {
  const r = histRepo('sec-aud-h6-')
  const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
  writeFileSync(
    join(r.built.shimDir, 'git'),
    `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in log) echo "simulated git log failure" >&2; exit 1;; esac; done\nexec "${realGit()}" "$@"\n`,
  )
  chmodSync(join(r.built.shimDir, 'git'), 0o755)
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.equal(existsSync(r.capture), false)
})

// GROUP: run-security-auditor-history-merge-dropped
test('shows a key that exists only in a merge commit conflict resolution and was removed later', () => {
  const r = histRepo('sec-aud-h7-', { baseFiles: { 'a.ts': 'export const v = 0\n' } })
  const { git, repoDir } = r
  git(['checkout', '-q', '-B', 'S', 'master'])
  commitFiles(git, repoDir, { 'a.ts': 'export const v = 2\n' })
  git(['checkout', '-q', '-B', 'B', 'master'])
  commitFiles(git, repoDir, { 'a.ts': 'export const v = 1\n' })
  const merged = spawnSync('git', ['merge', '-q', '-m', 'merge', 'S'], { cwd: repoDir })
  assert.equal(merged.status, 1, 'fixture: the merge must conflict')
  writeFileSync(join(repoDir, 'a.ts'), `${KEY}\n`)
  git(['add', '-A'])
  git(['commit', '-qm', 'resolve'])
  commitFiles(git, repoDir, { 'a.ts': 'export const v = 3\n' })
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+\+\+ b\/a\.ts$/m)
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-merge-dropped
test('shows a key in an extra file of an octopus merge commit that a later commit removed', () => {
  const r = histRepo('sec-aud-h7b-')
  const { git, repoDir } = r
  for (const n of ['X1', 'X2']) {
    git(['checkout', '-q', '-B', n, 'master'])
    commitFiles(git, repoDir, { [`${n.toLowerCase()}.ts`]: `export const ${n} = 1\n` })
  }
  git(['checkout', '-q', '-B', 'B', 'master'])
  git(['merge', '-q', '--no-ff', '--no-commit', 'X1', 'X2'])
  writeFileSync(join(repoDir, 'extra.ts'), `${KEY}\n`)
  git(['add', '-A'])
  git(['commit', '-qm', 'octopus'])
  commitFiles(git, repoDir, { 'extra.ts': null })
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+\+\+ b\/extra\.ts$/m)
  assert.match(section, /sk_live_hist2002/)
})

// GROUP: run-security-auditor-history-merge-dropped
test('does not list lines that arrive only by merging origin/master into the pushed branch', () => {
  const r = histRepo('sec-aud-h7c-')
  const { git, repoDir } = r
  git(['checkout', '-q', '-B', 'B', 'master'])
  commitFiles(git, repoDir, { 'a.ts': `${KEY}\n` })
  commitFiles(git, repoDir, { 'a.ts': null, 'other.ts': 'export const o = 1\n' })
  git(['checkout', '-q', 'master'])
  commitFiles(git, repoDir, { 'm.ts': 'const m = "sk_live_fromma"\n' })
  git(['push', '-q', 'origin', 'master'])
  git(['checkout', '-q', 'B'])
  git(['merge', '-q', '-m', 'merge master', 'master'])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.match(historySection(prompt), /sk_live_hist2002/)
  assert.doesNotMatch(prompt, /fromma/)
})

const generic = (n) =>
  `${Array.from({ length: n }, (_, i) => `const password${i} = "longvalue${i}abc"`).join('\n')}\n`

// GROUP: run-security-auditor-history-cap-dropped
test('caps the history section at 50 hits, keeps the high-confidence key and prints a notice', () => {
  const r = histRepo('sec-aud-h8-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a-generic.ts': generic(60), 'z-key.ts': `${KEY}\n` },
    { 'a-generic.ts': null, 'z-key.ts': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
  const hits = section.match(/^\+const password\d+ = /gm) ?? []
  assert.ok(hits.length > 0 && hits.length <= 50, `generic hits shown: ${hits.length}`)
  assert.match(section, /^\.\.\. \(\d+ more\)$/m)
})

// GROUP: run-security-auditor-history-cap-dropped, run-security-auditor-history-dedupe-dropped
test('shows a removed key when over 200 key lines of the history are still in the net diff', () => {
  const r = histRepo('sec-aud-h8b-')
  const netLines = `${Array.from({ length: 250 }, (_, i) => `const n${i} = "sk_live_net${i}"`).join('\n')}\n`
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a-net.ts': netLines, 'z-key.ts': `${KEY}\n` },
    { 'z-key.ts': null },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-dropped
test('shows a history key from a file the pushed branch marks -diff in .gitattributes', () => {
  const r = histRepo('sec-aud-h9-')
  const sha = buildBranch(r.git, r.repoDir, [
    { '.gitattributes': '*.ts -diff\n', 'a.ts': `${KEY}\n` },
    { 'a.ts': null, 'other.txt': 'x\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(historySection(readFileSync(r.capture, 'utf8')), /^\+const k = "sk_live_hist2002"$/m)
})

// GROUP: run-security-auditor-history-dropped
test('leaves no temp file behind after an approved audit, a CLI failure or a git log failure', () => {
  const cases = [
    { name: 'approved', cliExit: 0, status: 0 },
    { name: 'cli-failure', cliExit: 1, status: 1 },
    { name: 'git-log-failure', cliExit: 0, status: 1 },
  ]
  for (const c of cases) {
    const r = histRepo(`sec-aud-h10-${c.name}-`, { cliExit: c.cliExit })
    const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
    if (c.name === 'git-log-failure') {
      writeFileSync(
        join(r.built.shimDir, 'git'),
        `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in log) exit 1;; esac; done\nexec "${realGit()}" "$@"\n`,
      )
      chmodSync(join(r.built.shimDir, 'git'), 0o755)
    }
    const tmpRoot = mkdtempSync(join(tmpdir(), 'sec-aud-tmproot-'))
    try {
      const res = run(r, sha, { TMPDIR: tmpRoot })
      assert.equal(res.status, c.status, `${c.name}: ${res.stderr}`)
      if (c.name === 'approved') historySection(readFileSync(r.capture, 'utf8'))
      assert.deepEqual(readdirSync(tmpRoot), [], `${c.name}: temp files left`)
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true })
    }
  }
})

// GROUP: run-security-auditor-extdiff-upstream
test('keeps a key line in the net diff under an external diff driver instead of listing it as history', () => {
  const r = histRepo('sec-aud-h11-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n` },
    { 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha, { GIT_EXTERNAL_DIFF: 'true' })
  assert.equal(res.status, 0, res.stderr)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.equal(prompt.split(KEY).length - 1, 1, 'key appears once, in the net diff')
  assert.doesNotMatch(prompt, HEADING)
})

// GROUP: run-security-auditor-ref-lines-ignored
test('keeps a key line in the net diff of a pushed branch that is not HEAD instead of listing it as history', () => {
  const r = histRepo('sec-aud-h12-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n` },
    { 'other.ts': 'export const o = 1\n' },
  ])
  r.git(['checkout', '-q', '-b', 'A', 'master'])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.equal(prompt.split(KEY).length - 1, 1, 'key appears once, in the net diff')
  assert.doesNotMatch(prompt, HEADING)
})

const PAD = 'p'.repeat(250)
const SBP = `sbp_${'a1'.repeat(20)}`

// GROUP: run-security-auditor-secret-window-dropped
test('shows a history key that sits past column 200 of a long line', () => {
  const r = histRepo('sec-aud-h13-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `const pad = "${PAD}"; const k = "sk_live_far2002"\n` },
    { 'a.ts': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const line = historySection(readFileSync(r.capture, 'utf8'))
    .split('\n')
    .find((l) => l.includes('sk_live_far2002'))
  assert.ok(line, 'key visible in the history section')
  assert.ok(line.length <= 203, `line length ${line.length}`)
  assert.ok(line.startsWith('+…'))
})

// GROUP: run-security-auditor-secret-window-dropped
test('blocks via the fallback scan when the CLI fails and the only key sits past column 200 of a long line', () => {
  const r = histRepo('sec-aud-h13b-', { cliExit: 1 })
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `const pad = "${PAD}"; const k = "sk_live_far2002"\n` },
    { 'a.ts': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.match(res.stdout, /Found \d+ issue\(s\) in fallback scan/)
})

// GROUP: run-security-auditor-secret-full-line-key-dropped
test('lists a removed long line when the net diff holds a long line with the same first 200 characters', () => {
  const r = histRepo('sec-aud-h14-')
  const head = 'const k = "sk_live_same2002"; '
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${head}${PAD}${PAD} old\n` },
    { 'a.ts': `${head}${PAD}${PAD} new\n` },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(historySection(readFileSync(r.capture, 'utf8')), /^\+\+\+ b\/a\.ts$/m)
})

// GROUP: run-security-auditor-sbp-dropped
test('shows a Supabase personal access token added in one pushed commit and removed in the next', () => {
  const r = histRepo('sec-aud-h15-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `const t = "${SBP}"\n` },
    { 'a.ts': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(historySection(readFileSync(r.capture, 'utf8')), new RegExp(SBP))
})

// GROUP: run-security-auditor-env-listing-dropped
test('audits a push whose net diff is empty because a .env.local was added and deleted, and lists its path only', () => {
  const r = histRepo('sec-aud-h16-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'cfg/.env.local': 'FOO=barvalue99\n' },
    { 'cfg/.env.local': null },
  ])
  assert.equal(r.git(['diff', '--stat', `origin/master...${sha}`]).stdout.trim(), '')
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.doesNotMatch(res.stdout, /No diff to audit/)
  const prompt = readFileSync(r.capture, 'utf8')
  assert.match(historySection(prompt), /^\+\+\+ b\/cfg\/\.env\.local$/m)
  assert.doesNotMatch(prompt, /barvalue99/)
})

// GROUP: run-security-auditor-env-listing-dropped
test('lists prod.env, .envrc and .env-prod added then deleted, and not src/env.ts or x.environment.ts', () => {
  const r = histRepo('sec-aud-h16b-')
  const names = ['prod.env', '.envrc', 'cfg/.env-prod', 'src/env.ts', 'x.environment.ts']
  const add = {}
  const del = {}
  for (const n of names) {
    add[n] = 'FOO=barvalue99\n'
    del[n] = null
  }
  const sha = buildBranch(r.git, r.repoDir, [add, del])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  for (const n of ['prod.env', '.envrc', 'cfg/.env-prod'])
    assert.match(section, new RegExp(`^\\+\\+\\+ b/${n.replace(/\./g, '\\.')}$`, 'm'))
  assert.doesNotMatch(section, /src\/env\.ts|x\.environment\.ts/)
  assert.doesNotMatch(section, /barvalue99/)
})

// GROUP: run-security-auditor-env-example-listed
test('does not list .env.example and skips the audit when it is the only history file', () => {
  const r = histRepo('sec-aud-h17-')
  const sha = buildBranch(r.git, r.repoDir, [
    { '.env.example': 'FOO=\n' },
    { '.env.example': null },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(res.stdout, /No diff to audit/)
  assert.equal(existsSync(r.capture), false)
})

// GROUP: run-security-auditor-env-listing-dropped, run-security-auditor-always-passes
test('blocks via the fallback scan when the CLI fails and the only trace is a deleted .env.local', () => {
  const r = histRepo('sec-aud-h18-', { cliExit: 1 })
  const sha = buildBranch(r.git, r.repoDir, [{ '.env.local': 'FOO=bar\n' }, { '.env.local': null }])
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.match(res.stdout, /\[CRITICAL\] \.env file being committed/)
})

// GROUP: run-security-auditor-env-listing-cc-dropped
test('lists a .env.production that only a merge commit added and a later commit deleted', () => {
  const r = histRepo('sec-aud-h19-')
  const { git, repoDir } = r
  for (const n of ['X1', 'X2']) {
    git(['checkout', '-q', '-B', n, 'master'])
    commitFiles(git, repoDir, { [`${n.toLowerCase()}.ts`]: `export const ${n} = 1\n` })
  }
  git(['checkout', '-q', '-B', 'B', 'master'])
  git(['merge', '-q', '--no-ff', '--no-commit', 'X1', 'X2'])
  writeFileSync(join(repoDir, '.env.production'), 'FOO=bar\n')
  git(['add', '-A'])
  git(['commit', '-qm', 'octopus'])
  commitFiles(git, repoDir, { '.env.production': null })
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.match(historySection(readFileSync(r.capture, 'utf8')), /^\+\+\+ b\/\.env\.production$/m)
})

// GROUP: run-security-auditor-env-log-fail-passes, run-security-auditor-always-passes
test('exits 1 when listing the .env paths of the pushed commits fails', () => {
  const r = histRepo('sec-aud-h20-')
  const sha = buildBranch(r.git, r.repoDir, [{ '.env.local': 'FOO=bar\n' }, { '.env.local': null }])
  writeFileSync(
    join(r.built.shimDir, 'git'),
    `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in --name-only) echo "simulated listing failure" >&2; exit 1;; esac; done\nexec "${realGit()}" "$@"\n`,
  )
  chmodSync(join(r.built.shimDir, 'git'), 0o755)
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.equal(existsSync(r.capture), false)
})

// GROUP: run-security-auditor-history-scan-fail-passes, run-security-auditor-always-passes
test('exits 1 and never calls the auditor when the awk of the history scan fails', () => {
  const r = histRepo('sec-aud-h21-')
  const sha = buildBranch(r.git, r.repoDir, KEY_THEN_GONE)
  const realAwk = spawnSync('sh', ['-c', 'command -v awk'], { encoding: 'utf8' }).stdout.trim()
  writeFileSync(
    join(r.built.shimDir, 'awk'),
    `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in hist=1) echo "simulated awk failure" >&2; exit 1;; esac; done\nexec "${realAwk}" "$@"\n`,
  )
  chmodSync(join(r.built.shimDir, 'awk'), 0o755)
  const res = run(r, sha)
  assert.equal(res.status, 1)
  assert.equal(existsSync(r.capture), false)
})

// GROUP: run-security-auditor-env-dedupe-dropped, run-security-auditor-always-blocks
test('lists a .env path once when it is changed in two pushed commits', () => {
  const r = histRepo('sec-aud-h22-')
  const sha = buildBranch(r.git, r.repoDir, [
    { '.env.local': 'FOO=barvalue99\n' },
    { '.env.local': 'FOO=barvalue98\n' },
    { '.env.local': null },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.equal(section.match(/^\+\+\+ b\/\.env\.local$/gm)?.length, 1)
})

// GROUP: run-security-auditor-history-join-dropped
test('lists a key line and a deleted .env.local of the same push together in the section', () => {
  const r = histRepo('sec-aud-h23-')
  const sha = buildBranch(r.git, r.repoDir, [
    { 'a.ts': `${KEY}\n`, '.env.local': 'FOO=barvalue99\n' },
    { 'a.ts': null, '.env.local': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  const section = historySection(readFileSync(r.capture, 'utf8'))
  assert.match(section, /^\+\+\+ b\/a\.ts$/m)
  assert.match(section, /^\+const k = "sk_live_hist2002"$/m)
  assert.match(section, /^\+\+\+ b\/\.env\.local$/m)
})

// GROUP: run-security-auditor-env-diff-filter-dropped
test('does not list a .env file that a pushed commit only deletes from master', () => {
  const r = histRepo('sec-aud-h24-', { baseFiles: { '.env.local': 'FOO=barvalue99\n' } })
  const sha = buildBranch(r.git, r.repoDir, [
    { '.env.local': null, 'other.ts': 'export const o = 1\n' },
  ])
  const res = run(r, sha)
  assert.equal(res.status, 0, res.stderr)
  assert.doesNotMatch(readFileSync(r.capture, 'utf8'), HEADING)
})

// GROUP: run-security-auditor-noprefix-upstream
test('gives the LLM a b/-prefixed net diff under diff.noprefix=true', () => {
  const r = histRepo('sec-aud-h21-')
  const sha = buildBranch(r.git, r.repoDir, [{ 'a.ts': 'export const a = 1\n' }])
  const res = run(r, sha, {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'diff.noprefix',
    GIT_CONFIG_VALUE_0: 'true',
  })
  assert.equal(res.status, 0, res.stderr)
  assert.match(readFileSync(r.capture, 'utf8'), /^\+\+\+ b\/a\.ts$/m)
})
