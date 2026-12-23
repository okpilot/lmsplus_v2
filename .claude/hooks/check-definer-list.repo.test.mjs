// Run: node --test .claude/hooks/check-definer-list.repo.test.mjs
//
// R-FN-02: the list of definer functions in `public` only shrinks (CHK-DB-12).
// Fixtures: check-definer-list.testkit.mjs, check-migration-immutable.testkit.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { LIST, listFile, MP, runGuard } from './check-definer-list.testkit.mjs'
import { mergeCheckout, withRepo } from './check-migration-immutable.testkit.mjs'

const BASE = ['a_fn', 'b_fn', 'c_fn', 'd_fn', 'e_fn', 'f_fn']

/** Repo with the list `base` on master, then a merge checkout where the PR writes `after`. */
function gradePr(base, after, { master, args = [MP], cwd } = {}) {
  return withRepo((r) => {
    if (base) {
      r.write(LIST, base)
      r.commit('list')
    }
    mergeCheckout(r, {
      pr: () => {
        r.write('README.md', 'pull request\n')
        if (after === null) r.git('rm', '-q', LIST)
        else r.write(LIST, after)
        r.commit('pr')
      },
      master: master
        ? () => {
            master(r)
            r.commit('master work')
          }
        : undefined,
    })
    return runGuard(r, args, cwd ? cwd(r) : r.dir)
  })
}

function assertFinding(res, name) {
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes(name), res.stderr)
  assert.match(res.stderr, /only shrinks/)
  assert.match(res.stderr, /R-FN-02/)
}

// CONTROL: red
// GROUP: check-definer-list-always-passes, as-const-refused, trailing-comma-refused
test('fails a pull request that adds a name to the list', () => {
  assertFinding(gradePr(listFile(BASE), listFile([...BASE, 'new_fn'])), 'new_fn')
})

// GROUP: check-definer-list-always-passes, only-length-compared, as-const-refused,
// trailing-comma-refused
test('fails a pull request that replaces a name on the list with a new one', () => {
  assertFinding(gradePr(listFile(BASE), listFile([...BASE.slice(1), 'new_fn'])), 'new_fn')
})

// GROUP: check-definer-list-always-blocks, base-names-that-left-reported, as-const-refused,
// trailing-comma-refused
test('passes a pull request that removes a name from the list', () => {
  const res = gradePr(listFile(BASE), listFile(BASE.slice(1)))
  assert.equal(res.status, 0, res.stderr)
})

// CONTROL: green
// GROUP: check-definer-list-always-blocks, as-const-refused, trailing-comma-refused
test('passes a pull request that leaves the list unchanged', () => {
  const res = gradePr(listFile(BASE), listFile(BASE))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-blocks, absent-base-list-graded, as-const-refused,
// trailing-comma-refused
test('passes when the base has no list file, the first pull request', () => {
  const res = gradePr(null, listFile(BASE))
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-passes, deleted-list-passes, as-const-refused,
// trailing-comma-refused
test('fails a pull request that deletes the list file', () => {
  const res = gradePr(listFile(BASE), null)
  assert.equal(res.status, 1, res.stderr)
  assert.match(res.stderr, /keep the file/)
})

// GROUP: check-definer-list-always-blocks, pr-tip-graded-instead-of-merge, as-const-refused,
// trailing-comma-refused
test('passes when master removed a name after the branch point and the pull request keeps the file', () => {
  const res = gradePr(listFile(BASE), listFile(BASE), {
    master: (r) => r.write(LIST, listFile(BASE.filter((n) => n !== 'b_fn'))),
  })
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-passes, as-const-refused, trailing-comma-refused
test('fails when the merge brings back a name that master removed', () => {
  const res = withRepo((r) => {
    r.write(LIST, listFile(BASE))
    r.commit('list')
    r.git('checkout', '-qb', 'work')
    r.write('README.md', 'x\n')
    r.commit('pr')
    r.git('checkout', '-q', 'master')
    r.write(LIST, listFile(BASE.filter((n) => n !== 'b_fn')))
    r.commit('master removes b_fn')
    r.git('merge', '-q', '--no-ff', '--no-commit', 'work')
    r.write(LIST, listFile(BASE))
    r.commit('merge brings b_fn back')
    return runGuard(r, [MP])
  })
  assertFinding(res, 'b_fn')
})

// GROUP: could-not-run-swallowed
test('exits 2 on a checkout with no second parent', () =>
  withRepo((r) => {
    r.write(LIST, listFile(BASE))
    r.commit('list')
    assert.equal(runGuard(r, [MP]).status, 2)
  }))

// GROUP: could-not-run-swallowed
test('exits 2 when --base names a ref that does not exist', () =>
  withRepo((r) => {
    r.write(LIST, listFile(BASE))
    r.commit('list')
    assert.equal(runGuard(r, ['--base', 'no-such-ref']).status, 2)
  }))

// GROUP: check-definer-list-always-passes, as-const-refused, trailing-comma-refused
test('fails a new name with --base master', () =>
  withRepo((r) => {
    r.write(LIST, listFile(BASE))
    r.commit('list')
    r.git('checkout', '-qb', 'work')
    r.write(LIST, listFile([...BASE, 'new_fn']))
    r.commit('pr')
    assertFinding(runGuard(r, ['--base', 'master']), 'new_fn')
  }))

// GROUP: check-definer-list-always-passes, full-tree-dropped, as-const-refused,
// trailing-comma-refused
test('fails a new name when the guard runs from a subfolder', () => {
  const res = withRepo((r) => {
    r.write('apps/keep.txt', 'x\n')
    r.write(LIST, listFile(BASE))
    r.commit('list')
    mergeCheckout(r, {
      pr: () => {
        r.write('README.md', 'pull request\n')
        r.write(LIST, listFile([...BASE, 'new_fn']))
        r.commit('pr')
      },
    })
    return runGuard(r, [MP], `${r.dir}/apps`)
  })
  assertFinding(res, 'new_fn')
})
