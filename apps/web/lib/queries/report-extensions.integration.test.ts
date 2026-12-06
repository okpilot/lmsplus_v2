// App-layer integration tier (#1951) — fetchReportExtensions / loadReportExtensions against
// the real list_invigilation_report_extensions RPC (code-style.md §7 HARD rule for a new
// app-layer .rpc() site).
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  getAuthenticatedClient,
  type ReferenceIds,
  seedQuestions,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { fetchReportExtensions, loadReportExtensions } from '@/lib/queries/report-extensions'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const emails = {
  admin: `int-rx-admin-${suffix}@test.local`,
  inv: `int-rx-inv-${suffix}@test.local`,
  student: `int-rx-student-${suffix}@test.local`,
  other: `int-rx-other-${suffix}@test.local`,
}

let orgId = ''
let otherOrgId = ''
let adminId = ''
let invId = ''
let studentId = ''
let otherAdminId = ''
let refs: ReferenceIds | null = null
let questionIds: string[] = []
let endedSession = ''
let runningSession = ''
let invName = ''
let adminName = ''

function must<T>(r: { data: T; error: { message: string } | null }, label: string): NonNullable<T> {
  if (r.error) throw new Error(`${label}: ${r.error.message}`)
  if (r.data === null || r.data === undefined) throw new Error(`${label}: no data`)
  return r.data
}

async function seedAttempt(code: string): Promise<string> {
  if (!refs) throw new Error('refs missing')
  const day = new Date()
  day.setUTCHours(23, 0, 0, 0)
  const sitting = must(
    await admin
      .from('exam_sittings')
      .insert({
        organization_id: orgId,
        scheduled_at: day.toISOString(),
        mode: 'remote',
        invigilator_id: invId,
        created_by: adminId,
        started_at: new Date(Date.now() - 5000).toISOString(),
        started_by: adminId,
      })
      .select('id')
      .single(),
    'sitting',
  ).id
  must(
    await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sitting, user_id: studentId })
      .select('id')
      .single(),
    'candidate',
  )
  const entry = must(
    await admin
      .from('exam_sitting_entries')
      .insert({
        organization_id: orgId,
        sitting_id: sitting,
        user_id: studentId,
        subject_id: refs.subjectId,
      })
      .select('id')
      .single(),
    'entry',
  ).id
  const session = must(
    await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: refs.subjectId,
        config: { pass_mark: 75, question_ids: questionIds },
        total_questions: questionIds.length,
        time_limit_seconds: 1800,
        started_at: new Date(Date.now() - 600_000).toISOString(),
      })
      .select('id')
      .single(),
    'session',
  ).id
  must(
    await admin
      .from('internal_exam_codes')
      .insert({
        code,
        subject_id: refs.subjectId,
        student_id: studentId,
        issued_by: adminId,
        organization_id: orgId,
        sitting_entry_id: entry,
        expires_at: new Date(Date.now() + 7_200_000).toISOString(),
        consumed_at: new Date().toISOString(),
        consumed_session_id: session,
      })
      .select('id')
      .single(),
    'code',
  )
  return session
}

async function userName(id: string): Promise<string> {
  return must(await admin.from('users').select('full_name').eq('id', id).single(), 'name').full_name
}

