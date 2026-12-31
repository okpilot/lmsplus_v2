/**
 * The error texts in use. The step "Type-check integration tests" of `.github/workflows/e2e.yml` fails
 * when a group has another text.
 */
type Refusal = {
  nobody: 'Not authenticated' | 'not authenticated' | 'not_authenticated'
  deactivated:
    | 'User not found'
    | 'admin_not_found'
    | 'forbidden'
    | 'not_admin'
    | 'not_staff'
    | 'user not found or inactive'
    | 'user_not_found_or_inactive'
}
type GuardGroup = { guards: string[]; refusal: Refusal | null; members: string[] }

/**
 * Each definer function of `public` and `private`, with the guards that its body calls and the
 * exact error text for a caller with no sign-in and for a deactivated caller.
 * A group is what the bodies do today. It is not the function family of R-FN-04: the reviewer decides
 * which siblings a new function has.
 * `refusal` is null when no client can run the function, or when it answers and does not raise
 * (`ANSWERS_FALSE` and `ANSWERS_NOTHING` in `definer-caller-refusal.integration.test.ts`).
 */
export const GUARD_GROUPS: GuardGroup[] = [
  {
    guards: ['public._lock_session_for_progress'],
    refusal: { nobody: 'not_authenticated', deactivated: 'user_not_found_or_inactive' },
    members: [
      'public.claim_quiz_session',
      'public.save_quiz_answer',
      'public.save_quiz_for_later',
      'public.save_quiz_position',
    ],
  },
  {
    guards: ['private.accessible_subject_ids'],
    refusal: { nobody: 'Not authenticated', deactivated: 'user not found or inactive' },
    members: ['public.start_quiz_session'],
  },
  {
    guards: ['private.accessible_subject_ids'],
    refusal: { nobody: 'not authenticated', deactivated: 'user not found or inactive' },
    members: ['public.start_exam_session'],
  },
  {
    guards: ['private.accessible_subject_ids'],
    refusal: { nobody: 'not_authenticated', deactivated: 'user_not_found_or_inactive' },
    members: ['public.start_vfr_rt_exam_session'],
  },
  {
    guards: ['private.invigilation_report_guard'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: [
      'public.get_invigilation_report_answer_keys',
      'public.get_invigilation_report_session',
      'public.list_invigilation_report_answers',
      'public.list_invigilation_report_extensions',
      'public.list_invigilation_report_questions',
    ],
  },
  {
    guards: ['private.is_active_user', 'private.live_exam_mode'],
    refusal: { nobody: 'Not authenticated', deactivated: 'user not found or inactive' },
    members: ['private.get_own_voided_answers'],
  },
  {
    guards: ['public.is_admin'],
    refusal: { nobody: 'Not authenticated', deactivated: 'forbidden' },
    members: ['public.get_admin_report_answer_keys', 'public.get_admin_report_correct_options'],
  },
  {
    guards: ['public.is_admin'],
    refusal: { nobody: 'not authenticated', deactivated: 'forbidden' },
    members: [
      'public.get_admin_dashboard_kpis',
      'public.get_admin_dashboard_students',
      'public.get_admin_weak_topics',
      'public.get_question_authoring_fields',
    ],
  },
  {
    guards: ['public.is_admin'],
    refusal: { nobody: 'not_authenticated', deactivated: 'admin_not_found' },
    members: ['public.soft_delete_syllabus_item'],
  },
  {
    guards: ['public.is_admin'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_admin' },
    members: [
      'private.set_user_identity',
      'public.add_student_group_members',
      'public.create_student_group',
      'public.delete_student_group',
      'public.get_student_groups_with_counts',
      'public.record_internal_exam_code_emailed',
      'public.record_login_instructions_sent',
      'public.remove_student_group_members',
      'public.set_user_enrolments',
      'public.update_student_group',
      'public.void_internal_exam_code',
    ],
  },
  {
    guards: ['private.live_exam_mode'],
    refusal: { nobody: 'Not authenticated', deactivated: 'user not found or inactive' },
    members: [
      'public.get_report_answer_keys',
      'public.get_report_correct_options',
      'public.get_report_explanations',
    ],
  },
  {
    guards: ['private.live_exam_mode'],
    refusal: { nobody: 'not_authenticated', deactivated: 'user not found or inactive' },
    members: ['public.get_live_internal_exam'],
  },
  {
    guards: ['private.live_exam_mode'],
    refusal: { nobody: 'not_authenticated', deactivated: 'user_not_found_or_inactive' },
    members: [
      'public.finish_quiz_session',
      'public.get_quiz_progress',
      'public.get_vfr_rt_exam_questions',
      'public.get_vfr_rt_exam_results',
    ],
  },
  {
    guards: ['private.accessible_subject_ids', 'private.live_exam_mode'],
    refusal: { nobody: 'Not authenticated', deactivated: 'user_not_found_or_inactive' },
    members: ['public.get_quiz_questions'],
  },
  {
    guards: ['private.accessible_subject_ids', 'private.live_exam_mode'],
    refusal: { nobody: 'not_authenticated', deactivated: 'user_not_found_or_inactive' },
    members: ['public.start_discovery'],
  },
  {
    guards: [],
    refusal: { nobody: 'Not authenticated', deactivated: 'User not found' },
    members: ['public.check_consent_status', 'public.record_consent', 'public.record_login'],
  },
  {
    guards: [],
    refusal: { nobody: 'Not authenticated', deactivated: 'user not found or inactive' },
    members: ['public.get_session_reports'],
  },
  {
    guards: [],
    refusal: { nobody: 'not authenticated', deactivated: 'user not found or inactive' },
    members: [
      'public.check_quiz_answer',
      'public.complete_overdue_exam_session',
      'public.get_daily_activity',
      'public.get_subject_scores',
      'public.record_auth_event',
      'public.upsert_exam_config',
    ],
  },
  {
    guards: [],
    refusal: null,
    members: [
      'private.end_sign_ins_on_status_change',
      'private.record_identity_change',
      'private.record_password_changed',
      'private.trg_exam_config_sitting_block',
      'public._grade_record_diagram_label',
      'public._grade_record_dialog_fill',
      'public._grade_record_mc',
      'public._grade_record_ordering',
      'public._grade_record_short_answer',
      'public._grade_session_progress',
      'public._lock_session_for_progress',
      'public._save_progress_row',
      'public._score_graded_session',
    ],
  },
  {
    guards: [],
    refusal: { nobody: 'not_authenticated', deactivated: 'user not found or inactive' },
    members: ['public.list_my_active_internal_exam_codes', 'public.list_my_internal_exam_history'],
  },
  {
    guards: [],
    refusal: { nobody: 'not_authenticated', deactivated: 'user_not_found_or_inactive' },
    members: [
      'public.check_non_mc_answer',
      'public.discard_saved_quiz',
      'public.get_restored_feedback',
      'public.resume_saved_quiz',
    ],
  },
  {
    guards: ['private.sitting_admin_guard'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_admin' },
    members: [
      'public.create_exam_sitting',
      'public.get_exam_sitting_group_add_counts',
      'public.get_exam_sitting_issue_preview',
      'public.get_exam_sitting_same_day_people',
      'public.get_exam_sitting_subject_eligibility',
      'public.get_exam_sitting_summary',
      'public.get_pending_removal_notices',
      'public.list_exam_sitting_people',
      'public.list_exam_sitting_removed_entries',
      'public.list_exam_sitting_roster',
      'public.list_exam_sittings',
      'public.record_exam_sitting_notice',
    ],
  },
  {
    guards: [
      'private.invigilated_attempt',
      'private.lock_open_sitting',
      'private.sitting_admin_guard',
    ],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_admin' },
    members: ['public.end_finished_attempt_misconduct'],
  },
  {
    guards: ['private.sitting_admin_guard', 'private.sitting_lock'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_admin' },
    members: [
      'public.add_exam_sitting_candidates',
      'public.add_exam_sitting_entries',
      'public.cancel_exam_sitting',
      'public.issue_sitting_exam_codes',
      'public.remove_exam_sitting_candidates',
      'public.remove_exam_sitting_entries',
      'public.update_exam_sitting',
      'public.void_sitting_code',
    ],
  },
  {
    guards: [
      'private.accessible_subject_ids',
      'private.sitting_pass_gate',
      'private.sitting_redeem_gate',
    ],
    refusal: { nobody: 'not_authenticated', deactivated: 'user not found or inactive' },
    members: ['public.start_internal_exam_session'],
  },
  {
    guards: ['private.sitting_staff_guard'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: ['public.list_my_invigilation_sittings'],
  },
  {
    guards: ['private.invigilated_attempt', 'private.sitting_staff_guard'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: ['public.list_attempt_notes'],
  },
  {
    guards: [
      'private.invigilated_attempt',
      'private.lock_open_sitting',
      'private.sitting_staff_guard',
    ],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: [
      'public.add_attempt_note',
      'public.delete_attempt_note',
      'public.edit_attempt_note',
      'public.end_internal_attempt',
      'public.extend_internal_attempt',
    ],
  },
  {
    guards: ['private.sitting_invigilator_check', 'private.sitting_staff_guard'],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: [
      'private.get_sitting_birth_dates',
      'public.get_invigilation_sitting',
      'public.list_invigilation_roster',
      'public.list_sitting_incidents',
    ],
  },
  {
    guards: [
      'private.lock_open_sitting',
      'private.sitting_invigilator_check',
      'private.sitting_staff_guard',
    ],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: [
      'public.add_sitting_incident',
      'public.delete_sitting_incident',
      'public.edit_sitting_incident',
    ],
  },
  {
    guards: [
      'private.sitting_invigilator_check',
      'private.sitting_lock',
      'private.sitting_staff_guard',
    ],
    refusal: { nobody: 'not_authenticated', deactivated: 'not_staff' },
    members: [
      'public.admit_sitting_entry',
      'public.close_exam_sitting',
      'public.start_exam_sitting',
    ],
  },
  {
    guards: [],
    refusal: null,
    members: [
      'private.accessible_subject_ids',
      'private.live_exam_mode',
      'private.sign_in_is_live',
      'public.is_admin',
    ],
  },
]

/** The guards that are definer functions. `GUARD_GROUPS` has their lines. */
export const DEFINER_GUARDS = [
  'private.accessible_subject_ids',
  'private.live_exam_mode',
  'public._lock_session_for_progress',
  'public.is_admin',
]

/** The guards with caller rights, each with the guards that its body calls. */
export const CALLER_RIGHTS_GUARDS: Record<string, string[]> = {
  'private.invigilated_attempt': ['private.sitting_invigilator_check'],
  'private.invigilation_report_guard': [
    'private.invigilated_attempt',
    'private.sitting_staff_guard',
  ],
  'private.is_active_user': [],
  'private.lock_open_sitting': [],
  'private.sitting_admin_guard': ['public.is_admin'],
  'private.sitting_invigilator_check': [],
  'private.sitting_lock': [],
  'private.sitting_pass_gate': [],
  'private.sitting_redeem_gate': [],
  'private.sitting_staff_guard': [],
}

/**
 * The trigger functions with caller rights that call a guard, each with the guards that its body
 * calls. A definer trigger function has its line in `GUARD_GROUPS`.
 */
export const TRIGGER_FUNCTIONS_WITH_GUARD: Record<string, string[]> = {
  'private.guard_user_identity': ['private.live_exam_mode'],
  'public.quiz_sessions_enforce_enrolment': ['private.accessible_subject_ids'],
}

/** Definer functions and guards in `sql`. The test cannot read their calls: the reviewer does. */
export const READ_BY_HAND = [
  'private.accessible_subject_ids',
  'private.is_active_user',
  'private.live_exam_mode',
  'private.sign_in_is_live',
  'public.is_admin',
]

/**
 * Helpers that a definer function or a trigger function reaches. They are not a guard, and they call
 * no guard.
 */
export const NOT_A_GUARD = [
  'private.add_sitting_entries_core',
  'private.check_declaration_version',
  'private.close_exam_sitting_core',
  'private.close_expired_sittings',
  'private.draw_exam_code',
  'private.insert_internal_exam_code',
  'private.prune_passed_entries',
  'private.resolve_sitting_students',
  'private.settle_overdue_internal_attempts',
  'private.sitting_resolve_user_ids',
  'private.void_unused_sitting_codes',
  'public._answer_feedback',
  'public._grade_record_diagram_label',
  'public._grade_record_dialog_fill',
  'public._grade_record_mc',
  'public._grade_record_ordering',
  'public._grade_record_short_answer',
  'public._grade_session_progress',
  'public._save_progress_row',
  'public._score_graded_session',
  'public._validate_progress_answer',
  'public.answer_matches',
  'public.complete_overdue_exam_session',
]

/** The same for helpers in `sql`. The test cannot read their calls: the reviewer does. */
export const NOT_A_GUARD_IN_SQL = [
  'private.overdue_internal_session',
  'private.pending_notice_rows',
  'private.session_deadline',
  'private.sitting_code_expiry',
  'private.sitting_day_end',
  'private.sitting_day_ended',
  'private.sitting_issue_plan',
  'private.sitting_live_counts',
  'private.sitting_pair_state',
  'private.sitting_running_count',
  'public._filtered_question_pool',
  'public._question_is_broken',
  'public._vfr_rt_exam_part_scores',
  'public.normalize_answer',
]
