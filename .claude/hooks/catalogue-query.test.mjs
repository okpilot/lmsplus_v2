// Run: node --test .claude/hooks/catalogue-query.test.mjs
//
// The answer of `q` for database items (#2251, PR 1), spawned.
//
// Format the suite expects: a group starts on its own line with its name (columns, row rules,
// triggers, direct functions, indirect functions, …) and its count, or "none found by the script".

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { ruleIdsFor } from './catalogue.mjs'
import {
  CLI,
  FUNCTIONS_FILE,
  functionItem,
  RULE_BLOCK,
  ruleEntry,
  rulesNaming,
  TABLES_FILE,
  tableItem,
  withRepo,
} from './catalogue.testkit.mjs'
import { itemAnswer, listAnswer, loadDatabase } from './catalogue-query.mjs'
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
    /^\W*(columns|row rules|triggers|rights|constraints|indexes|direct functions|indirect functions|possible, through a trigger)\b/i.test(
      l,
    ),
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
  assert.match(res.out, group('row rules', '[1-9]\\d*'))
  for (const name of ['students_select_sessions', 'students_update_sessions']) {
    assert.match(res.out, new RegExp(name))
  }
  assert.match(res.out, group('triggers', '[1-9]\\d*'))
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
test('q is_admin shows its functions, its row rules and the rule that names it', () => {
  const res = q(ROOT, 'is_admin')
  assert.equal(res.status, 0, res.err)
  assert.match(res.out, /public\.is_admin/)
  assert.match(res.out, group('direct functions', '[1-9]\\d*'))
  assert.match(res.out, group('indirect functions', '[1-9]\\d*'))
  assert.match(res.out, group('row rules', '[1-9]\\d*'))
  assert.match(res.out, /public\.easa_subjects admin_insert_subjects/)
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

// MUTATION: the answer has no limit, or the words search has no limit, or direct functions count
// as indirect, or only one step is followed
// GROUP: answer-limit-dropped, list-limit-dropped, direct-counted-as-indirect,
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

// MUTATION: a group shows 20 names, or the limit of the answer is too small for 15 names
// GROUP: group-cap-raised, answer-limit-too-small
test('a group of an answer far below the limit shows 15 names and counts the others', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.hub')
      assert.equal(res.status, 0, res.err)
      const text = section(res.out, 'columns')
      assert.equal(shownOf(text, 'col'), 15)
      assert.match(text, /… 15 more/)
    },
    { tables: [tableItem('public.hub', { columns: big.tables[0].columns.slice(0, 30) })] },
  ))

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

// MUTATION: the mark is left out
// GROUP: by-name-mark-dropped
test('a link found only by name is marked, and a stored link is not', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders')
      assert.equal(res.status, 0, res.err)
      const direct = section(res.out, 'direct functions')
      assert.match(direct, /public\.guessed \(by name\)/)
      assert.doesNotMatch(direct, /public\.stored \(by name\)/)
    },
    {
      tables: [tableItem('public.orders')],
      functions: [
        functionItem('public.guessed', [], { uses: [{ id: 'public.orders', by: 'name' }] }),
        functionItem('public.stored', ['public.orders']),
      ],
    },
  ))

// MUTATION: a name needs its arguments
// GROUP: name-without-schema-not-found, name-without-arguments-not-found
test('q <name> answers for each version of a function with arguments in its id', () =>
  withBuilt(
    (r) => {
      for (const term of ['f', 'public.f']) {
        const res = q(r.dir, term)
        assert.equal(res.status, 0, res.err)
        assert.ok(res.out.includes('public.f(p_id uuid)'), res.out)
        assert.ok(res.out.includes('public.f(p_id text)'), res.out)
        // The full answer of each item, not the one-line result of a word search.
        assert.equal(res.out.match(/^direct functions:/gm)?.length, 2, res.out)
      }
    },
    { functions: [functionItem('public.f(p_id uuid)'), functionItem('public.f(p_id text)')] },
  ))

