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
import {
  createSql,
  DB_CLI,
  fixture,
  fn,
  rule,
  table,
  withPrograms,
} from './catalogue-db.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const HOOKS = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HOOKS, '..', '..')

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

// MUTATION: functions, tables or row rules keep the query order
// GROUP: functions-not-sorted, tables-not-sorted, row-rules-not-sorted
test('the order of the query rows does not change the output', async () => {
  const parts = {
    tables: [table('b_table'), table('a_table')],
    rowRules: [rule('a_table', 'z_rule'), rule('a_table', 'b_rule')],
    functions: [
      sqlFn('z_fn', 'SELECT * FROM public.b_table, public.a_table'),
      sqlFn('a_fn', 'SELECT * FROM public.a_table'),
    ],
  }
  const first = await build(parts)
  const second = await build({
    tables: [...parts.tables].reverse(),
    rowRules: [...parts.rowRules].reverse(),
    functions: [...parts.functions].reverse(),
  })
  assert.equal(JSON.stringify(second), JSON.stringify(first))
  assert.deepEqual(
    first.functions.map((f) => f.id),
    ['public.a_fn', 'public.z_fn'],
  )
  assert.deepEqual(
    first.tables.map((t) => t.id),
    ['public.a_table', 'public.b_table'],
  )
  assert.deepEqual(
    first.tables[0].rowRules.map((r) => r.name),
    ['b_rule', 'z_rule'],
  )
})

// MUTATION: the build reports no problem, or the build reports a problem on every input, or an
// empty table list passes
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

// MUTATION: the build reports a problem on every input, or only a name without arguments is known
// GROUP: catalogue-db-always-blocks, version-not-known-by-name
test('two versions of one function are two items, and each keeps its own links', async () => {
  const version = (argument, body, over) =>
    fn('f', body, { id: `public.f(${argument})`, arguments: argument, ...over })
  const out = await build({
    tables: [table('orders'), table('log')],
    functions: [
      version('p_row public.orders', 'BEGIN END', { uses: ['public.orders'] }),
      version('p_id text', 'BEGIN INSERT INTO public.log DEFAULT VALUES; END'),
      sqlFn('caller', 'SELECT public.f(NULL)'),
    ],
    checked: [{ from: 'public.f(p_id text)', to: 'public.log' }],
  })
  assert.deepEqual(out.errors, [])
  assert.deepEqual(usesOf(out, 'public.f(p_row public.orders)'), [{ id: 'public.orders' }])
  assert.deepEqual(usesOf(out, 'public.f(p_id text)'), [{ id: 'public.log' }])
  assert.deepEqual(usesOf(out, 'public.caller'), [
    named('public.f(p_id text)'),
    named('public.f(p_row public.orders)'),
  ])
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
  const planted = `eyJ${'a'.repeat(10)}.${'b'.repeat(10)} sbp_${'c'.repeat(16)} postgres://h https://h 10.0.0.1 a@b.io /home/a`
  for (const [what, re] of Object.entries(SECRETS)) assert.match(planted, re, what)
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
  assert.match(ci, /run: node --test .*catalogue-db-read\.test\.mjs/)
  assert.match(ci, /run: node --test .*catalogue-query\.test\.mjs/)
})

// MUTATION: the build reports no problem, or a problem on every input, or a missing table or row
// rule passes
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, missing-table-accepted,
// missing-row-rule-accepted
test('the build fails when no migration creates a table or a row rule', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  rows.tables.push(table('ghost'))
  rows.rowRules.push(rule('orders', 'ghost_rule'))
  const out = buildDatabase(rows, migrations)
  assert.equal(out.errors.length, 2, out.errors.join('\n'))
  assert.match(out.errors.join('\n'), /public\.ghost: no migration creates it/)
  assert.match(out.errors.join('\n'), /public\.orders: no migration creates row rule ghost_rule/)
})

