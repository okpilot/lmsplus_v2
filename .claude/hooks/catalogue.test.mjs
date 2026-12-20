// Run: node --test .claude/hooks/catalogue.test.mjs
//
// Spawned behaviour of the rules-and-checks catalogue CLI in throwaway git repos (cwd = repo root).
// The real-repo and CI-freshness checks live in catalogue.repo.test.mjs.

import assert from 'node:assert/strict'
import test from 'node:test'
import { CHECK_LINE, GUARD, RULE_BLOCK, VOCAB, WORKFLOW, withRepo } from './catalogue.testkit.mjs'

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

const stepsWorkflow = (stepYaml) => `name: W
on: push
jobs:
  unit:
    runs-on: ubuntu-latest
    steps:
${stepYaml}`

const runsOf = (r) => byId(r.catalogue().checks, 'CHK-DB-01').runs.join('\n')

// AC2
test('lists a step that runs the guard after a node --test command on the same line', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      assert.match(runsOf(r), /step Chained step/)
    },
    {
      files: {
        '.github/workflows/w.yml': stepsWorkflow(
          '      - name: Chained step\n        run: node --test g.test.mjs && node .claude/hooks/a-guard.mjs\n',
        ),
      },
    },
  ))

// AC2
test('lists a step that runs the guard on a line after a node --test command', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      assert.match(runsOf(r), /step Multiline step/)
    },
    {
      files: {
        '.github/workflows/w.yml': stepsWorkflow(
          '      - name: Multiline step\n        run: |\n          node --test g.test.mjs\n          node .claude/hooks/a-guard.mjs\n',
        ),
      },
    },
  ))

// AC2
test('does not list a step whose only command is a node --test run of the guard suite', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      assert.doesNotMatch(runsOf(r), /step Tests only step/)
    },
    {
      files: {
        '.github/workflows/w.yml': stepsWorkflow(
          '      - name: Tests only step\n        run: node --test .claude/hooks/a-guard.test.mjs\n      - name: Real step\n        run: node .claude/hooks/a-guard.mjs\n',
        ),
      },
    },
  ))

// AC3
test('uses the same unquoted step name in the guard runs label and the workflow item', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const runs = runsOf(r)
      assert.match(runs, /step Quoted step$/m)
      assert.doesNotMatch(runs, /["']/)
      const item = byId(r.catalogue().checks, 'CHK-TEST-02')
      assert.match(item.file, /step Quoted step$|Quoted step/)
      assert.doesNotMatch(item.file, /["']/)
    },
    {
      files: {
        '.github/workflows/w.yml': WORKFLOW.replace(
          '- name: Run guard step',
          '- name: "Quoted step"',
        ),
      },
    },
  ))

// AC4
test('fails the build and names the file when vocabulary.json is malformed', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1, res.out)
      assert.match(res.out, /vocabulary\.json/)
    },
    { files: { '.claude/catalogue/vocabulary.json': '{ not json' } },
  ))

// AC5
test('uses the last Check-id line of a guard', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const ids = r.catalogue().checks.map((c) => c.id)
      assert.ok(ids.includes('CHK-DB-02'))
      assert.ok(!ids.includes('CHK-DB-01'))
    },
    { guardTail: `${CHECK_LINE}\n// Check-id: CHK-DB-02 — Last line wins` },
  ))

// AC5
test('uses the last Check-id line of a .github/scripts check script', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0, 'build')
      const ids = r.catalogue().checks.map((c) => c.id)
      assert.ok(ids.includes('CHK-DB-03'))
      assert.ok(!ids.includes('CHK-DB-02'))
    },
    {
      files: {
        '.github/scripts/check-x.sh':
          '#!/bin/sh\n# Check-id: CHK-DB-02 — First line\n# Check-id: CHK-DB-03 — Last line wins\nexit 0\n',
      },
    },
  ))
