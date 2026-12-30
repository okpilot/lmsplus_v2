import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { linesOf, linesOfEach, listMismatches } from './catalog-lines'

const VIEWS_SQL = `
SELECT CASE c.relkind
         WHEN 'm' THEN format('%s is a materialized view', c.relname)
         ELSE format('%s does not have security_invoker=true', c.relname) END
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace
  AND (c.relkind = 'm'
    OR (c.relkind = 'v' AND NOT coalesce('security_invoker=true' = ANY (c.reloptions), false)));`

const EXPOSED_SCHEMAS = ['schemas = ["public", "graphql_public"]']

/** The lines of the `[api]` section that hold the word `schemas`, without whole-line comments. */
function apiSchemaLines(toml: string): string[] {
  const lines = toml.split('\n')
  const start = lines.indexOf('[api]')
  if (start === -1) return []
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith('['))
  return (end === -1 ? rest : rest.slice(0, end)).filter(
    (line) => line.includes('schemas') && !line.trim().startsWith('#'),
  )
}

const CONFIG = join(__dirname, '../../../../supabase/config.toml')

/** A `[remotes]` entry changes the configuration of a hosted project. */
const remoteLines = (toml: string) =>
  toml.split('\n').filter((line) => line.includes('remotes') && !line.trim().startsWith('#'))

/** Gives the name only, because the value of a setting can be a secret. */
const API_SETTINGS_SQL = `
SELECT format('%s sets %s', coalesce(r.rolname, 'the database'), split_part(setting, '=', 1))
FROM pg_db_role_setting s CROSS JOIN unnest(s.setconfig) setting
LEFT JOIN pg_roles r ON r.oid = s.setrole
WHERE setting ~* 'pgrst';`

/** The one `pgrst` setting that the migrations make: the check before each request. */
const REQUEST_CHECK_LINE = 'authenticator sets pgrst.db_pre_request'

const REQUEST_CHECK_SQL = `
SELECT setting FROM pg_roles r CROSS JOIN unnest(r.rolconfig) setting
WHERE r.rolname = 'authenticator' AND setting LIKE 'pgrst.%';`

/** Each function, table and view of the schema of the request check. */
const API_GUARD_SQL = `
SELECT p.proname::text FROM pg_proc p WHERE p.pronamespace = to_regnamespace('api_guard')
UNION ALL
SELECT c.relname::text FROM pg_class c WHERE c.relnamespace = to_regnamespace('api_guard');`

const PROFILE_COLUMNS = [
  'authenticated can update date_of_birth',
  'authenticated can update full_name',
]

/** The trigger of `attempt-columns-catalog` freezes each of them, `deleted_at` excepted (R-ASSESS-07). */
const ATTEMPT_COLUMNS = [
  'authenticated can update config',
  'authenticated can update created_at',
  'authenticated can update deleted_at',
  'authenticated can update mode',
  'authenticated can update organization_id',
  'authenticated can update started_at',
  'authenticated can update student_id',
  'authenticated can update subject_id',
  'authenticated can update time_limit_seconds',
  'authenticated can update topic_id',
  'authenticated can update total_questions',
]

/** `has_column_privilege` also counts a grant to PUBLIC and a grant on the whole table. */
const updatableColumnsSql = (table: string) => `
SELECT format('%s can update %s', r.role, a.attname)
FROM pg_attribute a CROSS JOIN unnest(ARRAY['anon', 'authenticated']) r(role)
WHERE a.attrelid = '${table}'::regclass AND a.attnum > 0 AND NOT a.attisdropped
  AND has_column_privilege(r.role, a.attrelid, a.attnum, 'UPDATE');`

const USER_DATA_SQL = `
SELECT format('policy %s.%s.%s', schemaname, tablename, policyname) FROM pg_policies
WHERE concat_ws(' ', qual, with_check) ~* 'user_metadata|raw_user_meta_data'
UNION ALL
SELECT format('function %s.%s', p.pronamespace::regnamespace, p.proname) FROM pg_proc p
WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)
  AND coalesce(pg_get_function_sqlbody(p.oid), p.prosrc) ~* 'user_metadata|raw_user_meta_data';`

