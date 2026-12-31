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
import { buildDatabase } from './catalogue-db.mjs'
import { readMigrations } from './catalogue-db-read.mjs'
import { runNode } from './spawn.testkit.mjs'

const HOOKS = dirname(fileURLToPath(import.meta.url))
const ROOT = join(HOOKS, '..', '..')

function psql(sql) {
  const args = ['-U', 'postgres', '-d', 'postgres', '-X', '-tAq', '-v', 'ON_ERROR_STOP=1']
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
const linksOf = (functions) =>
  new Set(functions.flatMap((f) => f.uses.map((u) => `${baseId(f.id)}>${baseId(u.id)}`)))
const functionLinks = () => {
  assert.ok(existsSync(join(ROOT, FUNCTIONS_FILE)), `${FUNCTIONS_FILE} is missing`)
  return linksOf(JSON.parse(readFileSync(join(ROOT, FUNCTIONS_FILE), 'utf8')).functions)
}

// Objects for the paths that the schema of the repo does not have. They stand in a transaction that
// is rolled back. No body of a function names the table that its signature names.
const PLANTED = `
set local lock_timeout = '3s';
create table public.cat2251_open (id uuid);
create table public.cat2251_forced (id uuid);
alter table public.cat2251_forced enable row level security;
alter table public.cat2251_forced force row level security;
create table public.cat2251_enabled (id uuid);
alter table public.cat2251_enabled enable row level security;
create view public.cat2251_invoker with (security_invoker = on) as
  select id from public.cat2251_open;
create view public.cat2251_owner as select id from public.cat2251_open;
create materialized view public.cat2251_stored as select id from public.cat2251_open;

create function public.cat2251_argument(p_row public.cat2251_open) returns int
  language sql as $$select 1$$;
create function public.cat2251_array(p_rows public.cat2251_open[]) returns int
  language plpgsql as $$begin return 1; end$$;
create function public.cat2251_setof() returns setof public.cat2251_open
  language plpgsql as $$begin return; end$$;
create function public.cat2251_out() returns table (n int, o_row public.cat2251_open)
  language plpgsql as $$begin return; end$$;
create function public.cat2251_versions(p_row public.cat2251_open) returns int
  language plpgsql as $$begin return 1; end$$;
create function public.cat2251_versions(p_row public.cat2251_open, p_n int) returns void
  language plpgsql as $$begin insert into public.cat2251_forced default values; end$$;

create function public.cat2251_fire() returns trigger
  language plpgsql as $$begin return new; end$$;
create trigger cat2251_normal before insert on public.cat2251_open
  for each row execute function public.cat2251_fire();
create trigger cat2251_disabled before insert on public.cat2251_open
  for each row execute function public.cat2251_fire();
create trigger cat2251_replica before insert on public.cat2251_open
  for each row execute function public.cat2251_fire();
create trigger cat2251_always before insert on public.cat2251_open
  for each row execute function public.cat2251_fire();
alter table public.cat2251_open disable trigger cat2251_disabled;
alter table public.cat2251_open enable replica trigger cat2251_replica;
alter table public.cat2251_open enable always trigger cat2251_always;

create table public.cat2251_limits (
  id uuid, amount int default 1, twice int generated always as (amount * 2) stored
);
revoke all on public.cat2251_limits from public, anon, authenticated, service_role;
grant select on public.cat2251_limits to anon;
grant update (amount, id) on public.cat2251_limits to authenticated;
alter table public.cat2251_limits enable row level security;
create policy cat2251_own on public.cat2251_limits as restrictive for update
  to authenticated, anon using (id is not null) with check (amount > 0);

create function public.cat2251_one_role() returns int
  language plpgsql as $$begin return 1; end$$;
revoke all on function public.cat2251_one_role() from public, anon, authenticated, service_role;
grant execute on function public.cat2251_one_role() to authenticated;
create function public.cat2251_everyone() returns int
  language plpgsql as $$begin return 1; end$$;
revoke all on function public.cat2251_everyone() from anon, authenticated, service_role;
grant execute on function public.cat2251_everyone() to public;
create function public.cat2251_definer() returns int
  language plpgsql security definer set search_path = 'pg_catalog'
  as $$begin return 1; end$$;
`

/** The build from the database with the objects of `planted` in it. */
function plantedBuild(planted = PLANTED) {
  const query = readFileSync(join(HOOKS, 'catalogue-db.sql'), 'utf8')
  const rows = JSON.parse(psql(`begin;\n${planted}\n${query}\nrollback;`))
  return buildDatabase(rows, [...readMigrations(), { file: 'planted.sql', sql: planted }])
}

const leftovers = () =>
  psql(`select (select count(*) from pg_extension where extname = 'plpgsql_check'),
          (select count(*) from pg_namespace where nspname = 'proof');`)
const BEFORE = leftovers()

test('a second build changes no byte and leaves the extensions of the database as they were', () => {
  const run = () => {
    const res = runNode('catalogue-db build', [join(HOOKS, 'catalogue-db.mjs'), 'build'], {
      cwd: ROOT,
    })
    assert.equal(res.status, 0, res.stderr)
    return [TABLES_FILE, FUNCTIONS_FILE].map((f) => readFileSync(join(ROOT, f), 'utf8'))
  }
  const files = [TABLES_FILE, FUNCTIONS_FILE].map((f) => join(ROOT, f))
  const committed = files.map((f) => readFileSync(f))
  assert.equal(leftovers(), BEFORE)
  try {
    const first = run()
    assert.deepEqual(run(), first)
    assert.equal(leftovers(), BEFORE)
  } finally {
    files.forEach((f, i) => {
      writeFileSync(f, committed[i])
    })
  }
})

// The body of each SQL function, parsed by PostgreSQL, gives its links in pg_depend.
const proofSql = (planted) => `
begin;
${planted}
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
union
select m.src || '>' || ns.nspname || '.' || c.relname
from made m
join pg_depend d on d.classid = 'pg_proc'::regclass and d.objid = m.copy
  and d.refclassid = 'pg_type'::regclass
join pg_type t on t.oid = d.refobjid
left join pg_type e on e.oid = t.typelem
join pg_class c on c.oid = coalesce(e.typrelid, t.typrelid) and c.relkind in ('r', 'p', 'v')
join pg_namespace ns on ns.oid = c.relnamespace and ns.nspname in ('public', 'private')
order by 1;
rollback;
`

/** Compares the links of every SQL function in `inFile` with those of the PostgreSQL parser. */
function assertProven(inFile, planted) {
  const [count, ...rows] = psql(proofSql(planted)).split('\n')
  assert.ok(Number(count.split('>')[1]) > 0, 'no SQL function to prove')
  const proven = linkLines(rows.join('\n'))
  assert.ok(proven.length > 0, 'no link to prove')
  const sqlFunctions = new Set(
    psql(`begin; ${planted}
          select ns.nspname || '.' || p.proname from pg_proc p
            join pg_namespace ns on ns.oid = p.pronamespace
            join pg_language l on l.oid = p.prolang
            where ns.nspname in ('public', 'private') and l.lanname = 'sql';
          rollback;`).split('\n'),
  )
  const listed = [...inFile].filter((l) => sqlFunctions.has(l.split('>')[0]))
  assert.deepEqual(linkLines(listed.join('\n')).sort(), proven.sort())
  assert.equal(leftovers(), BEFORE)
  return proven
}

test('the links of each SQL function equal the links that the PostgreSQL parser finds', () => {
  assertProven(functionLinks(), '')
})

test('the PostgreSQL parser also finds a table that only the signature of a SQL function names', () => {
  const proven = assertProven(linksOf(plantedBuild().functions), PLANTED)
  assert.ok(proven.includes('public.cat2251_argument>public.cat2251_open'), proven.join('\n'))
})

test('a table row in the signature of a function is a link of that function', () => {
  const { functions, errors } = plantedBuild()
  assert.deepEqual(errors, [])
  const uses = (id) => functions.find((f) => f.id === id)?.uses
  for (const name of ['argument', 'array', 'setof', 'out']) {
    assert.deepEqual(uses(`public.cat2251_${name}`), [{ id: 'public.cat2251_open' }], name)
  }
  assert.equal(leftovers(), BEFORE)
})

test('each version of a function with a table row as argument keeps its own links', () => {
  const { functions } = plantedBuild()
  const versions = functions.filter((f) => f.id.startsWith('public.cat2251_versions('))
  assert.deepEqual(
    versions.map((f) => [f.id, f.uses.map((u) => u.id)]),
    [
      ['public.cat2251_versions(p_row public.cat2251_open)', ['public.cat2251_open']],
      [
        'public.cat2251_versions(p_row public.cat2251_open, p_n integer)',
        ['public.cat2251_forced', 'public.cat2251_open'],
      ],
    ],
  )
})

test('the row security of a table, the mode of a view and the state of a trigger are read', () => {
  const { tables } = plantedBuild()
  const item = (id) => tables.find((t) => t.id === id)
  const security = (id) => [item(id).rowSecurity ?? null, item(id).securityInvoker ?? null]
  assert.deepEqual(security('public.cat2251_open'), ['off', null])
  assert.deepEqual(security('public.cat2251_enabled'), ['on', null])
  assert.deepEqual(security('public.cat2251_forced'), ['forced', null])
  assert.deepEqual(security('storage.objects'), ['on', null])
  assert.deepEqual(security('public.cat2251_invoker'), [null, 'on'])
  assert.deepEqual(security('public.cat2251_owner'), [null, 'off'])
  assert.deepEqual(security('public.cat2251_stored'), [null, null])
  assert.deepEqual(
    item('public.cat2251_open').triggers.map((t) => [t.name, t.state]),
    [
      ['cat2251_always', 'always'],
      ['cat2251_disabled', 'disabled'],
      ['cat2251_normal', null],
      ['cat2251_replica', 'replica'],
    ],
  )
})

test('the planted rights, generated column, row rule and function limits are read as planted', () => {
  const { tables, functions, errors } = plantedBuild()
  assert.deepEqual(errors, [])
  const limits = tables.find((t) => t.id === 'public.cat2251_limits')
  assert.deepEqual(limits.rights, ['anon: SELECT', 'authenticated: UPDATE (amount, id)'])
  assert.deepEqual(
    limits.columns.map((c) => [c.name, c.default, c.generated]),
    [
      ['id', null, null],
      ['amount', '1', null],
      ['twice', null, '(amount * 2)'],
    ],
  )
  const [{ restrictive, command, roles, using, check }] = limits.rowRules
  assert.deepEqual(
    { restrictive, command, roles, using, check },
    {
      restrictive: true,
      command: 'UPDATE',
      roles: ['anon', 'authenticated'],
      using: '(id IS NOT NULL)',
      check: '(amount > 0)',
    },
  )
  const modes = (name) => {
    const f = functions.find((x) => x.id === `public.cat2251_${name}`)
    return [f.grants, f.securityDefiner, f.settings]
  }
  assert.deepEqual(modes('one_role'), [['authenticated'], false, []])
  assert.deepEqual(modes('everyone'), [['public'], false, []])
  assert.deepEqual(modes('definer').slice(1), [true, ['search_path=pg_catalog']])
})

// What PostgreSQL itself says about the rights and limits, without catalogue-db.sql.
const LIMITS_SQL = `
begin;
${PLANTED}
set local search_path = '';
with roles as (
  select unnest(array['anon', 'authenticated', 'service_role']) as role
), rels as (
  select c.oid, n.nspname || '.' || c.relname as id
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('public', 'private') and c.relkind in ('r', 'p', 'v', 'm')
), whole as (
  select r.role, t.oid, t.id, p.what, has_table_privilege(r.role, t.oid, p.what) as held
  from roles r cross join rels t
  cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
    'TRIGGER', 'MAINTAIN']) as p(what)
), rights as (
  select id || ' ' || role || ' ' || what as line from whole where held
  union all
  select w.id || ' ' || w.role || ' ' || w.what || ' ' || a.attname
  from whole w join pg_attribute a on a.attrelid = w.oid and a.attnum > 0 and not a.attisdropped
  where not w.held and w.what in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
    and has_column_privilege(w.role, w.oid, a.attnum, w.what)
)
select json_build_object(
  'rights', (select json_agg(line) from rights),
  'functions', (
    select json_agg(json_build_object(
      'name', n.nspname || '.' || p.proname,
      'arguments', pg_get_function_identity_arguments(p.oid),
      'roles', (select coalesce(json_agg(r.role order by r.role), '[]') from roles r
        where has_function_privilege(r.role, p.oid, 'EXECUTE')),
      'securityDefiner', p.prosecdef,
      'settings', coalesce(p.proconfig, '{}')
    ))
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private')
  ),
  'rowRules', (
    select json_agg(json_build_object(
      'id', schemaname || '.' || tablename || '.' || policyname,
      'restrictive', permissive = 'RESTRICTIVE',
      'command', cmd, 'roles', roles, 'using', qual, 'check', with_check
    ))
    from pg_policies
    where schemaname in ('public', 'private') or (schemaname = 'storage' and tablename = 'objects')
  )
);
rollback;
`

const ROLES = ['anon', 'authenticated', 'service_role']

/** `<table> <role> <right> [<column>]` for each right of a role, its own or through PUBLIC. */
function rightLines({ id, rights }) {
  const parsed = rights.flatMap((line) => {
    const [, grantee, list] = /^(\w+): (.*)$/.exec(line)
    return [...list.matchAll(/([A-Z]+)(?: \(([^)]*)\))?/g)].map(([, what, columns]) => ({
      grantee,
      what,
      columns: columns?.split(', '),
    }))
  })
  return ROLES.flatMap((role) => {
    const held = parsed.filter((p) => p.grantee === role || p.grantee === 'public')
    const whole = new Set(held.filter((p) => !p.columns).map((p) => p.what))
    const single = held
      .filter((p) => p.columns && !whole.has(p.what))
      .flatMap((p) => p.columns.map((c) => `${p.what} ${c}`))
    return [...new Set([...whole, ...single])].map((r) => `${id} ${role} ${r}`)
  })
}

