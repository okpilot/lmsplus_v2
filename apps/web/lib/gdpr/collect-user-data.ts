import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  fetchAttemptNotesAbout,
  fetchAttemptNotesAuthored,
  fetchIncidentsAuthored,
} from './collect-staff-records-query'
import {
  fetchCourseEnrolments,
  fetchExamSittingCandidacies,
  fetchExamSittingEntries,
  fetchIdentityChanges,
  fetchStudentGroupMemberships,
  fetchUserAuditEvents,
  fetchUserComments,
  fetchUserConsents,
  fetchUserFlaggedQuestions,
  fetchUserFsrsCards,
  fetchUserResponses,
  fetchUserSessionAnswers,
  fetchUserSessions,
} from './collect-user-data-queries'
import { fetchUserProgress } from './collect-user-progress-query'
import type { GdprExportPayload, GdprExportWarning } from './types'

// User-safe wording for a failed section — surfaced in the export's `warnings`. The raw
// DB error is logged server-side only (see callers), never returned to the data subject.
const SECTION_FAILED_MESSAGE =
  'This section could not be exported in full and may be incomplete. Please retry the export or contact support.'

/**
 * Logs each failed sub-read server-side and returns a machine-readable warning per
 * failure. A failed read yields an EMPTY section (fetchAllRows discards partial pages on
 * error), so without a warning the export would look complete while silently missing a
 * section — the #668 failure mode, which for a legal GDPR export is unacceptable.
 */
function collectSectionWarnings(
  results: ReadonlyArray<readonly [string, { error: { message: string } | null }]>,
): GdprExportWarning[] {
  const warnings: GdprExportWarning[] = []
  for (const [section, result] of results) {
    if (result.error) {
      console.error(`[collectUserData] ${section} query failed:`, result.error.message)
      warnings.push({ section, message: SECTION_FAILED_MESSAGE })
    }
  }
  return warnings
}

type QueryError = { message: string } | null

async function fetchAccountSections(supabase: SupabaseClient<Database>, userId: string) {
  const [user, sessions, responses, fsrs, flags, comments, consents, identity] = await Promise.all([
    supabase
      .from('users')
      .select(
        'id, email, full_name, role, created_at, last_active_at, date_of_birth, date_of_birth_confirmed_at',
      )
      .eq('id', userId)
      .single(),
    fetchUserSessions(supabase, userId),
    fetchUserResponses(supabase, userId),
    fetchUserFsrsCards(supabase, userId),
    fetchUserFlaggedQuestions(supabase, userId),
    fetchUserComments(supabase, userId),
    fetchUserConsents(supabase, userId),
    fetchIdentityChanges(supabase, userId),
  ])
  return { user, sessions, responses, fsrs, flags, comments, consents, identity }
}

async function fetchMembershipSections(supabase: SupabaseClient<Database>, userId: string) {
  const [enrolments, groupMemberships, sittingCandidacies, sittingEntries, audit, progress] =
    await Promise.all([
      fetchCourseEnrolments(supabase, userId),
      fetchStudentGroupMemberships(supabase, userId),
      fetchExamSittingCandidacies(supabase, userId),
      fetchExamSittingEntries(supabase, userId),
      fetchUserAuditEvents(supabase, userId),
      fetchUserProgress(supabase, userId),
    ])
  return { enrolments, groupMemberships, sittingCandidacies, sittingEntries, audit, progress }
}

async function fetchPrimarySections(supabase: SupabaseClient<Database>, userId: string) {
  const [account, membership] = await Promise.all([
    fetchAccountSections(supabase, userId),
    fetchMembershipSections(supabase, userId),
  ])
  return { ...account, ...membership }
}

/**
 * Phase 2: session-scoped answers, keyed by the export's own (non-discarded) session ids so the
 * answers section covers exactly the sessions listed in `quiz_sessions`.
 */
async function fetchSessionScopedSections(
  supabase: SupabaseClient<Database>,
  sessionIds: string[],
) {
  if (sessionIds.length === 0) {
    return { answers: { data: [], error: null as QueryError } }
  }
  return { answers: await fetchUserSessionAnswers(supabase, sessionIds) }
}

// View columns are typed nullable (Postgres view artifact); the backing table enforces NOT NULL,
// so this filter drops nothing in practice. If a future view change (e.g. a LEFT JOIN) introduces
// nulls, the dropped rows would silently shorten a legal export — the #668 failure mode — so log
// the count when it happens rather than returning a short section that looks complete.
function keepCompleteFlags(
  rows: ReadonlyArray<{ question_id: string | null; flagged_at: string | null }>,
) {
  const kept = rows.filter(
    (f): f is { question_id: string; flagged_at: string } =>
      typeof f.question_id === 'string' && typeof f.flagged_at === 'string',
  )
  if (kept.length < rows.length) {
    console.error(
      `[collectUserData] flagged_questions: dropped ${rows.length - kept.length} row(s) with null fields — view drift?`,
    )
  }
  return kept
}

