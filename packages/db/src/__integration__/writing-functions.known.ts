/**
 * The functions of `public` that a signed-in user can run and that write, alone or through a helper
 * (R-ENTRY-03). The two lists have a different meaning:
 * - `CHANGES_DATA`: the change is the purpose of the function.
 * - `HOUSEKEEPING`: a read that also keeps stored state in step with time. A new name needs the
 *   approval of the product owner.
 */
export const CHANGES_DATA = [
  'public.add_attempt_note',
  'public.add_exam_sitting_candidates',
  'public.add_exam_sitting_entries',
  'public.add_sitting_incident',
  'public.add_student_group_members',
  'public.admit_sitting_entry',
  'public.cancel_exam_sitting',
  'public.check_non_mc_answer',
  'public.check_quiz_answer',
  'public.claim_quiz_session',
  'public.close_exam_sitting',
  'public.complete_overdue_exam_session',
  'public.create_exam_sitting',
  'public.create_student_group',
  'public.delete_attempt_note',
  'public.delete_sitting_incident',
  'public.delete_student_group',
  'public.discard_saved_quiz',
  'public.edit_attempt_note',
  'public.edit_sitting_incident',
  'public.end_finished_attempt_misconduct',
  'public.end_internal_attempt',
  'public.end_sign_ins',
  'public.extend_internal_attempt',
  'public.finish_quiz_session',
  'public.issue_sitting_exam_codes',
  'public.record_auth_event',
  'public.record_consent',
  'public.record_exam_sitting_notice',
  'public.record_internal_exam_code_emailed',
  'public.record_login',
  'public.record_login_instructions_sent',
  'public.remove_exam_sitting_candidates',
  'public.remove_exam_sitting_entries',
  'public.remove_student_group_members',
  'public.resume_saved_quiz',
  'public.save_quiz_answer',
  'public.save_quiz_for_later',
  'public.save_quiz_position',
  'public.set_user_enrolments',
  'public.set_user_identity',
  'public.soft_delete_syllabus_item',
  'public.start_discovery',
  'public.start_exam_session',
  'public.start_exam_sitting',
  'public.start_internal_exam_session',
  'public.start_practice_quiz',
  'public.start_quiz_session',
  'public.start_vfr_rt_exam_session',
  'public.update_exam_sitting',
  'public.update_student_group',
  'public.upsert_exam_config',
  'public.void_internal_exam_code',
  'public.void_sitting_code',
]

export const HOUSEKEEPING = [
  'public.get_exam_sitting_summary',
  'public.get_invigilation_sitting',
  'public.list_exam_sittings',
  'public.list_invigilation_roster',
  'public.list_my_active_internal_exam_codes',
  'public.list_my_invigilation_sittings',
]

/** The functions that write for the housekeeping reads. A new name is new housekeeping. */
export const HOUSEKEEPING_WRITERS = [
  'private.close_exam_sitting_core',
  'private.prune_passed_entries',
  'private.settle_overdue_internal_attempts',
  'private.void_unused_sitting_codes',
  'public._grade_record_diagram_label',
  'public._grade_record_dialog_fill',
  'public._grade_record_mc',
  'public._grade_record_ordering',
  'public._grade_record_short_answer',
  'public._grade_session_progress',
]

/**
 * For each function that the housekeeping reads reach, themselves included: the functions that it
 * calls directly and that write, themselves or through others. A new name is new housekeeping.
 */
export const HOUSEKEEPING_CALLS: Record<string, string[]> = {
  'private.close_exam_sitting_core': [
    'private.prune_passed_entries',
    'private.settle_overdue_internal_attempts',
    'private.void_unused_sitting_codes',
  ],
  'private.close_expired_sittings': ['private.close_exam_sitting_core'],
  'private.prune_passed_entries': ['private.void_unused_sitting_codes'],
  'private.settle_overdue_internal_attempts': ['public._grade_session_progress'],
  'public._grade_session_progress': [
    'public._grade_record_diagram_label',
    'public._grade_record_dialog_fill',
    'public._grade_record_mc',
    'public._grade_record_ordering',
    'public._grade_record_short_answer',
  ],
  'public.get_exam_sitting_summary': [
    'private.close_exam_sitting_core',
    'private.close_expired_sittings',
    'private.prune_passed_entries',
    'private.settle_overdue_internal_attempts',
  ],
  'public.get_invigilation_sitting': [
    'private.close_exam_sitting_core',
    'private.close_expired_sittings',
    'private.prune_passed_entries',
    'private.settle_overdue_internal_attempts',
  ],
  'public.list_exam_sittings': ['private.close_expired_sittings'],
  'public.list_invigilation_roster': [
    'private.close_exam_sitting_core',
    'private.close_expired_sittings',
    'private.prune_passed_entries',
  ],
  'public.list_my_active_internal_exam_codes': ['private.close_expired_sittings'],
  'public.list_my_invigilation_sittings': ['private.close_expired_sittings'],
}
