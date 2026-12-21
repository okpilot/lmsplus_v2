// Shared fixtures for the check-migration-column-steps suites.

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runNode } from './spawn.testkit.mjs'

export const GUARD = join(
  dirname(fileURLToPath(import.meta.url)),
  'check-migration-column-steps.mjs',
)
export const MP = '--base-merge-parent'
export const OLD = 'supabase/migrations/20260101000000_old.sql'
export const OLD_BODY = 'create table t (id int);\n'

/** Env for every git and guard spawn: no inherited repo pointers (issue #2262). */
export function cleanEnv(ceiling) {
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: ceiling }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k]
  return env
}

/** A throwaway repo on `master` holding OLD, removed however the body exits. */
export function withRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'migration-column-steps-'))
  const env = cleanEnv(dirname(dir))
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env })
    git('init', '-q', '-b', 'master', '.')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 'Test')
    git('config', 'commit.gpgsign', 'false')
    git('config', 'core.hooksPath', join(dir, '.git', 'no-hooks'))
    const write = (rel, body) => {
      mkdirSync(join(dir, dirname(rel)), { recursive: true })
      writeFileSync(join(dir, rel), body)
    }
    const commit = (msg) => {
      git('add', '-A')
      git('commit', '-qm', msg)
    }
    write(OLD, OLD_BODY)
    commit('init')
    return fn({ dir, git, write, commit, env })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * Build a pull_request merge checkout: `pr` commits on a branch, `master` commits on master after
 * the branch point, then `git merge --no-ff` of the branch into master (HEAD^1 = master tip,
 * HEAD^2 = PR tip). Returns the master tip before the merge.
 */
export function mergeCheckout(r, { pr, master = () => {} }) {
  const oldBase = r.git('rev-parse', 'HEAD').trim()
  r.git('checkout', '-qb', 'work')
  pr()
  r.git('checkout', '-q', 'master')
  master()
  r.git('merge', '-q', '--no-ff', 'work', '-m', 'Merge work into master')
  return oldBase
}

/** Run the guard in the fixture repo, from `cwd` (default: the repo root). */
export function runGuard(r, args, cwd = r.dir) {
  return runNode('check-migration-column-steps', [GUARD, ...args], { cwd, env: r.env })
}

export const ADDED = 'supabase/migrations/20260201000000_added.sql'

/** Grade a PR that adds `sql` as a new migration (CI mode, merge checkout). */
export function gradeAdded(sql, path = ADDED) {
  return withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        r.write(path, sql)
        r.commit('pr')
      },
    })
    return runGuard(r, [MP])
  })
}
