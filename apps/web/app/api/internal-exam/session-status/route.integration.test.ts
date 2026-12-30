// App-layer integration tier — GET /api/internal-exam/session-status against real Postgres under real RLS.
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildConsentCookieValue } from '@/lib/consent/check-consent'
import { CONSENT_COOKIE } from '@/lib/consent/versions'
import {
  cleanupReferenceData,
  cleanupTestData,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  type ReferenceIds,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const FUTURE = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString()

type Person = { id: string; email: string }
const people: Record<string, Person> = {}
const sessions: Record<string, string> = {}
let orgId = ''
let otherOrgId = ''
let adminId = ''
let adminEmail = ''
let refs: ReferenceIds
let sittingId = ''

async function mkUser(key: string, org: string): Promise<void> {
  const email = `int-ss-${key}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId: org, email, password, role: 'student' })
  people[key] = { id, email }
}

async function mkSession(key: string, org: string, extra = 0): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: org,
      student_id: (people[key] as Person).id,
      mode: 'internal_exam',
      time_limit_seconds: 3600,
      extra_seconds: extra,
    })
    .select('id')
    .single()
  if (error) throw new Error(`session ${key}: ${error.message}`)
  sessions[key] = data.id as string
  return data.id as string
}

async function signInWithConsent(key: string): Promise<void> {
  const p = people[key] as Person
  await signInAs(p.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(p.id))
}

async function call(key: string, sessionId: string) {
  await signInWithConsent(key)
  const { GET } = await import('./route')
  const res = await GET(
    new Request(
      `http://localhost/api/internal-exam/session-status?sessionId=${sessionId}`,
    ) as never,
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('GET /api/internal-exam/session-status (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-ss ${suffix}`, slug: `int-ss-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `int-ss-other ${suffix}`,
      slug: `int-ss-o-${suffix}`,
    })
    adminEmail = `int-ss-admin-${suffix}@test.local`
    adminId = await createTestUser({ admin, orgId, email: adminEmail, password, role: 'admin' })
    for (const k of ['own', 'other', 'inactive']) await mkUser(k, orgId)
    await mkUser('cross', otherOrgId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `SS_${suffix}`,
      subjectName: `Session Status ${suffix}`,
      topicCode: `SS_${suffix}_T1`,
      topicName: `Session Status Topic ${suffix}`,
    })

    const sit = await admin
      .from('exam_sittings')
      .insert({
        organization_id: orgId,
        mode: 'remote',
        invigilator_id: adminId,
        created_by: adminId,
        scheduled_at: new Date().toISOString(),
        permitted_materials: `int-ss-${suffix}`,
        started_at: new Date().toISOString(),
        started_by: adminId,
      })
      .select('id')
      .single()
    if (sit.error) throw new Error(`sitting: ${sit.error.message}`)
    sittingId = sit.data.id as string

    const ownSession = await mkSession('own', orgId)
    await mkSession('other', orgId)
    await mkSession('inactive', orgId)
    await mkSession('cross', otherOrgId)

    const own = people.own as Person
    const cand = await admin
      .from('exam_sitting_candidates')
      .insert({ organization_id: orgId, sitting_id: sittingId, user_id: own.id })
    if (cand.error) throw new Error(`candidate: ${cand.error.message}`)
    const now = new Date().toISOString()
    const entry = await admin
      .from('exam_sitting_entries')
      .insert({
        organization_id: orgId,
        sitting_id: sittingId,
        user_id: own.id,
        subject_id: refs.subjectId,
        id_checked_at: now,
        id_checked_by: adminId,
        admitted_at: now,
        admitted_by: adminId,
      })
      .select('id')
      .single()
    if (entry.error) throw new Error(`entry: ${entry.error.message}`)
    const code = await admin.from('internal_exam_codes').insert({
      code: `SS-own-${suffix}`,
      organization_id: orgId,
      issued_by: adminId,
      sitting_entry_id: entry.data.id,
      student_id: own.id,
      subject_id: refs.subjectId,
      expires_at: FUTURE,
      consumed_at: now,
      consumed_session_id: ownSession,
    })
    if (code.error) throw new Error(`code: ${code.error.message}`)
  })

  afterAll(async () => {
    const errors: string[] = []
    const step = async (label: string, fn: () => Promise<void>) => {
      try {
        await fn()
      } catch (e) {
        errors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    const memberIds = Object.entries(people)
      .filter(([k]) => k !== 'cross')
      .map(([, p]) => p.id)
    await step('cleanup org', () =>
      cleanupTestData({ admin, orgId, userIds: [adminId, ...memberIds] }),
    )
    await step('cleanup other org', () =>
      cleanupTestData({ admin, orgId: otherOrgId, userIds: [(people.cross as Person).id] }),
    )
    if (errors.length === 0) {
      await step('cleanup reference', () => cleanupReferenceData({ admin, refs: [refs] }))
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  })

  it('returns extraSeconds 0 and ended false for the owner of a running attempt', async () => {
    const { status, body } = await call('own', sessions.own as string)
    expect(status).toBe(200)
    expect(body).toEqual({ extraSeconds: 0, ended: false, now: expect.any(Number) })
  })

  it('returns extraSeconds 600 after the stored extra_seconds is 600', async () => {
    const up = await admin
      .from('quiz_sessions')
      .update({ extra_seconds: 600 })
      .eq('id', sessions.own as string)
      .select('id')
    expect(up.data).toHaveLength(1)
    const { status, body } = await call('own', sessions.own as string)
    expect(status).toBe(200)
    expect(body).toEqual({ extraSeconds: 600, ended: false, now: expect.any(Number) })
  })

  it('returns 404 for another student session id in the same org', async () => {
    const row = await admin
      .from('quiz_sessions')
      .select('student_id, organization_id')
      .eq('id', sessions.other as string)
      .single()
    expect(row.error).toBeNull()
    expect(row.data).toEqual({
      student_id: (people.other as Person).id,
      organization_id: orgId,
    })
    const { status, body } = await call('own', sessions.other as string)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  it('returns 404 for a cross-org session id', async () => {
    const row = await admin
      .from('quiz_sessions')
      .select('student_id, organization_id')
      .eq('id', sessions.cross as string)
      .single()
    expect(row.error).toBeNull()
    expect(row.data).toEqual({
      student_id: (people.cross as Person).id,
      organization_id: otherOrgId,
    })
    const { status, body } = await call('own', sessions.cross as string)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  it('lets a student select no row of another student session', async () => {
    const row = await admin
      .from('quiz_sessions')
      .select('student_id, organization_id')
      .eq('id', sessions.other as string)
      .single()
    expect(row.error).toBeNull()
    expect(row.data).toEqual({
      student_id: (people.other as Person).id,
      organization_id: orgId,
    })
    await signInWithConsent('own')
    const supabase = await createServerSupabaseClient()
    const { data, error } = await supabase
      .from('quiz_sessions')
      .select('id')
      .eq('id', sessions.other as string)
      .eq('student_id', (people.other as Person).id)
      .maybeSingle()
    expect(error).toBeNull()
    expect(data).toBeNull()
  })

  it('returns 401 for a soft-deleted student', async () => {
    const up = await admin
      .from('users')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', (people.inactive as Person).id)
      .select('id')
    expect(up.data).toHaveLength(1)
    const { status, body } = await call('inactive', sessions.inactive as string)
    expect(status).toBe(401)
    expect(body).toEqual({ error: 'unauthenticated' })
  })

  it('returns 404 for the student own soft-deleted internal_exam session', async () => {
    const ins = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: (people.own as Person).id,
        mode: 'internal_exam',
        time_limit_seconds: 3600,
        extra_seconds: 0,
        deleted_at: new Date().toISOString(),
      })
      .select('id')
      .single()
    if (ins.error) throw new Error(`deleted session: ${ins.error.message}`)
    const deletedId = ins.data.id as string
    const { status, body } = await call('own', deletedId)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  it('returns ended true for the owner after end_internal_attempt', async () => {
    const up = await admin
      .from('quiz_sessions')
      .update({ extra_seconds: 600 })
      .eq('id', sessions.own as string)
      .select('id')
    expect(up.data).toHaveLength(1)
    await signInAs(adminEmail, password)
    const staff = await createServerSupabaseClient()
    const { error } = await staff.rpc('end_internal_attempt', {
      p_session_id: sessions.own as string,
      p_reason: 'technical',
      p_text: 'int-ss',
    })
    expect(error).toBeNull()
    const { status, body } = await call('own', sessions.own as string)
    expect(status).toBe(200)
    expect(body).toEqual({ extraSeconds: 600, ended: true, now: expect.any(Number) })
  })
})
