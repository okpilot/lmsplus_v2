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

const PROFILE_COLUMNS = [
  'authenticated can update date_of_birth',
  'authenticated can update full_name',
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
  ])('are reported with %s', (_case, toml, found) => {
    expect(apiSchemaLines(toml)).toEqual(found)
    expect(found).not.toEqual(EXPOSED_SCHEMAS)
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
