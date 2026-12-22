// Run: node --test .claude/hooks/catalogue-sources.test.mjs
//
// Spawned behaviour of the catalogue source readers (check ids, rule links, workflow runs) in
// throwaway git repos. The controls and the q command live in catalogue.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { CHECK_LINE, GUARD, RULE_BLOCK, VOCAB, WORKFLOW, withRepo } from './catalogue.testkit.mjs'

const byId = (items, id) => items.find((i) => i.id === id)

// AC4
// MUTATION: the unknown-area check is removed, so a check id with an area outside the vocabulary builds
// GROUP: unknown-area-not-detected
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
// MUTATION: the listed-tag check is removed, so an area tag outside the tag list builds
// GROUP: unknown-tag-not-detected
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
// MUTATION: the malformed-id check is removed, so a bad id shape is reported only as an unknown area
// GROUP: malformed-id-not-detected
test('fails the build when a check id is malformed', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /malformed check id "CHK-db-1"/)
    },
    { guardTail: '// Check-id: CHK-db-1 — Bad shape' },
  ))

// AC4
// MUTATION: the duplicate-id check is removed, so two sources with one id build
// GROUP: duplicate-id-not-detected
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
// MUTATION: the existing-check-names-no-id check is removed, so a path-only check line builds
// GROUP: path-only-existing-check-accepted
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
// MUTATION: the undeclared-id check is removed, so a rule linking a missing check builds
// GROUP: undeclared-check-id-accepted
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
// MUTATION: the check-to-rule back link is emptied, so the check lists no rule
// GROUP: rule-check-link-dropped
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

const stepsWorkflow = (stepYaml) => `name: W
on: push
jobs:
  unit:
    runs-on: ubuntu-latest
    steps:
${stepYaml}`

const runsOf = (r) => byId(r.catalogue().checks, 'CHK-DB-01').runs.join('\n')

// AC2
// MUTATION: commands on one line are not split, so the chained step is dropped as a test run
// GROUP: run-commands-not-split, folded-run-body-split-per-line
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
// MUTATION: step names keep their quotes, or a folded run body is read per line
// GROUP: step-name-quotes-kept, folded-run-body-split-per-line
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
// MUTATION: the malformed-JSON error is not recorded, so the build does not fail
// GROUP: malformed-json-not-reported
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
// MUTATION: the first Check-id line is used instead of the last
// GROUP: first-check-id-used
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
// MUTATION: the first Check-id line is used instead of the last
// GROUP: first-check-id-used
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

const ruleWith = (checkLine) => ({
  '.claude/skills/db/SKILL.md': RULE_BLOCK.replace('existing check: CHK-DB-01', checkLine),
})

// AC4
// MUTATION: a planned new check id is linked like an existing one
// GROUP: new-check-ids-linked
test('treats a planned new check as unlinked and builds', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const cat = r.catalogue()
      const rule = byId(cat.rules, 'R-MIG-05')
      assert.equal(rule.checkStatus, 'new')
      assert.deepEqual(rule.checks, [])
      assert.deepEqual(byId(cat.checks, 'CHK-DB-01').enforces, [])
    },
    { files: ruleWith('new check CHK-DOC-09 planned') },
  ))

// AC4
// MUTATION: the not-mechanisable-names-an-id check is removed, so the build passes
// GROUP: not-mechanisable-check-id-accepted
test('fails the build naming the rule when a not-mechanisable line carries a CHK id', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 1)
      assert.match(res.out, /R-MIG-05/)
    },
    { files: ruleWith('not mechanisable: judgement call, see CHK-DB-01') },
  ))

const foldedStep = (header) =>
  stepsWorkflow(
    `      - name: Folded step\n        run: ${header}\n          node --test x.test.mjs\n          .claude/hooks/a-guard.mjs\n` +
      '      - name: Real step\n        run: node .claude/hooks/a-guard.mjs\n',
  )

