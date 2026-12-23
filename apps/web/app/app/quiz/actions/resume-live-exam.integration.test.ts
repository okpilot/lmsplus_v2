// App-layer integration tier (#925 §7) — draft delete and resume during a live internal exam (#1397).
// A tab opened before the exam still posts the action; the draft is hidden by RLS, so the
// action must name the exam instead of reporting success or "not found".
import type { Json } from '@repo/db/types'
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
import { deleteDraft } from './draft-delete'
import { resumeQuizSession } from './resume'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const email = `int-resume-live-${suffix}@test.local`
const password = 'test-pass-123'

let orgId: string
let studentId: string
let refs: ReferenceIds
let questionIds: string[]

async function seedDraft(): Promise<string> {
  const { data, error } = await admin
    .from('quiz_drafts')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      question_ids: questionIds,
      answers: {} as Json,
      current_index: 0,
      session_config: { sessionId: '00000000-0000-4000-a000-000000000002' },
    })
    .select('id')
    .single()
  if (error) throw new Error(`seedDraft: ${error.message}`)
  return data.id
}

async function startLiveExam(ageSeconds = 0): Promise<string> {
  const { data, error } = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: studentId,
      mode: 'internal_exam',
      subject_id: refs.subjectId,
      config: { question_ids: questionIds },
      total_questions: questionIds.length,
      time_limit_seconds: 3600,
      started_at: new Date(Date.now() - ageSeconds * 1000).toISOString(),
    })
    .select('id')
    .single()
  if (error) throw new Error(`startLiveExam: ${error.message}`)
  return data.id
}

async function endExam(id: string): Promise<void> {
  const { error } = await admin
    .from('quiz_sessions')
    .update({ ended_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw new Error(`endExam: ${error.message}`)
}

async function draftExists(draftId: string): Promise<boolean> {
  const { data, error } = await admin.from('quiz_drafts').select('id').eq('id', draftId)
  if (error) throw new Error(`draftExists: ${error.message}`)
  return (data?.length ?? 0) > 0
}

describe('draft delete and resume during a live internal exam (app-layer integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({
      admin,
      name: `int-resume-live ${suffix}`,
      slug: `int-resume-live-${suffix}`,
    })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    refs = await seedReferenceData({
      admin,
      subjectCode: `RL_${suffix}`,
      subjectName: `Resume Live Subject ${suffix}`,
      topicCode: `RL_${suffix}_T1`,
      topicName: `Resume Live Topic ${suffix}`,
    })
    await seedQuestions({
      admin,
      orgId,
      createdBy: studentId,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 3,
    })
    const { data, error } = await admin
      .from('questions')
      .select('id')
      .eq('subject_id', refs.subjectId)
      .eq('status', 'active')
    if (error) throw new Error(`seed questions lookup: ${error.message}`)
    questionIds = (data ?? []).map((q) => q.id)
  })

  afterAll(async () => {
    await cleanupTestData({ admin, orgId, userIds: [studentId] })
    await cleanupReferenceData({ admin, refs: [refs] })
  })

  afterEach(async () => {
    await clearActiveSessions({ admin, studentIds: [studentId], label: 'resume-live' })
    const { error } = await admin
      .from('quiz_drafts')
      .delete()
      .eq('student_id', studentId)
      .select('id')
    if (error) throw new Error(`clearDrafts: ${error.message}`)
  })

  it('refuses a draft delete while the exam is live, keeps the draft, deletes it after the exam', async () => {
    await signInAs(email, password)
    const draftId = await seedDraft()
    const examId = await startLiveExam()

    expect(await deleteDraft({ draftId })).toEqual({ success: false })
    expect(await draftExists(draftId)).toBe(true)

    await endExam(examId)
    expect(await deleteDraft({ draftId })).toEqual({ success: true })
    expect(await draftExists(draftId)).toBe(false)
  })

  it('names the live exam on resume and keeps the draft', async () => {
    await signInAs(email, password)
    const draftId = await seedDraft()
    const examId = await startLiveExam()

    const resume = await resumeQuizSession({ draftId })
    expect(resume).toEqual({
      success: false,
      error: 'An internal exam is running. Finish it first.',
    })
    expect(await draftExists(draftId)).toBe(true)
    await endExam(examId)
  })

  it('keeps refusing resume after the exam time is over while the attempt is open', async () => {
    await signInAs(email, password)
    const draftId = await seedDraft()
    await startLiveExam(7200)

    const resume = await resumeQuizSession({ draftId })

    expect(resume).toEqual({
      success: false,
      error: 'An internal exam is running. Finish it first.',
    })
    expect(await draftExists(draftId)).toBe(true)
  })

  it('still reports an unknown draft as not found when no exam is live', async () => {
    await signInAs(email, password)
    const resume = await resumeQuizSession({ draftId: '00000000-0000-4000-a000-0000000000aa' })
    expect(resume).toEqual({ success: false, error: 'Saved quiz not found.' })
  })
})