// MUTATION: an unknown group gives an empty answer
// GROUP: unknown-group-accepted
test('q exits 1 for a group that the item does not have, and names the group', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.is_owner', '--all', 'columns')
    assert.equal(res.status, 1, res.out)
    assert.match(res.err, /public\.is_owner --all columns/)
  }, small))

// MUTATION: the answer has no limit, or the rule ids are cut
// GROUP: all-groups-limit-dropped, all-rule-ids-cut, rule-ids-dropped,
// direct-counted-as-indirect, indirect-not-followed
test('q <item> --all gives every group up to 20,000 characters and every rule id', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.hub', '--all')
      assert.equal(res.status, 0, res.err)
      assert.ok(res.out.length <= 20000, `${res.out.length} characters`)
      for (const [name, prefix] of [
        ['columns', 'col'],
        ['row rules', 'pol'],
        ['triggers', 'trg'],
        ['direct functions', 'dir'],
        ['indirect functions', 'ind'],
      ]) {
        const shown = shownOf(section(res.out, name), prefix)
        assert.ok(shown > 15 && shown < 99, `${name}: ${shown} names`)
      }
      assert.equal(new Set(res.out.match(/\bR-MIG-\d{2}\b/g)).size, 99)
      assert.match(q(r.dir, 'public.hub').out, /^rules and checks: .*… \d+ more \(--all\)$/m)
    },
    { ...big, files: { '.claude/skills/db/SKILL.md': rulesNaming('public.hub', 99) } },
  ))

// MUTATION: the words search has no limit, or the note does not name --all
// GROUP: list-limit-dropped, list-note-without-all, list-hint-always, list-all-ignored
test('a cut list names --all at the default limit, and not at the limit of --all', () =>
  withBuilt((r) => {
    const cut = q(r.dir, 'public', 'xxxx')
    assert.equal(cut.status, 0, cut.err)
    assert.match(cut.out, /\n… \d+ more \(--all\)\n$/)
    const all = q(r.dir, 'public', 'xxxx', '--all')
    assert.equal(all.status, 0, all.err)
    assert.ok(all.out.length > 6000 && all.out.length <= 20000, `${all.out.length} characters`)
    assert.match(all.out, /\n… \d+ more\n$/)
  }, big))

const fires = (name) => [{ name: `trg_${name}`, function: `public.${name}` }]
const triggered = {
  tables: [
    tableItem('public.log'),
    tableItem('public.orders', { triggers: fires('write_log') }),
    tableItem('public.carts', { triggers: fires('add_order') }),
  ],
  functions: [
    functionItem('public.write_log', ['public.log']),
    functionItem('public.repair_log', ['public.write_log']),
    functionItem('public.add_order', ['public.orders']),
    functionItem('public.checkout', ['public.add_order']),
    functionItem('public.fill_cart', ['public.carts']),
    functionItem('public.move_log', ['public.log', 'public.orders']),
    functionItem('public.unrelated'),
  ],
}

// MUTATION: triggers are not followed, or a sure function is listed again, or the limit is not named
// GROUP: trigger-not-followed, sure-listed-as-possible, row-rule-limit-not-named,
// indirect-not-followed,
// direct-counted-as-indirect
test('functions that reach an item only through a trigger stand in a group of their own', () =>
  withBuilt((r) => {
    const cases = [
      ['public.log', ['public.add_order', 'public.checkout', 'public.fill_cart']],
      // The trigger function itself: its table is used by functions that never name it.
      [
        'public.write_log',
        ['public.add_order', 'public.checkout', 'public.fill_cart', 'public.move_log'],
      ],
    ]
    for (const [item, expected] of cases) {
      const res = q(r.dir, item, '--all', 'trigger')
      assert.equal(res.status, 0, res.err)
      assert.deepEqual(
        res.out
          .trim()
          .split('\n')
          .slice(2)
          .map((l) => l.trim()),
        expected,
      )
    }
    const res = q(r.dir, 'public.log')
    assert.match(res.out, /^possible, through a trigger: 3$/m)
    assert.match(section(res.out, 'indirect functions'), /: 1\n\s+public\.repair_log$/)
    const limit =
      'not followed: a path through a row rule, a check, a foreign key, a default, an index or a trigger condition (a function uses a table, and the table uses this item)'
    assert.ok(res.out.split('\n').includes(limit), res.out)
  }, triggered))

