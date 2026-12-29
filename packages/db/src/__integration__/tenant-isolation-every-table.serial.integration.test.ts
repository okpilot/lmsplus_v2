/**
 * No caller of organisation B reads, updates or deletes a row of organisation A by its key, in any
 * table of `public` that has an organisation (#2040). The tables come from the catalogue, so a new
 * table needs a row of A here.
 *
 * Not shown:
 * - UPDATE and DELETE with a WHERE also need the read rule, so a wide write rule behind a tight read
 *   rule gives no line. `row-rules.known.ts` pins the write rules.
 * - INSERT into organisation A, and an own row of B that is moved into A
 *   (`attempt-columns-catalog.integration.test.ts` pins the frozen columns of the attempts).
 * - A rule that is too wide only for deleted rows.
 * - Views and database functions.
 */
import { describe, expect, it } from 'vitest'
import { linesOfEach, quoted } from './catalog-lines'

const id = (n: number) => `'20400000-0000-4000-8000-${String(n).padStart(12, '0')}'`

const ORG_A = id(1)
const ORG_B = id(2)
const STUDENT_A = id(11)
const INSTRUCTOR_A = id(12)
const ADMIN_A = id(13)
const STUDENT_B = id(21)
const INSTRUCTOR_B = id(22)
const ADMIN_B = id(23)

const PEOPLE = [
  { id: STUDENT_A, org: 'A', orgId: ORG_A, role: 'student' },
  { id: INSTRUCTOR_A, org: 'A', orgId: ORG_A, role: 'instructor' },
  { id: ADMIN_A, org: 'A', orgId: ORG_A, role: 'admin' },
  { id: STUDENT_B, org: 'B', orgId: ORG_B, role: 'student' },
  { id: INSTRUCTOR_B, org: 'B', orgId: ORG_B, role: 'instructor' },
  { id: ADMIN_B, org: 'B', orgId: ORG_B, role: 'admin' },
]

/** These tables have no organisation. Who may change them is #2033. */
const SHARED_TABLES = ['courses', 'easa_subjects', 'easa_topics', 'easa_subtopics']

const COURSE = id(101)
const SUBJECT = id(102)
const TOPIC = id(103)
const SUBTOPIC = id(104)
const BANK = id(201)
const QUESTION = id(202)
const SESSION = id(203)
const CONFIG = id(204)
const SITTING = id(205)
const GROUP = id(206)

type TableRow = {
  table: string
  /** The WHERE that names the row of organisation A by its primary key. */
  key: string
  columns: string
  values: string
}

const byId = (table: string, rowId: string, columns: string, values: string): TableRow => ({
  table,
  key: `id = ${rowId}`,
  columns: `id, ${columns}`,
  values: `${rowId}, ${values}`,
})

