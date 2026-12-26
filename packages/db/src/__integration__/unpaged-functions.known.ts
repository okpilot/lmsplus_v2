/**
 * The set-returning functions of `public` without an input argument `p_limit` (R-FN-08). Each stands
 * with the reason why its rows are bounded, or under `open`, where the function does not stop them.
 * A person reads the body for the reason. A reason can stand on a unique index of the table.
 */

/** The last query ends in this LIMIT. The test reads the number. */
export const FINAL_LIMIT: Record<string, number> = {
  list_attempt_notes: 500,
  list_my_active_internal_exam_codes: 100,
  list_my_internal_exam_history: 200,
  list_sitting_incidents: 500,
}

type Cap = { text: string; helper?: string }

/**
 * Another part of the function, or of the helper that it calls, stops the rows. The text is the cap in
 * the body, up to the first sign after the number. The number is the last one in the text.
 * `get_exam_sitting_issue_preview` also returns one row for each count, at most nine.
 */
export const CAP_INSIDE: Record<string, Cap> = {
  get_daily_activity: { text: 'p_days > 365 THEN' },
  get_exam_sitting_issue_preview: { text: 'LIMIT 200)' },
  get_exam_sitting_same_day_people: {
    helper: 'private.sitting_resolve_user_ids',
    text: 'cardinality(v_ids) > 500 THEN',
  },
  get_exam_sitting_subject_eligibility: { text: 'LIMIT 200)' },
  get_random_question_ids: { text: 'LEAST(GREATEST(COALESCE(p_count, 0), 0), 500)' },
  list_exam_sitting_removed_entries: { text: 'LIMIT 200 ) x' },
  list_invigilation_report_questions: { text: 'cardinality(p_question_ids) > 500 THEN' },
}

type Reason = 'one row' | 'by its input' | 'one exam session' | 'open'

/**
 * - `one row`: the result has at most one row.
 * - `by its input`: at most one row for each item that the caller sends, or for each question or part
 *   of one attempt. With a row for each part, one attempt can pass `max_rows`, so the caller reads
 *   page by page.
 * - `one exam session`: a row for each person or entry of one exam session. This is a judgement:
 *   `get_sitting_birth_dates` has no number, and `get_pending_removal_notices` stops at 200 rows but
 *   always gives the whole first person.
 * - `open`: the rows grow with the data, and the function does not stop them (#2293).
 */
export const WITHOUT_NUMBER: Record<Reason, string[]> = {
  'one row': [
    '_score_graded_session',
    '_vfr_rt_exam_part_scores',
    'add_exam_sitting_candidates',
    'add_exam_sitting_entries',
    'cancel_exam_sitting',
    'check_consent_status',
    'close_exam_sitting',
    'create_exam_sitting',
    'get_exam_sitting_group_add_counts',
    'get_exam_sitting_summary',
    'get_invigilation_report_session',
    'get_invigilation_sitting',
    'get_live_internal_exam',
    'get_question_authoring_fields',
    'get_student_streak',
    'issue_sitting_exam_codes',
    'remove_exam_sitting_candidates',
    'remove_exam_sitting_entries',
    'start_exam_sitting',
    'start_internal_exam_session',
    'update_exam_sitting',
    'void_internal_exam_code',
    'void_sitting_code',
  ],
  'by its input': [
    'get_admin_report_answer_keys',
    'get_admin_report_correct_options',
    'get_invigilation_report_answer_keys',
    'get_quiz_questions',
    'get_report_answer_keys',
    'get_report_correct_options',
    'get_report_explanations',
    'get_vfr_rt_exam_questions',
    'list_invigilation_report_answers',
  ],
  'one exam session': ['get_pending_removal_notices', 'get_sitting_birth_dates'],
  open: [
    '_filtered_question_pool',
    'get_daily_subjects',
    'get_discovery_counts',
    'get_filtered_question_counts',
    'get_own_voided_answers',
    'get_question_counts',
    'get_student_groups_with_counts',
    'get_student_last_practiced',
    'get_student_mastery_stats',
    'list_invigilation_report_extensions',
  ],
}