// MUTATION: a quoted rule name, IF NOT EXISTS or a materialized view is not read
// GROUP: catalogue-db-always-blocks, quoted-rule-name-not-read, if-not-exists-not-read,
// materialized-view-not-read
test('a quoted row rule name, IF NOT EXISTS and a materialized view are found', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows } = fixture({
    ...clean(),
    rowRules: [rule('orders', 'Own orders only')],
  })
  rows.tables.push(table('totals', { kind: 'view' }))
  const sql = [
    'CREATE TABLE IF NOT EXISTS "public"."orders" (id uuid);',
    'CREATE MATERIALIZED VIEW public.totals AS SELECT 1;',
    'CREATE POLICY "Own orders only" ON public.orders FOR SELECT USING (true);',
    createSql.fn(rows.functions[0]),
  ].join('\n')
  const out = buildDatabase(rows, [{ file: 'supabase/migrations/1_a.sql', sql }])
  assert.deepEqual(out.errors, [])
})

// MUTATION: the storage table needs a migration
// GROUP: catalogue-db-always-blocks, storage-table-needs-migration
test('the storage table lists its row rules and needs no migration of its own', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  rows.tables.push(table('objects', { schema: 'storage' }))
  rows.rowRules.push(rule('objects', 'read_images', { schema: 'storage' }))
  migrations.push({
    file: 'supabase/migrations/2_b.sql',
    sql: createSql.rule(rows.rowRules[0]),
  })
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  const storage = out.tables.find((t) => t.id === 'storage.objects')
  assert.deepEqual(
    storage.rowRules.map((r) => [r.name, r.file]),
    [['read_images', 'supabase/migrations/2_b.sql']],
  )
})

// MUTATION: ALTER POLICY is not read, or row rules keep the query order
// GROUP: catalogue-db-always-blocks, alter-policy-not-read, row-rules-not-sorted
test('a row rule takes the file of the last migration that creates or alters it', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture({
    ...clean(),
    rowRules: [rule('orders', 'own_orders'), rule('orders', 'all_orders')],
  })
  migrations.push(
    {
      file: 'supabase/migrations/2_b.sql',
      sql: 'ALTER POLICY own_orders ON orders USING (false);',
    },
    {
      file: 'supabase/migrations/3_c.sql',
      sql: 'ALTER POLICY "own_orders" ON public.orders USING (true);',
    },
  )
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  assert.deepEqual(
    out.tables[0].rowRules.map((r) => [r.name, r.file]),
    [
      ['all_orders', 'supabase/migrations/1_a.sql'],
      ['own_orders', 'supabase/migrations/3_c.sql'],
    ],
  )
})

// MUTATION: only the last creation of a name is read
// GROUP: catalogue-db-always-blocks, only-last-creation-read,
// stale-body-accepted
test('a function keeps its file when a later version of it is dropped', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  const dropped = { ...sqlFn('read_orders', 'SELECT 1'), arguments: 'p_id uuid' }
  migrations.push(
    {
      file: 'supabase/migrations/2_b.sql',
      sql: createSql.fn(dropped),
    },
    {
      file: 'supabase/migrations/3_c.sql',
      sql: 'DROP FUNCTION public.read_orders(uuid);',
    },
  )
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  assert.equal(out.functions[0].file, 'supabase/migrations/1_a.sql')
})

// MUTATION: the other schema is not read
// GROUP: catalogue-db-always-blocks, moved-function-not-found
test('a function that moved to the other schema takes the file that holds its body', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  Object.assign(rows.functions[0], { id: 'private.read_orders', schema: 'private' })
  migrations.push({
    file: 'supabase/migrations/2_b.sql',
    sql: 'ALTER FUNCTION public.read_orders() SET SCHEMA private;',
  })
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  assert.deepEqual(
    [out.functions[0].id, out.functions[0].file],
    ['private.read_orders', 'supabase/migrations/1_a.sql'],
  )
})

// MUTATION: the other schema is read first
// GROUP: catalogue-db-always-blocks, other-schema-read-first,
// functions-not-sorted
test('a function takes the file of its own schema when the other schema has the same function', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  const twin = { ...rows.functions[0], id: 'private.read_orders', schema: 'private' }
  rows.functions.push(twin)
  migrations.push({ file: 'supabase/migrations/2_b.sql', sql: createSql.fn(twin) })
  const out = buildDatabase(rows, migrations)
  assert.deepEqual(out.errors, [])
  assert.deepEqual(
    out.functions.map((f) => [f.id, f.file]),
    [
      ['private.read_orders', 'supabase/migrations/2_b.sql'],
      ['public.read_orders', 'supabase/migrations/1_a.sql'],
    ],
  )
})