// MUTATION: the answer does not name the row rules that use the item through a function
// GROUP: row-rule-through-function-limit-not-named
test('q names the gap when a row rule uses the item only through a function', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.deadline')
      assert.equal(res.status, 0, res.err)
      assert.match(section(res.out, 'direct functions'), /: 1\n\s+public\.is_live$/)
      assert.match(res.out, /^row rules: none found by the script$/m)
      const limit =
        'not shown: a row rule that uses this item only through a function; look up each direct and indirect function (--all direct, --all indirect)'
      assert.ok(res.out.split('\n').includes(limit), res.out)
    },
    {
      tables: [tableItem('public.orders', { rowRules: [ruleEntry('live', ['public.is_live'])] })],
      functions: [
        functionItem('public.deadline'),
        functionItem('public.is_live', ['public.deadline']),
      ],
    },
  ))

// MUTATION: a group is left out
// GROUP: uses-group-dropped, tables-group-dropped, other-row-rules-group-dropped
test('q <item> --all <group> gives what it uses, its tables and views, and the row rules of other tables', () =>
  withBuilt(
    (r) => {
      const cases = [
        ['public.open_orders', 'uses', ['it uses: 1', 'public.orders']],
        ['public.orders', 'tables', ['tables and views that use it: 1', 'public.open_orders']],
        [
          'public.orders',
          'other-row-rules',
          ['other tables with a row rule that uses it: 1', 'public.items own_items (SELECT)'],
        ],
      ]
      for (const [item, name, expected] of cases) {
        const res = q(r.dir, item, '--all', name)
        assert.equal(res.status, 0, res.err)
        assert.deepEqual(
          res.out
            .trim()
            .split('\n')
            .map((l) => l.trim()),
          [item, ...expected],
        )
      }
    },
    {
      tables: [
        tableItem('public.orders', { rowRules: [ruleEntry('own_orders', ['public.orders'])] }),
        tableItem('public.items', { rowRules: [ruleEntry('own_items', ['public.orders'])] }),
        tableItem('public.open_orders', { kind: 'view', uses: [{ id: 'public.orders' }] }),
      ],
    },
  ))

// MUTATION: the head of a function holds only its first line, or its settings are left out
// GROUP: function-head-dropped, function-settings-not-shown
test('q <function> shows its file, description, arguments, result, language, rights, grants and settings', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.add_order')
      assert.equal(res.status, 0, res.err)
      assert.deepEqual(
        res.out
          .split('\n')
          .slice(0, 5)
          .map((l) => l.trim()),
        [
          'public.add_order | function | supabase/migrations/1_a.sql | database',
          'Adds one order',
          'arguments: p_id uuid',
          'result: boolean',
          'plpgsql, security definer, may run: authenticated, service_role; settings: search_path=""; role=anon',
        ],
      )
    },
    {
      functions: [
        functionItem('public.add_order', [], {
          description: 'Adds one order',
          arguments: 'p_id uuid',
          result: 'boolean',
          securityDefiner: true,
          grants: ['authenticated', 'service_role'],
          settings: ['search_path=""', 'role=anon'],
        }),
      ],
    },
  ))

// MUTATION: the term is matched with its case
// GROUP: term-case-kept
test('q finds an item when the term is in capital letters', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'PUBLIC.ORDERS')
    assert.equal(res.status, 0, res.err)
    assert.match(res.out, group('direct functions', 1))
  }, small))

