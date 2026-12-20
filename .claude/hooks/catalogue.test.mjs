// Run: node --test .claude/hooks/catalogue.test.mjs
//
// Spawned behaviour of the rules-and-checks catalogue CLI in throwaway git repos (cwd = repo root).
// Source-reader tests live in catalogue-sources.test.mjs; real-repo and CI-freshness checks in catalogue.repo.test.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'
import { GUARD, RULE_BLOCK, WORKFLOW, withRepo } from './catalogue.testkit.mjs'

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
