import { describe, expect, it } from 'vitest'
import { linesOf, listMismatches } from './catalog-lines'

/** The permitting rules that are always false. A line only goes away (#2304). */
const ALWAYS_FALSE_RULES = [
  'audit_events.audit_no_delete',
  'audit_events.audit_no_direct_insert',
  'audit_events.audit_no_update',
  'quiz_session_answers.no_delete',
  'quiz_session_answers.no_update',
  'student_responses.no_delete',
  'student_responses.no_update',
  'user_consents.user_consents_no_delete',
  'user_consents.user_consents_no_direct_insert',
  'user_consents.user_consents_no_update',
]

/** The rules whose roles include PUBLIC or `anon`. A line only goes away (#2304). */
const OPEN_ROLE_RULES = [
  ...ALWAYS_FALSE_RULES,
  'audit_events.audit_read_own',
  'easa_subjects.authenticated_read',
  'easa_subtopics.authenticated_read',
  'easa_topics.authenticated_read',
  'flagged_questions.flagged_questions_student_insert',
  'flagged_questions.flagged_questions_student_select',
  'flagged_questions.flagged_questions_student_update',
  'organizations.tenant_isolation',
  'question_banks.tenant_isolation',
  'question_comments.question_comments_delete_admin',
  'question_comments.question_comments_delete_own',
  'question_comments.question_comments_insert',
  'question_comments.question_comments_select',
  'questions.tenant_isolation',
  'quiz_session_answers.students_read_answers',
  'quiz_sessions.instructors_read_sessions',
  'quiz_sessions.students_select_sessions',
  'quiz_sessions.students_update_sessions',
  'student_responses.instructors_read_students',
  'student_responses.students_read_responses',
  'user_consents.user_consents_select_own',
  'users.users_select',
  'users.users_update_own',
]

/** A foreign table cannot turn row security on, so each one is reported. */
const ROW_SECURITY_OFF_SQL = `
SELECT format('%s is not %s', c.relname,
              concat_ws(' and not ', CASE WHEN NOT c.relrowsecurity THEN 'enabled' END,
                        CASE WHEN NOT c.relforcerowsecurity THEN 'forced' END))
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'f')
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity);`

const FOR_ALL_SQL = `
SELECT format('%s.%s', tablename, policyname) FROM pg_policies
WHERE schemaname = 'public' AND cmd = 'ALL';`

const ALWAYS_FALSE_SQL = `
SELECT format('%s.%s', tablename, policyname) FROM pg_policies
WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
  AND (qual = 'false' OR with_check = 'false');`

const OPEN_ROLE_SQL = `
SELECT format('%s.%s', tablename, policyname) FROM pg_policies
WHERE schemaname = 'public' AND roles && ARRAY['public', 'anon']::name[];`

/** A SELECT rule for PUBLIC covers every role. A SELECT rule with the literal `false` covers none. */
const WRITE_WITHOUT_READ_SQL = `
SELECT DISTINCT format('%s: %s for %s has no SELECT rule', w.tablename, w.cmd, r.role)
FROM pg_policies w CROSS JOIN unnest(w.roles) r(role)
WHERE w.schemaname = 'public' AND w.permissive = 'PERMISSIVE' AND w.cmd IN ('UPDATE', 'DELETE')
  AND coalesce(w.qual, '') <> 'false' AND coalesce(w.with_check, '') <> 'false'
  AND NOT EXISTS (
    SELECT FROM pg_policies s
    WHERE s.schemaname = w.schemaname AND s.tablename = w.tablename
      AND s.permissive = 'PERMISSIVE' AND s.cmd = 'SELECT'
      AND coalesce(s.qual, '') <> 'false'
      AND (r.role = ANY (s.roles) OR 'public' = ANY (s.roles))
  );`

const CALLS =
  '(auth\\.uid|auth\\.jwt|is_admin|private\\.is_active_user|private\\.live_exam_mode|private\\.accessible_subject_ids)'

/** Takes each wrapped call out of the stored text first. A call that is left is a bare call. */
const BARE_CALL_SQL = `
SELECT format('%s.%s.%s', schemaname, tablename, policyname) FROM pg_policies
WHERE regexp_replace(concat_ws(' ', qual, with_check),
                     '\\( SELECT ${CALLS}\\(\\) AS [a-z_]+\\)', '', 'g') ~ '${CALLS}\\(\\)';`

