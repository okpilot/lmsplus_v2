// Run: node --test .claude/hooks/git-env.repo.test.mjs
//
// Hook suites clear the repo-local GIT_* variables before any test code runs, so a suite started
// with GIT_DIR exported never writes to the real repo.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HERE, '..', '..')
const HELPER_IMPORT = /^import ['"][^'"]*git-env\.testkit\.mjs['"]/m
const FIRST_IMPORT = /^import\b.*$/m

const dirs = []
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const cleanEnv = () => {
  const {
    NODE_TEST_CONTEXT: _ntc,
    GIT_DIR: _d,
    GIT_WORK_TREE: _w,
    GIT_INDEX_FILE: _i,
    ...env
  } = process.env
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
}

function tracked(...pathspecs) {
  const out = execFileSync('git', ['ls-files', '-z', '--', ...pathspecs], {
    cwd: ROOT,
    encoding: 'utf8',
    env: cleanEnv(),
  })
  return out.split('\0').filter(Boolean)
}

function decoyRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'git-env-decoy-'))
  dirs.push(dir)
  const r = spawnSync('git', ['init', '-q', '.'], { cwd: dir, encoding: 'utf8', env: cleanEnv() })
  assert.equal(r.status, 0, r.stderr)
  return dir
}

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  )
}

function snapshot(decoy) {
  const git = join(decoy, '.git')
  const files = [
    join(git, 'config'),
    join(git, 'HEAD'),
    join(git, 'index'),
    ...walk(join(git, 'refs')),
  ]
  return Object.fromEntries(
    files.map((f) => [
      f.slice(git.length),
      existsSync(f) ? readFileSync(f).toString('base64') : null,
    ]),
  )
}

const decoyEnv = (decoy) => ({
  ...cleanEnv(),
  GIT_DIR: join(decoy, '.git'),
  GIT_WORK_TREE: decoy,
  GIT_INDEX_FILE: join(decoy, '.git', 'index'),
})

// AC2
test('every tracked hook test suite imports the git-env helper first', () => {
  const files = tracked('.claude/*.test.mjs', '.claude/**/*.test.mjs', '.github/scripts/*.test.mjs')
  assert.notEqual(files.length, 0)
  const missing = files.filter((f) => {
    const src = readFileSync(join(ROOT, f), 'utf8')
    const first = src.match(FIRST_IMPORT)?.[0] ?? ''
    return !HELPER_IMPORT.test(first)
  })
  assert.deepEqual(missing, [])
})

// AC2
test('every tracked shell test suite unsets the repo-local git variables', () => {
  const files = tracked('.claude/*.test.sh', '.claude/**/*.test.sh', '.github/scripts/*.test.sh')
  assert.notEqual(files.length, 0)
  const missing = files.filter(
    (f) =>
      !/^unset \$\(git rev-parse --local-env-vars\)/m.test(readFileSync(join(ROOT, f), 'utf8')),
  )
  assert.deepEqual(missing, [])
})

// AC1
test('a fixture suite run with GIT_DIR of a decoy repo passes and leaves the decoy unchanged', () => {
  const decoy = decoyRepo()
  const before = snapshot(decoy)
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=tap', join(HERE, 'catalogue.repo.test.mjs')],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: decoyEnv(decoy),
      timeout: 120_000,
    },
  )
  assert.equal(r.signal, null, `killed: ${r.signal}`)
  assert.deepEqual(snapshot(decoy), before)
  assert.match(r.stdout, /^# fail 0$/m, r.stdout.slice(-2000))
  assert.doesNotMatch(r.stdout, /^# pass 0$/m)
  assert.match(r.stdout, /^# pass [1-9]\d*$/m)
})

// AC1
test('control: a spawn without the helper does change the decoy', () => {
  const decoy = decoyRepo()
  const dir = mkdtempSync(join(tmpdir(), 'git-env-control-'))
  dirs.push(dir)
  const script = join(dir, 'no-helper.mjs')
  writeFileSync(
    script,
    "import { spawnSync } from 'node:child_process'\n" +
      "spawnSync('git', ['config', 'control.marker', 'x'], { cwd: process.argv[2] })\n",
  )
  const before = snapshot(decoy)
  const r = spawnSync(process.execPath, [script, dir], { encoding: 'utf8', env: decoyEnv(decoy) })
  assert.equal(r.status, 0, r.stderr)
  assert.notDeepEqual(snapshot(decoy), before)
})
// Check-id: CHK-TEST-04 — Checks every hook test suite clears the repo-local git variables first
