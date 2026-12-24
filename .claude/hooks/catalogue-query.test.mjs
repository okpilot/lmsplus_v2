// Run: node --test .claude/hooks/catalogue-query.test.mjs
//
// The answer of `q` for database items (#2251, PR 1), spawned.
//
// Format the suite expects: a group starts on its own line with its name (columns, row rules,
// triggers, direct functions, indirect functions) and its count, or "none found by the script".
// `--all <group>` takes columns, row-rules, triggers, direct or indirect.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  CLI,
  FUNCTIONS_FILE,
  functionItem,
  RULE_BLOCK,
  ruleEntry,
  TABLES_FILE,
  tableItem,
  withRepo,
} from './catalogue.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const q = (cwd, ...args) => {
  const res = runNode('catalogue q', [CLI, 'q', ...args], { cwd })
  return { status: res.status, out: res.stdout, err: res.stderr }
}
/** withRepo with catalogue.json built, so only the database files decide the answer. */
const withBuilt = (fn, options) =>
  withRepo((r) => {
    const res = r.run(['build'])
    assert.equal(res.status, 0, res.out)
    return fn(r)
  }, options)

const group = (name, count) => new RegExp(`^\\W*${name}\\b[^\\n\\d]*\\b${count}\\b`, 'im')
/** The text from one group line to the next. */
const section = (out, name) => {
  const all = out.split('\n')
  const at = all.findIndex((l) => new RegExp(`^\\W*${name}\\b`, 'i').test(l))
  assert.ok(at >= 0, `no group "${name}" in:\n${out}`)
  const rest = all.slice(at + 1)
  const end = rest.findIndex((l) =>
    /^\W*(columns|row rules|triggers|direct functions|indirect functions)\b/i.test(l),
  )
  return [all[at], ...rest.slice(0, end < 0 ? undefined : end)].join('\n')
}

// Real repo, AC1.
// MUTATION: only one step is followed, or a name needs its schema, or the missing code part is
// not named
// GROUP: indirect-not-followed, name-without-schema-not-found, code-limit-not-named
test('q quiz_sessions shows columns, row rules, triggers and functions, and says code is not covered', () => {
  const res = q(ROOT, 'quiz_sessions')
  assert.equal(res.status, 0, res.err)
  assert.match(res.out, /public\.quiz_sessions/)
  assert.match(res.out, group('columns', '[1-9]\\d*'))
  assert.match(res.out, group('row rules', 4))
  for (const name of ['students_select_sessions', 'students_update_sessions']) {
    assert.match(res.out, new RegExp(name))
  }
  assert.match(res.out, group('triggers', 4))
  assert.match(res.out, /trg_quiz_sessions_immutable_columns/)
  assert.match(res.out, group('direct functions', '[1-9]\\d*'))
  assert.match(res.out, group('indirect functions', '[1-9]\\d*'))
  assert.match(
    res.out,
    /code\b[^\n]*\bnot (yet )?(covered|built)|not (yet )?(covered|built)[^\n]*\bcode\b/i,
  )
})

// Real repo, AC2.
// MUTATION: only one step is followed, or a name needs its schema, or the rule ids are left out
// GROUP: indirect-not-followed, name-without-schema-not-found, rule-ids-dropped
test('q is_admin shows its functions, its 29 row rules and the rule that names it', () => {
  const res = q(ROOT, 'is_admin')
  assert.equal(res.status, 0, res.err)
  assert.match(res.out, /public\.is_admin/)
  assert.match(res.out, group('direct functions', '[1-9]\\d*'))
  assert.match(res.out, group('indirect functions', '[1-9]\\d*'))
  assert.match(res.out, group('row rules', 29))
  assert.match(res.out, /\bR-ACCESS-03\b/)
})