/** One live row of organisation A for each table, in the order of the links between them. */
const ROWS_OF_A: [TableRow, TableRow, ...TableRow[]] = [
  byId('organizations', ORG_A, 'name, slug', `'Isolation A', 'isolation-2040-a'`),
  byId(
    'users',
    STUDENT_A,
    'organization_id, email, role',
    `${ORG_A}, 'a.student@isolation-2040.local', 'student'`,
  ),
  byId(
    'course_enrolments',
    id(301),
    'organization_id, user_id, course_id',
    `${ORG_A}, ${STUDENT_A}, ${COURSE}`,
  ),
  byId('question_banks', BANK, 'organization_id, name, created_by', `${ORG_A}, 'Bank', ${ADMIN_A}`),
  byId(
    'questions',
    QUESTION,
    `organization_id, bank_id, subject_id, topic_id, subtopic_id, question_text, options,
     explanation_text, difficulty, status, created_by, correct_option_id`,
    `${ORG_A}, ${BANK}, ${SUBJECT}, ${TOPIC}, ${SUBTOPIC}, 'Question',
     '[{"id":"a","text":"A"},{"id":"b","text":"B"},{"id":"c","text":"C"},{"id":"d","text":"D"}]',
     'Explanation', 'easy', 'active', ${ADMIN_A}, 'a'`,
  ),
  byId(
    'quiz_sessions',
    SESSION,
    'organization_id, student_id, mode, subject_id',
    `${ORG_A}, ${STUDENT_A}, 'quick_quiz', ${SUBJECT}`,
  ),
  byId(
    'quiz_session_answers',
    id(302),
    'session_id, question_id, selected_option_id, is_correct, response_time_ms',
    `${SESSION}, ${QUESTION}, 'a', true, 1000`,
  ),
  {
    table: 'quiz_session_progress',
    key: `session_id = ${SESSION} AND question_id = ${QUESTION}`,
    columns: 'session_id, question_id, student_id',
    values: `${SESSION}, ${QUESTION}, ${STUDENT_A}`,
  },
  byId(
    'student_responses',
    id(303),
    `organization_id, student_id, question_id, session_id, selected_option_id, is_correct,
     response_time_ms`,
    `${ORG_A}, ${STUDENT_A}, ${QUESTION}, ${SESSION}, 'a', true, 1000`,
  ),
  byId('fsrs_cards', id(304), 'student_id, question_id', `${STUDENT_A}, ${QUESTION}`),
  {
    table: 'flagged_questions',
    key: `student_id = ${STUDENT_A} AND question_id = ${QUESTION}`,
    columns: 'student_id, question_id',
    values: `${STUDENT_A}, ${QUESTION}`,
  },
  byId(
    'question_comments',
    id(305),
    'question_id, user_id, body',
    `${QUESTION}, ${STUDENT_A}, 'x'`,
  ),
  byId(
    'quiz_drafts',
    id(306),
    'student_id, organization_id, session_config, question_ids',
    `${STUDENT_A}, ${ORG_A}, '{}', ARRAY[${QUESTION}]::uuid[]`,
  ),
  byId(
    'audit_events',
    id(307),
    'organization_id, actor_id, actor_role, event_type, resource_type',
    `${ORG_A}, ${STUDENT_A}, 'student', 'isolation.test', 'user'`,
  ),
  byId(
    'user_consents',
    id(308),
    'user_id, document_type, document_version, accepted',
    `${STUDENT_A}, 'terms_of_service', 'v1', true`,
  ),
  byId(
    'user_identity_changes',
    id(309),
    'organization_id, user_id, changed_by, field, new_value',
    `${ORG_A}, ${STUDENT_A}, ${ADMIN_A}, 'full_name', 'Name'`,
  ),
  byId(
    'exam_configs',
    CONFIG,
    'organization_id, subject_id, enabled, total_questions, time_limit_seconds, pass_mark',
    `${ORG_A}, ${SUBJECT}, true, 1, 600, 75`,
  ),
  byId(
    'exam_config_distributions',
    id(310),
    'exam_config_id, topic_id, subtopic_id, question_count',
    `${CONFIG}, ${TOPIC}, ${SUBTOPIC}, 1`,
  ),
  byId(
    'exam_sittings',
    SITTING,
    'organization_id, scheduled_at, mode, invigilator_id, created_by',
    `${ORG_A}, now() + interval '1 day', 'remote', ${INSTRUCTOR_A}, ${ADMIN_A}`,
  ),
  byId(
    'exam_sitting_candidates',
    id(311),
    'organization_id, sitting_id, user_id',
    `${ORG_A}, ${SITTING}, ${STUDENT_A}`,
  ),
  byId(
    'exam_sitting_entries',
    id(312),
    'organization_id, sitting_id, user_id, subject_id',
    `${ORG_A}, ${SITTING}, ${STUDENT_A}, ${SUBJECT}`,
  ),
  byId(
    'exam_sitting_incidents',
    id(313),
    'organization_id, sitting_id, category, incident_text, author_id',
    `${ORG_A}, ${SITTING}, 'other', 'x', ${INSTRUCTOR_A}`,
  ),
  byId(
    'internal_exam_codes',
    id(314),
    'organization_id, code, subject_id, student_id, issued_by, expires_at',
    `${ORG_A}, 'ISOLATION-2040', ${SUBJECT}, ${STUDENT_A}, ${ADMIN_A}, now() + interval '1 day'`,
  ),
  byId(
    'exam_attempt_notes',
    id(315),
    'organization_id, session_id, student_id, author_id, note',
    `${ORG_A}, ${SESSION}, ${STUDENT_A}, ${INSTRUCTOR_A}, 'x'`,
  ),
  byId(
    'student_groups',
    GROUP,
    'organization_id, name, created_by',
    `${ORG_A}, 'Group', ${ADMIN_A}`,
  ),
  byId(
    'student_group_members',
    id(316),
    'organization_id, group_id, user_id',
    `${ORG_A}, ${GROUP}, ${STUDENT_A}`,
  ),
]

