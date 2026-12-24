import { describe, expect, it } from 'vitest'
import {
  DECIDING,
  IS_WRITE_RULE,
  linesOf,
  listMismatches,
  PARTS,
  quoted,
  stored,
} from './catalog-lines'
import {
  NAMED_TABLES,
  OWNER_COLUMNS,
  personOwnedSql,
  quotedList,
  USER_TABLES,
} from './person-owned-tables'
import { KNOWN_ROW_RULES } from './row-rules.known'

const CALLER = '( SELECT auth.uid() AS uid)'
const ROLE_TEST = '( SELECT is_admin() AS is_admin)'

const LIVE_CALLER_TESTS = [
  ROLE_TEST,
  '( SELECT private.is_active_user() AS is_active_user)',
  `(EXISTS ( SELECT 1 FROM users u WHERE ((u.id = ${CALLER}) AND (u.deleted_at IS NULL))))`,
]

/** On the table of the users only, and only as the whole expression. */
const OWN_LIVE_ROW = `((id = ${CALLER}) AND (deleted_at IS NULL))`

const USERS = 'users'

const WRITE_RULE = `schemaname IN ('public', 'storage') AND ${IS_WRITE_RULE}`

const isUsersTable = (table: string) => `(schemaname = 'public' AND tablename = ${quoted(table)})`

const noLiveCallerSql = (usersTable: string) => `
SELECT format('%s.%s.%s', schemaname, tablename, policyname) FROM pg_policies
WHERE ${WRITE_RULE}
  AND NOT EXISTS (SELECT FROM unnest(ARRAY[${quotedList(LIVE_CALLER_TESTS)}]) t(test)
                  WHERE strpos(${stored(DECIDING)}, t.test) > 0)
  AND NOT (${isUsersTable(usersTable)} AND ${stored(DECIDING)} = ${quoted(OWN_LIVE_ROW)});`

/**
 * Holds for a `part` with the role test or an owner test. PostgreSQL writes a column of the table
 * of the rule without a prefix, and a column in a sub-select with one.
 */
const namesCaller = (usersTable: string) => `(
  strpos(${stored('part')}, ${quoted(ROLE_TEST)}) > 0
  OR EXISTS (SELECT FROM unnest(ARRAY[${quotedList(OWNER_COLUMNS)}]) c(name)
             WHERE strpos(${stored('part')}, format('(%s = %s)', c.name, ${quoted(CALLER)})) > 0)
  OR (${isUsersTable(usersTable)} AND strpos(${stored('part')}, ${quoted(`(id = ${CALLER})`)}) > 0))`

const writeWithoutCallerSql = (usersTable: string) => `
SELECT DISTINCT format('%s.%s.%s', schemaname, tablename, policyname)
FROM pg_policies CROSS JOIN LATERAL ${PARTS} part
WHERE ${WRITE_RULE} AND NOT ${namesCaller(usersTable)};`

/** An admin acts in the own organisation only. */
const ORGANISATION_TESTS = [
  `(organization_id = ( SELECT users.organization_id FROM users WHERE (users.id = ${CALLER})))`,
  `(organization_id IN ( SELECT u.organization_id FROM users u WHERE ((u.id = ${CALLER}) AND (u.deleted_at IS NULL))))`,
]

const IS_READ_RULE = "permissive = 'PERMISSIVE' AND cmd = 'SELECT'"

const ADMIN_WITHOUT_ORGANISATION_SQL = `
SELECT DISTINCT format('%s.%s', tablename, policyname)
FROM pg_policies CROSS JOIN LATERAL ${PARTS} part
WHERE schemaname = 'public' AND ((${IS_WRITE_RULE}) OR (${IS_READ_RULE}))
  AND EXISTS (SELECT FROM pg_attribute a
              WHERE a.attrelid = format('%I.%I', schemaname, tablename)::regclass
                AND a.attname = 'organization_id')
  AND strpos(${stored('part')}, ${quoted(ROLE_TEST)}) > 0
  AND NOT EXISTS (SELECT FROM unnest(ARRAY[${quotedList(ORGANISATION_TESTS)}]) t(test)
                  WHERE strpos(${stored('part')}, t.test) > 0);`

/** The read rules on person-owned tables without a role test or an owner test. */
const SHARED_READS = [
  // Decisions 31 and 165: users of the organisation read the comments of each other.
  'question_comments.question_comments_select',
  // The owner is in the parent row.
  'quiz_session_answers.students_read_answers',
]

