import { describe, expect, it } from 'vitest'
import { IS_WRITE_RULE, linesOf, listMismatches, PARTS, quoted, stored } from './catalog-lines'

/** The exception of R-ORG-03. */
const PUBLIC_STORES = ['question-images']

const PUBLIC_STORES_SQL = 'SELECT id FROM storage.buckets WHERE public;'

/** The read rules, each with its roles and its expression. */
const READ_RULES = [
  "objects.question_images_public_read {authenticated} (bucket_id = 'question-images'::text)",
]

const READ_RULES_SQL = `
SELECT format('%s.%s %s %s', tablename, policyname, roles, coalesce(${stored('qual')}, 'none'))
FROM pg_policies
WHERE schemaname = 'storage' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT';`

const FOR_ALL_SQL = `
SELECT format('%s.%s', tablename, policyname) FROM pg_policies
WHERE schemaname = 'storage' AND cmd = 'ALL';`

const OWN_FOLDER =
  '((storage.foldername(name))[1] = ( SELECT (users.organization_id)::text AS organization_id FROM users WHERE (users.id = ( SELECT auth.uid() AS uid))))'

const NO_FOLDER_TEST_SQL = `
SELECT DISTINCT format('%s.%s', tablename, policyname)
FROM pg_policies CROSS JOIN LATERAL ${PARTS} part
WHERE schemaname = 'storage' AND ${IS_WRITE_RULE}
  AND strpos(${stored('part')}, ${quoted(OWN_FOLDER)}) = 0;`

/** One policy: its name after `zz_sf_`, the text after its table, and the table. */
const rule = (name: string, clause: string, table = 'storage.objects') => `
CREATE POLICY zz_sf_${name} ON ${table} ${clause};`

describe('public stores', () => {
  it('are only the listed ones', () => {
    expect(listMismatches(linesOf(PUBLIC_STORES_SQL), PUBLIC_STORES)).toEqual([])
  })

  it('are reported when a new one appears or a listed one is gone', () => {
    const found = linesOf(`
INSERT INTO storage.buckets (id, name, public)
VALUES ('zz_sf_open', 'zz_sf_open', true), ('zz_sf_private', 'zz_sf_private', false);
${PUBLIC_STORES_SQL}`)

    expect(listMismatches(found, [...PUBLIC_STORES, 'zz_sf_removed'])).toEqual([
      'not on the list: zz_sf_open',
      'on the list, but gone: zz_sf_removed',
    ])
  })
})

describe('read rules on stored files', () => {
  it('are only the listed ones, with their roles and their expression', () => {
    expect(listMismatches(linesOf(READ_RULES_SQL), READ_RULES)).toEqual([])
  })

  it('are reported when a new one appears, or when the roles or the expression of a listed one differ', () => {
    const found = linesOf(`
${rule('new', 'FOR SELECT TO authenticated USING (true)')}
${rule('listed', "FOR SELECT TO authenticated USING (bucket_id = 'zz_sf')")}
${rule('roles', "FOR SELECT TO anon USING (bucket_id = 'zz_sf')")}
${rule('expression', 'FOR SELECT TO authenticated USING (bucket_id IS NOT NULL)')}
${rule('gate', 'AS RESTRICTIVE FOR SELECT TO authenticated USING (true)')}
${rule('delete', 'FOR DELETE TO authenticated USING (true)')}
${rule('store', 'FOR SELECT TO authenticated USING (true)', 'storage.buckets')}
${rule('no_expression', 'FOR SELECT TO authenticated')}
CREATE TABLE public.zz_sf_other (id int);
${rule('other_schema', 'FOR SELECT TO authenticated USING (true)', 'public.zz_sf_other')}
${READ_RULES_SQL}`)
    const listed = (name: string) =>
      `objects.zz_sf_${name} {authenticated} (bucket_id = 'zz_sf'::text)`

    expect(
      listMismatches(found, [
        ...READ_RULES,
        listed('listed'),
        listed('roles'),
        listed('expression'),
        listed('removed'),
      ]),
    ).toEqual([
      'not on the list: buckets.zz_sf_store {authenticated} true',
      'not on the list: objects.zz_sf_expression {authenticated} (bucket_id IS NOT NULL)',
      'not on the list: objects.zz_sf_new {authenticated} true',
      'not on the list: objects.zz_sf_no_expression {authenticated} none',
      "not on the list: objects.zz_sf_roles {anon} (bucket_id = 'zz_sf'::text)",
      "on the list, but gone: objects.zz_sf_roles {authenticated} (bucket_id = 'zz_sf'::text)",
      "on the list, but gone: objects.zz_sf_expression {authenticated} (bucket_id = 'zz_sf'::text)",
      "on the list, but gone: objects.zz_sf_removed {authenticated} (bucket_id = 'zz_sf'::text)",
    ])
  })
})

