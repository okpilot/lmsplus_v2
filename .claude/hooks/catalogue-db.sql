-- Rows for catalogue-db.mjs as one JSON text. Structure only, never table rows.
-- The transaction is rolled back, so plpgsql_check stays only where it was before.
begin;
create extension if not exists plpgsql_check with schema extensions;

-- An empty path makes PostgreSQL write each name with its schema.
set local search_path = '';

-- The only place that makes the id of an item.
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

-- plpgsql_check needs the usual path: a function without its own setting reads names through it.
reset search_path;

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

-- Links that PostgreSQL stores, from the object that people know: a constraint, default, index,
-- trigger condition or view rule counts for its table, a row rule and a function for themselves.
-- A function has a link to each type of its signature. The row type of a table, or an array of it,
-- counts for the table.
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
  select 'pg_trigger'::regclass, oid, tgrelid from pg_trigger where not tgisinternal
  union all
  select 'pg_policy'::regclass, oid, polrelid from pg_policy
  union all
  select 'pg_proc'::regclass, oid, 0 from pg_proc
)
select distinct
  case when o.classid in ('pg_policy'::regclass, 'pg_proc'::regclass)
    then o.classid else 'pg_class'::regclass end as classid,
  case when o.classid in ('pg_policy'::regclass, 'pg_proc'::regclass)
    then o.objid else o.relid end as owner,
  i.id
from owners o
join pg_depend d on d.classid = o.classid and d.objid = o.objid
left join pg_type t on d.refclassid = 'pg_type'::regclass and t.oid = d.refobjid
left join pg_type e on e.oid = t.typelem
join item i
  on (i.classid = d.refclassid and i.oid = d.refobjid)
  or (o.classid = 'pg_proc'::regclass and i.classid = 'pg_class'::regclass
    and i.oid = coalesce(e.typrelid, t.typrelid))
where not (i.classid = 'pg_class'::regclass and i.oid = o.relid)
  -- The function that a trigger runs stands in the list of triggers.
  and not exists (
    select from pg_trigger g
    where o.classid = 'pg_trigger'::regclass and g.oid = o.objid
      and i.classid = 'pg_proc'::regclass and i.oid = g.tgfoid
  );

set local search_path = '';

select pg_catalog.json_build_object(
  'tables', (
    select json_agg(json_build_object(
      'schema', n.nspname,
      'name', c.relname,
      'kind', case when c.relkind in ('v', 'm') then 'view' else 'table' end,
      'rowSecurity', case
        when c.relkind not in ('r', 'p') then null
        when not c.relrowsecurity then 'off'
        when c.relforcerowsecurity then 'forced'
        else 'on' end,
      'securityInvoker', case when c.relkind = 'v' then (
        select case when coalesce(bool_or(v.option_value::boolean), false) then 'on' else 'off' end
        from pg_options_to_table(c.reloptions) v where v.option_name = 'security_invoker'
      ) end,
      'description', obj_description(c.oid, 'pg_class'),
      'columns', (
        select json_agg(json_build_object(
          'name', a.attname,
          'type', format_type(a.atttypid, a.atttypmod),
          'nullable', not a.attnotnull,
          'default', case when a.attgenerated = '' then pg_get_expr(ad.adbin, ad.adrelid) end,
          'generated', case when a.attgenerated <> '' then pg_get_expr(ad.adbin, ad.adrelid) end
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
          'name', t.tgname, 'function', ti.id, 'definition', pg_get_triggerdef(t.oid),
          'state', case t.tgenabled
            when 'D' then 'disabled' when 'R' then 'replica' when 'A' then 'always' end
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
        from pg_temp.stored s where s.classid = 'pg_class'::regclass and s.owner = c.oid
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
        from pg_temp.stored s where s.classid = 'pg_policy'::regclass and s.owner = o.oid
      )
    ))
    from pg_policies p
    join pg_policy o on o.polname = p.policyname
      and o.polrelid = format('%I.%I', p.schemaname, p.tablename)::regclass
    join pg_temp.item i on i.classid = 'pg_class'::regclass and i.oid = o.polrelid
  ),
  'functions', (
    select json_agg(json_build_object(
      'id', i.id,
      'schema', n.nspname,
      'name', p.proname,
      'arguments', pg_get_function_arguments(p.oid),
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
      'body', p.prosrc,
      'uses', (
        select coalesce(json_agg(s.id order by s.id collate "C"), '[]')
        from pg_temp.stored s where s.classid = 'pg_proc'::regclass and s.owner = p.oid
      )
    ))
    from pg_temp.item i
    join pg_proc p on p.oid = i.oid
    join pg_namespace n on n.oid = p.pronamespace
    join pg_language l on l.oid = p.prolang
    where i.classid = 'pg_proc'::regclass
  ),
  'checked', (select json_agg(json_build_object('from', k."from", 'to', k."to")) from pg_temp.checked k),
  -- Triggers that run a listed function, or name an item in their condition, on a table whose
  -- triggers are not in an item.
  'outsideTriggers', (
    select coalesce(json_agg(json_build_object(
      'table', n.nspname || '.' || c.relname, 'name', t.tgname,
      'function', case when u.runs then u.id end, 'uses', case when not u.runs then u.id end,
      'definition', pg_get_triggerdef(t.oid),
      'state', case t.tgenabled
        when 'D' then 'disabled' when 'R' then 'replica' when 'A' then 'always' end
    ) order by n.nspname, c.relname, t.tgname, u.id collate "C"), '[]')
    from pg_trigger t
    cross join lateral (
      select distinct i.id, i.classid = 'pg_proc'::regclass and i.oid = t.tgfoid as runs
      from pg_depend d
      join pg_temp.item i on i.classid = d.refclassid and i.oid = d.refobjid
      where d.classid = 'pg_trigger'::regclass and d.objid = t.oid
        and not (i.classid = 'pg_class'::regclass and i.oid = t.tgrelid)
    ) u
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where not t.tgisinternal and n.nspname not in ('public', 'private')
  ),
  -- Row rules that use an item, on a table that is no item.
  'outsideRowRules', (
    select coalesce(json_agg(json_build_object(
      'table', n.nspname || '.' || c.relname, 'name', p.polname
    ) order by n.nspname, c.relname, p.polname), '[]')
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where exists (
        select from pg_temp.stored s where s.classid = 'pg_policy'::regclass and s.owner = p.oid
      )
      and not exists (
        select from pg_temp.item i where i.classid = 'pg_class'::regclass and i.oid = p.polrelid
      )
  )
);
rollback;
