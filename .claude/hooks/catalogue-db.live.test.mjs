// Run: node --test .claude/hooks/catalogue-db.live.test.mjs
//
// Controls of the database catalogue against the running local database (#2251, PR 1).
// Every statement that changes something stands in a transaction that is rolled back.
// Not in the suites of the mutation harness.

import './git-env.testkit.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FUNCTIONS_FILE, TABLES_FILE } from './catalogue.testkit.mjs'
import { runNode } from './spawn.testkit.mjs'

const HOOKS = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HOOKS, '..', '..')

function psql(sql) {
  const args = ['-U', 'postgres', '-d', 'postgres', '-tAq', '-v', 'ON_ERROR_STOP=1']
  let r = spawnSync('psql', ['-h', 'localhost', '-p', '54322', ...args], {
    input: sql,
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: 'postgres' },
  })
  if (r.error) {
    r = spawnSync('docker', ['exec', '-i', 'supabase_db_lmsplusv2', 'psql', ...args], {
      input: sql,
      encoding: 'utf8',
    })
  }
  assert.equal(r.status, 0, r.error?.message ?? r.stderr)
  return r.stdout.trim()
}

/** `from>to` lines of a query, without the links of a function to itself. */
const linkLines = (out) =>
  out
    .split('\n')
    .filter(Boolean)
    .filter((l) => l.split('>')[0] !== l.split('>')[1])

const baseId = (id) => id.replace(/\(.*$/, '')
const functionLinks = () => {
  assert.ok(existsSync(join(ROOT, FUNCTIONS_FILE)), `${FUNCTIONS_FILE} is missing`)
  const { functions } = JSON.parse(readFileSync(join(ROOT, FUNCTIONS_FILE), 'utf8'))
  return new Set(functions.flatMap((f) => f.uses.map((u) => `${baseId(f.id)}>${baseId(u.id)}`)))
}

const leftovers = () =>
  psql(`select (select count(*) from pg_extension where extname = 'plpgsql_check'),
          (select count(*) from pg_namespace where nspname = 'proof');`)

test('a second build changes no byte and leaves no extension in the database', () => {
  const run = () => {
    const res = runNode('catalogue-db build', [join(HOOKS, 'catalogue-db.mjs'), 'build'], {
      cwd: ROOT,
    })
    assert.equal(res.status, 0, res.stderr)
    return [TABLES_FILE, FUNCTIONS_FILE].map((f) => readFileSync(join(ROOT, f), 'utf8'))
  }
  const files = [TABLES_FILE, FUNCTIONS_FILE].map((f) => join(ROOT, f))
  const committed = files.map((f) => readFileSync(f))
  assert.equal(leftovers(), '0|0')
  try {
    const first = run()
    assert.deepEqual(run(), first)
    assert.equal(leftovers(), '0|0')
  } finally {
    files.forEach((f, i) => {
      writeFileSync(f, committed[i])
    })
  }
})

// The body of each SQL function, parsed by PostgreSQL, gives its links in pg_depend.
const PROOF = `
begin;
create schema proof;
create temp table made (src text, copy oid) on commit drop;
do $proof$
declare f record; ddl text; copy oid; n int := 0;
begin
  for f in
    select p.oid, p.proname, ns.nspname, p.prosrc
    from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where ns.nspname in ('public', 'private') and l.lanname = 'sql' and p.prosqlbody is null
  loop
    n := n + 1;
    ddl := pg_get_functiondef(f.oid);
    ddl := replace(ddl, format('FUNCTION %I.%I(', f.nspname, f.proname),
                        format('FUNCTION proof.f%s(', n));
    ddl := regexp_replace(ddl, 'AS (\\$[a-z_]*\\$).*$', '');
    ddl := ddl || 'BEGIN ATOMIC ' || regexp_replace(f.prosrc, ';\\s*$', '') || E'\\n; END';
    execute ddl;
    select oid into copy from pg_proc
      where proname = 'f' || n and pronamespace = 'proof'::regnamespace;
    insert into made values (f.nspname || '.' || f.proname, copy);
  end loop;
end
$proof$;
select 'count>' || count(*) from made;
select m.src || '>' || ns.nspname || '.' || c.relname
from made m
join pg_depend d on d.classid = 'pg_proc'::regclass and d.objid = m.copy
  and d.refclassid = 'pg_class'::regclass
join pg_class c on c.oid = d.refobjid and c.relkind in ('r', 'p', 'v')
join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname in ('public', 'private')
union
select m.src || '>' || ns.nspname || '.' || p.proname
from made m
join pg_depend d on d.classid = 'pg_proc'::regclass and d.objid = m.copy
  and d.refclassid = 'pg_proc'::regclass
join pg_proc p on p.oid = d.refobjid
join pg_namespace ns on ns.oid = p.pronamespace and ns.nspname in ('public', 'private')
order by 1;
rollback;
`

test('the links of each SQL function equal the links that the PostgreSQL parser finds', () => {
  const inFile = functionLinks()
  const [count, ...rows] = psql(PROOF).split('\n')
  assert.ok(Number(count.split('>')[1]) > 0, 'no SQL function to prove')
  const proven = linkLines(rows.join('\n'))
  assert.ok(proven.length > 0, 'no link to prove')
  const sqlFunctions = new Set(
    psql(`select ns.nspname || '.' || p.proname from pg_proc p
            join pg_namespace ns on ns.oid = p.pronamespace
            join pg_language l on l.oid = p.prolang
            where ns.nspname in ('public', 'private') and l.lanname = 'sql';`).split('\n'),
  )
  const listed = [...inFile].filter((l) => sqlFunctions.has(l.split('>')[0]))
  assert.deepEqual(linkLines(listed.join('\n')).sort(), proven.sort())
  assert.equal(leftovers(), '0|0')
})

const CHECKED = `
begin;
create extension plpgsql_check;
with fns as (
  select p.oid, ns.nspname || '.' || p.proname as src,
         p.prorettype = 'trigger'::regtype as is_trigger
  from pg_proc p
  join pg_namespace ns on ns.oid = p.pronamespace
  join pg_language l on l.oid = p.prolang
  where ns.nspname in ('public', 'private') and l.lanname = 'plpgsql'
), pairs as (
  select oid, src, 0::oid as relid from fns where not is_trigger
  union
  select f.oid, f.src, t.tgrelid from fns f join pg_trigger t on t.tgfoid = f.oid
  where f.is_trigger and not t.tgisinternal
)
select distinct p.src || '>' || d.schema || '.' || d.name
from pairs p
cross join lateral plpgsql_show_dependency_tb(p.oid::regprocedure, p.relid::regclass) d
where d.type in ('FUNCTION', 'RELATION') and d.schema in ('public', 'private')
order by 1;
rollback;
`

test('every link that plpgsql_check finds is in the functions file', () => {
  const inFile = functionLinks()
  const checked = linkLines(psql(CHECKED))
  assert.ok(checked.length > 0, 'plpgsql_check found no link')
  assert.deepEqual(
    checked.filter((l) => !inFile.has(l)),
    [],
  )
  assert.equal(leftovers(), '0|0')
})