describe('catalogue lines', () => {
  it('are given when an earlier statement causes a notice', () => {
    expect(linesOf("DROP TABLE IF EXISTS public.zz_absent; SELECT 'line';")).toEqual(['line'])
  })
})

describe('row security of the tables in public', () => {
  it('is enabled and forced on every table', () => {
    expect(linesOf(ROW_SECURITY_OFF_SQL)).toEqual([])
  })

  it('is reported when a table, a partitioned table or a foreign table does not have it enabled and forced', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_rs_off (id int);
CREATE TABLE public.zz_rs_enabled (id int);
ALTER TABLE public.zz_rs_enabled ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.zz_rs_forced (id int);
ALTER TABLE public.zz_rs_forced FORCE ROW LEVEL SECURITY;
CREATE TABLE public.zz_rs_parted (id int) PARTITION BY LIST (id);
CREATE TABLE public.zz_rs_on (id int);
ALTER TABLE public.zz_rs_on ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zz_rs_on FORCE ROW LEVEL SECURITY;
CREATE FOREIGN DATA WRAPPER zz_rules_wrapper;
CREATE SERVER zz_rules_server FOREIGN DATA WRAPPER zz_rules_wrapper;
CREATE FOREIGN TABLE public.zz_rs_foreign (id int) SERVER zz_rules_server;
${ROW_SECURITY_OFF_SQL}`)

    expect(lines).toEqual([
      'zz_rs_enabled is not forced',
      'zz_rs_forced is not enabled',
      'zz_rs_foreign is not enabled and not forced',
      'zz_rs_off is not enabled and not forced',
      'zz_rs_parted is not enabled and not forced',
    ])
  })
})

describe('row rules for all commands', () => {
  it('do not exist in public', () => {
    expect(linesOf(FOR_ALL_SQL)).toEqual([])
  })

  it('are reported, with the FOR clause written or left out', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_all (id int);
CREATE POLICY zz_written ON public.zz_all FOR ALL TO authenticated USING (true);
CREATE POLICY zz_left_out ON public.zz_all TO authenticated USING (true);
CREATE POLICY zz_read ON public.zz_all FOR SELECT TO authenticated USING (true);
${FOR_ALL_SQL}`)

    expect(lines).toEqual(['zz_all.zz_left_out', 'zz_all.zz_written'])
  })
})

describe('permitting row rules that are always false', () => {
  it('are only the listed ones', () => {
    expect(listMismatches(linesOf(ALWAYS_FALSE_SQL), ALWAYS_FALSE_RULES)).toEqual([])
  })

  it('are reported when a new one appears or a listed one is gone', () => {
    const found = linesOf(`
CREATE TABLE public.zz_false (id int);
CREATE POLICY zz_using ON public.zz_false FOR DELETE TO authenticated USING (false);
CREATE POLICY zz_check ON public.zz_false FOR INSERT TO authenticated WITH CHECK (false);
CREATE POLICY zz_gate ON public.zz_false AS RESTRICTIVE FOR DELETE TO authenticated USING (false);
${ALWAYS_FALSE_SQL}`)

    expect(listMismatches(found, [...ALWAYS_FALSE_RULES, 'zz_false.zz_removed'])).toEqual([
      'not on the list: zz_false.zz_check',
      'not on the list: zz_false.zz_using',
      'on the list, but gone: zz_false.zz_removed',
    ])
  })
})

describe('row rules that reach a visitor', () => {
  it('are only the listed ones', () => {
    expect(listMismatches(linesOf(OPEN_ROLE_SQL), OPEN_ROLE_RULES)).toEqual([])
  })

  it('are reported when a new one appears or a listed one is gone', () => {
    const found = linesOf(`
CREATE TABLE public.zz_roles (id int);
CREATE POLICY zz_no_role ON public.zz_roles FOR SELECT USING (true);
CREATE POLICY zz_visitor ON public.zz_roles FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY zz_signed_in ON public.zz_roles FOR SELECT TO authenticated USING (true);
${OPEN_ROLE_SQL}`)

    expect(listMismatches(found, [...OPEN_ROLE_RULES, 'zz_roles.zz_removed'])).toEqual([
      'not on the list: zz_roles.zz_no_role',
      'not on the list: zz_roles.zz_visitor',
      'on the list, but gone: zz_roles.zz_removed',
    ])
  })
})

