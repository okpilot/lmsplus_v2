import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { backdateSession, DEVICE, RIGHT, saveAnswer } from './finish-fixture'
import { requireRpcResult } from './guards'
import { psql } from './psql'
import {
  insertSession,
  type ProgressFixture,
  setupProgressFixture,
  startPractice,
} from './quiz-progress-fixture'
import { saveAndFinish } from './save-and-finish'
import { getAnonClient } from './setup'

// #1397: get_quiz_progress hides the saved answers of an ended, saved or discarded session while
// the caller has a live INTERNAL exam. Status, mode and index stay; the live exam's own answers stay.

type Progress = {
  status: string
  mode: string
  current_index: number
  pinned_question_ids: string[]
  active_device_id: string | null
  answers: unknown[]
}

describe('get_quiz_progress during a live internal exam', () => {
  let f: ProgressFixture
  let ended: string
  let saved: string
  let discarded: string

  const q = (i: number) => f.mcIds[i] ?? ''

  beforeAll(async () => {
    f = await setupProgressFixture('liveexamprog')
    ended = await startPractice(f, 'quick_quiz', [q(0), q(1)])
    await saveAndFinish(f.student, ended, [
      { questionId: q(0), answer: RIGHT.mc },
      { questionId: q(1), answer: RIGHT.mc },
    ])
    saved = await startPractice(f, 'quick_quiz', [q(3)])
    await saveAnswer(f, saved, q(3), RIGHT.mc)
    const { error: sErr } = await f.student.rpc('save_quiz_for_later', {
      p_session_id: saved,
      p_device_id: DEVICE,
    })
    if (sErr) throw new Error(`save_quiz_for_later: ${sErr.message}`)
    discarded = await startPractice(f, 'quick_quiz', [q(4)])
    await saveAnswer(f, discarded, q(4), RIGHT.mc)
    const { error: s2Err } = await f.student.rpc('save_quiz_for_later', {
      p_session_id: discarded,
      p_device_id: DEVICE,
    })
    if (s2Err) throw new Error(`save_quiz_for_later: ${s2Err.message}`)
    const { error: dErr } = await f.student.rpc('discard_saved_quiz', { p_session_id: discarded })
    if (dErr) throw new Error(`discard_saved_quiz: ${dErr.message}`)
  })

  afterEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  afterAll(async () => {
    await f.teardown()
  })

  async function load(id: string, client = f.student): Promise<Progress> {
    const { data, error } = await client.rpc('get_quiz_progress', { p_session_id: id })
    expect(error).toBeNull()
    return requireRpcResult<Progress>(data, 'get_quiz_progress')
  }

  /** A live exam of student A; `limit` null = no time limit. */
  async function liveExam(
    mode: 'internal_exam' | 'mock_exam',
    opts: { limit?: number } = {},
  ): Promise<string> {
    return insertSession({
      f,
      mode,
      questionIds: [q(2)],
      timeLimitSeconds: opts.limit ?? 3600,
    })
  }

  async function endSession(id: string) {
    const { error } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw new Error(`endSession: ${error.message}`)
  }

  const closed = [
    ['an ended', () => ended, 'ended', 2],
    ['a saved', () => saved, 'saved', 1],
    ['a discarded', () => discarded, 'discarded', 1],
  ] as const

  describe.each(closed)('%s session', (_label, id, status, count) => {
    it('has answers when no exam is live (non-vacuity)', async () => {
      const progress = await load(id())
      expect(progress.status).toBe(status)
      expect(progress.answers).toHaveLength(count)
    })

    it('returns no answers while an internal exam is live and keeps status, mode and index', async () => {
      const before = await load(id())
      await liveExam('internal_exam')
      const progress = await load(id())
      expect(progress.answers).toEqual([])
      expect(progress.status).toBe(status)
      expect(progress.mode).toBe(before.mode)
      expect(progress.current_index).toBe(before.current_index)
      expect(progress.pinned_question_ids).toEqual(before.pinned_question_ids)
    })

    it('returns the answers again once the internal exam has finished', async () => {
      const exam = await liveExam('internal_exam')
      await endSession(exam)
      expect((await load(id())).answers).toHaveLength(count)
    })

    it('returns the answers while a mock exam is live', async () => {
      await liveExam('mock_exam')
      expect((await load(id())).answers).toHaveLength(count)
    })

    it('returns no answers after the internal exam deadline until the attempt is closed', async () => {
      const exam = await liveExam('internal_exam', { limit: 60 })
      await backdateSession(f, exam, 600)
      expect((await load(id())).answers).toEqual([])
    })

    it('returns the answers once the overdue internal exam is settled', async () => {
      const exam = await liveExam('internal_exam', { limit: 60 })
      await backdateSession(f, exam, 600)
      expect((await load(id())).answers).toEqual([])
      const { error } = await f.student.rpc('complete_overdue_exam_session', {
        p_session_id: exam,
      })
      expect(error).toBeNull()
      expect((await load(id())).answers).toHaveLength(count)
    })

    it('returns the answers while an overdue mock exam is unsettled', async () => {
      const exam = await liveExam('mock_exam', { limit: 60 })
      await backdateSession(f, exam, 600)
      expect((await load(id())).answers).toHaveLength(count)
    })

    it('returns no answers while an internal exam without a time limit is live', async () => {
      const { data, error } = await f.admin
        .from('quiz_sessions')
        .insert({
          organization_id: f.orgId,
          student_id: f.studentId,
          mode: 'internal_exam',
          config: { question_ids: [q(2)], pass_mark: 75 },
          total_questions: 1,
          time_limit_seconds: null,
        })
        .select('id')
        .single()
      expect(error).toBeNull()
      expect(data?.id).toBeTruthy()
      expect((await load(id())).answers).toEqual([])
    })
  })

  describe('the live exam itself', () => {
    it("returns the live exam's own saved answers", async () => {
      const exam = await liveExam('internal_exam')
      await saveAnswer(f, exam, q(2), RIGHT.mc)
      const progress = await load(exam)
      expect(progress.status).toBe('open')
      expect(progress.mode).toBe('internal_exam')
      expect(progress.answers).toHaveLength(1)
    })

    it('returns its own answers when the exam is past its deadline but not ended', async () => {
      const exam = await liveExam('internal_exam', { limit: 60 })
      await saveAnswer(f, exam, q(2), RIGHT.mc)
      await backdateSession(f, exam, 600)
      const progress = await load(exam)
      expect(progress.status).toBe('open')
      expect(progress.answers).toHaveLength(1)
    })
  })

  describe('other callers', () => {
    it("keeps the second student's own answers while the first has a live internal exam", async () => {
      const { data, error } = await f.other.rpc('start_quiz_session', {
        p_mode: 'quick_quiz',
        p_subject_id: null,
        p_topic_id: null,
        p_question_ids: [q(0)],
      })
      expect(error).toBeNull()
      const otherSid = String(data)
      await saveAnswer({ ...f, student: f.other }, otherSid, q(0), RIGHT.mc)
      await liveExam('internal_exam')
      expect((await load(otherSid, f.other)).answers).toHaveLength(1)
    })

    it("keeps the ownership error for another student's session during a live internal exam", async () => {
      await liveExam('internal_exam')
      const { error } = await f.other.rpc('get_quiz_progress', { p_session_id: ended })
      expect(error?.message).toContain('session_not_found')
    })

    it('rejects an anonymous caller', async () => {
      const { error } = await getAnonClient().rpc('get_quiz_progress', { p_session_id: ended })
      expect(error?.code).toBe('42501')
    })
  })

  it('keeps its grants: executable by authenticated, not by public or anon', () => {
    const { out, err } = psql(
      "SELECT concat_ws(':', p.prosecdef, p.proconfig @> ARRAY['search_path=public, pg_temp'], has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anon', p.oid, 'EXECUTE'), has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_quiz_progress';",
    )
    expect(err).toBe('')
    expect(out).toBe('t:t:f:f:t')
  })
})
