// Run: node --test .claude/hooks/catalogue.test.mjs
//
// Spawned behaviour of the rules-and-checks catalogue CLI in throwaway git repos (cwd = repo root).
// The real-repo and CI-freshness checks live in catalogue.repo.test.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'
import { GUARD, RULE_BLOCK, VOCAB, WORKFLOW, withRepo } from './catalogue.testkit.mjs'

const byId = (items, id) => items.find((i) => i.id === id)

// AC3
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
// CONTROL: green
// GROUP: catalogue-always-blocks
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

// AC4
test('fails the build when a check id uses an area not in the vocabulary', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /CHK-ZZZ-01/)
    },
    { guardTail: '// Check-id: CHK-ZZZ-01 — Unknown area' },
  ))

// AC4
test('fails the build when an area lists a tag not in the vocabulary', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /not-a-listed-tag/)
    },
    {
      vocab: { ...VOCAB, checkAreas: { ...VOCAB.checkAreas, DB: { tags: ['not-a-listed-tag'] } } },
    },
  ))

// AC4
test('fails the build when a check id is malformed', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /CHK-db-1/)
    },
    { guardTail: '// Check-id: CHK-db-1 — Bad shape' },
  ))

// AC4
test('fails the build when two sources declare the same check id', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /CHK-DB-01/)
      assert.match(res.out, /duplicate/i)
    },
    { files: { '.github/workflows/w.yml': WORKFLOW.replace('CHK-TEST-01', 'CHK-DB-01') } },
  ))

// AC5
test('fails the build when an existing check line names no CHK id', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /R-MIG-05/)
    },
    {
      files: {
        '.claude/skills/db/SKILL.md': RULE_BLOCK.replace(
          'existing check: CHK-DB-01',
          'existing check: `.claude/hooks/a-guard.mjs`',
        ),
      },
    },
  ))

// AC5
test('fails the build when a rule names a CHK id no source declares', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /CHK-DB-77/)
    },
    {
      files: {
        '.claude/skills/db/SKILL.md': RULE_BLOCK.replace('CHK-DB-01', 'CHK-DB-77'),
      },
    },
  ))

// AC6
test('links a rule to its checks and the check back to the rule', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const cat = r.catalogue()
      const rule = byId(cat.rules, 'R-MIG-05')
      assert.deepEqual(rule.checks, ['CHK-DB-01'])
      assert.equal(rule.checkStatus, 'existing')
      assert.equal(rule.file, '.claude/skills/db/SKILL.md')
      assert.deepEqual(byId(cat.checks, 'CHK-DB-01').enforces, ['R-MIG-05'])
    },
    { files: { '.claude/skills/db/SKILL.md': `# Skill\n\n${RULE_BLOCK}` } },
  ))

// AC7
test('derives workflow job and step items from Check-id comments with their files', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const checks = r.catalogue().checks
      const job = byId(checks, 'CHK-TEST-01')
      const step = byId(checks, 'CHK-TEST-02')
      assert.equal(job.kind, 'workflow-job')
      assert.match(job.file, /\.github\/workflows\/w\.yml/)
      assert.match(job.file, /unit/)
      assert.equal(step.kind, 'workflow-step')
      assert.match(step.file, /\.github\/workflows\/w\.yml/)
      assert.match(step.file, /Run guard step/)
    },
    { files: { '.github/workflows/w.yml': WORKFLOW } },
  ))

// AC11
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
test('q exits 1 when nothing matches the term', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    assert.equal(r.run(['q', 'zzz-no-such-term']).status, 1)
  }))

// AC11
test('q exits 2 when the catalogue file is missing', () =>
  withRepo((r) => {
    const res = r.run(['q', 'CHK-DB-01'])
    assert.equal(res.status, 2)
    assert.match(res.out, /catalogue/i)
  }))