const insert = ({ table, columns, values }: TableRow) =>
  `INSERT INTO public.${table} (${columns}) VALUES (${values});`

const otherUsers = PEOPLE.filter((person) => person.id !== STUDENT_A)
  .map((p) => `(${p.id}, ${p.orgId}, '${p.role}.${p.org}@isolation-2040.local', '${p.role}')`)
  .join(', ')

const [organisationA, studentA, ...restOfA] = ROWS_OF_A

/** The student of B has the course of A's subject too, so only the organisation can hide a row. */
const FIXTURE = `
INSERT INTO auth.users (id, email)
  SELECT v.id::uuid, v.id || '@isolation-2040.local'
  FROM (VALUES ${PEOPLE.map((p) => `(${p.id})`).join(', ')}) v(id);
INSERT INTO public.courses (id, code, name, short, sort_order)
  VALUES (${COURSE}, 'ISOLATION_2040', 'Isolation', 'ISO', 2040);
INSERT INTO public.easa_subjects (id, course_id, code, name, short, sort_order)
  VALUES (${SUBJECT}, ${COURSE}, 'ISO-2040', 'Isolation', 'ISO', 2040);
INSERT INTO public.easa_topics (id, subject_id, code, name, sort_order)
  VALUES (${TOPIC}, ${SUBJECT}, 'ISO-2040-01', 'Isolation', 1);
INSERT INTO public.easa_subtopics (id, topic_id, code, name, sort_order)
  VALUES (${SUBTOPIC}, ${TOPIC}, 'ISO-2040-01-01', 'Isolation', 1);
${insert(organisationA)}
INSERT INTO public.organizations (id, name, slug)
  VALUES (${ORG_B}, 'Isolation B', 'isolation-2040-b');
${insert(studentA)}
INSERT INTO public.users (id, organization_id, email, role) VALUES ${otherUsers};
INSERT INTO public.course_enrolments (organization_id, user_id, course_id)
  VALUES (${ORG_B}, ${STUDENT_B}, ${COURSE});
${restOfA.map(insert).join('\n')}
CREATE TEMP TABLE ti_rows (table_name text, a_row text) ON COMMIT DROP;
INSERT INTO ti_rows VALUES ${ROWS_OF_A.map((r) => `(${quoted(r.table)}, ${quoted(r.key)})`).join(', ')};
CREATE TEMP TABLE ti_people (id uuid, org text, role text) ON COMMIT DROP;
INSERT INTO ti_people VALUES ${PEOPLE.map((p) => `(${p.id}, '${p.org}', '${p.role}')`).join(', ')};
CREATE TEMP TABLE ti_faults (line text) ON COMMIT DROP;
CREATE TEMP TABLE ti_unread (line text) ON COMMIT DROP;
CREATE TEMP TABLE ti_own (line text) ON COMMIT DROP;`

/**
 * Each attempt runs in its own block, which ends with an error of its own (TI000). So a write that
 * succeeds is taken back, and the role goes back too. The rights come from the catalogue, so a wrong
 * statement cannot look like a refusal.
 */
