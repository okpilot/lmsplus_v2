import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import {
  backdateSession,
  claimSession,
  OTHER_DEVICE,
  RIGHT,
  saveAnswer,
  saveViewedOnly,
} from './finish-fixture'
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
    const errors: string[] = []
    try {
      const { error } = await f.admin
        .from('question_comments')
        .delete()
        .in('id', [ownCommentId, otherCommentId])
        .select('id')
      if (error) errors.push(`cleanup comments: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    // The teardown deletes no drafts; a draft blocks the delete of its user.
    try {
      const { error } = await f.admin
        .from('quiz_drafts')
        .delete()
        .eq('student_id', f.studentId)
        .select('id')
      if (error) errors.push(`cleanup drafts: ${error.message}`)
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    try {
      await f.teardown()
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e))
    }
    if (errors.length > 0) throw new Error(errors.join('; '))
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

    it('hides the rows after the internal exam deadline until the attempt is closed', async () => {
      expect((await stored(table, f.studentId)).length).toBeGreaterThan(0)
      await insertSession({
        f,
        mode: 'internal_exam',
        questionIds: [q(2)],
        timeLimitSeconds: 60,
      }).then((id) => backdateSession(f, id, 600))
      expect(await visible(f.student, table, f.studentId)).toEqual([])
    })

    it('shows the rows once the overdue internal exam is settled', async () => {
      const id = await insertSession({
        f,
        mode: 'internal_exam',
        questionIds: [q(2)],
        timeLimitSeconds: 60,
      })
      await backdateSession(f, id, 600)
      expect(await visible(f.student, table, f.studentId)).toEqual([])
      const { error } = await f.student.rpc('complete_overdue_exam_session', {
        p_session_id: id,
      })
      expect(error).toBeNull()
      const rows = await visible(f.student, table, f.studentId)
      expect(rows.length).toBeGreaterThan(0)
    })

    it('shows the rows while an overdue mock exam is unsettled', async () => {
      await insertSession({
        f,
        mode: 'mock_exam',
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

  describe('questions table during a live internal exam (#1397 direct explanation read)', () => {
    const keyFree = 'id, question_text, explanation_text, explanation_image_url'

    async function ids() {
      return [q(0), q(1), q(2)]
    }

    async function directRows(client: SupabaseClient) {
      const { data, error } = await client
        .from('questions')
        .select(keyFree)
        .in('id', await ids())
      expect(error).toBeNull()
      return data ?? []
    }

    it('returns the questions and their explanations when no exam is live', async () => {
      const rows = await directRows(f.student)
      expect(rows.map((r) => r.id).sort()).toEqual((await ids()).sort())
      expect(rows.map((r) => r.explanation_text)).not.toContain(null)
    })

    it('returns no question row to a direct select while an internal exam is live', async () => {
      expect((await directRows(f.student)).length).toBe(3)
      await liveExam('internal_exam')
      expect(await directRows(f.student)).toEqual([])
    })

    it('counts zero questions for a head count while an internal exam is live', async () => {
      const head = () =>
        f.student
          .from('questions')
          .select('id', { count: 'exact', head: true })
          .in('id', [q(0), q(1)])
      expect((await head()).count).toBe(2)
      await liveExam('internal_exam')
      const { count, error } = await head()
      expect(error).toBeNull()
      expect(count).toBe(0)
    })

    it('hides the explanation of a flagged question embedded from flagged_questions', async () => {
      const { error: fErr } = await f.admin
        .from('flagged_questions')
        .insert({ student_id: f.studentId, question_id: q(0) })
      expect(fErr).toBeNull()
      try {
        const embed = () =>
          f.student
            .from('flagged_questions')
            .select('question_id, questions(id, explanation_text)')
            .eq('question_id', q(0))
        const before = await embed()
        expect(before.data).toHaveLength(1)
        expect(JSON.stringify(before.data)).toContain('explanation')
        expect((before.data?.[0] as { questions: unknown })?.questions).not.toBeNull()
        await liveExam('internal_exam')
        const { data, error } = await embed()
        expect(error).toBeNull()
        expect(JSON.stringify(data)).not.toContain('explanation')
        expect((data?.[0] as { questions: unknown } | undefined)?.questions ?? null).toBeNull()
      } finally {
        await f.admin
          .from('flagged_questions')
          .delete()
          .eq('student_id', f.studentId)
          .eq('question_id', q(0))
          .select('question_id')
      }
    })

    it('returns the questions again once the internal exam has ended', async () => {
      const id = await liveExam('internal_exam')
      expect(await directRows(f.student)).toEqual([])
      await endSession(id)
      expect((await directRows(f.student)).length).toBe(3)
    })

    it.each(['mock_exam', 'vfr_rt_exam'] as const)(
      'returns the questions while a %s is live',
      async (mode) => {
        await liveExam(mode)
        expect((await directRows(f.student)).length).toBe(3)
      },
    )

    it('returns the questions to another student while only the first has a live internal exam', async () => {
      await liveExam('internal_exam')
      expect((await directRows(f.student)).length).toBe(0)
      expect((await directRows(f.other)).length).toBe(3)
    })

    it('returns the questions to an admin while a student has a live internal exam', async () => {
      await liveExam('internal_exam')
      expect((await directRows(f.student)).length).toBe(0)
      const { error } = await f.admin
        .from('users')
        .update({ role: 'admin' })
        .eq('id', f.otherStudentId)
      expect(error).toBeNull()
      try {
        expect((await directRows(f.other)).length).toBe(3)
      } finally {
        await f.admin
          .from('users')
          .update({ role: 'student' })
          .eq('id', f.otherStudentId)
          .select('id')
      }
    })

    it('runs a whole exam with the policy: load, save, resume, finish, then report explanations', async () => {
      const examQs = [q(0), q(1)]
      const id = await insertSession({
        f,
        mode: 'internal_exam',
        questionIds: examQs,
        timeLimitSeconds: 3600,
      })
      expect(await directRows(f.student)).toEqual([])

      const loaded = await f.student.rpc('get_quiz_questions', { p_question_ids: examQs })
      expect(loaded.error).toBeNull()
      expect((loaded.data as unknown[]).length).toBe(2)

      await saveAnswer(f, id, q(0), RIGHT.mc)
      await saveViewedOnly(f, id, q(1))
      const progress = await f.student.rpc('get_quiz_progress', { p_session_id: id })
      expect(progress.error).toBeNull()
      expect((progress.data as { answers: unknown[] }).answers.length).toBeGreaterThan(0)
      await claimSession(f, id, OTHER_DEVICE)

      const { error: fErr, data: fin } = await f.student.rpc('finish_quiz_session', {
        p_session_id: id,
        p_device_id: OTHER_DEVICE,
      })
      expect(fErr).toBeNull()
      expect(fin).not.toBeNull()
      expect((fin as { answered_count: number }).answered_count).toBe(1)

      const report = await f.student.rpc('get_report_explanations', { p_session_id: id })
      expect(report.error).toBeNull()
      const explained = (
        report.data as Array<{ question_id: string; explanation_text: string | null }>
      ).find((r) => r.question_id === q(0))
      const { data: stored } = await f.admin
        .from('questions')
        .select('explanation_text')
        .eq('id', q(0))
        .single()
      expect(explained?.explanation_text).toBe(stored?.explanation_text)
      expect((await directRows(f.student)).length).toBe(3)
    })

    it('leaves the live exam as the only open session when a practice start is attempted', async () => {
      const id = await liveExam('internal_exam')
      const { data: base } = await f.admin
        .from('questions')
        .select('subject_id')
        .eq('id', q(0))
        .single()
      await f.student.rpc('start_practice_quiz', {
        p_count: 2,
        p_filters: [],
        p_subject_id: String(base?.subject_id),
        p_subtopic_ids: [],
        p_topic_ids: [],
      })
      const { data, error } = await f.admin
        .from('quiz_sessions')
        .select('id')
        .eq('student_id', f.studentId)
        .is('ended_at', null)
        .is('deleted_at', null)
      expect(error).toBeNull()
      expect(data).toEqual([{ id }])
    })

    it('returns empty counts and statistics during the exam and the normal ones after it', async () => {
      const calls = () =>
        Promise.all([
          f.student.rpc('get_question_counts'),
          f.student.rpc('get_discovery_counts'),
          f.student.rpc('get_student_mastery_stats'),
          f.student.rpc('get_student_last_practiced'),
          f.student.rpc('get_daily_subjects', { p_days: 30 }),
        ])
      const normal = await calls()
      for (const r of normal) expect(r.error).toBeNull()
      expect((normal[0]?.data as unknown[] | null | undefined)?.length).toBeGreaterThan(0)
      expect((normal[1]?.data as unknown[] | null | undefined)?.length).toBeGreaterThan(0)
      const id = await liveExam('internal_exam')
      const during = await calls()
      for (const r of during) {
        expect(r.error).toBeNull()
        expect(r.data).toEqual([])
      }
      await endSession(id)
      const after = await calls()
      expect(after.map((r) => (r.data as unknown[]).length)).toEqual(
        normal.map((r) => (r.data as unknown[]).length),
      )
    })

    it('denies flag and comment inserts but still lets the student unflag during the exam', async () => {
      const { error: fErr } = await f.admin
        .from('flagged_questions')
        .insert({ student_id: f.studentId, question_id: q(0) })
      expect(fErr).toBeNull()
      try {
        await liveExam('internal_exam')
        const flag = await f.student
          .from('flagged_questions')
          .insert({ student_id: f.studentId, question_id: q(1) })
          .select('question_id')
        expect(flag.error).not.toBeNull()
        const comment = await f.student
          .from('question_comments')
          .insert({ question_id: q(1), user_id: f.studentId, body: 'during exam' })
          .select('id')
        expect(comment.error).not.toBeNull()
        const unflag = await f.student
          .from('flagged_questions')
          .update({ deleted_at: new Date().toISOString() })
          .eq('student_id', f.studentId)
          .eq('question_id', q(0))
          .select('question_id')
        expect(unflag.error).toBeNull()
        expect(unflag.data).toEqual([{ question_id: q(0) }])
      } finally {
        await f.admin
          .from('flagged_questions')
          .delete()
          .eq('student_id', f.studentId)
          .select('question_id')
      }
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