/** The columns that `authenticated` cannot read, of each table that it can read in part. */
const HIDDEN_COLUMNS: Record<string, string[]> = {
  exam_sitting_candidates: ['deleted_by'],
  exam_sitting_entries: ['admitted_by', 'deleted_by', 'id_checked_by'],
  exam_sittings: ['closed_by', 'created_by', 'deleted_by', 'started_by'],
  questions: [
    'accepted_synonyms',
    'blanks_config',
    'canonical_answer',
    'correct_option_id',
    'diagram_config',
    'dialog_template',
    'explanation_image_url',
    'explanation_text',
    'ordering_items',
  ],
  student_groups: ['created_by', 'deleted_by', 'description'],
}

const HIDDEN_LINES = Object.entries(HIDDEN_COLUMNS).flatMap(([table, columns]) =>
  columns.map((column) => `${table}.${column}`),
)

const HIDDEN_COLUMNS_SQL = `
SELECT format('%s.%s', c.relname, a.attname)
FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
  AND has_any_column_privilege('authenticated', c.oid, 'SELECT')
  AND NOT has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT');`

/** Both functions also count a grant to PUBLIC. The column function also counts a grant on the whole relation. */
const PRIVATE_RIGHTS_SQL = `
SELECT format('%s holds %s on %s', r.role, p.privilege, c.relname)
FROM pg_class c CROSS JOIN unnest(ARRAY['anon', 'authenticated']) r(role)
CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES',
                        'DELETE', 'TRUNCATE', 'TRIGGER', 'MAINTAIN']) p(privilege)
WHERE c.relnamespace = 'private'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  AND CASE WHEN p.privilege IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES')
        THEN has_any_column_privilege(r.role, c.oid, p.privilege)
        ELSE has_table_privilege(r.role, c.oid, p.privilege) END;`

/** The function also counts a grant to PUBLIC. */
const schemaRightsSql = (schema: string) => `
SELECT format('%s holds %s', r.role, p.privilege)
FROM unnest(ARRAY['anon', 'authenticated']) r(role)
CROSS JOIN unnest(ARRAY['USAGE', 'CREATE']) p(privilege)
WHERE has_schema_privilege(r.role, '${schema}', p.privilege);`

const relationsSql = (schema: string) => `
SELECT c.relname FROM pg_class c
WHERE c.relnamespace = '${schema}'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f');`

const FOREIGN_SERVER_SQL = `
CREATE FOREIGN DATA WRAPPER zz_rights_wrapper;
CREATE SERVER zz_rights_server FOREIGN DATA WRAPPER zz_rights_wrapper;`

describe('views in public', () => {
  it("run with the caller's rights, and none is materialized", () => {
    expect(linesOf(VIEWS_SQL)).toEqual([])
  })

  it("are reported when one runs with its owner's rights or is materialized", () => {
    const lines = linesOf(`
CREATE VIEW public.zz_view_bare AS SELECT 1 AS id;
CREATE VIEW public.zz_view_off WITH (security_invoker = false) AS SELECT 1 AS id;
CREATE VIEW public.zz_view_invoker WITH (security_invoker = true) AS SELECT 1 AS id;
CREATE MATERIALIZED VIEW public.zz_view_stored AS SELECT 1 AS id;
${VIEWS_SQL}`)

    expect(lines).toEqual([
      'zz_view_bare does not have security_invoker=true',
      'zz_view_off does not have security_invoker=true',
      'zz_view_stored is a materialized view',
    ])
  })
})