// MUTATION: not null, the default or restrictive is left out, or a long description is not cut
// GROUP: not-null-dropped, default-dropped, restrictive-dropped, description-not-cut
test('q <table> shows the column limits, a restrictive row rule and a cut description', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders')
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, /^ {4}id uuid not null default gen_random_uuid\(\)$/m)
      assert.match(res.out, /^ {4}note text$/m)
      assert.match(res.out, /^ {4}only_own \(SELECT, restrictive\)$/m)
      assert.ok(res.out.includes(`\n    ${'d'.repeat(300)}…\n`), res.out)
    },
    {
      tables: [
        tableItem('public.orders', {
          description: 'd'.repeat(301),
          columns: [
            { name: 'id', type: 'uuid', nullable: false, default: 'gen_random_uuid()' },
            { name: 'note', type: 'text', nullable: true, default: null },
          ],
          rowRules: [{ ...ruleEntry('only_own'), restrictive: true }],
        }),
      ],
    },
  ))

// MUTATION: the triggers of a trigger function are left out
// GROUP: function-triggers-dropped
test('q <function> lists the tables on which it is a trigger', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.write_log')
    assert.equal(res.status, 0, res.err)
    assert.match(section(res.out, 'triggers'), /^triggers: 1\n {4}public\.orders trg_write_log$/m)
  }, triggered))

// MUTATION: the triggers of another schema are left out at their function, or lose their state
// GROUP: outside-triggers-not-listed, function-trigger-table-lost, trigger-state-not-shown
test('q <function> lists the triggers of another schema with the other triggers, each with its state', () => {
  const { tables, functions } = triggered
  const outsideTriggers = [
    { table: 'auth.users', name: 'trg_password', definition: 'x', state: 'disabled' },
    { table: 'storage.objects', name: 'trg_file', definition: 'x', state: null },
  ]
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.write_log')
      assert.equal(res.status, 0, res.err)
      const [head, ...lines] = section(res.out, 'triggers').split('\n')
      assert.equal(head, 'triggers: 3')
      assert.deepEqual(lines.sort(), [
        '    auth.users trg_password (disabled)',
        '    public.orders trg_write_log',
        '    storage.objects trg_file',
      ])
    },
    {
      tables,
      functions: functions.map((f) =>
        f.id === 'public.write_log' ? { ...f, outsideTriggers } : f,
      ),
    },
  )
})

// MUTATION: one word is enough, or row rules are not searched
// GROUP: one-word-enough, row-rules-not-searched
test('q <words> lists only items and row rules that hold every word', () =>
  withBuilt((r) => {
    const items = q(r.dir, 'zebrafish', 'orders')
    assert.equal(items.status, 1, items.out)
    const rules = q(r.dir, 'own_', 'orders')
    assert.equal(rules.status, 0, rules.err)
    assert.match(rules.out, /^public\.orders\.own_orders \| row rule \|/m)
  }, small))

// MUTATION: the row security of a table or the mode of a view is left out
// GROUP: row-security-not-shown, security-invoker-not-shown
test('q <table or view> shows in its first line if row security is on, or with whose rights it reads', () =>
  withBuilt(
    (r) => {
      const cases = [
        ['public.orders', 'table | row security off'],
        ['public.items', 'table | row security forced'],
        ['public.open_orders', 'view | security invoker off'],
      ]
      for (const [id, expected] of cases) {
        const res = q(r.dir, id)
        assert.equal(res.status, 0, res.err)
        assert.equal(
          res.out.split('\n')[0],
          `${id} | ${expected} | supabase/migrations/1_a.sql | database`,
        )
      }
    },
    {
      tables: [
        tableItem('public.orders', { rowSecurity: 'off' }),
        tableItem('public.items', { rowSecurity: 'forced' }),
        tableItem('public.open_orders', { kind: 'view', securityInvoker: 'off' }),
      ],
    },
  ))

