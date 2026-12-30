/**
 * What a client role can read or run in the database, and why it is safe while a student has a
 * running supervised exam (R-ASSESS-05). The reviewer compares each new line with the rule. An item
 * that gives question content or answer data to that student does not go on a list: it is a fault.
 */

/** A reason, and the functions that it is true for. */
type ByReason = Record<string, string[]>

/** Each has a restrictive read rule that closes it. */
export const CLOSED_RELATIONS = [
  'fsrs_cards',
  'question_comments',
  'questions',
  'quiz_drafts',
  'quiz_session_answers',
  'quiz_session_progress',
  'student_responses',
]

/**
 * The relations that stay open, with the columns that a client role can read. A view has the rights
 * of the caller: `client-rights-catalog` checks it.
 */
export const OPEN_RELATIONS: Record<string, { reason: string; columns: string }> = {
  active_flagged_questions: {
    reason: "caller's rights: the rows of flagged_questions",
    columns: 'deleted_at, flagged_at, question_id, student_id',
  },
  audit_events: {
    reason: 'own events, with scores and counts of own attempts; no question and no answer',
    columns:
      'actor_id, actor_role, created_at, event_type, id, ip_address, metadata, organization_id, resource_id, resource_type',
  },
  counted_student_responses: {
    reason: "caller's rights: the rows of student_responses, which is closed",
    columns:
      'blank_index, created_at, id, is_correct, organization_id, question_id, response_text, response_time_ms, selected_option_id, session_id, student_id',
  },
  course_enrolments: {
    reason: 'own courses',
    columns:
      'course_id, deleted_at, deleted_by, enrolled_at, enrolled_by, id, organization_id, user_id',
  },
  courses: {
    reason: 'names of courses',
    columns: 'code, created_at, id, name, short, sort_order',
  },
  easa_subjects: {
    reason: 'names of subjects',
    columns: 'code, course_id, deleted_at, deleted_by, id, name, short, sort_order',
  },
  easa_subtopics: {
    reason: 'names of subtopics',
    columns: 'code, deleted_at, deleted_by, id, name, sort_order, topic_id',
  },
  easa_topics: {
    reason: 'names of topics',
    columns: 'code, deleted_at, deleted_by, id, name, sort_order, subject_id',
  },
  exam_config_distributions: {
    reason: 'question counts for each topic, and only admins read rows',
    columns: 'exam_config_id, id, question_count, subtopic_id, topic_id',
  },
  exam_configs: {
    reason: 'limits, pass mark and topic codes of the exams',
    columns:
      'created_at, deleted_at, enabled, id, organization_id, parts_config, pass_mark, subject_id, time_limit_seconds, total_questions, updated_at',
  },
  exam_sitting_candidates: {
    reason: 'own places in exam sessions',
    columns: 'added_at, deleted_at, id, organization_id, sitting_id, user_id',
  },
  exam_sitting_entries: {
    reason: 'own subjects in exam sessions',
    columns:
      'added_at, admitted_at, deleted_at, id, id_checked_at, organization_id, sitting_id, subject_id, user_id',
  },
  exam_sittings: {
    reason: 'time and state of exam sessions, and only admins read rows',
    columns:
      'closed_at, created_at, deleted_at, ended_automatically, id, invigilator_id, mode, organization_id, permitted_materials, scheduled_at, started_at, status, updated_at',
  },
  flagged_questions: {
    reason: 'ids of own flagged questions',
    columns: 'deleted_at, flagged_at, question_id, student_id',
  },
  internal_exam_codes: {
    reason: 'entry codes, and only admins read rows',
    columns:
      'code, consumed_at, consumed_session_id, deleted_at, emailed_at, expires_at, id, issued_at, issued_by, organization_id, sitting_entry_id, student_id, subject_id, void_reason, voided_at, voided_by',
  },
  organizations: {
    reason: 'name and settings of the own organisation',
    columns: 'created_at, deleted_at, deleted_by, id, name, settings, slug',
  },
  question_banks: {
    reason: 'names and descriptions of question banks',
    columns:
      'created_at, created_by, deleted_at, deleted_by, description, id, name, organization_id',
  },
  quiz_sessions: {
    reason: 'scores, settings and question ids of own attempts; the running exam reads it',
    columns:
      'active_device_id, config, correct_count, created_at, current_index, declaration_accepted_at, declaration_version, deleted_at, end_actor, end_reason, end_reason_text, ended_at, extra_seconds, id, mode, organization_id, passed, pinned_question_ids, saved_at, score_percentage, started_at, student_id, subject_id, time_limit_seconds, topic_id, total_questions, voided_at',
  },
  student_group_members: {
    reason: 'own groups',
    columns: 'added_at, added_by, deleted_at, deleted_by, group_id, id, organization_id, user_id',
  },
  student_groups: {
    reason: 'names of own groups',
    columns: 'created_at, deleted_at, id, name, organization_id, updated_at',
  },
  user_consents: {
    reason: 'own consents',
    columns:
      'accepted, created_at, document_type, document_version, id, ip_address, user_agent, user_id',
  },
  user_identity_changes: {
    reason: 'changes of the own name and date of birth',
    columns:
      'changed_by, created_at, deleted_at, deleted_by, field, id, new_value, old_value, organization_id, user_id',
  },
  users: {
    reason: 'own account',
    columns:
      'created_at, date_of_birth, date_of_birth_confirmed_at, deleted_at, deleted_by, email, full_name, id, last_active_at, login_instructions_sent_at, organization_id, role, temp_password_expires_at',
  },
}

