// `prepare` must fail loudly when `lefthook install` fails. Run:
//   node --test .claude/hooks/lefthook-prepare.test.mjs
import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { assertUsable } from './spawn.testkit.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PREPARE = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts?.prepare
const BARE_PATH = '/usr/bin:/bin'

const sh = (cmd, opts) => {
  const r = spawnSync('sh', ['-c', cmd], { encoding: 'utf8', timeout: 30_000, ...opts })
  assertUsable('sh', r, 30_000)
  return r
}

// GROUP: lefthook-prepare-failure-swallowed
test('prepare exits non-zero when lefthook install fails', () => {
  assert.equal(typeof PREPARE, 'string')
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'prepare-fail-')))
  const bin = path.join(dir, 'bin')
  const repo = path.join(dir, 'repo')
  try {
    mkdirSync(bin)
    mkdirSync(repo)
    writeFileSync(path.join(bin, 'lefthook'), '#!/bin/sh\nexit 1\n')
    chmodSync(path.join(bin, 'lefthook'), 0o755)
    sh('git init -q', { cwd: repo })
    const r = sh(PREPARE, { cwd: repo, env: { PATH: `${bin}:${BARE_PATH}` } })
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /lefthook install failed/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// GROUP: lefthook-prepare-worktree-guard-removed
test('prepare does not run lefthook install in a linked worktree', () => {
  assert.equal(typeof PREPARE, 'string')
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'prepare-wtguard-')))
  const bin = path.join(dir, 'bin')
  const repo = path.join(dir, 'repo')
  const wt = path.join(dir, 'wt')
  const mark = path.join(dir, 'mark')
  try {
    mkdirSync(bin)
    mkdirSync(repo)
    writeFileSync(path.join(bin, 'lefthook'), '#!/bin/sh\necho called >> "$MARK"\n')
    chmodSync(path.join(bin, 'lefthook'), 0o755)
    sh('git init -q', { cwd: repo })
    sh('git -c user.name=t -c user.email=t@t commit -q --allow-empty -m init', { cwd: repo })
    sh(`git worktree add -q -b wt "${wt}"`, { cwd: repo })
    const env = { PATH: `${bin}:${BARE_PATH}`, MARK: mark }
    const primary = sh(PREPARE, { cwd: repo, env })
    assert.equal(primary.status, 0, primary.stderr)
    assert.match(readFileSync(mark, 'utf8'), /called/)
    rmSync(mark)
    const linked = sh(PREPARE, { cwd: wt, env })
    assert.equal(linked.status, 0, linked.stderr)
    assert.equal(existsSync(mark), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