const withState = (state) => ({
  tables: [
    tableItem('public.log'),
    tableItem('public.orders', { triggers: [{ ...fires('write_log')[0], state }] }),
  ],
  functions: [
    functionItem('public.write_log', ['public.log']),
    functionItem('public.add_order', ['public.orders']),
  ],
})

// MUTATION: the state of a trigger is left out
// GROUP: trigger-state-not-shown
test('a trigger that is not in its normal state shows its state at the table and at its function', () => {
  for (const [state, mark] of [
    ['disabled', ' (disabled)'],
    ['always', ' (always)'],
    [undefined, ''],
  ]) {
    withBuilt((r) => {
      const triggers = (id) => {
        const res = q(r.dir, id)
        assert.equal(res.status, 0, res.err)
        return section(res.out, 'triggers')
      }
      assert.equal(
        triggers('public.orders'),
        `triggers: 1\n    trg_write_log runs public.write_log${mark}`,
      )
      assert.equal(
        triggers('public.write_log'),
        `triggers: 1\n    public.orders trg_write_log${mark}`,
      )
    }, withState(state))
  }
})

// MUTATION: a trigger in the state disabled or replica is followed
// GROUP: disabled-trigger-followed, replica-trigger-followed, trigger-not-followed
test('a function reaches nothing through a trigger that does not fire in a normal session', () => {
  const none = 'none found by the script'
  const possible = { disabled: none, replica: none, always: '1' }
  for (const [state, expected] of Object.entries(possible)) {
    withBuilt((r) => {
      const res = q(r.dir, 'public.log')
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, new RegExp(`^possible, through a trigger: ${expected}$`, 'm'))
    }, withState(state))
  }
})

// MUTATION: a generated column reads as a plain column, or its text keeps its line ends
// GROUP: generated-dropped, column-lines-kept
test('q <table> shows each column on one line, and a generated column with its expression', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders', '--all', 'columns')
      assert.equal(res.status, 0, res.err)
      assert.deepEqual(res.out.trimEnd().split('\n').slice(1), [
        'columns: 2',
        "    state text generated always as (CASE WHEN (id IS NULL) THEN 'a'::text END)",
        "    note text default CASE WHEN true THEN 'b'::text END",
      ])
    },
    {
      tables: [
        tableItem('public.orders', {
          columns: [
            {
              name: 'state',
              type: 'text',
              nullable: true,
              generated: "\nCASE\n    WHEN (id IS NULL) THEN 'a'::text\nEND",
            },
            {
              name: 'note',
              type: 'text',
              nullable: true,
              default: "\nCASE\n    WHEN true THEN 'b'::text\nEND",
            },
          ],
        }),
      ],
    },
  ))

const {
  columns: _c,
  constraints: _k,
  indexes: _i,
  rights: _r,
  triggers: _t,
  ...short
} = tableItem('storage.objects')
const limited = {
  tables: [
    tableItem('public.orders', {
      rights: ['anon: SELECT', 'authenticated: UPDATE (id)'],
      constraints: [{ name: 'orders_pkey', definition: 'PRIMARY KEY\n (id)' }],
      indexes: [
        { name: 'orders_idx', definition: 'CREATE INDEX orders_idx ON public.orders (id)' },
      ],
    }),
    short,
  ],
}

// MUTATION: the rights, the constraints or the indexes are left out, or a count is given in full
// GROUP: rights-group-dropped, constraints-group-dropped, indexes-group-dropped,
// count-group-in-full
test('q <table> shows its rights, and counts its constraints and indexes with the way to read them', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.orders')
    assert.equal(res.status, 0, res.err)
    const text = [
      'rights: 2',
      '    anon: SELECT',
      '    authenticated: UPDATE (id)',
      'constraints: 1 (--all constraints)',
      'indexes: 1 (--all indexes)',
    ].join('\n')
    assert.ok(res.out.includes(`\n${text}\n`), res.out)
    const full = {
      constraints: 'orders_pkey: PRIMARY KEY (id)',
      indexes: 'CREATE INDEX orders_idx ON public.orders (id)',
    }
    for (const [name, member] of Object.entries(full)) {
      const one = q(r.dir, 'public.orders', '--all', name)
      assert.equal(one.status, 0, one.err)
      assert.equal(one.out, `public.orders\n${name}: 1\n    ${member}\n`)
      assert.ok(q(r.dir, 'public.orders', '--all').out.includes(`\n${name}: 1\n    ${member}\n`))
    }
  }, limited))