describe('schemas that the API exposes', () => {
  it('are public and graphql_public only', () => {
    expect(apiSchemaLines(readFileSync(CONFIG, 'utf8'))).toEqual(EXPOSED_SCHEMAS)
  })

  it.each([
    [
      'an added name',
      '[api]\nschemas = ["public", "graphql_public", "private"]',
      ['schemas = ["public", "graphql_public", "private"]'],
    ],
    [
      'single quotes',
      "[api]\nschemas = ['public', 'graphql_public']",
      ["schemas = ['public', 'graphql_public']"],
    ],
    [
      'a list over more lines',
      '[api]\nschemas = [\n  "public",\n  "graphql_public",\n]',
      ['schemas = ['],
    ],
    [
      'the list in a later section only',
      '[api]\nenabled = true\n[other]\nschemas = ["public", "graphql_public"]',
      [],
    ],
    ['a commented line only', '[api]\n# schemas = ["public", "graphql_public"]', []],
    ['no api section', 'schemas = ["public", "graphql_public"]', []],
  ])('are reported with %s', (_case, toml, found) => {
    expect(apiSchemaLines(toml)).toEqual(found)
    expect(found).not.toEqual(EXPOSED_SCHEMAS)
  })
})

describe('settings that can change the exposed schemas', () => {
  it('are in no section for a hosted project', () => {
    expect(remoteLines(readFileSync(CONFIG, 'utf8'))).toEqual([])
  })

  it.each([
    ['a section header', '[remotes.live.api]\nschemas = ["private"]', ['[remotes.live.api]']],
    ['a dotted key', 'remotes.live.api.enabled = true', ['remotes.live.api.enabled = true']],
    [
      'an inline table',
      'remotes = { live = { project_id = "a" } }',
      ['remotes = { live = { project_id = "a" } }'],
    ],
  ])('are reported in %s', (_case, toml, found) => {
    expect(remoteLines(toml)).toEqual(found)
  })

  it('are not reported in a commented line', () => {
    expect(remoteLines('[api]\n  # [remotes.live.api]')).toEqual([])
  })

  it('are only the request check in the settings of the database and of each role', () => {
    expect(linesOf(API_SETTINGS_SQL)).toEqual([REQUEST_CHECK_LINE])
    expect(linesOf(REQUEST_CHECK_SQL)).toEqual(['pgrst.db_pre_request=api_guard.check_request'])
  })

  it('leave the schema of the request check with that check only', () => {
    expect(linesOf(API_GUARD_SQL)).toEqual(['check_request'])
  })

  it('are reported for a role, for a role in one database and for the database', () => {
    const lines = linesOf(`
CREATE ROLE zz_rights_role;
ALTER ROLE zz_rights_role SET pgrst.db_schemas = 'public, private';
CREATE ROLE zz_rights_local;
ALTER ROLE zz_rights_local IN DATABASE postgres SET pgrst.db_schemas = 'private';
CREATE ROLE zz_rights_other;
ALTER ROLE zz_rights_other SET statement_timeout = '3s';
ALTER DATABASE postgres SET application_name = 'pgrst';
${API_SETTINGS_SQL}`)

    expect(lines).toEqual([
      REQUEST_CHECK_LINE,
      'the database sets application_name',
      'zz_rights_local sets pgrst.db_schemas',
      'zz_rights_role sets pgrst.db_schemas',
    ])
  })
})

