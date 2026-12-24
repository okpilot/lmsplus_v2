// Run: node --test .claude/hooks/catalogue.test.mjs
//
// Spawned behaviour of the rules-and-checks catalogue CLI in throwaway git repos (cwd = repo root).
// Source-reader tests live in catalogue-sources.test.mjs; real-repo and CI-freshness checks in catalogue.repo.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { CLI, GUARD, RULE_BLOCK, VOCAB, WORKFLOW, withRepo } from './catalogue.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const byId = (items, id) => items.find((i) => i.id === id)

// AC3
// MUTATION: the blocking exit is forced to 0, so the planted violation builds
// CONTROL: red
// GROUP: catalogue-always-passes
test('fails the build when a mandatory guard source has no Check-id line', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /Check-id/)
      assert.match(res.out, /a-guard\.mjs/)
    },
    { guardTail: '// no id here' },
  ))

// AC1 (fixture shape)
// MUTATION: the build blocks on every input, so the clean fixture exits 1, or the catalogue file is not written
// CONTROL: green
// GROUP: catalogue-always-blocks, build-not-written
test('builds a catalogue with one check item per guard and exits 0', () =>
  withRepo((r) => {
    const res = r.run(['build'])
    assert.equal(res.status, 0, res.out)
    const item = byId(r.catalogue().checks, 'CHK-DB-01')
    assert.equal(item.description, 'Blocks bad migrations')
    assert.equal(item.file, GUARD)
    assert.equal(item.kind, 'guard')
    assert.deepEqual(item.tags, ['database'])
  }))

// AC11
// MUTATION: the build blocks on every input, or the catalogue file is not written
// GROUP: catalogue-always-blocks, build-not-written
test('q <id> prints the item with its linked rules', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = r.run(['q', 'CHK-DB-01'])
      assert.equal(res.status, 0)
      assert.match(res.out, /CHK-DB-01/)
      assert.match(res.out, /Blocks bad migrations/)
      assert.match(res.out, /R-MIG-05/)
    },
    { files: { '.claude/skills/db/SKILL.md': RULE_BLOCK } },
  ))

// AC11
// MUTATION: the build blocks on every input, or the catalogue file is not written
// GROUP: catalogue-always-blocks, build-not-written
test('q <tag> prints every item carrying the tag', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = r.run(['q', 'database'])
      assert.equal(res.status, 0)
      assert.match(res.out, /CHK-DB-01/)
      assert.match(res.out, /R-MIG-05/)
      assert.doesNotMatch(res.out, /CHK-TEST-01/)
    },
    {
      files: {
        '.claude/skills/db/SKILL.md': RULE_BLOCK,
        '.github/workflows/w.yml': WORKFLOW,
      },
    },
  ))

// AC11
// MUTATION: q exits 0 on no match, or the build blocks, or the catalogue file is not written
// GROUP: q-no-match-exits-0, catalogue-always-blocks, build-not-written
test('q exits 1 when nothing matches the term', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    assert.equal(r.run(['q', 'zzz-no-such-term']).status, 1)
  }))

// AC11
// MUTATION: q exits 1 instead of 2 when the catalogue file is missing
// GROUP: q-missing-catalogue-exits-1
test('q exits 2 when the catalogue file is missing', () =>
  withRepo((r) => {
    const res = r.run(['q', 'CHK-DB-01'])
    assert.equal(res.status, 2)
    assert.match(res.out, /catalogue/i)
  }))

const split = (r, args) => {
  const res = runNode('catalogue', [CLI, ...args], { cwd: r.dir })
  return { status: res.status, out: res.stdout, err: res.stderr }
}
const HEADER = 'categories (look up with: node .claude/hooks/catalogue.mjs q <category>)'
const CATEGORY_LINES = ['CHK-DB | 1 | database', 'CHK-TEST | 2 | tests', 'R-MIG | 1 | database']
const lines = (text) => text.split('\n').filter((l) => l !== '')
const listFiles = { '.claude/skills/db/SKILL.md': RULE_BLOCK, '.github/workflows/w.yml': WORKFLOW }

