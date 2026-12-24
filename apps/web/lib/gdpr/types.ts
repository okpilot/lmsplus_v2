/**
 * A section of the export that could not be read in full. The export is still
 * returned (so the data subject is never denied access by a transient outage),
 * but this list makes the incompleteness machine-readable so the caller can warn
 * the requester or retry. `section` matches a payload key; `message` is user-safe
 * (the raw DB error is logged server-side only, never surfaced here).
 */
export type GdprExportWarning = {
  section: string
  message: string
}

/** GDPR data export payload — Articles 15 (access) and 20 (portability). */
export type GdprExportPayload = {
  exported_at: string
  /** Empty when every section exported cleanly; one entry per failed sub-read. */
  warnings: GdprExportWarning[]
  /** Own export only: what the export leaves out, and who can give it. */
  notes?: string[]
  user: {
    id: string
    email: string
    full_name: string | null
    role: string
    created_at: string
    last_active_at: string | null
    date_of_birth: string | null
    date_of_birth_confirmed_at: string | null
  }
  identity_changes: Array<{
    created_at: string
    field: string
    old_value: string | null
    new_value: string
    changed_by: string
  }>
  quiz_sessions: Array<{
    id: string
    mode: string
    subject_id: string | null
    topic_id: string | null
    total_questions: number
    correct_count: number
    score_percentage: number | null
    started_at: string
    ended_at: string | null
    voided_at: string | null
    current_index: number
    pinned_question_ids: string[]
    active_device_id: string | null
    declaration_version: string | null
    declaration_accepted_at: string | null
    extra_seconds: number
    end_reason: string | null
    end_reason_text: string | null
    end_actor: string | null
  }>
  quiz_answers: Array<{
    session_id: string
    question_id: string
    selected_option_id: string | null
    response_text: string | null
    blank_index: number | null
    is_correct: boolean
    response_time_ms: number
    answered_at: string
  }>
  quiz_progress: Array<{
    session_id: string
    question_id: string
    answer: unknown
    time_spent_ms: number
    answered_at: string | null
    updated_at: string
  }>
  student_responses: Array<{
    question_id: string
    selected_option_id: string | null
    response_text: string | null
    blank_index: number | null
    is_correct: boolean
    response_time_ms: number
    session_id: string | null
    created_at: string
  }>
  /** Own export only: graded answers of voided exam attempts, without the result of each answer (R-ASSESS-04). */
  voided_exam_answers?: Array<{
    /** The table that holds the row: `quiz_session_answers` or `student_responses`. */
    source: string
    session_id: string
    question_id: string
    selected_option_id: string | null
    response_text: string | null
    blank_index: number | null
    response_time_ms: number
    answered_at: string
  }>
  fsrs_cards: Array<{
    question_id: string
    state: string
    due: string
    stability: number
    difficulty: number
    reps: number
    lapses: number
    last_review: string | null
  }>
  flagged_questions: Array<{
    question_id: string
    flagged_at: string
  }>
  question_comments: Array<{
    id: string
    question_id: string
    body: string
    created_at: string
  }>
  user_consents: Array<{
    document_type: string
    document_version: string
    accepted: boolean
    created_at: string
  }>
  course_enrolments: Array<{
    course_id: string
    enrolled_at: string
    enrolled_by: string | null
    deleted_at: string | null
    deleted_by: string | null
  }>
  student_group_memberships: Array<{
    group_id: string
    group_name: string | null
    added_at: string
    added_by: string | null
    deleted_at: string | null
    deleted_by: string | null
  }>
  exam_sitting_candidacies: Array<{
    id: string
    sitting_id: string
    sitting_scheduled_at: string | null
    sitting_mode: string | null
    sitting_status: string | null
    added_at: string
    deleted_at: string | null
  }>
  exam_sitting_entries: Array<{
    id: string
    sitting_id: string
    subject_id: string
    added_at: string
    deleted_at: string | null
    id_checked_at: string | null
    admitted_at: string | null
  }>
  /** Admin export only: staff notes about the subject (current text; soft-deleted rows included). */
  exam_attempt_notes?: Array<{
    id: string
    session_id: string
    author_id: string
    note: string
    created_at: string
    edited_at: string | null
    deleted_at: string | null
  }>
  /** Admin export only: notes the subject wrote as staff; metadata only (Art. 15(4)). */
  exam_attempt_notes_authored?: Array<{
    id: string
    session_id: string
    created_at: string
    edited_at: string | null
    deleted_at: string | null
  }>
  /** Admin export only: incidents the subject logged as staff; metadata only (Art. 15(4)). */
  exam_sitting_incidents?: Array<{
    id: string
    sitting_id: string
    category: string
    created_at: string
    edited_at: string | null
    deleted_at: string | null
  }>
  audit_events: Array<{
    event_type: string
    resource_type: string
    resource_id: string | null
    ip_address: string | null
    created_at: string
  }>
}
