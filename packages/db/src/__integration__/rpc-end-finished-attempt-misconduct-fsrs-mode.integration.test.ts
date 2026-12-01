import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanupReferenceData, cleanupTestData } from './cleanup'
import { DEVICE, RIGHT, WRONG_MC } from './finish-fixture'
import { fixtureSuffix } from './fixture-suffix'
import { seedTypedQuestions, type TypedQuestionIds } from './quiz-progress-questions'
import { seedReferenceData } from './seed'
import { createTestOrg, createTestUser, getAdminClient, getAuthenticatedClient } from './setup'

const admin = getAdminClient()
const PW = 'test-pass-123'

type Row = Record<string, unknown>
type Res = { data: unknown; error: { message: string } | null }
const isRow = (d: unknown): d is Row => typeof d === 'object' && d !== null && !Array.isArray(d)
const must = (r: Res, label: string): unknown => {
  expect(r.error, label).toBeNull()
  expect(r.data, label).not.toBeNull()
  return r.data
}
const one = (r: Res, label: string): Row => {
  const d = must(r, label)
  if (!isRow(d)) throw new Error(`${label}: expected row`)
  return d
}
const str = (v: unknown, label: string): string => {
  if (typeof v !== 'string') throw new Error(`${label}: expected string`)
  return v
}
const idOf = (r: Res, label: string): string => str(one(r, label).id, `${label}.id`)

/** #1778: the fsrs recompute ignores vfr_rt_exam responses (that path never writes fsrs_cards). */
describe('RPC: end_finished_attempt_misconduct fsrs recompute skips vfr_rt_exam', () => {
  const suffix = fixtureSuffix()
  let org = ''
  let refs: Awaited<ReturnType<typeof seedReferenceData>>
  let q: TypedQuestionIds
  const userIds: string[] = []

  const mk = async (tag: string, role: 'admin' | 'instructor' | 'student') => {
    const email = `fm-${tag}-${suffix}@test.local`
    const id = await createTestUser({ admin, orgId: org, email, password: PW, role })
    userIds.push(id)
    return { id, client: await getAuthenticatedClient({ email, password: PW }) }
  }

  beforeAll(async () => {
    org = await createTestOrg({ admin, name: `fm ${suffix}`, slug: `fm-${suffix}` })
    refs = await seedReferenceData({
      admin,
      subjectCode: `FM${suffix}`,
      subjectName: `Fm ${suffix}`,
      topicCode: `FM${suffix}-01`,
      topicName: `Fm Topic ${suffix}`,
    })
  }, 120_000)
  afterAll(async () => {
    await cleanupTestData({ admin, orgId: org, userIds })
    await cleanupReferenceData({ admin, refs: [refs] })
  }, 120_000)

  it('practice true, vfr_rt_exam wrong, wrong exam answer voided -> card false then true', async () => {
    const adm = await mk('a', 'admin')
    const inst = await mk('i', 'instructor')
    const stu = await mk('s', 'student')
    q = await seedTypedQuestions({ admin, orgId: org, adminId: adm.id, refs })
    const qid = q.mcIds[0] as string
    const ins = async (row: Record<string, unknown>, label: string) =>
      idOf(await admin.from('quiz_sessions').insert(row).select('id').single(), label)
    const base = { organization_id: org, student_id: stu.id, subject_id: refs.subjectId }

    const practice = await ins(
      {
        ...base,
        mode: 'quick_quiz',
        config: { question_ids: [qid] },
        total_questions: 1,
        started_at: new Date(Date.now() - 900_000).toISOString(),
      },
      'practice',
    )
    expect(
      (
        await stu.client.rpc('save_quiz_answer', {
          p_session_id: practice,
          p_question_id: qid,
          p_answer: RIGHT.mc,
          p_time_spent_ms: 1000,
          p_device_id: DEVICE,
        })
      ).error,
    ).toBeNull()
    expect(
      (await stu.client.rpc('finish_quiz_session', { p_session_id: practice, p_device_id: DEVICE }))
        .error,
    ).toBeNull()
    const card = async () => {
      const { data, error } = await admin
        .from('fsrs_cards')
        .select('last_was_correct')
        .eq('student_id', stu.id)
        .eq('question_id', qid)
        .single()
      expect(error, 'card').toBeNull()
      expect(data, 'card').not.toBeNull()
      return data?.last_was_correct
    }
    expect(await card()).toBe(true)

    const vfr = await ins(
      {
        ...base,
        mode: 'vfr_rt_exam',
        config: { question_ids: [qid] },
        total_questions: 1,
        started_at: new Date(Date.now() - 800_000).toISOString(),
        ended_at: new Date(Date.now() - 700_000).toISOString(),
      },
      'vfr',
    )
    const sr = await admin.from('student_responses').insert({
      organization_id: org,
      student_id: stu.id,
      question_id: qid,
      session_id: vfr,
      selected_option_id: 'a',
      is_correct: false,
      response_time_ms: 1000,
    })
    expect(sr.error, 'vfr response').toBeNull()
    expect(await card()).toBe(true)

    const day = new Date()
    day.setUTCHours(23, 0, 0, 0)
    const sittingId = idOf(
      await admin
        .from('exam_sittings')
        .insert({
          organization_id: org,
          scheduled_at: day.toISOString(),
          mode: 'remote',
          invigilator_id: inst.id,
          created_by: adm.id,
          started_at: new Date(Date.now() - 5000).toISOString(),
          started_by: adm.id,
        })
        .select('id')
        .single(),
      'sitting',
    )
    expect(
      (
        await admin
          .from('exam_sitting_candidates')
          .insert({ organization_id: org, sitting_id: sittingId, user_id: stu.id })
      ).error,
    ).toBeNull()
    const entryId = idOf(
      await admin
        .from('exam_sitting_entries')
        .insert({
          organization_id: org,
          sitting_id: sittingId,
          user_id: stu.id,
          subject_id: refs.subjectId,
        })
        .select('id')
        .single(),
      'entry',
    )
    const exam = await ins(
      {
        ...base,
        mode: 'internal_exam',
        config: { pass_mark: 75, question_ids: [qid] },
        total_questions: 1,
        started_at: new Date(Date.now() - 600_000).toISOString(),
      },
      'exam',
    )
    expect(
      (
        await admin.from('internal_exam_codes').insert({
          code: `FM${suffix}`,
          subject_id: refs.subjectId,
          student_id: stu.id,
          issued_by: adm.id,
          organization_id: org,
          sitting_entry_id: entryId,
          expires_at: new Date(Date.now() + 7_200_000).toISOString(),
          consumed_at: new Date().toISOString(),
          consumed_session_id: exam,
        })
      ).error,
    ).toBeNull()
    expect(
      (
        await stu.client.rpc('save_quiz_answer', {
          p_session_id: exam,
          p_question_id: qid,
          p_answer: WRONG_MC,
          p_time_spent_ms: 1000,
          p_device_id: DEVICE,
        })
      ).error,
    ).toBeNull()
    expect(
      (await stu.client.rpc('finish_quiz_session', { p_session_id: exam, p_device_id: DEVICE }))
        .error,
    ).toBeNull()
    expect(await card(), 'wrong exam answer -> card false before void').toBe(false)

    const r = await adm.client.rpc('end_finished_attempt_misconduct', {
      p_session_id: exam,
      p_text: 'Copied notes',
    })
    expect(r.error, 'end').toBeNull()
    expect(await card(), 'void restores practice answer; vfr excluded').toBe(true)
  }, 120_000)
})
