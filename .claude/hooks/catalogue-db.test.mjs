// Run: node --test .claude/hooks/catalogue-db.test.mjs
//
// The database part of the catalogue, without a database (#2251, PR 1): the pure build, the
// `build` exit code, the committed files and the CI freshness step.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FUNCTIONS_FILE, TABLES_FILE, withRepo } from './catalogue.testkit.mjs'
import { createSql, fixture, fn, rule, table } from './catalogue-db.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const HOOKS = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HOOKS, '..', '..')
const DB_CLI = join(HOOKS, 'catalogue-db.mjs')

const build = async (parts) => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(parts)
  return buildDatabase(rows, migrations)
}
const usesOf = (out, id) => {
  const item = out.functions.find((f) => f.id === id)
  assert.ok(item, `no function item ${id}`)
  return [...item.uses].sort((a, b) => a.id.localeCompare(b.id))
}
const named = (id) => ({ id, by: 'name' })
const sqlFn = (name, body) => fn(name, body, { language: 'sql' })

/** A clean input: one table, one SQL function that reads it. */
const clean = () => ({
  tables: [table('orders')],
  functions: [sqlFn('read_orders', 'SELECT * FROM public.orders')],
})

// MUTATION: the build reports a problem on every input
// CONTROL: green
// GROUP: catalogue-db-always-blocks
test('a clean input builds with no error and links the function to its table', async () => {
  const out = await build(clean())
  assert.deepEqual(out.errors, [])
  assert.deepEqual(usesOf(out, 'public.read_orders'), [named('public.orders')])
})

test('each table, row rule and function carries its id, description, file and database tag', async () => {
  const parts = clean()
  parts.tables[0].description = 'All orders'
  parts.functions[0].description = 'Reads the orders'
  parts.rowRules = [rule('orders', 'own_orders')]
  const out = await build(parts)
  const file = 'supabase/migrations/1_a.sql'
  const [t] = out.tables
  const [f] = out.functions
  assert.deepEqual(
    [t.id, t.description, t.file, t.tags],
    ['public.orders', 'All orders', file, ['database']],
  )
  assert.deepEqual(
    [f.id, f.description, f.file, f.tags],
    ['public.read_orders', 'Reads the orders', file, ['database']],
  )
  assert.equal(t.rowRules.length, 1)
  assert.deepEqual(
    [t.rowRules[0].name, t.rowRules[0].file, t.rowRules[0].tags],
    ['own_orders', file, ['database']],
  )
})

// MUTATION: the build reports a problem on every input, or the first migration is named
// GROUP: catalogue-db-always-blocks, first-migration-named
test('an item takes the file of the last migration that creates it', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  migrations.push({
    file: 'supabase/migrations/2_b.sql',
    sql: createSql.fn(rows.functions[0]),
  })
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  assert.equal(out.functions[0].file, 'supabase/migrations/2_b.sql')
  assert.equal(out.tables[0].file, 'supabase/migrations/1_a.sql')
})

// MUTATION: functions keep the query order
// GROUP: functions-not-sorted
test('the order of the query rows does not change the output', async () => {
  const parts = {
    tables: [table('b_table'), table('a_table')],
    functions: [
      sqlFn('z_fn', 'SELECT * FROM public.b_table, public.a_table'),
      sqlFn('a_fn', 'SELECT * FROM public.a_table'),
    ],
  }
  const first = await build(parts)
  const second = await build({
    tables: [...parts.tables].reverse(),
    functions: [...parts.functions].reverse(),
  })
  assert.equal(JSON.stringify(second), JSON.stringify(first))
  assert.deepEqual(
    first.functions.map((f) => f.id),
    ['public.a_fn', 'public.z_fn'],
  )
})

// MUTATION: the build reports no problem, or the build reports a problem on every input, or an
// empty table list passes
// CONTROL: red
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, no-table-accepted
test('the build fails when the query returns no table', async () => {
  const out = await build({
    functions: [sqlFn('a_fn', 'SELECT public.b_fn()'), sqlFn('b_fn', 'SELECT 1')],
  })
  assert.match(out.errors.join('\n'), /table/i)
})

// MUTATION: the build reports no problem, or the build reports a problem on every input, or an
// empty function list passes
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, no-function-accepted
test('the build fails when the query returns no function', async () => {
  const out = await build({ tables: [table('orders')], rowRules: [rule('orders', 'own')] })
  assert.match(out.errors.join('\n'), /function/i)
})

// MUTATION: the build reports no problem, or the build reports a problem on every input, or a
// list without links passes
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, no-link-accepted
test('the build fails when it finds no link', async () => {
  const out = await build({ tables: [table('orders')], functions: [sqlFn('a_fn', 'SELECT 1')] })
  assert.match(out.errors.join('\n'), /link/i)
})

