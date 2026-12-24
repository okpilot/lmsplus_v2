import { describe, expect, it } from 'vitest'
import { linesOf, listMismatches, quoted, stored } from './catalog-lines'
import { NAMED_TABLES, personOwnedSql, USER_TABLES } from './person-owned-tables'

const LIVE_CALLER = '( SELECT private.is_active_user() AS is_active_user)'

type KnownRule = { table: string; expression: string }

/**
 * Person-owned tables without the restrictive rule, each with its one permitting read rule.
 * The stored expression is written with each run of white space as one space.
 */
const KNOWN_RULES: KnownRule[] = [
  {
    table: 'question_comments',
    expression:
      '((deleted_at IS NULL) AND (EXISTS ( SELECT 1 FROM users u WHERE ((u.id = ( SELECT auth.uid() AS uid)) AND (u.deleted_at IS NULL)))))',
  },
  {
    table: 'internal_exam_codes',
    expression:
      '(( SELECT is_admin() AS is_admin) AND (organization_id IN ( SELECT u.organization_id FROM users u WHERE ((u.id = ( SELECT auth.uid() AS uid)) AND (u.deleted_at IS NULL)))))',
  },
  {
    table: 'users',
    expression: '((id = ( SELECT auth.uid() AS uid)) AND (deleted_at IS NULL))',
  },
]

const liveCallerSql = (known: KnownRule[], namedTables: string[], userTables: string[]) => `
WITH RECURSIVE known(name, expression) AS (
  VALUES ${known.map((k) => `(${quoted(k.table)}, ${quoted(k.expression)})`).join(', ')}
), ${personOwnedSql(namedTables, userTables)}, open_to AS (
  SELECT p.name, r.role FROM person p CROSS JOIN unnest(ARRAY['anon', 'authenticated']) r(role)
  WHERE has_any_column_privilege(r.role, p.oid, 'SELECT')
), unguarded AS (
  SELECT DISTINCT o.name FROM open_to o
  WHERE NOT EXISTS (
    SELECT FROM pg_policies g
    WHERE g.schemaname = 'public' AND g.tablename = o.name
      AND g.permissive = 'RESTRICTIVE' AND g.cmd = 'SELECT'
      AND ${stored('g.qual')} = ${quoted(LIVE_CALLER)}
      AND (o.role = ANY (g.roles) OR 'public' = ANY (g.roles))
  )
), read_rules AS (
  SELECT tablename::text AS name, count(*) AS rules, min(${stored('qual')}) AS expression
  FROM pg_policies
  WHERE schemaname = 'public' AND permissive = 'PERMISSIVE' AND cmd = 'SELECT'
  GROUP BY tablename
)
SELECT format('%s: a client can read it without a live-caller test', u.name)
FROM unguarded u
WHERE u.name NOT IN (SELECT name FROM known)
UNION ALL
SELECT format('%s: its read rule is not the listed one', k.name)
FROM known k JOIN unguarded u USING (name) LEFT JOIN read_rules r USING (name)
WHERE r.rules IS DISTINCT FROM 1 OR r.expression IS DISTINCT FROM k.expression
UNION ALL
SELECT format('%s: on the list, but needs no place there', k.name)
FROM known k WHERE k.name NOT IN (SELECT name FROM unguarded);`

/**
 * The permitting read rules on a table with `deleted_at` that do not filter it. Each is a history
 * read, or its direct readers filter. The check does not see a filter under an `OR` or a negated
 * filter.
 */
const UNFILTERED_READS = [
  // docs/security.md §15 (l) and (n).
  'quiz_sessions.students_select_sessions',
  // docs/security.md §15 (d).
  'easa_subjects.authenticated_read',
  'easa_topics.authenticated_read',
  'easa_subtopics.authenticated_read',
  // Reads go through the view active_flagged_questions.
  'flagged_questions.flagged_questions_student_select',
  // docs/security.md §15 (g): cancelled sittings.
  'exam_sittings.admin_read_org_exam_sittings',
  // Each direct app read filters deleted_at itself.
  'exam_configs.admin_select_exam_configs',
  'organizations.tenant_isolation',
  // As above. An embedded read in attempts-queries.ts has no filter: #2303 decides it.
  'internal_exam_codes.admin_read_org_codes',
]

const UNFILTERED_READS_SQL = `
SELECT format('%s.%s', p.tablename, p.policyname)
FROM pg_policies p
JOIN pg_attribute a ON a.attrelid = format('%I.%I', p.schemaname, p.tablename)::regclass
  AND a.attname = 'deleted_at' AND a.attnum > 0 AND NOT a.attisdropped
WHERE p.schemaname = 'public' AND p.permissive = 'PERMISSIVE' AND p.cmd = 'SELECT'
  AND strpos(coalesce(p.qual, ''), '(deleted_at IS NULL)') = 0;`

