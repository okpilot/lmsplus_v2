import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetUser, mockRpc, mockCollectUserData } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockRpc: vi.fn(),
  mockCollectUserData: vi.fn(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    auth: {
      getUser: mockGetUser,
      getClaims: async () => ({
        data: {
          claims: { sub: USER_ID, role: 'authenticated', amr: [{ method: 'password' }] },
        },
        error: null,
      }),
    },
    rpc: mockRpc,
  }),
}))

vi.mock('@/lib/gdpr/collect-user-data', () => ({ collectUserData: mockCollectUserData }))

import { exportMyData } from './gdpr-actions'

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'
const NOTE =
  'One or more of your exam attempts are voided, for example because of misconduct or a technical problem. Their results are not listed. voided_exam_answers is the section for the graded answers of your voided attempts, without right or wrong. quiz_progress is the section for the answers that you saved during an attempt, also during a voided attempt. An event with such a result is not listed in audit_events. Your training organisation can give you the rest.'

const VOIDED_ROWS = [
  {
    source: 'quiz_session_answers',
    row_id: 'cccccccc-0000-4000-a000-000000000001',
    session_id: 'bbbbbbbb-0000-4000-a000-000000000002',
    question_id: 'dddddddd-0000-4000-a000-000000000003',
    selected_option_id: 'b',
    response_text: null,
    blank_index: null,
    response_time_ms: 1000,
    answered_at: '2026-03-27T09:00:00Z',
  },
  {
    source: 'student_responses',
    row_id: 'cccccccc-0000-4000-a000-000000000004',
    session_id: 'bbbbbbbb-0000-4000-a000-000000000002',
    question_id: 'dddddddd-0000-4000-a000-000000000005',
    selected_option_id: null,
    response_text: 'wilco',
    blank_index: null,
    response_time_ms: 2000,
    answered_at: '2026-03-27T09:01:00Z',
  },
]

const QUIZ_ANSWERS = [
  {
    session_id: 'eeeeeeee-0000-4000-a000-000000000006',
    question_id: 'dddddddd-0000-4000-a000-000000000003',
    selected_option_id: 'b',
    response_text: null,
    blank_index: null,
    is_correct: true,
    response_time_ms: 1000,
    answered_at: '2026-03-27T08:00:00Z',
  },
]
const RESPONSES = [
  {
    question_id: 'dddddddd-0000-4000-a000-000000000003',
    selected_option_id: 'b',
    response_text: null,
    blank_index: null,
    is_correct: true,
    response_time_ms: 1000,
    session_id: null,
    created_at: '2026-03-27T08:00:00Z',
  },
]

const PAYLOAD = {
  exported_at: '2026-03-27T10:00:00.000Z',
  warnings: [],
  user: { id: USER_ID },
  quiz_sessions: [{ id: 'eeeeeeee-0000-4000-a000-000000000006', voided_at: null }],
  quiz_answers: QUIZ_ANSWERS,
  student_responses: RESPONSES,
}

function voidedReadReturns(result: { data: unknown; error: { message: string } | null }) {
  mockRpc.mockImplementation(async (fn: string) =>
    fn === 'get_own_voided_answers' ? result : { data: [], error: null },
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } }, error: null })
  mockCollectUserData.mockResolvedValue({ ...PAYLOAD })
})

describe('exportMyData: answers of a voided exam attempt', () => {
  it('lists the voided exam answers and a note in the export of the student', async () => {
    voidedReadReturns({ data: VOIDED_ROWS, error: null })

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) return
    const data = result.data as unknown as Record<string, unknown>
    const section = data.voided_exam_answers as Array<Record<string, unknown>>
    expect(section).toHaveLength(2)
    expect(section.map((r) => r.question_id).sort()).toEqual(
      VOIDED_ROWS.map((r) => r.question_id).sort(),
    )
    expect(data.notes).toEqual([NOTE])
  })

  it('lists no right or wrong in the voided exam answers section', async () => {
    voidedReadReturns({
      data: VOIDED_ROWS.map((r) => ({ ...r, is_correct: true })),
      error: null,
    })

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) return
    const section = (result.data as unknown as Record<string, unknown>)
      .voided_exam_answers as Array<Record<string, unknown>>
    expect(section).toHaveLength(2)
    for (const row of section) expect(Object.keys(row)).not.toContain('is_correct')
  })

  it('adds no section and no note when the student has no voided exam answers', async () => {
    voidedReadReturns({ data: [], error: null })

    const result = await exportMyData()

    expect(mockRpc).toHaveBeenCalledWith('get_own_voided_answers', undefined)
    expect(result.success).toBe(true)
    if (!result.success) return
    const data = result.data as unknown as Record<string, unknown>
    expect(data).not.toHaveProperty('notes')
    expect(data).not.toHaveProperty('voided_exam_answers')
  })

  it('returns the export with a warning for the section when the voided answers cannot be read', async () => {
    voidedReadReturns({ data: null, error: { message: 'boom internal detail' } })

    const result = await exportMyData()

    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.user.id).toBe(USER_ID)
    expect(result.data.warnings).toHaveLength(1)
    expect(result.data.warnings[0]?.section).toBe('voided_exam_answers')
    expect(result.data.warnings[0]?.message).not.toContain('boom internal detail')
  })

  it('gives the fixed failure message and no export when the read of the voided answers throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_own_voided_answers') throw new Error('boom internal detail')
      return { data: [], error: null }
    })

    const result = await exportMyData()

    expect(mockRpc).toHaveBeenCalledWith('get_own_voided_answers', undefined)
    expect(result).toEqual({ success: false, error: 'Failed to export data' })
  })

  it('keeps the quiz answers and student responses sections as the reader returned them', async () => {
    voidedReadReturns({ data: VOIDED_ROWS, error: null })

    const result = await exportMyData()

    expect(mockRpc).toHaveBeenCalledWith('get_own_voided_answers', undefined)
    expect(result.success).toBe(true)
    if (!result.success) return
    expect(result.data.quiz_answers).toEqual(QUIZ_ANSWERS)
    expect(result.data.student_responses).toEqual(RESPONSES)
  })
})
