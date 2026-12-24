import type { SupabaseClient } from '@supabase/supabase-js'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { requireRpcResult } from './guards'
import { psql } from './psql'
import { insertSession, type ProgressFixture, setupProgressFixture } from './quiz-progress-fixture'

// #2301 parts A and E: explanation columns of `questions` are closed to `authenticated`;
// get_vfr_rt_exam_questions refuses and get_quiz_questions narrows during a supervised exam.

const LIVE = 'live_exam_in_progress'
const NOT_OWNED = 'Session not found or not owned'
const DENIED = '42501'

describe('question reads during exams', () => {
  let f: ProgressFixture
  let endedVfr: string
  const created: string[] = []

  const q = (i: number) => f.mcIds[i] ?? ''

  beforeAll(async () => {
    f = await setupProgressFixture('qreads')
    endedVfr = await insertSession({ f, mode: 'vfr_rt_exam', questionIds: [q(0), q(1)] })
    const { error } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), passed: false, score_percentage: 0 })
      .eq('id', endedVfr)
    if (error) throw new Error(`end vfr session: ${error.message}`)
  })

  afterEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  afterAll(async () => {
    if (created.length > 0) {
      await f.admin
        .from('questions')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', created)
        .select('id')
    }
    await f.teardown()
  })

  /** Runs `run` with the second student promoted to admin of the same organisation. */
  async function asAdmin(run: (client: SupabaseClient) => Promise<void>) {
    const { error } = await f.admin
      .from('users')
      .update({ role: 'admin' })
      .eq('id', f.otherStudentId)
    expect(error).toBeNull()
    try {
      await run(f.other)
    } finally {
      await f.admin
        .from('users')
        .update({ role: 'student' })
        .eq('id', f.otherStudentId)
        .select('id')
    }
  }

  async function openExam(
    mode: 'internal_exam' | 'mock_exam' | 'vfr_rt_exam',
    questionIds: string[],
  ) {
    return insertSession({ f, mode, questionIds, timeLimitSeconds: 3600 })
  }

  const loadQuestions = (ids: string[]) =>
    f.student.rpc('get_quiz_questions', { p_question_ids: ids })

  type QRow = {
    id: string
    explanation_text: string | null
    explanation_image_url: string | null
  }
  const rowsOf = (data: unknown): QRow[] => {
    if (!Array.isArray(data)) throw new Error('get_quiz_questions: not an array')
    return data as QRow[]
  }

  describe('AC1: explanation columns are closed to authenticated', () => {
    const columns = ['explanation_text', 'explanation_image_url'] as const

    it.each(columns)('gives a student a permission error when selecting %s', async (column) => {
      const { data: stored } = await f.admin
        .from('questions')
        .select(`id, ${column}`)
        .eq('id', q(0))
      expect(stored).toHaveLength(1)
      const { data, error } = await f.student
        .from('questions')
        .select(`id, ${column}`)
        .eq('id', q(0))
      expect(error?.code).toBe(DENIED)
      expect(data).toBeNull()
    })

    it.each(columns)('gives an admin a permission error when selecting %s', async (column) => {
      await asAdmin(async (client) => {
        const { data, error } = await client
          .from('questions')
          .select(`id, ${column}`)
          .eq('id', q(0))
        expect(error?.code).toBe(DENIED)
        expect(data).toBeNull()
      })
    })

    it.each(columns)('does not hold the %s privilege for authenticated', (column) => {
      const { out, err } = psql(
        `SELECT has_column_privilege('authenticated', 'public.questions', '${column}', 'SELECT');`,
      )
      expect(err).toBe('')
      expect(out).toBe('f')
    })
  })

  describe('AC2: other question columns stay readable', () => {
    it('lets a student select id and question_text', async () => {
      const { data, error } = await f.student
        .from('questions')
        .select('id, question_text')
        .eq('id', q(0))
      expect(error).toBeNull()
      expect(data).toHaveLength(1)
    })

    it('lets an admin select id and question_text', async () => {
      await asAdmin(async (client) => {
        const { data, error } = await client
          .from('questions')
          .select('id, question_text')
          .eq('id', q(0))
        expect(error).toBeNull()
        expect(data).toHaveLength(1)
      })
    })
  })

  describe('AC3: an admin can still write the explanation', () => {
    it('inserts a question with an explanation and updates it, and the service role reads the new value', async () => {
      const { data: base, error: bErr } = await f.admin
        .from('questions')
        .select('bank_id, subject_id, topic_id, subtopic_id')
        .eq('id', q(0))
        .single()
      expect(bErr).toBeNull()
      await asAdmin(async (client) => {
        const { data: ins, error: iErr } = await client
          .from('questions')
          .insert({
            organization_id: f.orgId,
            bank_id: base?.bank_id,
            subject_id: base?.subject_id,
            topic_id: base?.topic_id,
            subtopic_id: base?.subtopic_id,
            question_text: 'Explanation write control?',
            question_type: 'multiple_choice',
            options: [
              { id: 'a', text: 'A' },
              { id: 'b', text: 'B' },
              { id: 'c', text: 'C' },
              { id: 'd', text: 'D' },
            ],
            correct_option_id: 'b',
            explanation_text: 'first explanation',
            difficulty: 'medium',
            status: 'active',
            created_by: f.otherStudentId,
          })
          .select('id')
          .single()
        expect(iErr).toBeNull()
        const id = requireRpcResult<{ id: string }>(ins, 'insert question').id
        created.push(id)
        const { data: first } = await f.admin
          .from('questions')
          .select('explanation_text')
          .eq('id', id)
          .single()
        expect(first?.explanation_text).toBe('first explanation')

        const { data: upd, error: uErr } = await client
          .from('questions')
          .update({ explanation_text: 'second explanation' })
          .eq('id', id)
          .select('id')
        expect(uErr).toBeNull()
        expect(upd).toEqual([{ id }])
        const { data: second } = await f.admin
          .from('questions')
          .select('explanation_text')
          .eq('id', id)
          .single()
        expect(second?.explanation_text).toBe('second explanation')
      })
    })
  })

  describe('get_vfr_rt_exam_questions', () => {
    const callOld = (client: SupabaseClient = f.student, id: string = endedVfr) =>
      client.rpc('get_vfr_rt_exam_questions', { p_session_id: id })

    it('AC4: refuses an old own attempt while an internal exam is live', async () => {
      await openExam('internal_exam', [q(2)])
      const { error } = await callOld()
      expect(error?.message ?? 'no error').toContain(LIVE)
    })

    it('AC5: serves the items of an old own attempt when no supervised exam is open', async () => {
      const { data, error } = await callOld()
      expect(error).toBeNull()
      expect(
        rowsOf(data)
          .map((r) => r.id)
          .sort(),
      ).toEqual([q(0), q(1)].sort())
    })

    it('AC5: serves the items of the own open vfr_rt_exam attempt', async () => {
      const id = await openExam('vfr_rt_exam', [q(2), q(3)])
      const { data, error } = await callOld(f.student, id)
      expect(error).toBeNull()
      expect(
        rowsOf(data)
          .map((r) => r.id)
          .sort(),
      ).toEqual([q(2), q(3)].sort())
    })

    it('AC6: gives another student the not-owned message', async () => {
      const { error } = await callOld(f.other)
      expect(error?.message ?? 'no error').toContain(NOT_OWNED)
    })

    it('AC6: gives another student the not-owned message while that student has an open supervised exam', async () => {
      const { error: iErr } = await f.admin.from('quiz_sessions').insert({
        organization_id: f.orgId,
        student_id: f.otherStudentId,
        mode: 'internal_exam',
        config: { question_ids: [q(2)], pass_mark: 75 },
        total_questions: 1,
        time_limit_seconds: 3600,
      })
      expect(iErr).toBeNull()
      const { error } = await callOld(f.other)
      expect(error?.message ?? 'no error').toContain(NOT_OWNED)
    })
  })

  describe('get_quiz_questions', () => {
    it('AC7: returns only the question of the running supervised attempt', async () => {
      await openExam('internal_exam', [q(0)])
      const { data, error } = await loadQuestions([q(0), q(1)])
      expect(error).toBeNull()
      expect(rowsOf(data).map((r) => r.id)).toEqual([q(0)])
    })

    /** An internal_exam attempt over question 1 that is not the caller's running attempt. */
    async function otherAttempt(owner: string, closed: 'ended_at' | 'deleted_at' | null) {
      const { data, error } = await f.admin
        .from('quiz_sessions')
        .insert({
          organization_id: f.orgId,
          student_id: owner,
          mode: 'internal_exam',
          config: { question_ids: [q(1)], pass_mark: 75 },
          total_questions: 1,
          time_limit_seconds: 3600,
          ...(closed ? { [closed]: new Date().toISOString() } : {}),
        })
        .select('id')
        .single()
      expect(error).toBeNull()
      expect(data).not.toBeNull()
    }

    it.each([
      { name: 'an ended own attempt', other: false, closed: 'ended_at' as const },
      { name: 'a deleted own attempt', other: false, closed: 'deleted_at' as const },
      { name: 'a running attempt of another student', other: true, closed: null },
    ])('AC7: does not serve a question that is only in $name', async ({ other, closed }) => {
      await otherAttempt(other ? f.otherStudentId : f.studentId, closed)
      await openExam('internal_exam', [q(0)])
      const { data, error } = await loadQuestions([q(0), q(1)])
      expect(error).toBeNull()
      expect(rowsOf(data).map((r) => r.id)).toEqual([q(0)])
    })

    it('AC8: returns every question of the running supervised attempt with no explanation', async () => {
      await openExam('internal_exam', [q(0), q(1)])
      const { data, error } = await loadQuestions([q(0), q(1)])
      expect(error).toBeNull()
      const rows = rowsOf(data)
      expect(rows.map((r) => r.id).sort()).toEqual([q(0), q(1)].sort())
      expect(rows.map((r) => r.explanation_text)).toEqual([null, null])
      expect(rows.map((r) => r.explanation_image_url)).toEqual([null, null])
    })

    it('AC9: returns every asked question during an open mock_exam attempt', async () => {
      await openExam('mock_exam', [q(2)])
      const { data, error } = await loadQuestions([q(0), q(1), q(3)])
      expect(error).toBeNull()
      expect(
        rowsOf(data)
          .map((r) => r.id)
          .sort(),
      ).toEqual([q(0), q(1), q(3)].sort())
    })

    it('AC9: returns every asked question with no open attempt', async () => {
      const { data, error } = await loadQuestions([q(0), q(1), q(3)])
      expect(error).toBeNull()
      expect(
        rowsOf(data)
          .map((r) => r.id)
          .sort(),
      ).toEqual([q(0), q(1), q(3)].sort())
    })
  })
})
