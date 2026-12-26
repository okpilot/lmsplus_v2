import { adminClient } from '@repo/db/admin'
import { requireAdmin } from '@/lib/auth/require-admin'
import type { AnswerCountClient } from '@/lib/queries/answered-item-counts'
import { fetchAnsweredItemCounts } from '@/lib/queries/answered-item-counts'
import { toEndActor, toEndReason } from '@/lib/utils/ended-label'
import { rangeToCutoff } from '../../_lib/range-cutoff'
import type { SessionSort, StudentDetail, StudentSession, StudentSessionFilters } from '../../types'
import { SESSIONS_PAGE_SIZE } from '../../types'

/** Also finds a deactivated student: docs/security.md §15 (k). */
export async function getStudentDetail(studentId: string): Promise<StudentDetail | null> {
  const { organizationId } = await requireAdmin()

  const { data, error } = await adminClient
    .from('users')
    .select(
      'id, full_name, email, role, last_active_at, created_at, deleted_at, date_of_birth, date_of_birth_confirmed_at, course_enrolments!course_enrolments_user_id_fkey(courses(short, sort_order))',
    )
    .is('course_enrolments.deleted_at', null)
    .eq('id', studentId)
    .eq('organization_id', organizationId)
    .eq('role', 'student')
    .maybeSingle()

  if (error) {
    console.error('[getStudentDetail] Query error:', error.message)
    throw new Error('Failed to fetch student detail')
  }

  if (!data) return null

  return {
    id: data.id,
    fullName: data.full_name,
    email: data.email,
    role: data.role,
    lastActiveAt: data.last_active_at,
    createdAt: data.created_at,
    deletedAt: data.deleted_at,
    dateOfBirth: data.date_of_birth,
    dateOfBirthConfirmedAt: data.date_of_birth_confirmed_at,
    courses: data.course_enrolments
      .map((e) => e.courses)
      .filter((c) => c !== null)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((c) => c.short),
  }
}

export type PersonName = { name: string; deactivated: boolean }

/**
 * Names of people of the caller's organisation, also of deactivated people (docs/security.md §15 (k)).
 * An id that is not in the result does not belong to this organisation.
 */
export async function getPeopleNames(ids: readonly string[]): Promise<Map<string, PersonName>> {
  const { organizationId } = await requireAdmin()
  if (ids.length === 0) return new Map()
  const { data, error } = await adminClient
    .from('users')
    .select('id, full_name, email, deleted_at')
    .eq('organization_id', organizationId)
    .in('id', [...ids])

  if (error) {
    console.error('[getPeopleNames] Query error:', error.message)
    throw new Error('Failed to fetch people')
  }
  return new Map(
    data.map((u) => [
      u.id,
      { name: u.full_name?.trim() || u.email, deactivated: u.deleted_at !== null },
    ]),
  )
}

const SESSION_SORT_MAP: Record<SessionSort, string> = {
  date: 'ended_at',
  mode: 'mode',
  score: 'score_percentage',
  questions: 'total_questions',
}

export type StudentSessionsResult = { sessions: StudentSession[]; totalCount: number }

// The syllabus names have no `deleted_at` filter: docs/security.md §15 (d)(ii).
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export async function getStudentSessions(
  studentId: string,
  filters: StudentSessionFilters,
): Promise<StudentSessionsResult> {
  const { organizationId } = await requireAdmin()

  let query = adminClient
    .from('quiz_sessions')
    .select(
      'id, mode, score_percentage, total_questions, correct_count, started_at, ended_at, voided_at, end_reason, end_actor, easa_subjects(name), easa_topics(name)',
      { count: 'exact' },
    )
    .eq('student_id', studentId)
    .eq('organization_id', organizationId)
    .is('deleted_at', null)
    .not('ended_at', 'is', null)

  const cutoff = rangeToCutoff(filters.range)
  if (cutoff) {
    query = query.gte('ended_at', cutoff)
  }

  const sortCol = SESSION_SORT_MAP[filters.sort] ?? 'ended_at'
  // Secondary sort by immutable PK for stable pagination — direction intentionally always ASC
  query = query.order(sortCol, { ascending: filters.dir === 'asc', nullsFirst: false }).order('id')

  const from = (filters.page - 1) * SESSIONS_PAGE_SIZE
  query = query.range(from, from + SESSIONS_PAGE_SIZE - 1)

  const { data, error, count } = await query

  if (error) {
    console.error('[getStudentSessions] Query error:', error.message)
    throw new Error('Failed to fetch student sessions')
  }

  const { data: itemCounts, error: itemCountsError } = await fetchAnsweredItemCounts(
    (data ?? []).map((row) => row.id),
    adminClient as unknown as AnswerCountClient,
  )

  if (itemCountsError) {
    console.error('[getStudentSessions] Item counts error:', itemCountsError.message)
    throw new Error('Failed to fetch student sessions')
  }

  type SessionRow = {
    id: string
    mode: string
    score_percentage: number | string | null
    total_questions: number
    correct_count: number
    started_at: string
    ended_at: string | null
    voided_at: string | null
    end_reason: string | null
    end_actor: string | null
    easa_subjects: { name: string } | null
    easa_topics: { name: string } | null
  }

  const sessions: StudentSession[] = ((data ?? []) as SessionRow[]).map((row) => ({
    sessionId: row.id,
    subjectName: row.easa_subjects?.name ?? null,
    topicName: row.easa_topics?.name ?? null,
    mode: row.mode,
    scorePercentage: row.score_percentage != null ? Number(row.score_percentage) : null,
    totalQuestions: row.total_questions,
    correctCount: row.correct_count,
    answeredItems: itemCounts.get(row.id) ?? 0,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    voidedAt: row.voided_at,
    endReason: toEndReason(row.end_reason),
    endActor: toEndActor(row.end_actor),
  }))

  return { sessions, totalCount: count ?? 0 }
}