// MUTATION: a group that the storage table does not have reads as empty
// GROUP: storage-group-reads-empty
test('q storage.objects leaves out the groups that its short entry does not have', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'storage.objects')
    assert.equal(res.status, 0, res.err)
    assert.match(res.out, /^row rules:/m)
    assert.doesNotMatch(res.out, /^(columns|triggers|rights|constraints|indexes)\b/m)
  }, limited))

// Real repo.
// MUTATION: the limit of the default answer is too small for its last lines
// GROUP: answer-limit-too-small
test('the default answer of every committed item ends with its rules line and the whole limits text', () => {
  const db = loadDatabase(ROOT)
  const cat = JSON.parse(readFileSync(join(ROOT, '.claude/catalogue/catalogue.json'), 'utf8'))
  const items = [...db.tables, ...db.functions]
  assert.ok(items.length > 0, 'no item')
  const end =
    '\n(by name): found in the text of the function; a name in SQL text built at run time, or a table or view without its schema that does not follow FROM, JOIN, INTO, UPDATE or ONLY, can be missing'
  for (const item of items) {
    const text = itemAnswer(db, [item], ruleIdsFor(cat, [item]))
    assert.match(text, /^rules and checks: \S/m, item.id)
    assert.ok(text.endsWith(end), `${item.id}: ${text.slice(-200)}`)
  }
})

// MUTATION: a view is not followed
// GROUP: views-not-followed, indirect-not-followed
test('a function that reads a view is an indirect user of the table of the view', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders')
      assert.equal(res.status, 0, res.err)
      assert.match(
        section(res.out, 'indirect functions'),
        /^indirect functions: 1\n {4}public\.count_open$/m,
      )
    },
    {
      tables: [
        tableItem('public.orders'),
        tableItem('public.open_orders', { kind: 'view', uses: [{ id: 'public.orders' }] }),
      ],
      functions: [functionItem('public.count_open', ['public.open_orders'])],
    },
  ))

// MUTATION: a function is counted as its own user
// GROUP: self-listed-as-user, empty-group-reads-zero
test('a function is not listed as a user of itself', () =>
  withBuilt((r) => {
    const res = q(r.dir, 'public.is_owner')
    assert.equal(res.status, 0, res.err)
    for (const name of ['direct functions', 'indirect functions']) {
      assert.match(section(res.out, name), /none found by the script/, name)
    }
  }, small))

// MUTATION: a description is compared with its capital letters
// GROUP: description-case-kept, description-not-searched
test('q finds a description word that is written with a capital letter', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'zebrafish')
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, /^public\.quiet \| table \|/m)
    },
    { tables: [tableItem('public.quiet', { description: 'Zebrafish list' })] },
  ))

// MUTATION: a text of exactly the limit is printed in full, or the limit or the hint is wrong
// GROUP: list-limit-off-by-one, list-limit-dropped, list-note-without-all, list-hint-always,
// list-all-ignored, answer-limit-too-small
test('a list is complete just below the limit and cut on the limit', () => {
  const items = (length) => ['first', 'x'.repeat(length - 'first\n'.length)]
  for (const [all, limit, count] of [
    [false, 6000, '… 1 more (--all)'],
    [true, 20000, '… 1 more'],
  ]) {
    assert.equal(listAnswer([], items(limit - 1), all), items(limit - 1).join('\n'))
    assert.equal(listAnswer([], items(limit), all), `first\n${count}`)
  }
})