describe('update and delete rules', () => {
  it('have a permitting read rule beside them for each of their roles', () => {
    expect(linesOf(WRITE_WITHOUT_READ_SQL)).toEqual([])
  })

  it('are reported without a covering read rule, and a read rule for PUBLIC covers every role', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_covered (id int);
CREATE POLICY zz_read ON public.zz_covered FOR SELECT USING (true);
CREATE POLICY zz_write ON public.zz_covered FOR UPDATE TO authenticated USING (true);
CREATE TABLE public.zz_alone (id int);
CREATE POLICY zz_write ON public.zz_alone FOR UPDATE TO authenticated USING (true);
CREATE TABLE public.zz_other_role (id int);
CREATE POLICY zz_read ON public.zz_other_role FOR SELECT TO anon USING (true);
CREATE POLICY zz_write ON public.zz_other_role FOR DELETE TO authenticated USING (true);
CREATE TABLE public.zz_gate_only (id int);
CREATE POLICY zz_read ON public.zz_gate_only AS RESTRICTIVE FOR SELECT TO authenticated USING (true);
CREATE POLICY zz_write ON public.zz_gate_only FOR DELETE TO authenticated USING (true);
CREATE TABLE public.zz_false_read (id int);
CREATE POLICY zz_read ON public.zz_false_read FOR SELECT TO authenticated USING (false);
CREATE POLICY zz_write ON public.zz_false_read FOR UPDATE TO authenticated USING (true);
${WRITE_WITHOUT_READ_SQL}`)

    expect(lines).toEqual([
      'zz_alone: UPDATE for authenticated has no SELECT rule',
      'zz_false_read: UPDATE for authenticated has no SELECT rule',
      'zz_gate_only: DELETE for authenticated has no SELECT rule',
      'zz_other_role: DELETE for authenticated has no SELECT rule',
    ])
  })

  it('are not reported when they are always false or restrictive', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_false_using (id int);
CREATE POLICY zz_write ON public.zz_false_using FOR UPDATE TO authenticated USING (false);
CREATE TABLE public.zz_false_check (id int);
CREATE POLICY zz_write ON public.zz_false_check FOR UPDATE TO authenticated
  USING (true) WITH CHECK (false);
CREATE TABLE public.zz_restrictive (id int);
CREATE POLICY zz_write ON public.zz_restrictive AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (true);
${WRITE_WITHOUT_READ_SQL}`)

    expect(lines).toEqual([])
  })
})

