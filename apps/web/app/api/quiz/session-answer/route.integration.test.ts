// App-layer integration tier — GET /api/quiz/session-answer against real Postgres under real RLS.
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

type Person = { id: string; email: string }
const people: Record<string, Person> = {}
let orgId = ''
let refs: ReferenceIds
let questionIds: string[] = []
let ownOpen = ''
let foreign = ''
let discarded = ''
let discovery = ''
let endedWhileLive = ''

async function mkUser(key: string): Promise<void> {
  const email = `int-sa-${key}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId, email, password, role: 'student' })
  people[key] = { id, email }
}

async function mkSession(
  key: string,
  mode: string,
  over: Record<string, unknown> = {},
): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: (people[key] as Person).id,
      mode,
      time_limit_seconds: mode === 'internal_exam' ? 3600 : null,
      ...over,
    })
    .select('id')
    .single()
  if (error) throw new Error(`session ${key}/${mode}: ${error.message}`)
  return data.id as string
}

async function mkProgress(key: string, sessionId: string, qIdx: number, answer: unknown) {
  const { error } = await admin.from('quiz_session_progress').insert({
    session_id: sessionId,
    question_id: questionIds[qIdx] as string,
    student_id: (people[key] as Person).id,
    answer,
    answered_at: new Date().toISOString(),
  })
  if (error) throw new Error(`progress: ${error.message}`)
}

async function call(key: string, sessionId: string, questionId: string) {
  const p = people[key] as Person
  await signInAs(p.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(p.id))
  const { GET } = await import('./route')
  const res = await GET(
    new Request(
      `http://localhost/api/quiz/session-answer?sessionId=${sessionId}&questionId=${questionId}`,
    ) as never,
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('GET /api/quiz/session-answer (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-sa ${suffix}`, slug: `int-sa-${suffix}` })
    for (const k of ['own', 'other', 'disc', 'live', 'dmode']) await mkUser(k)
    refs = await seedReferenceData({
      admin,
      subjectCode: `SA_${suffix}`,
      subjectName: `Session Answer ${suffix}`,
      topicCode: `SA_${suffix}_T1`,
      topicName: `Session Answer Topic ${suffix}`,
    })
    const seeded = await seedQuestions({
      admin,
      orgId,
      createdBy: (people.own as Person).id,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 3,
    })
    questionIds = seeded.questionIds

    ownOpen = await mkSession('own', 'quick_quiz')
    await mkProgress('own', ownOpen, 0, { selected: 'own-a' })
    await mkProgress('own', ownOpen, 1, { selected: 'own-b' })

    foreign = await mkSession('other', 'quick_quiz')
    await mkProgress('other', foreign, 0, { selected: 'foreign-a' })

    discarded = await mkSession('disc', 'quick_quiz', { deleted_at: new Date().toISOString() })
    await mkProgress('disc', discarded, 0, { selected: 'disc-a' })

    discovery = await mkSession('dmode', 'discovery')
    await mkProgress('dmode', discovery, 0, { selected: 'disc-mode-a' })

    // Ended practice session while the same student has a live internal exam: answers blank (#1397).
    endedWhileLive = await mkSession('live', 'quick_quiz', { ended_at: new Date().toISOString() })
    await mkProgress('live', endedWhileLive, 0, { selected: 'live-a' })
    await mkSession('live', 'internal_exam')
  }, 120_000)

  afterAll(async () => {
    await cleanupTestData({
      admin,
      orgId,
      userIds: Object.values(people).map((p) => p.id),
    })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 60_000)

  it('returns the own saved answer for the asked question only', async () => {
    const { status, body } = await call('own', ownOpen, questionIds[1] as string)
    expect(status).toBe(200)
    expect(body).toEqual({ status: 'open', answer: { selected: 'own-b' } })
  })

  it('returns answer null for a question with no progress row', async () => {
    const { status, body } = await call('own', ownOpen, questionIds[2] as string)
    expect(status).toBe(200)
    expect(body).toEqual({ status: 'open', answer: null })
  })

  it('returns 404 for another student session', async () => {
    const { status, body } = await call('own', foreign, questionIds[0] as string)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  it('returns 404 for the own Discovery session', async () => {
    const { status, body } = await call('dmode', discovery, questionIds[0] as string)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'not_found' })
  })

  it('returns status discarded for the own soft-deleted session', async () => {
    const { status, body } = await call('disc', discarded, questionIds[0] as string)
    expect(status).toBe(200)
    expect(body.status).toBe('discarded')
  })

  it('blanks the answer of an ended session while a live internal exam exists', async () => {
    const { status, body } = await call('live', endedWhileLive, questionIds[0] as string)
    expect(status).toBe(200)
    expect(body).toEqual({ status: 'ended', answer: null })
  })

  it('never returns an answer key field', async () => {
    const { body } = await call('own', ownOpen, questionIds[0] as string)
    expect(Object.keys(body).sort()).toEqual(['answer', 'status'])
    expect(JSON.stringify(body)).not.toMatch(/correct/i)
  })
})