const byId = (a, b) => (a.id < b.id ? -1 : 1)

test('the rights and limits of every item equal those that PostgreSQL reports', () => {
  const live = JSON.parse(psql(LIMITS_SQL))
  const { tables, functions } = plantedBuild()

  const lines = tables.filter((t) => t.id !== 'storage.objects').flatMap(rightLines)
  assert.deepEqual(lines.sort(), live.rights.sort())

  const versions = Map.groupBy(live.functions, (f) => f.name)
  const liveFunctions = live.functions.map(({ name, arguments: args, ...rest }) => ({
    id: versions.get(name).length > 1 ? `${name}(${args})` : name,
    ...rest,
  }))
  const builtFunctions = functions.map((f) => ({
    id: f.id,
    roles: ROLES.filter((r) => f.grants.includes(r) || f.grants.includes('public')),
    securityDefiner: f.securityDefiner,
    settings: f.settings,
  }))
  assert.deepEqual(builtFunctions.sort(byId), liveFunctions.sort(byId))

  const builtRules = tables.flatMap((t) =>
    t.rowRules.map(({ name, restrictive, command, roles, using, check }) => ({
      id: `${t.id}.${name}`,
      restrictive,
      command,
      roles,
      using,
      check,
    })),
  )
  assert.deepEqual(builtRules.sort(byId), live.rowRules.sort(byId))
  assert.ok(
    builtRules.some((r) => r.id.startsWith('storage.objects.')),
    'no row rule of storage.objects',
  )
})

