import { describe, expect, it } from 'vitest'
import { psql } from './psql'

// #1397: every reader of a student's history either carries the live-exam closure or is exempt
// with a reason. A new reader fails here until it is closed or its exemption is read and justified.

const TABLE_COLUMNS = "'student_id','user_id','session_id','actor_id'"
const ANSWER_BODY =
  'quiz_session_progress|quiz_session_answers|student_responses|quiz_drafts|fsrs_cards|question_comments|correct_option_id|explanation_|selected_option|_answer_feedback'

const ANSWER_COLUMNS = "'explanation_text','correct_option_id'"

/** Tables and views that `authenticated` can SELECT and that name a student or session. */
const EXEMPT_TABLES: Record<string, string> = {
  course_enrolments: 'no answer data',
  student_group_members: 'no answer data',
  user_identity_changes: 'no answer data',
  user_consents: 'no answer data',
  exam_sitting_candidates: 'no answer data',
  exam_sitting_entries: 'no answer data',
  internal_exam_codes: 'no answer data',
  flagged_questions: 'question ids only',
  active_flagged_questions: 'question ids only',
  quiz_sessions: 'scores and question ids, read by the running exam',
  audit_events: 'counts and scores in metadata',
  counted_student_responses:
    'security_invoker view over the guarded student_responses (option asserted below)',
}

/** SECURITY DEFINER functions `authenticated` can execute whose body names answer data. */
const EXEMPT_FUNCTIONS: Record<string, string> = {
  check_quiz_answer:
    'own open practice session only; closed by the single-active-session invariant',
  check_non_mc_answer:
    'own open practice session only; closed by the single-active-session invariant',
  get_restored_feedback:
    'own open practice session only; closed by the single-active-session invariant',
  save_quiz_answer: 'returns no answers',
  save_quiz_position: 'returns no answers',
  complete_overdue_exam_session: 'returns no answers',
  get_daily_activity: 'returns no answers',
  list_my_internal_exam_history: 'returns no answers',
  get_admin_dashboard_kpis: 'staff gate',
  get_admin_dashboard_students: 'staff gate',
  get_admin_report_answer_keys: 'staff gate',
  get_admin_report_correct_options: 'staff gate',
  get_admin_weak_topics: 'staff gate',
  get_invigilation_report_answer_keys: 'staff gate',
  list_invigilation_report_answers: 'staff gate',
  list_invigilation_report_questions: 'staff gate',
  list_invigilation_roster: 'staff gate',
  end_finished_attempt_misconduct: 'staff gate',
  get_question_authoring_fields: 'staff gate',
}

function rows<T>(sql: string): T[] {
  const { out, err } = psql(`SELECT coalesce(json_agg(t), '[]'::json) FROM (${sql}) t;`)
  expect(err).toBe('')
  return JSON.parse(out) as T[]
}

describe('live-exam closure catalog', () => {
  const tables = rows<{ name: string; options: string[] | null; closed: boolean }>(`
    SELECT c.relname AS name, c.reloptions AS options,
      EXISTS (
        SELECT 1 FROM pg_policy p
        WHERE p.polrelid = c.oid AND p.polname LIKE '%\\_not\\_live\\_internal\\_exam'
          AND NOT p.polpermissive AND p.polcmd = 'r'
          AND pg_get_expr(p.polqual, p.polrelid) LIKE '%live_exam_mode%'
      ) AS closed
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r','v','m','p')
      AND has_any_column_privilege('authenticated', c.oid, 'SELECT')
      AND EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          AND a.attname IN (${TABLE_COLUMNS}, ${ANSWER_COLUMNS}))
    ORDER BY 1`)

  const functions = rows<{ name: string; closed: boolean }>(`
    SELECT p.proname AS name, p.prosrc ~ 'live_exam_mode' AS closed
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public','private') AND p.prokind = 'f' AND p.prosecdef
      AND p.prorettype <> 'trigger'::regtype
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND p.prosrc ~ '${ANSWER_BODY}'
    ORDER BY 1`)

  it('finds the catalog (non-vacuity)', () => {
    expect(tables.length).toBeGreaterThan(10)
    expect(functions.length).toBeGreaterThan(10)
  })

  it('derives the questions table and closes it for a live internal exam', () => {
    expect(tables.find((t) => t.name === 'questions')?.closed).toBe(true)
  })

  it('closes every student table or view that is not exempt', () => {
    const open = tables.filter((t) => !t.closed && !(t.name in EXEMPT_TABLES)).map((t) => t.name)
    expect(open).toEqual([])
  })

  it('has no exempt table that is gone or already closed', () => {
    const byName = new Map(tables.map((t) => [t.name, t]))
    const stale = Object.keys(EXEMPT_TABLES).filter((n) => !byName.has(n) || byName.get(n)?.closed)
    expect(stale).toEqual([])
  })

  it('keeps counted_student_responses a security_invoker view', () => {
    const view = tables.find((t) => t.name === 'counted_student_responses')
    expect(view?.options).toContain('security_invoker=true')
  })

  it('closes every answer-reading definer function that is not exempt', () => {
    const open = functions
      .filter((fn) => !fn.closed && !(fn.name in EXEMPT_FUNCTIONS))
      .map((fn) => fn.name)
    expect(open).toEqual([])
  })

  it('has no exempt function that is gone, no longer matches, or is already closed', () => {
    const byName = new Map(functions.map((fn) => [fn.name, fn]))
    const stale = Object.keys(EXEMPT_FUNCTIONS).filter(
      (n) => !byName.has(n) || byName.get(n)?.closed,
    )
    expect(stale).toEqual([])
  })

  it('gives every exemption a reason', () => {
    for (const reason of [...Object.values(EXEMPT_TABLES), ...Object.values(EXEMPT_FUNCTIONS)]) {
      expect(reason.length).toBeGreaterThan(0)
    }
  })
})
