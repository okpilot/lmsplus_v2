import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireStaff = vi.hoisted(() => vi.fn())
const mockRpc = vi.hoisted(() => vi.fn())
const mockNotFound = vi.hoisted(() => vi.fn())
const mockRedirect = vi.hoisted(() => vi.fn())
const mockAdminClient = vi.hoisted(() => vi.fn())

vi.mock('@/lib/auth/require-staff', () => ({ requireStaff: mockRequireStaff }))
vi.mock('next/navigation', () => ({ notFound: mockNotFound, redirect: mockRedirect }))
vi.mock('@repo/db/admin', () => ({
  adminClient: mockAdminClient,
  createAdminClient: mockAdminClient,
}))

import {
  getInvigilationReportExtensions,
  getInvigilationReportQuestions,
  getInvigilationReportSummary,
} from './report-queries'

const SID = '00000000-0000-4000-a000-0000000000a1'
const SESS = '00000000-0000-4000-a000-0000000000b2'
const STU = '00000000-0000-4000-a000-0000000000c3'

const SUMMARY_ROW = {
  session_id: SESS,
  sitting_id: SID,
  mode: 'internal_exam',
  subject_id: 'sub-1',
  subject_name: 'Air Law',
  subject_code: 'AL',
  started_at: '2026-12-03T09:00:00Z',
  ended_at: '2026-12-03T09:30:00Z',
  total_questions: 10,
  correct_count: 8,
  score_percentage: 80,
  passed: true,
  voided_at: null,
  time_limit_seconds: 1800,
  end_reason: null,
  end_actor: null,
  student_id: STU,
  student_name: 'Alice Candidate',
}

/** A PostgREST-style builder: awaitable, and every modifier resolves to the same result. */
function result(data: unknown, error: { message: string } | null = null) {
  const res = { data, error }
  const p: Record<string, unknown> = {
    // biome-ignore lint/suspicious/noThenProperty: thenable PostgREST mock
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(res).then(ok, bad),
  }
  for (const m of ['range', 'limit', 'order']) p[m] = () => p
  p.single = () => Promise.resolve({ data: Array.isArray(data) ? data[0] : data, error })
  p.maybeSingle = p.single
  return p
}

