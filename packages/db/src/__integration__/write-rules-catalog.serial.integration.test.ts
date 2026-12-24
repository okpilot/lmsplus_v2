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

/** Each of these forms can switch off a test that stands beside it. */
const SWITCH = String.raw`\m(OR|NOT|CASE|COALESCE)\M|\mIS (FALSE|UNKNOWN)\M|= false\M|<> true\M`

const switchedOffSql = (namedTables: string[], userTables: string[]) => `
WITH RECURSIVE ${personOwnedSql(namedTables, userTables)}
SELECT DISTINCT format('%s.%s.%s', schemaname, tablename, policyname)
FROM pg_policies CROSS JOIN LATERAL ${PARTS} part
WHERE ((${WRITE_RULE}) OR (schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
                           AND tablename IN (SELECT name FROM person)))
  AND ${stored('part')} ~ ${quoted(SWITCH)};`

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

/** The read rules on person-owned tables without a role test or an owner test, with their expression. */
const SHARED_READS = [
  // Decisions 31 and 165: users of the organisation read the comments of each other.
  `question_comments.question_comments_select: ((deleted_at IS NULL) AND ${LIVE_CALLER_TESTS[2]})`,
  // The owner is in the parent row.
  `quiz_session_answers.students_read_answers: (session_id IN ( SELECT quiz_sessions.id FROM quiz_sessions WHERE (quiz_sessions.student_id = ${CALLER})))`,
]

const readWithoutCallerSql = (usersTable: string, namedTables: string[], userTables: string[]) => `
WITH RECURSIVE ${personOwnedSql(namedTables, userTables)}
SELECT format('%s.%s: %s', tablename, policyname, ${stored('part')})
FROM pg_policies CROSS JOIN LATERAL (SELECT ${DECIDING}) d(part)
WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
  AND tablename IN (SELECT name FROM person) AND NOT ${namesCaller(usersTable)};`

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
${rule('people_no_expression', 'FOR INSERT', people)}
${rule('own_row_elsewhere', `FOR UPDATE USING (${OWN_ROW})`)}
${rule('always_false', 'FOR DELETE USING (false)')}
${rule('gate', 'AS RESTRICTIVE FOR DELETE USING (true)')}
${rule('read', 'FOR SELECT USING (true)')}
${rule('other_schema', 'FOR DELETE USING (true)', 'private.zz_wr_rows')}
${rule('owner_insert', `FOR INSERT WITH CHECK (${OWNER})`)}
${rule('owner_delete', `FOR DELETE USING (${OWNER})`)}
${rule('test_in_check_only', `FOR UPDATE USING (${OWNER}) WITH CHECK (${ACTIVE})`)}
${rule('no_expression', 'FOR INSERT')}
${rule('no_using', `FOR UPDATE WITH CHECK (${ADMIN})`)}
${rule('stored_file', "FOR INSERT WITH CHECK (bucket_id = 'zz_wr')", 'storage.objects')}
${noLiveCallerSql('zz_wr_people')}`)

    // The rule on `users` is in the result, because the control names another table as the users.
    expect(lines).toEqual([
      'public.users.users_update_own',
      'public.zz_wr_people.zz_wr_own_row_and_more',
      'public.zz_wr_people.zz_wr_people_no_expression',
      'public.zz_wr_rows.zz_wr_no_expression',
      'public.zz_wr_rows.zz_wr_no_using',
      'public.zz_wr_rows.zz_wr_own_row_elsewhere',
      'public.zz_wr_rows.zz_wr_owner_delete',
      'public.zz_wr_rows.zz_wr_owner_insert',
      'public.zz_wr_rows.zz_wr_test_in_check_only',
      'storage.objects.zz_wr_stored_file',
    ])
  })
})

describe('forms that can switch off a test in a row rule', () => {
  it('are in no write rule and in no read rule on a person-owned table', () => {
    expect(linesOf(switchedOffSql(NAMED_TABLES, USER_TABLES))).toEqual([])
  })

  it('are each reported, in each expression of the rule', () => {
    const lines = linesOf(`