describe('rules for all commands in the schema of the stored files', () => {
  it('do not exist', () => {
    expect(linesOf(FOR_ALL_SQL)).toEqual([])
  })

  it('are reported, with the FOR clause written or left out', () => {
    const lines = linesOf(`
${rule('written', 'FOR ALL TO authenticated USING (true)')}
${rule('left_out', 'TO authenticated USING (true)')}
${rule('store', 'FOR ALL TO authenticated USING (true)', 'storage.buckets')}
${rule('read', 'FOR SELECT TO authenticated USING (true)')}
CREATE TABLE public.zz_sf_other (id int);
${rule('other_schema', 'FOR ALL TO authenticated USING (true)', 'public.zz_sf_other')}
${FOR_ALL_SQL}`)

    expect(lines).toEqual([
      'buckets.zz_sf_store',
      'objects.zz_sf_left_out',
      'objects.zz_sf_written',
    ])
  })
})

describe('write rules on stored files', () => {
  it("each compare the first folder with the caller's organisation, in each expression", () => {
    expect(linesOf(NO_FOLDER_TEST_SQL)).toEqual([])
  })

  it('are reported when an expression has no folder test or another one', () => {
    const folder = (position: number) => `(storage.foldername(name))[${position}] = (
      SELECT organization_id::text FROM users WHERE id = (select auth.uid()))`
    const lines = linesOf(`
${rule('scoped_insert', `FOR INSERT WITH CHECK (bucket_id = 'zz_sf' AND ${folder(1)})`)}
${rule('scoped_update', `FOR UPDATE USING (${folder(1)}) WITH CHECK (${folder(1)})`)}
${rule('scoped_delete', `FOR DELETE USING (${folder(1)})`)}
${rule('always_false', 'FOR DELETE USING (false)')}
${rule('gate', 'AS RESTRICTIVE FOR DELETE USING (true)')}
${rule('read', 'FOR SELECT USING (true)')}
${rule('open_insert', "FOR INSERT WITH CHECK (bucket_id = 'zz_sf')")}
${rule('open_delete', "FOR DELETE USING (bucket_id = 'zz_sf')")}
${rule('open_using', `FOR UPDATE USING (true) WITH CHECK (${folder(1)})`)}
${rule('open_check', `FOR UPDATE USING (${folder(1)}) WITH CHECK (true)`)}
${rule('second_folder', `FOR DELETE USING (${folder(2)})`)}
${rule('no_expression', 'FOR INSERT')}
${rule('store', 'FOR DELETE USING (true)', 'storage.buckets')}
CREATE TABLE public.zz_sf_other (id int);
${rule('other_schema', 'FOR DELETE USING (true)', 'public.zz_sf_other')}
${NO_FOLDER_TEST_SQL}`)

    expect(lines).toEqual([
      'buckets.zz_sf_store',
      'objects.zz_sf_no_expression',
      'objects.zz_sf_open_check',
      'objects.zz_sf_open_delete',
      'objects.zz_sf_open_insert',
      'objects.zz_sf_open_using',
      'objects.zz_sf_second_folder',
    ])
  })
})