const readWithoutCallerSql = (usersTable: string) => `
WITH RECURSIVE ${personOwnedSql(NAMED_TABLES, USER_TABLES)}
SELECT format('%s.%s', tablename, policyname)
FROM pg_policies CROSS JOIN LATERAL (SELECT ${DECIDING}) d(part)
WHERE schemaname = 'public' AND ${IS_READ_RULE}
  AND tablename IN (SELECT name FROM person) AND NOT ${namesCaller(usersTable)};`

const orNone = (expression: string) => `coalesce(${stored(expression)}, 'none')`

/** A rule as `row-rules.known.ts` writes it. */
const ROW_RULES_SQL = `
SELECT format('%s.%s.%s %s %s %s USING %s WITH CHECK %s', schemaname, tablename, policyname,
              permissive, cmd, roles, ${orNone('qual')}, ${orNone('with_check')})
FROM pg_policies WHERE schemaname IN ('public', 'storage');`

const ADMIN = '(select is_admin())'
const ACTIVE = '(select private.is_active_user())'
const OWNER = 'student_id = (select auth.uid())'
const OWN_ROW = 'id = (select auth.uid()) AND deleted_at IS NULL'

/** One policy: its name after `zz_wr_`, its table and the text from `FOR` on. */
const rule = (name: string, clause: string, table = 'public.zz_wr_rows') => `
CREATE POLICY zz_wr_${name} ON ${table} ${clause};`

const TABLES_SQL = `
CREATE TABLE public.zz_wr_rows (id uuid, student_id uuid, user_id uuid, author_id uuid,
  actor_id uuid, organization_id uuid, enabled boolean, deleted_at timestamptz);
CREATE TABLE public.zz_wr_people (id uuid, enabled boolean, deleted_at timestamptz);
CREATE TABLE public.zz_wr_plain (id uuid, enabled boolean);
CREATE TABLE private.zz_wr_rows (id uuid);`

describe('write rules and a deactivated caller', () => {
  it('each test for a live caller', () => {
    expect(linesOf(noLiveCallerSql(USERS))).toEqual([])
  })

  it('are reported without the test in the deciding expression', () => {
    const people = 'public.zz_wr_people'
    const lines = linesOf(`
${TABLES_SQL}
${rule('admin_insert', `FOR INSERT WITH CHECK (${ADMIN})`)}
${rule('admin_delete', `FOR DELETE USING (${ADMIN})`)}
${rule('active_update', `FOR UPDATE USING (${OWNER} AND ${ACTIVE}) WITH CHECK (${OWNER})`)}
${rule(
  'inline_delete',
  `FOR DELETE USING (${OWNER} AND EXISTS (
    SELECT 1 FROM users u WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL))`,
)}
${rule('own_live_row', `FOR UPDATE USING (${OWN_ROW})`, people)}
${rule('own_row_and_more', `FOR UPDATE USING (${OWN_ROW} AND enabled)`, people)}
${rule('own_row_or_more', `FOR UPDATE USING ((${OWN_ROW}) OR enabled)`, people)}
${rule('people_no_expression', 'FOR INSERT', people)}
${rule('own_row_elsewhere', `FOR UPDATE USING (${OWN_ROW})`)}
${rule('always_false', 'FOR DELETE USING (false)')}
${rule('always_false_update', 'FOR UPDATE USING (false)')}
${rule('always_false_check', 'FOR UPDATE USING (false) WITH CHECK (false)')}
${rule('false_using', 'FOR UPDATE USING (false) WITH CHECK (true)')}
${rule('gate', 'AS RESTRICTIVE FOR DELETE USING (true)')}
${rule('read', 'FOR SELECT USING (true)')}
${rule('other_schema', 'FOR DELETE USING (true)', 'private.zz_wr_rows')}
${rule('owner_insert', `FOR INSERT WITH CHECK (${OWNER})`)}
${rule('owner_delete', `FOR DELETE USING (${OWNER})`)}
${rule('test_in_check_only', `FOR UPDATE USING (${OWNER}) WITH CHECK (${ACTIVE})`)}
${rule('no_expression', 'FOR INSERT')}
${rule('no_using', `FOR UPDATE WITH CHECK (${ADMIN})`)}
${rule('stored_file', "FOR INSERT WITH CHECK (bucket_id = 'zz_wr')", 'storage.objects')}
${rule('role_or_more', 'FOR DELETE USING (true IN (SELECT is_admin() UNION SELECT enabled))')}
${rule('more_or_role', 'FOR DELETE USING (true IN (SELECT enabled UNION SELECT is_admin()))')}
${rule(
  'active_or_more',
  `FOR DELETE USING (true IN (SELECT private.is_active_user() UNION SELECT enabled))`,
)}
${rule(
  'more_or_active',
  `FOR DELETE USING (true IN (SELECT enabled UNION SELECT private.is_active_user()))`,
)}
${rule(
  'inline_or_more',
  `FOR DELETE USING (EXISTS (SELECT 1 FROM users u
    WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL UNION SELECT 1))`,
)}
${rule(
  'more_or_inline',
  `FOR DELETE USING (EXISTS (SELECT 1 UNION SELECT 1 FROM users u
    WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL))`,
)}
${rule('false_inside', 'FOR DELETE USING (enabled = false)')}
${rule('false_inside_check', 'FOR UPDATE USING (false) WITH CHECK (enabled = false)')}
${noLiveCallerSql('zz_wr_people')}`)

    // The rule on `users` is in the result, because the control names another table as the users.
    expect(lines).toEqual([
      'public.users.users_update_own',
      'public.zz_wr_people.zz_wr_own_row_and_more',
      'public.zz_wr_people.zz_wr_own_row_or_more',
      'public.zz_wr_people.zz_wr_people_no_expression',
      'public.zz_wr_rows.zz_wr_active_or_more',
      'public.zz_wr_rows.zz_wr_false_inside',
      'public.zz_wr_rows.zz_wr_false_inside_check',
      'public.zz_wr_rows.zz_wr_false_using',
      'public.zz_wr_rows.zz_wr_inline_or_more',
      'public.zz_wr_rows.zz_wr_more_or_active',
      'public.zz_wr_rows.zz_wr_more_or_inline',
      'public.zz_wr_rows.zz_wr_more_or_role',
      'public.zz_wr_rows.zz_wr_no_expression',
      'public.zz_wr_rows.zz_wr_no_using',
      'public.zz_wr_rows.zz_wr_own_row_elsewhere',
      'public.zz_wr_rows.zz_wr_owner_delete',
      'public.zz_wr_rows.zz_wr_owner_insert',
      'public.zz_wr_rows.zz_wr_role_or_more',
      'public.zz_wr_rows.zz_wr_test_in_check_only',
      'storage.objects.zz_wr_stored_file',
    ])
  })
})

