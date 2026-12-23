// Run: node --test .claude/hooks/check-definer-list.test.mjs
//
// R-FN-02: the list of definer functions in `public` only shrinks. Usage and list parsing of the
// guard. Git-facing cases: check-definer-list.repo.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { LIST, listFile, MP, runGuard } from './check-definer-list.testkit.mjs'
import { withRepo } from './check-migration-immutable.testkit.mjs'

/** Grade HEAD (a merge checkout) whose list text is `text`; the base list is `a_fn, b_fn`. */
function gradeText(text) {
  return withRepo((r) => {
    r.write(LIST, listFile(['a_fn', 'b_fn']))
    r.commit('list')
    r.git('checkout', '-qb', 'work')
    r.write(LIST, text)
    r.commit('pr')
    r.git('checkout', '-q', 'master')
    r.write('README.md', 'x\n')
    r.commit('master work')
    r.git('merge', '-q', '--no-ff', 'work', '-m', 'merge')
    return runGuard(r, [MP])
  })
}

// GROUP: usage-error-passes
test('exits 2 with usage when no flag is given', () =>
  withRepo((r) => {
    const res = runGuard(r, [])
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /usage/i)
  }))

// GROUP: usage-error-passes
test('exits 2 when --base has no ref', () =>
  withRepo((r) => {
    const res = runGuard(r, ['--base'])
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /usage/i)
  }))

// GROUP: usage-error-passes
test('exits 2 on an unknown flag', () =>
  withRepo((r) => {
    const res = runGuard(r, ['--bogus'])
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /usage/i)
  }))

// GROUP: usage-error-passes
test('exits 2 when --base-merge-parent is combined with --base', () =>
  withRepo((r) => {
    const res = runGuard(r, [MP, '--base', 'master'])
    assert.equal(res.status, 2, res.stderr)
    assert.match(res.stderr, /usage/i)
  }))

// GROUP: check-definer-list-always-blocks, as-const-refused, trailing-comma-refused
test('reads a list that holds names on one line', () => {
  const res = gradeText("export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = ['a_fn', 'b_fn'] as const\n")
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-blocks, as-const-refused, type-annotation-refused,
// double-quotes-refused, trailing-comma-refused
test('reads a list with a trailing comma, double quotes and a type annotation', () => {
  const res = gradeText(
    'export const KNOWN_PUBLIC_DEFINER_FUNCTIONS: readonly string[] = [\n  \'a_fn\',\n  "b_fn",\n]\n',
  )
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-passes, as-const-refused, trailing-comma-refused,
// digits-refused, leading-underscore-refused
test('reads names that hold digits and a leading underscore', () => {
  const res = withRepo((r) => {
    r.write(LIST, listFile(['_grade_v2']))
    r.commit('list')
    r.git('checkout', '-qb', 'work')
    r.write(LIST, listFile(['_grade_v2', '_grade_v3']))
    r.commit('pr')
    r.git('checkout', '-q', 'master')
    r.write('README.md', 'x\n')
    r.commit('master work')
    r.git('merge', '-q', '--no-ff', 'work', '-m', 'merge')
    return runGuard(r, [MP])
  })
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes('_grade_v3'), res.stderr)
})

// GROUP: could-not-run-swallowed
test('exits 2 when the list holds a spread', () => {
  const res = gradeText(
    "const other = ['x']\nexport const KNOWN_PUBLIC_DEFINER_FUNCTIONS = [...other, 'a_fn'] as const\n",
  )
  assert.equal(res.status, 2, res.stderr)
})

// GROUP: could-not-run-swallowed, item-not-checked, unquoted-items-skipped
test('exits 2 when the list holds a comment', () => {
  const res = gradeText(
    "export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = [\n  'a_fn',\n  // 'b_fn',\n] as const\n",
  )
  assert.equal(res.status, 2, res.stderr)
})

// GROUP: could-not-run-swallowed, item-not-checked, unquoted-items-skipped
test('exits 2 when the list holds a call or other code', () => {
  const res = gradeText(
    "export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = ['a_fn', String('b_fn')] as const\n",
  )
  assert.equal(res.status, 2, res.stderr)
})

// GROUP: could-not-run-swallowed, code-after-list-accepted
test('exits 2 when code follows the list', () => {
  const res = gradeText(
    "export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = ['a_fn', 'b_fn'].concat(['c_fn'])\n",
  )
  assert.equal(res.status, 2, res.stderr)
})

const HEAD_COMMENT = '/** The definer functions that may stay in `public`. */\n'

// GROUP: check-definer-list-always-blocks, as-const-refused, trailing-comma-refused,
// head-comment-refused
test('reads a list under a head comment, as in the real file', () => {
  const res = gradeText(`${HEAD_COMMENT}${listFile(['a_fn', 'b_fn'])}`)
  assert.equal(res.status, 0, res.stderr)
})

// GROUP: check-definer-list-always-passes, as-const-refused, trailing-comma-refused,
// head-comment-refused
test('fails a new name under a head comment', () => {
  const res = gradeText(`${HEAD_COMMENT}${listFile(['a_fn', 'b_fn', 'new_fn'])}`)
  assert.equal(res.status, 1, res.stderr)
  assert.ok(res.stderr.includes('new_fn'), res.stderr)
})

// GROUP: could-not-run-swallowed, code-after-list-accepted, start-anchor-dropped
test('exits 2 when a commented-out copy of the old list follows a list with a new name', () => {
  const res = gradeText(
    `${listFile(['a_fn', 'b_fn', 'new_fn'])}\n// export const KNOWN_PUBLIC_DEFINER_FUNCTIONS = ['a_fn', 'b_fn'] as const\n`,
  )
  assert.equal(res.status, 2, res.stderr)
})