describe('rights of client roles on tables and views in private', () => {
  it('do not exist', () => {
    expect(linesOf(PRIVATE_RIGHTS_SQL)).toEqual([])
  })

  it('are reported for each kind of grant and each kind of relation', () => {
    const lines = linesOf(`
CREATE TABLE private.zz_closed (id int);
CREATE TABLE private.zz_column (id int, secret text);
GRANT SELECT (id) ON private.zz_column TO authenticated;
GRANT INSERT (id), UPDATE (id), REFERENCES (id) ON private.zz_column TO authenticated;
CREATE TABLE private.zz_delete (id int);
GRANT DELETE ON private.zz_delete TO authenticated;
CREATE TABLE private.zz_maintain (id int);
GRANT MAINTAIN ON private.zz_maintain TO authenticated;
CREATE TABLE private.zz_public (id int);
GRANT SELECT ON private.zz_public TO PUBLIC;
CREATE TABLE private.zz_anon (id int);
GRANT SELECT ON private.zz_anon TO anon;
CREATE VIEW private.zz_view AS SELECT 1 AS id;
GRANT SELECT ON private.zz_view TO authenticated;
CREATE MATERIALIZED VIEW private.zz_stored AS SELECT 1 AS id;
GRANT SELECT ON private.zz_stored TO authenticated;
CREATE TABLE private.zz_parted (id int) PARTITION BY LIST (id);
GRANT ALL ON private.zz_parted TO authenticated;
${FOREIGN_SERVER_SQL}
CREATE FOREIGN TABLE private.zz_foreign (id int) SERVER zz_rights_server;
GRANT SELECT ON private.zz_foreign TO authenticated;
${PRIVATE_RIGHTS_SQL}`)

    expect(lines).toEqual([
      'anon holds SELECT on zz_anon',
      'anon holds SELECT on zz_public',
      'authenticated holds DELETE on zz_delete',
      'authenticated holds DELETE on zz_parted',
      'authenticated holds INSERT on zz_column',
      'authenticated holds INSERT on zz_parted',
      'authenticated holds MAINTAIN on zz_maintain',
      'authenticated holds MAINTAIN on zz_parted',
      'authenticated holds REFERENCES on zz_column',
      'authenticated holds REFERENCES on zz_parted',
      'authenticated holds SELECT on zz_column',
      'authenticated holds SELECT on zz_foreign',
      'authenticated holds SELECT on zz_parted',
      'authenticated holds SELECT on zz_public',
      'authenticated holds SELECT on zz_stored',
      'authenticated holds SELECT on zz_view',
      'authenticated holds TRIGGER on zz_parted',
      'authenticated holds TRUNCATE on zz_parted',
      'authenticated holds UPDATE on zz_column',
      'authenticated holds UPDATE on zz_parted',
    ])
  })
})

describe('rights of client roles on the schema private', () => {
  it('are only the right of a signed-in user to use it', () => {
    expect(linesOf(schemaRightsSql('private'))).toEqual(['authenticated holds USAGE'])
  })

  it('are reported for a visitor, for a right to create and for a grant to everyone', () => {
    const [closed, visitor, create, everyone] = linesOfEach(
      `CREATE SCHEMA zz_closed; ${schemaRightsSql('zz_closed')}`,
      `CREATE SCHEMA zz_visitor; GRANT USAGE ON SCHEMA zz_visitor TO anon;
       ${schemaRightsSql('zz_visitor')}`,
      `CREATE SCHEMA zz_create; GRANT CREATE ON SCHEMA zz_create TO authenticated;
       ${schemaRightsSql('zz_create')}`,
      `CREATE SCHEMA zz_everyone; GRANT USAGE ON SCHEMA zz_everyone TO PUBLIC;
       ${schemaRightsSql('zz_everyone')}`,
    )

    expect(closed).toEqual([])
    expect(visitor).toEqual(['anon holds USAGE'])
    expect(create).toEqual(['authenticated holds CREATE'])
    expect(everyone).toEqual(['anon holds USAGE', 'authenticated holds USAGE'])
  })
})

describe('tables and views in graphql_public', () => {
  it('do not exist', () => {
    expect(linesOf(relationsSql('graphql_public'))).toEqual([])
  })

  it('are reported for each kind of relation', () => {
    const lines = linesOf(`
CREATE SCHEMA zz_exposed;
CREATE TABLE zz_exposed.zz_table (id int);
CREATE TABLE zz_exposed.zz_parted (id int) PARTITION BY LIST (id);
CREATE VIEW zz_exposed.zz_view AS SELECT 1 AS id;
CREATE MATERIALIZED VIEW zz_exposed.zz_stored AS SELECT 1 AS id;
${FOREIGN_SERVER_SQL}
CREATE FOREIGN TABLE zz_exposed.zz_foreign (id int) SERVER zz_rights_server;
${relationsSql('zz_exposed')}`)

    expect(lines).toEqual(['zz_foreign', 'zz_parted', 'zz_stored', 'zz_table', 'zz_view'])
  })
})