// MUTATION: the build reports no problem, or a problem on every input, or the error does not say
// what to do
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, missing-table-accepted,
// missing-row-rule-accepted, rename-not-named
test('the build fails and names the reader when a table, row rule or function is renamed', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture({ ...clean(), rowRules: [rule('orders', 'own_orders')] })
  rows.tables[0].name = 'sales'
  rows.rowRules[0].table = 'sales'
  Object.assign(rows.functions[0], { id: 'public.read_sales', name: 'read_sales' })
  migrations.push({
    file: 'supabase/migrations/2_b.sql',
    sql: 'ALTER TABLE orders RENAME TO sales;\nALTER FUNCTION read_orders() RENAME TO read_sales;',
  })
  const { errors } = buildDatabase(rows, migrations)
  const unread = errors.filter((e) =>
    e.endsWith('(renamed or moved? extend the reader in catalogue-db.mjs)'),
  )
  assert.deepEqual(
    unread.map((e) => e.split(':')[0]),
    ['public.sales', 'public.sales', 'public.read_sales'],
  )
})

/** `build` spawned in a fixture repo, with a `psql` that answers with `rows`. */
function spawnBuild({ tables, functions }, check, args = ['build']) {
  const { rows, migrations } = fixture({ tables, functions })
  withPrograms({ psql: rows }, (env) =>
    withRepo((r) => {
      for (const m of migrations) r.write(m.file, m.sql)
      const before = readFileSync(join(r.dir, TABLES_FILE), 'utf8')
      const res = runNode('catalogue-db build', [DB_CLI, ...args], { cwd: r.dir, env })
      check(res, {
        before,
        read: (file) => readFileSync(join(r.dir, file), 'utf8'),
      })
    }),
  )
}

// MUTATION: the build reports a problem on every input, or the files are not written
// CONTROL: green
// GROUP: catalogue-db-always-blocks, files-not-written
test('build writes both files and exits 0 on a clean database', () => {
  spawnBuild(clean(), (res, { read }) => {
    assert.equal(res.status, 0, res.stderr)
    const { tables } = JSON.parse(read(TABLES_FILE))
    const { functions } = JSON.parse(read(FUNCTIONS_FILE))
    assert.deepEqual(
      tables.map((t) => t.id),
      ['public.orders'],
    )
    assert.deepEqual(
      functions.map((f) => f.id),
      ['public.read_orders'],
    )
    assert.ok(!('description' in functions[0]), 'an empty field is written')
  })
})

// MUTATION: the build reports no problem, or only a wrong one, or a problem exits 0, or a list
// without links passes
// CONTROL: red
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, build-problem-exits-0,
// no-link-accepted
test('build exits 1, names the problem and writes nothing when the database has a problem', () => {
  const parts = { tables: [table('orders')], functions: [sqlFn('a_fn', 'SELECT 1')] }
  spawnBuild(parts, (res, { read, before }) => {
    assert.equal(res.status, 1, res.stderr)
    assert.match(res.stderr, /no function has a link/)
    assert.equal(read(TABLES_FILE), before)
  })
})

// MUTATION: a wrong command exits 0
// GROUP: wrong-command-exits-0
test('a command other than build exits 2 and writes nothing', () => {
  spawnBuild(
    clean(),
    (res, { read, before }) => {
      assert.equal(res.status, 2, res.stderr)
      assert.equal(read(TABLES_FILE), before)
    },
    ['biuld'],
  )
})

// MUTATION: a function links to itself
// GROUP: self-link-kept
test('a function that calls itself does not list itself', async () => {
  const out = await build({
    tables: [table('orders')],
    functions: [sqlFn('walk', 'SELECT public.walk() FROM public.orders')],
  })
  assert.deepEqual(usesOf(out, 'public.walk'), [named('public.orders')])
})

// MUTATION: a link found by name replaces a checked link, or every PL/pgSQL function gets links by
// name
// GROUP: name-replaces-checked, checked-function-read-by-name
test('a checked function keeps its checked links unmarked and gets no other table by name', async () => {
  const out = await build({
    tables: [table('orders'), table('log')],
    functions: [
      fn('dynamic', "BEGIN EXECUTE 'SELECT 1 FROM public.orders'; END"),
      fn('plain', 'BEGIN UPDATE public.orders SET id = id; END'),
    ],
    checked: [
      { from: 'public.dynamic', to: 'public.orders' },
      { from: 'public.plain', to: 'public.log' },
    ],
  })
  assert.deepEqual(usesOf(out, 'public.dynamic'), [{ id: 'public.orders' }])
  assert.deepEqual(usesOf(out, 'public.plain'), [{ id: 'public.log' }])
})