function route(map: Record<string, unknown>, errors: Record<string, string> = {}) {
  mockRpc.mockImplementation((name: string) =>
    name in errors ? result(null, { message: errors[name] ?? '' }) : result(map[name] ?? [], null),
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireStaff.mockResolvedValue({
    supabase: { rpc: mockRpc },
    organizationId: 'org-1',
    userId: 'u1',
    role: 'instructor',
  })
  mockNotFound.mockImplementation(() => {
    throw new Error('NEXT_NOT_FOUND')
  })
  mockRedirect.mockImplementation((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`)
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('getInvigilationReportSummary', () => {
  it('maps the RPC row to the admin summary shape plus the sitting id', async () => {
    route({
      get_invigilation_report_session: [SUMMARY_ROW],
      list_invigilation_report_answers: [
        { id: 'a1', question_id: 'q1', selected_option_id: 'b', is_correct: true },
        { id: 'a2', question_id: 'q2', selected_option_id: 'a', is_correct: false },
      ],
    })
    const s = await getInvigilationReportSummary(SESS)
    expect(s).toMatchObject({
      sessionId: SESS,
      sittingId: SID,
      mode: 'internal_exam',
      subjectName: 'Air Law',
      subjectCode: 'AL',
      totalQuestions: 10,
      correctCount: 8,
      scorePercentage: 80,
      passed: true,
      voided: false,
      studentId: STU,
      studentName: 'Alice Candidate',
      answeredItems: 2,
      answeredQuestions: 2,
    })
    expect(mockRpc).toHaveBeenCalledWith('get_invigilation_report_session', { p_session_id: SESS })
  })

  it('maps a voided attempt (NULL score fields) to voided: true with passed null', async () => {
    route({
      get_invigilation_report_session: [
        {
          ...SUMMARY_ROW,
          voided_at: '2026-12-03T09:31:00Z',
          correct_count: null,
          score_percentage: null,
          passed: null,
        },
      ],
    })
    const s = await getInvigilationReportSummary(SESS)
    expect(s).toMatchObject({ voided: true, passed: null })
  })

  it('calls notFound when the RPC raises sitting_not_found', async () => {
    mockRpc.mockImplementation(() => result(null, { message: 'sitting_not_found' }))
    await expect(getInvigilationReportSummary(SESS)).rejects.toThrow('NEXT_NOT_FOUND')
  })

  it('redirects to / when the RPC raises not_authenticated', async () => {
    mockRpc.mockImplementation(() => result(null, { message: 'not_authenticated' }))
    await expect(getInvigilationReportSummary(SESS)).rejects.toThrow('NEXT_REDIRECT:/')
  })

  it('returns null while the attempt has not ended', async () => {
    route({ get_invigilation_report_session: [{ ...SUMMARY_ROW, ended_at: null }] })
    expect(await getInvigilationReportSummary(SESS)).toBeNull()
  })

  it('fails to load when the answers cannot be read', async () => {
    route(
      { get_invigilation_report_session: [SUMMARY_ROW] },
      { list_invigilation_report_answers: 'boom' },
    )
    await expect(getInvigilationReportSummary(SESS)).rejects.toThrow(
      'Failed to load invigilation report answers',
    )
  })

  it('never reads through the service-role client', async () => {
    route({ get_invigilation_report_session: [SUMMARY_ROW] })
    await getInvigilationReportSummary(SESS)
    expect(mockAdminClient).not.toHaveBeenCalled()
  })
})

describe('getInvigilationReportQuestions', () => {
  it('returns ok with no questions for a page past the end', async () => {
    route({
      list_invigilation_report_answers: [
        { id: 'a1', question_id: 'q1', answered_at: '2026-12-03T09:01:00Z', is_correct: true },
      ],
    })
    const r = await getInvigilationReportQuestions({ sessionId: SESS, page: 5 })
    expect(r).toEqual({ ok: true, questions: [], totalCount: 1 })
    expect(mockRpc).not.toHaveBeenCalledWith(
      'list_invigilation_report_questions',
      expect.anything(),
    )
  })

  it('returns ok with an empty list for a session without answers', async () => {
    route({})
    const r = await getInvigilationReportQuestions({ sessionId: SESS, page: 1 })
    expect(r).toEqual({ ok: true, questions: [], totalCount: 0 })
  })

  const TWO_ANSWERS = [
    {
      id: 'a1',
      question_id: 'q1',
      selected_option_id: 'b',
      is_correct: true,
      response_time_ms: 1200,
      response_text: null,
      blank_index: null,
      answered_at: '2026-12-03T09:01:00Z',
    },
    {
      id: 'a2',
      question_id: 'q2',
      selected_option_id: null,
      is_correct: null,
      response_time_ms: 800,
      response_text: 'wrong',
      blank_index: 0,
      answered_at: '2026-12-03T09:02:00Z',
    },
  ]

  it('builds one page of questions with the multiple-choice key and the non-multiple-choice key', async () => {
    route({
      list_invigilation_report_answers: TWO_ANSWERS,
      list_invigilation_report_questions: [
        {
          id: 'q1',
          question_text: 'MC?',
          question_number: '1',
          options: [
            { id: 'a', text: 'A' },
            { id: 'b', text: 'B' },
          ],
          explanation_text: null,
          explanation_image_url: null,
          question_image_url: null,
          question_type: 'multiple_choice',
        },
        {
          id: 'q2',
          question_text: 'Fill?',
          question_number: '2',
          options: [],
          explanation_text: null,
          explanation_image_url: null,
          question_image_url: null,
          question_type: 'dialog_fill',
        },
      ],
      get_invigilation_report_answer_keys: [
        {
          question_id: 'q1',
          question_type: 'multiple_choice',
          blank_index: null,
          answer_key: null,
          correct_option_id: 'b',
        },
        {
          question_id: 'q2',
          question_type: 'dialog_fill',
          blank_index: 0,
          answer_key: 'cleared',
          correct_option_id: null,
        },
      ],
    })
    const r = await getInvigilationReportQuestions({ sessionId: SESS, page: 1 })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.totalCount).toBe(2)
    expect(r.questions).toHaveLength(2)
    expect(r.questions[0]).toMatchObject({
      questionId: 'q1',
      questionType: 'multiple_choice',
      correctOptionId: 'b',
      selectedOptionId: 'b',
      isCorrect: true,
    })
    expect(r.questions[1]).toMatchObject({
      questionId: 'q2',
      questionType: 'dialog_fill',
      isCorrect: false,
      blanks: [{ index: 0, responseText: 'wrong', canonical: 'cleared', isCorrect: false }],
    })
    expect(mockRpc).toHaveBeenCalledWith('list_invigilation_report_questions', {
      p_session_id: SESS,
      p_question_ids: ['q1', 'q2'],
    })
  })

  it('fails to load when the page questions cannot be read', async () => {
    route(
      { list_invigilation_report_answers: TWO_ANSWERS },
      { list_invigilation_report_questions: 'boom' },
    )
    await expect(getInvigilationReportQuestions({ sessionId: SESS, page: 1 })).rejects.toThrow(
      'Failed to load invigilation report questions',
    )
  })

  it('fails to load when the answer keys cannot be read', async () => {
    route(
      { list_invigilation_report_answers: TWO_ANSWERS },
      { get_invigilation_report_answer_keys: 'boom' },
    )
    await expect(getInvigilationReportQuestions({ sessionId: SESS, page: 1 })).rejects.toThrow(
      'Failed to load invigilation report keys',
    )
  })
})

describe('getInvigilationReportExtensions', () => {
  it('maps the RPC rows to report extensions in RPC order', async () => {
    route({
      list_invigilation_report_extensions: [
        {
          id: 'e1',
          added_seconds: 300,
          reason: 'Fire alarm',
          granted_by_name: 'Ivy',
          created_at: '2026-12-03T09:05:00Z',
        },
        {
          id: 'e2',
          added_seconds: 600,
          reason: 'Desk fault',
          granted_by_name: 'Ada',
          created_at: '2026-12-03T09:20:00Z',
        },
      ],
    })
    const result = await getInvigilationReportExtensions(SESS)
    expect(result).toEqual({
      status: 'ok',
      extensions: [
        {
          id: 'e1',
          addedMinutes: 5,
          grantedByName: 'Ivy',
          grantedAt: '2026-12-03T09:05:00Z',
          reason: 'Fire alarm',
        },
        {
          id: 'e2',
          addedMinutes: 10,
          grantedByName: 'Ada',
          grantedAt: '2026-12-03T09:20:00Z',
          reason: 'Desk fault',
        },
      ],
    })
    expect(mockRpc).toHaveBeenCalledWith('list_invigilation_report_extensions', {
      p_session_id: SESS,
    })
  })

  it('returns an ok empty result for an attempt without grants', async () => {
    route({})
    expect(await getInvigilationReportExtensions(SESS)).toEqual({ status: 'ok', extensions: [] })
  })

  it('returns an ok empty result without logging when the RPC raises sitting_not_found', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockImplementation(() => result(null, { message: 'sitting_not_found' }))
    expect(await getInvigilationReportExtensions(SESS)).toEqual({ status: 'ok', extensions: [] })
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })

  it('returns a failed result and logs on any other RPC error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    route({}, { list_invigilation_report_extensions: 'boom' })
    expect(await getInvigilationReportExtensions(SESS)).toEqual({ status: 'failed' })
    expect(spy).toHaveBeenCalledWith(expect.any(String), 'boom')
    spy.mockRestore()
  })
})