const PROBE = `
DO $probe$
DECLARE
  t record; c record; command text; statement text; key_list text; key_read boolean;
  any_read boolean; update_column text; may_delete boolean; may_be_denied boolean;
  a_rows bigint; touched bigint; failure text; failure_code text; found_by_a boolean;
BEGIN
  FOR t IN
    SELECT k.oid, k.relname::text AS name, r.a_row
    FROM pg_class k LEFT JOIN ti_rows r ON r.table_name = k.relname
    WHERE k.relnamespace = 'public'::regnamespace AND k.relkind IN ('r', 'p')
      AND k.relname NOT IN (${SHARED_TABLES.map(quoted).join(', ')})
    ORDER BY k.relname
  LOOP
    a_rows := 0;
    IF t.a_row IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE %s', t.name, t.a_row) INTO a_rows;
    END IF;
    IF a_rows <> 1 THEN
      INSERT INTO ti_faults VALUES (t.name || ': no row of organisation A');
      CONTINUE;
    END IF;

    SELECT string_agg(quote_ident(a.attname), ', '),
           bool_and(has_column_privilege('authenticated', t.oid, a.attnum, 'SELECT'))
      INTO key_list, key_read
      FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
      WHERE i.indrelid = t.oid AND i.indisprimary;
    any_read := has_any_column_privilege('authenticated', t.oid, 'SELECT');
    update_column := (
      SELECT quote_ident(a.attname) FROM pg_attribute a
      WHERE a.attrelid = t.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
        AND has_column_privilege('authenticated', t.oid, a.attnum, 'UPDATE')
        AND has_column_privilege('authenticated', t.oid, a.attnum, 'SELECT')
      ORDER BY a.attnum LIMIT 1);
    may_delete := has_table_privilege('authenticated', t.oid, 'DELETE');
    found_by_a := false;

    FOR c IN SELECT * FROM ti_people ORDER BY org, role LOOP
      FOREACH command IN ARRAY
        CASE WHEN c.org = 'A' THEN ARRAY['SELECT'] ELSE ARRAY['SELECT', 'UPDATE', 'DELETE'] END
      LOOP
        statement := CASE command
          WHEN 'SELECT' THEN format('SELECT %s FROM public.%I WHERE %s', key_list, t.name, t.a_row)
          WHEN 'UPDATE' THEN format('UPDATE public.%I SET %2$s = %2$s WHERE %3$s',
            t.name, coalesce(update_column, split_part(key_list, ', ', 1)), t.a_row)
          ELSE format('DELETE FROM public.%I WHERE %s', t.name, t.a_row)
        END;
        may_be_denied := CASE command
          WHEN 'SELECT' THEN NOT any_read
          WHEN 'UPDATE' THEN NOT has_any_column_privilege('authenticated', t.oid, 'UPDATE')
          ELSE NOT may_delete
        END;
        touched := 0; failure := NULL; failure_code := NULL;
        BEGIN
          PERFORM set_config('request.jwt.claims',
            json_build_object('sub', c.id, 'role', 'authenticated')::text, true);
          SET LOCAL ROLE authenticated;
          EXECUTE statement;
          GET DIAGNOSTICS touched = ROW_COUNT;
          RAISE EXCEPTION USING ERRCODE = 'TI000';
        EXCEPTION WHEN OTHERS THEN
          IF SQLSTATE <> 'TI000' THEN
            failure_code := SQLSTATE;
            failure := SQLSTATE || ' ' || SQLERRM;
          END IF;
        END;

        IF c.org = 'A' THEN
          found_by_a := found_by_a OR touched = 1;
        ELSIF (failure IS NULL AND touched > 0)
           OR (failure IS NOT NULL AND NOT (failure_code = '42501' AND may_be_denied)) THEN
          INSERT INTO ti_faults VALUES (format('%s B %s %s: %s',
            t.name, c.role, command, coalesce(failure, touched || ' row')));
        END IF;
      END LOOP;
    END LOOP;

    IF NOT found_by_a THEN
      INSERT INTO ti_unread VALUES (t.name || CASE WHEN key_read
        THEN ': no caller of organisation A finds the row'
        ELSE ': the role may not read the key' END);
    END IF;
  END LOOP;

  FOR c IN SELECT * FROM ti_people WHERE org = 'B' ORDER BY role LOOP
    BEGIN
      PERFORM set_config('request.jwt.claims',
        json_build_object('sub', c.id, 'role', 'authenticated')::text, true);
      SET LOCAL ROLE authenticated;
      SELECT count(*) INTO touched FROM public.users WHERE id = c.id;
      RAISE EXCEPTION USING ERRCODE = 'TI000';
    EXCEPTION WHEN SQLSTATE 'TI000' THEN NULL;
    END;
    INSERT INTO ti_own VALUES (format('B %s finds %s own users row', c.role, touched));
  END LOOP;
END
$probe$;`

