import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/supabase-paginate'
import type { GdprExportPayload } from './types'

export type SessionRow = GdprExportPayload['quiz_sessions'][number]
export type ResponseRow = GdprExportPayload['student_responses'][number]
export type FsrsRow = GdprExportPayload['fsrs_cards'][number]
// View columns typed nullable (Postgres artifact); cast to non-nullable at return site.
export type FlagRow = { question_id: string | null; flagged_at: string | null }
export type CommentRow = GdprExportPayload['question_comments'][number]
export type ConsentRow = GdprExportPayload['user_consents'][number]
export type CourseEnrolmentRow = GdprExportPayload['course_enrolments'][number]
export type StudentGroupMembershipRow = GdprExportPayload['student_group_memberships'][number]
export type ExamSittingCandidacyRow = GdprExportPayload['exam_sitting_candidacies'][number]
export type ExamSittingEntryRow = GdprExportPayload['exam_sitting_entries'][number]
export type AuditRow = {
  event_type: string
  resource_type: string
  resource_id: string | null
  ip_address: unknown
  created_at: string
}
export type AnswerRow = GdprExportPayload['quiz_answers'][number]

export function fetchUserSessions(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<SessionRow>(
    () =>
      supabase
        .from('quiz_sessions')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', userId)
        .is('deleted_at', null),
    (from, to) =>
      supabase
        .from('quiz_sessions')
        .select(
          'id, mode, subject_id, topic_id, total_questions, correct_count, score_percentage, started_at, ended_at, voided_at, current_index, pinned_question_ids, active_device_id, declaration_version, declaration_accepted_at, extra_seconds, end_reason, end_reason_text, end_actor',
        )
        .eq('student_id', userId)
        .is('deleted_at', null)
        .order('started_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

export function fetchUserResponses(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<ResponseRow>(
    () =>
      supabase
        .from('student_responses')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', userId),
    (from, to) =>
      supabase
        .from('student_responses')
        .select(
          'question_id, selected_option_id, response_text, blank_index, is_correct, response_time_ms, session_id, created_at',
        )
        .eq('student_id', userId)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

export function fetchUserFsrsCards(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<FsrsRow>(
    () =>
      supabase
        .from('fsrs_cards')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', userId),
    (from, to) =>
      supabase
        .from('fsrs_cards')
        .select('question_id, state, due, stability, difficulty, reps, lapses, last_review')
        .eq('student_id', userId)
        // fsrs_cards has no temporal sort column — its unique PK `id` alone is a sufficient total order
        .order('id')
        .range(from, to),
  )
}

export function fetchUserFlaggedQuestions(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<FlagRow>(
    () =>
      supabase
        .from('active_flagged_questions')
        .select('*', { count: 'exact', head: true })
        .eq('student_id', userId),
    (from, to) =>
      supabase
        .from('active_flagged_questions')
        .select('question_id, flagged_at')
        .eq('student_id', userId)
        .order('flagged_at', { ascending: false })
        .order('question_id')
        .range(from, to),
  )
}

export function fetchUserComments(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<CommentRow>(
    () =>
      supabase
        .from('question_comments')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .is('deleted_at', null),
    (from, to) =>
      supabase
        .from('question_comments')
        .select('id, question_id, body, created_at')
        .eq('user_id', userId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

export function fetchUserConsents(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<ConsentRow>(
    () =>
      supabase
        .from('user_consents')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId),
    (from, to) =>
      supabase
        .from('user_consents')
        .select('document_type, document_version, accepted, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

type IdentityChangeRow = GdprExportPayload['identity_changes'][number]

/** Changes of the user's name and date of birth. A wrong entry has a soft delete and stays out. */
export function fetchIdentityChanges(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<IdentityChangeRow>(
    () =>
      supabase
        .from('user_identity_changes')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .is('deleted_at', null),
    (from, to) =>
      supabase
        .from('user_identity_changes')
        .select('created_at, field, old_value, new_value, changed_by')
        .eq('user_id', userId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

/** Self-export (user client) returns active enrolments only, via `user_read_own_enrolments`; the admin export also returns removed rows. */
export function fetchCourseEnrolments(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<CourseEnrolmentRow>(
    () =>
      supabase
        .from('course_enrolments')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId),
    (from, to) =>
      supabase
        .from('course_enrolments')
        .select('course_id, enrolled_at, enrolled_by, deleted_at, deleted_by')
        .eq('user_id', userId)
        .order('enrolled_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

type MembershipQueryRow = Omit<StudentGroupMembershipRow, 'group_name'> & {
  student_groups: { name: string } | null
}

/** Self-export (user client) returns active memberships only, via the own-row policies; the admin export also returns removed rows and deleted groups' names. */
export async function fetchStudentGroupMemberships(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ data: StudentGroupMembershipRow[]; error: { message: string } | null }> {
  const { data, error } = await fetchAllRows<MembershipQueryRow>(
    () =>
      supabase
        .from('student_group_members')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId),
    (from, to) =>
      supabase
        .from('student_group_members')
        .select(
          'group_id, added_at, added_by, deleted_at, deleted_by, student_groups!student_group_members_group_id_organization_id_fkey(name)',
        )
        .eq('user_id', userId)
        .order('added_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
  return {
    data: data.map(({ student_groups, ...rest }) => ({
      ...rest,
      group_name: student_groups?.name ?? null,
    })),
    error,
  }
}

type CandidacyQueryRow = Omit<
  ExamSittingCandidacyRow,
  'sitting_scheduled_at' | 'sitting_mode' | 'sitting_status'
> & {
  exam_sittings: { scheduled_at: string; mode: string; status: string | null } | null
}

function toCandidacyRow({ exam_sittings, ...rest }: CandidacyQueryRow): ExamSittingCandidacyRow {
  return {
    ...rest,
    sitting_scheduled_at: exam_sittings?.scheduled_at ?? null,
    sitting_mode: exam_sittings?.mode ?? null,
    sitting_status: exam_sittings?.status ?? null,
  }
}

/** Count selects `id`: `authenticated` has column-level SELECT only, so `*` is denied. Self-export (user client) returns live rows with a null sitting embed (no student SELECT policy on exam_sittings); the admin export returns removed rows and resolves the sitting. */
export async function fetchExamSittingCandidacies(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<{ data: ExamSittingCandidacyRow[]; error: { message: string } | null }> {
  const { data, error } = await fetchAllRows<CandidacyQueryRow>(
    () =>
      supabase
        .from('exam_sitting_candidates')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId),
    (from, to) =>
      supabase
        .from('exam_sitting_candidates')
        .select(
          'id, sitting_id, added_at, deleted_at, exam_sittings!exam_sitting_candidates_sitting_id_organization_id_fkey(scheduled_at, mode, status)',
        )
        .eq('user_id', userId)
        .order('added_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
  return { data: data.map(toCandidacyRow), error }
}

export function fetchExamSittingEntries(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<ExamSittingEntryRow>(
    () =>
      supabase
        .from('exam_sitting_entries')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId),
    (from, to) =>
      supabase
        .from('exam_sitting_entries')
        .select('id, sitting_id, subject_id, added_at, deleted_at, id_checked_at, admitted_at')
        .eq('user_id', userId)
        .order('added_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

export function fetchUserAuditEvents(supabase: SupabaseClient<Database>, userId: string) {
  return fetchAllRows<AuditRow>(
    () =>
      supabase
        .from('audit_events')
        .select('*', { count: 'exact', head: true })
        .eq('actor_id', userId),
    (from, to) =>
      supabase
        .from('audit_events')
        .select('event_type, resource_type, resource_id, ip_address, created_at')
        .eq('actor_id', userId)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
  )
}

export async function fetchUserSessionAnswers(
  supabase: SupabaseClient<Database>,
  sessionIds: string[],
): Promise<{ data: AnswerRow[]; error: { message: string } | null }> {
  // sessionIds may exceed 1000 rows (now fully paginated), so chunk into batches of 1000
  // to avoid URI length limits (414) on the .in() filter.
  let answers: AnswerRow[] = []

  for (let i = 0; i < sessionIds.length; i += 1000) {
    const batch = sessionIds.slice(i, i + 1000)
    const { data, error } = await fetchAllRows<AnswerRow>(
      () =>
        supabase
          .from('quiz_session_answers')
          .select('*', { count: 'exact', head: true })
          .in('session_id', batch),
      (from, to) =>
        supabase
          .from('quiz_session_answers')
          .select(
            'session_id, question_id, selected_option_id, response_text, blank_index, is_correct, response_time_ms, answered_at',
          )
          .in('session_id', batch)
          .order('answered_at', { ascending: false })
          .order('id')
          .range(from, to),
    )
    // Discard partial answers on error (mirrors fetchAllRows): a half-fetched answer set must
    // not masquerade as a complete GDPR export section. The caller logs the error.
    if (error) return { data: [], error }
    answers = answers.concat(data)
  }

  return { data: answers, error: null }
}