// MUTATION: a bare word is a link, or a name without schema is not in public, or a call is not read
// GROUP: bare-word-linked, default-schema-dropped, call-not-read
test('a name without schema is a link after FROM or in a call, and not as a bare word', async () => {
  const out = await build({
    tables: [table('orders'), table('secrets')],
    functions: [
      sqlFn('helper', 'SELECT 1'),
      sqlFn('caller', 'SELECT secrets, helper() FROM orders'),
    ],
  })
  assert.deepEqual(usesOf(out, 'public.caller'), [named('public.helper'), named('public.orders')])
})

// MUTATION: an E string ends at its escaped quote
// GROUP: escape-string-not-read
test('a table name in an escape string is not a link', async () => {
  const out = await build({
    tables: [table('orders'), table('secrets')],
    functions: [sqlFn('other', "SELECT E'it\\'s public.secrets' FROM public.orders")],
  })
  assert.deepEqual(usesOf(out, 'public.other'), [named('public.orders')])
})

// MUTATION: a quoted name is not one token
// GROUP: quoted-name-not-a-token
test('a comment mark inside a quoted name does not hide the rest of the line', async () => {
  const out = await build({
    tables: [table('orders')],
    functions: [sqlFn('other', 'SELECT 1 AS "a -- b" FROM public.orders')],
  })
  assert.deepEqual(usesOf(out, 'public.other'), [named('public.orders')])
})

// MUTATION: a link that PostgreSQL stores for a function is dropped, or it gets the mark of a name
// GROUP: stored-function-link-dropped, name-replaces-checked
test('a table in the signature of a function is a link without a mark', async () => {
  const out = await build({
    tables: [table('orders'), table('items')],
    functions: [
      fn('silent', 'BEGIN END', { uses: ['public.orders'] }),
      fn('both', 'SELECT * FROM public.orders, public.items', {
        language: 'sql',
        uses: ['public.orders'],
      }),
    ],
  })
  assert.deepEqual(out.errors, [])
  assert.deepEqual(usesOf(out, 'public.silent'), [{ id: 'public.orders' }])
  assert.deepEqual(usesOf(out, 'public.both'), [named('public.items'), { id: 'public.orders' }])
})

const withLink = {
  'a table': (rows) => rows.tables[0].uses.push('public.ghost'),
  'a trigger': (rows) =>
    rows.tables[0].triggers.push({ name: 'trg', function: 'public.ghost', definition: 'x' }),
  'a row rule': (rows) => rows.rowRules[0].uses.push('public.ghost'),
  'a function': (rows) => rows.functions[0].uses.push('public.ghost'),
  'the start of a checked link': (rows) =>
    rows.checked.push({ from: 'public.ghost', to: 'public.orders' }),
  'the end of a checked link': (rows) =>
    rows.checked.push({ from: 'public.read_orders', to: 'public.ghost' }),
}

// MUTATION: the build reports no problem, or a problem on every input, or one source of links is
// not compared with the items
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, unknown-link-accepted,
// unknown-row-link-accepted, unknown-trigger-function-accepted, unknown-checked-link-accepted
test('the build fails when a link names an id that is not an item', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  for (const [source, add] of Object.entries(withLink)) {
    const { rows, migrations } = fixture({ ...clean(), rowRules: [rule('orders', 'own_orders')] })
    assert.deepEqual(buildDatabase(rows, migrations).errors, [], source)
    add(rows)
    assert.deepEqual(
      buildDatabase(rows, migrations).errors,
      ['public.ghost: a link names it, but no item'],
      source,
    )
  }
})

// MUTATION: the build reports a problem on every input, or a trigger without a function id fails it
// GROUP: catalogue-db-always-blocks, trigger-of-another-schema-refused
test('a trigger that runs a function of another schema does not fail the build', async () => {
  const parts = clean()
  parts.tables[0].triggers = [{ name: 'trg', function: null, definition: 'x' }]
  assert.deepEqual((await build(parts)).errors, [])
})