describe('write rules and the person they serve', () => {
  it('each have the role test or an owner test in each expression', () => {
    expect(linesOf(writeWithoutCallerSql(USERS))).toEqual([])
  })

  it('are reported when an expression opens the rows of other users', () => {
    const lines = linesOf(`
${TABLES_SQL}
${rule('own_student_id', 'FOR DELETE USING (student_id = (select auth.uid()))')}
${rule('own_user_id', 'FOR DELETE USING (user_id = (select auth.uid()))')}
${rule('own_actor_id', 'FOR DELETE USING (actor_id = (select auth.uid()))')}
${rule('own_author_id', 'FOR DELETE USING (author_id = (select auth.uid()))')}
${rule('role', `FOR UPDATE USING (${ADMIN}) WITH CHECK (${ADMIN})`)}
${rule('using_only', `FOR UPDATE USING (${ADMIN})`)}
${rule('own_id', `FOR UPDATE USING (${OWN_ROW})`, 'public.zz_wr_people')}
${rule('always_false', 'FOR UPDATE USING (false)')}
${rule('always_false_check', 'FOR UPDATE USING (false) WITH CHECK (false)')}
${rule('false_using', 'FOR UPDATE USING (false) WITH CHECK (true)')}
${rule('gate', `AS RESTRICTIVE FOR DELETE USING (${ACTIVE})`)}
${rule('read', `FOR SELECT USING (${ACTIVE})`)}
${rule('own_id_elsewhere', `FOR UPDATE USING (${OWN_ROW})`)}
${rule(
  'whole_organisation',
  `FOR DELETE USING (${ACTIVE} AND organization_id = (
    SELECT organization_id FROM users WHERE id = (select auth.uid())))`,
)}
${rule('wide_check', `FOR UPDATE USING (${OWNER}) WITH CHECK (${ACTIVE})`)}
${rule('wide_using', `FOR UPDATE USING (${ACTIVE}) WITH CHECK (${OWNER})`)}
${rule('no_expression', 'FOR INSERT')}
${rule(
  'owner_of_another_row',
  `FOR DELETE USING (EXISTS (
    SELECT 1 FROM quiz_drafts q WHERE q.student_id = (select auth.uid())))`,
)}
${rule('stored_file', `FOR INSERT WITH CHECK (${ACTIVE})`, 'storage.objects')}
${rule(
  'sub_select_id',
  `FOR DELETE USING (EXISTS (SELECT 1 FROM users u WHERE u.id = (select auth.uid())))`,
  'public.zz_wr_people',
)}
${rule(
  'own_id_or_more',
  `FOR DELETE USING (id = (SELECT auth.uid() UNION SELECT id FROM quiz_drafts))`,
  'public.zz_wr_people',
)}
${rule(
  'owner_or_more',
  `FOR DELETE USING (student_id = (SELECT auth.uid() UNION SELECT id FROM quiz_drafts))`,
)}
${writeWithoutCallerSql('zz_wr_people')}`)

    expect(lines).toEqual([
      'public.users.users_update_own',
      'public.zz_wr_people.zz_wr_own_id_or_more',
      'public.zz_wr_people.zz_wr_sub_select_id',
      'public.zz_wr_rows.zz_wr_false_using',
      'public.zz_wr_rows.zz_wr_no_expression',
      'public.zz_wr_rows.zz_wr_own_id_elsewhere',
      'public.zz_wr_rows.zz_wr_owner_of_another_row',
      'public.zz_wr_rows.zz_wr_owner_or_more',
      'public.zz_wr_rows.zz_wr_whole_organisation',
      'public.zz_wr_rows.zz_wr_wide_check',
      'public.zz_wr_rows.zz_wr_wide_using',
      'storage.objects.zz_wr_stored_file',
    ])
  })
})