// MUTATION: the rules are cut, or one item stands when there is no room, or the hint is wrong
// GROUP: list-rules-cut, list-one-item-kept, list-limit-dropped, list-note-without-all,
// list-hint-always
test('rules above the limit stand in full, with one whole count line for the items', () => {
  const rules = many(3, (i) => `R-MIG-0${i} | ${'x'.repeat(8000)}\n    checks: -`)
  const items = many(5, (i) => `public.t${i} | table`)
  assert.equal(listAnswer(rules, items, false), [...rules, '… 5 more (--all)'].join('\n'))
  assert.equal(listAnswer(rules, items, true), [...rules, '… 5 more'].join('\n'))
  assert.equal(listAnswer(rules, [], false), rules.join('\n'))
})

// MUTATION: the rules are cut, or the items have no limit, or the hint is left out
// GROUP: list-rules-cut, list-limit-dropped, list-note-without-all, answer-limit-too-small
test('q <words> gives each rule and check in full and cuts only the database items', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'zebra')
      assert.equal(res.status, 0, res.err)
      assert.ok(res.out.length <= 6000, `${res.out.length} characters`)
      const count = (re) => res.out.match(re)?.length ?? 0
      assert.equal(count(/^R-MIG-\d{2} \|/gm), 18)
      assert.equal(count(/^ {4}checks: CHK-DB-01 \(existing\)$/gm), 18)
      assert.equal(count(/^ {4}enforces: R-MIG-01, .*, R-MIG-18$/gm), 1)
      assert.equal(count(/^ {4}runs: \S/gm), 1)
      const shown = count(/^public\.zebra_\d+ \|/gm)
      assert.ok(shown > 0 && shown < 100, `${shown} items`)
      assert.ok(res.out.endsWith(`\n… ${100 - shown} more (--all)\n`), res.out.slice(-200))
    },
    {
      guardTail: '// Check-id: CHK-DB-01 — Blocks bad zebra migrations',
      tables: many(100, (i) => tableItem(`public.zebra_${i}`)),
      files: { '.claude/skills/db/SKILL.md': rulesNaming('each zebra', 18) },
    },
  ))

// MUTATION: the function of the trigger is not read from its definition, or its state is left out
// GROUP: trigger-function-not-read, trigger-state-not-shown
test('a trigger that runs a function of another schema shows the function of its definition', () => {
  const definition = (name) =>
    `CREATE TRIGGER t BEFORE UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION ${name}`
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders')
      assert.equal(res.status, 0, res.err)
      assert.equal(
        section(res.out, 'triggers'),
        'triggers: 2\n    a runs suppress_redundant_updates_trigger\n    b runs extensions.moddatetime (disabled)',
      )
      assert.doesNotMatch(res.out, /undefined/)
    },
    {
      tables: [
        tableItem('public.orders', {
          triggers: [
            { name: 'a', definition: definition('suppress_redundant_updates_trigger()') },
            {
              name: 'b',
              definition: definition("extensions.moddatetime('updated_at')"),
              state: 'disabled',
            },
          ],
        }),
      ],
    },
  )
})

// MUTATION: the rules with a common word are left out, or their line stands without a hit, or the
// limit of names or characters is wrong
// GROUP: word-rules-dropped, empty-word-line-kept, rule-ids-dropped, all-rule-ids-cut,
// group-cap-raised, answer-limit-too-small
test('the rules with a common word stand in a line of their own with the same limit', () => {
  const db = { tables: [tableItem('public.users')], functions: [] }
  const ids = many(20, (i) => `R-MIG-${i + 10}`)
  const linesOf = (rules, all) =>
    itemAnswer(db, db.tables, rules, all)
      .split('\n')
      .filter((l) => l.startsWith('rules '))
  const word = 'rules with the word "users", can mean something else: '
  assert.deepEqual(linesOf({ named: ids, word: ids }), [
    `rules and checks: ${ids.slice(0, 15).join(', ')}, … 5 more (--all)`,
    `${word}${ids.slice(0, 15).join(', ')}, … 5 more (--all)`,
  ])
  assert.deepEqual(linesOf({ named: [], word: ids }, true), [
    'rules and checks: none found by the script',
    `${word}${ids.join(', ')}`,
  ])
  assert.deepEqual(linesOf({ named: ['R-MIG-01'], word: [] }), ['rules and checks: R-MIG-01'])
})