// MUTATION: the row security of a table, of the storage table, or the mode of a view is left out,
// or tables keep the query order
// GROUP: table-security-dropped, storage-security-dropped, tables-not-sorted
test('a table says if row security is on, and a view says with whose rights it reads', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture({
    ...clean(),
    tables: [
      table('orders', { rowSecurity: 'off' }),
      table('open_orders', { kind: 'view', rowSecurity: null, securityInvoker: 'on' }),
    ],
  })
  rows.tables.push(table('objects', { schema: 'storage', rowSecurity: 'on' }))
  const { tables } = buildDatabase(rows, migrations)
  assert.deepEqual(
    tables.map((t) => [t.id, t.rowSecurity ?? null, t.securityInvoker ?? null]),
    [
      ['public.open_orders', null, 'on'],
      ['public.orders', 'off', null],
      ['storage.objects', 'on', null],
    ],
  )
})

// MUTATION: a name in quotation marks is not read
// GROUP: quoted-mention-not-read
test('a name in quotation marks is a link, with and without its schema', async () => {
  const out = await build({
    tables: [table('orders'), table('items'), table('log')],
    functions: [
      sqlFn(
        'quoted',
        'SELECT 1 FROM "public"."orders" JOIN "items" ON true JOIN public."log" ON true',
      ),
    ],
  })
  assert.deepEqual(usesOf(out, 'public.quoted'), [
    named('public.items'),
    named('public.log'),
    named('public.orders'),
  ])
})

const FILE = 'supabase/migrations/1_a.sql'

// Every value differs from the default of the test kit.
const fullTable = {
  rowSecurity: 'on',
  description: 'All orders',
  columns: [{ name: 'total', type: 'integer', nullable: true, default: null, generated: '1 + 1' }],
  constraints: [{ name: 'orders_pkey', definition: 'PRIMARY KEY (id)' }],
  indexes: [{ name: 'orders_idx', definition: 'CREATE INDEX orders_idx ON public.orders (id)' }],
  triggers: [{ name: 'trg', function: 'public.stamp', definition: 'x', state: 'always' }],
  rights: ['anon: SELECT', 'authenticated: UPDATE (total)'],
}
const fullRule = {
  description: 'Own orders',
  restrictive: true,
  command: 'UPDATE',
  roles: ['anon', 'service_role'],
  using: '(id = 1)',
  check: '(id = 2)',
}
const fullFunction = {
  description: 'Stamps an order',
  arguments: 'p_id uuid',
  result: 'integer',
  language: 'sql',
  securityDefiner: true,
  settings: ['search_path=""'],
  grants: ['authenticated', 'public'],
}

// MUTATION: a table loses its rights, constraints, indexes or row security
// GROUP: table-limits-dropped, table-security-dropped
test('a table item holds every value that the database gives for it', async () => {
  const { tables } = await build({
    tables: [table('orders', { ...fullTable, uses: ['public.orders'] })],
    functions: [fn('stamp', 'BEGIN END')],
  })
  assert.deepEqual(tables, [
    {
      id: 'public.orders',
      kind: 'table',
      securityInvoker: undefined,
      file: FILE,
      tags: ['database'],
      uses: [{ id: 'public.orders' }],
      rowRules: [],
      ...fullTable,
    },
  ])
})

// MUTATION: a row rule loses its restrictive mark, command, roles or conditions
// GROUP: row-rule-limits-dropped, row-rule-conditions-dropped
test('a row rule holds every value that the database gives for it', async () => {
  const { tables } = await build({
    ...clean(),
    rowRules: [rule('orders', 'own_orders', { ...fullRule, uses: ['public.read_orders'] })],
  })
  assert.deepEqual(tables[0].rowRules, [
    {
      name: 'own_orders',
      file: FILE,
      tags: ['database'],
      uses: [{ id: 'public.read_orders' }],
      ...fullRule,
    },
  ])
})

// MUTATION: a function loses its security mode, settings, grants or stored links
// GROUP: function-limits-dropped, stored-function-link-dropped
test('a function item holds every value that the database gives for it', async () => {
  const { functions } = await build({
    tables: [table('orders')],
    functions: [fn('stamp', 'SELECT 1', { ...fullFunction, uses: ['public.orders'] })],
  })
  assert.deepEqual(functions, [
    {
      id: 'public.stamp',
      file: FILE,
      tags: ['database'],
      uses: [{ id: 'public.orders' }],
      ...fullFunction,
    },
  ])
})