describe('the own id of a caller', () => {
  it('is no owner test on a table of another schema with the name of the users table', () => {
    const lines = linesOf(`
${rule('own_id', 'FOR DELETE USING (id = (select auth.uid()))', 'storage.objects')}
${writeWithoutCallerSql('objects')}`)

    expect(lines).toEqual(['public.users.users_update_own', 'storage.objects.zz_wr_own_id'])
  })
})

describe('admin rules on tables of an organisation', () => {
  it("each limit the rows to the caller's organisation, in each expression with the role test", () => {
    expect(linesOf(ADMIN_WITHOUT_ORGANISATION_SQL)).toEqual([])
  })

  it('are reported with the role test alone, or with another organisation test', () => {
    const own = `organization_id = (
      SELECT organization_id FROM users WHERE id = (select auth.uid()))`
    const live = `organization_id IN (SELECT u.organization_id FROM users u
      WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL)`
    const lines = linesOf(`
${TABLES_SQL}
CREATE TABLE private.zz_wr_plain (organization_id uuid);
${rule('scoped', `FOR UPDATE USING (${ADMIN} AND ${own}) WITH CHECK (${own} AND ${ADMIN})`)}
${rule('owner', `FOR DELETE USING (${OWNER})`)}
${rule('gate', `AS RESTRICTIVE FOR DELETE USING (${ADMIN})`)}
${rule('live_write', `FOR DELETE USING (${ADMIN} AND ${live})`)}
${rule('own_read', `FOR SELECT USING (${ADMIN} AND ${own})`)}
${rule('live_read', `FOR SELECT USING (${ADMIN} AND ${live})`)}
${rule('owner_read', `FOR SELECT USING (${OWNER})`)}
${rule('read_gate', `AS RESTRICTIVE FOR SELECT USING (${ADMIN})`)}
${rule('open_read', `FOR SELECT USING (${ADMIN})`)}
${rule('no_column', `FOR DELETE USING (${ADMIN})`, 'public.zz_wr_plain')}
${rule('other_schema', `FOR DELETE USING (${ADMIN})`, 'private.zz_wr_plain')}
${rule('open_using', `FOR UPDATE USING (${ADMIN}) WITH CHECK (${ADMIN} AND ${own})`)}
${rule('open_check', `FOR UPDATE USING (${ADMIN} AND ${own}) WITH CHECK (${ADMIN})`)}
${rule('open_insert', `FOR INSERT WITH CHECK (${ADMIN})`)}
${rule('false_using', `FOR UPDATE USING (false) WITH CHECK (${ADMIN})`)}
${rule('any_organisation', `FOR DELETE USING (${ADMIN} AND organization_id IS NOT NULL)`)}
${rule(
  'own_of_another_row',
  `FOR DELETE USING (${ADMIN} AND EXISTS (SELECT 1 FROM users o
    WHERE o.organization_id = (SELECT organization_id FROM users WHERE id = (select auth.uid()))))`,
)}
${rule(
  'live_of_another_row',
  `FOR DELETE USING (${ADMIN} AND EXISTS (SELECT 1 FROM users o
    WHERE o.organization_id IN (SELECT u.organization_id FROM users u
      WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL)))`,
)}
${rule(
  'own_or_more',
  `FOR DELETE USING (${ADMIN} AND organization_id = (SELECT organization_id FROM users
    WHERE id = (select auth.uid()) UNION SELECT id FROM organizations))`,
)}
${rule(
  'live_or_more',
  `FOR DELETE USING (${ADMIN} AND organization_id IN (SELECT u.organization_id FROM users u
    WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL UNION SELECT id FROM organizations))`,
)}
${ADMIN_WITHOUT_ORGANISATION_SQL}`)

    expect(lines).toEqual([
      'zz_wr_rows.zz_wr_any_organisation',
      'zz_wr_rows.zz_wr_false_using',
      'zz_wr_rows.zz_wr_live_of_another_row',
      'zz_wr_rows.zz_wr_live_or_more',
      'zz_wr_rows.zz_wr_open_check',
      'zz_wr_rows.zz_wr_open_insert',
      'zz_wr_rows.zz_wr_open_read',
      'zz_wr_rows.zz_wr_open_using',
      'zz_wr_rows.zz_wr_own_of_another_row',
      'zz_wr_rows.zz_wr_own_or_more',
    ])
  })
})