// MUTATION: a file without its list is read as an answer
// GROUP: wrong-shape-accepted
test('q exits 2 when a database file holds no list, and names file and build', () => {
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    for (const content of ['{}', '{"tables":{},"functions":{}}']) {
      withBuilt((r) => {
        r.write(file, content)
        const res = q(r.dir, 'CHK-DB-01')
        assert.equal(res.status, 2, `${file} ${content}: ${res.out}`)
        assert.ok(res.err.includes(file), res.err)
        assert.match(res.err, /catalogue-db\.mjs build/)
      })
    }
  }
})

// MUTATION: the description of a row rule is not searched
// GROUP: row-rule-description-not-searched
test('q finds a row rule by a word of its description', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'zebrafish')
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, /^public\.orders\.own_orders \| row rule \| Zebrafish owners \|/m)
    },
    {
      tables: [
        tableItem('public.orders', {
          rowRules: [{ ...ruleEntry('own_orders'), description: 'Zebrafish owners' }],
        }),
      ],
    },
  ))

// MUTATION: long arguments or a long result are not cut
// GROUP: signature-not-cut
test('q <function> cuts long arguments and a long result', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.f')
      assert.equal(res.status, 0, res.err)
      const lines = res.out.split('\n').map((l) => l.trim())
      assert.ok(lines.includes(`arguments: ${'a'.repeat(289)}…`), res.out)
      assert.ok(lines.includes(`result: ${'r'.repeat(292)}…`), res.out)
    },
    {
      functions: [
        functionItem('public.f', [], { arguments: 'a'.repeat(400), result: 'r'.repeat(400) }),
      ],
    },
  ))

// MUTATION: the links of row rules are left out, or their mark is left out, or an id in both lists
// stands twice, or an id of two row rules stands twice, or the ids of row rules are not sorted
// GROUP: row-rule-links-left-out, row-rule-mark-left-out, own-link-repeated-as-row-rule
// GROUP: shared-row-rule-link-repeated, row-rule-links-not-sorted
test('it uses lists the own links of a table, then each link of only a row rule once, marked and sorted', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders', '--all', 'uses')
      assert.equal(res.status, 0, res.err)
      assert.deepEqual(
        res.out
          .trim()
          .split('\n')
          .map((l) => l.trim()),
        [
          'public.orders',
          'it uses: 4',
          'public.b_own',
          'public.c_both',
          'public.a_rule (row rule)',
          'public.d_shared (row rule)',
        ],
      )
    },
    {
      tables: [
        tableItem('public.orders', {
          uses: [{ id: 'public.b_own' }, { id: 'public.c_both' }],
          rowRules: [
            ruleEntry('first_rule', ['public.d_shared', 'public.c_both']),
            ruleEntry('second_rule', ['public.d_shared', 'public.a_rule']),
          ],
        }),
      ],
      functions: ['a_rule', 'b_own', 'c_both', 'd_shared'].map((n) => functionItem(`public.${n}`)),
    },
  ))

// MUTATION: the links of row rules are left out
// GROUP: row-rule-links-left-out
test('a table whose only link comes from a row rule shows that link under it uses', () =>
  withBuilt(
    (r) => {
      const res = q(r.dir, 'public.orders')
      assert.equal(res.status, 0, res.err)
      assert.match(res.out, /^it uses: 1\n {4}public\.is_owner \(row rule\)$/m)
    },
    {
      tables: [
        tableItem('public.orders', { rowRules: [ruleEntry('own_orders', ['public.is_owner'])] }),
      ],
      functions: [functionItem('public.is_owner')],
    },
  ))
