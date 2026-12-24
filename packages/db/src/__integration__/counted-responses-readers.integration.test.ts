import { describe, expect, it } from 'vitest'
import { psql } from './psql'

/**
 * Keeps progress readers on public.counted_student_responses (#1778, 3.16f).
 * PENDING = readers still reading the table directly (none pending).
 */
const PENDING: string[] = []
/** Reads the table directly: voided rows on purpose, no `is_correct`. */
const VOIDED_ON_PURPOSE = ['get_own_voided_answers']
const COUNTED = [
  'end_finished_attempt_misconduct',
  '_filtered_question_pool',
  'get_admin_dashboard_kpis',
  'get_admin_dashboard_students',
  'get_admin_weak_topics',
  'get_daily_activity',
  'get_daily_subjects',
  'get_discovery_counts',
  'get_student_last_practiced',
  'get_student_mastery_stats',
  'get_student_streak',
]
const FSRS = [
  '_filtered_question_pool',
  '_grade_record_mc',
  'end_finished_attempt_misconduct',
  'get_discovery_counts',
]
const QSA = [
  '_grade_record_diagram_label',
  '_grade_record_dialog_fill',
  '_grade_record_mc',
  '_grade_record_ordering',
  '_grade_record_short_answer',
  '_grade_session_progress',
  '_score_graded_session',
  '_vfr_rt_exam_part_scores',
  'complete_overdue_exam_session',
  'finish_quiz_session',
  'get_admin_report_answer_keys',
  'get_admin_report_correct_options',
  'get_invigilation_report_answer_keys',
  'get_own_voided_answers',
  'get_report_answer_keys',
  'get_report_correct_options',
  'get_report_explanations',
  'get_vfr_rt_exam_results',
  'list_invigilation_report_answers',
  'list_invigilation_report_questions',
  'list_my_internal_exam_history',
]

function procNames(pattern: string): string[] {
  const sql = `
SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE p.prokind IN ('f','p') AND n.nspname IN ('public','private')
  AND NOT EXISTS (SELECT 1 FROM pg_depend d
                  WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  AND p.prosrc ${pattern}
ORDER BY 1;`
  const { out, err } = psql(sql)
  if (err) throw new Error(err)
  return out.split('\n').filter(Boolean)
}

function lines(sql: string): string[] {
  const { out, err } = psql(sql)
  if (err) throw new Error(err)
  return out.split('\n').filter(Boolean)
}

describe('counted_student_responses readers', () => {
  it('AC9: functions reading student_responses directly equal PENDING and VOIDED_ON_PURPOSE', () => {
    expect(procNames(`~* '\\m(from|join)\\s+(public\\.)?student_responses\\M'`)).toEqual(
      [...PENDING, ...VOIDED_ON_PURPOSE].sort(),
    )
  })

  it('AC9: functions reading counted_student_responses are exactly readers 1-11', () => {
    expect(procNames(`~ 'counted_student_responses'`)).toEqual([...COUNTED].sort())
  })

  it('functions touching fsrs_cards are the classified set', () => {
    expect(procNames(`~* '\\mfsrs_cards\\M'`)).toEqual([...FSRS].sort())
  })

  it('functions touching quiz_session_answers are the per-session set', () => {
    expect(procNames(`~* '\\mquiz_session_answers\\M'`)).toEqual([...QSA].sort())
  })

  it('the only public view over student_responses is counted_student_responses', () => {
    expect(
      lines(
        `SELECT viewname FROM pg_views WHERE schemaname='public' AND definition ~ 'student_responses' ORDER BY 1;`,
      ),
    ).toEqual(['counted_student_responses'])
  })

  it('the view is security_invoker and filters voided sessions', () => {
    expect(
      lines(
        `SELECT array_to_string(reloptions, ',') FROM pg_class WHERE oid = 'public.counted_student_responses'::regclass;`,
      ),
    ).toEqual(['security_invoker=true'])
    const def = lines(
      `SELECT definition FROM pg_views WHERE schemaname='public' AND viewname='counted_student_responses';`,
    ).join('\n')
    expect(def).toMatch(/voided_at IS NOT NULL/i)
  })

  it('the view columns equal student_responses columns in order', () => {
    const cols = (t: string) =>
      lines(
        `SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name='${t}' ORDER BY ordinal_position;`,
      )
    const table = cols('student_responses')
    expect(table.length).toBeGreaterThan(0)
    expect(cols('counted_student_responses')).toEqual(table)
  })
})