// MUTATION: ONLY after a keyword is read as the name of a table, or a name without schema is not in
// public
// GROUP: only-read-as-a-name, default-schema-dropped
test('a table without schema after FROM ONLY, JOIN ONLY or UPDATE ONLY is a link', async () => {
  const out = await build({
    tables: [table('orders'), table('items'), table('log')],
    functions: [
      sqlFn('reader', 'SELECT 1 FROM ONLY orders JOIN ONLY items ON true'),
      sqlFn('writer', 'UPDATE ONLY log SET id = id'),
    ],
  })
  assert.deepEqual(usesOf(out, 'public.reader'), [named('public.items'), named('public.orders')])
  assert.deepEqual(usesOf(out, 'public.writer'), [named('public.log')])
})

// MUTATION: a function does not show a trigger of another schema that runs it, or it loses its
// definition or state, or a function with no such trigger gets the key
// GROUP: outside-run-trigger-refused, outside-trigger-not-shown, outside-trigger-key-on-every-function,
// outside-definition-dropped, outside-state-dropped
test('a function shows each trigger of another schema that runs it, and no table changes', async () => {
  const plain = await build(clean())
  const parts = clean()
  parts.functions.push(fn('stamp', 'BEGIN RETURN NEW; END', { result: 'trigger' }))
  const onUsers = {
    table: 'auth.users',
    name: 'trg',
    definition: 'CREATE TRIGGER trg',
    state: null,
  }
  const onFiles = {
    table: 'storage.objects',
    name: 'trg',
    definition: 'CREATE TRIGGER trg ON storage.objects',
    state: 'disabled',
  }
  parts.outsideTriggers = [
    { ...onUsers, function: 'public.stamp', uses: null },
    { ...onFiles, function: 'public.stamp', uses: null },
  ]
  const out = await build(parts)
  assert.deepEqual(out.errors, [])
  const item = (id) => out.functions.find((f) => f.id === id)
  assert.deepEqual(item('public.stamp').outsideTriggers, [onUsers, onFiles])
  assert.equal('outsideTriggers' in item('public.read_orders'), false)
  assert.deepEqual(out.tables, plain.tables)
})

// MUTATION: a trigger function that only a trigger of another schema runs gets a table by name
// GROUP: outside-fired-trigger-read-by-name
test('a trigger function of another schema gets no table by name', async () => {
  const out = await build({
    tables: [table('log'), table('other')],
    functions: [
      fn('stamp', 'BEGIN UPDATE public.other SET id = id; RETURN NEW; END', { result: 'trigger' }),
    ],
    checked: [{ from: 'public.stamp', to: 'public.log' }],
    outsideTriggers: [
      { table: 'auth.users', name: 'trg', function: 'public.stamp', definition: 'x', state: null },
    ],
  })
  assert.deepEqual(usesOf(out, 'public.stamp'), [{ id: 'public.log' }])
})

// MUTATION: the build reports no problem, or a problem on every input, or a trigger condition is
// not reported, or its item is not named
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, outside-trigger-accepted,
// outside-condition-not-named
test('the build fails when a trigger on a table of another schema has a condition with an item', async () => {
  const parts = clean()
  parts.outsideTriggers = [
    { table: 'auth.users', name: 'both', function: 'public.read_orders', uses: null },
    { table: 'auth.users', name: 'both', function: null, uses: 'public.orders' },
    { table: 'auth.users', name: 'when', function: null, uses: 'public.read_orders' },
  ]
  assert.deepEqual((await build(parts)).errors, [
    'auth.users: trigger both has a condition with public.orders; extend the reader in catalogue-db.mjs',
    'auth.users: trigger when has a condition with public.read_orders; extend the reader in catalogue-db.mjs',
  ])
})

// MUTATION: the build reports no problem, or a problem on every input, or the row rule is not
// reported
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, outside-row-rule-accepted
test('the build fails when a row rule on a table of another schema uses an item', async () => {
  const parts = clean()
  parts.outsideRowRules = [{ table: 'auth.users', name: 'own' }]
  assert.deepEqual((await build(parts)).errors, [
    'auth.users: row rule own uses an item; extend the reader in catalogue-db.mjs',
  ])
})

