// App-layer integration tier (#925) — hasLiveInternalExam / get_live_internal_exam (#1397),
// the real helper against real Postgres under a real session.
import { createServerSupabaseClient } from '@repo/db/server'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanupReferenceData,
  cleanupTestData,
  clearActiveSessions,
  createTestOrg,
  createTestUser,
  fixtureSuffix,
  getAdminClient,
  type ReferenceIds,
  seedQuestions,
  seedReferenceData,
  signInAs,
} from '@/lib/integration-support/harness'
import { getLiveInternalExamState, hasLiveInternalExam } from './live-internal-exam'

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

async function stateNow() {
  await signInAs(email, password)
  return getLiveInternalExamState(
    await createServerSupabaseClient(),
    AbortSignal.timeout(10_000),
    studentId,
  )
}

async function insertSession(
  mode: 'internal_exam' | 'quick_quiz',
  endedAt: string | null,
  opts: { startedAt?: string; extraSeconds?: number } = {},
) {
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
      ...(opts.startedAt ? { started_at: opts.startedAt } : {}),
      ...(opts.extraSeconds ? { extra_seconds: opts.extraSeconds } : {}),
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`insert session: ${error?.message}`)
  return String(data.id)
}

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

afterEach(async () => {
  await clearActiveSessions({ admin, studentIds: [studentId], label: 'live-internal-exam' })
})

describe('hasLiveInternalExam (app-layer integration)', () => {
  it('is false when the student has no session', async () => {
    expect(await liveNow()).toBe(false)
  })

  it('is false while only a practice session is live', async () => {
    await insertSession('quick_quiz', null)
    expect(await liveNow()).toBe(false)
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

describe('getLiveInternalExamState (app-layer integration)', () => {
  // Time limit is 3600 s, grace 30 s: 10 minutes either side of the deadline.
  const secondsAgo = (n: number) => new Date(Date.now() - n * 1000).toISOString()

  it('gives the open internal exam as not overdue while it is inside its time', async () => {
    const id = await insertSession('internal_exam', null, { startedAt: secondsAgo(600) })
    expect(await stateNow()).toEqual({ sessionId: id, overdue: false })
  })

  it('gives the open internal exam as overdue once its deadline and grace have passed', async () => {
    const id = await insertSession('internal_exam', null, { startedAt: secondsAgo(4200) })
    expect(await stateNow()).toEqual({ sessionId: id, overdue: true })
  })

  it('gives the same attempt as not overdue when extra time moves the deadline past now', async () => {
    const id = await insertSession('internal_exam', null, { startedAt: secondsAgo(4200) })
    expect(await stateNow()).toEqual({ sessionId: id, overdue: true })
    const { error } = await admin.from('quiz_sessions').update({ extra_seconds: 1800 }).eq('id', id)
    expect(error).toBeNull()
    expect(await stateNow()).toEqual({ sessionId: id, overdue: false })
  })

  it('gives an overdue attempt as not overdue when asked for another student', async () => {
    const id = await insertSession('internal_exam', null, { startedAt: secondsAgo(4200) })
    expect(await stateNow()).toEqual({ sessionId: id, overdue: true })

    const state = await getLiveInternalExamState(
      await createServerSupabaseClient(),
      AbortSignal.timeout(10_000),
      crypto.randomUUID(),
    )

    expect(state).toEqual({ sessionId: id, overdue: false })
  })

  it('gives null when the student has no open internal exam', async () => {
    expect(await stateNow()).toBeNull()
  })
})
