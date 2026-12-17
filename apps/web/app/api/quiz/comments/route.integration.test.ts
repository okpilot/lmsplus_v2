// App-layer integration tier — GET /api/quiz/comments against real Postgres under real RLS.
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

const people: Record<string, { id: string; email: string }> = {}
let orgId = ''
let otherOrgId = ''
let refs: ReferenceIds
let questionId = ''

async function mk(key: string, org: string) {
  const email = `int-qc-${key}-${suffix}@test.local`
  const id = await createTestUser({ admin, orgId: org, email, password, role: 'student' })
  people[key] = { id, email }
}

async function comment(body: string, deleted = false) {
  const { error } = await admin.from('question_comments').insert({
    question_id: questionId,
    user_id: people.own?.id,
    body,
    deleted_at: deleted ? new Date().toISOString() : null,
  })
  if (error) throw new Error(`comment: ${error.message}`)
}

async function get(key: string) {
  const p = people[key] as { id: string; email: string }
  await signInAs(p.email, password)
  const jar = (globalThis as unknown as { __integrationCookieJar: Map<string, string> })
    .__integrationCookieJar
  jar.set(CONSENT_COOKIE, buildConsentCookieValue(p.id))
  const { GET } = await import('./route')
  return GET(new Request(`http://localhost/api/quiz/comments?questionId=${questionId}`) as never)
}

describe('GET /api/quiz/comments (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-qc ${suffix}`, slug: `int-qc-${suffix}` })
    otherOrgId = await createTestOrg({
      admin,
      name: `int-qc-b ${suffix}`,
      slug: `int-qc-b-${suffix}`,
    })
    await mk('own', orgId)
    await mk('foreign', otherOrgId)
    refs = await seedReferenceData({
      admin,
      subjectCode: `QC${suffix}`,
      subjectName: `QC ${suffix}`,
      topicCode: `QC${suffix}-01`,
      topicName: `QC Topic ${suffix}`,
    })
    const seeded = await seedQuestions({
      admin,
      orgId,
      createdBy: people.own?.id as string,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 1,
    })
    questionId = seeded.questionIds[0] as string
    await comment(`live ${suffix}`)
    await comment(`removed ${suffix}`, true)
  }, 120_000)

  afterAll(async () => {
    const errors: string[] = []
    try {
      const del = await admin
        .from('question_comments')
        .delete()
        .eq('question_id', questionId)
        .select('id')
      if (del.error) throw new Error(del.error.message)
    } catch (e) {
      errors.push(`question_comments: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupTestData({
        admin,
        orgId,
        userIds: people.own ? [people.own.id] : [],
      })
    } catch (e) {
      errors.push(`cleanupTestData: ${e instanceof Error ? e.message : String(e)}`)
    }
    try {
      await cleanupTestData({
        admin,
        orgId: otherOrgId,
        userIds: people.foreign ? [people.foreign.id] : [],
      })
    } catch (e) {
      errors.push(`cleanupTestData other org: ${e instanceof Error ? e.message : String(e)}`)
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

  it('returns 200 with the live comment of the own organisation and omits the soft-deleted one', async () => {
    const stored = await admin.from('question_comments').select('id').eq('question_id', questionId)
    expect(stored.data).toHaveLength(2)

    const res = await get('own')
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    const body = (await res.json()) as { comments: { body: string }[] }
    expect(body.comments.map((c) => c.body)).toEqual([`live ${suffix}`])
  })

  it('returns an empty list to a student of another organisation, as the RLS decides', async () => {
    const stored = await admin.from('question_comments').select('id').eq('question_id', questionId)
    expect(stored.data?.length).toBeGreaterThan(0)

    const res = await get('foreign')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ comments: [] })
  })
})
