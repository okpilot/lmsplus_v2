import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { clearActiveSessions } from './cleanup'
import { backdateSession, RIGHT } from './finish-fixture'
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

// #1397: while the caller has a live INTERNAL exam, old answers and reports are closed in the
// database. Fixture: an ended practice session A (answers saved) plus a live exam B.

const LIVE = 'live_exam_in_progress'
const NOT_FOUND = 'Session not found, not owned, or not completed'
const EXPL_IMAGE = 'https://example.test/explanation.png'

describe('live internal exam closes old answers and reports', () => {
  let f: ProgressFixture
  let endedPractice: string
  let endedVfr: string
  let voidedExam: string
  let expected: Map<string, string | null>

  beforeAll(async () => {
    f = await setupProgressFixture('liveexam')
    const q = (i: number) => f.mcIds[i] ?? ''
    const { error: imgErr } = await f.admin
      .from('questions')
      .update({ explanation_image_url: EXPL_IMAGE })
      .eq('id', q(0))
    if (imgErr) throw new Error(`seed explanation image: ${imgErr.message}`)
    const { data: qs, error: qErr } = await f.admin
      .from('questions')
      .select('id, explanation_text')
      .in('id', [q(0), q(1)])
    if (qErr) throw new Error(`read questions: ${qErr.message}`)
    expected = new Map(
      (qs ?? []).map((r) => [String(r.id), (r.explanation_text as string | null) ?? null]),
    )

    endedPractice = await startPractice(f, 'quick_quiz', [q(0), q(1)])
    await saveAndFinish(f.student, endedPractice, [
      { questionId: q(0), answer: RIGHT.mc },
      { questionId: q(1), answer: RIGHT.mc },
    ])
    endedVfr = await insertSession({ f, mode: 'vfr_rt_exam', questionIds: [q(0)] })
    const { error } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString(), passed: false, score_percentage: 0 })
      .eq('id', endedVfr)
    if (error) throw new Error(`end vfr session: ${error.message}`)

    voidedExam = await insertSession({ f, mode: 'internal_exam', questionIds: [q(0)] })
    const { error: answerErr } = await f.admin.from('quiz_session_answers').insert({
      session_id: voidedExam,
      question_id: q(0),
      selected_option_id: 'b',
      is_correct: true,
      response_time_ms: 1000,
    })
    if (answerErr) throw new Error(`seed voided answer: ${answerErr.message}`)
    const now = new Date().toISOString()
    const { error: voidErr } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: now, voided_at: now })
      .eq('id', voidedExam)
    if (voidErr) throw new Error(`void session: ${voidErr.message}`)
  })

  afterEach(async () => {
    await clearActiveSessions({ admin: f.admin, orgId: f.orgId })
  })

  afterAll(async () => {
    await f.teardown()
  })

  const q0 = () => f.mcIds[0] ?? ''

  /** A live exam of the given mode for student A; `limit` null = no time limit. */
  async function liveExam(
    mode: 'internal_exam' | 'mock_exam' | 'vfr_rt_exam',
    opts: { limit?: number; ageSeconds?: number; questionIds?: string[] } = {},
  ) {
    const id = await insertSession({
      f,
      mode,
      questionIds: opts.questionIds ?? [f.mcIds[2] ?? ''],
      timeLimitSeconds: opts.limit,
    })
    if (opts.ageSeconds) await backdateSession(f, id, opts.ageSeconds)
    return id
  }

  async function endSession(id: string) {
    const { error } = await f.admin
      .from('quiz_sessions')
      .update({ ended_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw new Error(`endSession: ${error.message}`)
  }

  const readers = {
    correctOptions: () =>
      f.student.rpc('get_report_correct_options', { p_session_id: endedPractice }),
    answerKeys: () => f.student.rpc('get_report_answer_keys', { p_session_id: endedPractice }),
    vfrResults: () => f.student.rpc('get_vfr_rt_exam_results', { p_session_id: endedVfr }),
    explanations: () => f.student.rpc('get_report_explanations', { p_session_id: endedPractice }),
    refinish: () =>
      f.student.rpc('finish_quiz_session', { p_session_id: endedPractice, p_device_id: null }),
  }

  describe('AC1: get_live_internal_exam', () => {
    const live = () => f.student.rpc('get_live_internal_exam')

    it('returns the live internal exam session id', async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(JSON.stringify(data)).toContain(id)
    })

    it('returns the live internal exam when it has no time limit', async () => {
      const id = await liveExam('internal_exam')
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(JSON.stringify(data)).toContain(id)
    })

    it('returns no row once the internal exam has finished', async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      await endSession(id)
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it('returns the row after the deadline while the exam is not ended', async () => {
      const id = await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
      const { data: row } = await f.admin.from('quiz_sessions').select('ended_at').eq('id', id)
      expect(row).toEqual([{ ended_at: null }])
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(JSON.stringify(data)).toContain(id)
    })

    it('returns no row once an overdue internal exam is settled by the student', async () => {
      const id = await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
      const { data: before } = await live()
      expect(JSON.stringify(before)).toContain(id)
      const { error: settleErr } = await f.student.rpc('complete_overdue_exam_session', {
        p_session_id: id,
      })
      expect(settleErr).toBeNull()
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it('returns no row for an overdue internal exam ended by an admin', async () => {
      const id = await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
      const { data: before } = await live()
      expect(JSON.stringify(before)).toContain(id)
      await endSession(id)
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it.each(['mock_exam', 'vfr_rt_exam'] as const)(
      'returns no row for an overdue %s',
      async (mode) => {
        const id = await liveExam(mode, { limit: 60, ageSeconds: 600 })
        const { data: row } = await f.admin.from('quiz_sessions').select('ended_at').eq('id', id)
        expect(row).toEqual([{ ended_at: null }])
        const { data, error } = await live()
        expect(error).toBeNull()
        expect(data).toEqual([])
      },
    )

    it.each(['mock_exam', 'vfr_rt_exam'] as const)('returns no row for a live %s', async (mode) => {
      const id = await liveExam(mode, { limit: 3600 })
      const { data: row } = await f.admin.from('quiz_sessions').select('mode').eq('id', id)
      expect(row).toEqual([{ mode }])
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it('returns no row for a live practice session', async () => {
      await startPractice(f, 'quick_quiz', [q0()])
      const { data, error } = await live()
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it("returns no row for another student's live internal exam", async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      const { data: owner } = await live()
      expect(JSON.stringify(owner)).toContain(id)
      const { data, error } = await f.other.rpc('get_live_internal_exam')
      expect(error).toBeNull()
      expect(data).toEqual([])
    })

    it('returns no row for a staff account with its own live internal exam', async () => {
      const { error: roleErr } = await f.admin
        .from('users')
        .update({ role: 'admin' })
        .eq('id', f.otherStudentId)
      expect(roleErr).toBeNull()
      try {
        const { data: s, error: sErr } = await f.admin
          .from('quiz_sessions')
          .insert({
            organization_id: f.orgId,
            student_id: f.otherStudentId,
            mode: 'internal_exam',
            config: { question_ids: [q0()], pass_mark: 75 },
            total_questions: 1,
          })
          .select('id')
          .single()
        expect(sErr).toBeNull()
        expect(requireRpcResult<{ id: string }>(s, 'staff exam').id).toBeTruthy()
        const { data, error } = await f.other.rpc('get_live_internal_exam')
        expect(error).toBeNull()
        expect(data).toEqual([])
      } finally {
        await f.admin
          .from('users')
          .update({ role: 'student' })
          .eq('id', f.otherStudentId)
          .select('id')
      }
    })

    it('rejects an anonymous caller', async () => {
      const { error } = await getAnonClient().rpc('get_live_internal_exam')
      expect(error?.code).toBe('42501')
    })

    it('is a SECURITY DEFINER with a pinned search_path, executable by authenticated only', () => {
      const { out, err } = psql(
        "SELECT concat_ws(':', p.prosecdef, p.proconfig @> ARRAY['search_path=public, pg_temp'], has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anon', p.oid, 'EXECUTE'), has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = 'get_live_internal_exam';",
      )
      expect(err).toBe('')
      expect(out).toBe('t:t:f:f:t')
    })
  })

  describe('AC1: private.live_exam_mode', () => {
    it('is a STABLE SECURITY DEFINER with a pinned search_path, executable by authenticated only', () => {
      const { out, err } = psql(
        "SELECT concat_ws(':', p.prosecdef, p.provolatile, p.proconfig @> ARRAY['search_path=public, pg_temp'], has_function_privilege('public', p.oid, 'EXECUTE'), has_function_privilege('anon', p.oid, 'EXECUTE'), has_function_privilege('authenticated', p.oid, 'EXECUTE')) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'private' AND p.proname = 'live_exam_mode';",
      )
      expect(err).toBe('')
      expect(out).toBe('t:s:t:f:f:t')
    })
  })

  describe('AC2: get_quiz_questions explanations', () => {
    const load = () =>
      f.student.rpc('get_quiz_questions', { p_question_ids: [f.mcIds[0] ?? '', f.mcIds[1] ?? ''] })

    type QRow = {
      id: string
      explanation_text: string | null
      explanation_image_url: string | null
    }
    const rows = (data: unknown) => {
      if (!Array.isArray(data)) throw new Error('get_quiz_questions: not an array')
      return data as QRow[]
    }

    it('returns the explanations when no exam is live', async () => {
      const { data, error } = await load()
      expect(error).toBeNull()
      const r = rows(data)
      expect(r).toHaveLength(2)
      expect(new Map(r.map((x) => [x.id, x.explanation_text]))).toEqual(expected)
      expect(r.find((x) => x.id === q0())?.explanation_image_url).toBe(EXPL_IMAGE)
    })

    it.each(['internal_exam', 'mock_exam', 'vfr_rt_exam'] as const)(
      'returns no explanation text or image while a %s is live',
      async (mode) => {
        await liveExam(mode, {
          limit: 3600,
          questionIds: [f.mcIds[0] ?? '', f.mcIds[1] ?? ''],
        })
        const { data, error } = await load()
        expect(error).toBeNull()
        const r = rows(data)
        expect(r).toHaveLength(2)
        expect(r.map((x) => x.explanation_text)).toEqual([null, null])
        expect(r.map((x) => x.explanation_image_url)).toEqual([null, null])
      },
    )

    it('returns no explanation text or image while an overdue internal exam is unsettled', async () => {
      const id = await liveExam('internal_exam', {
        limit: 60,
        ageSeconds: 600,
        questionIds: [f.mcIds[0] ?? '', f.mcIds[1] ?? ''],
      })
      const { data: row } = await f.admin.from('quiz_sessions').select('ended_at').eq('id', id)
      expect(row).toEqual([{ ended_at: null }])
      const { data, error } = await load()
      expect(error).toBeNull()
      const r = rows(data)
      expect(r).toHaveLength(2)
      expect(r.map((x) => x.explanation_text)).toEqual([null, null])
      expect(r.map((x) => x.explanation_image_url)).toEqual([null, null])
    })

    it.each(['mock_exam', 'vfr_rt_exam'] as const)(
      'returns the explanations while an overdue %s is unsettled',
      async (mode) => {
        await liveExam(mode, { limit: 60, ageSeconds: 600 })
        const { data, error } = await load()
        expect(error).toBeNull()
        expect(new Map(rows(data).map((x) => [x.id, x.explanation_text]))).toEqual(expected)
      },
    )

    it('returns the explanations again after the internal exam has finished', async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      await endSession(id)
      const { data, error } = await load()
      expect(error).toBeNull()
      expect(new Map(rows(data).map((x) => [x.id, x.explanation_text]))).toEqual(expected)
    })

    it('returns the explanations while a practice session is live', async () => {
      await startPractice(f, 'quick_quiz', [q0()])
      const { data, error } = await load()
      expect(error).toBeNull()
      expect(new Map(rows(data).map((x) => [x.id, x.explanation_text]))).toEqual(expected)
    })
  })

  describe('AC3: report readers', () => {
    const cases = [
      ['get_report_correct_options', readers.correctOptions],
      ['get_report_answer_keys', readers.answerKeys],
      ['get_vfr_rt_exam_results', readers.vfrResults],
    ] as const

    for (const [name, call] of cases) {
      it(`${name} refuses an old session while an internal exam is live`, async () => {
        await liveExam('internal_exam', { limit: 3600 })
        const { error } = await call()
        expect(error?.message ?? 'no error').toContain(LIVE)
      })

      it(`${name} still serves the old session once the internal exam has finished`, async () => {
        const id = await liveExam('internal_exam', { limit: 3600 })
        await endSession(id)
        const { error } = await call()
        expect(error).toBeNull()
      })

      it(`${name} refuses the old session after the internal exam deadline until the attempt is closed`, async () => {
        await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
        const { error } = await call()
        expect(error?.message ?? 'no error').toContain(LIVE)
      })

      it(`${name} serves the old session once the overdue internal exam is settled`, async () => {
        const id = await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
        const { error: blocked } = await call()
        expect(blocked?.message ?? 'no error').toContain(LIVE)
        const { error: settleErr } = await f.student.rpc('complete_overdue_exam_session', {
          p_session_id: id,
        })
        expect(settleErr).toBeNull()
        const { error } = await call()
        expect(error).toBeNull()
      })

      it.each(['mock_exam', 'vfr_rt_exam'] as const)(
        `${name} still serves the old session while an overdue %s is unsettled`,
        async (mode) => {
          await liveExam(mode, { limit: 60, ageSeconds: 600 })
          const { error } = await call()
          expect(error).toBeNull()
        },
      )

      it.each(['mock_exam', 'vfr_rt_exam'] as const)(
        `${name} still serves the old session while a %s is live`,
        async (mode) => {
          await liveExam(mode, { limit: 3600 })
          const { error } = await call()
          expect(error).toBeNull()
        },
      )
    }

    it('keeps the ownership message for another students session during a live internal exam', async () => {
      await liveExam('internal_exam', { limit: 3600 })
      const { error } = await f.other.rpc('get_report_correct_options', {
        p_session_id: endedPractice,
      })
      expect(error?.message ?? 'no error').toContain(NOT_FOUND)
    })

    it('keeps the not-ended message for the live exam session itself', async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      const { error } = await f.student.rpc('get_report_answer_keys', { p_session_id: id })
      expect(error?.message ?? 'no error').toContain(NOT_FOUND)
    })
  })

  describe('other readers of old attempts while an internal exam is overdue', () => {
    const cases = [
      {
        name: 'get_own_voided_answers',
        call: () => f.student.rpc('get_own_voided_answers'),
        row: () => ({ session_id: voidedExam, question_id: q0(), selected_option_id: 'b' }),
      },
      {
        name: 'get_vfr_rt_exam_questions',
        call: () => f.student.rpc('get_vfr_rt_exam_questions', { p_session_id: endedVfr }),
        row: () => ({ id: q0() }),
      },
    ]

    it.each(cases)(
      '$name refuses after the deadline until the attempt is closed, then serves the old attempt',
      async ({ call, row }) => {
        const id = await liveExam('internal_exam', { limit: 60, ageSeconds: 600 })
        const { error: blocked } = await call()
        expect(blocked?.message ?? 'no error').toContain(LIVE)
        const { error: settleErr } = await f.student.rpc('complete_overdue_exam_session', {
          p_session_id: id,
        })
        expect(settleErr).toBeNull()
        const { data, error } = await call()
        expect(error).toBeNull()
        expect(data).toEqual([expect.objectContaining(row())])
      },
    )
  })

  describe('AC4: finish_quiz_session on an already-ended session', () => {
    it('refuses to re-read an ended session while an internal exam is live', async () => {
      await liveExam('internal_exam', { limit: 3600 })
      const { error } = await readers.refinish()
      expect(error?.message ?? 'no error').toContain(LIVE)
    })

    it('returns the ended session result when no exam is live', async () => {
      const { data, error } = await readers.refinish()
      expect(error).toBeNull()
      expect(requireRpcResult<{ total_questions: number }>(data, 'finish').total_questions).toBe(2)
    })

    it('returns the ended session result while a mock exam is live', async () => {
      await liveExam('mock_exam', { limit: 3600 })
      const { error } = await readers.refinish()
      expect(error).toBeNull()
    })

    it('finishing the live internal exam itself returns its result', async () => {
      const id = await liveExam('internal_exam', { limit: 3600 })
      const { data, error } = await f.student.rpc('finish_quiz_session', {
        p_session_id: id,
        p_device_id: null,
      })
      expect(error).toBeNull()
      expect(
        requireRpcResult<{ total_questions: number }>(data, 'finish live').total_questions,
      ).toBe(1)
    })
  })

  describe('AC6: get_report_explanations', () => {
    type ExplRow = {
      question_id: string
      explanation_text: string | null
      explanation_image_url: string | null
    }

    it('returns both explanation columns of the questions in the ended session', async () => {
      const { data, error } = await readers.explanations()
      expect(error).toBeNull()
      const r = (Array.isArray(data) ? data : []) as ExplRow[]
      expect(new Map(r.map((x) => [x.question_id, x.explanation_text]))).toEqual(expected)
      expect(r.find((x) => x.question_id === q0())?.explanation_image_url).toBe(EXPL_IMAGE)
    })

    it('refuses while an internal exam is live', async () => {
      await liveExam('internal_exam', { limit: 3600 })
      const { error } = await readers.explanations()
      expect(error?.message ?? 'no error').toContain(LIVE)
    })

    it('still serves while a mock exam is live', async () => {
      await liveExam('mock_exam', { limit: 3600 })
      const { data, error } = await readers.explanations()
      expect(error).toBeNull()
      expect(Array.isArray(data) ? data.length : 0).toBe(2)
    })

    it("rejects another student's session", async () => {
      const { error } = await f.other.rpc('get_report_explanations', {
        p_session_id: endedPractice,
      })
      expect(error?.message ?? 'no error').toContain(NOT_FOUND)
    })

    it('rejects a session that has not ended', async () => {
      const id = await startPractice(f, 'quick_quiz', [q0()])
      const { error } = await f.student.rpc('get_report_explanations', { p_session_id: id })
      expect(error?.message ?? 'no error').toContain(NOT_FOUND)
    })

    it('rejects an anonymous caller', async () => {
      const { error } = await getAnonClient().rpc('get_report_explanations', {
        p_session_id: endedPractice,
      })
      expect(error?.code).toBe('42501')
    })
  })

  describe('AC7: get_question_authoring_fields', () => {
    it('returns both explanation columns to an admin', async () => {
      const { error: roleErr } = await f.admin
        .from('users')
        .update({ role: 'admin' })
        .eq('id', f.otherStudentId)
      expect(roleErr).toBeNull()
      try {
        const { data, error } = await f.other.rpc('get_question_authoring_fields', {
          p_question_id: q0(),
        })
        expect(error).toBeNull()
        const row = (Array.isArray(data) ? data[0] : null) as Record<string, unknown> | null
        expect(row?.explanation_text).toBe(expected.get(q0()))
        expect(row?.explanation_image_url).toBe(EXPL_IMAGE)
      } finally {
        await f.admin
          .from('users')
          .update({ role: 'student' })
          .eq('id', f.otherStudentId)
          .select('id')
      }
    })
  })
})
