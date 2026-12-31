// #2003: a pushed branch's .gitattributes must not hide diff content from the secret checks.
// Run: node --test .claude/hooks/run-security-auditor.attrs.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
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
} from './run-security-auditor.testkit.mjs'

const PLANTED = 'const k = "sk_live_attrs2003"'

const capturingShim = (capture, exitCode = 0) =>
  `#!/usr/bin/env bash\n{ printf '%s\\n' "$@"; cat; } > "${capture}" 2>/dev/null\nif [ ${exitCode} != 0 ]; then echo "simulated claude CLI failure" >&2; exit ${exitCode}; fi\nprintf '## Security Audit Findings\\n\\n--- VERDICT ---\\nAPPROVED\\n'\n`

const realGit = () => spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()

function attrsRepo(prefix, cliExit = 0) {
  const built = initShimScratch(prefix, '')
  const capture = join(built.scratch, 'prompt.txt')
  writeFileSync(join(built.shimDir, 'claude'), capturingShim(capture, cliExit))
  const remoteDir = join(built.scratch, 'remote.git')
  mkdirSync(remoteDir, { recursive: true })
  initBareRemote(remoteDir)
  const git = gitFactory(built.repoDir)
  commitInit(git)
  git(['remote', 'add', 'origin', remoteDir])
  masterBase(git)
  return { built, git, capture, repoDir: built.repoDir }
}

/** Commit `files` on branch B off master; returns the sha. B stays checked out: its .gitattributes is the live worktree one. */
function commitBranch(git, repoDir, files) {
  git(['checkout', '-q', '-B', 'B', 'master'])
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(join(repoDir, file)), { recursive: true })
    writeFileSync(join(repoDir, file), content)
  }
  git(['add', '-A'])
  git(['commit', '-qm', 'branch'])
  const sha = git(['rev-parse', 'HEAD']).stdout.trim()
  return sha
}

const hiding = (attr) => ({ '.gitattributes': `*.ts ${attr}\n`, 'a.ts': `${PLANTED}\n` })

for (const attr of ['-diff', 'binary']) {
  // GROUP: run-security-auditor-attr-source-unexported
  test(`shows the LLM a secret line in a .ts file the pushed branch marks ${attr}`, () => {
    const { built, git, capture, repoDir } = attrsRepo('sec-aud-a1-')
    const sha = commitBranch(git, repoDir, hiding(attr))
    const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
    assert.equal(r.status, 0, r.stderr)
    assert.match(readFileSync(capture, 'utf8'), /^\+const k = "sk_live_attrs2003"$/m)
  })

  test(`blocks via the fallback scan when the CLI fails and the branch marks the secret file ${attr}`, () => {
    const { built, git, repoDir } = attrsRepo('sec-aud-a2-', 1)
    const sha = commitBranch(git, repoDir, hiding(attr))
    const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
    assert.equal(r.status, 1)
    assert.match(r.stdout, /Found \d+ issue\(s\) in fallback scan/)
  })
}

test('shows the secret-pattern section a key line from a -diff file when the diff is over the line cap', () => {
  const { built, git, capture, repoDir } = attrsRepo('sec-aud-a3-')
  const filler = `${Array.from({ length: 3500 }, (_, i) => `// refone line ${i}`).join('\n')}\n`
  const sha = commitBranch(git, repoDir, {
    '.gitattributes': '*.ts -diff\n',
    'big.ts': `${filler}${PLANTED}\n`,
  })
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  const at = prompt.search(/^# secret-pattern candidates/m)
  assert.ok(at >= 0, 'candidates section present')
  assert.match(prompt.slice(at), /^\+const k = "sk_live_attrs2003"$/m)
})

// GROUP: run-security-auditor-attr-probe-ignored
test('exits 1 naming git 2.41 and never calls the auditor when git lacks --attr-source', () => {
  const { built, git, capture, repoDir } = attrsRepo('sec-aud-a4-')
  const sha = commitBranch(git, repoDir, hiding('-diff'))
  writeFileSync(
    join(built.shimDir, 'git'),
    `#!/usr/bin/env bash\nfor a in "$@"; do case "$a" in --attr-source*) echo "unknown option: --attr-source" >&2; exit 129;; esac; done\nexec "${realGit()}" "$@"\n`,
  )
  chmodSync(join(built.shimDir, 'git'), 0o755)
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 1)
  assert.match(`${r.stdout}${r.stderr}`, /2\.41/)
  assert.equal(existsSync(capture), false)
})