type StaffSections = Awaited<ReturnType<typeof fetchStaffSections>>

async function fetchStaffSections(
  supabase: SupabaseClient<Database>,
  userId: string,
  organizationId: string,
) {
  const [about, authored, incidents] = await Promise.all([
    fetchAttemptNotesAbout(supabase, userId, organizationId),
    fetchAttemptNotesAuthored(supabase, userId, organizationId),
    fetchIncidentsAuthored(supabase, userId, organizationId),
  ])
  return { about, authored, incidents }
}

function staffPayload(staff: StaffSections | null) {
  if (!staff) return {}
  return {
    exam_attempt_notes: staff.about.data,
    exam_attempt_notes_authored: staff.authored.data,
    exam_sitting_incidents: staff.incidents.data,
  }
}

type Primary = Awaited<ReturnType<typeof fetchPrimarySections>>
type Scoped = Awaited<ReturnType<typeof fetchSessionScopedSections>>

// A failed read returns an EMPTY section (fetchAllRows discards partial pages on error); the
// export still returns rather than hard-failing so a transient outage never denies the data
// subject access. Each failure is logged AND recorded in `warnings` (#668).
function buildWarnings(r: Primary, scoped: Scoped, staff: StaffSections | null) {
  const warnings = collectSectionWarnings([
    ['identity_changes', r.identity],
    ['quiz_sessions', r.sessions],
    ['student_responses', r.responses],
    ['fsrs_cards', r.fsrs],
    ['flagged_questions', r.flags],
    ['question_comments', r.comments],
    ['user_consents', r.consents],
    ['course_enrolments', r.enrolments],
    ['student_group_memberships', r.groupMemberships],
    ['exam_sitting_candidacies', r.sittingCandidacies],
    ['exam_sitting_entries', r.sittingEntries],
    ['audit_events', r.audit],
  ])
  if (scoped.answers.error) {
    console.error(
      '[collectUserData] quiz_session_answers query failed:',
      scoped.answers.error.message,
    )
    warnings.push({ section: 'quiz_answers', message: SECTION_FAILED_MESSAGE })
  }
  if (r.progress.error) {
    console.error('[collectUserData] quiz_progress query failed:', r.progress.error.message)
    warnings.push({ section: 'quiz_progress', message: SECTION_FAILED_MESSAGE })
  }
  if (staff) {
    warnings.push(
      ...collectSectionWarnings([
        ['exam_attempt_notes', staff.about],
        ['exam_attempt_notes_authored', staff.authored],
        ['exam_sitting_incidents', staff.incidents],
      ]),
    )
  }
  return warnings
}

type Sections = { r: Primary; scoped: Scoped; staff: StaffSections | null }

function buildPayload(
  { r, scoped, staff }: Sections,
  user: GdprExportPayload['user'],
): GdprExportPayload {
  return {
    exported_at: new Date().toISOString(),
    warnings: buildWarnings(r, scoped, staff),
    user,
    identity_changes: r.identity.data,
    quiz_sessions: r.sessions.data,
    quiz_answers: scoped.answers.data,
    quiz_progress: r.progress.data,
    student_responses: r.responses.data,
    fsrs_cards: r.fsrs.data,
    flagged_questions: keepCompleteFlags(r.flags.data),
    question_comments: r.comments.data,
    user_consents: r.consents.data,
    course_enrolments: r.enrolments.data,
    student_group_memberships: r.groupMemberships.data,
    exam_sitting_candidacies: r.sittingCandidacies.data,
    exam_sitting_entries: r.sittingEntries.data,
    audit_events: r.audit.data.map((e) => ({
      ...e,
      ip_address: typeof e.ip_address === 'string' ? e.ip_address : null,
    })),
    ...staffPayload(staff),
  }
}

/**
 * Collects all data associated with a user for GDPR export.
 * Works with both user-scoped (RLS) and admin (service-role) clients. `staffRecords` (admin
 * client only) adds the staff note and incident sections; without it they are never read.
 */
export async function collectUserData(
  supabase: SupabaseClient<Database>,
  userId: string,
  options?: { staffRecords?: { organizationId: string } },
): Promise<GdprExportPayload> {
  const org = options?.staffRecords?.organizationId
  const r = await fetchPrimarySections(supabase, userId)
  if (r.user.error || !r.user.data) throw new Error('User not found')

  // The sessions-read error guard also protects .map() if a future refactor returns data: null.
  const sessionIds = r.sessions.error ? [] : r.sessions.data.map((s) => s.id)
  const [scoped, staff] = await Promise.all([
    fetchSessionScopedSections(supabase, sessionIds),
    org ? fetchStaffSections(supabase, userId, org) : Promise.resolve(null),
  ])
  return buildPayload({ r, scoped, staff }, r.user.data)
}