describe('read rules on person-owned tables', () => {
  it('each have the role test or an owner test, or are a listed rule', () => {
    expect(listMismatches(linesOf(readWithoutCallerSql(USERS)), SHARED_READS)).toEqual([])
  })

  it('are reported when a new one opens other rows, or when a listed one is gone', () => {
    const people = 'public.zz_wr_people'
    const found = linesOf(`
${TABLES_SQL}
ALTER TABLE ${people} ADD user_id uuid;
CREATE TABLE public.zz_wr_parent (id int PRIMARY KEY, user_id uuid);
CREATE TABLE public.zz_wr_child (parent_id int REFERENCES public.zz_wr_parent (id));
${rule('role', `FOR SELECT USING (${ADMIN} AND enabled)`)}
${rule('owner', `FOR SELECT USING (${OWNER} AND deleted_at IS NULL)`)}
${rule('own_id', `FOR SELECT USING (${OWN_ROW})`, people)}
${rule('gate', 'AS RESTRICTIVE FOR SELECT USING (enabled)')}
${rule('delete', 'FOR DELETE USING (enabled)')}
${rule('plain', 'FOR SELECT USING (enabled)', 'public.zz_wr_plain')}
${rule('other_schema', 'FOR SELECT USING (id IS NULL)', 'private.zz_wr_rows')}
${rule('wide', 'FOR SELECT USING (enabled)')}
${rule('no_expression', 'FOR SELECT')}
${rule('linked', 'FOR SELECT USING (parent_id > 0)', 'public.zz_wr_child')}
${readWithoutCallerSql('zz_wr_people')}`)

    expect(listMismatches(found, [...SHARED_READS, 'zz_wr_rows.zz_wr_removed'])).toEqual([
      'not on the list: users.users_select',
      'not on the list: zz_wr_child.zz_wr_linked',
      'not on the list: zz_wr_rows.zz_wr_no_expression',
      'not on the list: zz_wr_rows.zz_wr_wide',
      'on the list, but gone: zz_wr_rows.zz_wr_removed',
    ])
  })
})