const PLANTED_OUTSIDE = `
set local lock_timeout = '3s';
create table public.cat2251_log (id uuid);
create function public.cat2251_outside() returns trigger
  language plpgsql as $$begin insert into public.cat2251_log values (new.id); return new; end$$;
create schema cat2251;
create table cat2251.accounts (id uuid);
create trigger cat2251_new before insert on cat2251.accounts
  for each row execute function public.cat2251_outside();
alter table cat2251.accounts disable trigger cat2251_new;
create trigger cat2251_new before insert on storage.objects
  for each row execute function public.cat2251_outside();
`

// MUTATION: the build stops at these triggers, or the function does not show them, or their
// definition or state is not read, or the links of its body are lost
test('a function shows the triggers of another schema that run it, with their definition and state', () => {
  const { functions, errors } = plantedBuild(PLANTED_OUTSIDE)
  assert.deepEqual(errors, [])
  const item = functions.find((f) => f.id === 'public.cat2251_outside')
  assert.deepEqual(
    item.outsideTriggers?.map((t) => [t.table, t.name, t.state]),
    [
      ['cat2251.accounts', 'cat2251_new', 'disabled'],
      ['storage.objects', 'cat2251_new', null],
    ],
  )
  const definition = (table) =>
    new RegExp(
      `^CREATE TRIGGER cat2251_new BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION (public\\.)?cat2251_outside\\(\\)$`,
    )
  assert.match(item.outsideTriggers[0].definition, definition('cat2251\\.accounts'))
  assert.match(item.outsideTriggers[1].definition, definition('storage\\.objects'))
  assert.deepEqual(item.uses, [{ id: 'public.cat2251_log' }])
})

