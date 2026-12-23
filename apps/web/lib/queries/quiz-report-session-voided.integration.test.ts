// A voided attempt: the report page still loads for the student, with no answer rows (R-ASSESS-04).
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
import { loadReportSession } from '@/lib/queries/quiz-report-session'

const admin = getAdminClient()
const suffix = fixtureSuffix()
const password = 'test-pass-123'
const email = `int-qrsv-${suffix}@test.local`

let orgId = ''
let studentId = ''
let refs: ReferenceIds | null = null
let sessionId = ''

describe('loadReportSession of a voided attempt', () => {
  beforeAll(async () => {
    orgId = await createTestOrg({ admin, name: `int-qrsv ${suffix}`, slug: `int-qrsv-${suffix}` })
    studentId = await createTestUser({ admin, orgId, email, password, role: 'student' })
    refs = await seedReferenceData({
      admin,
      subjectCode: `QV_${suffix}`,
      subjectName: `QRSV Subject ${suffix}`,
      topicCode: `QV_${suffix}_T1`,
      topicName: `QRSV Topic ${suffix}`,
    })
    const seeded = await seedQuestions({
      admin,
      orgId,
      createdBy: studentId,
      subjectId: refs.subjectId,
      topicId: refs.topicId,
      count: 2,
    })
    const session = await admin
      .from('quiz_sessions')
      .insert({
        organization_id: orgId,
        student_id: studentId,
        mode: 'internal_exam',
        subject_id: refs.subjectId,
        config: { pass_mark: 75, question_ids: seeded.questionIds },
        total_questions: 2,
        started_at: new Date(Date.now() - 600_000).toISOString(),
        ended_at: new Date(Date.now() - 300_000).toISOString(),
      })
      .select('id')
      .single()
    if (session.error || !session.data) throw new Error(`session: ${session.error?.message}`)
    sessionId = session.data.id as string
    const answers = await admin.from('quiz_session_answers').insert(
      seeded.questionIds.map((question_id) => ({
        session_id: sessionId,
        question_id,
        selected_option_id: 'b',
        is_correct: true,
        response_time_ms: 1000,
      })),
    )
    if (answers.error) throw new Error(`answers: ${answers.error.message}`)
  })

  afterAll(async () => {
    if (orgId) await cleanupTestData({ admin, orgId, userIds: [studentId].filter(Boolean) })
    if (refs) await cleanupReferenceData({ admin, refs: [refs] })
  })

  it('loads the report of a voided attempt for the student with no answer rows', async () => {
    const { count } = await admin
      .from('quiz_session_answers')
      .select('*', { count: 'exact', head: true })
      .eq('session_id', sessionId)
    expect(count).toBe(2)
    await signInAs(email, password)
    const before = await loadReportSession(sessionId)
    expect(before.ok && before.answerRows).toHaveLength(2)
    const voidIt = await admin
      .from('quiz_sessions')
      .update({ voided_at: new Date().toISOString() })
      .eq('id', sessionId)
    expect(voidIt.error).toBeNull()

    const r = await loadReportSession(sessionId)

    expect(r.ok).toBe(true)
    if (!r.ok) throw new Error('expected ok')
    expect(r.session.voided_at).not.toBeNull()
    expect(r.answerRows).toEqual([])
  })
})
