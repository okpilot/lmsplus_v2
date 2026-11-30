// App-layer integration tier — GET /api/invigilation/attempt-notes against real Postgres under real RLS.
// RPC-level scope cases (author, student denial) are s3-14-plan.md AC15, not restated.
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
const NOTES = 'A18 note text'

const people: Record<string, { id: string; email: string }> = {}
let orgId = ''
let refs: ReferenceIds
let ownSession = ''
let foreignSession = ''
let capSession = ''
let deletedNoteId = ''

async function mk(key: string, role: 'admin' | 'instructor' | 'student') {
  const email = `int-an-${key}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId, email, password, role })
  people[key] = { id, email }
}

async function seedAttempt(invigilator: string, student: string): Promise<string> {
  const now = new Date()
  const sitting = await admin
    .from('exam_sittings')
    .insert({
      organization_id: orgId,
      mode: 'remote',
      invigilator_id: invigilator,
      created_by: people.admin?.id,
      scheduled_at: new Date(now.getTime() - 60_000).toISOString(),
      permitted_materials: `int-an-${suffix}`,
      started_at: now.toISOString(),
      started_by: people.admin?.id,
    })
    .select('id')
    .single()
  if (sitting.error) throw new Error(`sitting: ${sitting.error.message}`)
  const sid = sitting.data.id as string
  const cand = await admin
    .from('exam_sitting_candidates')
    .insert({ organization_id: orgId, sitting_id: sid, user_id: student })
  if (cand.error) throw new Error(`candidate: ${cand.error.message}`)
  const entry = await admin
    .from('exam_sitting_entries')
    .insert({
      organization_id: orgId,
      sitting_id: sid,
      user_id: student,
      subject_id: refs.subjectId,
    })
    .select('id')
    .single()
  if (entry.error) throw new Error(`entry: ${entry.error.message}`)
  const session = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: student,
      mode: 'internal_exam',
      subject_id: refs.subjectId,
      config: { pass_mark: 75, question_ids: [] },
      total_questions: 0,
      started_at: now.toISOString(),
    })
    .select('id')
    .single()
  if (session.error) throw new Error(`session: ${session.error.message}`)
  const code = await admin.from('internal_exam_codes').insert({
    code: `AN-${student.slice(0, 8)}-${suffix}`,
    subject_id: refs.subjectId,
    student_id: student,
    issued_by: people.admin?.id,
    organization_id: orgId,
    sitting_entry_id: entry.data.id,
    expires_at: new Date(now.getTime() + 7_200_000).toISOString(),
    consumed_at: now.toISOString(),
    consumed_session_id: session.data.id,
  })
  if (code.error) throw new Error(`code: ${code.error.message}`)
  return session.data.id as string
}

async function note(session: string, student: string, text: string, deleted = false) {
  const { data, error } = await admin
    .from('exam_attempt_notes')
    .insert({
      organization_id: orgId,
      session_id: session,
      student_id: student,
      author_id: people.ins?.id,
      note: text,
      ...(deleted ? { deleted_at: new Date().toISOString(), deleted_by: people.admin?.id } : {}),
    })
    .select('id')
    .single()
  if (error) throw new Error(`note: ${error.message}`)
  return data.id as string
}

async function get(key: string, sessionId: string) {
  const p = people[key] as { id: string; email: string }
  await signInAs(p.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(p.id))
  const { GET } = await import('./route')
  return GET(
    new Request(`http://localhost/api/invigilation/attempt-notes?sessionId=${sessionId}`) as never,
  )
}

describe('GET /api/invigilation/attempt-notes (A18, app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-an ${suffix}`, slug: `int-an-${suffix}` })
    await mk('admin', 'admin')
    await mk('ins', 'instructor')
    await mk('other', 'instructor')
    await mk('stu1', 'student')
    await mk('stu2', 'student')
    await mk('stu3', 'student')
    refs = await seedReferenceData({
      admin,
      subjectCode: `AN${suffix}`,
      subjectName: `AN ${suffix}`,
      topicCode: `AN${suffix}-01`,
      topicName: `AN Topic ${suffix}`,
    })
    ownSession = await seedAttempt(people.ins?.id as string, people.stu1?.id as string)
    foreignSession = await seedAttempt(people.other?.id as string, people.stu2?.id as string)
    capSession = await seedAttempt(people.ins?.id as string, people.stu3?.id as string)
    await note(ownSession, people.stu1?.id as string, NOTES)
    deletedNoteId = await note(ownSession, people.stu1?.id as string, 'deleted one', true)
    const rows = Array.from({ length: 501 }, (_, i) => ({
      organization_id: orgId,
      session_id: capSession,
      student_id: people.stu3?.id,
      author_id: people.ins?.id,
      note: `cap ${i}`,
    }))
    const ins = await admin.from('exam_attempt_notes').insert(rows)
    if (ins.error) throw new Error(`cap notes: ${ins.error.message}`)
  }, 120_000)

  afterAll(async () => {
    const errors: string[] = []
    try {
      await cleanupTestData({
        admin,
        orgId,
        userIds: Object.values(people).map((p) => p.id),
      })
    } catch (e) {
      errors.push(`cleanupTestData: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (errors.length === 0) {
      try {
        await cleanupReferenceData({ admin, refs: [refs] })
      } catch (e) {
        errors.push(`cleanupReferenceData: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (errors.length > 0) throw new Error(`afterAll: ${errors.join('; ')}`)
  }, 60_000)

  it('returns 200 and the live rows to the invigilator of the sitting', async () => {
    const res = await get('ins', ownSession)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { notes: { id: string; text: string }[]; totalCount: number }
    expect(body.notes.map((n) => n.text)).toEqual([NOTES])
    expect(body.totalCount).toBe(1)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('returns 200 to an admin of the organization', async () => {
    expect((await get('admin', ownSession)).status).toBe(200)
  })

  it('omits a soft-deleted note', async () => {
    const body = (await (await get('ins', ownSession)).json()) as { notes: { id: string }[] }
    expect(body.notes.map((n) => n.id)).not.toContain(deletedNoteId)
  })

  it("returns 404 not_found for another invigilator's session", async () => {
    const res = await get('ins', foreignSession)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
  })

  it('returns 403 forbidden for a student', async () => {
    const res = await get('stu1', ownSession)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'forbidden' })
  })

  it('caps at 500 rows with the full totalCount', async () => {
    const body = (await (await get('ins', capSession)).json()) as {
      notes: unknown[]
      totalCount: number
    }
    expect(body.notes).toHaveLength(500)
    expect(body.totalCount).toBe(501)
  })
})