const PLANTED_OUTSIDE_USERS = `
set local lock_timeout = '3s';
create function public.cat2251_ok() returns boolean language plpgsql as $$begin return true; end$$;
create schema cat2251;
create function cat2251.own() returns trigger language plpgsql as $$begin return new; end$$;
create table cat2251.accounts (id uuid);
create policy cat2251_rule on cat2251.accounts using (public.cat2251_ok());
create policy cat2251_plain on cat2251.accounts using (id is not null);
create trigger cat2251_when before insert on cat2251.accounts
  for each row when (public.cat2251_ok()) execute function cat2251.own();
create trigger cat2251_plain before insert on storage.objects
  for each row when (new.id is not null) execute function cat2251.own();
`

// MUTATION: a row rule or a trigger condition outside the items is dropped, or one that names no
// item is reported
test('the build stops at a row rule and at a trigger condition of another schema that name an item', () => {
  const extend = 'extend the reader in catalogue-db.mjs'
  assert.deepEqual(plantedBuild(PLANTED_OUTSIDE_USERS).errors, [
    `cat2251.accounts: trigger cat2251_when has a condition with public.cat2251_ok; ${extend}`,
    `cat2251.accounts: row rule cat2251_rule uses an item; ${extend}`,
  ])
  assert.equal(leftovers(), BEFORE)
})