describe('caller checks in row rules', () => {
  it('each run once for a statement, inside a sub-select', () => {
    expect(linesOf(BARE_CALL_SQL)).toEqual([])
  })

  it('are reported when a call is bare, also beside a wrapped call of the same function', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_calls (id uuid);
CREATE POLICY zz_wrapped ON public.zz_calls FOR SELECT TO authenticated USING (
  id = (select auth.uid()) AND (select auth.jwt()) IS NOT NULL AND (select is_admin())
  AND (select private.is_active_user()) AND (select private.live_exam_mode()) IS NULL
  AND id IN (select private.accessible_subject_ids()));
CREATE POLICY zz_mixed ON public.zz_calls FOR SELECT TO authenticated
  USING (id = (select auth.uid()) OR id = auth.uid());
CREATE POLICY zz_uid ON public.zz_calls FOR SELECT TO authenticated USING (id = auth.uid());
CREATE POLICY zz_jwt ON public.zz_calls FOR SELECT TO authenticated USING (auth.jwt() IS NOT NULL);
CREATE POLICY zz_admin ON public.zz_calls FOR INSERT TO authenticated WITH CHECK (is_admin());
CREATE POLICY zz_active ON public.zz_calls FOR SELECT TO authenticated USING (private.is_active_user());
CREATE POLICY zz_mode ON public.zz_calls FOR SELECT TO authenticated
  USING (private.live_exam_mode() IS NULL);
CREATE POLICY zz_subjects ON public.zz_calls FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM private.accessible_subject_ids() s(sid) WHERE s.sid = zz_calls.id));
CREATE TABLE private.zz_calls (id uuid);
CREATE POLICY zz_uid ON private.zz_calls FOR SELECT TO authenticated USING (id = auth.uid());
${BARE_CALL_SQL}`)

    expect(lines).toEqual([
      'private.zz_calls.zz_uid',
      'public.zz_calls.zz_active',
      'public.zz_calls.zz_admin',
      'public.zz_calls.zz_jwt',
      'public.zz_calls.zz_mixed',
      'public.zz_calls.zz_mode',
      'public.zz_calls.zz_subjects',
      'public.zz_calls.zz_uid',
    ])
  })
})

/** Casts to built-in types in a stored text, each with the parentheses that close after it. */
const CASTS = '(::[a-z ]+(\\(\\d+\\))?\\)*)*'

/**
 * Finds an `IS NULL` that follows the caller id, bare or in a sub-select. Only closing parentheses,
 * a column name and casts to built-in types may stand between them. So the test also finds an
 * enclosing expression that ends in the caller id.
 */
const NULL_CALLER_SQL = `
SELECT format('%s.%s.%s', schemaname, tablename, policyname) FROM pg_policies
WHERE concat_ws(' ', qual, with_check)
  ~ 'auth\\.uid\\(\\)\\)*${CASTS}( AS [^)]+\\)+${CASTS})? IS NULL';`

describe('row rules and a caller without an id', () => {
  it('never have an IS NULL that follows the caller id, bare or in a sub-select, with or without a cast', () => {
    expect(linesOf(NULL_CALLER_SQL)).toEqual([])
  })

  it('are reported for each null test of the caller id, and a test of another value or a not-null test is not', () => {
    const lines = linesOf(`
CREATE TABLE public.zz_null_caller (id uuid);
CREATE POLICY zz_bare ON public.zz_null_caller FOR SELECT TO authenticated
  USING (auth.uid() IS NULL OR id = (select auth.uid()));
CREATE POLICY zz_wrapped ON public.zz_null_caller FOR INSERT TO authenticated
  WITH CHECK ((select auth.uid()) IS NULL);
CREATE POLICY zz_bare_check ON public.zz_null_caller FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NULL);
CREATE POLICY zz_not_null ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL AND auth.uid() IS NOT NULL);
CREATE POLICY zz_other_name ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid() as caller) IS NULL);
CREATE POLICY zz_cast_wrapped ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid())::text IS NULL);
CREATE POLICY zz_cast_bare ON public.zz_null_caller FOR SELECT TO authenticated
  USING (auth.uid()::text IS NULL);
CREATE POLICY zz_cast_inside ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid()::text) IS NULL);
CREATE POLICY zz_cast_length ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid())::varchar(40) IS NULL);
CREATE POLICY zz_enclosing ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((id = (select auth.uid())) IS NULL);
CREATE POLICY zz_wrapped_not_null ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL);
CREATE POLICY zz_other_value ON public.zz_null_caller FOR SELECT TO authenticated
  USING ((select auth.uid()) = id AND id IS NULL);
CREATE TABLE public.zz_null_people (id uuid, deleted_at timestamptz);
CREATE POLICY zz_sub_query ON public.zz_null_caller FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.zz_null_people u
    WHERE u.id = (select auth.uid()) AND u.deleted_at IS NULL));
CREATE TABLE private.zz_null_caller (id uuid);
CREATE POLICY zz_bare ON private.zz_null_caller FOR SELECT TO authenticated
  USING (auth.uid() IS NULL);
${NULL_CALLER_SQL}`)

    expect(lines).toEqual([
      'private.zz_null_caller.zz_bare',
      'public.zz_null_caller.zz_bare',
      'public.zz_null_caller.zz_bare_check',
      'public.zz_null_caller.zz_cast_bare',
      'public.zz_null_caller.zz_cast_inside',
      'public.zz_null_caller.zz_cast_length',
      'public.zz_null_caller.zz_cast_wrapped',
      'public.zz_null_caller.zz_enclosing',
      'public.zz_null_caller.zz_other_name',
      'public.zz_null_caller.zz_wrapped',
    ])
  })
})
