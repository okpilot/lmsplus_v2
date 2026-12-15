import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { backdateSession, RIGHT } from './finish-fixture'
import {
  insertSession,
  type ProgressFixture,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { saveAndFinish } from './save-and-finish'

// #1397: a live INTERNAL exam closes the student's own history reads at the row level.
// Fixture: smart_review session A ended with answers (writes responses, graded answers and
// fsrs cards) + a draft + comments; B = the live exam.

type Table =
  | 'quiz_session_answers'
  | 'fsrs_cards'
  | 'quiz_drafts'
  | 'question_comments'
  | 'student_responses'
  | 'quiz_session_progress'

describe('live internal exam closes the history tables for the student', () => {
  let f: ProgressFixture
  let ownCommentId = ''
  let otherCommentId = ''

  const q = (i: number) => f.mcIds[i] ?? ''

  beforeAll(async () => {
    f = await setupProgressFixture('liveexamrls')
    const sid = await startPractice(f, 'smart_review', [q(0), q(1)])
    await saveAndFinish(f.student, sid, [
      { questionId: q(0), answer: RIGHT.mc },
      { questionId: q(1), answer: RIGHT.mc },
    ])
    const { data: otherSid, error: oErr } = await f.other.rpc('start_quiz_session', {
      p_mode: 'quick_quiz',
      p_subject_id: null,
      p_topic_id: null,
      p_question_ids: [q(3)],
    })
    if (oErr || typeof otherSid !== 'string') throw new Error(`other start: ${oErr?.message}`)
    await saveAndFinish(f.other, otherSid, [{ questionId: q(3), answer: RIGHT.mc }])
    const { error: dErr } = await f.admin.from('quiz_drafts').insert({
      student_id: f.studentId,
      organization_id: f.orgId,
      question_ids: [q(0)],
    })
    if (dErr) throw new Error(`seed draft: ${dErr.message}`)
    const ins = async (userId: string, body: string) => {
      const { data, error } = await f.admin
        .from('question_comments')
        .insert({ question_id: q(0), user_id: userId, body })
        .select('id')
        .single()
      if (error || !data) throw new Error(`seed comment: ${error?.message}`)
      return String(data.id)
    }
    ownCommentId = await ins(f.studentId, 'own comment')
    otherCommentId = await ins(f.otherStudentId, 'comment of a classmate that may hold an answer')
  })

  afterEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  afterAll(async () => {
    await f.admin
      .from('question_comments')
      .delete()
      .in('id', [ownCommentId, otherCommentId])
      .select('id')
    await f.teardown()
  })

  async function liveExam(mode: 'internal_exam' | 'mock_exam' | 'vfr_rt_exam', ageSeconds = 0) {
    const id = await insertSession({ f, mode, questionIds: [q(2)], timeLimitSeconds: 3600 })
    if (ageSeconds) await backdateSession(f, id, ageSeconds)
    return id
  }

  async function endSession(id: string) {
    const { error } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw new Error(`endSession: ${error.message}`)
  }

  /** Rows of `table` for the student, through `client`. quiz_session_answers has no student column. */
  async function read(client: SupabaseClient, table: Table, studentId: string) {
    if (table === 'quiz_session_answers') {
      const { data: sessions, error: sErr } = await f.admin
        .from('quiz_sessions')
        .select('id')
        .eq('student_id', studentId)
      if (sErr) throw new Error(`sessions: ${sErr.message}`)
      const ids = (sessions ?? []).map((r) => String(r.id))
      const { data, error } = await client.from(table).select('id').in('session_id', ids)
      if (error) throw new Error(`${table}: ${error.message}`)
      return data ?? []
    }
    const col = table === 'question_comments' ? 'user_id' : 'student_id'
    // quiz_session_progress has no id column; its primary key starts with session_id.
    const key = table === 'quiz_session_progress' ? 'session_id' : 'id'
    const { data, error } = await client.from(table).select(key).eq(col, studentId)
    if (error) throw new Error(`${table}: ${error.message}`)
    return data ?? []
  }

  const visible = read
  /** Non-vacuity: the service role sees rows the student would otherwise read. */
  const stored = (table: Table, studentId: string) => read(f.admin, table, studentId)

  const TABLES: Table[] = [
    'quiz_session_answers',
    'fsrs_cards',
    'quiz_drafts',
    'question_comments',
    'student_responses',
    'quiz_session_progress',
  ]

  describe.each(TABLES)('AC5: %s', (table) => {
    it('stores rows for the student', async () => {
      const rows = await stored(table, f.studentId)
      expect(rows.length).toBeGreaterThan(0)
    })

    it('hides the rows from the student while an internal exam is live', async () => {
      const stock = await stored(table, f.studentId)
      expect(stock.length).toBeGreaterThan(0)
      await liveExam('internal_exam')
      expect(await visible(f.student, table, f.studentId)).toEqual([])
    })

    it('shows the rows again once the internal exam has finished', async () => {
      const id = await liveExam('internal_exam')
      await endSession(id)
      const rows = await visible(f.student, table, f.studentId)
      expect(rows.length).toBe((await stored(table, f.studentId)).length)
    })

    it('shows the rows after the internal exam deadline although it is not ended', async () => {
      await insertSession({
        f,
        mode: 'internal_exam',
        questionIds: [q(2)],
        timeLimitSeconds: 60,
      }).then((id) => backdateSession(f, id, 600))
      const rows = await visible(f.student, table, f.studentId)
      expect(rows.length).toBeGreaterThan(0)
    })

    it.each(['mock_exam', 'vfr_rt_exam'] as const)(
      'shows the rows while a %s is live',
      async (mode) => {
        await liveExam(mode)
        const rows = await visible(f.student, table, f.studentId)
        expect(rows.length).toBeGreaterThan(0)
      },
    )

    it('shows the rows while a practice session is live', async () => {
      await startPractice(f, 'quick_quiz', [q(3)])
      const rows = await visible(f.student, table, f.studentId)
      expect(rows.length).toBeGreaterThan(0)
    })

    it("keeps the rows readable while another student's internal exam is live", async () => {
      await f.admin.from('quiz_sessions').insert({
        organization_id: f.orgId,
        student_id: f.otherStudentId,
        mode: 'internal_exam',
        config: { question_ids: [q(2)], pass_mark: 75 },
        total_questions: 1,
        time_limit_seconds: 3600,
      })
      const rows = await visible(f.student, table, f.studentId)
      expect(rows.length).toBeGreaterThan(0)
    })
  })

  describe('AC5: question_comments of other students', () => {
    it("hides a classmate's comment from a student with a live internal exam", async () => {
      const { data: before } = await f.student
        .from('question_comments')
        .select('id')
        .eq('id', otherCommentId)
      expect(before).toEqual([{ id: otherCommentId }])
      await liveExam('internal_exam')
      const { data, error } = await f.student
        .from('question_comments')
        .select('id')
        .eq('id', otherCommentId)
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it('keeps the comment of a classmate visible to the other student while only the first has a live exam', async () => {
      await liveExam('internal_exam')
      const { data, error } = await f.other
        .from('question_comments')
        .select('id')
        .eq('id', ownCommentId)
      expect(error).toBeNull()
      expect(data).toEqual([{ id: ownCommentId }])
    })
  })

  describe('AC5: staff reading students', () => {
    async function asStaff(run: () => Promise<void>) {
      const { error } = await f.admin
        .from('users')
        .update({ role: 'admin' })
        .eq('id', f.otherStudentId)
      expect(error).toBeNull()
      try {
        await run()
      } finally {
        await f.admin
          .from('users')
          .update({ role: 'student' })
          .eq('id', f.otherStudentId)
          .select('id')
      }
    }

    it("lets staff with an own live internal exam read a student's responses", async () => {
      await asStaff(async () => {
        const stock = await stored('student_responses', f.studentId)
        expect(stock.length).toBeGreaterThan(0)
        await f.admin.from('quiz_sessions').insert({
          organization_id: f.orgId,
          student_id: f.otherStudentId,
          mode: 'internal_exam',
          config: { question_ids: [q(2)], pass_mark: 75 },
          total_questions: 1,
          time_limit_seconds: 3600,
        })
        const rows = await visible(f.other, 'student_responses', f.studentId)
        expect(rows.length).toBe(stock.length)
      })
    })

    it("lets staff without a live exam read a student's responses", async () => {
      await asStaff(async () => {
        const rows = await visible(f.other, 'student_responses', f.studentId)
        expect(rows.length).toBe((await stored('student_responses', f.studentId)).length)
      })
    })

    it("hides the staff account's own responses while its own internal exam is live", async () => {
      await asStaff(async () => {
        expect((await stored('student_responses', f.otherStudentId)).length).toBeGreaterThan(0)
        const { error } = await f.admin.from('quiz_sessions').insert({
          organization_id: f.orgId,
          student_id: f.otherStudentId,
          mode: 'internal_exam',
          config: { question_ids: [q(2)], pass_mark: 75 },
          total_questions: 1,
          time_limit_seconds: 3600,
        })
        expect(error).toBeNull()
        expect(await visible(f.other, 'student_responses', f.otherStudentId)).toEqual([])
      })
    })
  })
})