/** They call `private.live_exam_mode()`. The reason says what they do during the exam. */
export const CLOSING_FUNCTIONS: ByReason = {
  'raises live_exam_in_progress': [
    'get_report_answer_keys(uuid)',
    'get_report_correct_options(uuid)',
    'get_report_explanations(uuid)',
    'get_vfr_rt_exam_questions(uuid)',
    'get_vfr_rt_exam_results(uuid)',
    'private.get_own_voided_answers()',
  ],
  'raises live_exam_in_progress for an ended attempt; the only open attempt is the exam, which it ends':
    ['finish_quiz_session(uuid,uuid)'],
  'raises another_session_active before it reads questions': [
    'start_discovery(uuid,uuid[],uuid[],integer,text[],text,text)',
  ],
  'gives an empty answer list for an attempt that is not open': ['get_quiz_progress(uuid)'],
  'gives only the questions of the running exam, without explanations': [
    'get_quiz_questions(uuid[])',
  ],
  'gives only the id of the running exam': ['get_live_internal_exam()'],
  'gives only one word: the next step of the account': ['get_identity_step()'],
}

/** They run with the caller's rights: the row rules or a listed function decide. */
export const CALLER_RIGHTS_FUNCTIONS: ByReason = {
  'reads questions, which is closed': [
    '_filtered_question_pool(uuid,uuid[],uuid[],text[],text,text,text)',
    'get_daily_subjects(integer)',
    'get_discovery_counts()',
    'get_filtered_question_counts(uuid,uuid[],uuid[],text[],text,text,text)',
    'get_question_counts(text)',
    'get_random_question_ids(uuid,uuid[],uuid[],integer,text[],text,text,text)',
    'get_student_last_practiced()',
    'get_student_mastery_stats()',
    'start_practice_quiz(uuid,uuid[],uuid[],integer,text[],text,text)',
  ],
  'reads counted_student_responses, whose table is closed': ['get_student_streak()'],
  'calls private.get_own_voided_answers, which raises': ['get_own_voided_answers()'],
  'calls a staff function in private': [
    'end_sign_ins(uuid)',
    'get_sitting_birth_dates(uuid)',
    'set_user_identity(uuid,text,date)',
  ],
  'reads no table: it only works on its arguments': [
    'dialog_fill_blanks_delimiter_free(jsonb)',
    'is_valid_diagram_config(jsonb)',
    'is_valid_ordering_items(jsonb)',
    'normalize_answer(text)',
    'ordering_item_id(text)',
  ],
  'gives only true or false about the own account': ['private.is_active_user()'],
}