const PLANTED_USERS = `
set local lock_timeout = '3s';
create table public.cat2251_target (id uuid);
create function public.cat2251_row() returns int
  language plpgsql as $$declare v_row public.cat2251_target; begin return 1; end$$;
create function public.cat2251_ok() returns boolean language plpgsql as $$begin return true; end$$;
create function public.cat2251_fire() returns trigger
  language plpgsql as $$begin return new; end$$;
create table public.cat2251_watched (id uuid);
create trigger cat2251_when before insert on public.cat2251_watched
  for each row when (public.cat2251_ok()) execute function public.cat2251_fire();
`

// MUTATION: a row variable or a trigger condition gives no link, or the function that a trigger
// runs is a link of the table
test('a row variable links its function, and a trigger condition links its table', () => {
  const { tables, functions, errors } = plantedBuild(PLANTED_USERS)
  assert.deepEqual(errors, [])
  const uses = (items, id) => items.find((i) => i.id === id).uses
  assert.deepEqual(uses(functions, 'public.cat2251_row'), [
    { id: 'public.cat2251_target', by: 'name' },
  ])
  assert.deepEqual(uses(tables, 'public.cat2251_watched'), [{ id: 'public.cat2251_ok' }])
  assert.equal(leftovers(), BEFORE)
})

test('the build runs when the database already has plpgsql_check', () => {
  const planted = 'create extension if not exists plpgsql_check with schema extensions;'
  assert.deepEqual(plantedBuild(planted).errors, [])
  assert.equal(leftovers(), BEFORE)
})

const CHECKED = `
begin;
create extension if not exists plpgsql_check with schema extensions;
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
  assert.equal(leftovers(), BEFORE)
})

// Columns, limits of a table, descriptions, signatures and the links of a default and a row rule.
const PLANTED_SHAPE = `
set local lock_timeout = '3s';
create table public.cat2251_ref (id uuid primary key);
create function public.cat2251_fallback() returns int language plpgsql as $$begin return 1; end$$;
create function public.cat2251_allowed() returns boolean
  language plpgsql as $$begin return true; end$$;
create function public.cat2251_signature(p_id uuid, p_n int default 1) returns text
  language plpgsql as $$begin return null; end$$;
