// App-layer integration tier (#925) — hasLiveInternalExam / get_live_internal_exam (#1397),
// the real helper against real Postgres under a real session.
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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
import { hasLiveInternalExam } from './live-internal-exam'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = `int-lie-${suffix}@test.local`

let orgId: string
let studentId: string
let refs: ReferenceIds
let questionId: string

async function liveNow() {
  await signInAs(email, password)
  return hasLiveInternalExam(await createServerSupabaseClient())
}

async function insertSession(mode: 'internal_exam' | 'quick_quiz', endedAt: string | null) {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      mode,
      config: { question_ids: [questionId], pass_mark: 75 },
      total_questions: 1,
      time_limit_seconds: mode === 'internal_exam' ? 3600 : null,
      ended_at: endedAt,
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`insert session: ${error?.message}`)
  return String(data.id)
}

describe('hasLiveInternalExam (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-lie ${suffix}`, slug: `int-lie-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    refs = await seedReferenceData({
      admin,
      subjectCode: `LI_${suffix}`,
      subjectName: `LIE Subject ${suffix}`,
      topicCode: `LI_${suffix}_T1`,
      topicName: `LIE Topic ${suffix}`,
    })
    const seeded = await seedQuestions({
      admin,
      orgId,
      createdBy: studentId,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 1,
    })
    questionId = seeded.questionIds[0] ?? ''
  })

  afterAll(async () => {
    if (orgId) {
      await cleanupTestData({ admin, orgId, userIds: [studentId].filter((id) => id.length > 0) })
    }
    if (refs) await cleanupReferenceData({ admin, refs: [refs] })
  })

  it('is false when the student has no session', async () => {
    expect(await liveNow()).toBe(false)
  })

  it('is false while only a practice session is live', async () => {
    const id = await insertSession('quick_quiz', null)
    expect(await liveNow()).toBe(false)
    const { error } = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', id)
    expect(error).toBeNull()
  })

  it('is true while the internal exam is live and false again once it has ended', async () => {
    const id = await insertSession('internal_exam', null)
    expect(await liveNow()).toBe(true)
    const { error } = await admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', id)
    expect(error).toBeNull()
    expect(await liveNow()).toBe(false)
  })
})
