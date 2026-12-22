// Run: node --test .claude/hooks/check-migration-column-steps.repo.test.mjs
//
// R-MIG-02: a pull request never adds a migration that renames or retypes a column.
// Fixtures: check-migration-column-steps.testkit.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, symlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ADDED,
  cleanEnv,
  GUARD,
  MP,
  mergeCheckout,
  OLD,
  OLD_BODY,
  runGuard,
  withRepo,
} from './check-migration-column-steps.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const RENAME = 'alter table t rename column a to b;\n'

/** Exit 1 alone is not a verdict: a missing guard module also exits 1. */
function assertFinding(res, path = ADDED) {
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes(path), res.stderr)
  assert.match(res.stderr, /R-MIG-02/)
}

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
// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped
test('fails a pull request that adds a migration renaming a column', () =>
  assertFinding(gradePr((r) => r.write(ADDED, RENAME))))

// CONTROL: green
// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes a pull request that adds a clean migration', () => {
  const res = gradePr((r) => r.write(ADDED, 'create table u (id int);\n'))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, retype-regex-dropped, set-data-branch-dropped
test('fails a pull request that adds a migration retyping a column', () => {
  assertFinding(gradePr((r) => r.write(ADDED, 'alter table t alter column a type bigint;\n')))
  assertFinding(
    gradePr((r) => r.write(ADDED, 'alter table t alter column a set data type text;\n')),
  )
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped,
// comment-blanking-off
test('passes a pull request whose added migration mentions a rename only in a comment', () => {
  const res = gradePr((r) => r.write(ADDED, `-- ${RENAME}select 1;\n`))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes a pull request that renames a table or a constraint', () => {
  const res = gradePr((r) =>
    r.write(ADDED, 'alter table t rename to u;\nalter table u rename constraint a to b;\n'),
  )
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, status-a-dropped, base-is-origin-master
test('passes a pull request that modifies an existing migration to contain a rename', () => {
  const res = gradePr((r) => r.write(OLD, `${OLD_BODY}${RENAME}`))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master,
// pathspec-widened-to-supabase, pathspec-sql-suffix-dropped
test('passes a rename in a non-sql file inside supabase/migrations and in supabase/config.toml', () => {
  const res = gradePr((r) => {
    r.write('supabase/migrations/notes.md', RENAME)
    r.write('supabase/config.toml', RENAME)
  })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes a clean pull request when a rename migration already sits on master', () => {
  const res = withRepo((r) => {
    r.write('supabase/migrations/20260102000000_old_rename.sql', RENAME)
    r.commit('old rename on master')
    mergeCheckout(r, {
      pr: () => {
        r.write(ADDED, 'create table u (id int);\n')
        r.commit('pr')
      },
    })
    return runGuard(r, [MP])
  })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, base-is-merge-base-of-parents,
// base-is-origin-master
test('ignores a rename migration that landed on master after the pull request branched', () => {
  const res = gradePr(
    (r) => r.write('README.md', 'pr work\n'),
    (r) => r.write(ADDED, RENAME),
  )
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, status-a-dropped, base-is-origin-master,
// z-flag-dropped
test('passes a pull request that git-moves an existing clean migration', () => {
  const res = gradePr((r) => r.git('mv', OLD, 'supabase/migrations/20260101000000_renamed.sql'))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped, renames-not-disabled
test('fails a git-moved migration whose content gains a rename', () => {
  const moved = 'supabase/migrations/20260102000000_moved.sql'
  const lines = Array.from({ length: 20 }, (_, i) => `create table t${i + 1} (id int);\n`).join('')
  const res = withRepo((r) => {
    r.write(OLD, lines)
    r.commit('long old')
    mergeCheckout(r, {
      pr: () => {
        r.git('mv', OLD, moved)
        r.write(moved, `${lines}alter table t1 rename column a to b;\n`)
        r.commit('pr')
      },
    })
    return runGuard(r, [MP])
  })
  assertFinding(res, moved)
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, rename-regex-dropped
test('reports a migration path with a space and unicode intact', () => {
  const odd = 'supabase/migrations/20260301000000_naïve name.sql'
  assertFinding(
    gradePr((r) => r.write(odd, RENAME)),
    odd,
  )
})

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-flag-ignored,
// z-flag-dropped, rename-regex-dropped
test('--base <ref> fails when HEAD adds a rename migration', () =>
  withRepo((r) => {
    r.git('checkout', '-qb', 'work')
    r.write(ADDED, RENAME)
    r.commit('add')
    assertFinding(runGuard(r, ['--base', 'master']))
  }))

// GROUP: git-failure-swallowed
test('--base with an unresolvable ref exits 2, never 0', () =>
  withRepo((r) => {
    assert.equal(runGuard(r, ['--base', 'no-such-ref']).status, 2)
  }))

// GROUP: git-failure-swallowed
test('--base-merge-parent exits 2 on a checkout with no second parent', () =>
  withRepo((r) => {
    r.write(ADDED, RENAME)
    r.commit('second')
    assert.equal(runGuard(r, [MP]).status, 2)
  }))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-flag-ignored,
// env-inherited-git-dir, z-flag-dropped, rename-regex-dropped
test('grades the temp repo even when GIT_DIR points at another repository', () =>
  withRepo((r) => {
    r.git('checkout', '-qb', 'work')
    r.write(ADDED, RENAME)
    r.commit('add')
    const realGit = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.git')
    const res = runNode('check-migration-column-steps', [GUARD, '--base', 'master'], {
      cwd: r.dir,
      env: { ...cleanEnv(dirname(r.dir)), GIT_DIR: realGit },
    })
    assertFinding(res)
  }))

// GROUP: check-migration-column-steps-always-passes, status-a-dropped, base-is-origin-master,
// z-flag-dropped, reads-worktree-not-head, rename-regex-dropped, pathspec-top-dropped
test('fails a rename migration when the guard runs from a subdirectory', () => {
  const res = withRepo((r) => {
    r.write('apps/keep.txt', 'x\n')
    r.commit('add apps dir')
    mergeCheckout(r, {
      pr: () => {
        r.write(ADDED, RENAME)
        r.commit('pr')
      },
    })
    return runGuard(r, [MP], join(r.dir, 'apps'))
  })
  assertFinding(res)
})

// GROUP: status-a-dropped, base-is-origin-master, git-failure-swallowed, z-flag-dropped,
// symlink-mode-unchecked
test('exits 2 when an added migration is a symlink', () => {
  const res = gradePr((r) => {
    r.write('sql/rename.sql', RENAME)
    mkdirSync(join(r.dir, dirname(ADDED)), { recursive: true })
    symlinkSync('../../sql/rename.sql', join(r.dir, ADDED))
  })
  assert.equal(res.status, 2, res.stderr)
  assert.ok(res.stderr.includes(ADDED), res.stderr)
})

// GROUP: check-migration-column-steps-always-blocks, base-is-origin-master, z-flag-dropped
test('passes an added executable migration', () => {
  const res = gradePr((r) => {
    r.write(ADDED, 'create table u (id int);\n')
    chmodSync(join(r.dir, ADDED), 0o755)
  })
  assert.equal(res.status, 0, res.stderr)
})