// AC5
// MUTATION: a folded run body is split per line, so the node --test argument line counts as a guard run
// GROUP: folded-run-body-split-per-line
test('does not list a folded run step whose guard path is an argument of node --test', () => {
  for (const header of ['>-', '>'])
    withRepo(
      (r) => {
        assert.equal(r.run(['build']).status, 0)
        assert.match(runsOf(r), /step Real step/)
        assert.doesNotMatch(runsOf(r), /step Folded step/)
      },
      { files: { '.github/workflows/w.yml': foldedStep(header) } },
    )
})

// Each test below plants ONE problem, so the exit and the exact message prove that one check.
const pipelineWith = (guards) => ({
  '.claude/pipeline.json': JSON.stringify({ guards: { _: 'x', ...guards } }),
})
const buildFails = (message, opts) =>
  withRepo((r) => {
    const res = r.run(['build'])
    assert.equal(res.status, 1, res.out)
    assert.match(res.out, message)
  }, opts)

// AC3
// MUTATION: the A-Z-only area check is removed, so a lower-case area key in vocabulary.json builds
// GROUP: area-key-not-a-z-accepted
test('fails the build when a vocabulary area key is not A-Z only', () => {
  for (const group of ['ruleAreas', 'checkAreas'])
    buildFails(/area "Mig" is not A-Z only/, {
      vocab: { ...VOCAB, [group]: { ...VOCAB[group], Mig: { tags: ['database'] } } },
    })
})

// AC3
// MUTATION: the missing-vocabulary check is removed, so a deleted vocabulary.json builds
// GROUP: vocabulary-missing-accepted
test('fails the build and says missing when vocabulary.json does not exist', () =>
  withRepo(
    (r) => {
      r.git('rm', '-q', '-f', '--', '.claude/catalogue/vocabulary.json')
      const res = r.run(['build'])
      assert.equal(res.status, 1, res.out)
      assert.match(res.out, /vocabulary\.json: missing/)
    },
    { files: pipelineWith({ [GUARD]: { exempt: 'fixture has no checks' } }) },
  ))

// AC3
// MUTATION: the guard-source-missing check is removed, so a guard path with no file builds
// GROUP: guard-source-missing-accepted
test('fails the build when a guard named in pipeline.json has no source file', () =>
  buildFails(/\.claude\/hooks\/gone\.mjs: guard source is missing/, {
    files: pipelineWith({ '.claude/hooks/gone.mjs': { base: 'gone', suites: [] } }),
  }))

// AC3
// MUTATION: the misplaced-Check-id check is removed, so a workflow Check-id above no job or step builds
// GROUP: workflow-misplaced-check-id-accepted
test('fails the build when a workflow Check-id is not directly above a job key or step name', () =>
  buildFails(/w\.yml:5: Check-id is not directly above a job key or a step name/, {
    files: {
      '.github/workflows/w.yml': `name: W
on: push
jobs:
  unit:
    # Check-id: CHK-TEST-03 — Misplaced
    runs-on: ubuntu-latest
`,
    },
  }))

// AC3
// MUTATION: the no-Check-line check is removed, so a rule with no Check: line builds
// GROUP: rule-without-check-line-accepted
test('fails the build when a rule has no Check line', () =>
  buildFails(/R-MIG-05 has no Check: line/, {
    files: { '.claude/skills/db/SKILL.md': RULE_BLOCK.replace(/^Check:.*\n/m, '') },
  }))

// AC3
// MUTATION: the unknown-status check is removed, so a Check: line with no known status builds
// GROUP: rule-unknown-status-accepted
test('fails the build when a rule Check line starts with no known status', () =>
  buildFails(/R-MIG-05 Check: line starts with no known status/, {
    files: {
      '.claude/skills/db/SKILL.md':
        ruleWith('bogus status CHK-DB-01')['.claude/skills/db/SKILL.md'],
    },
  }))

// AC3
// MUTATION: the no-description check is removed, so a Check-id with no description builds
// GROUP: missing-description-accepted
test('fails the build when a check id has no description', () =>
  buildFails(/CHK-DB-01 has no description/, { guardTail: '// Check-id: CHK-DB-01' }))