// MUTATION: comments stay in the text
// GROUP: comments-not-removed
test('a table name in a comment is not a link', async () => {
  const parts = clean()
  parts.tables.push(table('secrets'))
  parts.functions.push(
    sqlFn('other', '-- public.secrets\n/* public.secrets */\nSELECT * FROM public.orders'),
  )
  const out = await build(parts)
  assert.deepEqual(usesOf(out, 'public.other'), [named('public.orders')])
})

// MUTATION: strings stay in the text
// GROUP: strings-not-removed
test('a table name in a quoted string is not a link', async () => {
  const parts = clean()
  parts.tables.push(table('secrets'))
  parts.functions.push(sqlFn('other', "SELECT 'public.secrets' FROM public.orders"))
  const out = await build(parts)
  assert.deepEqual(usesOf(out, 'public.other'), [named('public.orders')])
})

// MUTATION: views get no link by name
// GROUP: views-not-linked
test('a function that reads a view links to the view and to its base table', async () => {
  const out = await build({
    tables: [table('orders'), table('open_orders', { kind: 'view', uses: ['public.orders'] })],
    functions: [fn('count_open', 'BEGIN PERFORM 1 FROM public.open_orders; END')],
    checked: [{ from: 'public.count_open', to: 'public.orders' }],
  })
  assert.deepEqual(usesOf(out, 'public.count_open'), [
    named('public.open_orders'),
    { id: 'public.orders' },
  ])
  const view = out.tables.find((t) => t.id === 'public.open_orders')
  assert.deepEqual(view.uses, [{ id: 'public.orders' }])
})

// MUTATION: run-time SQL is not read
// GROUP: run-time-sql-ignored
test('a table in SQL text built at run time is a link, in both quote forms', async () => {
  const out = await build({
    tables: [table('orders'), table('secrets')],
    functions: [
      fn('single', "BEGIN EXECUTE 'SELECT 1 FROM public.orders'; END"),
      fn('dollar', 'BEGIN EXECUTE $q$SELECT 1 FROM public.secrets$q$; END'),
    ],
  })
  assert.deepEqual(usesOf(out, 'public.single'), [named('public.orders')])
  assert.deepEqual(usesOf(out, 'public.dollar'), [named('public.secrets')])
})

test('a trigger function on two tables shows the links of both, each one time', async () => {
  const trigger = { name: 'trg', function: 'public.stamp', definition: 'CREATE TRIGGER trg' }
  const out = await build({
    tables: [
      table('a', { triggers: [trigger] }),
      table('b', { triggers: [trigger] }),
      table('log'),
      table('only_a'),
      table('only_b'),
    ],
    functions: [fn('stamp', 'BEGIN RETURN NEW; END', { result: 'trigger' })],
    checked: [
      { from: 'public.stamp', to: 'public.log' },
      { from: 'public.stamp', to: 'public.only_a' },
      { from: 'public.stamp', to: 'public.log' },
      { from: 'public.stamp', to: 'public.only_b' },
    ],
  })
  assert.deepEqual(usesOf(out, 'public.stamp'), [
    { id: 'public.log' },
    { id: 'public.only_a' },
    { id: 'public.only_b' },
  ])
})

// MUTATION: the build reports a problem on every input, or a trigger function with no trigger
// gets no name match
// GROUP: catalogue-db-always-blocks, orphan-trigger-ignored
test('a trigger function with no trigger still shows the tables it names', async () => {
  const out = await build({
    tables: [table('log')],
    functions: [
      fn('orphan', 'BEGIN INSERT INTO public.log DEFAULT VALUES; RETURN NEW; END', {
        result: 'trigger',
      }),
    ],
  })
  assert.deepEqual(out.errors, [])
  assert.deepEqual(usesOf(out, 'public.orphan'), [named('public.log')])
})

// MUTATION: the build reports a problem on every input, or versions share one id
// GROUP: catalogue-db-always-blocks, versions-share-an-id
test('two versions of one function are two items with their arguments in the id', async () => {
  const out = await build({
    tables: [table('orders')],
    functions: [
      fn('f', 'SELECT * FROM public.orders', { language: 'sql', arguments: 'p_id uuid' }),
      fn('f', 'SELECT * FROM public.orders', { language: 'sql', arguments: 'p_id text' }),
    ],
  })
  assert.deepEqual(out.errors, [])
  const ids = out.functions.map((f) => f.id)
  assert.equal(new Set(ids).size, 2, ids.join(' '))
  assert.ok(
    ids.some((id) => /^public\.f\(.*uuid.*\)$/.test(id)),
    ids.join(' '),
  )
  assert.ok(
    ids.some((id) => /^public\.f\(.*text.*\)$/.test(id)),
    ids.join(' '),
  )
})