/** Runs every attempt after the changes, in one transaction that is taken back. */
function isolationAfter(...changes: string[]) {
  const [faults, unread, ownRows] = linesOfEach(
    `${FIXTURE}\n${changes.join('\n')}\n${PROBE}\nSELECT line FROM ti_faults;`,
    'SELECT line FROM ti_unread;',
    'SELECT line FROM ti_own;',
  )
  return { faults, unread, ownRows }
}

describe('isolation between organisations, over every table', () => {
  it('lets no caller of one organisation read, change or delete a row of another by its key', () => {
    expect(isolationAfter().faults).toEqual([])
  })

  it('tries rows that their own organisation can read, with callers who can read their own', () => {
    const { unread, ownRows } = isolationAfter()

    // The rows of these tables are reached through functions only.
    expect(unread).toEqual([
      'exam_attempt_notes: the role may not read the key',
      'exam_sitting_incidents: the role may not read the key',
    ])
    expect(ownRows).toEqual([
      'B admin finds 1 own users row',
      'B instructor finds 1 own users row',
      'B student finds 1 own users row',
    ])
  })

  it('names a new table that has no row to protect', () => {
    const { faults } = isolationAfter(
      'CREATE TABLE public.isolation_new_table (id uuid PRIMARY KEY);',
    )

    expect(faults).toEqual(['isolation_new_table: no row of organisation A'])
  })

  it('reports each command that a rule which is too wide lets through', () => {
    const { faults } = isolationAfter(`
      CREATE POLICY isolation_wide_read ON public.quiz_drafts
        FOR SELECT TO authenticated USING (true);
      CREATE POLICY isolation_wide_update ON public.quiz_drafts
        FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
      CREATE POLICY isolation_wide_delete ON public.quiz_drafts
        FOR DELETE TO authenticated USING (true);
      GRANT UPDATE ON public.quiz_drafts TO authenticated;`)

    expect(faults).toEqual([
      'quiz_drafts B admin DELETE: 1 row',
      'quiz_drafts B admin SELECT: 1 row',
      'quiz_drafts B admin UPDATE: 1 row',
      'quiz_drafts B instructor DELETE: 1 row',
      'quiz_drafts B instructor SELECT: 1 row',
      'quiz_drafts B instructor UPDATE: 1 row',
      'quiz_drafts B student DELETE: 1 row',
      'quiz_drafts B student SELECT: 1 row',
      'quiz_drafts B student UPDATE: 1 row',
    ])
  })

  it('reports a write that a rule reaches, also when the database then refuses it', () => {
    const { faults } = isolationAfter(`
      CREATE POLICY isolation_wide_read ON public.quiz_drafts
        FOR SELECT TO authenticated USING (true);
      CREATE POLICY isolation_wide_reach ON public.quiz_drafts
        FOR UPDATE TO authenticated USING (true) WITH CHECK (false);
      GRANT UPDATE ON public.quiz_drafts TO authenticated;`)

    const refused = '42501 new row violates row-level security policy for table "quiz_drafts"'
    expect(faults).toEqual([
      'quiz_drafts B admin SELECT: 1 row',
      `quiz_drafts B admin UPDATE: ${refused}`,
      'quiz_drafts B instructor SELECT: 1 row',
      `quiz_drafts B instructor UPDATE: ${refused}`,
      'quiz_drafts B student SELECT: 1 row',
      `quiz_drafts B student UPDATE: ${refused}`,
    ])
  })
})