describe('reads of person-owned records', () => {
  it('each test for a live caller, are closed to clients, or are a listed rule', () => {
    expect(linesOf(liveCallerSql(KNOWN_RULES, NAMED_TABLES, USER_TABLES))).toEqual([])
  })

  it('are reported without the live-caller test, or when a listed rule changed or is gone', () => {
    const table = (name: string, column = 'user_id') => `
CREATE TABLE public.${name} (id int, ${column} uuid);
REVOKE ALL ON public.${name} FROM PUBLIC, anon, authenticated;`
    const readable = (name: string, column?: string) => `${table(name, column)}
GRANT SELECT ON public.${name} TO authenticated;`
    const gate = (name: string, expression: string) => `
CREATE POLICY zz_gate ON public.${name} AS RESTRICTIVE FOR SELECT TO authenticated
  USING (${expression});`
    const permit = (name: string, rule: string, expression: string) => `
CREATE POLICY ${rule} ON public.${name} FOR SELECT TO authenticated USING (${expression});`

    const lines = linesOf(`
${table('zz_live_closed')}
${readable('zz_live_guarded')}
${gate('zz_live_guarded', '(select private.is_active_user())')}
${readable('zz_live_no_rule')}
${readable('zz_live_other_gate')}
${gate('zz_live_other_gate', 'true')}
${readable('zz_live_wide_gate')}
${gate('zz_live_wide_gate', 'id > 0 OR (select private.is_active_user())')}
${readable('zz_live_visitor')}
GRANT SELECT (id) ON public.zz_live_visitor TO anon;
${gate('zz_live_visitor', '(select private.is_active_user())')}
${readable('zz_live_listed')}
${permit('zz_live_listed', 'zz_read', 'id > 0')}
${readable('zz_live_second')}
${permit('zz_live_second', 'zz_read', 'id > 0')}
${permit('zz_live_second', 'zz_more', 'true')}
${readable('zz_live_changed')}
${permit('zz_live_changed', 'zz_read', 'id >= 0')}
${readable('zz_live_wider')}
${permit('zz_live_wider', 'zz_read', 'id > 0 OR user_id IS NULL')}
${readable('zz_live_unruled')}
${readable('zz_live_permit_only')}
${permit('zz_live_permit_only', 'zz_read', '(select private.is_active_user())')}
${readable('zz_live_update_gate')}
CREATE POLICY zz_gate ON public.zz_live_update_gate AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((select private.is_active_user()));
${readable('zz_live_public_gate')}
CREATE POLICY zz_gate ON public.zz_live_public_gate AS RESTRICTIVE FOR SELECT
  USING ((select private.is_active_user()));
CREATE TABLE public.zz_live_parted (id int, user_id uuid) PARTITION BY LIST (id);
REVOKE ALL ON public.zz_live_parted FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.zz_live_parted TO authenticated;
${readable('zz_live_student', 'student_id')}
CREATE TABLE public.zz_people (id uuid PRIMARY KEY, organization_id uuid, code text UNIQUE,
  UNIQUE (id, organization_id));
REVOKE ALL ON public.zz_people FROM PUBLIC, anon, authenticated;
CREATE TABLE public.zz_accounts (id uuid PRIMARY KEY);
${readable('zz_live_key', 'invigilator_id')}
ALTER TABLE public.zz_live_key ADD FOREIGN KEY (invigilator_id) REFERENCES public.zz_people (id);
${readable('zz_live_key_by_inside', 'checked_by_id')}
ALTER TABLE public.zz_live_key_by_inside
  ADD FOREIGN KEY (checked_by_id) REFERENCES public.zz_people (id);
${readable('zz_live_key_standby', 'standby')}
ALTER TABLE public.zz_live_key_standby ADD FOREIGN KEY (standby) REFERENCES public.zz_people (id);
${readable('zz_live_second_key', 'holder_id')}
ALTER TABLE public.zz_live_second_key ADD FOREIGN KEY (holder_id) REFERENCES public.zz_accounts (id);
${readable('zz_live_by_key', 'created_by')}
ALTER TABLE public.zz_live_by_key ADD FOREIGN KEY (created_by) REFERENCES public.zz_people (id);
${readable('zz_live_by_pair', 'created_by')}
ALTER TABLE public.zz_live_by_pair ADD organization_id uuid,
  ADD FOREIGN KEY (created_by, organization_id) REFERENCES public.zz_people (id, organization_id);
${readable('zz_live_people_code', 'other_id')}
ALTER TABLE public.zz_live_people_code ADD code text REFERENCES public.zz_people (code);
${table('zz_live_parent')}
ALTER TABLE public.zz_live_parent ADD organization_id uuid, ADD PRIMARY KEY (id),
  ADD UNIQUE (id, organization_id), ADD previous_id int REFERENCES public.zz_live_parent (id);
${readable('zz_live_child', 'other_id')}
ALTER TABLE public.zz_live_child ADD PRIMARY KEY (id),
  ADD parent_id int REFERENCES public.zz_live_parent (id);
${readable('zz_live_grandchild', 'other_id')}
ALTER TABLE public.zz_live_grandchild ADD child_id int REFERENCES public.zz_live_child (id);
CREATE TABLE private.zz_live_child_private (user_id uuid,
  parent_id int REFERENCES public.zz_live_parent (id));
GRANT SELECT ON private.zz_live_child_private TO authenticated;
${readable('zz_live_child_by', 'other_id')}
ALTER TABLE public.zz_live_child_by ADD checked_by int REFERENCES public.zz_live_parent (id);
${readable('zz_live_child_by_pair', 'other_id')}
ALTER TABLE public.zz_live_child_by_pair ADD checked_by int, ADD organization_id uuid,
  ADD FOREIGN KEY (checked_by, organization_id)
    REFERENCES public.zz_live_parent (id, organization_id);
${readable('zz_live_actor', 'actor_id')}
${readable('zz_live_author', 'author_id')}
${readable('zz_live_named', 'other_id')}
${readable('zz_live_not_named', 'other_id')}
${liveCallerSql(
  [
    ...KNOWN_RULES,
    { table: 'zz_live_listed', expression: '(id > 0)' },
    { table: 'zz_live_second', expression: '(id > 0)' },
    { table: 'zz_live_changed', expression: '(id > 0)' },
    { table: 'zz_live_wider', expression: '(id > 0)' },
    { table: 'zz_live_removed', expression: '(id > 0)' },
    { table: 'zz_live_unruled', expression: '(id > 0)' },
  ],
  [...NAMED_TABLES, 'zz_live_named', 'zz_people'],
  ['public.zz_people', 'public.zz_accounts'],
)}`)

    expect(lines).toEqual([
      'zz_live_actor: a client can read it without a live-caller test',
      'zz_live_author: a client can read it without a live-caller test',
      'zz_live_changed: its read rule is not the listed one',
      'zz_live_child: a client can read it without a live-caller test',
      'zz_live_grandchild: a client can read it without a live-caller test',
      'zz_live_key: a client can read it without a live-caller test',
      'zz_live_key_by_inside: a client can read it without a live-caller test',
      'zz_live_key_standby: a client can read it without a live-caller test',
      'zz_live_named: a client can read it without a live-caller test',
      'zz_live_no_rule: a client can read it without a live-caller test',
      'zz_live_other_gate: a client can read it without a live-caller test',
      'zz_live_parted: a client can read it without a live-caller test',
      'zz_live_permit_only: a client can read it without a live-caller test',
      'zz_live_removed: on the list, but needs no place there',
      'zz_live_second: its read rule is not the listed one',
      'zz_live_second_key: a client can read it without a live-caller test',
      'zz_live_student: a client can read it without a live-caller test',
      'zz_live_unruled: its read rule is not the listed one',
      'zz_live_update_gate: a client can read it without a live-caller test',
      'zz_live_visitor: a client can read it without a live-caller test',
      'zz_live_wide_gate: a client can read it without a live-caller test',
      'zz_live_wider: its read rule is not the listed one',
    ])
  })

  it('are reported for a table that only a link to a sign-in account makes person-owned', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_live_auth_user (holder_id uuid REFERENCES auth.users (id));
REVOKE ALL ON public.zz_live_auth_user FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.zz_live_auth_user TO authenticated;
${liveCallerSql(KNOWN_RULES, NAMED_TABLES, USER_TABLES)}`)

    expect(lines).toEqual(['zz_live_auth_user: a client can read it without a live-caller test'])
  })
})

describe('read rules that show deleted rows', () => {
  it('are only the listed ones', () => {
    expect(listMismatches(linesOf(UNFILTERED_READS_SQL), UNFILTERED_READS)).toEqual([])
  })

  it('are reported when a new one appears or a listed one is gone', () => {
    const found = linesOf(`
CREATE TABLE public.zz_deleted (id uuid, deleted_at timestamptz);
CREATE POLICY zz_no_filter ON public.zz_deleted FOR SELECT TO authenticated USING (true);
CREATE POLICY zz_sub_query_only ON public.zz_deleted FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id = zz_deleted.id AND u.deleted_at IS NULL));
CREATE POLICY zz_filtered ON public.zz_deleted FOR SELECT TO authenticated
  USING (deleted_at IS NULL);
CREATE POLICY zz_update ON public.zz_deleted FOR UPDATE TO authenticated USING (true);
CREATE POLICY zz_gate ON public.zz_deleted AS RESTRICTIVE FOR SELECT TO authenticated USING (true);
${UNFILTERED_READS_SQL}`)

    expect(listMismatches(found, [...UNFILTERED_READS, 'zz_deleted.zz_removed'])).toEqual([
      'not on the list: zz_deleted.zz_no_filter',
      'not on the list: zz_deleted.zz_sub_query_only',
      'on the list, but gone: zz_deleted.zz_removed',
    ])
  })
})