// AC4: every group is larger than the cap.
const long = (prefix, i) => `${prefix}_${'x'.repeat(40)}_${String(i).padStart(3, '0')}`
const many = (n, make) => Array.from({ length: n }, (_, i) => make(i))
const big = {
  tables: [
    tableItem('public.hub', {
      columns: many(100, (i) => ({
        name: long('col', i),
        type: 'uuid',
        nullable: true,
        default: null,
      })),
      triggers: many(100, (i) => ({ name: long('trg', i), function: 'public.fixture_fn' })),
      rowRules: many(100, (i) => ruleEntry(long('pol', i))),
    }),
  ],
  functions: [
    ...many(400, (i) => functionItem(`public.${long('dir', i)}`, ['public.hub'])),
    ...many(100, (i) => functionItem(`public.${long('ind', i)}`, [`public.${long('dir', 0)}`])),
  ],
}
const shownOf = (text, prefix) => new Set(text.match(new RegExp(`${prefix}_x+_\\d{3}`, 'g'))).size

// MUTATION: the answer has no limit, or a group shows 20 names, or the words search has no
// limit, or direct functions count as indirect, or only one step is followed
// GROUP: answer-limit-dropped, group-cap-raised, list-limit-dropped, direct-counted-as-indirect,
// indirect-not-followed
test('a large answer stays within 6,000 characters and counts what it leaves out', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.hub')
    assert.equal(res.status, 0, res.err)
    assert.ok(res.out.length <= 6000, `${res.out.length} characters`)
    const groups = [
      ['columns', 'col', 100],
      ['row rules', 'pol', 100],
      ['triggers', 'trg', 100],
      ['direct functions', 'dir', 400],
      ['indirect functions', 'ind', 100],
    ]
    for (const [name, prefix, total] of groups) {
      assert.match(res.out, group(name, total))
      const text = section(res.out, name)
      const shown = shownOf(text, prefix)
      assert.ok(shown <= 15, `${name}: ${shown} names`)
      assert.match(text, new RegExp(`… ${total - shown} more`), name)
    }
    const words = q(r.dir, 'public', 'xxxx')
    assert.equal(words.status, 0, words.err)
    assert.ok(words.out.length <= 6000, `words search: ${words.out.length} characters`)
  }, big))

// MUTATION: --all has no limit, or direct functions count as indirect, or only one step is
// followed
// GROUP: all-limit-dropped, direct-counted-as-indirect, indirect-not-followed
test('q <item> --all <group> gives one group in full up to 20,000 characters, then a count', () =>
  withBuilt((r) => {
    const full = q(r.dir, 'public.hub', '--all', 'indirect')
    assert.equal(full.status, 0, full.err)
    assert.equal(shownOf(full.out, 'ind'), 100)
    const cut = q(r.dir, 'public.hub', '--all', 'direct')
    assert.equal(cut.status, 0, cut.err)
    assert.ok(cut.out.length <= 20000, `${cut.out.length} characters`)
    const shown = shownOf(cut.out, 'dir')
    assert.ok(shown > 15 && shown < 400, `${shown} names`)
    assert.match(cut.out, new RegExp(`\\b${400 - shown} more`))
  }, big))

const small = {
  tables: [
    tableItem('public.orders', { rowRules: [ruleEntry('own_orders', ['public.is_owner'])] }),
    tableItem('public.quiet', { description: 'Holds the zebrafish list' }),
    tableItem('public.open_orders', { kind: 'view', uses: [{ id: 'public.orders' }] }),
  ],
  functions: [
    functionItem('public.read_orders', ['public.orders']),
    functionItem('public.report', ['public.read_orders']),
    functionItem('public.is_owner'),
    functionItem('public.twin'),
    functionItem('private.twin'),
  ],
}

// MUTATION: direct functions count as indirect, or only one step is followed, or a name needs
// its schema
// GROUP: direct-counted-as-indirect, indirect-not-followed, name-without-schema-not-found
test('q <name> answers for the item with or without its schema, direct users apart from indirect', () =>
  withBuilt((r) => {
    for (const term of ['orders', 'public.orders']) {
      const res = q(r.dir, term)
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, group('direct functions', 1))
      assert.match(section(res.out, 'direct functions'), /public\.read_orders/)
      assert.match(res.out, group('indirect functions', 1))
      assert.match(section(res.out, 'indirect functions'), /public\.report/)
      assert.match(section(res.out, 'row rules'), /own_orders/)
      assert.doesNotMatch(res.out, /public\.quiet/)
    }
  }, small))

