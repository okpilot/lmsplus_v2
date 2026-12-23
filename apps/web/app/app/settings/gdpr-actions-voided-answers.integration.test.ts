// The own export lists no result of a voided attempt; the staff export keeps it (R-ASSESS-04, R-ASSESS-08).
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
import { exportStudentData } from '../admin/students/actions/export-student-data'
import { exportMyData } from './gdpr-actions'

const NOTE =
  'One or more of your exam attempts are voided, for example because of misconduct or a technical problem. Their results are not listed. voided_exam_answers is the section for your answers in them, without right or wrong. An event with such a result is not listed in audit_events. Your training organisation can give you the rest.'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = `int-gdpr-void-${suffix}@test.local`
const adminEmail = `int-gdpr-void-adm-${suffix}@test.local`
const cleanEmail = `int-gdpr-void-none-${suffix}@test.local`

let orgId = ''
let studentId = ''
let adminId = ''
let cleanId = ''
let refs: ReferenceIds | null = null
let questionIds: string[] = []
let voidedId = ''
let normalId = ''

async function seedAttempt(
  mode: 'internal_exam' | 'quick_quiz',
  subjectId: string,
  ownerId = studentId,
) {
  const session = await admin
    .from('quiz_sessions')
    .insert({
      organization_id: orgId,
      student_id: ownerId,
      mode,
      subject_id: subjectId,
      config: { pass_mark: 75, question_ids: questionIds },
      total_questions: 1,
      started_at: new Date(Date.now() - 600_000).toISOString(),
      ended_at: new Date(Date.now() - 300_000).toISOString(),
    })
    .select('id')
    .single()
  if (session.error || !session.data) throw new Error(`session: ${session.error?.message}`)
  const sessionId = session.data.id as string
  const row = {
    session_id: sessionId,
    question_id: questionIds[0] as string,
    selected_option_id: 'b',
    is_correct: true,
    response_time_ms: 1000,
  }
  const answer = await admin.from('quiz_session_answers').insert(row)
  if (answer.error) throw new Error(`answer: ${answer.error.message}`)
  const response = await admin
    .from('student_responses')
    .insert({ ...row, organization_id: orgId, student_id: ownerId })
  if (response.error) throw new Error(`response: ${response.error.message}`)
  // The result event, in the shape the finish of an attempt writes it.
  const event = await admin.from('audit_events').insert({
    organization_id: orgId,
    actor_id: ownerId,
    actor_role: 'student',
    event_type: mode === 'internal_exam' ? 'internal_exam.completed' : 'quiz_session.completed',
    resource_type: 'quiz_session',
    resource_id: sessionId,
    metadata: { score: 100, correct_count: 1, passed: true },
  })
  if (event.error) throw new Error(`event: ${event.error.message}`)
  return sessionId
}

describe('exportMyData with a voided attempt (integration)', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `gdpr void ${suffix}`, slug: `gdpr-void-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    adminId = await createTestUser({ admin, orgId, email: adminEmail, password, role: 'admin' })
    cleanId = await createTestUser({ admin, orgId, email: cleanEmail, password, role: 'student' })
    refs = await seedReferenceData({
      admin,
      subjectCode: `GV_${suffix}`,
      subjectName: `GV Subject ${suffix}`,
      topicCode: `GV_${suffix}_T1`,
      topicName: `GV Topic ${suffix}`,
    })
    const seeded = await seedQuestions({
      admin,
      orgId,
      createdBy: studentId,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 1,
    })
    questionIds = seeded.questionIds
    voidedId = await seedAttempt('internal_exam', refs.subjectId)
    normalId = await seedAttempt('quick_quiz', refs.subjectId)
    await seedAttempt('quick_quiz', refs.subjectId, cleanId)
    const voided = await admin
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString() })
      .eq('id', voidedId)
      .select('id')
    if (voided.error || voided.data.length !== 1) {
      throw new Error(`void: ${voided.error?.message ?? 'no row'}`)
    }
  })

  afterAll(async () => {
    if (orgId)
      await cleanupTestData({
        admin,
        orgId,
        userIds: [studentId, adminId, cleanId].filter(Boolean),
      })
    if (refs) await cleanupReferenceData({ admin, refs: [refs] })
  })

  it('lists the voided answers without their result and keeps the other answers with it', async () => {
    await signInAs(email, password)

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    const { data } = result
    expect(data.warnings).toEqual([])
    const voided = data.voided_exam_answers ?? []
    expect(voided.map((r) => [r.source, r.session_id, r.selected_option_id]).sort()).toEqual([
      ['quiz_session_answers', voidedId, 'b'],
      ['student_responses', voidedId, 'b'],
    ])
    for (const row of voided) expect(row).not.toHaveProperty('is_correct')
    expect(data.quiz_answers.map((r) => [r.session_id, r.is_correct])).toEqual([[normalId, true]])
    expect(data.student_responses.map((r) => [r.session_id, r.is_correct])).toEqual([
      [normalId, true],
    ])
    expect(data.notes).toEqual([NOTE])
  })

  it('adds no voided section and no note for a student with no voided attempt', async () => {
    await signInAs(cleanEmail, password)

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    expect(result.data.quiz_sessions).toHaveLength(1)
    expect(result.data.warnings).toEqual([])
    expect(result.data).not.toHaveProperty('voided_exam_answers')
    expect(result.data).not.toHaveProperty('notes')
  })

  it('lists no result event of the voided attempt in the own export', async () => {
    await signInAs(email, password)

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    const events = result.data.audit_events
    const ofAttempts = events.filter((e) => [voidedId, normalId].includes(e.resource_id ?? ''))
    expect(ofAttempts.map((e) => e.resource_id)).toEqual([normalId])
  })

  it('lists the result event of the voided attempt and no note in the staff export', async () => {
    await signInAs(adminEmail, password)

    const result = await exportStudentData({ userId: studentId })

    expect(result.success).toBe(true)
    if (!result.success) throw new Error(result.error)
    const events = result.data.audit_events.filter((e) => e.resource_id === voidedId)
    expect(events.map((e) => e.event_type)).toEqual(['internal_exam.completed'])
    expect(result.data).not.toHaveProperty('notes')
  })
})