describe('profile fields that a user can change', () => {
  it('are the full name and the date of birth, and a visitor can change none', () => {
    expect(linesOf(updatableColumnsSql('public.users'))).toEqual(PROFILE_COLUMNS)
  })

  it('are reported when a grant gives one more column or the whole table', () => {
    const copy = 'private.zz_users'
    const [closed, columnGrant, tableGrant] = linesOfEach(
      `CREATE TABLE ${copy} (LIKE public.users);
       REVOKE ALL ON ${copy} FROM PUBLIC, anon, authenticated;
       GRANT UPDATE (full_name, date_of_birth) ON ${copy} TO authenticated;
       ${updatableColumnsSql(copy)}`,
      `GRANT UPDATE (role) ON ${copy} TO authenticated;
       GRANT UPDATE (full_name) ON ${copy} TO PUBLIC;
       ${updatableColumnsSql(copy)}`,
      `GRANT UPDATE ON ${copy} TO authenticated;
       ${updatableColumnsSql(copy)}`,
    )

    expect(closed).toEqual(PROFILE_COLUMNS)
    expect(columnGrant).toEqual([
      'anon can update full_name',
      'authenticated can update date_of_birth',
      'authenticated can update full_name',
      'authenticated can update role',
    ])
    expect(tableGrant).toContain('authenticated can update organization_id')
    expect(tableGrant).toContain('authenticated can update deleted_at')
  })
})

describe('columns of an attempt that a client role can write', () => {
  it('are only the listed ones', () => {
    expect(
      listMismatches(linesOf(updatableColumnsSql('public.quiz_sessions')), ATTEMPT_COLUMNS),
    ).toEqual([])
  })
})

describe('data that a user can edit about the own account', () => {
  it('is read by no row rule and no function', () => {
    expect(linesOf(USER_DATA_SQL)).toEqual([])
  })

  it('is reported when a row rule or a function reads it', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_meta (id int);
CREATE POLICY zz_claim ON public.zz_meta FOR SELECT TO authenticated
  USING (((select auth.jwt()) -> 'user_metadata' ->> 'role') = 'admin');
CREATE FUNCTION public.zz_meta_public() RETURNS text LANGUAGE sql
  AS $$ SELECT raw_user_meta_data ->> 'role' FROM auth.users LIMIT 1 $$;
CREATE FUNCTION private.zz_meta_private() RETURNS text LANGUAGE sql
  RETURN (auth.jwt() -> 'user_metadata' ->> 'role');
CREATE POLICY zz_stored_claim ON public.zz_meta FOR INSERT TO authenticated WITH CHECK (
  (SELECT u.raw_user_meta_data ->> 'role' FROM auth.users u LIMIT 1) = 'admin');
CREATE TABLE private.zz_meta (id int);
CREATE POLICY zz_claim ON private.zz_meta FOR SELECT TO authenticated
  USING (((select auth.jwt()) -> 'user_metadata' ->> 'role') = 'admin');
${USER_DATA_SQL}`)

    expect(lines).toEqual([
      'function private.zz_meta_private',
      'function public.zz_meta_public',
      'policy private.zz_meta.zz_claim',
      'policy public.zz_meta.zz_claim',
      'policy public.zz_meta.zz_stored_claim',
    ])
  })
})

describe('columns that a signed-in user cannot read in a readable table', () => {
  it('are only the listed ones', () => {
    expect(listMismatches(linesOf(HIDDEN_COLUMNS_SQL), HIDDEN_LINES)).toEqual([])
  })

  it('are reported when a column is newly hidden or newly readable', () => {
    const [found] = linesOfEach(`
CREATE TABLE public.zz_hidden (id int, secret text);
REVOKE ALL ON public.zz_hidden FROM PUBLIC, anon, authenticated;
GRANT SELECT (id) ON public.zz_hidden TO authenticated;
ALTER TABLE public.zz_hidden ADD COLUMN added_later text;
CREATE TABLE public.zz_hidden_parted (id int, secret text) PARTITION BY LIST (id);
REVOKE ALL ON public.zz_hidden_parted FROM PUBLIC, anon, authenticated;
GRANT SELECT (id) ON public.zz_hidden_parted TO authenticated;
${HIDDEN_COLUMNS_SQL}`)

    expect(listMismatches(found, [...HIDDEN_LINES, 'zz_hidden.id'])).toEqual([
      'not on the list: zz_hidden.added_later',
      'not on the list: zz_hidden.secret',
      'not on the list: zz_hidden_parted.secret',
      'on the list, but gone: zz_hidden.id',
    ])
  })
})