// AC12
// MUTATION: the build blocks on every input, or the catalogue file is not written, or the no-term branch is skipped, so an empty term prints every item, or the kinds are left out
// GROUP: catalogue-always-blocks, build-not-written, q-no-term-lists-no-categories,
// q-no-term-lists-no-kinds
test('q with no term or a blank term lists each category, then the count of each database kind', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      for (const args of [['q'], ['q', '']]) {
        const res = split(r, args)
        assert.equal(res.status, 0, res.err)
        const out = lines(res.out)
        assert.deepEqual(out.slice(0, 4), [HEADER, ...CATEGORY_LINES])
        const kinds = out.slice(4).join('\n')
        assert.match(kinds, /^\W*tables?\b\D*\b1\b/im)
        assert.match(kinds, /^\W*functions?\b\D*\b1\b/im)
      }
    },
    { files: listFiles },
  ))

// AC13
// MUTATION: the category step is removed, so the words search also prints the rule that names the id
// GROUP: catalogue-always-blocks, build-not-written, q-category-step-dropped
test('q <category> prints only its items, even when a rule of another area names its ids', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0, 'build')
      for (const term of ['R-MIG', 'r-mig']) {
        const res = r.run(['q', term])
        assert.equal(res.status, 0, res.out)
        assert.match(res.out, /R-MIG-05/)
        assert.doesNotMatch(res.out, /R-DOC-01/)
        assert.doesNotMatch(res.out, /CHK-TEST/)
      }
    },
    {
      vocab: {
        ...VOCAB,
        tags: [...VOCAB.tags, 'docs'],
        ruleAreas: { ...VOCAB.ruleAreas, DOC: { tags: ['docs'] } },
      },
      files: {
        ...listFiles,
        '.claude/skills/doc/SKILL.md':
          '### R-DOC-01 Docs rule\nRule: See R-MIG-05 before you write docs.\nCheck: not mechanisable: judgement call\n',
      },
    },
  ))

// AC14
// MUTATION: q exits 0 on no match, or prints no category list
// GROUP: catalogue-always-blocks, build-not-written, q-no-match-exits-0,
// q-no-match-lists-no-categories
test('q <unknown> exits 1 and lists the categories on stderr', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = split(r, ['q', 'zzz-no-such-term'])
      assert.equal(res.status, 1)
      const err = lines(res.err)
      assert.equal(err[0], 'no match for "zzz-no-such-term"')
      assert.deepEqual(err.slice(1), [HEADER, ...CATEGORY_LINES])
    },
    { files: listFiles },
  ))

// AC15
// MUTATION: the words search does not read the Rule: text
// GROUP: catalogue-always-blocks, build-not-written, q-rule-text-not-searched
test('q finds a rule by a word that occurs only in its Rule line', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = r.run(['q', 'procedural'])
      assert.equal(res.status, 0, res.out)
      assert.match(res.out, /R-MIG-05/)
    },
    {
      files: {
        '.claude/skills/db/SKILL.md': RULE_BLOCK.replace(
          'Before push, run each new function once.',
          'Apply the procedural gate.',
        ),
      },
    },
  ))

// AC16
// MUTATION: the words search does not read the places a check runs
// GROUP: catalogue-always-blocks, build-not-written, q-runs-not-searched
test('q finds a check by a word that occurs only in the places it runs', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = r.run(['q', 'zebra-hook'])
      assert.equal(res.status, 0, res.out)
      assert.match(res.out, /CHK-DB-01/)
    },
    {
      files: {
        'lefthook.yml': `pre-commit:\n  commands:\n    zebra-hook:\n      run: node ${GUARD}\n`,
      },
    },
  ))

// AC17
// MUTATION: q exits 0 on no match, or prints no category list
// GROUP: catalogue-always-blocks, build-not-written, q-no-match-exits-0,
// q-no-match-lists-no-categories
test('q undefined finds nothing, because no item holds that word', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const res = split(r, ['q', 'undefined'])
      assert.equal(res.status, 1)
      assert.equal(lines(res.err)[0], 'no match for "undefined"')
      assert.deepEqual(lines(res.err).slice(1), [HEADER, ...CATEGORY_LINES])
    },
    { files: listFiles },
  ))