const ruleHead =
  '### R-MIG-05 Run every new function before push\nRule: Before push, run each new function once.\n'
const ruleFile = (tail) => ({ '.claude/skills/db/SKILL.md': ruleHead + tail })
const NO_CHECK = /R-MIG-05 has no Check: line/

// #2252 item 5
// MUTATION: any heading closes a rule block, so a Check line under a sub-heading is lost
// GROUP: rule-block-closed-by-any-heading
test('keeps a rule block open across a sub-heading so a later Check line counts', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-05')
      assert.equal(rule.checkStatus, 'existing')
      assert.deepEqual(rule.checks, ['CHK-DB-01'])
    },
    { files: ruleFile('#### Example\nSample text.\nCheck: existing check: CHK-DB-01\n') },
  ))

// #2252 item 5
// MUTATION: a rule block is never closed, so a Check line under a level 2 or 3 heading counts
// GROUP: rule-block-never-closed
test('ends a rule block at the next heading of level 3 or higher', () => {
  for (const heading of ['## Notes', '### Not a rule'])
    buildFails(NO_CHECK, { files: ruleFile(`${heading}\nCheck: existing check: CHK-DB-01\n`) })
})

// #2252 item 13
// MUTATION: fence lines are added to the block, or a fence never opens, so the fenced Check line counts
// GROUP: fence-never-opens, fence-lines-added-to-block
test('ignores a Check line inside a fenced code block', () =>
  buildFails(NO_CHECK, {
    files: ruleFile('```text\nCheck: existing check: CHK-DB-01\n```\n'),
  }))

// #2252 item 13
// MUTATION: fence lines are added to the block, or a fence never opens, so the fenced Check line wins
// GROUP: fence-never-opens, fence-lines-added-to-block
test('uses the Check line after a fenced code block, not the one inside it', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-05')
      assert.equal(rule.checkStatus, 'existing')
      assert.deepEqual(rule.checks, ['CHK-DB-01'])
    },
    {
      files: ruleFile(
        '```text\nCheck: new check CHK-DOC-09 planned\n```\nCheck: existing check: CHK-DB-01\n',
      ),
    },
  ))

// #2252 item 13
// MUTATION: a shorter fence closes a longer one
// GROUP: fence-closes-on-shorter-fence, fence-never-opens, fence-lines-added-to-block
test('closes a backtick fence only on a fence at least as long', () =>
  buildFails(NO_CHECK, {
    files: ruleFile('````text\n```\nCheck: existing check: CHK-DB-01\n````\n'),
  }))

// #2252 item 13
// MUTATION: a backtick fence closes a tilde fence
// GROUP: fence-closes-on-other-character, fence-never-opens, fence-lines-added-to-block
test('closes a tilde fence only on a tilde fence', () =>
  buildFails(NO_CHECK, {
    files: ruleFile('~~~text\n```\nCheck: existing check: CHK-DB-01\n~~~\n'),
  }))

// #2252 item 13
// MUTATION: a fence opens at any indent, so an indented marker swallows the next rule
// GROUP: fence-opens-at-any-indent
test('does not open a fence on a marker indented four spaces', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-06')
      assert.equal(rule?.checkStatus, 'existing')
      assert.deepEqual(rule?.checks, ['CHK-DB-01'])
    },
    {
      files: {
        '.claude/skills/db/SKILL.md': `${RULE_BLOCK}    \`\`\`\n\n### R-MIG-06 Second rule\nRule: Second rule text.\nCheck: existing check: CHK-DB-01\n`,
      },
    },
  ))

// #2252 review r1 finding 1
// MUTATION: a fence still open at end of file is not reported, so later rules vanish silently
// GROUP: unclosed-fence-not-reported, fence-never-opens
test('fails the build and names the opening line when a code fence is never closed', () =>
  buildFails(/\.claude\/skills\/db\/SKILL\.md:3: unclosed code fence/, {
    files: ruleFile('```text\nCheck: existing check: CHK-DB-01\n'),
  }))

