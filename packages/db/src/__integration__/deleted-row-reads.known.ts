/**
 * A letter is an entry of `docs/security.md` §15, the one list of purposes that may see deleted rows
 * (R-REC-07). The other reasons:
 * - `write-once`: the ids come from a write-once column, and §15 names the function.
 * - `caller rights`: a function that is no trigger function. The row rules of the caller run in it,
 *   and no definer function or trigger function reaches it. A call from an `sql` function is not read.
 *   The read rules of the table hide deleted rows, as far as `row-rules-live-rows.known.ts` sees it.
 * - `status`: only for `exam_sittings`. A cancelled exam session has its own status, and the query asks
 *   for other ones.
 * - `trigger`: a trigger function. The reviewer checks what it does with a deleted row.
 * - `view`: the reviewer checks what the view shows of a deleted row.
 * - `open`: no reason yet (#2292). No deleted row reaches a caller. The decision is a filter, or a
 *   reason in §15.
 */
type Reason =
  'write-once' | `(${string})` | 'caller rights' | 'status' | 'trigger' | 'view' | 'open'
export type ReadGroup = { reason: Reason; table: string; reads: Record<string, number> }

/** Each function or view that reads the table without hiding deleted rows, with the number of reads. */
export const READS_OF_DELETED: ReadGroup[] = [
  {
    reason: 'write-once',
    table: 'questions',
    reads: {
      'public._grade_session_progress': 1,
      'public._score_graded_session': 2,
      'public.check_non_mc_answer': 1,
      'public.check_quiz_answer': 1,
      'public.finish_quiz_session': 1,
      'public.get_admin_report_answer_keys': 4,
      'public.get_admin_report_correct_options': 1,
      'public.get_invigilation_report_answer_keys': 5,
      'public.get_report_answer_keys': 4,
      'public.get_report_correct_options': 1,
      'public.get_report_explanations': 1,
      'public.get_restored_feedback': 1,
      'public.get_vfr_rt_exam_questions': 1,
      'public.get_vfr_rt_exam_results': 2,
      'public.list_invigilation_report_questions': 1,
      'public.save_quiz_answer': 1,
    },
  },
  {
    reason: '(d)(i)',
    table: 'easa_subjects',
    reads: {
      'public.get_admin_dashboard_kpis': 1,
      'public.get_admin_weak_topics': 1,
      'public.get_quiz_questions': 1,
      'public.start_discovery': 1,
    },
  },
  {
    reason: '(d)(i)',
    table: 'easa_subtopics',
    reads: {
      'public.get_quiz_questions': 1,
      'public.start_discovery': 1,
    },
  },
  {
    reason: '(d)(i)',
    table: 'easa_topics',
    reads: {
      'public.get_admin_weak_topics': 1,
      'public.get_quiz_questions': 1,
      'public.start_discovery': 1,
    },
  },
  {
    reason: '(d)(ii)',
    table: 'easa_subjects',
    reads: {
      'public.get_invigilation_report_session': 1,
      'public.get_subject_scores': 1,
      'public.get_vfr_rt_exam_questions': 1,
      'public.list_exam_sitting_roster': 1,
      'public.list_invigilation_roster': 1,
      'public.list_my_active_internal_exam_codes': 1,
      'public.list_my_internal_exam_history': 1,
    },
  },
  {
    reason: '(d)(ii)',
    table: 'easa_subtopics',
    reads: {
      'public.get_vfr_rt_exam_questions': 1,
    },
  },
  {
    reason: '(d)(ii)',
    table: 'easa_topics',
    reads: {
      'public.get_vfr_rt_exam_questions': 1,
    },
  },
  {
    reason: '(d)(iii)',
    table: 'easa_subjects',
    reads: {
      'public.set_user_enrolments': 1,
    },
  },
  {
    reason: '(d)(iv)',
    table: 'easa_subjects',
    reads: {
      'private.accessible_subject_ids': 1,
    },
  },
  {
    reason: '(e)',
    table: 'users',
    reads: {
      'public.get_student_groups_with_counts': 1,
    },
  },
  {
    reason: '(f)',
    table: 'users',
    reads: {
      'private.close_exam_sitting_core': 2,
      'private.get_sitting_birth_dates': 1,
      'private.resolve_sitting_students': 1,
      'private.settle_overdue_internal_attempts': 1,
      'private.sitting_issue_plan': 1,
      'private.sitting_pair_state': 1,
      'public.get_exam_sitting_group_add_counts': 1,
      'public.get_exam_sitting_issue_preview': 1,
      'public.get_exam_sitting_same_day_people': 1,
      'public.get_exam_sitting_summary': 1,
      'public.get_invigilation_report_session': 1,
      'public.get_invigilation_sitting': 2,
      'public.list_attempt_notes': 2,
      'public.list_exam_sitting_people': 1,
      'public.list_exam_sitting_removed_entries': 1,
      'public.list_exam_sitting_roster': 1,
      'public.list_exam_sittings': 1,
      'public.list_invigilation_report_extensions': 1,
      'public.list_invigilation_roster': 2,
      'public.list_my_invigilation_sittings': 1,
      'public.list_sitting_incidents': 2,
    },
  },
  {
    reason: '(g)',
    table: 'exam_sittings',
    reads: {
      'private.close_exam_sitting_core': 1,
      'private.prune_passed_entries': 2,
      'private.settle_overdue_internal_attempts': 1,
      'public.get_exam_sitting_summary': 3,
      'public.get_pending_removal_notices': 1,
      'public.list_exam_sitting_removed_entries': 1,
      'public.list_exam_sitting_roster': 1,
      'public.list_exam_sittings': 1,
      'public.record_exam_sitting_notice': 2,
    },
  },
  {
    reason: '(h)',
    table: 'exam_attempt_notes',
    reads: {
      'public.delete_attempt_note': 2,
      'public.edit_attempt_note': 2,
    },
  },
  {
    reason: '(h)',
    table: 'exam_sitting_incidents',
    reads: {
      'public.delete_sitting_incident': 2,
      'public.edit_sitting_incident': 2,
    },
  },
  {
    reason: '(l)',
    table: 'quiz_sessions',
    reads: {
      'public.resume_saved_quiz': 1,
      'public.save_quiz_for_later': 1,
    },
  },
  {
    reason: '(l), (n)',
    table: 'quiz_sessions',
    reads: {
      'public._lock_session_for_progress': 1,
      'public.finish_quiz_session': 1,
      'public.get_quiz_progress': 1,
    },
  },
  {
    reason: 'caller rights',
    table: 'questions',
    reads: {
      'public.get_daily_subjects': 1,
      'public.get_student_last_practiced': 1,
      'public.get_student_mastery_stats': 2,
      'public.start_practice_quiz': 1,
    },
  },
  {
    reason: 'status',
    table: 'exam_sittings',
    reads: {
      'private.close_expired_sittings': 1,
      'private.trg_exam_config_sitting_block': 1,
    },
  },
  {
    reason: 'trigger',
    table: 'easa_subtopics',
    reads: {
      'public.questions_require_subtopic': 1,
    },
  },
  {
    reason: 'trigger',
    table: 'questions',
    reads: {
      'public.enforce_answer_blank_index_shape': 1,
      'public.quiz_sessions_enforce_enrolment': 1,
    },
  },
  {
    reason: 'trigger',
    table: 'users',
    reads: {
      'private.record_password_changed': 1,
    },
  },
  {
    reason: 'view',
    table: 'quiz_sessions',
    reads: {
      'public.counted_student_responses': 1,
    },
  },
  {
    reason: 'open',
    table: 'easa_subjects',
    reads: {
      'private.sitting_issue_plan': 1,
      'private.sitting_pair_state': 1,
    },
  },
  {
    reason: 'open',
    table: 'exam_sitting_entries',
    reads: {
      'private.close_exam_sitting_core': 1,
      'private.void_unused_sitting_codes': 1,
      'public.cancel_exam_sitting': 2,
      'public.remove_exam_sitting_candidates': 1,
    },
  },
  {
    reason: 'open',
    table: 'questions',
    reads: {
      'public._vfr_rt_exam_part_scores': 1,
      'public.set_user_enrolments': 1,
    },
  },
  {
    reason: 'open',
    table: 'quiz_sessions',
    reads: {
      'public._grade_session_progress': 1,
      'public.end_finished_attempt_misconduct': 1,
      'public.set_user_enrolments': 1,
      'public.soft_delete_syllabus_item': 2,
    },
  },
]

/** The functions that build SQL at run time. The reviewer reads their queries. */
export const BUILDS_SQL = ['public.get_admin_dashboard_students', 'public.get_session_reports']