describe('fetchReportExtensions / loadReportExtensions (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-rx ${suffix}`, slug: `int-rx-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `int-rx-other ${suffix}`,
      slug: `int-rx-other-${suffix}`,
    })
    adminId = await createTestUser({ admin, orgId, email: emails.admin, password, role: 'admin' })
    invId = await createTestUser({
      admin,
      orgId,
      email: emails.inv,
      password,
      role: 'instructor',
    })
    studentId = await createTestUser({
      admin,
      orgId,
      email: emails.student,
      password,
      role: 'student',
    })
    otherAdminId = await createTestUser({
      admin,
      orgId: otherOrgId,
      email: emails.other,
      password,
      role: 'admin',
    })
    refs = await seedReferenceData({
      admin,
      subjectCode: `RX_${suffix}`,
      subjectName: `RX Subject ${suffix}`,
      topicCode: `RX_${suffix}_T1`,
      topicName: `RX Topic ${suffix}`,
    })
    questionIds = (
      await seedQuestions({
        admin,
        orgId,
        createdBy: adminId,
        subjectId: refs.subjectId,
        topicId: refs.topicId,
        count: 3,
      })
    ).questionIds
    invName = await userName(invId)
    adminName = await userName(adminId)

    endedSession = await seedAttempt(`RX${suffix}E`)
    const invClient = await getAuthenticatedClient({ email: emails.inv, password })
    const adminClient = await getAuthenticatedClient({ email: emails.admin, password })
    must(
      await invClient.rpc('extend_internal_attempt', {
        p_session_id: endedSession,
        p_seconds: 300,
        p_reason: 'Fire alarm',
      }),
      'grant 1',
    )
    must(
      await adminClient.rpc('extend_internal_attempt', {
        p_session_id: endedSession,
        p_seconds: 600,
        p_reason: 'Desk fault',
      }),
      'grant 2',
    )
    must(
      await admin
        .from('quiz_sessions')
        .update({ ended_at: new Date().toISOString() })
        .eq('id', endedSession)
        .select('id')
        .single(),
      'end attempt',
    )
    // One active attempt per student: the running attempt is seeded after the first ended.
    runningSession = await seedAttempt(`RX${suffix}R`)
    must(
      await invClient.rpc('extend_internal_attempt', {
        p_session_id: runningSession,
        p_seconds: 300,
        p_reason: 'Running grant',
      }),
      'running grant',
    )
  }, 120_000)

  afterAll(async () => {
    const errors: string[] = []
    if (orgId) {
      try {
        await cleanupTestData({
          admin,
          orgId,
          userIds: [adminId, invId, studentId].filter((id) => id.length > 0),
        })
      } catch (e) {
        errors.push(`cleanupTestData(orgId): ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (otherOrgId) {
      try {
        await cleanupTestData({
          admin,
          orgId: otherOrgId,
          userIds: [otherAdminId].filter((id) => id.length > 0),
        })
      } catch (e) {
        errors.push(`cleanupTestData(otherOrgId): ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (refs && errors.length === 0) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(`cleanupReferenceData: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  }, 120_000)

  it('maps both grants of an ended attempt in grant order for the org admin', async () => {
    await signInAs(emails.admin, password)
    const res = await loadReportExtensions(
      await createServerSupabaseClient(),
      endedSession,
      'int-rx',
    )
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') throw new Error('expected ok')
    expect(res.extensions).toHaveLength(2)
    const [first, second] = res.extensions
    expect(first?.id).toMatch(UUID_RE)
    expect(second?.id).toMatch(UUID_RE)
    expect(first).toMatchObject({ addedMinutes: 5, grantedByName: invName, reason: 'Fire alarm' })
    expect(second).toMatchObject({
      addedMinutes: 10,
      grantedByName: adminName,
      reason: 'Desk fault',
    })
    expect(Number.isNaN(Date.parse(first?.grantedAt ?? ''))).toBe(false)
    expect(Date.parse(first?.grantedAt ?? '')).toBeLessThanOrEqual(
      Date.parse(second?.grantedAt ?? ''),
    )
  })

  it('returns no extensions to an admin of another organization', async () => {
    // Paired with the same-org read above, so [] proves scoping rather than an empty table.
    await signInAs(emails.other, password)
    const res = await loadReportExtensions(
      await createServerSupabaseClient(),
      endedSession,
      'int-rx',
    )
    expect(res).toEqual({ status: 'ok', extensions: [] })
  })

  it('returns no extensions for a running attempt read by its invigilator', async () => {
    const { data: grants, error: grantsErr } = await admin
      .from('audit_events')
      .select('id')
      .eq('event_type', 'internal_exam.time_extended')
      .eq('resource_id', runningSession)
    expect(grantsErr).toBeNull()
    expect(grants).toHaveLength(1)
    await signInAs(emails.inv, password)
    const res = await loadReportExtensions(
      await createServerSupabaseClient(),
      runningSession,
      'int-rx',
    )
    expect(res).toEqual({ status: 'ok', extensions: [] })
  })

  it('fails the read for the student who owns the attempt', async () => {
    await signInAs(emails.student, password)
    const supabase = await createServerSupabaseClient()
    const fetched = await fetchReportExtensions(supabase, endedSession)
    expect(fetched.error?.message).toBe('not_staff')
    expect(fetched.data).toEqual([])

    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await loadReportExtensions(supabase, endedSession, 'int-rx')
    expect(res).toEqual({ status: 'failed' })
    expect(spy).toHaveBeenCalled()
  })
})
