// Fixtures for the check-test-cleanup-guards suites: a throwaway repo and a CLI runner.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-test-cleanup-guards.mjs')
export const INT = 'packages/db/src/__integration__/fixture.integration.test.ts'
export const E2E = 'apps/web/e2e/fixture.spec.ts'

export function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'test-cleanup-guards-'))
  try {
    const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' })
    git('init', '-q', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('config', 'core.hooksPath', join(dir, '.git', 'no-hooks'))
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    return fn({ dir, git, write })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** `CI` is removed from the child env unless `env` sets it: the merge-base check exits 2 under CI. */
export function run({ dir }, args, env = {}, cwd = dir) {
  const { CI: _ci, ...base } = process.env
  return runNode('check-test-cleanup-guards', [GUARD, ...args], {
    cwd,
    env: { ...base, ...env },
  })
}

/**
 * Commit the current index on master (plus `baselineBody` at the baseline path when non-null),
 * point origin/master at it, then continue on branch `feat`.
 */
export function withMergeBase(repo, baselineBody) {
  if (baselineBody !== null) repo.write('.claude/test-guard-baseline.json', baselineBody)
  repo.git('add', '-A')
  repo.git('symbolic-ref', 'HEAD', 'refs/heads/master')
  repo.git('commit', '-q', '--allow-empty', '-m', 'base')
  repo.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
  repo.git('symbolic-ref', 'HEAD', 'refs/heads/feat')
}

/** Write `body` at `rel` in a fresh repo and run `--staged rel`. */
export function staged(body, rel = INT) {
  return withRepo((repo) => {
    repo.write(rel, body)
    repo.git('add', rel)
    return run(repo, ['--staged', rel])
  })
}

/** Index holds `indexBody`, the working copy holds `workBody`; run `--staged rel`. */
export function stagedSplit(indexBody, workBody, rel = INT) {
  return withRepo((repo) => {
    repo.write(rel, indexBody)
    repo.git('add', rel)
    repo.write(rel, workBody)
    return run(repo, ['--staged', rel])
  })
}