test('q <name> shows both items when the name is in two schemas', () =>
  withBuilt((r) => {
    const both = q(r.dir, 'twin')
    assert.equal(both.status, 0, both.err)
    assert.match(both.out, /public\.twin/)
    assert.match(both.out, /private\.twin/)
    const one = q(r.dir, 'private.twin')
    assert.equal(one.status, 0, one.err)
    assert.match(one.out, /private\.twin/)
    assert.doesNotMatch(one.out, /public\.twin/)
  }, small))

// MUTATION: a name needs its schema, or the rule ids are left out
// GROUP: name-without-schema-not-found, rule-ids-dropped
test('q <name> gives the ids of the rules that name it below the item', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'is_owner')
      assert.equal(res.status, 0, res.err)
      const item = res.out.indexOf('public.is_owner')
      assert.ok(item >= 0, res.out)
      assert.ok(res.out.indexOf('R-MIG-05') > item, res.out)
    },
    {
      ...small,
      files: {
        '.claude/skills/db/SKILL.md': RULE_BLOCK.replace('each new function once', 'is_owner once'),
      },
    },
  ))

// MUTATION: descriptions are not searched
// GROUP: description-not-searched
test('q finds a database item by a word of its description', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'zebrafish')
    assert.equal(res.status, 0, res.err)
    assert.match(res.out, /public\.quiet/)
  }, small))

// MUTATION: an empty group reads 0
// GROUP: empty-group-reads-zero
test('a group with no member reads "none found by the script"', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.quiet')
    assert.equal(res.status, 0, res.err)
    for (const name of ['row rules', 'triggers', 'direct functions', 'indirect functions']) {
      assert.match(section(res.out, name), /none found by the script/, name)
    }
  }, small))

// MUTATION: views count as tables
// GROUP: views-counted-as-tables
test('q with no term counts each kind of database item', () =>
  withBuilt((r) => {
    const res = q(r.dir)
    assert.equal(res.status, 0, res.err)
    assert.match(res.out, /^\W*tables?\b\D*\b2\b/im)
    assert.match(res.out, /^\W*views?\b\D*\b1\b/im)
    assert.match(res.out, /^\W*row[ -]rules?\b\D*\b1\b/im)
    assert.match(res.out, /^\W*functions?\b\D*\b5\b/im)
  }, small))

const brokenCases = [
  ['missing', (dir, file) => rmSync(join(dir, file))],
  ['broken', (_dir, file, write) => write(file, '{ not json')],
]

// MUTATION: a broken file reads as empty
// GROUP: broken-file-accepted
test('q exits 2 for every term when a database file is missing or broken, and names file and build', () => {
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    for (const [state, damage] of brokenCases) {
      withBuilt((r) => {
        assert.equal(q(r.dir, 'CHK-DB-01').status, 0)
        damage(r.dir, file, r.write)
        for (const args of [['CHK-DB-01'], []]) {
          const res = q(r.dir, ...args)
          assert.equal(res.status, 2, `${state} ${file} ${args}: ${res.out}`)
          assert.ok(res.err.includes(file), res.err)
          assert.match(res.err, /catalogue-db\.mjs build/)
        }
      })
    }
  }
})

// AC5: the agents that review run it as the same command, `q`.
test('the agent files point to q for a table or a function', () => {
  const agent = (name) => readFileSync(join(ROOT, '.claude/agents', name), 'utf8')
  for (const name of ['plan-critic.md', 'code-review-skill.md', 'doc-updater.md']) {
    assert.match(agent(name), /q <table or function>/, name)
  }
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    assert.ok(agent('security-auditor.md').includes(file), `security-auditor.md: ${file}`)
  }
})
