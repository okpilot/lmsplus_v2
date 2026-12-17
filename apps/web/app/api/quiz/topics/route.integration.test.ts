// App-layer integration tier — GET /api/quiz/topics against real Postgres under real RLS.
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
  seedQuestions,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = `int-qt-${suffix}@test.local`
const emailNone = `int-qt-none-${suffix}@test.local`

let orgId = ''
let studentId = ''
let studentNoneId = ''
let refs: ReferenceIds

async function get(qs: string, as: { email: string; id: string } = { email, id: studentId }) {
  await signInAs(as.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(as.id))
  const { GET } = await import('./route')
  return GET(new Request(`http://localhost/api/quiz/topics${qs}`) as never)
}

describe('GET /api/quiz/topics (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-qt ${suffix}`, slug: `int-qt-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    studentNoneId = await createTestUser({
      admin,
      orgId,
      email: emailNone,
      password,
      role: 'student',
    })
    // createTestUser enrols a student in the default course; this one is un-enrolled.
    const { error: unenrolErr } = await admin
      .from('course_enrolments')
      .update({ deleted_at: new Date().toISOString() })
      .eq('user_id', studentNoneId)
      .is('deleted_at', null)
    if (unenrolErr) throw new Error(`unenrol: ${unenrolErr.message}`)
    refs = await seedReferenceData({
      admin,
      subjectCode: `QT${suffix}`,
      subjectName: `QT ${suffix}`,
      topicCode: `QT${suffix}-01`,
      topicName: `QT Topic ${suffix}`,
      subtopicCode: `QT${suffix}-01-01`,
      subtopicName: `QT Subtopic ${suffix}`,
    })
    await seedQuestions({
      admin,
      orgId,
      createdBy: studentId,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      subtopicId: refs.subtopicId,
      count: 2,
    })
  }, 120_000)

  afterAll(async () => {
    await cleanupTestData({ admin, orgId, userIds: [studentId, studentNoneId] })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 60_000)

  it('returns 200 with the seeded topic and its subtopic for an enrolled student', async () => {
    const res = await get(`?subjectId=${refs.subjectId}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = (await res.json()) as {
      topics: { id: string; subtopics: { id: string }[] }[]
    }
    expect(body.topics.map((t) => t.id)).toEqual([refs.topicId])
    expect(body.topics[0]?.subtopics.map((s) => s.id)).toEqual([refs.subtopicId])
  })

  it('returns 200 with an empty list for a subject that does not exist', async () => {
    const res = await get('?subjectId=00000000-0000-4000-a000-0000000000ff')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ topics: [] })
  })

  it('returns 200 with an empty list for a student without enrolment in the subject course (RLS)', async () => {
    const res = await get(`?subjectId=${refs.subjectId}`, { email: emailNone, id: studentNoneId })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ topics: [] })
  })

  it('returns 400 for a malformed subjectId', async () => {
    expect((await get('?subjectId=nope')).status).toBe(400)
  })
})