// #2252 review r1 finding 2
// MUTATION: a rule heading must start at column 0, so an indented one closes the block and the rule vanishes
// GROUP: rule-heading-column-zero-only
test('opens a rule block on a rule heading indented up to three spaces', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-05')
      assert.equal(rule?.checkStatus, 'existing')
      assert.deepEqual(rule?.checks, ['CHK-DB-01'])
    },
    {
      files: {
        '.claude/skills/db/SKILL.md':
          '   ### R-MIG-05 Run every new function before push\nRule: Before push, run each new function once.\nCheck: existing check: CHK-DB-01\n',
      },
    },
  ))

// #2252 review r1 finding 3
// MUTATION: a setext underline line closes a rule block, so a Check line after it is lost
// GROUP: setext-underline-closes-block
test('keeps a rule block open across a setext underline line', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-05')
      assert.equal(rule?.checkStatus, 'existing')
      assert.deepEqual(rule?.checks, ['CHK-DB-01'])
    },
    { files: ruleFile('\nNotes\n-----\nCheck: existing check: CHK-DB-01\n') },
  ))

const SKILL = '.claude/skills/db/SKILL.md'
const RULE_TEXT = 'Before push, run each new function once.'
const noRule = (message, rule) =>
  buildFails(message, { files: { [SKILL]: RULE_BLOCK.replace(/^Rule:.*\n/m, rule) } })

// AC7
// MUTATION: the Rule: text is not stored in the rule item
// GROUP: rule-text-not-stored
test('stores the Rule line text in the rule item, right after the title', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      const rule = byId(r.catalogue().rules, 'R-MIG-05')
      assert.equal(rule.rule, RULE_TEXT)
      const keys = Object.keys(rule)
      assert.equal(keys[keys.indexOf('title') + 1], 'rule')
    },
    { files: { [SKILL]: RULE_BLOCK } },
  ))

// AC7
// MUTATION: the Rule: text is not stored, or a fenced Rule: line counts
// GROUP: rule-text-not-stored, fence-never-opens, fence-lines-added-to-block
test('ignores a Rule line inside a fenced code block', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, 'The real rule text.')
    },
    {
      files: {
        [SKILL]:
          '### R-MIG-05 Title\n```text\nRule: fenced text\n```\nRule: The real rule text.\nCheck: existing check: CHK-DB-01\n',
      },
    },
  ))

// AC8
// MUTATION: the no-Rule-line check is removed, so a rule with no Rule: line builds
// GROUP: rule-without-rule-line-accepted
test('fails the build when a rule has no Rule line', () =>
  noRule(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 has no Rule: line/, ''))

// AC8
// MUTATION: the no-Rule-line check is removed, so a rule with an empty Rule: line builds
// GROUP: rule-without-rule-line-accepted
test('fails the build when a rule has an empty Rule line', () =>
  noRule(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 has no Rule: line/, 'Rule:   \n'))

// Review r1 findings 1 and 2
// MUTATION: the more-than-one-line check is removed, so a second Rule: line is lost and the rule builds
// GROUP: second-field-line-accepted
test('fails the build when a rule has a second Rule line', () =>
  buildFails(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 has more than one Rule: line/, {
    files: { [SKILL]: RULE_BLOCK.replace(/^Why:/m, 'Rule: A second rule text.\nWhy:') },
  }))

// Review r1 findings 1 and 2
// MUTATION: the more-than-one-line check is removed, so a second Check: line is lost and the rule builds
// GROUP: second-field-line-accepted
test('fails the build when a rule has a second Check line', () =>
  buildFails(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 has more than one Check: line/, {
    files: ruleWith('existing check: CHK-DB-01\nCheck: existing check: CHK-DB-01'),
  }))

// Review r1 findings 1 and 2
// MUTATION: the one-line check is removed, so a wrapped Rule: text is stored cut short
// GROUP: wrapped-field-line-accepted
test('fails the build when a Rule line goes on to a second line', () =>
  buildFails(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 Rule: text must be on one line/, {
    files: { [SKILL]: RULE_BLOCK.replace(/^Why:/m, 'and again after each edit.\nWhy:') },
  }))