/** A guard stops a student. The reason names the guard. */
export const STAFF_FUNCTIONS: ByReason = {
  'private.sitting_staff_guard': [
    'add_attempt_note(uuid,text)',
    'add_sitting_incident(uuid,text,text)',
    'admit_sitting_entry(uuid)',
    'close_exam_sitting(uuid)',
    'delete_attempt_note(uuid)',
    'delete_sitting_incident(uuid)',
    'edit_attempt_note(uuid,text)',
    'edit_sitting_incident(uuid,text,text)',
    'end_internal_attempt(uuid,text,text)',
    'extend_internal_attempt(uuid,integer,text)',
    'get_invigilation_sitting(uuid)',
    'list_attempt_notes(uuid)',
    'list_invigilation_roster(uuid,integer,integer)',
    'list_my_invigilation_sittings(text,integer,integer)',
    'list_sitting_incidents(uuid)',
    'private.get_sitting_birth_dates(uuid)',
    'start_exam_sitting(uuid)',
  ],
  'private.invigilation_report_guard, which calls private.sitting_staff_guard': [
    'get_invigilation_report_answer_keys(uuid)',
    'get_invigilation_report_session(uuid)',
    'list_invigilation_report_answers(uuid)',
    'list_invigilation_report_extensions(uuid)',
    'list_invigilation_report_questions(uuid,uuid[])',
  ],
  'private.sitting_admin_guard': [
    'add_exam_sitting_candidates(uuid,uuid[],uuid[])',
    'add_exam_sitting_entries(uuid,uuid[],uuid[])',
    'cancel_exam_sitting(uuid)',
    'create_exam_sitting(timestamp with time zone,text,uuid,text)',
    'end_finished_attempt_misconduct(uuid,text)',
    'get_exam_sitting_group_add_counts(uuid,uuid)',
    'get_exam_sitting_issue_preview(uuid,uuid[])',
    'get_exam_sitting_same_day_people(uuid,uuid[])',
    'get_exam_sitting_subject_eligibility(uuid,uuid[])',
    'get_exam_sitting_summary(uuid)',
    'get_pending_removal_notices(uuid)',
    'issue_sitting_exam_codes(uuid,uuid[],uuid[])',
    'list_exam_sitting_people(uuid,text,uuid,uuid,text,integer,integer)',
    'list_exam_sitting_removed_entries(uuid)',
    'list_exam_sitting_roster(uuid,text,integer,integer,text)',
    'list_exam_sittings(text,integer,integer)',
    'record_exam_sitting_notice(uuid,text,uuid[],uuid[])',
    'remove_exam_sitting_candidates(uuid,uuid[])',
    'remove_exam_sitting_entries(uuid,uuid[])',
    'update_exam_sitting(uuid,timestamp with time zone,text,uuid,text)',
    'void_sitting_code(uuid,uuid,text)',
  ],
  'public.is_admin': [
    'add_student_group_members(uuid,uuid[])',
    'create_student_group(text,text)',
    'delete_student_group(uuid)',
    'get_admin_dashboard_kpis(integer)',
    'get_admin_dashboard_students(text,text,text,integer,integer)',
    'get_admin_report_answer_keys(uuid)',
    'get_admin_report_correct_options(uuid)',
    'get_admin_weak_topics(integer)',
    'get_question_authoring_fields(uuid)',
    'get_student_groups_with_counts()',
    'private.end_sign_ins(uuid)',
    'private.set_user_identity(uuid,text,date)',
    'record_internal_exam_code_emailed(uuid)',
    'record_login_instructions_sent(uuid)',
    'remove_student_group_members(uuid,uuid[])',
    'set_user_enrolments(uuid,uuid[])',
    'soft_delete_syllabus_item(text,uuid)',
    'update_student_group(uuid,text,text)',
    'void_internal_exam_code(uuid,text)',
  ],
  'an own test of the role': ['upsert_exam_config(uuid,boolean,integer,integer,integer,jsonb)'],
}

/** They give no question content and no answer data. */
export const NO_ANSWER_FUNCTIONS: ByReason = {
  'gives ids and settings of the started attempt': [
    'start_exam_session(uuid)',
    'start_internal_exam_session(text,text)',
    'start_quiz_session(text,uuid,uuid,uuid[])',
    'start_vfr_rt_exam_session(uuid)',
  ],
  'returns nothing': [
    'claim_quiz_session(uuid,uuid)',
    'discard_saved_quiz(uuid)',
    'record_auth_event(text,uuid,jsonb)',
    'record_consent(text,text,boolean,text,text)',
    'record_login()',
    'resume_saved_quiz(uuid,uuid)',
    'save_quiz_for_later(uuid,uuid)',
    'save_quiz_position(uuid,integer,uuid[],uuid,uuid,integer)',
  ],
  'gives only one word: applied, duplicate or stale': [
    'save_quiz_answer(uuid,uuid,jsonb,integer,uuid,integer)',
  ],
  'gives the score of an own ended exam': ['complete_overdue_exam_session(uuid)'],
  'gives scores of own attempts': [
    'get_session_reports(text,text,integer,integer)',
    'get_subject_scores(uuid,integer)',
    'list_my_internal_exam_history()',
  ],
  'gives the number of right and wrong answers for each day, without question ids': [
    'get_daily_activity(uuid,integer)',
  ],
  'gives subject and time of own entry codes': ['list_my_active_internal_exam_codes()'],
  'gives only true or false about the own account': [
    'check_consent_status(text,text)',
    'is_admin()',
  ],
  'gives only true or false about the own sign-in': ['private.sign_in_is_live()'],
  'gives subject ids': ['private.accessible_subject_ids()'],
  'gives only the mode of the running exam: it is the closure': ['private.live_exam_mode()'],
}