// MUTATION: the build reports no problem, or the build reports a problem on every input, or any
// body passes
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, stale-body-accepted
test('the build fails when the migration of a function does not hold its live body', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  rows.functions[0].body = 'SELECT id FROM public.orders'
  const out = buildDatabase(rows, migrations)
  assert.match(out.errors.join('\n'), /read_orders/)
})

// Keys, tokens, addresses, e-mail addresses and local paths.
const SECRETS = {
  'a JWT': /eyJ[\w-]{10,}\.[\w-]{10,}/,
  'a secret key': /\b(sk|sb_secret|sbp|ghp)_[A-Za-z0-9_-]{16,}/,
  'a connection string': /postgres(ql)?:\/\//,
  'a web address': /https?:\/\//,
  'an IP address': /\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  'an e-mail address': /[\w.+-]+@[\w-]+\.[a-z]{2,}/i,
  'a local path': /\/(home|media|Users)\/|[A-Z]:\\\\/,
}

test('the committed database files hold no key, address or local path', () => {
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    assert.ok(existsSync(join(ROOT, file)), `${file} is missing`)
    const text = readFileSync(join(ROOT, file), 'utf8')
    for (const [what, re] of Object.entries(SECRETS)) {
      assert.doesNotMatch(text, re, `${file} holds ${what}`)
    }
  }
})

// MUTATION: an unreachable database exits 1
// GROUP: unreachable-database-exits-1
test('build stops with exit code 2 when the database cannot be reached', () => {
  const bin = mkdtempSync(join(tmpdir(), 'catalogue-db-bin-'))
  try {
    const git = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
    symlinkSync(git, join(bin, 'git'))
    withRepo((r) => {
      const res = runNode('catalogue-db build', [DB_CLI, 'build'], {
        cwd: r.dir,
        env: { ...process.env, PATH: bin },
      })
      assert.equal(res.status, 2, res.stderr)
    })
  } finally {
    rmSync(bin, { recursive: true, force: true })
  }
})

/** The `run:` command of a named step of e2e.yml, one line or a block. */
function e2eRun(name) {
  const all = readFileSync(join(ROOT, '.github/workflows/e2e.yml'), 'utf8').split('\n')
  const at = all.findIndex((l) => l.trim() === `- name: ${name}`)
  assert.ok(at >= 0, `e2e.yml has no step "${name}"`)
  const run = /^(\s*)run:\s*(.*)$/.exec(all[at + 1])
  assert.ok(run, `step "${name}" has no run: line`)
  if (!/^[|>]/.test(run[2])) return run[2]
  const body = []
  for (const l of all.slice(at + 2)) {
    if (l.trim() && l.search(/\S/) <= run[1].length) break
    body.push(l.trim())
  }
  return body.join('\n')
}

/** The freshness command in a fixture repo, with the build replaced by a no-op. */
function runFresh(dir) {
  const cmd = e2eRun('Database catalogue is fresh')
  assert.match(cmd, /node \.claude\/hooks\/catalogue-db\.mjs build/)
  const script = `set -e\n${cmd.replace('node .claude/hooks/catalogue-db.mjs build', 'true')}`
  try {
    execFileSync('bash', ['-c', script], { cwd: dir, stdio: 'pipe' })
    return 0
  } catch (e) {
    return e.status
  }
}

const commit = (r) => {
  r.git('add', '-A')
  r.git('commit', '-q', '-m', 'fixture')
}

test('the database freshness step fails when a committed file differs from the build', () => {
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    withRepo((r) => {
      commit(r)
      assert.equal(runFresh(r.dir), 0)
      r.write(file, '{"changed":true}')
      assert.notEqual(runFresh(r.dir), 0, file)
    })
  }
})

test('the database freshness step fails when a built file is not tracked', () => {
  for (const file of [TABLES_FILE, FUNCTIONS_FILE]) {
    withRepo((r) => {
      commit(r)
      assert.equal(runFresh(r.dir), 0)
      r.git('update-index', '--force-remove', file)
      assert.notEqual(runFresh(r.dir), 0, file)
    })
  }
})

test('CI runs the live controls with the database and the unit tests in the lint job', () => {
  assert.match(e2eRun('Database catalogue — live controls'), /catalogue-db\.live\.test\.mjs/)
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8')
  assert.match(ci, /run: node --test .*catalogue-db\.test\.mjs/)
  assert.match(ci, /run: node --test .*catalogue-query\.test\.mjs/)
})
