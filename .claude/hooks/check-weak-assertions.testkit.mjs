// Fixtures for the check-weak-assertions suites: a throwaway repo and a CLI runner.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(dirname(fileURLToPath(import.meta.url)), 'check-weak-assertions.mjs')
export const UNIT = 'apps/web/lib/fixture.test.ts'
export const BASELINE = '.claude/weak-assertion-baseline.json'

export function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'weak-assertions-'))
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

export function run({ dir }, args, env = {}, cwd = dir) {
  const { CI: _ci, ...base } = process.env
  return runNode('check-weak-assertions', [GUARD, ...args], { cwd, env: { ...base, ...env } })
}

/** Write `body` at `rel` in a fresh repo, stage it, run `--staged rel`. */
export function staged(body, rel = UNIT) {
  return withRepo((repo) => {
    repo.write(rel, body)
    repo.git('add', rel)
    return run(repo, ['--staged', rel])
  })
}

/** Wrap `lines` in one test titled `t`. */
export const one = (lines, title = 't', kw = 'it') =>
  `${kw}('${title}', async () => {\n${lines.map((l) => `  ${l}`).join('\n')}\n})\n`

/**
 * Commit the current index on master (plus `baselineBody` at the baseline path when non-null),
 * point origin/master at it, then continue on branch `feat`.
 */
export function withMergeBase(repo, baselineBody) {
  if (baselineBody !== null) repo.write(BASELINE, baselineBody)
  repo.git('add', '-A')
  repo.git('symbolic-ref', 'HEAD', 'refs/heads/master')
  repo.git('commit', '-q', '--allow-empty', '-m', 'base')
  repo.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
  repo.git('symbolic-ref', 'HEAD', 'refs/heads/feat')
}
