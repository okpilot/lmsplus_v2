// Run: node --test .claude/hooks/check-migration-immutable.repo.test.mjs
//
// R-MIG-01: a pull request never modifies, deletes or renames a migration already on master.
// Fixtures: check-migration-immutable.testkit.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { rmSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  cleanEnv,
  MP,
  mergeCheckout,
  OLD,
  OLD_BODY,
  runGuard,
  withRepo,
} from './check-migration-immutable.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

/** Exit 1 alone is not a verdict: a missing guard module also exits 1. */
function assertFinding(res, path = OLD) {
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes(path), res.stderr)
  assert.match(res.stderr, /R-MIG-01/)
}

const NEW = 'supabase/migrations/20260201000000_new.sql'

/** Merge checkout where the PR runs `pr(r)`, then grade it in CI mode. */
function gradePr(pr, master) {
  return withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        pr(r)
        r.commit('pr')
      },
      master: master
        ? () => {
            master(r)
            r.commit('master work')
          }
        : undefined,
    })
    return runGuard(r, [MP])
  })
}

// CONTROL: red
// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-is-origin-master,
// z-flag-dropped
test('fails a pull request that modifies a migration already on master', () => {
  const res = gradePr((r) => r.write(OLD, `${OLD_BODY}alter table t add column x int;\n`))
  assertFinding(res)
})

// CONTROL: green
// GROUP: check-migration-immutable-always-blocks, base-is-origin-master
test('passes a pull request that adds a new migration', () => {
  const res = gradePr((r) => r.write(NEW, 'create table u (id int);\n'))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-immutable-always-passes, status-d-dropped, base-is-origin-master,
// z-flag-dropped
test('fails a pull request that deletes a migration already on master', () => {
  const res = gradePr((r) => r.git('rm', '-q', OLD))
  assertFinding(res)
})

// GROUP: check-migration-immutable-always-passes, status-d-dropped, renames-not-disabled,
// base-is-origin-master, z-flag-dropped
test('fails a pull request that renames a migration already on master', () => {
  const res = gradePr((r) => r.git('mv', OLD, 'supabase/migrations/20260101000000_renamed.sql'))
  assertFinding(res)
})

// GROUP: check-migration-immutable-always-passes, status-t-dropped, base-is-origin-master,
// z-flag-dropped
test('fails a pull request that changes a migration from a file to a symlink', () => {
  const res = gradePr((r) => {
    rmSync(join(r.dir, OLD))
    symlinkSync('elsewhere.sql', join(r.dir, OLD))
  })
  assertFinding(res)
})

// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-is-origin-master,
// z-flag-dropped
test('fails a whitespace-only edit to a migration already on master', () => {
  const res = gradePr((r) => r.write(OLD, `${OLD_BODY}\n`))
  assertFinding(res)
})

// GROUP: check-migration-immutable-always-blocks, base-is-origin-master
test('passes a pull request that edits supabase/config.toml', () => {
  const res = gradePr((r) => r.write('supabase/config.toml', 'x = 1\n'))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-immutable-always-blocks, pathspec-widened-to-supabase,
// pathspec-sql-suffix-dropped, base-is-origin-master
test('passes a pull request that edits a non-sql file inside supabase/migrations', () => {
  const res = withRepo((r) => {
    r.write('supabase/migrations/README.md', 'notes\n')
    r.commit('add readme on master')
    mergeCheckout(r, {
      pr: () => {
        r.write('supabase/migrations/README.md', 'edited notes\n')
        r.commit('pr')
      },
    })
    return runGuard(r, [MP])
  })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-immutable-always-blocks, base-is-origin-master
test('passes a pull request that adds a migration sorting before an existing one', () => {
  const res = gradePr((r) =>
    r.write('supabase/migrations/20250101000000_earlier.sql', 'select 1;\n'),
  )
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-immutable-always-blocks, base-is-head-tilde-1, base-is-origin-master
test('ignores a migration that landed on master after the pull request branched', () => {
  const res = withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        r.write('README.md', 'pr work\n')
        r.commit('pr')
      },
      master: () => {
        r.write(NEW, 'create table u (id int);\n')
        r.write(OLD, `${OLD_BODY}-- edited on master\n`)
        r.commit('master edits and adds migrations')
      },
    })
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD^1~1')
    return runGuard(r, [MP])
  })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-is-origin-master,
// z-flag-dropped
test('grades the pull request own change when master moved on after the branch point', () => {
  const res = withRepo((r) => {
    mergeCheckout(r, {
      pr: () => {
        r.write(OLD, `${OLD_BODY}-- pr edit\n`)
        r.commit('pr')
      },
      master: () => {
        r.write(NEW, 'create table u (id int);\n')
        r.commit('master adds migration')
      },
    })
    r.git('update-ref', 'refs/remotes/origin/master', 'HEAD')
    return runGuard(r, [MP])
  })
  assertFinding(res)
})

// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-is-origin-master,
// z-flag-dropped
test('reports a migration path with a space and unicode intact', () => {
  const odd = 'supabase/migrations/20260301000000_naïve name.sql'
  const res = withRepo((r) => {
    r.write(odd, 'select 1;\n')
    r.commit('odd name on master')
    mergeCheckout(r, {
      pr: () => {
        r.write(odd, 'select 2;\n')
        r.commit('pr')
      },
    })
    return runGuard(r, [MP])
  })
  assertFinding(res, odd)
})

// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-flag-ignored,
// z-flag-dropped
test('--base <ref> fails when HEAD modifies a migration present at the merge-base', () =>
  withRepo((r) => {
    r.git('checkout', '-qb', 'work')
    r.write(OLD, `${OLD_BODY}-- edit\n`)
    r.commit('edit')
    assertFinding(runGuard(r, ['--base', 'master']))
  }))

// GROUP: git-failure-swallowed
test('--base-merge-parent exits 2 on a checkout with no second parent', () =>
  withRepo((r) => {
    r.write('README.md', 'x\n')
    r.commit('second')
    assert.equal(runGuard(r, [MP]).status, 2)
  }))

// GROUP: git-failure-swallowed
test('--base with an unresolvable ref exits 2, never 0', () =>
  withRepo((r) => {
    assert.equal(runGuard(r, ['--base', 'no-such-ref']).status, 2)
  }))

// GROUP: check-migration-immutable-always-passes, status-m-dropped, base-flag-ignored,
// env-inherited-git-dir, z-flag-dropped
test('grades the temp repo even when GIT_DIR points at another repository', () =>
  withRepo((r) => {
    r.git('checkout', '-qb', 'work')
    r.write(OLD, `${OLD_BODY}-- edit\n`)
    r.commit('edit')
    const realGit = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.git')
    const res = runNode(
      'check-migration-immutable',
      [
        join(dirname(fileURLToPath(import.meta.url)), 'check-migration-immutable.mjs'),
        '--base',
        'master',
      ],
      { cwd: r.dir, env: { ...cleanEnv(dirname(r.dir)), GIT_DIR: realGit } },
    )
    assertFinding(res)
  }))

// GROUP: check-migration-immutable-always-passes, status-m-dropped, pathspec-top-dropped,
// base-is-origin-master, z-flag-dropped
test('fails an edited merged migration when the guard runs from a subdirectory', () => {
  const res = withRepo((r) => {
    r.write('apps/keep.txt', 'x\n')
    r.commit('add apps dir')
    mergeCheckout(r, {
      pr: () => {
        r.write(OLD, `${OLD_BODY}alter table t add column x int;\n`)
        r.commit('pr')
      },
    })
    return runGuard(r, [MP], join(r.dir, 'apps'))
  })
  assertFinding(res)
})