// Review r1 findings 1 and 2
// MUTATION: the one-line check is removed, so a CHK id on the second line of a Check: text is lost
// GROUP: wrapped-field-line-accepted
test('fails the build when a Check line goes on to a second line', () =>
  buildFails(/\.claude\/skills\/db\/SKILL\.md:1: rule R-MIG-05 Check: text must be on one line/, {
    files: ruleWith('existing check: CHK-DB-01,\nCHK-DB-02'),
  }))

// Review r1 findings 1 and 2
// MUTATION: a blank line after a field line counts as wrapped text, or the Rule: text is not stored
// GROUP: blank-after-field-line-rejected, rule-text-not-stored
test('builds when a blank line and more text follow the Rule line', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, RULE_TEXT)
    },
    { files: { [SKILL]: RULE_BLOCK.replace(/^Why:/m, '\nMore text.\nWhy:') } },
  ))

// Review r1 findings 1 and 2
// MUTATION: a fence never opens, or the Rule: text is not stored, so fenced text counts as wrapped text
// GROUP: fence-never-opens, rule-text-not-stored
test('builds when a fenced code block stands between the Rule line and a field line', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, RULE_TEXT)
    },
    { files: { [SKILL]: RULE_BLOCK.replace(/^Why:/m, '```text\nSample.\n```\nWhy:') } },
  ))

// AC9
test('names the q command and the categories step in the catalogue header line', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    assert.equal(
      r.catalogue()._,
      'generated by node .claude/hooks/catalogue.mjs build; do not edit; to look up a rule or a check run: node .claude/hooks/catalogue.mjs q (lists the categories), then q <category>',
    )
  }))

const HEAD = '### R-MIG-05 Run every new function before push\n'
const CHK = 'Check: existing check: CHK-DB-01\n'
const blockFile = (body) => ({ [SKILL]: `${HEAD}${body}` })
const COLUMN_ONE =
  /\.claude\/skills\/db\/SKILL\.md:\d+: rule R-MIG-05 [^\n]*line must start at the first column/

// #2252 AC1
// MUTATION: the open regular expression returns, so an unknown label ends the Rule: field
// GROUP: unknown-label-ends-field
test('fails the build when an Exception line follows the Rule line', () =>
  buildFails(/rule R-MIG-05 Rule: text must be on one line/, {
    files: blockFile(`Rule: a\nException: b\n${CHK}`),
  }))

// #2252 AC2
// MUTATION: the open regular expression returns, so an unknown label ends the Check: field
// GROUP: unknown-label-ends-field
test('fails the build when an Also line follows the Check line', () =>
  buildFails(/rule R-MIG-05 Check: text must be on one line/, {
    files: blockFile('Rule: a\nCheck: existing check: CHK-DB-01,\nAlso: CHK-DB-02\n'),
  }))

// #2252 AC3
// MUTATION: the new column-one check never fires
// GROUP: indented-field-line-accepted
test('fails the build when a second Check line has one leading space', () =>
  buildFails(/rule R-MIG-05 Check: line must start at the first column/, {
    files: blockFile(`Rule: a\n${CHK} Check: existing check: CHK-DB-01\n`),
  }))

// #2252 AC3
// MUTATION: the new column-one check never fires
// GROUP: indented-field-line-accepted
test('fails the build when a Rule line is indented with a tab', () =>
  buildFails(COLUMN_ONE, { files: blockFile(`Rule: a\n\tRule: b\n${CHK}`) }))

// #2252 AC3
// MUTATION: the new column-one check never fires
// GROUP: indented-field-line-accepted
test('fails the build when a Rule line is indented with four spaces', () =>
  buildFails(COLUMN_ONE, { files: blockFile(`Rule: a\n    Rule: b\n${CHK}`) }))