create table public.cat2251_shape (
  id uuid primary key,
  ref_id uuid references public.cat2251_ref (id),
  label varchar(12) not null,
  gone int,
  amount int default public.cat2251_fallback()
);
alter table public.cat2251_shape drop column gone;
create index cat2251_shape_label on public.cat2251_shape (label);
create policy cat2251_rule on public.cat2251_shape using (public.cat2251_allowed());
create materialized view public.cat2251_snapshot as select 1 as n;
comment on table public.cat2251_shape is 'Shapes';
comment on function public.cat2251_signature(uuid, int) is 'Gives a text';
comment on policy cat2251_rule on public.cat2251_shape is 'Permitted shapes';
`

// MUTATION: the query drops or changes a column, a constraint, an index, a description, a signature,
// the kind of a materialized view or a link of a default or a row rule, or it lists a dropped
// column, the index of a constraint or an internal trigger
test('the columns, limits, descriptions, signatures and links of planted items are read', () => {
  const { tables, functions, errors } = plantedBuild(PLANTED_SHAPE)
  assert.deepEqual(errors, [])
  const shape = tables.find((t) => t.id === 'public.cat2251_shape')
  assert.equal(shape.description, 'Shapes')
  assert.deepEqual(
    shape.columns.map((c) => [c.name, c.type, c.nullable]),
    [
      ['id', 'uuid', false],
      ['ref_id', 'uuid', true],
      ['label', 'character varying(12)', false],
      ['amount', 'integer', true],
    ],
  )
  assert.deepEqual(
    shape.constraints.filter((c) => !c.definition.startsWith('NOT NULL')),
    [
      { name: 'cat2251_shape_pkey', definition: 'PRIMARY KEY (id)' },
      {
        name: 'cat2251_shape_ref_id_fkey',
        definition: 'FOREIGN KEY (ref_id) REFERENCES public.cat2251_ref(id)',
      },
    ],
  )
  assert.deepEqual(shape.indexes, [
    {
      name: 'cat2251_shape_label',
      definition: 'CREATE INDEX cat2251_shape_label ON public.cat2251_shape USING btree (label)',
    },
  ])
  assert.deepEqual(shape.triggers, [])
  assert.deepEqual(shape.uses, [{ id: 'public.cat2251_fallback' }, { id: 'public.cat2251_ref' }])
  assert.deepEqual(
    shape.rowRules.map((r) => [r.name, r.description, r.uses]),
    [['cat2251_rule', 'Permitted shapes', [{ id: 'public.cat2251_allowed' }]]],
  )
  assert.equal(tables.find((t) => t.id === 'public.cat2251_snapshot').kind, 'view')
  const signature = functions.find((f) => f.id === 'public.cat2251_signature')
  assert.deepEqual(
    [signature.description, signature.arguments, signature.result],
    ['Gives a text', 'p_id uuid, p_n integer DEFAULT 1', 'text'],
  )
  assert.equal(leftovers(), BEFORE)
})

// Links that a view, an index and a trigger function give, and the limits of the lists of a table.
const PLANTED_OWNERS = `
set local lock_timeout = '3s';
create table public.cat2251_base (id uuid not null);
create view public.cat2251_view as select id from public.cat2251_base;
create unique index cat2251_base_id on public.cat2251_base (id);
create table public.cat2251_child (base_id uuid references public.cat2251_base (id));
create function public.cat2251_check() returns trigger
  language plpgsql as $$begin return new; end$$;
create constraint trigger cat2251_deferred after insert on public.cat2251_base
  for each row execute function public.cat2251_check();
create function public.cat2251_key(p_id uuid) returns uuid
  language plpgsql immutable as $$begin return p_id; end$$;
create table public.cat2251_indexed (id uuid);
create index cat2251_by_key on public.cat2251_indexed (public.cat2251_key(id));
create table public.cat2251_log (id uuid);
create function public.cat2251_write() returns trigger
  language plpgsql as $$begin insert into public.cat2251_log values (new.id); return new; end$$;
create trigger cat2251_logged before insert on public.cat2251_indexed
  for each row execute function public.cat2251_write();
`

// MUTATION: a view rule or an index does not count for its table, a trigger function is not checked
// with its table, a constraint trigger is listed as a constraint, an index that only a foreign key
// of another table uses is left out
test('a view, an index and a trigger function give their links, and the lists are complete', () => {
  const { tables, functions, errors } = plantedBuild(PLANTED_OWNERS)
  assert.deepEqual(errors, [])
  const table = (name) => tables.find((t) => t.id === `public.cat2251_${name}`)
  assert.deepEqual(table('view').uses, [{ id: 'public.cat2251_base' }])
  assert.deepEqual(table('indexed').uses, [{ id: 'public.cat2251_key' }])
  const fnItem = (id) => functions.find((f) => f.id === id)
  assert.deepEqual(fnItem('public.cat2251_write').uses, [{ id: 'public.cat2251_log' }])
  assert.deepEqual(
    table('base').indexes.map((i) => i.name),
    ['cat2251_base_id'],
  )
  assert.deepEqual(
    table('base').constraints.filter((c) => !c.definition.startsWith('NOT NULL')),
    [],
  )
  assert.deepEqual(
    table('base').triggers.map((t) => t.name),
    ['cat2251_deferred'],
  )
  assert.equal(leftovers(), BEFORE)
})