describe('every row rule of public and storage', () => {
  it('is on the list, and the list has no other', () => {
    expect(listMismatches(linesOf(ROW_RULES_SQL), KNOWN_ROW_RULES)).toEqual([])
  })

  it('is reported when it is new, changed or gone', () => {
    const found = linesOf(`
${TABLES_SQL}
${rule('same', 'FOR UPDATE TO authenticated USING (enabled) WITH CHECK (enabled)')}
${rule('using', 'FOR UPDATE TO authenticated USING (id IS NULL) WITH CHECK (enabled)')}
${rule('check', 'FOR UPDATE TO authenticated USING (enabled) WITH CHECK (id IS NULL)')}
${rule('roles', 'FOR UPDATE TO anon USING (enabled) WITH CHECK (enabled)')}
${rule('command', 'FOR DELETE TO authenticated USING (enabled)')}
${rule('kind', 'FOR UPDATE TO authenticated USING (enabled) WITH CHECK (enabled)')}
${rule('all', 'FOR ALL TO authenticated USING (enabled)')}
${rule('reversed', `FOR INSERT TO authenticated WITH CHECK (false = (${ADMIN} AND enabled))`)}
${rule('read', 'FOR SELECT TO authenticated USING (enabled)')}
${rule('no_expression', 'FOR SELECT TO authenticated')}
${rule('stored_file', 'FOR DELETE TO authenticated USING (true)', 'storage.objects')}
${rule('stored_file_read', 'FOR SELECT TO authenticated USING (true)', 'storage.objects')}
${rule('store_read', 'FOR SELECT TO authenticated USING (true)', 'storage.buckets')}
${rule('always_false', 'FOR DELETE TO authenticated USING (false)')}
${rule('gate', 'AS RESTRICTIVE FOR DELETE TO authenticated USING (enabled)')}
${rule('read_gate', 'AS RESTRICTIVE FOR SELECT TO authenticated USING (enabled)')}
${rule('plain_read', 'FOR SELECT TO authenticated USING (enabled)', 'public.zz_wr_plain')}
${rule('other_schema', 'FOR DELETE TO authenticated USING (true)', 'private.zz_wr_rows')}
${rule('other_schema_read', 'FOR SELECT TO authenticated USING (true)', 'private.zz_wr_rows')}
${ROW_RULES_SQL}`)
    const listed = (name: string, rest = 'USING enabled WITH CHECK enabled', kind = 'PERMISSIVE') =>
      `public.zz_wr_rows.zz_wr_${name} ${kind} UPDATE {authenticated} ${rest}`

    expect(
      listMismatches(found, [
        ...KNOWN_ROW_RULES,
        listed('same'),
        listed('using'),
        listed('check'),
        listed('roles'),
        listed('command', 'USING enabled WITH CHECK none'),
        listed('kind', undefined, 'RESTRICTIVE'),
        listed('removed'),
      ]),
    ).toEqual([
      'not on the list: public.zz_wr_plain.zz_wr_plain_read PERMISSIVE SELECT {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_all PERMISSIVE ALL {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_always_false PERMISSIVE DELETE {authenticated} USING false WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_check PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK (id IS NULL)',
      'not on the list: public.zz_wr_rows.zz_wr_command PERMISSIVE DELETE {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_gate RESTRICTIVE DELETE {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_kind PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
      'not on the list: public.zz_wr_rows.zz_wr_no_expression PERMISSIVE SELECT {authenticated} USING none WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_read PERMISSIVE SELECT {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_read_gate RESTRICTIVE SELECT {authenticated} USING enabled WITH CHECK none',
      'not on the list: public.zz_wr_rows.zz_wr_reversed PERMISSIVE INSERT {authenticated} USING none WITH CHECK (false = (( SELECT is_admin() AS is_admin) AND enabled))',
      'not on the list: public.zz_wr_rows.zz_wr_roles PERMISSIVE UPDATE {anon} USING enabled WITH CHECK enabled',
      'not on the list: public.zz_wr_rows.zz_wr_using PERMISSIVE UPDATE {authenticated} USING (id IS NULL) WITH CHECK enabled',
      'not on the list: storage.buckets.zz_wr_store_read PERMISSIVE SELECT {authenticated} USING true WITH CHECK none',
      'not on the list: storage.objects.zz_wr_stored_file PERMISSIVE DELETE {authenticated} USING true WITH CHECK none',
      'not on the list: storage.objects.zz_wr_stored_file_read PERMISSIVE SELECT {authenticated} USING true WITH CHECK none',
      'on the list, but gone: public.zz_wr_rows.zz_wr_using PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
      'on the list, but gone: public.zz_wr_rows.zz_wr_check PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
      'on the list, but gone: public.zz_wr_rows.zz_wr_roles PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
      'on the list, but gone: public.zz_wr_rows.zz_wr_command PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK none',
      'on the list, but gone: public.zz_wr_rows.zz_wr_kind RESTRICTIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
      'on the list, but gone: public.zz_wr_rows.zz_wr_removed PERMISSIVE UPDATE {authenticated} USING enabled WITH CHECK enabled',
    ])
  })
})
