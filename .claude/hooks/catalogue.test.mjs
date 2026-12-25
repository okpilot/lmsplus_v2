// Run: node --test .claude/hooks/catalogue.test.mjs
//
// Spawned behaviour of the rules-and-checks catalogue CLI in throwaway git repos (cwd = repo root).
// Source-reader tests live in catalogue-sources.test.mjs; real-repo and CI-freshness checks in catalogue.repo.test.mjs.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLI,
  functionItem,
  GUARD,
  RULE_BLOCK,
  rulesNaming,
  tableItem,
  VOCAB,
  WORKFLOW,
  withRepo,
} from './catalogue.testkit.mjs'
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

// MUTATION: a list of rules is cut
// GROUP: catalogue-always-blocks, build-not-written, q-rule-list-cut,
// q-rule-text-not-searched
test('q <category>, q <tag> and q <words> print a long list of rules in full', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      for (const term of ['R-MIG', 'database', 'procedural']) {
        const res = split(r, ['q', term])
        assert.equal(res.status, 0, res.err)
        assert.ok(res.out.length > 6000, `${term}: ${res.out.length} characters`)
        assert.equal(res.out.match(/^R-MIG-\d{2} \|/gm)?.length, 80, term)
        assert.equal(res.out.match(/^ {4}checks: CHK-DB-01 \(existing\)$/gm)?.length, 80, term)
      }
    },
    { files: { '.claude/skills/db/SKILL.md': rulesNaming('each procedural function', 80) } },
  ))

// MUTATION: the rules are searched with the schema or the arguments
// GROUP: catalogue-always-blocks, build-not-written, q-rules-searched-with-id,
// q-rule-text-not-searched, q-underscore-not-sure
test('q <item> gives the rules that hold its bare name, each one time', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      for (const term of ['add_order', 'public.add_order', 'private.add_order']) {
        const res = split(r, ['q', term])
        assert.equal(res.status, 0, res.err)
        assert.match(res.out, /^rules and checks: R-MIG-01, R-MIG-02$/m, term)
      }
    },
    {
      functions: [
        functionItem('private.add_order'),
        functionItem('public.add_order(p_id uuid)'),
        functionItem('public.add_order(p_id text)'),
      ],
      files: { '.claude/skills/db/SKILL.md': rulesNaming('add_order', 2) },
    },
  ))

/** One rule for each text, R-MIG-01 and up. */
const rulesWith = (texts) =>
  texts
    .map((text, i) =>
      RULE_BLOCK.replace('R-MIG-05', `R-MIG-0${i + 1}`).replace('each new function', text),
    )
    .join('\n')

// MUTATION: a part of a longer identifier is a hit, or a form of a sure name is not read
// GROUP: catalogue-always-blocks, build-not-written, q-longer-name-before, q-longer-name-after,
// q-underscore-not-sure, q-schema-not-sure, q-backticks-not-sure, q-arguments-kept,
// q-rules-searched-with-id, q-rule-text-not-searched, q-word-hits-dropped, q-first-hit-taken
test('q <item> gives the rules that surely name it apart from the rules with a common word', () =>
  withRepo(
    (r) => {
      assert.equal(r.run(['build']).status, 0)
      const word = (name) => `rules with the word "${name}", can mean something else: `
      const cases = {
        'public.users': ['rules and checks: R-MIG-01, R-MIG-02', `${word('users')}R-MIG-03`],
        'public.report': ['rules and checks: R-MIG-05'],
        'public.quiz_session': ['rules and checks: R-MIG-06'],
        'public.quiz_session_x': ['rules and checks: R-MIG-07'],
        'public.twin': ['rules and checks: none found by the script', `${word('twin')}R-MIG-09`],
        twin: ['rules and checks: R-MIG-09'],
        'public.carts': ['rules and checks: none found by the script', `${word('carts')}R-MIG-08`],
      }
      for (const [term, expected] of Object.entries(cases)) {
        const res = split(r, ['q', term])
        assert.equal(res.status, 0, res.err)
        assert.deepEqual(
          lines(res.out).filter((l) => l.startsWith('rules ')),
          expected,
          term,
        )
      }
    },
    {
      tables: ['users', 'quiz_session', 'quiz_session_x', 'carts', 'twin'].map((name) =>
        tableItem(`public.${name}`),
      ),
      functions: [functionItem('public.report(p_id uuid)'), functionItem('private.twin')],
      files: {
        '.claude/skills/db/SKILL.md': rulesWith([
          'the table public.users',
          'the table `users`',
          'all users',
          'superusers, users_x and users2',
          'public.report',
          'quiz_session',
          'quiz_session_x',
          'carts',
          'private.twin',
        ]),
      },
    },
  ))

const wide = {
  tables: [
    tableItem('public.wide', {
      columns: Array.from({ length: 20 }, (_, i) => ({
        name: `column_${i}`,
        type: 'uuid',
        nullable: true,
        default: null,
      })),
    }),
  ],
  files: { '.claude/skills/db/SKILL.md': rulesNaming('public.wide', 20) },
}

// MUTATION: --all without a group is ignored
// GROUP: catalogue-always-blocks, build-not-written, q-all-ignored,
// q-rule-text-not-searched
test('q <item> --all prints every member of every group and every rule id', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    const count = (args) => {
      const res = split(r, ['q', 'public.wide', ...args])
      assert.equal(res.status, 0, res.err)
      return [/^ {4}column_\d+/gm, /\bR-MIG-\d{2}\b/g].map((re) => res.out.match(re)?.length)
    }
    assert.deepEqual(count([]), [15, 15])
    assert.deepEqual(count(['--all']), [20, 20])
  }, wide))

// MUTATION: q exits 0 on no match, or the groups are not named
// GROUP: catalogue-always-blocks, build-not-written, q-no-match-exits-0, q-groups-not-named
test('q <item> --all <unknown group> exits 1 and names the groups of the item', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    const res = split(r, ['q', 'public.wide', '--all', 'colums'])
    assert.equal(res.status, 1, res.out)
    assert.deepEqual(lines(res.err), [
      'no match for "public.wide --all colums"',
      'groups of public.wide: columns, row-rules, triggers, rights, constraints, indexes, direct, indirect, trigger, other-row-rules, tables, uses',
    ])
  }, wide))

// MUTATION: --all before the term is accepted, or the usage text is left out
// GROUP: catalogue-always-blocks, build-not-written, q-all-before-term-accepted, usage-not-printed
test('a wrong command or --all before the term exits 2 and prints the usage with --all', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    for (const args of [['find'], ['q', '--all'], ['q', '--all', 'fixture_table']]) {
      const res = split(r, args)
      assert.equal(res.status, 2, `${args}: ${res.out}`)
      assert.match(res.err, /^usage: .*words\] \[--all\] \| q <table or function> --all <group>$/m)
    }
  }))

// MUTATION: --all on a term without a match lists the groups of no item
// GROUP: no-match-groups-of-no-item
test('q <unknown term> --all <group> exits 1 and lists the categories', () =>
  withRepo((r) => {
    assert.equal(r.run(['build']).status, 0)
    const res = split(r, ['q', 'nosuchthing', '--all', 'columns'])
    assert.equal(res.status, 1, res.out)
    assert.match(res.err, /^no match for "nosuchthing --all columns"$/m)
    assert.match(res.err, /\bCHK-DB\b/)
  }))
