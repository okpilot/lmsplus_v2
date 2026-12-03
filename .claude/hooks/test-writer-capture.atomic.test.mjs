// Tests for test-writer-capture.mjs: placeholder record and atomic writes (#1903 round 7).
// Run: node --test .claude/hooks/test-writer-capture.atomic.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { captureFile } from './test-writer-capture.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const HOOK = path.join(HERE, 'test-writer-capture.mjs')
const made = []
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true })
})

function bareEnv(extra = {}) {
  const env = { ...process.env }
  delete env.REVIEW_GATE_ROOT
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
  const home = mkdtempSync(path.join(tmpdir(), 'twca-home-'))
  made.push(home)
  return {
    ...env,
    HOME: home,
    TMPDIR: home,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    ...extra,
  }
}

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    env: bareEnv(),
  })

function makeRepo() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'twca-repo-')))
  made.push(root)
  git(root, 'init', '-q')
  writeFileSync(path.join(root, 'README.md'), 'x\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'init')
  return root
}

const headOf = (root) => git(root, 'rev-parse', 'HEAD').trim()
const input = (root) =>
  JSON.stringify({
    agent_type: 'test-writer',
    agent_id: 'a1',
    cwd: root,
    last_assistant_message: 'Done.\n',
  })

function runHook(root) {
  return spawnSync(process.execPath, [HOOK], {
    cwd: root,
    input: input(root),
    encoding: 'utf8',
    timeout: 60_000,
    env: bareEnv(),
  })
}

// N3 (M2): a hook killed mid-snapshot leaves a placeholder record.
test('a hook killed while snapshotting leaves a placeholder record with head, branch and error', async () => {
  const root = makeRepo()
  git(root, 'checkout', '-q', '-b', 'feat/x')
  const head = headOf(root)
  const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim()
  const bin = mkdtempSync(path.join(tmpdir(), 'twca-bin-'))
  made.push(bin)
  const marker = path.join(bin, 'hung')
  const fake = path.join(bin, 'git')
  writeFileSync(
    fake,
    `#!/bin/sh
for a in "$@"; do
  if [ "$a" = "add" ]; then touch "${marker}"; exec sleep 120; fi
done
exec "${realGit}" "$@"
`,
  )
  chmodSync(fake, 0o755)
  const child = spawn(process.execPath, [HOOK], {
    cwd: root,
    env: bareEnv({ PATH: `${bin}:${process.env.PATH}` }),
    stdio: ['pipe', 'ignore', 'ignore'],
    detached: true,
  })
  child.stdin.end(input(root))
  try {
    for (let i = 0; i < 200 && !existsSync(marker); i++)
      await new Promise((r) => setTimeout(r, 100))
    assert.ok(existsSync(marker), 'the snapshot step never reached `git add`')
  } finally {
    try {
      process.kill(-child.pid, 'SIGKILL')
    } catch {}
  }
  const file = captureFile(root, head)
  assert.ok(existsSync(file), `no placeholder record at ${file}`)
  const cap = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(cap.head, head)
  assert.equal(cap.branch, 'feat/x')
  assert.equal(typeof cap.error, 'string')
  assert.ok(cap.error.length > 0)
  assert.ok(!('message' in cap), `placeholder must carry no message: ${JSON.stringify(cap)}`)
})

// N4 (M3): atomic writes.
test('a successful capture leaves no .tmp- file in the reports dir', () => {
  const root = makeRepo()
  const r = runHook(root)
  assert.equal(r.status, 0, r.stderr)
  const dir = path.dirname(captureFile(root, headOf(root)))
  assert.deepEqual(
    readdirSync(dir).filter((f) => f.includes('.tmp-')),
    [],
  )
})

test('a .tmp- file older than an hour is removed and a fresh one is kept', () => {
  const root = makeRepo()
  const dir = path.dirname(captureFile(root, headOf(root)))
  mkdirSync(dir, { recursive: true })
  const stale = path.join(dir, `${'a'.repeat(40)}.json.tmp-111`)
  const fresh = path.join(dir, `${'b'.repeat(40)}.json.tmp-222`)
  writeFileSync(stale, '{}')
  writeFileSync(fresh, '{}')
  const old = new Date(Date.now() - 2 * 3600_000)
  utimesSync(stale, old, old)
  const r = runHook(root)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(existsSync(stale), false, 'a stale .tmp- file should be removed')
  assert.equal(existsSync(fresh), true, 'a fresh .tmp- file should be kept')
})
