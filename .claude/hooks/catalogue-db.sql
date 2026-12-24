-- Rows for catalogue-db.mjs as one JSON text. Structure only, never table rows.
-- The transaction is rolled back, so plpgsql_check does not stay in the database.
begin;
create extension plpgsql_check with schema extensions;

create temp table item on commit drop as
select 'pg_class'::regclass as classid, c.oid, n.nspname || '.' || c.relname as id
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'p', 'v', 'm')
  and (n.nspname in ('public', 'private') or n.nspname || '.' || c.relname = 'storage.objects')
union all
select 'pg_proc'::regclass, p.oid,
  n.nspname || '.' || p.proname || case
    when count(*) over (partition by n.nspname, p.proname) > 1
    then '(' || pg_get_function_identity_arguments(p.oid) || ')' else '' end
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private');

-- A trigger function needs its table, so it has one call for each table.
create temp table checked on commit drop as
with fns as (
  select p.oid, i.id, p.prorettype = 'trigger'::regtype as is_trigger
  from pg_proc p
  join item i on i.classid = 'pg_proc'::regclass and i.oid = p.oid
  join pg_language l on l.oid = p.prolang
  where l.lanname = 'plpgsql'
), calls as (
  select oid, id, 0::oid as relid from fns where not is_trigger
  union
  select f.oid, f.id, t.tgrelid
  from fns f join pg_trigger t on t.tgfoid = f.oid
  where f.is_trigger and not t.tgisinternal
)
select distinct c.id as "from", i.id as "to"
from calls c
cross join lateral extensions.plpgsql_show_dependency_tb(c.oid::regprocedure, c.relid::regclass) d
join item i on i.oid = d.oid
  and i.classid = case d.type when 'FUNCTION' then 'pg_proc'::regclass else 'pg_class'::regclass end
where d.type in ('FUNCTION', 'RELATION');

-- Links that PostgreSQL stores, from the object that people know: a constraint, default, index or
-- view rule counts for its table, a row rule for itself.
create temp table stored on commit drop as
with owners as (
  select 'pg_constraint'::regclass as classid, oid as objid, conrelid as relid from pg_constraint
  union all
  select 'pg_attrdef'::regclass, oid, adrelid from pg_attrdef
  union all
  select 'pg_class'::regclass, indexrelid, indrelid from pg_index
  union all
  select 'pg_rewrite'::regclass, oid, ev_class from pg_rewrite
  union all
  select 'pg_policy'::regclass, oid, polrelid from pg_policy
)
select distinct o.classid = 'pg_policy'::regclass as is_rule,
  case when o.classid = 'pg_policy'::regclass then o.objid else o.relid end as owner, i.id
from owners o
join pg_depend d on d.classid = o.classid and d.objid = o.objid
join item i on i.classid = d.refclassid and i.oid = d.refobjid
where not (i.classid = 'pg_class'::regclass and i.oid = o.relid);

-- An empty path makes PostgreSQL write each name with its schema.
set local search_path = '';

select pg_catalog.json_build_object(
  'tables', (
    select json_agg(json_build_object(
      'schema', n.nspname,
      'name', c.relname,
      'kind', case when c.relkind in ('v', 'm') then 'view' else 'table' end,
      'description', obj_description(c.oid, 'pg_class'),
      'columns', (
        select json_agg(json_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'nullable', not a.attnotnull,
          'default', pg_get_expr(ad.adbin, ad.adrelid)
        ) order by a.attnum)
        from pg_attribute a
        left join pg_attrdef ad on ad.adrelid = a.attrelid and ad.adnum = a.attnum
        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      ),
      'constraints', (
        select coalesce(json_agg(json_build_object(
          'name', k.conname, 'definition', pg_get_constraintdef(k.oid)
        ) order by k.conname), '[]')
        from pg_constraint k where k.conrelid = c.oid and k.contype <> 't'
      ),
      'indexes', (
        select coalesce(json_agg(json_build_object(
          'name', ic.relname, 'definition', pg_get_indexdef(x.indexrelid)
        ) order by ic.relname), '[]')
        from pg_index x join pg_class ic on ic.oid = x.indexrelid
        where x.indrelid = c.oid
          and not exists (select from pg_constraint k where k.conindid = ic.oid and k.conrelid = c.oid)
      ),
      'triggers', (
        select coalesce(json_agg(json_build_object(
          'name', t.tgname, 'function', ti.id, 'definition', pg_get_triggerdef(t.oid)
        ) order by t.tgname), '[]')
        from pg_trigger t
        left join pg_temp.item ti on ti.classid = 'pg_proc'::regclass and ti.oid = t.tgfoid
        where t.tgrelid = c.oid and not t.tgisinternal
      ),
      'rights', (
        select coalesce(json_agg(r.txt order by r.txt collate "C"), '[]')
        from (
          select case when g.grantee = 0 then 'public' else g.grantee::regrole::text end || ': '
            || string_agg(g.what, ', ' order by g.what collate "C") as txt
          from (
            select e.grantee, e.privilege_type as what
            from aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) e
            union all
            select e.grantee, e.privilege_type || ' ('
              || string_agg(a.attname, ', ' order by a.attname) || ')'
            from pg_attribute a cross join lateral aclexplode(a.attacl) e
            where a.attrelid = c.oid
            group by e.grantee, e.privilege_type
          ) g
          where g.grantee <> c.relowner
          group by g.grantee
        ) r
      ),
      'uses', (
        select coalesce(json_agg(s.id order by s.id collate "C"), '[]')
        from pg_temp.stored s where not s.is_rule and s.owner = c.oid
      )
    ))
    from pg_temp.item i
    join pg_class c on c.oid = i.oid
    join pg_namespace n on n.oid = c.relnamespace
    where i.classid = 'pg_class'::regclass
  ),
  'rowRules', (
    select json_agg(json_build_object(
      'schema', p.schemaname,
      'table', p.tablename,
      'name', p.policyname,
      'restrictive', p.permissive = 'RESTRICTIVE',
      'command', p.cmd,
      'roles', p.roles,
      'using', p.qual,
      'check', p.with_check,
      'description', obj_description(o.oid, 'pg_policy'),
      'uses', (
        select coalesce(json_agg(s.id order by s.id collate "C"), '[]')
        from pg_temp.stored s where s.is_rule and s.owner = o.oid
      )
    ))
    from pg_policies p
    join pg_policy o on o.polname = p.policyname
      and o.polrelid = format('%I.%I', p.schemaname, p.tablename)::regclass
    join pg_temp.item i on i.classid = 'pg_class'::regclass and i.oid = o.polrelid
  ),
  'functions', (
    select json_agg(json_build_object(
      'schema', n.nspname,
      'name', p.proname,
      'arguments', pg_get_function_arguments(p.oid),
      'identity', pg_get_function_identity_arguments(p.oid),
      'result', pg_get_function_result(p.oid),
      'language', l.lanname,
      'securityDefiner', p.prosecdef,
      'settings', coalesce(p.proconfig, '{}'),
      'grants', (
        select coalesce(json_agg(g.who order by g.who collate "C"), '[]')
        from (
          select case when e.grantee = 0 then 'public' else e.grantee::regrole::text end as who
          from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) e
          where e.grantee <> p.proowner
        ) g
      ),
      'description', obj_description(p.oid, 'pg_proc'),
      'body', p.prosrc
    ))
    from pg_temp.item i
    join pg_proc p on p.oid = i.oid
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where i.classid = 'pg_proc'::regclass
  ),
  'checked', (select json_agg(json_build_object('from', k."from", 'to', k."to")) from pg_temp.checked k)
);
rollback;