${TABLES_SQL}
${rule('or', `FOR INSERT WITH CHECK (${ADMIN} OR enabled)`)}
${rule('not', `FOR INSERT WITH CHECK (NOT ${ADMIN})`)}
${rule('case', `FOR INSERT WITH CHECK (CASE WHEN enabled THEN true ELSE ${ADMIN} END)`)}
${rule('coalesce', `FOR INSERT WITH CHECK (coalesce(enabled, ${ADMIN}))`)}
${rule('is_false', `FOR INSERT WITH CHECK (${ADMIN} IS FALSE)`)}
${rule('is_unknown', `FOR INSERT WITH CHECK (${ADMIN} IS UNKNOWN)`)}
${rule('equals_false', `FOR INSERT WITH CHECK (${ADMIN} = false)`)}
${rule('unlike_true', `FOR INSERT WITH CHECK (${ADMIN} <> true)`)}
${rule('in_check', `FOR UPDATE USING (${ADMIN}) WITH CHECK (${ADMIN} OR enabled)`)}
${rule('in_using', `FOR UPDATE USING (${ADMIN} OR enabled) WITH CHECK (${ADMIN})`)}
${rule('owned_read', `FOR SELECT USING (${OWNER} OR enabled)`)}
${rule('stored_file', `FOR DELETE USING (${ADMIN} OR name = 'zz_wr')`, 'storage.objects')}
${rule('clean', `FOR INSERT WITH CHECK (${ADMIN} AND enabled = true AND enabled IS TRUE)`)}
${rule('gate', `AS RESTRICTIVE FOR DELETE USING (${ADMIN} OR enabled)`)}
${rule('read_gate', `AS RESTRICTIVE FOR SELECT USING (${OWNER} OR enabled)`)}
${rule('plain_read', `FOR SELECT USING (${ADMIN} OR enabled)`, 'public.zz_wr_plain')}
${rule('other_schema', 'FOR SELECT USING (id IS NULL OR true)', 'private.zz_wr_rows')}
${switchedOffSql(NAMED_TABLES, USER_TABLES)}`)

    expect(lines).toEqual([
      'public.zz_wr_rows.zz_wr_case',
      'public.zz_wr_rows.zz_wr_coalesce',
      'public.zz_wr_rows.zz_wr_equals_false',
      'public.zz_wr_rows.zz_wr_in_check',
      'public.zz_wr_rows.zz_wr_in_using',
      'public.zz_wr_rows.zz_wr_is_false',
      'public.zz_wr_rows.zz_wr_is_unknown',
      'public.zz_wr_rows.zz_wr_not',
      'public.zz_wr_rows.zz_wr_or',
      'public.zz_wr_rows.zz_wr_owned_read',
      'public.zz_wr_rows.zz_wr_unlike_true',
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
${OWNER_COLUMNS.map((column) =>
  rule(`own_${column}`, `FOR DELETE USING (${column} = (select auth.uid()))`),
).join('')}
${rule('role', `FOR UPDATE USING (${ADMIN}) WITH CHECK (${ADMIN})`)}
${rule('using_only', `FOR UPDATE USING (${ADMIN})`)}
${rule('own_id', `FOR UPDATE USING (${OWN_ROW})`, 'public.zz_wr_people')}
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
${writeWithoutCallerSql('zz_wr_people')}`)

    expect(lines).toEqual([
      'public.users.users_update_own',
      'public.zz_wr_rows.zz_wr_no_expression',
      'public.zz_wr_rows.zz_wr_own_id_elsewhere',
      'public.zz_wr_rows.zz_wr_owner_of_another_row',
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

describe('read rules on person-owned tables', () => {
  it('each have the role test or an owner test, or are a listed rule', () => {
    const found = linesOf(readWithoutCallerSql(USERS, NAMED_TABLES, USER_TABLES))

    expect(listMismatches(found, SHARED_READS)).toEqual([])
  })

  it('are reported when a new one opens other rows, or when a listed one changed or is gone', () => {
    const found = linesOf(`
${TABLES_SQL}
CREATE TABLE public.zz_wr_parent (id int PRIMARY KEY, user_id uuid);
CREATE TABLE public.zz_wr_child (parent_id int REFERENCES public.zz_wr_parent (id));
${rule('role', `FOR SELECT USING (${ADMIN} AND enabled)`)}
${rule('owner', `FOR SELECT USING (${OWNER} AND deleted_at IS NULL)`)}
${rule('own_id', `FOR SELECT USING (${OWN_ROW})`, 'public.zz_wr_people')}
${rule('gate', 'AS RESTRICTIVE FOR SELECT USING (enabled)')}
${rule('plain', 'FOR SELECT USING (enabled)', 'public.zz_wr_plain')}
${rule('other_schema', 'FOR SELECT USING (id IS NULL)', 'private.zz_wr_rows')}
${rule('wide', 'FOR SELECT USING (enabled)')}
${rule('no_expression', 'FOR SELECT')}
${rule('linked', 'FOR SELECT USING (parent_id > 0)', 'public.zz_wr_child')}
${rule('listed', 'FOR SELECT USING (id > 0)', 'public.zz_wr_parent')}
${rule('changed', 'FOR SELECT USING (id >= 0)', 'public.zz_wr_parent')}
${readWithoutCallerSql('zz_wr_people', [...NAMED_TABLES, 'zz_wr_people'], USER_TABLES)}`)

    expect(
      listMismatches(found, [
        ...SHARED_READS,
        `users.users_select: ${OWN_LIVE_ROW}`,
        'zz_wr_parent.zz_wr_listed: (id > 0)',
        'zz_wr_parent.zz_wr_changed: (id > 0)',
        'zz_wr_parent.zz_wr_removed: (id > 0)',
      ]),
    ).toEqual([
      'not on the list: zz_wr_child.zz_wr_linked: (parent_id > 0)',
      'not on the list: zz_wr_parent.zz_wr_changed: (id >= 0)',
      'not on the list: zz_wr_rows.zz_wr_no_expression: ',
      'not on the list: zz_wr_rows.zz_wr_wide: enabled',
      'on the list, but gone: zz_wr_parent.zz_wr_changed: (id > 0)',
      'on the list, but gone: zz_wr_parent.zz_wr_removed: (id > 0)',
    ])
  })
})