/** The links of a checked PL/pgSQL function with this body. `orders` is a table, `stamp` a function. */
const declaredUses = async (body) => {
  const out = await build({
    tables: [table('orders'), table('log'), table('open_orders', { kind: 'view' })],
    functions: [fn('stamp', 'BEGIN END', { uses: ['public.log'] }), fn('read', body)],
  })
  assert.deepEqual(out.errors, [])
  return usesOf(out, 'public.read')
}

// MUTATION: the build reports a problem on every input, or the declarations are not read, or the form
// with %TYPE or CONSTANT is not read, or a name is cut or matched with its case or needs its schema,
// or only the first section or its first line is read, or the name of the variable counts
// GROUP: catalogue-db-always-blocks, declarations-not-read, column-type-not-read,
// constant-type-not-read, cut-type-name-read, type-case-kept, type-schema-default-dropped,
// first-section-only, first-declaration-only, variable-name-counted
test('a variable with the type of a table or a view links the function to it', async () => {
  const forms = {
    'v_row orders;': 'public.orders',
    'v_row public.orders;': 'public.orders',
    'v_row Public.Orders;': 'public.orders',
    'v_row "public"."orders";': 'public.orders',
    'v_row public.orders%ROWTYPE;': 'public.orders',
    'v_rows public.orders[];': 'public.orders',
    'v_id orders.id%TYPE;': 'public.orders',
    'v_id public.orders.id%type;': 'public.orders',
    'v_id "orders"."id"%TYPE;': 'public.orders',
    'v_row CONSTANT public.orders := public.first();': 'public.orders',
    'v_view open_orders;': 'public.open_orders',
    "v_n int := 1;\n  v_text text := 'a;b';\n  v_row orders;": 'public.orders',
  }
  for (const [line, id] of Object.entries(forms)) {
    assert.deepEqual(await declaredUses(`DECLARE\n  ${line}\nBEGIN\nEND`), [named(id)], line)
  }
  const nested =
    'DECLARE v_n int; BEGIN v_n := 1; <<inner>> DECLARE v_row public.orders; BEGIN END; END'
  assert.deepEqual(await declaredUses(nested), [named('public.orders')])
})

// MUTATION: the build reports a problem on every input, or the name of a variable, a comment, a string
// or a function name counts, or the links of PostgreSQL are left out
// GROUP: catalogue-db-always-blocks, variable-name-counted, column-type-not-read,
// declared-function-linked, declaration-text-not-stripped, comments-not-removed,
// strings-not-removed, stored-function-link-dropped
test('a declaration that has no type of a table gives no link', async () => {
  for (const body of [
    'DECLARE orders uuid; BEGIN END',
    'DECLARE orders uuid; v_other orders%TYPE; BEGIN END',
    'DECLARE v_id uuid; -- v_row public.orders;\nBEGIN END',
    'DECLARE v_id uuid; /* ; v_row public.orders; */ BEGIN END',
    "DECLARE v_text text := 'x; v_row public.orders;'; BEGIN END",
    'DECLARE v_id stamp; BEGIN END',
    '-- DECLARE v_row public.orders;\nBEGIN END',
    'DECLARE v_id uuid; BEGIN v_id := id; v_row orders; END',
  ]) {
    assert.deepEqual(await declaredUses(body), [], body)
  }
})

// MUTATION: a link found by a declaration replaces a checked link
// GROUP: declared-replaces-checked
test('a checked link stays unmarked when a variable also has the type of the table', async () => {
  const out = await build({
    tables: [table('orders')],
    functions: [fn('read', 'DECLARE v_row public.orders; BEGIN END')],
    checked: [{ from: 'public.read', to: 'public.orders' }],
  })
  assert.deepEqual(usesOf(out, 'public.read'), [{ id: 'public.orders' }])
})

// MUTATION: the build reports no problem, or a problem on every input, or any body passes, or the
// forms that are not read or the reader are not named
// GROUP: catalogue-db-always-passes, catalogue-db-always-blocks, stale-body-accepted,
// unread-body-not-named, rename-not-named
test('the build fails and names the form when a function has a BEGIN ATOMIC or a single-quoted body', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows, migrations } = fixture(clean())
  rows.functions.push(sqlFn('atomic', ''), sqlFn('quoted', 'SELECT 1'))
  const sql = [
    'CREATE FUNCTION public.atomic() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END;',
    "CREATE FUNCTION public.quoted() RETURNS int LANGUAGE sql AS 'SELECT 1';",
  ].join('\n')
  migrations.push({ file: 'supabase/migrations/2_b.sql', sql })
  const reason =
    'no migration of that name holds the live body; a BEGIN ATOMIC body and a body in single quotes are not read (renamed or moved? extend the reader in catalogue-db.mjs)'
  assert.deepEqual(buildDatabase(rows, migrations).errors, [
    `public.atomic: ${reason}`,
    `public.quoted: ${reason}`,
  ])
})