/** They give the answer key of an own open practice attempt. */
export const OPEN_PRACTICE_FUNCTIONS: ByReason = {
  'works only on an open practice attempt, and a student with a running exam has none (R-ASSESS-06)':
    [
      'check_non_mc_answer(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,integer)',
      'check_quiz_answer(uuid,text,uuid,uuid,integer)',
      'get_restored_feedback(uuid)',
    ],
}

/**
 * The open functions with the rights of the owner that name answer data. `names` is the exact list
 * of the names in the code. The reason says why a student with a running supervised exam gets no
 * answer data from them. The reason of a staff function names the guard that refuses a student
 * before the function reads answer data.
 */
export const ANSWER_NAMES: Record<string, { reason: string; names: string }> = {
  'check_non_mc_answer(uuid,uuid,text,jsonb,jsonb,jsonb,uuid,integer)': {
    reason: 'gives feedback only in an open practice attempt, and refuses exam modes',
    names: '_answer_feedback, response_text',
  },
  'check_quiz_answer(uuid,text,uuid,uuid,integer)': {
    reason: 'gives feedback only in an open practice attempt, and refuses exam modes',
    names: '_answer_feedback, selected_option',
  },
  'complete_overdue_exam_session(uuid)': {
    reason: 'grades an overdue attempt and ends it; gives the score and the number of answers',
    names: '_grade_, _score_graded_session, quiz_session_answers',
  },
  'end_finished_attempt_misconduct(uuid,text)': {
    reason: 'private.sitting_admin_guard refuses a student; returns nothing',
    names: 'fsrs_cards, is_correct, student_responses, was_correct',
  },
  'get_admin_dashboard_kpis(integer)': {
    reason:
      'public.is_admin refuses a student; gives numbers and the weakest subject of the organisation',
    names: 'is_correct, student_responses',
  },
  'get_admin_dashboard_students(text,text,text,integer,integer)': {
    reason: 'public.is_admin refuses a student; gives scores and counts for each student',
    names: 'is_correct, student_responses',
  },
  'get_admin_report_answer_keys(uuid)': {
    reason: 'public.is_admin refuses a student; gives the answer keys of an ended attempt',
    names:
      'answer, blanks_config, canonical_answer, diagram_config, ordering_items, quiz_session_answers',
  },
  'get_admin_report_correct_options(uuid)': {
    reason: 'public.is_admin refuses a student; gives the answer keys of an ended attempt',
    names: 'correct_option_id, quiz_session_answers',
  },
  'get_admin_weak_topics(integer)': {
    reason: 'public.is_admin refuses a student; gives the average score for each topic',
    names: 'is_correct, student_responses',
  },
  'get_daily_activity(uuid,integer)': {
    reason: 'only counts right and wrong answers for each day, without question ids',
    names: 'is_correct, student_responses',
  },
  'get_invigilation_report_answer_keys(uuid)': {
    reason:
      'private.invigilation_report_guard refuses a student; gives the answer keys of an ended attempt',
    names:
      'answer, blanks_config, canonical_answer, correct_option_id, diagram_config, ordering_items, quiz_session_answers',
  },
  'get_question_authoring_fields(uuid)': {
    reason:
      'public.is_admin refuses a student; gives the answer key and the explanation of a question',
    names:
      'accepted_synonyms, blanks_config, canonical_answer, correct_option_id, dialog_template, explanation_',
  },
  'get_restored_feedback(uuid)': {
    reason: 'gives feedback only in an open practice attempt, and refuses exam modes',
    names: '_answer_feedback, answer, quiz_session_progress',
  },
  'list_invigilation_report_answers(uuid)': {
    reason:
      'private.invigilation_report_guard refuses a student; gives the answers of an ended attempt',
    names: 'is_correct, quiz_session_answers, response_text, selected_option',
  },
  'list_invigilation_report_questions(uuid,uuid[])': {
    reason:
      'private.invigilation_report_guard refuses a student; gives the questions and explanations of an ended attempt',
    names: 'explanation_, quiz_session_answers',
  },
  'list_invigilation_roster(uuid,integer,integer)': {
    reason:
      'private.sitting_staff_guard refuses a student; gives the score and the number of answered questions of each attempt',
    names: 'answer, quiz_session_progress',
  },
  'list_my_internal_exam_history()': {
    reason: 'only counts the answered questions of each attempt',
    names: 'answers, quiz_session_answers',
  },
  'save_quiz_answer(uuid,uuid,jsonb,integer,uuid,integer)': {
    reason: 'writes the answer, and gives only one word: applied, duplicate or stale',
    names: 'answer, quiz_session_progress',
  },
  'save_quiz_position(uuid,integer,uuid[],uuid,uuid,integer)': {
    reason: 'writes the position and the time spent on a question, and returns nothing',
    names: 'answer, quiz_session_progress',
  },
}