for (const form of [
  '- Rule: b',
  '* Rule: b',
  '+ Rule: b',
  '1. Rule: b',
  '1) Rule: b',
  '> Rule: b',
  '**Rule:** b',
]) {
  // #2252 AC3
  // MUTATION: the check accepts a list marker or bold before the label
  // GROUP: list-field-line-accepted
  test(`fails the build when a Rule line is written as "${form}"`, () =>
    buildFails(COLUMN_ONE, { files: blockFile(`Rule: a\n${form}\n${CHK}`) }))
}

// #2252 AC3
// MUTATION: the check accepts a list marker or bold before the label
// GROUP: list-field-line-accepted
test('fails the build when a Check line is written in bold', () =>
  buildFails(/rule R-MIG-05 Check: line must start at the first column/, {
    files: blockFile(`Rule: a\n${CHK}**Check:** existing check: CHK-DB-01\n`),
  }))

// #2252 AC4
// MUTATION: a fence does not separate the lines above and below it
// GROUP: fence-does-not-separate
test('builds when normal text follows a fenced block below the Rule line', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, 'a')
    },
    { files: blockFile(`Rule: a\n\`\`\`text\nsample\n\`\`\`\nSome normal text.\n${CHK}`) },
  ))

// #2252 AC5
// MUTATION: the one-line check is removed, so the wrapped text under the Rule: line builds
// GROUP: wrapped-field-line-accepted
test('fails the build when normal text sits under the Rule line before a fenced block', () =>
  buildFails(/rule R-MIG-05 Rule: text must be on one line/, {
    files: blockFile(`Rule: a\nnormal text\n\`\`\`text\nsample\n\`\`\`\n${CHK}`),
  }))

// #2252 AC6
// MUTATION: fence lines are added to the block, so the indented Check line inside the fence is checked
// GROUP: fence-lines-added-to-block
test('builds when an indented Check line sits inside a fenced block', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, 'a')
    },
    { files: blockFile(`Rule: a\n\`\`\`text\n  Check: sample\n\`\`\`\n${CHK}`) },
  ))

// #2252 F4
for (const name of ['Why', 'Check', 'Derive', 'Sources']) {
  // #2252 AC7
  // MUTATION: the closed label list drops its names, so no other field ends the Rule: field
  // GROUP: field-name-dropped
  test(`builds when a ${name} line follows the Rule line`, () =>
    withRepo(
      (r) => {
        const res = r.run(['build'])
        assert.equal(res.status, 0, res.out)
      },
      {
        files: blockFile(
          name === 'Check'
            ? `Rule: a\n${CHK}`
            : `Rule: a\n${name}: ${name === 'Derive' ? 'none' : 'x'}\n${CHK}`,
        ),
      },
    ))
}

// #2252 F1
for (const [form, body] of [
  ['- [ ] Check: x', `Rule: a\n${CHK}- [ ] Check: x\n`],
  ['- [x] Check: x', `Rule: a\n${CHK}- [x] Check: x\n`],
  ['__Check:__ x', `Rule: a\n${CHK}__Check:__ x\n`],
  ['**Check**: x', `Rule: a\n${CHK}**Check**: x\n`],
  ['a blank line and a level-four heading Check: x', `Rule: a\n${CHK}\n#### Check: x\n`],
  ['a level-four heading Rule: b below Rule: a', `Rule: a\n#### Rule: b\n${CHK}`],
]) {
  // MUTATION: the check accepts only a list marker or bold before the label
  // GROUP: list-field-line-accepted
  test(`fails the build when a field line is written as "${form}"`, () =>
    buildFails(COLUMN_ONE, { files: blockFile(body) }))
}

// #2252 F3
// MUTATION: the check also accepts letters before the label, so a line of normal text with Check: after words is rejected
// GROUP: label-after-text-rejected
test('builds when a line of normal text has a letter before Check:', () =>
  withRepo(
    (r) => {
      const res = r.run(['build'])
      assert.equal(res.status, 0, res.out)
      assert.equal(byId(r.catalogue().rules, 'R-MIG-05').rule, 'a')
    },
    { files: blockFile(`Rule: a\n${CHK}\nSee the Check: line.\n`) },
  ))