/** A textconv driver bound in .git/info/attributes (local, outside any branch) that empties every diff it touches. */
function bindLocalHidingDriver(git, repoDir, pattern) {
  git(['config', 'diff.hide.textconv', 'sh -c true'])
  mkdirSync(join(repoDir, '.git', 'info'), { recursive: true })
  writeFileSync(join(repoDir, '.git', 'info', 'attributes'), `${pattern} diff=hide\n`)
}

// GROUP: run-security-auditor-textconv-upstream
test('shows the LLM a secret line a local textconv driver would hide on the upstream diff', () => {
  const { built, git, capture, repoDir } = attrsRepo('sec-aud-a5-')
  bindLocalHidingDriver(git, repoDir, 'a.txt')
  const sha = commitBranch(git, repoDir, { 'a.txt': `${PLANTED}\n` })
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  assert.match(readFileSync(capture, 'utf8'), /^\+const k = "sk_live_attrs2003"$/m)
})

// GROUP: run-security-auditor-textconv-filtered-large-diff
test('shows the LLM a migration secret a local textconv driver would hide on the filtered diff', () => {
  const { built, git, capture, repoDir } = attrsRepo('sec-aud-a6-')
  bindLocalHidingDriver(git, repoDir, '*.sql')
  const filler = `${Array.from({ length: 3500 }, (_, i) => `dummy line ${i}`).join('\n')}\n`
  const sha = commitBranch(git, repoDir, {
    'big.txt': filler,
    'supabase/migrations/001_init.sql': `${PLANTED}\n`,
  })
  const r = runHookAndCleanup(built, {}, { input: pushLine('refs/heads/B', sha) })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  const candidates = prompt.search(/^# secret-pattern candidates/m)
  const filtered = candidates >= 0 ? prompt.slice(0, candidates) : prompt
  assert.match(filtered, /^\+const k = "sk_live_attrs2003"$/m)
})

// GROUP: run-security-auditor-textconv-added-large-diff, run-security-auditor-extdiff-added-large-diff
// GROUP: run-security-auditor-color-added-large-diff, run-security-auditor-src-prefix-added-large-diff
// GROUP: run-security-auditor-dst-prefix-added-large-diff
// GROUP: run-security-auditor-textconv-tests-large-diff, run-security-auditor-extdiff-tests-large-diff
// GROUP: run-security-auditor-color-tests-large-diff, run-security-auditor-src-prefix-tests-large-diff
// GROUP: run-security-auditor-dst-prefix-tests-large-diff
test('shows the LLM a server action line a local textconv driver would hide on a large diff', () => {
  const { built, git, capture, repoDir } = attrsRepo('sec-aud-a7-')
  bindLocalHidingDriver(git, repoDir, '*.ts')
  const filler = `${Array.from({ length: 3500 }, (_, i) => `dummy line ${i}`).join('\n')}\n`
  const sha = commitBranch(git, repoDir, {
    'big.txt': filler,
    'apps/web/app/app/notes/actions/save-note.ts': 'export const fromAction = 1\n',
    'a/auth/x.test.ts': 'export const fromTest = 1\n',
  })
  // The other local settings that change a diff: an external driver, color and no prefixes.
  git(['config', 'color.ui', 'always'])
  git(['config', 'diff.noprefix', 'true'])
  const input = pushLine('refs/heads/B', sha)
  const r = runHookAndCleanup(built, { GIT_EXTERNAL_DIFF: 'true' }, { input })
  assert.equal(r.status, 0, r.stderr)
  const prompt = readFileSync(capture, 'utf8')
  assert.match(prompt, /^\+export const fromAction = 1$/m)
  assert.match(prompt, /^diff --git a\/apps\/\S+\/save-note\.ts b\/apps\/\S+\/save-note\.ts$/m)
  assert.match(prompt, /^\+export const fromTest = 1$/m)
  assert.match(prompt, /^diff --git a\/a\/auth\/x\.test\.ts b\/a\/auth\/x\.test\.ts$/m)
})