// MUTATION: the links of a function, a table or a row rule keep the order of the query rows
// GROUP: uses-unsorted, table-uses-unsorted
test('the links of each item are in one order, whatever the order of the database rows', async () => {
  const parts = (ids) => ({
    tables: [table('a'), table('b'), table('c', { uses: [...ids] })],
    rowRules: [rule('a', 'own', { uses: [...ids] })],
    functions: [fn('stamp', 'BEGIN END')],
    checked: ids.map((to) => ({ from: 'public.stamp', to })),
  })
  for (const ids of [
    ['public.b', 'public.a'],
    ['public.a', 'public.b'],
  ]) {
    const { tables, functions } = await build(parts(ids))
    const sorted = [{ id: 'public.a' }, { id: 'public.b' }]
    assert.deepEqual(functions[0].uses, sorted)
    assert.deepEqual(tables[2].uses, sorted)
    assert.deepEqual(tables[0].rowRules[0].uses, sorted)
  }
})

// MUTATION: a name in capital letters in a function body or a migration is not read
// GROUP: catalogue-db-always-blocks, mention-case-kept, create-case-kept,
// quoted-rule-name-not-read
test('a name in capital letters is the same name, in a function body and in a migration', async () => {
  const { buildDatabase } = await import('./catalogue-db.mjs')
  const { rows } = fixture({ ...clean(), rowRules: [rule('orders', 'Own Orders')] })
  rows.functions[0].body = 'SELECT * FROM PUBLIC.ORDERS'
  const sql = [
    'CREATE TABLE Public.Orders (id uuid);',
    'CREATE POLICY "Own Orders" ON Public.Orders USING (true);',
    'CREATE FUNCTION Public.Read_Orders() RETURNS void LANGUAGE sql AS $$SELECT * FROM PUBLIC.ORDERS$$;',
  ].join('\n')
  const out = buildDatabase(rows, [{ file: 'supabase/migrations/1_a.sql', sql }])
  assert.deepEqual(out.errors, [])
  assert.deepEqual(usesOf(out, 'public.read_orders'), [named('public.orders')])
})

// MUTATION: the word `execute` in a comment or a string makes the strings of the body count
// GROUP: execute-read-in-comment, comments-not-removed, strings-not-removed
test('the word execute in a comment or a string does not turn a quoted name into a link', async () => {
  const parts = clean()
  parts.tables.push(table('secrets'))
  parts.functions.push(
    sqlFn('noted', "-- execute\nSELECT 'public.secrets' FROM public.orders"),
    sqlFn('quoted', "SELECT 'execute', 'public.secrets' FROM public.orders"),
  )
  const out = await build(parts)
  assert.deepEqual(usesOf(out, 'public.noted'), [named('public.orders')])
  assert.deepEqual(usesOf(out, 'public.quoted'), [named('public.orders')])
})

// MUTATION: a trigger function with a trigger gets links by name
// GROUP: fired-trigger-read-by-name
test('a trigger function with a trigger gets no table by name', async () => {
  const trigger = { name: 'trg', function: 'public.stamp', definition: 'CREATE TRIGGER trg' }
  const out = await build({
    tables: [table('orders', { triggers: [trigger] }), table('log'), table('other')],
    functions: [
      fn('stamp', 'BEGIN UPDATE public.other SET id = id; RETURN NEW; END', { result: 'trigger' }),
    ],
    checked: [{ from: 'public.stamp', to: 'public.log' }],
  })
  assert.deepEqual(usesOf(out, 'public.stamp'), [{ id: 'public.log' }])
})

// MUTATION: `build` accepts an argument after it
// GROUP: extra-argument-accepted
test('build with one more argument exits 2 and writes nothing', () => {
  spawnBuild(
    clean(),
    (res, { read, before }) => {
      assert.equal(res.status, 2, res.stderr)
      assert.equal(read(TABLES_FILE), before)
    },
    ['build', 'now'],
  )
})
